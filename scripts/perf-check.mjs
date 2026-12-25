import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const argOut = process.argv.find((arg) => arg.startsWith("--out="));
const outPath = path.resolve(
  root,
  argOut ? argOut.slice("--out=".length) : path.join("docs", "perf-run.json"),
);
const port = 5175;
const baseUrl = `http://127.0.0.1:${port}`;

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

async function startDevServer() {
  const viteBin = path.join(root, "node_modules", "vite", "bin", "vite.js");
  const child = spawn(
    process.execPath,
    [viteBin, "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    { cwd: root, stdio: "ignore", windowsHide: true },
  );
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/perf/harness.html`, {
        signal: AbortSignal.timeout(900),
      });
      if (res.ok) return child;
    } catch {
      /* retry */
    }
    await new Promise((resolve) => setTimeout(resolve, 180));
  }
  child.kill();
  throw new Error(`vite dev server did not become ready on ${port}`);
}

function attachErrors(page) {
  const errors = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

async function readCdp(cdp) {
  const { metrics } = await cdp.send("Performance.getMetrics");
  const map = {};
  for (const metric of metrics) map[metric.name] = metric.value;
  return map;
}

async function gc(cdp) {
  try {
    await cdp.send("HeapProfiler.collectGarbage");
  } catch {
    /* optional */
  }
}

async function stats(page) {
  return page.evaluate(() => window.__perf.stats());
}

function deltaMap(before, after) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const out = {};
  for (const key of keys) {
    const diff = (after[key] ?? 0) - (before[key] ?? 0);
    if (diff !== 0) out[key] = diff;
  }
  return out;
}

async function sampleWindow(page, cdp, durationMs) {
  await gc(cdp);
  const cpuStart = await readCdp(cdp);
  const statsStart = await stats(page);
  await page.evaluate(() => window.__perf.resetCounters());
  const wallStart = performance.now();
  await page.waitForTimeout(durationMs);
  const wallMs = performance.now() - wallStart;
  const statsEnd = await stats(page);
  const cpuEnd = await readCdp(cdp);
  await gc(cdp);
  const cpuAfter = await readCdp(cdp);

  const seconds = wallMs / 1000;
  const taskDelta = (cpuEnd.TaskDuration ?? 0) - (cpuStart.TaskDuration ?? 0);
  const scriptDelta = (cpuEnd.ScriptDuration ?? 0) - (cpuStart.ScriptDuration ?? 0);
  const layoutDelta = (cpuEnd.LayoutDuration ?? 0) - (cpuStart.LayoutDuration ?? 0);
  const styleDelta = (cpuEnd.RecalcStyleDuration ?? 0) - (cpuStart.RecalcStyleDuration ?? 0);
  const starFrames = statsEnd.starFrames;
  const burstFrames = statsEnd.burstFrames;
  const rafFired = statsEnd.rafFired;
  const heapStart = (cpuStart.JSHeapUsedSize ?? 0) / 1048576;
  const heapAfterGc = (cpuAfter.JSHeapUsedSize ?? 0) / 1048576;

  return {
    durationMs: Number(wallMs.toFixed(1)),
    pluginCalls: statsEnd.pluginCalls,
    pluginCallTotal: statsEnd.pluginCallTotal,
    ipc: statsEnd.ipc,
    ipcTotal: statsEnd.ipcTotal,
    domQueries: statsEnd.domQueries,
    mutationCallbacks: statsEnd.mutationCallbacks,
    observersActive: statsEnd.observersActive,
    resizeObserversActive: statsEnd.resizeObserversActive,
    listenersPluginActive: statsEnd.listenersPluginActive,
    cpuPct: Number(((taskDelta / seconds) * 100).toFixed(2)),
    scriptPct: Number(((scriptDelta / seconds) * 100).toFixed(2)),
    layoutPct: Number(((layoutDelta / seconds) * 100).toFixed(2)),
    stylePct: Number(((styleDelta / seconds) * 100).toFixed(2)),
    rafFired,
    rafFps: Number((rafFired / seconds).toFixed(1)),
    starFrames,
    starFps: Number((starFrames / seconds).toFixed(1)),
    burstFrames,
    activeIntervals: statsEnd.timers.activeIntervals,
    activeTimeouts: statsEnd.timers.activeTimeouts,
    createdIntervals: statsEnd.timers.createdIntervals - statsStart.timers.createdIntervals,
    createdTimeouts: statsEnd.timers.createdTimeouts - statsStart.timers.createdTimeouts,
    listenersActive: statsEnd.listeners.active,
    listenersDelta:
      statsEnd.listeners.added -
      statsStart.listeners.added -
      (statsEnd.listeners.removed - statsStart.listeners.removed),
    rafPending: statsEnd.rafPending,
    canvasCount: statsEnd.canvasCount,
    popoverOpen: statsEnd.popoverOpen,
    panelUltra: statsEnd.panelUltra,
    triggerText: statsEnd.triggerText,
    activeSessionId: statsEnd.activeSessionId,
    heapStartMB: Number(heapStart.toFixed(2)),
    heapAfterGcMB: Number(heapAfterGc.toFixed(2)),
    heapDeltaMB: Number((heapAfterGc - heapStart).toFixed(2)),
    nodes: cpuAfter.Nodes ?? null,
    documents: cpuAfter.Documents ?? null,
  };
}

async function waitTrigger(page) {
  await page.waitForFunction(
    () => document.querySelector('[data-testid="mes-trigger-model"]')?.textContent,
    null,
    { timeout: 10000 },
  );
  await page.waitForTimeout(250);
}

async function openPopover(page) {
  await page.locator("[data-testid=mes-trigger]").click();
  await page.locator("[data-testid=mes-effort-panel]").waitFor({ state: "visible" });
  await page.waitForTimeout(260);
}

async function closePopover(page) {
  await page.locator("[data-testid=mes-trigger]").click();
  await page.locator(".mes-popover").waitFor({ state: "detached", timeout: 3000 });
  await page.waitForTimeout(80);
}

async function runNormalScenarios(browser) {
  const context = await browser.newContext({
    viewport: { width: 1024, height: 720 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  const errors = attachErrors(page);
  const cdp = await context.newCDPSession(page);
  await cdp.send("Performance.enable");
  await page.goto(`${baseUrl}/perf/harness.html`, { waitUntil: "load" });
  await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: 15000 });
  await waitTrigger(page);
  await page.evaluate(() => window.__perf.resetCounters());
  await page.waitForTimeout(300);

  const scenarios = {};

  // 1. Idle, panel closed, visible.
  scenarios["idle-10s"] = await sampleWindow(page, cdp, 10_000);

  // 2. Sustained idle (continuous-run proxy while no popover is open).
  scenarios["long-idle-30s"] = await sampleWindow(page, cdp, 30_000);

  // 3. Active panel open (normal levels, no Ultra).
  await openPopover(page);
  scenarios["active-normal-4s"] = await sampleWindow(page, cdp, 4_000);

  // 3b. Single keyboard commit latency + IPC cost (medium -> high).
  await page.evaluate(() => {
    window.__commitLatency = null;
    const target = document.querySelector('[data-testid="mes-trigger-level"]');
    const observer = new MutationObserver(() => {
      if (target?.textContent === "high" && window.__commitLatency === null) {
        window.__commitLatency = performance.now() - window.__commitStart;
        observer.disconnect();
      }
    });
    observer.observe(target, { childList: true, characterData: true, subtree: true });
    observer.observe(document.querySelector("[data-testid=mes-trigger]"), {
      childList: true,
      characterData: true,
      subtree: true,
    });
  });
  await page.evaluate(() => window.__perf.resetCounters());
  const commitPendingBefore = await stats(page);
  await page.evaluate(() => {
    window.__commitStart = performance.now();
  });
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(() => window.__commitLatency !== null, null, { timeout: 5000 });
  await page.waitForTimeout(120);
  const commitEnd = await stats(page);
  const commitLatencyMs = await page.evaluate(() => window.__commitLatency);
  scenarios["commit-effort"] = {
    latencyMs: Number(commitLatencyMs.toFixed(1)),
    pluginCalls: commitEnd.pluginCalls,
    pluginCallTotal: commitEnd.pluginCallTotal,
    ipc: commitEnd.ipc,
    ipcTotal: commitEnd.ipcTotal,
    triggerLevel: commitEnd.triggerLevel,
    domQueries: commitEnd.domQueries,
    mutationCallbacks: commitEnd.mutationCallbacks,
    observersActive: commitEnd.observersActive,
    listenersPluginActive: commitEnd.listenersPluginActive,
    rafPending: commitEnd.rafPending,
    activeIntervals: commitEnd.timers.activeIntervals,
    activeTimeouts: commitEnd.timers.activeTimeouts,
    listenersActive: commitEnd.listeners.active,
    listenersDelta:
      commitEnd.listeners.added -
      commitPendingBefore.listeners.added -
      (commitEnd.listeners.removed - commitPendingBefore.listeners.removed),
  };
  await page.evaluate(() => window.__perf.resetCounters());

  // 4. Panel open but page hidden.
  await page.evaluate(() => window.__perf.setHidden(true));
  await page.waitForTimeout(120);
  scenarios["hidden-popover-open-4s"] = await sampleWindow(page, cdp, 4_000);
  await page.evaluate(() => window.__perf.setHidden(false));
  await page.waitForTimeout(300);

  // 5. Panel closed and page hidden.
  await closePopover(page);
  await page.evaluate(() => window.__perf.setHidden(true));
  await page.waitForTimeout(120);
  scenarios["hidden-collapsed-4s"] = await sampleWindow(page, cdp, 4_000);
  await page.evaluate(() => window.__perf.setHidden(false));
  await page.waitForTimeout(300);

  // 6. Session switch (sess-1 -> sess-2) latency + IPC cost.
  await page.evaluate(() => {
    window.__switchLatency = null;
    const trigger = document.querySelector("[data-testid=mes-trigger]");
    const observer = new MutationObserver(() => {
      const model = document.querySelector('[data-testid="mes-trigger-model"]')?.textContent;
      if (model === "gemini-4-argon" && window.__switchLatency === null) {
        window.__switchLatency = performance.now() - window.__switchStart;
        observer.disconnect();
      }
    });
    observer.observe(trigger, { childList: true, characterData: true, subtree: true });
  });
  const switchBefore = await stats(page);
  await page.evaluate(() => {
    window.__perf.resetCounters();
    window.__switchStart = performance.now();
    window.__perf.switchSession("sess-2");
  });
  await page.waitForFunction(() => window.__switchLatency !== null, null, { timeout: 5000 });
  await page.waitForTimeout(160);
  const switchEnd = await stats(page);
  const switchLatencyMs = await page.evaluate(() => window.__switchLatency);
  scenarios["switch-session"] = {
    latencyMs: Number(switchLatencyMs.toFixed(1)),
    pluginCalls: switchEnd.pluginCalls,
    pluginCallTotal: switchEnd.pluginCallTotal,
    ipc: switchEnd.ipc,
    ipcTotal: switchEnd.ipcTotal,
    triggerText: switchEnd.triggerText,
    domQueries: switchEnd.domQueries,
    mutationCallbacks: switchEnd.mutationCallbacks,
    observersActive: switchEnd.observersActive,
    listenersPluginActive: switchEnd.listenersPluginActive,
    activeSessionId: switchEnd.activeSessionId,
    rafPending: switchEnd.rafPending,
    activeIntervals: switchEnd.timers.activeIntervals,
    activeTimeouts: switchEnd.timers.activeTimeouts,
    listenersActive: switchEnd.listeners.active,
    listenersDelta:
      switchEnd.listeners.added -
      switchBefore.listeners.added -
      (switchEnd.listeners.removed - switchBefore.listeners.removed),
  };

  // 7. Rapid open/close 2 x 15: leaks + heap trend after GC.
  async function openCloseBlock(cycles) {
    const started = performance.now();
    for (let i = 0; i < cycles; i += 1) {
      await page.locator("[data-testid=mes-trigger]").click();
      await page.locator("[data-testid=mes-effort-panel]").waitFor({ state: "visible", timeout: 2000 });
      await page.waitForTimeout(60);
      await page.locator("[data-testid=mes-trigger]").click();
      await page.locator(".mes-popover").waitFor({ state: "detached", timeout: 2000 });
      await page.waitForTimeout(30);
    }
    await page.waitForTimeout(300);
    return performance.now() - started;
  }
  await page.waitForTimeout(200);
  await gc(cdp);
  const cycleHeapBefore = ((await readCdp(cdp)).JSHeapUsedSize ?? 0) / 1048576;
  const cycleStatsBefore = await stats(page);
  await page.evaluate(() => window.__perf.resetCounters());
  const block1Ms = await openCloseBlock(15);
  await gc(cdp);
  const block1Heap = ((await readCdp(cdp)).JSHeapUsedSize ?? 0) / 1048576;
  const block2Ms = await openCloseBlock(15);
  await gc(cdp);
  const cycleHeapAfter = ((await readCdp(cdp)).JSHeapUsedSize ?? 0) / 1048576;
  const cycleStatsAfter = await stats(page);
  scenarios["open-close-2x15"] = {
    block1Ms: Number(block1Ms.toFixed(1)),
    block2Ms: Number(block2Ms.toFixed(1)),
    heapBeforeMB: Number(cycleHeapBefore.toFixed(2)),
    heapAfterBlock1MB: Number(block1Heap.toFixed(2)),
    heapAfterMB: Number(cycleHeapAfter.toFixed(2)),
    heapDeltaMB: Number((cycleHeapAfter - cycleHeapBefore).toFixed(2)),
    block2HeapDeltaMB: Number((cycleHeapAfter - block1Heap).toFixed(2)),
    activeIntervals: cycleStatsAfter.timers.activeIntervals,
    intervalDelta: cycleStatsAfter.timers.activeIntervals - cycleStatsBefore.timers.activeIntervals,
    activeTimeouts: cycleStatsAfter.timers.activeTimeouts,
    observersActive: cycleStatsAfter.observersActive,
    resizeObserversActive: cycleStatsAfter.resizeObserversActive,
    listenersActive: cycleStatsAfter.listeners.active,
    listenersPluginActive: cycleStatsAfter.listenersPluginActive,
    listenersDelta:
      cycleStatsAfter.listeners.added -
      cycleStatsBefore.listeners.added -
      (cycleStatsAfter.listeners.removed - cycleStatsBefore.listeners.removed),
    domQueries: cycleStatsAfter.domQueries,
    mutationCallbacks: cycleStatsAfter.mutationCallbacks,
    rafPending: cycleStatsAfter.rafPending,
    canvasCount: cycleStatsAfter.canvasCount,
    popoverOpen: cycleStatsAfter.popoverOpen,
    pluginCalls: cycleStatsAfter.pluginCalls,
    pluginCallTotal: cycleStatsAfter.pluginCallTotal,
    ipc: cycleStatsAfter.ipc,
    ipcTotal: cycleStatsAfter.ipcTotal,
  };

  // 8. Unload cleanup.
  await page.evaluate(() => window.__perf.unload());
  await page.waitForTimeout(200);
  const unloaded = await stats(page);
  scenarios["unload-cleanup"] = {
    observersActive: unloaded.observersActive,
    resizeObserversActive: unloaded.resizeObserversActive,
    listenersPluginActive: unloaded.listenersPluginActive,
    activeIntervals: unloaded.timers.activeIntervals,
    activeTimeouts: unloaded.timers.activeTimeouts,
    listenersActive: unloaded.listeners.active,
    rafPending: unloaded.rafPending,
    canvasCount: unloaded.canvasCount,
    popoverOpen: unloaded.popoverOpen,
    hasActiveAttr: await page.evaluate(() =>
      document.documentElement.hasAttribute("data-pmes-active"),
    ),
    hasStyle: await page.evaluate(() => Boolean(document.querySelector("style[data-pmes-style]"))),
  };

  const cleanErrors = errors.filter((message) => !message.includes("favicon"));
  await context.close();
  return { scenarios, errors: cleanErrors };
}

async function runUltraScenarios(browser) {
  const context = await browser.newContext({
    viewport: { width: 1024, height: 720 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  const errors = attachErrors(page);
  const cdp = await context.newCDPSession(page);
  await cdp.send("Performance.enable");
  await page.goto(`${baseUrl}/perf/harness.html?ultra=1`, { waitUntil: "load" });
  await page.waitForFunction(() => window.__perf?.ready === true, null, { timeout: 15000 });
  await waitTrigger(page);
  await openPopover(page);
  await page.locator("[role=slider]").focus();
  await page.keyboard.press("End");
  await page.waitForFunction(
    () => document.querySelector("[data-testid=mes-slider]")?.getAttribute("data-ultra") === "true",
    null,
    { timeout: 5000 },
  );
  await page.waitForTimeout(700);

  const scenarios = {};
  const ultraReady = await stats(page);
  scenarios["ultra-ready"] = {
    panelUltra: ultraReady.panelUltra,
    canvasCount: ultraReady.canvasCount,
    triggerLevel: ultraReady.triggerLevel,
    popoverOpen: ultraReady.popoverOpen,
  };

  // 1. Ultra animation active (panel open, visible).
  scenarios["ultra-active-4s"] = await sampleWindow(page, cdp, 4_000);

  // 2. Ultra animation paused while page hidden.
  await page.evaluate(() => window.__perf.setHidden(true));
  await page.waitForTimeout(160);
  scenarios["ultra-hidden-3s"] = await sampleWindow(page, cdp, 3_000);
  await page.evaluate(() => window.__perf.setHidden(false));
  await page.waitForTimeout(400);

  // 3. Close popover: animation loop and canvas must stop/unmount.
  await closePopover(page);
  await page.waitForTimeout(250);
  scenarios["ultra-closed-2s"] = await sampleWindow(page, cdp, 2_000);
  const closed = await stats(page);
  scenarios["ultra-closed-state"] = {
    observersActive: closed.observersActive,
    resizeObserversActive: closed.resizeObserversActive,
    listenersPluginActive: closed.listenersPluginActive,
    panelUltra: closed.panelUltra,
    canvasCount: closed.canvasCount,
    popoverOpen: closed.popoverOpen,
    rafPending: closed.rafPending,
    activeIntervals: closed.timers.activeIntervals,
    activeTimeouts: closed.timers.activeTimeouts,
  };

  const cleanErrors = errors.filter((message) => !message.includes("favicon"));
  await context.close();
  return { scenarios, errors: cleanErrors };
}

const server = await startDevServer();
let browser = null;
try {
  browser = await chromium.launch({
    executablePath: resolveChrome(),
    headless: true,
  });
  const normal = await runNormalScenarios(browser);
  const ultra = await runUltraScenarios(browser);
  const report = {
    generatedAt: new Date().toISOString(),
    pluginVersion: pkg.version,
    environment: {
      browser: await browser.version(),
      viewport: "1024x720 @2x",
      harness: "/perf/harness.html (real plugin renderer-entry + mocked PI host bridge)",
      note:
        "CPU%=CDP TaskDuration/wall; heap=post-GC JSHeapUsedSize; IPC/plugin.call counts from harness counters; FPS from Canvas clearRect star frames.",
    },
    scenarios: { ...normal.scenarios, ...ultra.scenarios },
    errors: [...normal.errors, ...ultra.errors],
  };
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
  if (report.errors.length > 0) {
    console.error(`\nPage errors detected: ${report.errors.join(" | ")}`);
    process.exitCode = 1;
  }
} finally {
  if (browser) await browser.close();
  server.kill();
}
