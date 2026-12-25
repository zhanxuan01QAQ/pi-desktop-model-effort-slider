import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const shotsDir = path.join(root, "docs", "screenshots");
const framesDir = path.join(root, ".visual-frames");
const baseUrl = "http://127.0.0.1:4173";
const ULTRA_WARNING = "Ultra 视觉演示 · 非真实档位";
const checks = [];
const failures = [];

// Real local PI-Desktop configuration snapshot (see src/mock/pi-config-snapshot.json).
const SNAPSHOT_MODEL_COUNT = 28;
const SNAPSHOT_PROVIDER_COUNT = 6;
const INITIAL_MODEL = "openai/gpt-6.1-terra"; // off, low, medium, high, xhigh, max (6)
const ASTRA_MODEL = "openai/gpt-6.3-astra"; // low, medium, high, xhigh, max (5)
const GLM_MODEL = "zhipu/glm-4.7-flash"; // off, medium (2)
const GEMINI_MODEL = "opencode/gemini-4-argon"; // low, medium, high (3)
const QWEN_MODEL = "qwen4/qwen4-35b-a3b"; // off, low, medium, high, xhigh (5)

function check(name, condition, detail) {
  if (condition) {
    checks.push({ name, ok: true, detail });
    console.log(`  PASS ${name}${detail ? ` · ${detail}` : ""}`);
  } else {
    failures.push({ name, detail });
    checks.push({ name, ok: false, detail });
    console.log(`  FAIL ${name}${detail ? ` · ${detail}` : ""}`);
  }
}

function approx(a, b, tolerance = 0.75) {
  return Math.abs(a - b) <= tolerance;
}

function resolveChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error("No Chrome/Edge found; set CHROME_PATH");
}

async function ensureServer() {
  try {
    const response = await fetch(baseUrl, { signal: AbortSignal.timeout(1200) });
    if (response.ok) return null;
  } catch {
    /* start a preview server below */
  }
  const viteBin = path.join(root, "node_modules", "vite", "bin", "vite.js");
  const child = spawn(
    process.execPath,
    [viteBin, "preview", "--host", "127.0.0.1", "--port", "4173", "--strictPort"],
    { cwd: root, stdio: "ignore", windowsHide: true },
  );
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(baseUrl, { signal: AbortSignal.timeout(800) });
      if (response.ok) return child;
    } catch {
      /* retry */
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  child.kill();
  throw new Error("vite preview did not become ready on 4173");
}

