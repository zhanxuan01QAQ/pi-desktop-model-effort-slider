import type {
  EffortLevel,
  ModelCapability,
  ModelEffortSelection,
} from "./types";

export function findModel(
  models: readonly ModelCapability[],
  modelId: string | null | undefined,
): ModelCapability | null {
  if (!modelId) return null;
  return models.find((model) => model.id === modelId) ?? null;
}

export function findLevel(
  model: ModelCapability | null,
  levelValue: string | null | undefined,
): EffortLevel | null {
  if (!model || !levelValue) return null;
  return model.levels.find((level) => level.value === levelValue) ?? null;
}

/**
 * Resolve the level a model should use for a requested value.
 *
 * - A model with no reasoning levels always resolves to `null`.
 * - Keep the requested level when the model supports it.
 * - Otherwise fall back to the model's declared default, then its first level.
 */
export function resolveLevelForModel(
  model: ModelCapability,
  requested: string | null | undefined,
): string | null {
  if (!model.levels.length) return null;
  if (requested && model.levels.some((level) => level.value === requested)) {
    return requested;
  }
  if (
    model.defaultLevel &&
    model.levels.some((level) => level.value === model.defaultLevel)
  ) {
    return model.defaultLevel;
  }
  return model.levels[0]?.value ?? null;
}

export function normalizeSelection(
  models: readonly ModelCapability[],
  selection: ModelEffortSelection,
  fallbackModelId?: string,
): ModelEffortSelection {
  const model =
    findModel(models, selection.modelId) ??
    findModel(models, fallbackModelId) ??
    models[0] ??
    null;
  if (!model) return { modelId: selection.modelId, level: null };
  return {
    modelId: model.id,
    level: resolveLevelForModel(model, selection.level),
  };
}

export function selectionForModel(
  models: readonly ModelCapability[],
  current: ModelEffortSelection,
  nextModelId: string,
): ModelEffortSelection {
  const nextModel = findModel(models, nextModelId);
  if (!nextModel) return current;
  return {
    modelId: nextModel.id,
    level: resolveLevelForModel(nextModel, current.level),
  };
}

export function modelSupportsUltra(model: ModelCapability | null): boolean {
  return !!model?.levels.some(
    (level) => level.mode === "ultra" || level.mode === "special",
  );
}

export function isUltraLevel(level: EffortLevel | null): boolean {
  return level?.mode === "ultra";
}
