export type EffortMode = "normal" | "max" | "ultra" | "special";

export interface EffortLevel {
  /** Backend-defined value. Demo uses stable mock values; the real adapter maps Pi thinking levels. */
  value: string;
  /** User-facing label in the active locale. */
  label: string;
  mode: EffortMode;
  /** Optional warning shown beside the effort label when this level is active. */
  warning?: string;
  /** Visual capability: continuous sparkle layer inside the filled track. */
  particleEnabled?: boolean;
}

export interface OptionalSpecialMode {
  id: string;
  label: string;
}

export interface ModelCapability {
  id: string;
  name: string;
  provider: string;
  levels: EffortLevel[];
  defaultLevel: string | null;
  supportsReasoning?: boolean;
  /** Only rendered when the backend explicitly declares it. */
  optionalSpecialMode?: OptionalSpecialMode;
  description?: string;
}

export interface ModelEffortSelection {
  modelId: string;
  level: string | null;
}

export interface ModelEffortAdapter {
  listModels(): Promise<ModelCapability[]>;
  getSelection(): Promise<ModelEffortSelection>;
  /** Persist the chosen reasoning level. Rejecting must leave the previous selection untouched on the backend. */
  setEffort(next: ModelEffortSelection): Promise<ModelEffortSelection>;
  /** Persist the chosen model together with the resolved level. */
  setModel(next: ModelEffortSelection): Promise<ModelEffortSelection>;
  /** Optional: only used when a model declares optionalSpecialMode. */
  /** Optional: follow external host changes (session switch, model changed elsewhere). */
  /**
   * Optional: follow external host changes (session switch, model/level changed
   * elsewhere). Adapters may pass the already-read selection snapshot so the
   * selector does not issue a second read; legacy no-arg notifications still work.
   */
  subscribe?(listener: (selection?: ModelEffortSelection) => void): () => void;
  setSpecialMode?(modelId: string, specialId: string | null): Promise<ModelEffortSelection>;
}