async function attachErrorCollector(page) {
  const errors = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

async function metrics(page) {
  return page.evaluate(() => {
    const box = (selector) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return {
        x: Number(rect.x.toFixed(2)),
        y: Number(rect.y.toFixed(2)),
        width: Number(rect.width.toFixed(2)),
        height: Number(rect.height.toFixed(2)),
        bottom: Number(rect.bottom.toFixed(2)),
      };
    };
    const popover = document.querySelector(".mes-popover");
    const thumb = document.querySelector("[data-testid=mes-thumb-visual]");
    const radixThumb = document.querySelector("[data-testid=mes-radix-thumb]");
    const fill = document.querySelector("[data-testid=mes-fill]");
    const star = document.querySelector("[data-testid=mes-star-canvas]");
    const burst = document.querySelector("[data-testid=mes-burst-canvas]");
    const label = document.querySelector("[data-testid=mes-effort-label]");
    const sheen = document.querySelector(".mes-ultra-sheen");
    const rect = (element) => {
      if (!element) return null;
      const r = element.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height, bottom: r.bottom };
    };
    const thumbRect = rect(thumb);
    const radixRect = rect(radixThumb);
    const fillRect = rect(fill);
    return {
      label: label?.textContent ?? null,
      labelColor: label ? getComputedStyle(label).color : null,
      triggerModel: document.querySelector("[data-testid=mes-trigger-model]")?.textContent ?? null,
      triggerLabel: document.querySelector("[data-testid=mes-trigger]")?.getAttribute("aria-label"),
      ariaNow: radixThumb?.getAttribute("aria-valuenow") ?? null,
      ariaMax: radixThumb?.getAttribute("aria-valuemax") ?? null,
      ariaText: radixThumb?.getAttribute("aria-valuetext") ?? null,
      popover: box(".mes-popover"),
      slider: box(".mes-slider"),
      sliderLevelCount: document.querySelector("[data-testid=mes-slider]")?.getAttribute("data-level-count") ?? null,
      sliderUltra: document.querySelector("[data-testid=mes-slider]")?.getAttribute("data-ultra") ?? null,
      fillWidth: fillRect?.width ?? null,
      thumbCenter: thumbRect ? thumbRect.x + thumbRect.width / 2 : null,
      radixCenter: radixRect ? radixRect.x + radixRect.width / 2 : null,
      fillEnd: fillRect ? fillRect.x + fillRect.width : null,
      view: popover?.getAttribute("data-view") ?? null,
      ultra: popover?.getAttribute("data-ultra") ?? null,
      warning: document.querySelector("[data-testid=mes-warning]")?.textContent ?? null,
      error: document.querySelector("[data-testid=mes-error]")?.textContent ?? null,
      ultraLayer: Boolean(document.querySelector("[data-testid=mes-ultra-layer]")),
      ultraLayerOpacity: document.querySelector("[data-testid=mes-ultra-layer]")
        ? getComputedStyle(document.querySelector("[data-testid=mes-ultra-layer]")).opacity
        : null,
      starState: star?.getAttribute("data-particle-state") ?? null,
      burstActive: burst?.getAttribute("data-burst-active") ?? null,
      sheenAnimation: sheen ? getComputedStyle(sheen).animationName : null,
      noLevels: document.querySelector("[data-testid=mes-no-levels]")?.textContent ?? null,
      modelCount: document.querySelectorAll('[role="option"]').length,
      lightningIcon: Boolean(document.querySelector('path[d^="M13 2"]')),
      gradient: document.querySelector(".mes-ultra-gradient")
        ? getComputedStyle(document.querySelector(".mes-ultra-gradient")).backgroundImage
        : null,
      popoverCount: document.querySelectorAll(".mes-popover").length,
      canvasCount: document.querySelectorAll(".mes-slider canvas").length,
      activeElement: document.activeElement?.getAttribute("data-testid") ?? document.activeElement?.tagName,
    };
  });
}

async function sliderGeometry(page) {
  const slider = await page.locator("[data-testid=mes-slider]").boundingBox();
  if (!slider) throw new Error("slider not found");
  return slider;
}

function stopX(slider, index, count) {
  const thumb = 27;
  return slider.x + thumb / 2 + (index / (count - 1)) * (slider.width - thumb);
}

async function clickStop(page, index, count) {
  const slider = await sliderGeometry(page);
  await page.mouse.click(stopX(slider, index, count), slider.y + slider.height / 2);
}

async function openPopover(page) {
  await page.locator("[data-testid=mes-trigger]").click();
  await page.locator("[data-testid=mes-effort-panel]").waitFor({ state: "visible" });
  await page.waitForTimeout(260);
}

async function closePopover(page) {
  await page.locator("[data-testid=mes-trigger]").click();
  await page.locator(".mes-popover").waitFor({ state: "detached" });
}

async function switchModel(page, modelId) {
  await page.locator("[data-testid=mes-model-link]").click();
  await page.locator("[data-testid=mes-model-picker]").waitFor({ state: "visible" });
  await page.locator(`[data-testid="mes-model-option-${modelId}"]`).click();
  await page.locator("[data-testid=mes-effort-panel]").waitFor({ state: "visible" });
  await page.waitForTimeout(360);
}

async function toggleToolbarCheckbox(page, testId) {
  await page.locator(`[data-testid=${testId}]`).evaluate((element) => element.click());
}

async function starDataUrl(page) {
  return page.evaluate(
    () => document.querySelector("[data-testid=mes-star-canvas]")?.toDataURL() ?? "",
  );
}

