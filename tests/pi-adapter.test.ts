import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PiModelEffortAdapter, mapHostModels, type RawHostModel } from "../src/plugin/PiModelEffortAdapter";

interface MockSession {
  id: string;
  providerId: string;
  modelId: string;
  thinkingLevel: string;
}

const HOST_MODELS: RawHostModel[] = [
  {
    key: "openai/gpt-6.1-terra",
    providerId: "openai",
    providerName: "OpenAI (ChatGPT Plus/Pro)",
    modelId: "gpt-6.1-terra",
    label: "gpt-6.1-terra (OpenAI (ChatGPT Plus/Pro))",
    supportsReasoning: true,
    thinkingLevels: ["off", "low", "medium", "high", "xhigh", "max"],
  },
  {
    key: "openai/gpt-6.3-astra",
    providerId: "openai",
    providerName: "OpenAI (ChatGPT Plus/Pro)",
    modelId: "gpt-6.3-astra",
    label: "gpt-6.3-astra (OpenAI (ChatGPT Plus/Pro))",
    supportsReasoning: true,
    thinkingLevels: ["low", "medium", "high", "xhigh", "max"],
  },
  {
    key: "zhipu/glm-4.7-flash",
    providerId: "zhipu",
    providerName: "智谱AI",
    modelId: "glm-4.7-flash",
    label: "glm-4.7-flash (智谱AI)",
    supportsReasoning: true,
    thinkingLevels: ["off", "medium"],
  },
];

interface MockBridgeOptions {
  session?: MockSession;
  failConfigure?: string | null;
}

function installMockBridge(options: MockBridgeOptions = {}) {
  const session: MockSession = options.session ?? {
    id: "sess-1",
    providerId: "openai",
    modelId: "gpt-6.1-terra",
    thinkingLevel: "medium",
  };
  const configureCalls: Array<{ sessionId: string; config: Record<string, unknown> }> = [];
  const defaults = new Map([
    ["openai/gpt-6.1-terra", "medium"],
    ["openai/gpt-6.3-astra", "low"],
    ["zhipu/glm-4.7-flash", "medium"],
  ]);

  const bridge = {
    channels: {
      invoke: {
        sessionGet: "pi-desktop/session/get",
        sessionConfigureModel: "pi-desktop/session/configureModel",
        providersList: "pi-desktop/providers/list",
      },
      event: { sessionsChanged: "pi-desktop/session/event/changed" },
    },
    invoke: vi.fn(async (channel: string, ...args: unknown[]) => {
      if (channel === "pi-desktop/session/get") {
        const input = args[0] as { id?: string } | undefined;
        if (!input?.id || input.id !== session.id) {
          return { ok: false, error: { code: "NOT_FOUND", message: "Session not found" } };
        }
        return { ok: true, data: { session: { ...session } } };
      }
      if (channel === "pi-desktop/providers/list") {
        return {
          ok: true,
          data: {
            providers: [...new Set([...defaults.keys()].map((key) => key.split("/")[0]))].map(
              (providerId) => ({
                id: providerId,
                models: [...defaults.entries()]
                  .filter(([key]) => key.startsWith(`${providerId}/`))
                  .map(([key, defaultThinkingLevel]) => ({
                    id: key.slice(providerId.length + 1),
                    defaultThinkingLevel,
                  })),
              }),
            ),
          },
        };
      }
      if (channel === "pi-desktop/session/configureModel") {
        const sessionId = args[0] as string;
        const config = args[1] as Record<string, unknown>;
        configureCalls.push({ sessionId, config });
        if (options.failConfigure) {
          return { ok: false, error: { code: "UNSUPPORTED_THINKING_LEVEL", message: options.failConfigure } };
        }
        session.providerId = String(config.providerId ?? session.providerId);
        session.modelId = String(config.modelId ?? session.modelId);
        const key = `${session.providerId}/${session.modelId}`;
        session.thinkingLevel =
          typeof config.thinkingLevel === "string"
            ? config.thinkingLevel
            : (defaults.get(key) ?? session.thinkingLevel);
        return { ok: true, data: { session: { ...session } } };
      }
      throw new Error(`unexpected channel ${channel}`);
    }),
    on: vi.fn((_channel: string, listener: (...args: unknown[]) => void) => {
      const onFocus = () => listener();
      window.addEventListener("focus", onFocus);
      return () => window.removeEventListener("focus", onFocus);
    }),
  };

  (window as unknown as { piDesktop?: unknown }).piDesktop = bridge;
  return { bridge, session, configureCalls };
}

