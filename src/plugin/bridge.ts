/**
 * Bridge helpers for the PI-Desktop plugin renderer.
 *
 * - `pi.dispatch("plugin.call", ...)` reaches this plugin's own main process
 *   (real model capabilities and plugin preferences).
 * - `window.piDesktop.invoke(...)` is PI-Desktop's own preload bridge, used by
 *   the host composer itself for session model/effort configuration. Only the
 *   documented local channels for session read/configure and provider defaults
 *   are used; no network or secrets are involved.
 */

export interface PiRendererApi {
  readonly plugin: { readonly id: string; readonly version: string };
  readonly slots: {
    register(registration: unknown): () => void;
  };
  readonly ui?: {
    injectStyle?: (css: string) => () => void;
  };
  dispatch(action: string, payload: unknown): Promise<unknown>;
}

export interface HostSessionSnapshot {
  providerId?: string | null;
  modelId?: string | null;
  thinkingLevel?: string | null;
  [key: string]: unknown;
}

interface HostEnvelope<T> {
  ok: boolean;
  data?: T;
  error?: { code?: string; message?: string };
}

export interface HostConfigureResult {
  session?: HostSessionSnapshot;
  modelSwitch?: { state?: string; error?: string };
}

interface PiDesktopBridge {
  invoke?: (channel: string, ...args: unknown[]) => Promise<unknown>;
  on?: (channel: string, listener: (...args: unknown[]) => void) => (() => void) | void;
  channels?: {
    invoke?: Record<string, string>;
    event?: Record<string, string>;
  };
}

declare global {
  interface Window {
    piDesktop?: PiDesktopBridge;
  }
}

let rendererPi: PiRendererApi | null = null;
let pluginCallQueue: Promise<unknown> = Promise.resolve();

export function installRendererPi(pi: PiRendererApi): void {
  rendererPi = pi;
}

export function clearRendererPi(): void {
  rendererPi = null;
}

export function requireRendererPi(): PiRendererApi {
  if (!rendererPi) throw new Error("插件渲染层尚未加载");
  return rendererPi;
}

export function callPlugin<T>(method: string, args?: unknown): Promise<T> {
  const pi = requireRendererPi();
  // plugin.call can answer at most 2s; serialize calls from this plugin so a
  // slow host response never causes overlapping rate-limit bursts.
  const run = pluginCallQueue.then(() =>
    pi.dispatch("plugin.call", { method, args: args ?? {} }),
  );
  pluginCallQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run as Promise<T>;
}

function hostBridge(): PiDesktopBridge | null {
  return typeof window !== "undefined" ? (window.piDesktop ?? null) : null;
}

export async function invokeHost<T>(
  friendlyKey: string,
  fallbackChannel: string,
  ...args: unknown[]
): Promise<T> {
  const bridge = hostBridge();
  if (!bridge?.invoke) throw new Error("PI-Desktop 本地桥接不可用");
  const channel = bridge.channels?.invoke?.[friendlyKey] ?? fallbackChannel;
  const raw = await bridge.invoke(channel, ...args);
  if (raw && typeof raw === "object" && "ok" in raw) {
    const envelope = raw as HostEnvelope<T>;
    if (!envelope.ok) {
      const message = envelope.error?.message || "PI-Desktop 操作失败";
      const error = new Error(message) as Error & { code?: string };
      if (envelope.error?.code) error.code = envelope.error.code;
      throw error;
    }
    return envelope.data as T;
  }
  return raw as T;
}

/** The active session pane carries the real session id as a data attribute. */
export function getActiveSessionIdFromDom(): string | null {
  if (typeof document === "undefined") return null;
  const pane = document.querySelector('.session-pane[data-visible="true"]');
  const id = pane?.getAttribute("data-session-pane");
  return id && id.trim() ? id.trim() : null;
}

export async function resolveActiveSessionId(): Promise<string | null> {
  const fromDom = getActiveSessionIdFromDom();
  if (fromDom) return fromDom;
  try {
    const res = await callPlugin<{ sessionId?: string | null }>("session.active");
    const id = res?.sessionId;
    return typeof id === "string" && id.trim() ? id.trim() : null;
  } catch {
    return null;
  }
}

/** Read a session snapshot (including providerId / modelId / thinkingLevel). */
export async function readHostSession(
  sessionId: string,
): Promise<HostSessionSnapshot | null> {
  const res = await invokeHost<{ session?: HostSessionSnapshot } | HostSessionSnapshot>(
    "sessionGet",
    "pi-desktop/session/get",
    { id: sessionId, messageLimit: 1 },
  );
  const maybe = res as { session?: HostSessionSnapshot } | null;
  const session = maybe && typeof maybe === "object" && "session" in maybe ? maybe.session : maybe;
  return session && typeof session === "object" ? (session as HostSessionSnapshot) : null;
}

/**
 * Real defaultThinkingLevel per model (from the host provider configuration).
 * Missing entries are fine: the host resolves the true default on commit when
 * a model switch is sent without an explicit thinkingLevel.
 */
export async function readProviderDefaults(): Promise<Map<string, string>> {
  const defaults = new Map<string, string>();
  try {
    const res = await invokeHost<{
      providers?: Array<{
        id?: string;
        models?: Array<{ id?: string; defaultThinkingLevel?: string | null }>;
      }>;
    }>("providersList", "pi-desktop/providers/list");
    for (const provider of res?.providers ?? []) {
      const providerId = typeof provider?.id === "string" ? provider.id.trim() : "";
      if (!providerId) continue;
      for (const model of provider.models ?? []) {
        const modelId = typeof model?.id === "string" ? model.id.trim() : "";
        const level = typeof model?.defaultThinkingLevel === "string" ? model.defaultThinkingLevel.trim() : "";
        if (!modelId || !level || level === "omit") continue;
        defaults.set(`${providerId}/${modelId}`, level);
      }
    }
  } catch {
    // Provider defaults are an optional preview aid; host commit still works.
  }
  return defaults;
}

/** Same IPC the host composer uses for model/effort changes (no native confirm). */
export async function configureSessionModel(
  sessionId: string,
  config: { providerId: string; modelId: string; thinkingLevel?: string },
): Promise<HostConfigureResult> {
  return invokeHost<HostConfigureResult>(
    "sessionConfigureModel",
    "pi-desktop/session/configureModel",
    sessionId,
    config,
  );
}

export function subscribeHostSessionsChanged(listener: () => void): () => void {
  const bridge = hostBridge();
  if (!bridge?.on) return () => {};
  const channel =
    bridge.channels?.event?.sessionsChanged ?? "pi-desktop/session/event/changed";
  try {
    const off = bridge.on(channel, () => listener());
    return typeof off === "function" ? off : () => {};
  } catch {
    return () => {};
  }
}
