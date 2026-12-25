import { forwardRef } from "react";
import { ChevronUpIcon } from "./icons";
import type { EffortLevel, ModelCapability } from "./types";

interface ModelEffortTriggerProps {
  model: ModelCapability | null;
  level: EffortLevel | null;
  isUltra: boolean;
  open: boolean;
  pending: boolean;
  onClick: () => void;
}

/**
 * Compact composer trigger: model name + current effort.
 * No lightning icon (that symbol reads as "fast mode" in PI-Desktop).
 */
export const ModelEffortTrigger = forwardRef<HTMLButtonElement, ModelEffortTriggerProps>(
  function ModelEffortTrigger({ model, level, isUltra, open, pending, onClick }, ref) {
    const label = model?.name ?? "选择模型";
    const ariaLabel = `模型与推理强度：${label}${level ? `，${level.label}` : ""}${isUltra && level?.warning ? `，${level.warning}` : ""}`;

    return (
      <button
        ref={ref}
        type="button"
        className={`mes-trigger ${open ? "is-open" : ""} ${isUltra ? "is-ultra" : ""}`}
        onClick={onClick}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="mes-popover"
        aria-label={ariaLabel}
        aria-busy={pending || undefined}
        data-testid="mes-trigger"
      >
        <span className="mes-trigger-model" data-testid="mes-trigger-model">
          {label}
        </span>
        {level ? (
          <>
            <span className="mes-trigger-sep" aria-hidden="true">
              ·
            </span>
            <span
              className={`mes-trigger-level ${isUltra ? "is-ultra" : ""}`}
              data-testid="mes-trigger-level"
            >
              {level.label}
            </span>
          </>
        ) : null}
        <ChevronUpIcon
          size={11}
          className={`mes-trigger-chevron ${open ? "is-open" : ""}`}
        />
      </button>
    );
  },
);
