import type { RefObject } from "react";
import { motion, type MotionValue } from "motion/react";
import { EFFORT_TOKENS } from "./effort-tokens";
import type { EffortLevel } from "./types";
import { useParticleAnimation } from "./useParticleAnimation";

interface EnergyTrackProps {
  levels: readonly EffortLevel[];
  valueIndex: number;
  railWidth: number;
  fillWidth: MotionValue<number>;
  thumbOffsetX: MotionValue<number>;
  /** Current previewed/confirmed level is Ultra. */
  isUltra: boolean;
  /** Ultra layer stays mounted briefly for the exit fade (120–220 ms). */
  ultraVisual: boolean;
  burstToken: number;
  reducedMotion: boolean;
  pixelRatio: number;
  /** Panel is open; false stops the Canvas animation loop immediately. */
  active: boolean;
  starCanvasRef: RefObject<HTMLCanvasElement | null>;
  burstCanvasRef: RefObject<HTMLCanvasElement | null>;
}

/**
 * Visual layer of the effort slider:
 * capsule track, blue fill, Ultra gradient + sheen, Canvas star field,
 * step ticks and the burst Canvas overlay. The Radix input layer lives above
 * this (see EffortSlider) and all visuals use pointer-events: none.
 */
export function EnergyTrack({
  levels,
  valueIndex,
  railWidth,
  fillWidth,
  thumbOffsetX,
  isUltra,
  ultraVisual,
  burstToken,
  reducedMotion,
  active,
  starCanvasRef,
  burstCanvasRef,
  pixelRatio,
}: EnergyTrackProps) {
  useParticleAnimation({
    active: active && ultraVisual && railWidth > 0,
    ultraActive: isUltra,
    burstToken,
    reducedMotion,
    pixelRatio,
    width: railWidth,
    height: EFFORT_TOKENS.trackHeight,
    thumbOffsetX,
    thumbSize: EFFORT_TOKENS.thumbSize,
    starCanvasRef,
    burstCanvasRef,
  });

  const trackHeight = EFFORT_TOKENS.trackHeight;
  const thumbSize = EFFORT_TOKENS.thumbSize;
  const pad = EFFORT_TOKENS.burstPad;
  const count = levels.length;
  const travel = Math.max(0, railWidth - thumbSize);

  return (
    <>
      <div className="mes-track" aria-hidden="true">
        <motion.div
          className="mes-fill"
          style={{ width: fillWidth }}
          data-testid="mes-fill"
        >
          <div
            className="mes-fill-blue"
            style={{ width: railWidth, height: trackHeight }}
          />
          {ultraVisual ? (
            <motion.div
              className="mes-fill-ultra"
              style={{ width: railWidth, height: trackHeight }}
              initial={{ opacity: 0 }}
              animate={{ opacity: isUltra ? 1 : 0 }}
              transition={{
                duration: reducedMotion ? 0 : 0.16,
                ease: "easeOut",
              }}
              data-testid="mes-ultra-layer"
            >
              <div className="mes-ultra-gradient" />
              <div className="mes-ultra-sheen" />
              <div className="mes-ultra-sheen mes-ultra-sheen--slow" />
              <canvas
                ref={starCanvasRef}
                className="mes-star-canvas"
                data-testid="mes-star-canvas"
                aria-hidden="true"
                style={{ width: railWidth, height: trackHeight }}
              />
            </motion.div>
          ) : null}
        </motion.div>
      </div>

      {count > 0 && railWidth > 0 ? (
        <div className="mes-ticks" aria-hidden="true">
          {levels.map((level, index) => {
            const position =
              count > 1
                ? thumbSize / 2 + (index / (count - 1)) * travel
                : railWidth / 2;
            const passed = index <= valueIndex;
            const current = index === valueIndex;
            return (
              <span
                key={level.value}
                className={`mes-tick ${passed ? "is-passed" : ""} ${current ? "is-current" : ""}`}
                style={{ left: position }}
                data-testid={`mes-tick-${index}`}
              />
            );
          })}
        </div>
      ) : null}

      {ultraVisual ? (
        <canvas
          ref={burstCanvasRef}
          className="mes-burst-canvas"
          data-testid="mes-burst-canvas"
          aria-hidden="true"
          style={{
            width: railWidth + pad * 2,
            height: trackHeight + pad * 2,
          }}
        />
      ) : null}
    </>
  );
}
