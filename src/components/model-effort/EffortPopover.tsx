import {
  useEffect,
  useLayoutEffect,
  useState,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { EffortLabel } from "./EffortLabel";
import { EffortSlider } from "./EffortSlider";
import { ModelPicker } from "./ModelPicker";
import { EFFORT_TOKENS } from "./effort-tokens";
import type {
  EffortLevel,
  ModelCapability,
} from "./types";

interface EffortPopoverProps {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  popoverRef: RefObject<HTMLDivElement | null>;
  theme: "dark" | "light";
  reducedMotion: boolean;
  view: "effort" | "models";
  models: readonly ModelCapability[];
  model: ModelCapability | null;
  level: EffortLevel | null;
  levels: readonly EffortLevel[];
  valueIndex: number;
  pending: boolean;
  error: string | null;
  onPreviewIndex: (index: number) => void;
  onCommitIndex: (index: number) => void;
  onOpenModels: () => void;
  onSelectModel: (modelId: string) => void;
}

interface PopoverPosition {
  left: number;
  top?: number;
  bottom?: number;
  placement: "top" | "bottom";
}

const GAP = 10;
const MARGIN = 8;

/**
 * Anchored popover rendered as a portal. It excludes itself from the normal
 * composer flow, has no full-screen backdrop, and grows upward because it is
 * anchored to the trigger's top edge (bottom + transform-origin at the bottom).
 */
export function EffortPopover({
  open,
  anchorRef,
  popoverRef,
  theme,
  reducedMotion,
  view,
  models,
  model,
  level,
  levels,
  valueIndex,
  pending,
  error,
  onPreviewIndex,
  onCommitIndex,
  onOpenModels,
  onSelectModel,
}: EffortPopoverProps) {
  const [position, setPosition] = useState<PopoverPosition>({
    left: MARGIN,
    bottom: GAP,
    placement: "top",
  });

  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const anchor = anchorRef.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const width = EFFORT_TOKENS.panelWidth;
      const maxLeft = Math.max(MARGIN, window.innerWidth - width - MARGIN);
      const left = Math.min(Math.max(MARGIN, rect.right - width), maxLeft);
      // Prefer opening upward; fall back below only when there is not enough room.
      const placement: "top" | "bottom" = rect.top >= 190 ? "top" : "bottom";
      if (placement === "top") {
        setPosition({
          left,
          bottom: window.innerHeight - rect.top + GAP,
          placement,
        });
      } else {
        setPosition({
          left,
          top: rect.bottom + GAP,
          placement,
        });
      }
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
      viewport?.removeEventListener("resize", update);
      viewport?.removeEventListener("scroll", update);
    };
  }, [open, anchorRef, view]);

  // Move keyboard focus into the panel when it opens or switches view.
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(
      () => {
        const root = popoverRef.current;
        if (!root) return;
        if (view === "models") {
          root
            .querySelector<HTMLInputElement>('input[type="search"]')
            ?.focus({ preventScroll: true });
        } else {
          const target =
            root.querySelector<HTMLElement>('[role="slider"]') ??
            root.querySelector<HTMLElement>('[data-testid="mes-model-link"]');
          target?.focus({ preventScroll: true });
        }
      },
      reducedMotion ? 0 : 80,
    );
    return () => window.clearTimeout(timer);
  }, [open, view, model?.id, reducedMotion, popoverRef]);

  if (typeof document === "undefined") return null;

  const isUltra = level?.mode === "ultra";
  const hasLevels = !!model && levels.length > 0;
  const warning = level?.warning;

  const positionStyle =
    position.placement === "top"
      ? { left: position.left, bottom: position.bottom }
      : { left: position.left, top: position.top };

  const portal = (
    <AnimatePresence>
      {open ? (
        <motion.div
          key="mes-popover"
          ref={popoverRef}
          id="mes-popover"
          className="mes-root mes-popover"
          data-mes-theme={theme}
          data-mes-reduced={reducedMotion ? "true" : "false"}
          data-view={view}
          data-ultra={isUltra ? "true" : "false"}
          data-placement={position.placement}
          role="dialog"
          aria-modal="false"
          aria-label="模型与推理强度"
          style={{
            ...positionStyle,
            transformOrigin:
              position.placement === "top" ? "bottom center" : "top center",
          }}
          initial={
            reducedMotion
              ? { opacity: 0 }
              : { opacity: 0, y: position.placement === "top" ? 4 : -4, scale: 0.97 }
          }
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={
            reducedMotion
              ? { opacity: 0 }
              : { opacity: 0, y: position.placement === "top" ? 4 : -4, scale: 0.97 }
          }
          transition={{
            duration: reducedMotion ? 0 : 0.16,
            ease: [0.22, 1, 0.36, 1],
            opacity: {
              duration: reducedMotion ? 0 : view === "effort" ? 0.16 : 0.12,
              ease: "easeOut",
            },
          }}
        >
          <AnimatePresence mode="wait" initial={false}>
            {view === "models" ? (
              <motion.div
                key="models"
                initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                transition={{ duration: reducedMotion ? 0 : 0.11, ease: "easeOut" }}
                role="group"
                aria-label="选择模型"
              >
                <ModelPicker
                  models={models}
                  selectedModelId={model?.id ?? ""}
                  onSelect={onSelectModel}
                  reducedMotion={reducedMotion}
                />
              </motion.div>
            ) : (
              <motion.div
                key="effort"
                initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                transition={{ duration: reducedMotion ? 0 : 0.11, ease: "easeOut" }}
              >
                <div className="mes-effort-panel" data-testid="mes-effort-panel">
                  <EffortLabel
                    model={model}
                    level={level}
                    isUltra={!!isUltra}
                    reducedMotion={reducedMotion}
                    pending={pending}
                    onOpenModels={onOpenModels}
                  />

                  <div className="mes-notice-area">
                    <AnimatePresence initial={false}>
                      {warning ? (
                        <motion.div
                          key="warning"
                          className="mes-notice-slot"
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{
                            duration: reducedMotion ? 0 : 0.2,
                            ease: [0.22, 1, 0.36, 1],
                          }}
                        >
                          <div
                            className="mes-warning"
                            role="note"
                            data-testid="mes-warning"
                          >
                            <span>{warning}</span>
                          </div>
                        </motion.div>
                      ) : null}
                    </AnimatePresence>

                    <AnimatePresence initial={false}>
                      {error ? (
                        <motion.div
                          key="error"
                          className="mes-notice-slot"
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{
                            duration: reducedMotion ? 0 : 0.18,
                            ease: "easeOut",
                          }}
                        >
                          <div
                            className="mes-error"
                            role="alert"
                            data-testid="mes-error"
                          >
                            {error}
                          </div>
                        </motion.div>
                      ) : null}
                    </AnimatePresence>
                  </div>

                  {hasLevels ? (
                    <div className="mes-slider-zone">
                      <EffortSlider
                        key={model?.id}
                        levels={levels}
                        valueIndex={valueIndex}
                        pending={pending}
                        reducedMotion={reducedMotion}
                        panelOpen={open}
                        onPreview={onPreviewIndex}
                        onCommit={onCommitIndex}
                      />
                    </div>
                  ) : (
                    <div className="mes-no-levels" data-testid="mes-no-levels">
                      此模型不提供推理档位
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );

  return createPortal(portal, document.body);
}
