import { AnimatePresence, motion } from "motion/react";
import { ChevronDownIcon } from "./icons";
import type { EffortLevel, ModelCapability } from "./types";

interface EffortLabelProps {
  model: ModelCapability | null;
  level: EffortLevel | null;
  isUltra: boolean;
  reducedMotion: boolean;
  pending: boolean;
  onOpenModels: () => void;
}

/**
 * Header of the effort panel: centered effort label and the clickable model
 * name underneath. Ultra turns the label purple. No lightning/fast-mode icon.
 */
export function EffortLabel({
  model,
  level,
  isUltra,
  reducedMotion,
  pending,
  onOpenModels,
}: EffortLabelProps) {
  const hasLevels = !!model && model.levels.length > 0;
  const displayLabel = level?.label ?? (hasLevels ? "未选择" : "标准");
  const isMax = level?.mode === "max";
  const tone = isUltra ? "is-ultra" : isMax ? "is-max" : level ? "is-normal" : "is-muted";

  return (
    <div className="mes-header">
      <div className="mes-header-main">
        <div className="mes-effort-line">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={displayLabel}
              className={`mes-effort-label ${tone}`}
              initial={reducedMotion ? false : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{ duration: reducedMotion ? 0 : 0.12, ease: "easeOut" }}
              data-testid="mes-effort-label"
            >
              {displayLabel}
            </motion.span>
          </AnimatePresence>
        </div>

        {model ? (
          <button
            type="button"
            className="mes-model-link"
            onClick={onOpenModels}
            aria-label={`切换模型，当前 ${model.name}`}
            data-testid="mes-model-link"
          >
            <span className="mes-model-link-name">{model.name}</span>
            <ChevronDownIcon size={11} className="mes-model-link-chevron" />
          </button>
        ) : null}
      </div>

      {pending ? (
        <span className="mes-pending-dot" role="status" aria-label="正在保存设置" />
      ) : null}
    </div>
  );
}
