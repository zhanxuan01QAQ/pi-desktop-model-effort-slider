import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  findModel,
  isUltraLevel,
  normalizeSelection,
  selectionForModel,
} from "./capabilities-adapter";
import { EffortPopover } from "./EffortPopover";
import { ModelEffortTrigger } from "./ModelEffortTrigger";
import type {
  ModelCapability,
  ModelEffortAdapter,
  ModelEffortSelection,
} from "./types";
import { usePrefersReducedMotion } from "./usePrefersReducedMotion";

interface ModelEffortSelectorProps {
  /** Only this adapter knows where model capabilities and selection come from. */
  adapter: ModelEffortAdapter;
  theme?: "dark" | "light";
  /** Optional override for previews/tests; defaults to prefers-reduced-motion. */
  reducedMotion?: boolean;
  /**
   * Preview-only visual demo: apply the purple/particle Ultra treatment to the
   * real `max` level. It never adds an "ultra" thinking level or changes capability data.
   */
  ultraDemo?: boolean;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return "保存失败，已恢复之前的设置";
}

/**
 * Model + tiered reasoning effort selector.
 *
 * Interaction contract:
 * - Drag previews locally; the backend commit runs only on release / keyboard /
 *   tick click (Radix `onValueCommit`).
 * - Async commits are serialized (no duplicate writes while pending).
 * - A rejected commit rolls the optimistic preview back to the last confirmed
 *   selection and shows an inline error.
 */
