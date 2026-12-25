// @ts-nocheck
/**
 * Performance harness for the model-effort-slider plugin renderer.
 * Runs the real plugin entry against a faithful local PI-Desktop host mock
 * (pi.models.list / plugin.call / window.piDesktop session channels) and
 * exposes counters for IPC, timers, listeners, rAF and Canvas frames.
 */
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import snapshot from "../src/mock/pi-config-snapshot.json";

const params = new URLSearchParams(location.search);
const counters = {
  pluginCalls: {},
  ipc: {},
  rafScheduled: 0,
  rafFired: 0,
  rafCancelled: 0,
  starFrames: 0,
  burstFrames: 0,
  timersCreated: { interval: 0, timeout: 0 },
  domQueries: 0,
  mutationCallbacks: 0,
  listenersAdded: 0,
  listenersRemoved: 0,
};

// ── instrumentation (installed before the plugin module loads) ──────────────
const nativeSetInterval = window.setInterval.bind(window);
const nativeClearInterval = window.clearInterval.bind(window);
const nativeSetTimeout = window.setTimeout.bind(window);
const nativeClearTimeout = window.clearTimeout.bind(window);
const activeIntervals = new Map();
const activeTimeouts = new Map();

window.setInterval = ((handler, timeout, ...args) => {
  const id = nativeSetInterval(handler, timeout, ...args);
  activeIntervals.set(id, timeout);
  counters.timersCreated.interval += 1;
  return id;
});
window.clearInterval = ((id) => {
  activeIntervals.delete(id);
  return nativeClearInterval(id);
});
window.setTimeout = ((handler, timeout, ...args) => {
  let id = 0;
  const wrapped = (...cbArgs) => {
    activeTimeouts.delete(id);
    return typeof handler === "function" ? handler(...cbArgs) : undefined;
  };
  id = nativeSetTimeout(wrapped, timeout, ...args);
  activeTimeouts.set(id, true);
  counters.timersCreated.timeout += 1;
  return id;
});
window.clearTimeout = ((id) => {
  activeTimeouts.delete(id);
  return nativeClearTimeout(id);
});

const nativeRaf = window.requestAnimationFrame.bind(window);
const nativeCaf = window.cancelAnimationFrame.bind(window);
const pendingRaf = new Set();
window.requestAnimationFrame = ((callback) => {
  let id = 0;
  id = nativeRaf((time) => {
    pendingRaf.delete(id);
    counters.rafFired += 1;
    callback(time);
  });
  pendingRaf.add(id);
  counters.rafScheduled += 1;
  return id;
});
window.cancelAnimationFrame = ((id) => {
  pendingRaf.delete(id);
  counters.rafCancelled += 1;
  return nativeCaf(id);
});

const nativeClearRect = CanvasRenderingContext2D.prototype.clearRect;
CanvasRenderingContext2D.prototype.clearRect = function (...args) {
  const testid = this.canvas?.dataset?.testid;
  if (testid === "mes-star-canvas") counters.starFrames += 1;
  else if (testid === "mes-burst-canvas") counters.burstFrames += 1;
  return nativeClearRect.apply(this, args);
};

// Count DOM query scans (both Document and Element), excluding stats() itself
// by snapshotting the counter before stats reads its own selectors.
for (const proto of [Document.prototype, Element.prototype]) {
  const nativeQuerySelector = proto.querySelector;
  proto.querySelector = function (...args) {
    counters.domQueries += 1;
    return nativeQuerySelector.apply(this, args);
  };
  const nativeQuerySelectorAll = proto.querySelectorAll;
  proto.querySelectorAll = function (...args) {
    counters.domQueries += 1;
    return nativeQuerySelectorAll.apply(this, args);
  };
}

