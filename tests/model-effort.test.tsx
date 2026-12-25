import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  ModelEffortSelector,
  resolveLevelForModel,
  selectionForModel,
} from "../src/components/model-effort";
import type {
  ModelCapability,
  ModelEffortAdapter,
  ModelEffortSelection,
} from "../src/components/model-effort/types";
import {
  CANONICAL_THINKING_LEVELS,
  MOCK_MODELS,
  findMockModel,
} from "../src/mock/mock-models";
import { MockModelEffortAdapter } from "../src/mock/mock-adapter";

// Real configured models from the local PI-Desktop snapshot (see README).
const TERRA = findMockModel("openai/gpt-6.1-terra")!; // off, low, medium, high, xhigh, max
const ASTRA = findMockModel("openai/gpt-6.3-astra")!; // low, medium, high, xhigh, max
const GLM = findMockModel("zhipu/glm-4.7-flash")!; // off, medium
const GEMINI_ARGON = findMockModel("opencode/gemini-4-argon")!; // low, medium, high

const NO_LEVEL_FIXTURE: ModelCapability = {
  id: "fixture/no-thinking",
  name: "No-thinking fixture",
  provider: "Test fixture",
  description: "Test-only model with no thinking levels (not part of the real config list).",
  supportsReasoning: false,
  defaultLevel: null,
  levels: [],
};

function makeAdapter(
  initial: ModelEffortSelection,
  options: { models?: ModelCapability[]; latencyMs?: number } = {},
): MockModelEffortAdapter {
  return new MockModelEffortAdapter({
    models: options.models,
    initialSelection: initial,
    latencyMs: options.latencyMs ?? 0,
  });
}

async function renderSelector(
  adapter: ModelEffortAdapter,
  props: { reducedMotion?: boolean; ultraDemo?: boolean } = {},
) {
  render(
    <ModelEffortSelector
      adapter={adapter}
      theme="dark"
      reducedMotion={props.reducedMotion ?? true}
      ultraDemo={props.ultraDemo}
    />,
  );
  return screen.findByTestId("mes-trigger");
}

async function openPopover(trigger: HTMLElement) {
  fireEvent.click(trigger);
  await screen.findByTestId("mes-effort-panel");
  return document.querySelector(".mes-popover") as HTMLElement;
}

async function waitForIdle() {
  await waitFor(() =>
    expect(screen.getByTestId("mes-trigger")).not.toHaveAttribute("aria-busy"),
  );
}

async function switchModel(modelId: string) {
  fireEvent.click(screen.getByTestId("mes-model-link"));
  await screen.findByTestId("mes-model-picker");
  const option = document.querySelector<HTMLElement>(
    `[data-testid="mes-model-option-${modelId}"]`,
  );
  if (!option) throw new Error(`model option not found: ${modelId}`);
  fireEvent.click(option);
  await waitForIdle();
}

describe("real PI config snapshot", () => {
  it("uses only canonical thinking levels from the local PI configuration", () => {
    expect(MOCK_MODELS).toHaveLength(28);
    expect(new Set(MOCK_MODELS.map((model) => model.provider))).toEqual(
      new Set([
        "Google Gemini",
        "Groq",
        "OpenAI (ChatGPT Plus/Pro)",
        "OpenCode Go",
        "qwen4-35v-a3b",
        "智谱AI",
      ]),
    );

    const canonical = new Set<string>(CANONICAL_THINKING_LEVELS);
    for (const model of MOCK_MODELS) {
      expect(model.levels.length).toBeGreaterThan(0);
      for (const level of model.levels) {
        expect(canonical.has(level.value)).toBe(true);
        expect(level.label).toBe(level.value);
        expect(level.mode).toBe(level.value === "max" ? "max" : "normal");
      }
      expect(model.levels.some((level) => level.value === "ultra")).toBe(false);
      if (model.defaultLevel !== null) {
        expect(model.levels.some((level) => level.value === model.defaultLevel)).toBe(true);
      }
    }
  });

  it("preserves each model's real level subset and default", () => {
    expect(TERRA.levels.map((level) => level.value)).toEqual([
      "off",
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
    ]);
    expect(TERRA.defaultLevel).toBe("medium");

    expect(ASTRA.levels.map((level) => level.value)).toEqual([
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
    ]);
    expect(ASTRA.defaultLevel).toBe("low");

    expect(GLM.levels.map((level) => level.value)).toEqual(["off", "medium"]);
    expect(GLM.defaultLevel).toBe("medium");

    expect(GEMINI_ARGON.levels.map((level) => level.value)).toEqual([
      "low",
      "medium",
      "high",
    ]);

    // qwen4-35b-a3b declares defaultThinkingLevel "omit", which is not one of the seven
    // visible levels; the preview falls back to its first real level ("off").
    const qwen = findMockModel("qwen4/qwen4-35b-a3b")!;
    expect(qwen.levels.map((level) => level.value)).toEqual([
      "off",
      "low",
      "medium",
      "high",
      "xhigh",
    ]);
    expect(qwen.defaultLevel).toBe("off");
  });
});

