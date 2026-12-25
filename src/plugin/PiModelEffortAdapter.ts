import type {
  EffortLevel,
  ModelCapability,
  ModelEffortAdapter,
  ModelEffortSelection,
} from "../components/model-effort/types";
import {
  callPlugin,
  configureSessionModel,
  getActiveSessionIdFromDom,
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
  /**
   * Low-frequency fallback sync interval while the page is visible.
   * Primary sync is event driven (host session event, native chip DOM
   * observation, active pane changes, window focus/visibility). 0 disables
   * the fallback timer.
   */
  pollMs?: number;
  callPlugin?: <T>(method: string, args?: unknown) => Promise<T>;
}

interface DomState {
  sessionId: string | null;
  signature: string;
  chipPresent: boolean;
  chipModel: string;
  chipLevel: string;
}

const DEFAULT_FALLBACK_POLL_MS = 15_000;
const PROVIDER_DEFAULTS_TTL_MS = 60_000;
const PROVIDER_DEFAULTS_EMPTY_TTL_MS = 5_000;
const PROVIDER_DEFAULTS_MAX_ENTRIES = 512;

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
 *
 * Performance model:
 * - External changes are event driven (host session event, native chip DOM
 *   observation, active pane attribute changes, focus/visibility).
 * - A single low-frequency fallback timer exists only while visible; it is
 *   removed while hidden and on unsubscribe/destroy.
 * - The fallback tick compares the native state first and skips the sessionGet
 *   IPC entirely when nothing changed.
 * - Subscribers receive the already-read selection snapshot, so the component
 *   never issues a second sessionGet for the same change.
 */
export class PiModelEffortAdapter implements ModelEffortAdapter {
  private models: ModelCapability[] = [];
  private parts = new Map<string, { providerId: string; modelId: string }>();
  private selectionCache: ModelEffortSelection | null = null;
  private activeSessionId: string | null = null;
  private listeners = new Set<(selection?: ModelEffortSelection) => void>();
  private pollTimer: number | null = null;
  private lastObservedKey: string | null = null;
  private lastDomSignature: string | null = null;
  private refreshing = false;
  private refreshQueued = false;
  private refreshQueuedForce = false;
  private committing = false;
  private watching = false;
  private destroyed = false;
  private unsubscribeHost: (() => void) | null = null;
  private paneObserver: MutationObserver | null = null;
  private chipObserver: MutationObserver | null = null;
  private chipObserverTarget: Element | null = null;
  private chipElement: Element | null = null;
  private chipModelElement: Element | null = null;
  private chipLevelElement: Element | null = null;
  private providerDefaultsCache: { at: number; values: Map<string, string> } | null = null;
  private readonly pollMs: number;
  private readonly call: <T>(method: string, args?: unknown) => Promise<T>;

  constructor(options: PiModelEffortAdapterOptions = {}) {
    this.pollMs = options.pollMs ?? DEFAULT_FALLBACK_POLL_MS;
    this.call =
      options.callPlugin ?? (<T>(method: string, args?: unknown) => callPlugin<T>(method, args));
  }

  async listModels(): Promise<ModelCapability[]> {
    const answer = await this.call<ModelsListAnswer | RawHostModel[]>("models.list");
    const rawModels = Array.isArray(answer) ? answer : (answer?.models ?? []);
    const defaults = await this.loadProviderDefaults();
    const mapped = mapHostModels(rawModels, defaults);
    this.models = mapped.models;
    this.parts = mapped.parts;
    if (this.selectionCache && !this.models.some((model) => model.id === this.selectionCache?.modelId)) {
      this.selectionCache = null;
    }
    return this.models;
  }

