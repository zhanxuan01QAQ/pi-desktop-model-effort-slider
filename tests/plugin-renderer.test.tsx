import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { onLoad, onUnload } from "../src/plugin/renderer-entry";
import type { PiRendererApi } from "../src/plugin/bridge";
import type { ComponentType } from "react";

interface SlotRegistration {
  slot: string;
  component: ComponentType<{ position: "left" | "right" }>;
  positions?: string[];
}

interface MockHostSession {
  id: string;
  providerId: string;
  modelId: string;
  thinkingLevel: string;
}

const HOST_MODELS = [
  {
    key: "openai/gpt-6.1-terra",
    providerId: "openai",
    providerName: "OpenAI (ChatGPT Plus/Pro)",
    modelId: "gpt-6.1-terra",
    supportsReasoning: true,
    thinkingLevels: ["off", "low", "medium", "high", "xhigh", "max"],
  },
  {
    key: "openai/gpt-6.3-astra",
    providerId: "openai",
    providerName: "OpenAI (ChatGPT Plus/Pro)",
    modelId: "gpt-6.3-astra",
    supportsReasoning: true,
    thinkingLevels: ["low", "medium", "high", "xhigh", "max"],
  },
  {
    key: "zhipu/glm-4.7-flash",
    providerId: "zhipu",
    providerName: "智谱AI",
    modelId: "glm-4.7-flash",
    supportsReasoning: true,
    thinkingLevels: ["off", "medium"],
  },
];

function setupHost(options: { ultraDemo?: boolean } = {}) {
  const session: MockHostSession = {
    id: "sess-1",
    providerId: "openai",
    modelId: "gpt-6.1-terra",
    thinkingLevel: "medium",
  };
  const defaults = new Map([
    ["openai/gpt-6.1-terra", "medium"],
    ["openai/gpt-6.3-astra", "low"],
    ["zhipu/glm-4.7-flash", "medium"],
  ]);
  const configureCalls: Array<{ sessionId: string; config: Record<string, unknown> }> = [];

  document.body.innerHTML =
    '<div class="session-pane" data-visible="true" data-session-pane="sess-1"></div><div class="composer-right"></div>';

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
        return { ok: true, data: { session: { ...session } } };
      }
      if (channel === "pi-desktop/providers/list") {
        return {
          ok: true,
          data: {
            providers: ["openai", "zhipu"].map((providerId) => ({
              id: providerId,
              models: [...defaults.entries()]
                .filter(([key]) => key.startsWith(`${providerId}/`))
                .map(([key, defaultThinkingLevel]) => ({
                  id: key.slice(providerId.length + 1),
                  defaultThinkingLevel,
                })),
            })),
          },
        };
      }
      if (channel === "pi-desktop/session/configureModel") {
        const sessionId = args[0] as string;
        const config = args[1] as Record<string, unknown>;
        configureCalls.push({ sessionId, config });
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
    on: vi.fn(() => () => {}),
  };
  (window as unknown as { piDesktop?: unknown }).piDesktop = bridge;

  let registration: SlotRegistration | null = null;
  const disposeSlot = vi.fn();
  const pi: PiRendererApi = {
    plugin: { id: "io.github.zhanxuan01qaq.model-effort-slider", version: "0.1.2" },
    slots: {
      register(entry: unknown) {
        registration = entry as SlotRegistration;
        return disposeSlot;
      },
    },
    dispatch: vi.fn(async (action: string, payload: unknown) => {
      if (action !== "plugin.call") throw new Error(`unexpected action ${action}`);
      const { method } = payload as { method: string };
      if (method === "models.list") return { models: HOST_MODELS };
      if (method === "preferences.get") return { ultraDemo: options.ultraDemo === true };
      if (method === "session.active") return { sessionId: "sess-1" };
      throw new Error(`unexpected method ${method}`);
    }),
  };
  return { pi, registration: () => registration, disposeSlot, configureCalls, bridge };
}