function installSessionPane(sessionId = "sess-1") {
  document.body.innerHTML = `<div class="session-pane" data-visible="true" data-session-pane="${sessionId}"></div>`;
}

function installNativeChip(modelId = "gpt-6.1-terra", level = "medium") {
  const chip = document.createElement("div");
  chip.className = "composer-model-thinking";
  const model = document.createElement("span");
  model.className = "composer-model-thinking-model";
  model.textContent = modelId;
  const levelEl = document.createElement("span");
  levelEl.className = "composer-model-thinking-level";
  levelEl.textContent = level;
  chip.append(model, levelEl);
  document.body.appendChild(chip);
  return { chip, model, level: levelEl };
}

function makeAdapter() {
  return new PiModelEffortAdapter({
    pollMs: 0,
    callPlugin: async <T,>() => ({ models: HOST_MODELS }) as T,
  });
}

beforeEach(() => {
  installSessionPane();
});

afterEach(() => {
  document.body.innerHTML = "";
  delete (window as unknown as { piDesktop?: unknown }).piDesktop;
  vi.restoreAllMocks();
});

describe("PI-Desktop host model mapping", () => {
  it("keeps real thinking levels, max mode and configured defaults", () => {
    const defaults = new Map([
      ["openai/gpt-6.1-terra", "medium"],
      ["openai/gpt-6.3-astra", "low"],
    ]);
    const { models, parts } = mapHostModels(HOST_MODELS, defaults);
    expect(models).toHaveLength(3);
    expect(models[0].id).toBe("openai/gpt-6.1-terra");
    expect(models[0].name).toBe("gpt-6.1-terra");
    expect(models[0].provider).toBe("OpenAI (ChatGPT Plus/Pro)");
    expect(models[0].defaultLevel).toBe("medium");
    expect(models[0].levels.map((level) => level.value)).toEqual([
      "off",
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
    ]);
    expect(models[0].levels.every((level) => level.label === level.value)).toBe(true);
    expect(models[0].levels.at(-1)?.mode).toBe("max");
    expect(models[1].defaultLevel).toBe("low");
    expect(models[1].levels.map((level) => level.value)).toEqual([
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
    ]);
    expect(models[2].levels.map((level) => level.value)).toEqual(["off", "medium"]);
    expect(models.some((model) => model.levels.some((level) => level.value === "ultra"))).toBe(false);
    expect(parts.get("openai/gpt-6.1-terra")).toEqual({
      providerId: "openai",
      modelId: "gpt-6.1-terra",
    });
  });

  it("never invents levels for a model that declares none", () => {
    const { models } = mapHostModels([
      { key: "fixture/no-thinking", providerId: "fixture", modelId: "no-thinking", thinkingLevels: [] },
    ]);
    expect(models[0].levels).toEqual([]);
    expect(models[0].defaultLevel).toBeNull();
    expect(models[0].supportsReasoning).toBe(false);
  });
});