// Track active MutationObserver / ResizeObserver instances and callbacks.
const NativeMutationObserver = window.MutationObserver;
const activeMutationObservers = new Set();
window.MutationObserver = class TrackedMutationObserver extends NativeMutationObserver {
  constructor(callback) {
    super((records, observer) => {
      counters.mutationCallbacks += 1;
      return callback(records, observer);
    });
  }
  observe(...args) {
    activeMutationObservers.add(this);
    return super.observe(...args);
  }
  disconnect() {
    activeMutationObservers.delete(this);
    return super.disconnect();
  }
};
const NativeResizeObserver = window.ResizeObserver;
const activeResizeObservers = new Set();
if (NativeResizeObserver) {
  window.ResizeObserver = class TrackedResizeObserver extends NativeResizeObserver {
    constructor(callback) {
      super(callback);
      this.__observed = new Set();
    }
    observe(target, ...args) {
      this.__observed.add(target);
      activeResizeObservers.add(this);
      return super.observe(target, ...args);
    }
    unobserve(target) {
      this.__observed.delete(target);
      if (this.__observed.size === 0) activeResizeObservers.delete(this);
      return super.unobserve(target);
    }
    disconnect() {
      this.__observed.clear();
      activeResizeObservers.delete(this);
      return super.disconnect();
    }
  };
}

// Track active listeners on window/document only.
const nativeAddEventListener = EventTarget.prototype.addEventListener;
const nativeRemoveEventListener = EventTarget.prototype.removeEventListener;
const trackedListeners = new Map();
let activeListenerCount = 0;
function listenerKey(options) {
  return typeof options === "boolean" ? options : Boolean(options?.capture);
}
function bucket(target) {
  let byType = trackedListeners.get(target);
  if (!byType) {
    byType = new Map();
    trackedListeners.set(target, byType);
  }
  return byType;
}
EventTarget.prototype.addEventListener = function (type, listener, options) {
  if ((this === window || this === document) && listener) {
    const byType = bucket(this);
    let byHandler = byType.get(type);
    if (!byHandler) {
      byHandler = new Map();
      byType.set(type, byHandler);
    }
    let caps = byHandler.get(listener);
    if (!caps) {
      caps = new Set();
      byHandler.set(listener, caps);
    }
    const cap = listenerKey(options);
    if (!caps.has(cap)) {
      caps.add(cap);
      activeListenerCount += 1;
      counters.listenersAdded += 1;
    }
  }
  return nativeAddEventListener.call(this, type, listener, options);
};
EventTarget.prototype.removeEventListener = function (type, listener, options) {
  if ((this === window || this === document) && listener) {
    const byType = trackedListeners.get(this);
    const byHandler = byType?.get(type);
    const caps = byHandler?.get(listener);
    if (caps?.delete(listenerKey(options))) {
      activeListenerCount -= 1;
      counters.listenersRemoved += 1;
      if (caps.size === 0) {
        byHandler.delete(listener);
        if (byHandler.size === 0) {
          byType.delete(type);
          if (byType.size === 0) trackedListeners.delete(this);
        }
      }
    }
  }
  return nativeRemoveEventListener.call(this, type, listener, options);
};

// Controllable visibility so hidden-page behavior can be exercised in a
// headless browser without closing the page.
let simulatedHidden = false;
Object.defineProperty(document, "hidden", { configurable: true, get: () => simulatedHidden });
Object.defineProperty(document, "visibilityState", {
  configurable: true,
  get: () => (simulatedHidden ? "hidden" : "visible"),
});

// ── host model + session mock ───────────────────────────────────────────────
const rawModels = [];
const defaultsMap = new Map();
const providerNames = new Map();
for (const provider of snapshot.providers) {
  providerNames.set(provider.slug, provider.name);
  for (const model of provider.models) {
    const key = `${provider.slug}/${model.id}`;
    rawModels.push({
      key,
      providerId: provider.slug,
      providerName: provider.name,
      modelId: model.id,
      label: `${model.id} (${provider.name})`,
      alias: "",
      supportsReasoning: model.thinkingLevels.length > 0,
      thinkingLevels: [...model.thinkingLevels],
    });
    if (model.defaultThinkingLevel && model.defaultThinkingLevel !== "omit") {
      defaultsMap.set(key, model.defaultThinkingLevel);
    }
  }
}
const providerDefaults = [];
for (const [providerId, providerName] of providerNames) {
  const models = rawModels
    .filter((item) => item.providerId === providerId)
    .map((item) => ({
      id: item.modelId,
      defaultThinkingLevel: defaultsMap.get(item.key) ?? null,
    }));
  providerDefaults.push({ id: providerId, name: providerName, models });
}