async function runMainFlow(browser) {
  console.log("\n[1] Main visual / interaction flow (768x408)");
  const context = await browser.newContext({
    viewport: { width: 768, height: 408 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  const errors = await attachErrorCollector(page);
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.addStyleTag({ content: ".preview-toolbar{display:none!important}" });
  await page.waitForTimeout(150);

  await openPopover(page);
  let m = await metrics(page);
  check("normal: popover width 252–265px", m.popover.width >= 252 && m.popover.width <= 265, `${m.popover.width}px`);
  check("normal: popover height 94–100px", m.popover.height >= 94 && m.popover.height <= 100, `${m.popover.height}px`);
  check(
    "normal: initial model gpt-6.1-terra + medium, 6 tiers, blue-white label",
    m.triggerModel === "gpt-6.1-terra" &&
      m.label === "medium" &&
      /rgb\(233, 244, 255\)/.test(m.labelColor ?? "") &&
      m.ariaMax === "5" &&
      m.sliderLevelCount === "6",
    `${m.triggerModel} / ${m.label} / max=${m.ariaMax} / ${m.labelColor}`,
  );
  check("normal: fill width matches thumb center", approx(m.fillEnd, m.thumbCenter, 0.5), `${m.fillEnd} vs ${m.thumbCenter}`);
  check("normal: accessible thumb aligned with visual thumb", approx(m.radixCenter, m.thumbCenter, 0.5), `${m.radixCenter} vs ${m.thumbCenter}`);
  check("normal: no lightning/fast-mode icon", m.lightningIcon === false);
  check("normal: no warning and not Ultra", m.warning === null && m.ultra === "false" && m.ultraLayer === false);
  const sliderBaselineBottom = m.slider.bottom;
  const normalHeight = m.popover.height;
  const popoverBaselineBottom = m.popover.bottom;
  await page.screenshot({ path: path.join(shotsDir, "normal.png") });

  // Real model picker: all 28 configured models, no fabricated entries.
  await page.locator("[data-testid=mes-model-link]").click();
  await page.locator("[data-testid=mes-model-picker]").waitFor({ state: "visible" });
  await page.waitForTimeout(250);
  m = await metrics(page);
  check(`model picker lists all ${SNAPSHOT_MODEL_COUNT} configured models`, m.modelCount === SNAPSHOT_MODEL_COUNT, `${m.modelCount}`);
  check("model picker contains no invented Ultra option", !(await page.locator("[role=option]").allTextContents()).some((text) => /\bUltra\b/.test(text)));
  await page.screenshot({ path: path.join(shotsDir, "model-picker.png") });

  // astra: 5 real tiers (low, medium, high, xhigh, max); medium stays valid.
  await page.locator(`[data-testid="mes-model-option-${ASTRA_MODEL}"]`).click();
  await page.locator("[data-testid=mes-effort-panel]").waitFor({ state: "visible" });
  await page.waitForTimeout(360);
  m = await metrics(page);
  check(
    "model switch to gpt-6.3-astra: 5 tiers, keeps still-valid medium",
    m.triggerModel === "gpt-6.3-astra" && m.ariaMax === "4" && m.sliderLevelCount === "5" && m.label === "medium",
    `${m.triggerModel} / max=${m.ariaMax} / ${m.label}`,
  );
  await clickStop(page, 4, 5); // real last tier: max
  await page.waitForTimeout(480);
  m = await metrics(page);
  check(
    "max: label is real lowercase max, blue-white, never Ultra",
    m.label === "max" &&
      /rgb\(244, 249, 255\)/.test(m.labelColor ?? "") &&
      m.ultra === "false" &&
      m.ultraLayer === false &&
      m.warning === null,
    `${m.label} / ${m.labelColor} / ultra=${m.ultra}`,
  );
  check("max: fills full track (thumb center = fill end)", approx(m.fillEnd, m.thumbCenter, 0.5) && m.fillWidth > 200, `${m.fillWidth}px`);
  check("max: popover height stays normal", m.popover.height >= 94 && m.popover.height <= 100, `${m.popover.height}px`);
  await page.screenshot({ path: path.join(shotsDir, "max.png") });

  // Back to terra: max is still valid (6 tiers) and stays selected.
  await switchModel(page, INITIAL_MODEL);
  m = await metrics(page);
  check("model switch keeps a still-valid level (max on 6-tier terra)", m.label === "max" && m.ariaMax === "5" && m.sliderLevelCount === "6", `${m.label} / max=${m.ariaMax}`);

  // Drag preview only: enable simulated failure, hold pointer down, verify no commit yet.
  await toggleToolbarCheckbox(page, "preview-fail-toggle");
  let slider = await sliderGeometry(page);
  const fromX = stopX(slider, 5, 6);
  const toX = stopX(slider, 2, 6);
  const midY = slider.y + slider.height / 2;
  await page.mouse.move(fromX, midY);
  await page.mouse.down();
  await page.mouse.move((fromX + toX) / 2, midY, { steps: 5 });
  await page.mouse.move(toX, midY, { steps: 6 });
  await page.waitForTimeout(260);
  const duringDrag = await metrics(page);
  check("drag: local preview updates label while pointer is down", duringDrag.label === "medium" && duringDrag.error === null, `${duringDrag.label} / error=${duringDrag.error}`);
  await page.mouse.up();
  await page.waitForTimeout(420);
  m = await metrics(page);
  check("drag: commit fires on release, failure rolls back + shows error", m.label === "max" && m.error !== null, `label=${m.label} error=${m.error}`);
  await toggleToolbarCheckbox(page, "preview-fail-toggle");

  // Close + reopen to clear the inline error before measuring the Ultra baseline.
  await closePopover(page);
  await openPopover(page);
  const beforeUltra = await metrics(page);
  check("reopen clears error and restores normal height", beforeUltra.error === null && beforeUltra.popover.height >= 94 && beforeUltra.popover.height <= 100 && beforeUltra.label === "max", `error=${beforeUltra.error} h=${beforeUltra.popover.height} label=${beforeUltra.label}`);

  // Ultra visual demo on the real max level (preview-only switch; no new tier).
  await page.evaluate(() => {
    window.__burstSeen = false;
    window.__burstObserver?.disconnect();
    const observe = () => {
      if (document.querySelector("[data-testid=mes-burst-canvas]")?.getAttribute("data-burst-active") === "true") {
        window.__burstSeen = true;
      }
    };
    const observer = new MutationObserver(observe);
    observer.observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ["data-burst-active"],
      childList: true,
    });
    window.__burstObserver = observer;
  });
  await toggleToolbarCheckbox(page, "preview-ultra-demo-toggle");
  await page.waitForTimeout(220);
  const burstSample = await page.evaluate(() => {
    const seen = Boolean(window.__burstSeen);
    window.__burstObserver?.disconnect();
    const canvas = document.querySelector("[data-testid=mes-burst-canvas]");
    if (!canvas) return { seen, alpha: 0, active: null };
    let alpha = 0;
    try {
      const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
      for (let i = 3; i < data.length; i += 4) alpha += data[i];
    } catch {
      alpha = -1;
    }
    return { seen, alpha, active: canvas.getAttribute("data-burst-active") };
  });
  const ultraEarly = await metrics(page);
  check(
    "Ultra demo: label stays real max, turns purple, no lightning icon",
    ultraEarly.label === "max" &&
      /rgb\(205, 168, 255\)/.test(ultraEarly.labelColor ?? "") &&
      ultraEarly.lightningIcon === false &&
      ultraEarly.ariaMax === "5" &&
      ultraEarly.sliderLevelCount === "6",
    `${ultraEarly.label} / ${ultraEarly.labelColor} / lightning=${ultraEarly.lightningIcon}`,
  );
  check(
    "Ultra demo: trigger aria-label mentions demo, warning explains preview-only",
    String(ultraEarly.triggerLabel).includes("Ultra 视觉演示") && ultraEarly.warning === ULTRA_WARNING,
    ultraEarly.warning ?? "missing",
  );
  check(
    "Ultra demo: burst starts around the thumb with visible particles",
    burstSample.seen && (burstSample.alpha > 0 || burstSample.active === "true"),
    `seen=${burstSample.seen}, alpha=${burstSample.alpha}, active=${burstSample.active}`,
  );
  check(
    "Ultra demo: gradient layer + flowing sheen active",
    ultraEarly.ultraLayer &&
      ultraEarly.sheenAnimation === "mes-sheen" &&
      String(ultraEarly.gradient).includes("linear-gradient"),
    `${ultraEarly.sheenAnimation}`,
  );
  check(
    "Ultra demo: popover grows upward, bottom + slider stay fixed",
    ultraEarly.popover.height >= 112 &&
      ultraEarly.popover.height <= 124 &&
      approx(ultraEarly.popover.height - normalHeight, 19, 2) &&
      approx(ultraEarly.popover.bottom, popoverBaselineBottom, 0.5) &&
      approx(ultraEarly.slider.bottom, sliderBaselineBottom, 0.5),
    `h ${normalHeight}→${ultraEarly.popover.height}, bottom ${ultraEarly.popover.bottom}, slider bottom ${ultraEarly.slider.bottom}`,
  );
  check(
    "Ultra demo: fill width & thumb synced at full width",
    approx(ultraEarly.fillEnd, ultraEarly.thumbCenter, 1.5) && ultraEarly.fillWidth > 205,
    `${ultraEarly.fillWidth}px`,
  );

  await page.waitForTimeout(420);
  const ultraStable = await metrics(page);
  await page.screenshot({ path: path.join(shotsDir, "ultra.png") });
  check(
    "Ultra demo: burst finishes, stars keep running",
    ultraStable.burstActive === "false" && ultraStable.starState === "running" && ultraStable.label === "max",
    `burst=${ultraStable.burstActive}, star=${ultraStable.starState}, label=${ultraStable.label}`,
  );
  const starA = await starDataUrl(page);
  await page.waitForTimeout(520);
  const starB = await starDataUrl(page);
  check("Ultra demo: star canvas actively changes (flicker)", Boolean(starA) && starA !== starB);

  // Hold Ultra for 5 seconds; animation must continue and layout must not jump.
  let stableDuringHold = true;
  let changedDuringHold = false;
  const holdStart = Date.now();
  let lastCanvas = await starDataUrl(page);
  while (Date.now() - holdStart < 5000) {
    await page.waitForTimeout(650);
    const current = await metrics(page);
    if (
      current.label !== "max" ||
      current.ultra !== "true" ||
      current.starState !== "running" ||
      current.warning !== ULTRA_WARNING
    ) {
      stableDuringHold = false;
    }
    if (!approx(current.slider.bottom, sliderBaselineBottom, 0.5)) stableDuringHold = false;
    const canvas = await starDataUrl(page);
    if (canvas !== lastCanvas) changedDuringHold = true;
    lastCanvas = canvas;
  }
  check("Ultra demo: stays stable and animating for 5+ seconds", stableDuringHold && changedDuringHold, "layout fixed + canvas changed");

  // Leave Ultra by choosing a normal real tier: smooth exit, loop stops, layer removed.
  await clickStop(page, 2, 6); // medium
  await page.waitForTimeout(90);
  const leaving = await metrics(page);
  check("leave Ultra: Ultra layer fades out (still mounted during fade)", leaving.ultra === "false" && leaving.ultraLayer === true, `opacity=${leaving.ultraLayerOpacity}`);
  await page.waitForTimeout(260);
  m = await metrics(page);
  check(
    "leave Ultra: cleaned up (real medium label, no warning, no layer, no canvases)",
    m.label === "medium" && m.warning === null && m.ultraLayer === false && m.canvasCount === 0 && m.starState === null,
    `label=${m.label} canvases=${m.canvasCount}`,
  );
  check(
    "leave Ultra: popover returns to normal height; slider fixed",
    m.popover.height >= 94 && m.popover.height <= 100 && approx(m.slider.bottom, sliderBaselineBottom, 0.5),
    `${m.popover.height}px / slider ${m.slider.bottom}`,
  );

  // Turn the visual demo off before keyboard testing: real max stays blue/white.
  await toggleToolbarCheckbox(page, "preview-ultra-demo-toggle");
  await page.waitForTimeout(160);

  // Keyboard support on 6 real tiers.
  await page.locator("[data-testid=mes-radix-thumb]").focus();
  await page.keyboard.press("Home");
  await page.waitForTimeout(320);
  m = await metrics(page);
  check("keyboard Home selects first tier (off)", m.label === "off" && m.ariaNow === "0" && m.ultra === "false", `${m.label} / ${m.ariaNow}`);
  await page.keyboard.press("End");
  await page.waitForTimeout(440);
  m = await metrics(page);
  check("keyboard End selects last real tier (max, still normal blue/white)", m.label === "max" && m.ariaNow === "5" && m.ultra === "false" && m.warning === null, `${m.label} / ${m.ariaNow}`);
  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(360);
  m = await metrics(page);
  check("keyboard ArrowLeft steps one real tier (xhigh)", m.label === "xhigh" && m.ariaNow === "4", `${m.label} / ${m.ariaNow}`);
  await page.keyboard.press("Escape");
  await page.locator(".mes-popover").waitFor({ state: "detached" });
  await page.waitForTimeout(120);
  check("Escape closes popover and restores focus to trigger", await page.evaluate(() => document.activeElement?.getAttribute("data-testid") === "mes-trigger"));

  // Real capability variants: 2 / 3 / 5 tiers, all from the snapshot.
  await openPopover(page);
  await switchModel(page, GLM_MODEL);
  m = await metrics(page);
  check(
    "2-tier model glm-4.7-flash: xhigh invalid -> real default medium, exactly 2 tiers",
    m.ariaMax === "1" &&
      m.sliderLevelCount === "2" &&
      m.label === "medium" &&
      m.ultra === "false" &&
      m.warning === null,
    `max=${m.ariaMax} count=${m.sliderLevelCount} label=${m.label}`,
  );
  await switchModel(page, GEMINI_MODEL);
  m = await metrics(page);
  check(
    "3-tier model gemini-4-argon: medium kept, exactly 3 tiers",
    m.ariaMax === "2" && m.sliderLevelCount === "3" && m.label === "medium" && m.ultra === "false",
    `max=${m.ariaMax} count=${m.sliderLevelCount} label=${m.label}`,
  );
  await switchModel(page, ASTRA_MODEL);
  m = await metrics(page);
  check(
    "5-tier model gpt-6.3-astra: medium kept, exactly 5 tiers, no Ultra",
    m.ariaMax === "4" && m.sliderLevelCount === "5" && m.label === "medium" && m.ultra === "false" && m.warning === null,
    `max=${m.ariaMax} count=${m.sliderLevelCount} label=${m.label}`,
  );
  await switchModel(page, QWEN_MODEL);
  m = await metrics(page);
  check(
    "5-tier model qwen4-35b-a3b: off..xhigh with medium kept",
    m.ariaMax === "4" && m.sliderLevelCount === "5" && m.label === "medium" && m.warning === null,
    `max=${m.ariaMax} count=${m.sliderLevelCount} label=${m.label}`,
  );

  check("main flow: no console/page errors", errors.length === 0, errors.join(" | ") || "clean");
  await context.close();
}

async function runReducedMotion(browser) {
  console.log("\n[2] Reduced motion (prefers-reduced-motion)");
  const context = await browser.newContext({
    viewport: { width: 768, height: 408 },
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  const errors = await attachErrorCollector(page);
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.addStyleTag({ content: ".preview-toolbar{display:none!important}" });
  await openPopover(page);
  await toggleToolbarCheckbox(page, "preview-ultra-demo-toggle");
  await page.waitForTimeout(100);
  await clickStop(page, 5, 6); // terra max, decorated as Ultra demo
  await page.waitForTimeout(500);
  const m = await metrics(page);
  check(
    "reduced motion: Ultra demo label/warning still shown on real max",
    m.label === "max" &&
      /rgb\(205, 168, 255\)/.test(m.labelColor ?? "") &&
      m.warning === ULTRA_WARNING &&
      m.ultra === "true",
    `${m.label} / ${m.labelColor} / ultra=${m.ultra}`,
  );
  check("reduced motion: stars are static (no rAF movement)", m.starState === "static", m.starState ?? "missing");
  check(
    "reduced motion: no burst, no flowing sheen",
    m.burstActive !== "true" && m.sheenAnimation === "none",
    `burst=${m.burstActive}, sheen=${m.sheenAnimation}`,
  );
  const stillA = await starDataUrl(page);
  await page.waitForTimeout(600);
  const stillB = await starDataUrl(page);
  check("reduced motion: static star canvas stays identical over time", stillA === stillB && Boolean(stillA));
  await page.keyboard.press("Escape");
  await page.locator(".mes-popover").waitFor({ state: "detached" });
  check("reduced motion: no console/page errors", errors.length === 0, errors.join(" | ") || "clean");
  await context.close();
}

async function runStressAndLeaks(browser) {
  console.log("\n[3] 30× open/close + animation loop cleanup");
  const context = await browser.newContext({ viewport: { width: 768, height: 408 } });
  const page = await context.newPage();
  const errors = await attachErrorCollector(page);
  await page.addInitScript(() => {
    window.__rafPending = new Set();
    const original = window.requestAnimationFrame.bind(window);
    const originalCancel = window.cancelAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) => {
      let id = 0;
      id = original((time) => {
        window.__rafPending.delete(id);
        callback(time);
      });
      window.__rafPending.add(id);
      return id;
    };
    window.cancelAnimationFrame = (id) => {
      window.__rafPending.delete(id);
      originalCancel(id);
    };
  });
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.addStyleTag({ content: ".preview-toolbar{display:none!important}" });
  const trigger = page.locator("[data-testid=mes-trigger]");
  for (let i = 0; i < 30; i += 1) {
    await trigger.click();
    await page.waitForTimeout(35);
    await trigger.click();
    await page.waitForTimeout(25);
  }
  await page.waitForTimeout(600);
  check("30× open/close: popover removed and no duplicate nodes", (await metrics(page)).popoverCount === 0 && (await metrics(page)).canvasCount === 0);
  let pending = await page.evaluate(() => window.__rafPending.size);
  check("30× open/close: no leaked requestAnimationFrame loop", pending === 0, `pending=${pending}`);

  // Open Ultra demo on real max, wait for active Canvas loop, then close via Escape.
  await openPopover(page);
  await toggleToolbarCheckbox(page, "preview-ultra-demo-toggle");
  await page.waitForTimeout(100);
  await clickStop(page, 5, 6);
  await page.waitForTimeout(700);
  const running = await metrics(page);
  const pendingOpen = await page.evaluate(() => window.__rafPending.size);
  check(
    "Ultra demo open: Canvas loop running while panel is open",
    running.starState === "running" && running.ultra === "true" && running.label === "max" && pendingOpen > 0,
    `star=${running.starState} rAF=${pendingOpen}`,
  );
  await page.keyboard.press("Escape");
  await page.locator(".mes-popover").waitFor({ state: "detached" });
  await page.waitForTimeout(450);
  pending = await page.evaluate(() => window.__rafPending.size);
  check("closing Ultra demo popover cancels the Canvas loop", pending === 0, `pending=${pending}`);
  check("stress: no console/page errors", errors.length === 0, errors.join(" | ") || "clean");
  await context.close();
}

async function recordVideo(browser) {
  console.log("\n[4] Recording real Max → Ultra demo → normal switch (768x408, 30fps)");
  if (process.env.SKIP_VIDEO) return;
  fs.rmSync(framesDir, { recursive: true, force: true });
  fs.mkdirSync(framesDir, { recursive: true });
  const context = await browser.newContext({
    viewport: { width: 768, height: 408 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.addStyleTag({ content: ".preview-toolbar{display:none!important}" });
  const cdp = await context.newCDPSession(page);
  const frames = [];
  let frameIndex = 0;
  cdp.on("Page.screencastFrame", async (event) => {
    frameIndex += 1;
    const file = path.join(framesDir, `frame-${String(frameIndex).padStart(5, "0")}.jpg`);
    fs.writeFileSync(file, Buffer.from(event.data, "base64"));
    frames.push({ file, timestamp: event.metadata.timestamp });
    try {
      await cdp.send("Page.screencastFrameAck", { sessionId: event.sessionId });
    } catch {
      /* session closed */
    }
  });
  await cdp.send("Page.startScreencast", {
    format: "jpeg",
    quality: 88,
    maxWidth: 768,
    maxHeight: 408,
    everyNthFrame: 1,
  });
  await page.waitForTimeout(250);
  await openPopover(page);
  await page.waitForTimeout(650);
  await clickStop(page, 5, 6); // real max on 6-tier terra (normal blue/white)
  await page.waitForTimeout(700);
  await toggleToolbarCheckbox(page, "preview-ultra-demo-toggle"); // Ultra visual demo on max
  await page.waitForTimeout(5200);
  await toggleToolbarCheckbox(page, "preview-ultra-demo-toggle"); // leave Ultra demo
  await page.waitForTimeout(450);
  await clickStop(page, 2, 6); // medium (normal)
  await page.waitForTimeout(650);
  await closePopover(page);
  await page.waitForTimeout(250);
  await cdp.send("Page.stopScreencast");
  await context.close();

  if (frames.length > 1 && spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0) {
    // Build a timestamped concat list so the video holds every visual state accurately.
    const lines = ["ffconcat version 1.0"];
    for (let i = 0; i < frames.length; i += 1) {
      const next = frames[i + 1]?.timestamp ?? frames[i].timestamp + 0.033;
      const duration = Math.max(0.001, Math.min(1, next - frames[i].timestamp));
      lines.push(`file '${frames[i].file.replace(/\\/g, "/")}'`);
      lines.push(`duration ${duration.toFixed(4)}`);
    }
    lines.push(`file '${frames[frames.length - 1].file.replace(/\\/g, "/")}'`);
    const listFile = path.join(framesDir, "frames.txt");
    fs.writeFileSync(listFile, lines.join("\n"), "utf8");
    const out = path.join(shotsDir, "ultra-transition.mp4");
    const result = spawnSync(
      "ffmpeg",
      ["-y", "-f", "concat", "-safe", "0", "-i", listFile, "-vf", "fps=30,scale=768:408", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out],
      { encoding: "utf8" },
    );
    if (result.status === 0 && fs.existsSync(out)) {
      check("recording saved", true, `docs/screenshots/ultra-transition.mp4 (${frames.length} frames)`);
    } else {
      failures.push({ name: "ffmpeg recording", detail: result.stderr?.slice(0, 400) });
      console.log("  WARN ffmpeg failed", result.stderr?.slice(0, 200));
    }
  } else {
    console.log(`  WARN video skipped (frames=${frames.length}, ffmpeg unavailable)`);
  }
  fs.rmSync(framesDir, { recursive: true, force: true });
}

async function main() {
  fs.mkdirSync(shotsDir, { recursive: true });
  const server = await ensureServer();
  const browser = await chromium.launch({
    executablePath: resolveChrome(),
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  try {
    await runMainFlow(browser);
    await runReducedMotion(browser);
    await runStressAndLeaks(browser);
    await recordVideo(browser);
  } finally {
    await browser.close();
    if (server) server.kill();
  }
  const report = {
    generatedAt: new Date().toISOString(),
    passed: checks.filter((item) => item.ok).length,
    failed: failures.length,
    config: {
      source: "src/mock/pi-config-snapshot.json (local PI-Desktop configuration snapshot)",
      providers: SNAPSHOT_PROVIDER_COUNT,
      models: SNAPSHOT_MODEL_COUNT,
      thinkingLevels: ["off", "minimal", "low", "medium", "high", "xhigh", "max"],
      ultra: "Preview-only visual demo on the real max level (ultraDemo switch); never a real tier.",
      noLevelModel: "Not present in the real 28-model snapshot; covered by the NO_LEVEL_FIXTURE unit test.",
    },
    checks,
    failures,
    screenshots: [
      "docs/screenshots/normal.png",
      "docs/screenshots/max.png",
      "docs/screenshots/ultra.png",
      "docs/screenshots/model-picker.png",
    ],
    recording: "docs/screenshots/ultra-transition.mp4",
  };
  fs.writeFileSync(path.join(root, "docs", "visual-check-report.json"), JSON.stringify(report, null, 2));
  console.log(`\nSummary: ${report.passed} passed, ${report.failed} failed`);
  if (failures.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