  async getSelection(): Promise<ModelEffortSelection> {
    const { sessionId, selection } = await this.readContext();
    this.rememberSelection(sessionId, selection);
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
    // Watching keeps the cache in sync with host events/DOM. If the active
    // pane already points at a different session, read fresh; otherwise reuse
    // the cached snapshot so a normal switch issues no extra sessionGet IPC.
    const activeFromDom = getActiveSessionIdFromDom();
    const cacheFresh =
      this.selectionCache !== null &&
      (!activeFromDom || !this.activeSessionId || activeFromDom === this.activeSessionId);
    const previous = cacheFresh ? this.selectionCache! : await this.getSelection();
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

  subscribe(listener: (selection?: ModelEffortSelection) => void): () => void {
    if (this.destroyed) return () => {};
    this.listeners.add(listener);
    if (this.listeners.size === 1) this.startWatching();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.stopWatching();
    };
  }

  /** Release every timer, observer, listener and cached host snapshot. */
  destroy(): void {
    this.destroyed = true;
    this.listeners.clear();
    this.stopWatching();
    this.models = [];
    this.parts.clear();
    this.selectionCache = null;
    this.activeSessionId = null;
    this.lastObservedKey = null;
    this.lastDomSignature = null;
    this.providerDefaultsCache = null;
    this.chipObserverTarget = null;
  }

  private async loadProviderDefaults(): Promise<Map<string, string>> {
    const cached = this.providerDefaultsCache;
    if (cached) {
      const ttl = cached.values.size > 0 ? PROVIDER_DEFAULTS_TTL_MS : PROVIDER_DEFAULTS_EMPTY_TTL_MS;
      if (Date.now() - cached.at < ttl) return cached.values;
    }
    const raw = await readProviderDefaults();
    let values = raw;
    if (raw.size > PROVIDER_DEFAULTS_MAX_ENTRIES) {
      // Bounded cache: keep the host's configured order up to the cap.
      values = new Map<string, string>();
      for (const [key, value] of raw) {
        if (values.size >= PROVIDER_DEFAULTS_MAX_ENTRIES) break;
        values.set(key, value);
      }
    }
    this.providerDefaultsCache = { at: Date.now(), values };
    return values;
  }

  private rememberSelection(sessionId: string, selection: ModelEffortSelection): void {
    this.activeSessionId = sessionId;
    this.selectionCache = { ...selection };
    this.lastObservedKey = selectionKey(selection);
    this.lastDomSignature = this.readDomState().signature;
  }

  private async readContext(): Promise<{ sessionId: string; selection: ModelEffortSelection }> {
    const sessionId = await resolveActiveSessionId();
    if (!sessionId) throw new Error("没有活动会话");
    const session = await readHostSession(sessionId);
    const selection = selectionFromSession(session);
    if (!selection) throw new Error("无法读取当前会话的模型配置");
    return { sessionId, selection };
  }

  private async currentSessionIdForCommit(): Promise<string | null> {
    const fromDom = getActiveSessionIdFromDom();
    if (fromDom) {
      this.activeSessionId = fromDom;
      return fromDom;
    }
    if (this.activeSessionId) return this.activeSessionId;
    const resolved = await resolveActiveSessionId();
    if (resolved) this.activeSessionId = resolved;
    return resolved;
  }

  private partsFor(modelId: string): { providerId: string; modelId: string } {
    const known = this.parts.get(modelId);
    if (known) return known;
    const slash = modelId.indexOf("/");
    if (slash <= 0 || slash >= modelId.length - 1) throw new Error("无法识别模型标识");
    return { providerId: modelId.slice(0, slash), modelId: modelId.slice(slash + 1) };
  }