const sessions = {
  "sess-1": { id: "sess-1", providerId: "openai", modelId: "gpt-6.1-terra", thinkingLevel: "medium" },
  "sess-2": { id: "sess-2", providerId: "opencode", modelId: "gemini-4-argon", thinkingLevel: "low" },
};
let activeSessionId = "sess-1";
let ultraDemo = params.get("ultra") === "1";

function renderNativeChip() {
  const session = sessions[activeSessionId];
  const modelEl = document.querySelector(".composer-model-thinking-model");
  const levelEl = document.querySelector(".composer-model-thinking-level");
  if (modelEl && modelEl.textContent !== session.modelId) modelEl.textContent = session.modelId;
  if (levelEl && levelEl.textContent !== session.thinkingLevel) levelEl.textContent = session.thinkingLevel;
}

const hostEvents = new Map();
const bridge = {
  channels: {
    invoke: {
      sessionGet: "pi-desktop/session/get",
      sessionConfigureModel: "pi-desktop/session/configureModel",
      providersList: "pi-desktop/providers/list",
    },
    event: { sessionsChanged: "pi-desktop/session/event/changed" },
  },
  async invoke(channel, ...args) {
    counters.ipc[channel] = (counters.ipc[channel] ?? 0) + 1;
    await Promise.resolve();
    if (channel === "pi-desktop/session/get") {
      const input = args[0] ?? {};
      const session = input.id ? sessions[input.id] : null;
      if (!session) return { ok: false, error: { code: "NOT_FOUND", message: "Session not found" } };
      return { ok: true, data: { session: { ...session } } };
    }
    if (channel === "pi-desktop/providers/list") {
      return { ok: true, data: { providers: providerDefaults } };
    }
    if (channel === "pi-desktop/session/configureModel") {
      const sessionId = args[0];
      const config = args[1] ?? {};
      const session = sessions[sessionId];
      if (!session) return { ok: false, error: { code: "NOT_FOUND", message: "Session not found" } };
      session.providerId = config.providerId ?? session.providerId;
      session.modelId = config.modelId ?? session.modelId;
      const key = `${session.providerId}/${session.modelId}`;
      session.thinkingLevel =
        typeof config.thinkingLevel === "string"
          ? config.thinkingLevel
          : (defaultsMap.get(key) ?? session.thinkingLevel);
      renderNativeChip();
      return { ok: true, data: { session: { ...session } } };
    }
    return { ok: false, error: { code: "UNKNOWN", message: `unknown channel ${channel}` } };
  },
  on(channel, listener) {
    let set = hostEvents.get(channel);
    if (!set) {
      set = new Set();
      hostEvents.set(channel, set);
    }
    set.add(listener);
    return () => set.delete(listener);
  },
};
window.piDesktop = bridge;

function emitSessionsChanged() {
  const set = hostEvents.get("pi-desktop/session/event/changed");
  if (!set) return;
  for (const listener of [...set]) {
    try {
      listener({});
    } catch {
      /* listener isolation */
    }
  }
}

function sum(counts) {
  return Object.values(counts).reduce((total, value) => total + value, 0);
}

let root = null;
let onUnloadFn = null;
let pluginListenerBaseline = 0;

