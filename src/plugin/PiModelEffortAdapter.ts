import type {
  EffortLevel,
  ModelCapability,
  ModelEffortAdapter,
  ModelEffortSelection,
} from "../components/model-effort/types";
import {
  callPlugin,
  configureSessionModel,
  readHostSession,
  readProviderDefaults,
  resolveActiveSessionId,
  subscribeHostSessionsChanged,
  type HostSessionSnapshot,
} from "./bridge";

export interface RawHostModel {
  key?: string;
  providerId?: string;
  providerName?: string;
  modelId?: string;
  label?: string;
  alias?: string;
  supportsReasoning?: boolean;
  isDefault?: boolean;
  thinkingLevels?: string[];
}

interface ModelsListAnswer {
  models?: RawHostModel[];
}

export interface PiModelEffortAdapterOptions {
  /** Polling interval for external host changes; 0 disables the timer. */
  pollMs?: number;
  callPlugin?: <T>(method: string, args?: unknown) => Promise<T>;
}

function selectionFromSession(
  session: HostSessionSnapshot | null | undefined,
): ModelEffortSelection | null {
  if (!session || typeof session !== "object") return null;
  const providerId = typeof session.providerId === "string" ? session.providerId.trim() : "";
  const modelId = typeof session.modelId === "string" ? session.modelId.trim() : "";
  if (!providerId || !modelId) return null;
  const level =
    typeof session.thinkingLevel === "string" && session.thinkingLevel.trim()
      ? session.thinkingLevel.trim()
      : null;
  return { modelId: `${providerId}/${modelId}`, level };
}

function selectionKey(selection: ModelEffortSelection | null): string | null {
  return selection ? `${selection.modelId}\u0000${selection.level ?? ""}` : null;
}

function toEffortLevel(value: string): EffortLevel {
  return {
    value,
    // Keep the host's real thinking-level wording unchanged (lowercase keys).
    label: value,
    mode: value === "max" ? "max" : "normal",
  };
}

export function mapHostModels(
  rawModels: readonly RawHostModel[],
  defaults: ReadonlyMap<string, string> = new Map(),
): { models: ModelCapability[]; parts: Map<string, { providerId: string; modelId: string }> } {
  const models: ModelCapability[] = [];
  const parts = new Map<string, { providerId: string; modelId: string }>();
  const seen = new Set<string>();
  for (const raw of rawModels) {
    if (!raw || typeof raw !== "object") continue;
    const providerId = typeof raw.providerId === "string" ? raw.providerId.trim() : "";
    const modelId = typeof raw.modelId === "string" ? raw.modelId.trim() : "";
    const key =
      typeof raw.key === "string" && raw.key.trim()
        ? raw.key.trim()
        : providerId && modelId
          ? `${providerId}/${modelId}`
          : "";
    if (!key || seen.has(key)) continue;
    seen.add(key);

    const levels: EffortLevel[] = [];
    const seenLevels = new Set<string>();
    for (const value of Array.isArray(raw.thinkingLevels) ? raw.thinkingLevels : []) {
      if (typeof value !== "string") continue;
      const trimmed = value.trim();
      if (!trimmed || seenLevels.has(trimmed)) continue;
      seenLevels.add(trimmed);
      levels.push(toEffortLevel(trimmed));
    }

    const declaredDefault = defaults.get(key);
    const defaultLevel =
      declaredDefault && levels.some((level) => level.value === declaredDefault)
        ? declaredDefault
        : (levels[0]?.value ?? null);
    const alias = typeof raw.alias === "string" ? raw.alias.trim() : "";
    const label = typeof raw.label === "string" ? raw.label.trim() : "";
    const name = alias || modelId || label || key;
    const providerName =
      typeof raw.providerName === "string" && raw.providerName.trim()
        ? raw.providerName.trim()
        : providerId;
    const levelText = levels.length > 0 ? `${levels.length} 档思考等级` : "无推理档位";

    models.push({
      id: key,
      name,
      provider: providerName,
      description: providerName ? `${providerName} · ${levelText}` : levelText,
      supportsReasoning: raw.supportsReasoning === true || levels.some((level) => level.value !== "off"),
      defaultLevel,
      levels,
    });
    if (providerId && modelId) parts.set(key, { providerId, modelId });
  }
  return { models, parts };
}

/**
 * PI-Desktop adapter backed by the host's real model catalog and the same
 * session configureModel channel the native composer uses. No mock data.
 */
export class PiModelEffortAdapter implements ModelEffortAdapter {
  private models: ModelCapability[] = [];
  private parts = new Map<string, { providerId: string; modelId: string }>();
  private selectionCache: ModelEffortSelection | null = null;
  private listeners = new Set<() => void>();
  private pollTimer: number | null = null;
  private lastObservedKey: string | null = null;
  private refreshing = false;
  private committing = false;
  private unsubscribeHost: (() => void) | null = null;
  private readonly pollMs: number;
  private readonly call: <T>(method: string, args?: unknown) => Promise<T>;

  constructor(options: PiModelEffortAdapterOptions = {}) {
    this.pollMs = options.pollMs ?? 900;
    this.call =
      options.callPlugin ?? (<T>(method: string, args?: unknown) => callPlugin<T>(method, args));
  }