  private async commit(modelId: string, thinkingLevel: string | undefined): Promise<ModelEffortSelection> {
    const sessionId = await this.currentSessionIdForCommit();
    if (!sessionId) throw new Error("没有活动会话");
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
      this.activeSessionId = sessionId;
      this.selectionCache = { ...saved };
      this.lastObservedKey = selectionKey(saved);
      this.lastDomSignature = this.readDomState().signature;
      return { ...saved };
    } finally {
      this.committing = false;
      this.flushQueuedRefresh();
    }
  }

  private startWatching(): void {
    if (typeof window === "undefined" || this.watching || this.destroyed) return;
    this.watching = true;
    this.unsubscribeHost = subscribeHostSessionsChanged(() => {
      if (!this.watching) return;
      this.requestRefresh(true);
    });
    window.addEventListener("focus", this.onWindowFocus);
    document.addEventListener("visibilitychange", this.onVisibilityChange);
    if (document.hidden) {
      this.clearFallbackTimer();
      this.detachDomObservers();
    } else {
      this.attachDomObservers();
      this.ensureFallbackTimer();
      this.requestRefresh(false);
    }
  }

  private stopWatching(): void {
    this.watching = false;
    this.clearFallbackTimer();
    this.detachDomObservers();
    if (typeof window !== "undefined") {
      window.removeEventListener("focus", this.onWindowFocus);
      document.removeEventListener("visibilitychange", this.onVisibilityChange);
    }
    this.unsubscribeHost?.();
    this.unsubscribeHost = null;
    this.refreshQueued = false;
    this.refreshQueuedForce = false;
  }

  private readonly onWindowFocus = () => {
    this.requestRefresh(false);
  };

  private readonly onVisibilityChange = () => {
    if (document.hidden) {
      this.clearFallbackTimer();
      this.detachDomObservers();
      return;
    }
    if (!this.watching) return;
    this.attachDomObservers();
    this.ensureFallbackTimer();
    this.requestRefresh(false);
  };

  private ensureFallbackTimer(): void {
    if (
      this.pollTimer !== null ||
      this.pollMs <= 0 ||
      this.destroyed ||
      !this.watching ||
      (typeof document !== "undefined" && document.hidden)
    ) {
      return;
    }
    this.pollTimer = window.setInterval(() => {
      this.requestRefresh(false);
    }, this.pollMs);
  }

  private clearFallbackTimer(): void {
    if (this.pollTimer !== null) {
      window.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private ensureChipRefs(): void {
    if (typeof document === "undefined") {
      this.clearChipRefs();
      return;
    }
    if (
      this.chipElement?.isConnected &&
      this.chipModelElement?.isConnected &&
      this.chipLevelElement?.isConnected
    ) {
      return;
    }
    this.chipElement = document.querySelector(".composer-model-thinking");
    this.chipModelElement =
      this.chipElement?.querySelector(".composer-model-thinking-model") ?? null;
    this.chipLevelElement =
      this.chipElement?.querySelector(".composer-model-thinking-level") ?? null;
  }

  private clearChipRefs(): void {
    this.chipElement = null;
    this.chipModelElement = null;
    this.chipLevelElement = null;
  }

  private readDomState(): DomState {
    if (typeof document === "undefined") {
      return { sessionId: null, signature: "", chipPresent: false, chipModel: "", chipLevel: "" };
    }
    this.ensureChipRefs();
    const pane = document.querySelector('.session-pane[data-visible="true"]');
    const rawPaneId = pane?.getAttribute("data-session-pane");
    const sessionId = rawPaneId && rawPaneId.trim() ? rawPaneId.trim() : null;
    const chipPresent = Boolean(this.chipElement);
    const chipModel = (this.chipModelElement?.textContent ?? "").trim();
    const chipLevel = (this.chipLevelElement?.textContent ?? "").trim();
    const signature = `${sessionId ?? ""}\u0000${chipPresent ? "1" : "0"}\u0000${chipModel}\u0000${chipLevel}`;
    return { sessionId, signature, chipPresent, chipModel, chipLevel };
  }

  private domMatchesSelection(dom: DomState): boolean {
    if (!dom.chipPresent || !dom.sessionId || !this.activeSessionId || !this.selectionCache) {
      return false;
    }
    if (dom.sessionId !== this.activeSessionId) return false;
    const selected = this.selectionCache;
    const slash = selected.modelId.indexOf("/");
    const modelId = slash >= 0 ? selected.modelId.slice(slash + 1) : selected.modelId;
    const modelName = this.models.find((model) => model.id === selected.modelId)?.name;
    if (dom.chipModel !== modelId && dom.chipModel !== modelName) return false;
    return dom.chipLevel === (selected.level ?? "");
  }

  private attachDomObservers(): void {
    if (typeof document === "undefined" || !document.body) return;
    if (!this.paneObserver) {
      this.paneObserver = new MutationObserver(() => this.handleDomChange());
      this.paneObserver.observe(document.body, {
        attributes: true,
        subtree: true,
        attributeFilter: ["data-visible", "data-session-pane"],
      });
    }
    this.bindChipObserver();
  }

  private bindChipObserver(): void {
    if (
      typeof document === "undefined" ||
      !document.body ||
      this.destroyed ||
      !this.watching ||
      document.hidden
    ) {
      return;
    }
    this.ensureChipRefs();
    const root = this.chipElement;
    if (!root) {
      if (this.chipObserver) {
        this.chipObserver.disconnect();
        this.chipObserver = null;
        this.chipObserverTarget = null;
      }
      return;
    }
    if (this.chipObserver && this.chipObserverTarget === root) return;
    this.chipObserver?.disconnect();
    const observer = new MutationObserver(() => this.handleDomChange());
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    this.chipObserver = observer;
    this.chipObserverTarget = root;
  }

  private detachDomObservers(): void {
    this.paneObserver?.disconnect();
    this.paneObserver = null;
    this.chipObserver?.disconnect();
    this.chipObserver = null;
    this.chipObserverTarget = null;
    this.clearChipRefs();
  }

  private handleDomChange(): void {
    if (this.destroyed || !this.watching) return;
    if (typeof document !== "undefined" && document.hidden) return;
    this.bindChipObserver();
    this.requestRefresh(false);
  }

  private requestRefresh(force: boolean): void {
    if (this.destroyed || !this.watching) return;
    if (typeof document !== "undefined" && document.hidden) return;
    if (this.refreshing || this.committing) {
      this.refreshQueued = true;
      this.refreshQueuedForce = this.refreshQueuedForce || force;
      return;
    }
    void this.refreshExternal(force);
  }

  private flushQueuedRefresh(): void {
    if (!this.refreshQueued) return;
    const force = this.refreshQueuedForce;
    this.refreshQueued = false;
    this.refreshQueuedForce = false;
    if (this.destroyed || !this.watching) return;
    if (this.committing) {
      // Never overlap a commit; keep the queued sync for after it settles.
      this.refreshQueued = true;
      this.refreshQueuedForce = force;
      return;
    }
    if (this.refreshing) {
      this.refreshQueued = true;
      this.refreshQueuedForce = force;
      return;
    }
    if (typeof document !== "undefined" && document.hidden) return;
    void this.refreshExternal(force);
  }

  private async refreshExternal(force = false): Promise<void> {
    if (this.destroyed || !this.watching) return;
    if (typeof document !== "undefined" && document.hidden) return;
    if (this.refreshing || this.committing) {
      this.refreshQueued = true;
      this.refreshQueuedForce = this.refreshQueuedForce || force;
      return;
    }
    this.refreshing = true;
    try {
      this.bindChipObserver();
      const dom = this.readDomState();
      if (!force && dom.chipPresent) {
        if (dom.signature === this.lastDomSignature) return;
        if (this.domMatchesSelection(dom)) {
          this.lastDomSignature = dom.signature;
          return;
        }
      }
      const sessionId = dom.sessionId ?? (await resolveActiveSessionId());
      if (!sessionId) return;
      const next = selectionFromSession(await readHostSession(sessionId));
      if (!next) return;
      const key = selectionKey(next);
      const changed = key !== this.lastObservedKey || sessionId !== this.activeSessionId;
      this.activeSessionId = sessionId;
      this.selectionCache = { ...next };
      this.lastObservedKey = key;
      this.lastDomSignature = this.readDomState().signature;
      if (!changed) return;
      for (const listener of [...this.listeners]) {
        try {
          // Pass the already-read snapshot so UI subscribers do not spend a
          // second sessionGet IPC for the same external change.
          listener({ ...next });
        } catch {
          // Listener isolation: one failing subscriber must not stop the others.
        }
      }
    } catch {
      // Transient bridge failures are ignored; the next event/tick retries.
    } finally {
      this.refreshing = false;
      this.flushQueuedRefresh();
    }
  }
}