const perfApi = {
  ready: false,
  stats() {
    const session = sessions[activeSessionId];
    return {
      pluginCalls: { ...counters.pluginCalls },
      ipc: { ...counters.ipc },
      pluginCallTotal: sum(counters.pluginCalls),
      ipcTotal: sum(counters.ipc),
      domQueries: counters.domQueries,
      mutationCallbacks: counters.mutationCallbacks,
      observersActive: activeMutationObservers.size,
      resizeObserversActive: activeResizeObservers.size,
      listenersBaseline: pluginListenerBaseline,
      listenersPluginActive: activeListenerCount - pluginListenerBaseline,
      listenerTypes: (() => {
        const out = {};
        for (const [label, target] of [["window", window], ["document", document]]) {
          const byType = trackedListeners.get(target);
          if (!byType) continue;
          for (const [type, byHandler] of byType) {
            let count = 0;
            for (const caps of byHandler.values()) count += caps.size;
            if (count > 0) out[`${label}:${type}`] = count;
          }
        }
        return out;
      })(),
      rafScheduled: counters.rafScheduled,
      rafFired: counters.rafFired,
      rafCancelled: counters.rafCancelled,
      rafPending: pendingRaf.size,
      starFrames: counters.starFrames,
      burstFrames: counters.burstFrames,
      timers: {
        activeIntervals: activeIntervals.size,
        activeIntervalDelays: [...activeIntervals.values()],
        activeTimeouts: activeTimeouts.size,
        createdIntervals: counters.timersCreated.interval,
        createdTimeouts: counters.timersCreated.timeout,
      },
      listeners: {
        active: activeListenerCount,
        added: counters.listenersAdded,
        removed: counters.listenersRemoved,
      },
      ultraDemo,
      activeSessionId,
      session: { ...session },
      triggerModel: document.querySelector('[data-testid="mes-trigger-model"]')?.textContent ?? null,
      triggerLevel: document.querySelector('[data-testid="mes-trigger-level"]')?.textContent ?? null,
      triggerText: document.querySelector('[data-testid="mes-trigger"]')?.textContent ?? null,
      popoverOpen: Boolean(document.querySelector('[data-testid="mes-effort-panel"]')),
      panelUltra: document.querySelector("[data-testid=mes-slider]")?.getAttribute("data-ultra") ?? null,
      canvasCount: document.querySelectorAll(".mes-slider canvas").length,
      hidden: simulatedHidden,
      totalDocuments: document.querySelectorAll(".mes-popover").length,
    };
  },
  resetCounters() {
    counters.pluginCalls = {};
    counters.ipc = {};
    counters.rafScheduled = 0;
    counters.rafFired = 0;
    counters.rafCancelled = 0;
    counters.starFrames = 0;
    counters.burstFrames = 0;
    counters.timersCreated = { interval: 0, timeout: 0 };
    counters.listenersAdded = 0;
    counters.listenersRemoved = 0;
    counters.domQueries = 0;
    counters.mutationCallbacks = 0;
  },
  setHidden(value) {
    simulatedHidden = Boolean(value);
    document.dispatchEvent(new Event("visibilitychange"));
  },
  setUltraDemo(value) {
    ultraDemo = Boolean(value);
  },
  switchSession(sessionId = "sess-2") {
    if (!sessions[sessionId]) throw new Error("unknown session");
    activeSessionId = sessionId;
    const pane = document.querySelector(".session-pane");
    pane?.setAttribute("data-session-pane", sessionId);
    pane?.setAttribute("data-visible", "true");
    renderNativeChip();
    emitSessionsChanged();
    return performance.now();
  },
  changeHostSession(sessionId, patch) {
    const session = sessions[sessionId];
    if (!session) throw new Error("unknown session");
    Object.assign(session, patch);
    if (sessionId === activeSessionId) renderNativeChip();
  },
  emitSessionsChanged,
  unload() {
    if (onUnloadFn) onUnloadFn();
  },
};

const pi = {
  plugin: { id: "io.github.zhanxuan01qaq.model-effort-slider", version: "0.1.2" },
  slots: {
    register(registration) {
      const hostEl = document.getElementById("slot-host");
      if (hostEl && registration?.component) {
        root = createRoot(hostEl);
        root.render(createElement(registration.component, { position: "right" }));
      }
      return () => {
        if (root) {
          root.unmount();
          root = null;
        }
      };
    },
  },
  async dispatch(action, payload) {
    if (action !== "plugin.call") throw new Error(`unexpected action ${action}`);
    const method = payload?.method;
    counters.pluginCalls[method] = (counters.pluginCalls[method] ?? 0) + 1;
    await Promise.resolve();
    if (method === "models.list") return { models: rawModels };
    if (method === "preferences.get") return { ultraDemo };
    if (method === "session.active") return { sessionId: sessions[activeSessionId] ? activeSessionId : null };
    throw new Error(`unknown plugin.call method ${method}`);
  },
};

window.__perf = perfApi;

const pluginModule = await import("../src/plugin/renderer-entry");
onUnloadFn = pluginModule.onUnload;
pluginListenerBaseline = activeListenerCount;
pluginModule.onLoad(pi);
renderNativeChip();
perfApi.ready = true;