  async listModels(): Promise<ModelCapability[]> {
    const answer = await this.call<ModelsListAnswer | RawHostModel[]>("models.list");
    const rawModels = Array.isArray(answer) ? answer : (answer?.models ?? []);
    const defaults = await readProviderDefaults();
    const mapped = mapHostModels(rawModels, defaults);
    this.models = mapped.models;
    this.parts = mapped.parts;
    if (this.selectionCache && !this.models.some((model) => model.id === this.selectionCache?.modelId)) {
      this.selectionCache = null;
    }
    return this.models;
  }

  async getSelection(): Promise<ModelEffortSelection> {
    const { selection } = await this.readContext();
    this.selectionCache = selection;
    this.lastObservedKey = selectionKey(selection);
    return { ...selection };
  }

  async setEffort(next: ModelEffortSelection): Promise<ModelEffortSelection> {
    const target = this.models.find((model) => model.id === next.modelId);
    if (!target) throw new Error("模型不在当前可用列表中");
    const level =
      next.level && target.levels.some((item) => item.value === next.level) ? next.level : undefined;
    if (target.levels.length > 0 && !level) throw new Error("该模型不支持此推理档位");
    return this.commit(next.modelId, level);
  }

  async setModel(next: ModelEffortSelection): Promise<ModelEffortSelection> {
    const target = this.models.find((model) => model.id === next.modelId);
    if (!target) throw new Error("模型不在当前可用列表中");
    const { selection: previous } = await this.readContext();
    let level: string | undefined;
    if (previous.modelId === next.modelId) {
      if (next.level && target.levels.some((item) => item.value === next.level)) level = next.level;
      else if (target.levels.length > 0) throw new Error("该模型不支持此推理档位");
    } else if (previous.level && target.levels.some((item) => item.value === previous.level)) {
      // Keep the current level only when the new model really supports it.
      level = previous.level;
    }
    // When the current level is unsupported, omit thinkingLevel so the host
    // resolves the new model's real configured default instead of guessing.
    return this.commit(next.modelId, level);
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    if (this.listeners.size === 1) this.startWatching();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.stopWatching();
    };
  }

  private async readContext(): Promise<{ sessionId: string; selection: ModelEffortSelection }> {
    const sessionId = await resolveActiveSessionId();
    if (!sessionId) throw new Error("没有活动会话");
    const session = await readHostSession(sessionId);
    const selection = selectionFromSession(session);
    if (!selection) throw new Error("无法读取当前会话的模型配置");
    return { sessionId, selection };
  }

  private partsFor(modelId: string): { providerId: string; modelId: string } {
    const known = this.parts.get(modelId);
    if (known) return known;
    const slash = modelId.indexOf("/");
    if (slash <= 0 || slash >= modelId.length - 1) throw new Error("无法识别模型标识");
    return { providerId: modelId.slice(0, slash), modelId: modelId.slice(slash + 1) };
  }

  private async commit(modelId: string, thinkingLevel: string | undefined): Promise<ModelEffortSelection> {
    const { sessionId } = await this.readContext();
    const parts = this.partsFor(modelId);
    const config: { providerId: string; modelId: string; thinkingLevel?: string } = {
      providerId: parts.providerId,
      modelId: parts.modelId,
    };
    if (thinkingLevel) config.thinkingLevel = thinkingLevel;
    this.committing = true;
    try {
      const result = await configureSessionModel(sessionId, config);
      const switchState = result?.modelSwitch?.state;
      if (switchState === "failed") {
        throw new Error(result?.modelSwitch?.error || "当前回合未能切换模型");
      }
      const saved = selectionFromSession(result?.session) ?? {
        modelId,
        level: thinkingLevel ?? null,
      };
      this.selectionCache = saved;
      this.lastObservedKey = selectionKey(saved);
      return { ...saved };
    } finally {
      this.committing = false;
    }
  }

  private startWatching(): void {
    if (typeof window === "undefined") return;
    if (this.pollMs > 0) {
      this.pollTimer = window.setInterval(() => {
        void this.refreshExternal();
      }, this.pollMs);
    }
    window.addEventListener("focus", this.onWindowFocus);
    document.addEventListener("visibilitychange", this.onVisibilityChange);
    this.unsubscribeHost = subscribeHostSessionsChanged(() => {
      void this.refreshExternal();
    });
    void this.refreshExternal();
  }

  private stopWatching(): void {
    if (typeof window === "undefined") return;
    if (this.pollTimer !== null) {
      window.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    window.removeEventListener("focus", this.onWindowFocus);
    document.removeEventListener("visibilitychange", this.onVisibilityChange);
    this.unsubscribeHost?.();
    this.unsubscribeHost = null;
  }

  private readonly onWindowFocus = () => {
    void this.refreshExternal();
  };

  private readonly onVisibilityChange = () => {
    if (!document.hidden) void this.refreshExternal();
  };

  private async refreshExternal(): Promise<void> {
    if (this.refreshing || this.committing) return;
    if (typeof document !== "undefined" && document.hidden) return;
    this.refreshing = true;
    try {
      const sessionId = await resolveActiveSessionId();
      if (!sessionId) return;
      const next = selectionFromSession(await readHostSession(sessionId));
      if (!next) return;
      const key = selectionKey(next);
      if (key === this.lastObservedKey) return;
      this.lastObservedKey = key;
      this.selectionCache = next;
      for (const listener of [...this.listeners]) {
        try {
          listener();
        } catch {
          // Listener isolation: one failing subscriber must not stop the others.
        }
      }
    } catch {
      // Transient bridge failures are ignored; the next tick retries.
    } finally {
      this.refreshing = false;
    }
  }
}
