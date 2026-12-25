import type { EffortLevel, ModelCapability } from "../components/model-effort/types";
import snapshot from "./pi-config-snapshot.json";

/**
 * Real PI-Desktop thinking-level vocabulary (identical to the settings UI):
 * off / minimal / low / medium / high / xhigh / max.
 * There is no "ultra" level in PI's configuration.
 */
export const CANONICAL_THINKING_LEVELS = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

interface SnapshotModel {
  id: string;
  displayName: string;
  defaultThinkingLevel: string | null;
  thinkingLevels: string[];
}

interface SnapshotProvider {
  name: string;
  slug: string;
  defaultModelId: string | null;
  models: SnapshotModel[];
}

export interface PiConfigSnapshot {
  capturedAt: string;
  source: string;
  providers: SnapshotProvider[];
}

export const PI_CONFIG_SNAPSHOT = snapshot as PiConfigSnapshot;

function toEffortLevel(value: string): EffortLevel {
  return {
    value,
    // Keep the real configuration's wording (lowercase keys) instead of inventing localized labels.
    label: value,
    mode: value === "max" ? "max" : "normal",
  };
}

/**
 * Build preview capabilities from the local PI-Desktop configuration snapshot.
 * Each model keeps its own real thinkingLevels subset and defaultThinkingLevel;
 * nothing is padded to a uniform tier count and no "ultra" option is fabricated.
 */
export const MOCK_MODELS: ModelCapability[] = PI_CONFIG_SNAPSHOT.providers.flatMap(
  (provider) =>
    provider.models.map<ModelCapability>((model) => {
      const levels = (model.thinkingLevels ?? []).map(toEffortLevel);
      const declaredDefault = model.defaultThinkingLevel;
      const validDefault =
        declaredDefault && levels.some((level) => level.value === declaredDefault)
          ? declaredDefault
          : null;
      return {
        id: `${provider.slug}/${model.id}`,
        name: model.displayName || model.id,
        provider: provider.name,
        description: `${provider.name} · ${levels.length} 档思考等级`,
        supportsReasoning: levels.length > 0,
        // `omit` (qwen4-35b-a3b's configured default) is not one of the seven visible levels;
        // fall back to the model's first valid level rather than inventing a new option.
        defaultLevel: validDefault ?? levels[0]?.value ?? null,
        levels,
      };
    }),
);

export const PREVIEW_INITIAL_SELECTION = {
  modelId: "openai/gpt-6.1-terra",
  level: "medium",
} as const;

export function findMockModel(id: string): ModelCapability | undefined {
  return MOCK_MODELS.find((model) => model.id === id);
}