describe("capability helpers", () => {
  it("keeps a supported level, otherwise falls back to the model default", () => {
    expect(resolveLevelForModel(TERRA, "max")).toBe("max");
    expect(resolveLevelForModel(GLM, "ultra")).toBe("medium"); // invalid -> real default
    expect(resolveLevelForModel(GLM, "low")).toBe("medium");
    expect(resolveLevelForModel(NO_LEVEL_FIXTURE, "high")).toBeNull();
    expect(resolveLevelForModel(ASTRA, null)).toBe("low");
  });

  it("resolves model switches from the last confirmed selection", () => {
    const fallback = selectionForModel(
      MOCK_MODELS,
      { modelId: TERRA.id, level: "max" },
      GLM.id,
    );
    expect(fallback).toEqual({ modelId: GLM.id, level: "medium" });

    const keep = selectionForModel(
      MOCK_MODELS,
      { modelId: TERRA.id, level: "high" },
      ASTRA.id,
    );
    expect(keep).toEqual({ modelId: ASTRA.id, level: "high" });
  });
});

describe("ModelEffortSelector", () => {
  it("renders each real model's actual tier count and never invents Ultra", async () => {
    const adapter = makeAdapter({ modelId: TERRA.id, level: "medium" });
    const trigger = await renderSelector(adapter);
    await openPopover(trigger);

    let slider = await screen.findByTestId("mes-slider");
    expect(slider).toHaveAttribute("data-level-count", "6");
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuemax", "5");
    expect(screen.getByTestId("mes-effort-label")).toHaveTextContent("medium");

    fireEvent.click(screen.getByTestId("mes-model-link"));
    expect((await screen.findAllByRole("option")).length).toBe(28);
    expect(screen.queryByText("Ultra")).not.toBeInTheDocument();
    fireEvent.click(document.querySelector('[data-testid="mes-model-option-openai/gpt-6.3-astra"]')!);
    await waitForIdle();
    expect(screen.getByTestId("mes-slider")).toHaveAttribute("data-level-count", "5");
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuemax", "4");
    expect(screen.getByTestId("mes-effort-label")).toHaveTextContent("medium");

    await switchModel(GEMINI_ARGON.id);
    expect(screen.getByTestId("mes-slider")).toHaveAttribute("data-level-count", "3");
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuemax", "2");

    await switchModel(GLM.id);
    expect(screen.getByTestId("mes-slider")).toHaveAttribute("data-level-count", "2");
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuemax", "1");
    expect(screen.getByTestId("mes-effort-label")).toHaveTextContent("medium");
    expect(adapter.commitCalls).toBe(3);
  });

  it("supports a model without reasoning levels (component contract fixture)", async () => {
    const adapter = makeAdapter(
      { modelId: TERRA.id, level: "medium" },
      { models: [...MOCK_MODELS, NO_LEVEL_FIXTURE] },
    );
    const trigger = await renderSelector(adapter);
    await openPopover(trigger);
    await switchModel(NO_LEVEL_FIXTURE.id);
    expect(screen.queryByRole("slider")).not.toBeInTheDocument();
    expect(await screen.findByTestId("mes-no-levels")).toHaveTextContent("此模型不提供推理档位");
    expect(screen.getByTestId("mes-effort-label")).toHaveTextContent("标准");
    expect(screen.getByTestId("mes-trigger")).not.toHaveTextContent("medium");
  });

  it("supports keyboard tiers, commits once per change, and falls back when a level is unsupported", async () => {
    const adapter = makeAdapter({ modelId: TERRA.id, level: "medium" });
    const trigger = await renderSelector(adapter);
    await openPopover(trigger);
    const thumb = await screen.findByRole("slider");

    expect(thumb).toHaveAttribute("aria-valuenow", "2");
    fireEvent.keyDown(thumb, { key: "End" });
    await waitFor(() =>
      expect(screen.getByTestId("mes-trigger")).toHaveAttribute(
        "aria-label",
        expect.stringContaining("max"),
      ),
    );
    expect(screen.queryByTestId("mes-warning")).not.toBeInTheDocument();
    expect(screen.getByTestId("mes-slider")).toHaveAttribute("data-ultra", "false");
    await waitForIdle();
    expect(adapter.commitCalls).toBe(1);

    fireEvent.keyDown(thumb, { key: "ArrowLeft" });
    await waitFor(() => expect(screen.getByTestId("mes-effort-label")).toHaveTextContent("xhigh"));
    await waitForIdle();
    expect(adapter.commitCalls).toBe(2);

    fireEvent.keyDown(thumb, { key: "Home" });
    await waitFor(() => expect(screen.getByTestId("mes-effort-label")).toHaveTextContent("off"));
    await waitForIdle();
    expect(adapter.commitCalls).toBe(3);

    // Select max then switch to glm-4.7-flash (off / medium): max is invalid -> real default medium.
    fireEvent.keyDown(thumb, { key: "End" });
    await waitFor(() =>
      expect(screen.getByTestId("mes-trigger")).toHaveAttribute(
        "aria-label",
        expect.stringContaining("max"),
      ),
    );
    await waitForIdle();
    await switchModel(GLM.id);
    expect(screen.getByTestId("mes-trigger-model")).toHaveTextContent("glm-4.7-flash");
    expect(screen.getByTestId("mes-effort-label")).toHaveTextContent("medium");
    expect(screen.getByTestId("mes-slider")).toHaveAttribute("data-ultra", "false");
  });

  it("keeps Ultra as a preview-only visual demo on the real max level (never a new tier)", async () => {
    const adapter = makeAdapter({ modelId: ASTRA.id, level: "low" });
    const { rerender } = render(
      <ModelEffortSelector adapter={adapter} theme="dark" reducedMotion />,
    );
    const trigger = await screen.findByTestId("mes-trigger");
    await openPopover(trigger);
    const thumb = await screen.findByRole("slider");

    fireEvent.keyDown(thumb, { key: "End" }); // max
    await waitFor(() => expect(screen.getByTestId("mes-effort-label")).toHaveTextContent("max"));
    await waitForIdle();
    expect(screen.queryByTestId("mes-warning")).not.toBeInTheDocument();
    expect(screen.getByTestId("mes-slider")).toHaveAttribute("data-ultra", "false");
    expect(screen.getByTestId("mes-slider")).toHaveAttribute("data-level-count", "5");

    rerender(
      <ModelEffortSelector adapter={adapter} theme="dark" reducedMotion ultraDemo />,
    );
    expect(await screen.findByTestId("mes-warning")).toHaveTextContent(
      "Ultra 视觉演示 · 非真实档位",
    );
    expect(screen.getByTestId("mes-effort-label")).toHaveTextContent("max");
    expect(screen.getByTestId("mes-slider")).toHaveAttribute("data-ultra", "true");
    expect(screen.getByTestId("mes-slider")).toHaveAttribute("data-level-count", "5");
    expect(screen.getByTestId("mes-trigger")).toHaveAttribute(
      "aria-label",
      expect.stringContaining("Ultra 视觉演示"),
    );
    expect(await screen.findByTestId("mes-star-canvas")).toHaveAttribute(
      "data-particle-state",
      "static",
    );
    const burst = document.querySelector("[data-testid=mes-burst-canvas]");
    expect(burst?.getAttribute("data-burst-active") ?? "false").not.toBe("true");

    rerender(
      <ModelEffortSelector adapter={adapter} theme="dark" reducedMotion ultraDemo={false} />,
    );
    await waitFor(() => expect(screen.queryByTestId("mes-warning")).not.toBeInTheDocument());
    expect(screen.getByTestId("mes-effort-label")).toHaveTextContent("max");
    expect(screen.getByTestId("mes-slider")).toHaveAttribute("data-ultra", "false");
    expect(screen.getByTestId("mes-slider")).toHaveAttribute("data-level-count", "5");
  });

  it("rolls back an optimistic effort change when the backend rejects it", async () => {
    const adapter = makeAdapter({ modelId: TERRA.id, level: "medium" });
    adapter.failNextCommit = true;
    const trigger = await renderSelector(adapter);
    await openPopover(trigger);
    const thumb = await screen.findByRole("slider");

    fireEvent.keyDown(thumb, { key: "ArrowRight" }); // -> high (optimistic)
    expect(await screen.findByTestId("mes-error")).toHaveTextContent("模拟后端：推理强度保存失败");
    await waitFor(() =>
      expect(screen.getByTestId("mes-trigger")).toHaveAttribute(
        "aria-label",
        "模型与推理强度：gpt-6.1-terra，medium",
      ),
    );
    expect(screen.getByTestId("mes-effort-label")).toHaveTextContent("medium");
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuenow", "2");
    expect(adapter.commitCalls).toBe(0);
  });

  it("rolls back a failed model switch", async () => {
    const adapter = makeAdapter({ modelId: TERRA.id, level: "medium" });
    adapter.failNextCommit = true;
    const trigger = await renderSelector(adapter);
    await openPopover(trigger);

    await switchModel(GLM.id);
    expect(await screen.findByTestId("mes-error")).toHaveTextContent("模拟后端：模型切换失败");
    await waitFor(() =>
      expect(screen.getByTestId("mes-trigger-model")).toHaveTextContent("gpt-6.1-terra"),
    );
    expect(screen.getByTestId("mes-effort-label")).toHaveTextContent("medium");
  });

  it("does not render lightning/fast-mode icons anywhere in the selector", async () => {
    const adapter = makeAdapter({ modelId: TERRA.id, level: "medium" });
    const trigger = await renderSelector(adapter);
    await openPopover(trigger);
    fireEvent.click(screen.getByTestId("mes-model-link"));
    await screen.findByTestId("mes-model-picker");
    expect(document.querySelector('path[d^="M13 2"]')).toBeNull();
  });

  it("closes on Escape and outside click, restoring focus on Escape", async () => {
    const adapter = makeAdapter({ modelId: TERRA.id, level: "medium" });
    const trigger = await renderSelector(adapter);
    await openPopover(trigger);

    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("mes-effort-panel")).not.toBeInTheDocument());
    await waitFor(() => expect(document.activeElement).toBe(trigger));

    fireEvent.click(trigger);
    await screen.findByTestId("mes-effort-panel");
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(screen.queryByTestId("mes-effort-panel")).not.toBeInTheDocument());
  });

  it("search filters the real configured model list and Enter selects", async () => {
    const adapter = makeAdapter({ modelId: TERRA.id, level: "medium" });
    const trigger = await renderSelector(adapter);
    await openPopover(trigger);
    fireEvent.click(screen.getByTestId("mes-model-link"));
    const search = await screen.findByTestId("mes-model-search");
    fireEvent.change(search, { target: { value: "glm-4.7" } });
    const options = within(screen.getByTestId("mes-model-list")).getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0]).toHaveTextContent("glm-4.7-flash");
    fireEvent.keyDown(search, { key: "Enter" });
    await waitFor(() => expect(screen.queryByTestId("mes-model-picker")).not.toBeInTheDocument());
    await waitFor(() =>
      expect(screen.getByTestId("mes-trigger-model")).toHaveTextContent("glm-4.7-flash"),
    );
    expect(screen.getByTestId("mes-slider")).toHaveAttribute("data-level-count", "2");
  });
});