export function ModelEffortSelector({
  adapter,
  theme = "dark",
  reducedMotion: reducedMotionOverride,
  ultraDemo = false,
}: ModelEffortSelectorProps) {
  const systemReduced = usePrefersReducedMotion();
  const reducedMotion = reducedMotionOverride ?? systemReduced;

  const [models, setModels] = useState<ModelCapability[] | null>(null);
  const [selection, setSelection] = useState<ModelEffortSelection | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"effort" | "models">("effort");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const confirmedRef = useRef<ModelEffortSelection | null>(null);
  const pendingRef = useRef(false);
  const mountedRef = useRef(true);
  const generationRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Load capabilities + current selection from the adapter.
  useEffect(() => {
    const generation = generationRef.current + 1;
    generationRef.current = generation;
    let cancelled = false;
    setModels(null);
    setSelection(null);
    setLoadError(null);
    setError(null);
    pendingRef.current = false;
    setPending(false);
    (async () => {
      try {
        const [list, current] = await Promise.all([
          adapter.listModels(),
          adapter.getSelection(),
        ]);
        if (cancelled || generation !== generationRef.current) return;
        const normalized = normalizeSelection(list, current);
        confirmedRef.current = normalized;
        setModels(list);
        setSelection(normalized);
      } catch (loadFailure) {
        if (!cancelled && generation === generationRef.current) {
          setLoadError(errorMessage(loadFailure));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [adapter]);

  // Follow external host changes (session switches, model/level changed elsewhere)
  // without clobbering an in-flight local commit. Real adapters pass the
  // already-read snapshot, avoiding a duplicate sessionGet IPC.
  useEffect(() => {
    if (!adapter.subscribe || !models) return;
    const generation = generationRef.current;
    let cancelled = false;
    const applyExternal = (current: ModelEffortSelection | null) => {
      if (cancelled || !mountedRef.current || pendingRef.current) return;
      if (!current) return;
      if (generation !== generationRef.current) return;
      if (!findModel(models, current.modelId)) return;
      const normalized = normalizeSelection(models, current);
      confirmedRef.current = normalized;
      setSelection((previous) =>
        previous &&
        previous.modelId === normalized.modelId &&
        previous.level === normalized.level
          ? previous
          : normalized,
      );
    };
    const unsubscribe = adapter.subscribe((incoming) => {
      if (pendingRef.current) return;
      if (incoming) {
        applyExternal(incoming);
        return;
      }
      // Legacy adapters without a snapshot still work through getSelection().
      void (async () => {
        try {
          applyExternal(await adapter.getSelection());
        } catch {
          // Background sync failures are non-fatal; the next host change retries.
        }
      })();
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [adapter, models]);

  const model = useMemo(
    () => (models && selection ? findModel(models, selection.modelId) : null),
    [models, selection],
  );
  const levels = useMemo(() => {
    const base = model?.levels ?? [];
    if (!ultraDemo) return base;
    return base.map((item) =>
      item.value === "max"
        ? {
            ...item,
            mode: "ultra" as const,
            warning: "Ultra 视觉演示 · 非真实档位",
            particleEnabled: true,
          }
        : item,
    );
  }, [model, ultraDemo]);
  const level = levels.find((item) => item.value === selection?.level) ?? null;
  const valueIndex = level
    ? levels.findIndex((item) => item.value === level.value)
    : -1;
  const isUltra = isUltraLevel(level);

  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) {
      window.setTimeout(
        () => triggerRef.current?.focus({ preventScroll: true }),
        0,
      );
    }
  }, []);

  // Click outside / Escape closes the popover without touching the composer.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (popoverRef.current?.contains(target)) return;
      if (triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      close(true);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, close]);

  const handlePreviewIndex = useCallback(
    (index: number) => {
      if (!model || !selection) return;
      const nextLevel = model.levels[index];
      if (!nextLevel || nextLevel.value === selection.level) return;
      setSelection({ modelId: model.id, level: nextLevel.value });
    },
    [model, selection],
  );

  const handleCommitIndex = useCallback(
    async (index: number) => {
      if (!model || !models || !selection) return;
      const generation = generationRef.current;
      const nextLevel = model.levels[index];
      if (!nextLevel) return;
      const confirmed = confirmedRef.current ?? selection;
      const next: ModelEffortSelection = {
        modelId: model.id,
        level: nextLevel.value,
      };
      if (
        confirmed.modelId === next.modelId &&
        confirmed.level === next.level
      ) {
        return;
      }
      if (pendingRef.current) {
        setSelection(confirmed);
        return;
      }
      pendingRef.current = true;
      setPending(true);
      setError(null);
      try {
        const saved = await adapter.setEffort(next);
        if (!mountedRef.current || generation !== generationRef.current) return;
        const normalized = normalizeSelection(models, saved, model.id);
        confirmedRef.current = normalized;
        setSelection(normalized);
      } catch (commitFailure) {
        if (!mountedRef.current || generation !== generationRef.current) return;
        confirmedRef.current = confirmed;
        setSelection(confirmed);
        setError(errorMessage(commitFailure));
      } finally {
        if (generation === generationRef.current) {
          pendingRef.current = false;
          if (mountedRef.current) setPending(false);
        }
      }
    },
    [adapter, model, models, selection],
  );

  const handleSelectModel = useCallback(
    async (modelId: string) => {
      if (!models) return;
      const generation = generationRef.current;
      const confirmed = confirmedRef.current ?? selection;
      if (!confirmed) return;
      const next = selectionForModel(models, confirmed, modelId);
      if (next.modelId === confirmed.modelId) {
        setView("effort");
        return;
      }
      setView("effort");
      setError(null);
      if (pendingRef.current) return;
      pendingRef.current = true;
      setPending(true);
      setSelection(next); // optimistic; returns to the effort panel immediately
      try {
        const saved = await adapter.setModel(next);
        if (!mountedRef.current || generation !== generationRef.current) return;
        const normalized = normalizeSelection(models, saved, next.modelId);
        confirmedRef.current = normalized;
        setSelection(normalized);
      } catch (commitFailure) {
        if (!mountedRef.current || generation !== generationRef.current) return;
        confirmedRef.current = confirmed;
        setSelection(confirmed);
        setError(errorMessage(commitFailure));
      } finally {
        if (generation === generationRef.current) {
          pendingRef.current = false;
          if (mountedRef.current) setPending(false);
        }
      }
    },
    [adapter, models, selection],
  );

  const handleTriggerClick = useCallback(() => {
    setOpen((previous) => {
      const next = !previous;
      if (next) {
        setView("effort");
        setError(null);
      }
      return next;
    });
  }, []);

  const handleOpenModels = useCallback(() => {
    setError(null);
    setView("models");
  }, []);

  if (loadError) {
    return (
      <div
        className="mes-root mes-load-error"
        data-mes-theme={theme}
        role="alert"
      >
        模型配置加载失败：{loadError}
      </div>
    );
  }

  if (!models || !selection || !model) {
    return (
      <div className="mes-root" data-mes-theme={theme}>
        <button type="button" className="mes-trigger" disabled>
          <span className="mes-trigger-model">加载模型…</span>
        </button>
      </div>
    );
  }

  return (
    <div
      className="mes-root"
      data-mes-theme={theme}
      data-mes-reduced={reducedMotion ? "true" : "false"}
    >
      <ModelEffortTrigger
        ref={triggerRef}
        model={model}
        level={level}
        isUltra={isUltra}
        open={open}
        pending={pending}
        onClick={handleTriggerClick}
      />
      <EffortPopover
        open={open}
        anchorRef={triggerRef}
        popoverRef={popoverRef}
        theme={theme}
        reducedMotion={reducedMotion}
        view={view}
        models={models}
        model={model}
        level={level}
        levels={levels}
        valueIndex={valueIndex}
        pending={pending}
        error={error}
        onPreviewIndex={handlePreviewIndex}
        onCommitIndex={handleCommitIndex}
        onOpenModels={handleOpenModels}
        onSelectModel={handleSelectModel}
      />
    </div>
  );
}