describe("PiModelEffortAdapter", () => {
  it("loads real host models with configured default levels", async () => {
    installMockBridge();
    const adapter = makeAdapter();
    const models = await adapter.listModels();
    expect(models).toHaveLength(3);
    expect(models[0].defaultLevel).toBe("medium");
    expect(models[1].defaultLevel).toBe("low");
  });

  it("reads the active session selection through the host sessionGet channel", async () => {
    const { bridge } = installMockBridge({
      session: {
        id: "sess-1",
        providerId: "openai",
        modelId: "gpt-6.1-terra",
        thinkingLevel: "medium",
      },
    });
    const adapter = makeAdapter();
    await adapter.listModels();
    await expect(adapter.getSelection()).resolves.toEqual({
      modelId: "openai/gpt-6.1-terra",
      level: "medium",
    });
    expect(bridge.invoke).toHaveBeenCalledWith("pi-desktop/session/get", {
      id: "sess-1",
      messageLimit: 1,
    });
  });

  it("commits effort changes through the native configureModel channel", async () => {
    const { configureCalls } = installMockBridge();
    const adapter = makeAdapter();
    await adapter.listModels();
    await adapter.getSelection();
    const saved = await adapter.setEffort({ modelId: "openai/gpt-6.1-terra", level: "high" });
    expect(configureCalls).toEqual([
      {
        sessionId: "sess-1",
        config: { providerId: "openai", modelId: "gpt-6.1-terra", thinkingLevel: "high" },
      },
    ]);
    expect(saved).toEqual({ modelId: "openai/gpt-6.1-terra", level: "high" });
  });

  it("omits thinkingLevel on a model switch when the current level is unsupported, so the host picks the real default", async () => {
    const { configureCalls, session } = installMockBridge({
      session: {
        id: "sess-1",
        providerId: "openai",
        modelId: "gpt-6.3-astra",
        thinkingLevel: "max",
      },
    });
    const adapter = makeAdapter();
    await adapter.listModels();
    const saved = await adapter.setModel({ modelId: "zhipu/glm-4.7-flash", level: "medium" });
    expect(configureCalls).toEqual([
      {
        sessionId: "sess-1",
        config: { providerId: "zhipu", modelId: "glm-4.7-flash" },
      },
    ]);
    expect("thinkingLevel" in configureCalls[0].config).toBe(false);
    expect(session.thinkingLevel).toBe("medium");
    expect(saved).toEqual({ modelId: "zhipu/glm-4.7-flash", level: "medium" });
  });

  it("keeps the current level on a model switch when the new model supports it", async () => {
    const { configureCalls } = installMockBridge({
      session: {
        id: "sess-1",
        providerId: "openai",
        modelId: "gpt-6.1-terra",
        thinkingLevel: "high",
      },
    });
    const adapter = makeAdapter();
    await adapter.listModels();
    const saved = await adapter.setModel({ modelId: "openai/gpt-6.3-astra", level: "high" });
    expect(configureCalls[0].config).toEqual({
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      thinkingLevel: "high",
    });
    expect(saved).toEqual({ modelId: "openai/gpt-6.3-astra", level: "high" });
  });

  it("rejects unsupported effort levels before calling the host", async () => {
    const { bridge } = installMockBridge();
    const adapter = makeAdapter();
    await adapter.listModels();
    await adapter.getSelection();
    await expect(
      adapter.setEffort({ modelId: "zhipu/glm-4.7-flash", level: "high" }),
    ).rejects.toThrow("该模型不支持此推理档位");
    expect(bridge.invoke).not.toHaveBeenCalledWith(
      "pi-desktop/session/configureModel",
      expect.anything(),
      expect.anything(),
    );
  });

  it("surfaces host errors and leaves the committed selection untouched", async () => {
    installMockBridge({ failConfigure: "思考等级不受支持" });
    const adapter = makeAdapter();
    await adapter.listModels();
    await adapter.getSelection();
    await expect(
      adapter.setEffort({ modelId: "openai/gpt-6.1-terra", level: "max" }),
    ).rejects.toThrow("思考等级不受支持");
    const selection = await adapter.getSelection();
    expect(selection).toEqual({ modelId: "openai/gpt-6.1-terra", level: "medium" });
  });

  it("notifies subscribers when the host session changes elsewhere", async () => {
    const { session } = installMockBridge();
    const adapter = makeAdapter();
    await adapter.listModels();
    await adapter.getSelection();
    const listener = vi.fn();
    const unsubscribe = adapter.subscribe(listener);
    expect(listener).not.toHaveBeenCalled();

    session.thinkingLevel = "xhigh";
    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(listener).toHaveBeenCalledTimes(1));
    await expect(adapter.getSelection()).resolves.toEqual({
      modelId: "openai/gpt-6.1-terra",
      level: "xhigh",
    });

    unsubscribe();
    session.thinkingLevel = "low";
    window.dispatchEvent(new Event("focus"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("skips redundant sessionGet reads and passes one snapshot per event-driven change", async () => {
    const { bridge, session } = installMockBridge();
    // This test isolates the adapter's own focus/DOM paths; the generic mock
    // bridge emits a host event on focus, which would legitimately force a read.
    bridge.on.mockImplementation(() => () => {});
    const chip = installNativeChip("gpt-6.1-terra", "medium");
    const adapter = makeAdapter();
    await adapter.listModels();
    await adapter.getSelection();
    bridge.invoke.mockClear();
    const listener = vi.fn();
    const unsubscribe = adapter.subscribe(listener);
    await Promise.resolve();
    await Promise.resolve();
    expect(listener).not.toHaveBeenCalled();
    expect(
      bridge.invoke.mock.calls.filter((call) => call[0] === "pi-desktop/session/get"),
    ).toHaveLength(0);

    // Focus without a native change stays IPC-free.
    window.dispatchEvent(new Event("focus"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(
      bridge.invoke.mock.calls.filter((call) => call[0] === "pi-desktop/session/get"),
    ).toHaveLength(0);

    // External change updates the native chip and host session; one read, one snapshot.
    session.thinkingLevel = "xhigh";
    chip.level.textContent = "xhigh";
    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(listener).toHaveBeenCalledTimes(1));
    expect(listener.mock.calls[0]?.[0]).toEqual({
      modelId: "openai/gpt-6.1-terra",
      level: "xhigh",
    });
    expect(
      bridge.invoke.mock.calls.filter((call) => call[0] === "pi-desktop/session/get"),
    ).toHaveLength(1);
    unsubscribe();
  });

  it("commits from the cached session without an extra sessionGet", async () => {
    const { bridge } = installMockBridge();
    const adapter = makeAdapter();
    await adapter.listModels();
    await adapter.getSelection();
    bridge.invoke.mockClear();
    const saved = await adapter.setEffort({ modelId: "openai/gpt-6.1-terra", level: "high" });
    expect(saved).toEqual({ modelId: "openai/gpt-6.1-terra", level: "high" });
    expect(bridge.invoke).toHaveBeenCalledTimes(1);
    expect(bridge.invoke).toHaveBeenCalledWith(
      "pi-desktop/session/configureModel",
      "sess-1",
      { providerId: "openai", modelId: "gpt-6.1-terra", thinkingLevel: "high" },
    );
  });

  it("keeps only a low-frequency fallback timer, pauses it while hidden and clears it on destroy", async () => {
    const originalHidden = Object.getOwnPropertyDescriptor(document, "hidden");
    vi.useFakeTimers();
    try {
      installMockBridge();
      const adapter = new PiModelEffortAdapter({
        callPlugin: async <T,>() => ({ models: HOST_MODELS }) as T,
      });
      await adapter.listModels();
      await adapter.getSelection();
      const listener = vi.fn();
      const unsubscribe = adapter.subscribe(listener);
      expect(vi.getTimerCount()).toBeGreaterThanOrEqual(1);

      // 14s is still inside the 15s fallback window.
      await vi.advanceTimersByTimeAsync(14_000);
      expect(listener).not.toHaveBeenCalled();

      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
      expect(vi.getTimerCount()).toBe(0);

      Object.defineProperty(document, "hidden", { configurable: true, value: false });
      document.dispatchEvent(new Event("visibilitychange"));
      expect(vi.getTimerCount()).toBeGreaterThanOrEqual(1);

      adapter.destroy();
      unsubscribe();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
      if (originalHidden) Object.defineProperty(document, "hidden", originalHidden);
      else delete (document as unknown as { hidden?: boolean }).hidden;
    }
  });

  it("surfaces a missing active session and missing local bridge clearly", async () => {
    installMockBridge();
    document.body.innerHTML = "";
    const adapter = makeAdapter();
    await adapter.listModels();
    await expect(adapter.getSelection()).rejects.toThrow("没有活动会话");

    installSessionPane();
    delete (window as unknown as { piDesktop?: unknown }).piDesktop;
    await expect(adapter.getSelection()).rejects.toThrow("PI-Desktop 本地桥接不可用");
  });
});