afterEach(() => {
  cleanup();
  onUnload();
  delete (window as unknown as { piDesktop?: unknown }).piDesktop;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("PI-Desktop plugin renderer entry", () => {
  it("registers a composerControl slot, reflects real host state and cleans up on unload", async () => {
    const host = setupHost();
    onLoad(host.pi);

    expect(host.registration()?.slot).toBe("composerControl");
    expect(host.registration()?.positions).toEqual(["right"]);
    expect(document.head.querySelector("style[data-pmes-style]")).not.toBeNull();

    const Component = host.registration()!.component;
    render(<Component position="right" />);

    await waitFor(() =>
      expect(screen.getByTestId("mes-trigger-model")).toHaveTextContent("gpt-6.1-terra"),
    );
    expect(screen.getByTestId("mes-trigger-level")).toHaveTextContent("medium");
    expect(document.documentElement.getAttribute("data-pmes-active")).toBe("true");
    expect(document.querySelector(".pmes-composer-host[data-pi-model-effort]")).not.toBeNull();

    fireEvent.click(screen.getByTestId("mes-trigger"));
    const slider = await screen.findByTestId("mes-slider");
    expect(slider).toHaveAttribute("data-level-count", "6");
    expect(document.querySelector(".mes-model-thinking")).toBeNull();

    fireEvent.keyDown(screen.getByRole("slider"), { key: "End" });
    await waitFor(() =>
      expect(screen.getByTestId("mes-effort-label")).toHaveTextContent("max"),
    );
    await waitFor(() =>
      expect(host.configureCalls).toEqual([
        {
          sessionId: "sess-1",
          config: { providerId: "openai", modelId: "gpt-6.1-terra", thinkingLevel: "max" },
        },
      ]),
    );

    // Switch to a model that does not support max: the adapter omits
    // thinkingLevel so the host resolves the real default (medium).
    fireEvent.click(screen.getByTestId("mes-model-link"));
    await screen.findByTestId("mes-model-picker");
    fireEvent.click(document.querySelector('[data-testid="mes-model-option-zhipu/glm-4.7-flash"]')!);
    await waitFor(() =>
      expect(screen.getByTestId("mes-effort-label")).toHaveTextContent("medium"),
    );
    expect(host.configureCalls.at(-1)).toEqual({
      sessionId: "sess-1",
      config: { providerId: "zhipu", modelId: "glm-4.7-flash" },
    });
    expect("thinkingLevel" in host.configureCalls.at(-1)!.config).toBe(false);
    expect(screen.getByTestId("mes-slider")).toHaveAttribute("data-level-count", "2");

    cleanup();
    onUnload();
    expect(host.disposeSlot).toHaveBeenCalledTimes(1);
    expect(document.head.querySelector("style[data-pmes-style]")).toBeNull();
    expect(document.documentElement.getAttribute("data-pmes-active")).toBeNull();
  });

  it("applies the ultraDemo plugin setting only as a visual on the real max level", async () => {
    const host = setupHost({ ultraDemo: true });
    onLoad(host.pi);
    const Component = host.registration()!.component;
    render(<Component position="right" />);

    await waitFor(() =>
      expect(screen.getByTestId("mes-trigger-model")).toHaveTextContent("gpt-6.1-terra"),
    );
    fireEvent.click(screen.getByTestId("mes-trigger"));
    await screen.findByTestId("mes-effort-label");
    fireEvent.keyDown(screen.getByRole("slider"), { key: "End" });

    await waitFor(() =>
      expect(screen.getByTestId("mes-warning")).toHaveTextContent("Ultra 视觉演示 · 非真实档位"),
    );
    expect(screen.getAllByTestId("mes-effort-label").some((node) => node.textContent === "max")).toBe(true);
    expect(screen.getByTestId("mes-slider")).toHaveAttribute("data-ultra", "true");
    expect(screen.getByTestId("mes-slider")).toHaveAttribute("data-level-count", "6");
    expect([...document.querySelectorAll("[data-testid^=mes-tick-]")]).toHaveLength(6);
  });
});
