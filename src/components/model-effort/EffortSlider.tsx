import { useEffect, useRef, useState } from "react";
import * as SliderPrimitive from "@radix-ui/react-slider";
import {
  animate,
  motion,
  useMotionValue,
  useTransform,
} from "motion/react";
import { EFFORT_TOKENS } from "./effort-tokens";
import { EnergyTrack } from "./EnergyTrack";
import type { EffortLevel } from "./types";

interface EffortSliderProps {
  levels: readonly EffortLevel[];
  valueIndex: number;
  pending: boolean;
  reducedMotion: boolean;
  /** False while the popover is closing/unmounted: stops the Canvas loop. */
  panelOpen: boolean;
  onPreview: (index: number) => void;
  onCommit: (index: number) => void;
}

function clampIndex(index: number, count: number): number {
  return Math.min(Math.max(0, Math.round(index)), Math.max(0, count - 1));
}

/**
 * Discrete, accessible effort slider.
 *
 * - Radix Slider owns input (pointer drag, track click, keyboard, ARIA).
 * - A single normalized `progress` MotionValue drives both the blue fill width
 *   and the white thumb's x position, so they can never drift apart.
 * - Visual overlay layers are pointer-events: none.
 */
export function EffortSlider({
  levels,
  valueIndex,
  pending,
  reducedMotion,
  panelOpen,
  onPreview,
  onCommit,
}: EffortSliderProps) {
  const count = levels.length;
  const safeIndex = clampIndex(valueIndex, count);
  const currentLevel = levels[safeIndex] ?? null;
  const isUltra = currentLevel?.mode === "ultra";

  const railRef = useRef<HTMLDivElement>(null);
  const starCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const burstCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [railWidth, setRailWidth] = useState(0);
  const [pixelRatio, setPixelRatio] = useState(() =>
    typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1,
  );
  const [ultraVisual, setUltraVisual] = useState(isUltra);
  const [burstToken, setBurstToken] = useState(0);

  // Measure rail width for pixel-accurate fill/thumb/canvas geometry.
  useEffect(() => {
    const element = railRef.current;
    if (!element) return;
    const measure = () => {
      // Use layout width, not getBoundingClientRect(): the popover's scale-in
      // transform would otherwise be captured and leave fill/thumb permanently short.
      const width = element.clientWidth;
      setRailWidth((current) => (Math.abs(current - width) > 0.25 ? width : current));
    };
    measure();
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(measure);
      observer.observe(element);
    }
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  // Re-prepare Canvas backing stores when display DPR/zoom changes.
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    let media: MediaQueryList | null = null;
    const onChange = () => {
      setPixelRatio(window.devicePixelRatio || 1);
      bind();
    };
    const bind = () => {
      media?.removeEventListener("change", onChange);
      media = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      media.addEventListener("change", onChange);
    };
    bind();
    return () => media?.removeEventListener("change", onChange);
  }, []);
  // Normalized target position 0..1.
  const initialTarget =
    count > 1 ? safeIndex / (count - 1) : count === 1 ? 1 : 0;
  const progress = useMotionValue(initialTarget);
  const sizeValue = useMotionValue(railWidth);
  const hasPositionedRef = useRef(false);

  useEffect(() => {
    sizeValue.set(railWidth);
  }, [railWidth, sizeValue]);

  useEffect(() => {
    if (count === 0) return;
    const target = count > 1 ? safeIndex / (count - 1) : 1;
    if (!hasPositionedRef.current) {
      hasPositionedRef.current = true;
      progress.set(target);
      return;
    }
    if (reducedMotion) {
      progress.set(target);
      return;
    }
    const controls = animate(progress, target, {
      type: "spring",
      ...EFFORT_TOKENS.snapSpring,
    });
    return () => controls.stop();
  }, [safeIndex, count, reducedMotion, progress]);

  const thumbSize = EFFORT_TOKENS.thumbSize;
  const fillWidth = useTransform([progress, sizeValue], (values) => {
    const [position, width] = values as [number, number];
    return thumbSize / 2 + position * Math.max(0, width - thumbSize);
  });
  const thumbOffsetX = useTransform([progress, sizeValue], (values) => {
    const [position, width] = values as [number, number];
    return position * Math.max(0, width - thumbSize);
  });

  // Keep the Ultra layer mounted for the exit fade, then unmount it so the
  // Canvas loop and listeners fully stop.
  useEffect(() => {
    if (isUltra) {
      setUltraVisual(true);
      return;
    }
    if (!ultraVisual) return;
    const timer = window.setTimeout(
      () => setUltraVisual(false),
      reducedMotion ? 0 : EFFORT_TOKENS.ultraExitMs,
    );
    return () => window.clearTimeout(timer);
  }, [isUltra, ultraVisual, reducedMotion]);

  // Schedule the short burst after the thumb starts snapping into place.
  useEffect(() => {
    if (!isUltra) {
      setBurstToken(0);
      return;
    }
    if (reducedMotion) {
      setBurstToken(0);
      return;
    }
    const timer = window.setTimeout(
      () => setBurstToken((token) => token + 1),
      EFFORT_TOKENS.burstDelayMs,
    );
    return () => window.clearTimeout(timer);
  }, [isUltra, reducedMotion]);

  const handleValueChange = (values: number[]) => {
    // Keep the Radix thumb focusable during an async commit: disabling the Root
    // drops keyboard focus, which breaks rapid keyboard tier changes.
    // Duplicate writes are ignored here and in the selector instead.
    if (pending) return;
    const next = clampIndex(values[0] ?? 0, count);
    if (next !== safeIndex) onPreview(next);
  };

  const handleValueCommit = (values: number[]) => {
    if (pending) return;
    onCommit(clampIndex(values[0] ?? 0, count));
  };

  return (
    <div
      ref={railRef}
      className={`mes-slider ${isUltra ? "is-ultra" : ""}`}
      data-testid="mes-slider"
      data-level-count={count}
      data-level-value={currentLevel?.value ?? ""}
      data-ultra={isUltra ? "true" : "false"}
      data-reduced-motion={reducedMotion ? "true" : "false"}
    >
      <EnergyTrack
        levels={levels}
        valueIndex={safeIndex}
        railWidth={railWidth}
        fillWidth={fillWidth}
        thumbOffsetX={thumbOffsetX}
        pixelRatio={pixelRatio}
        isUltra={isUltra}
        ultraVisual={ultraVisual}
        burstToken={burstToken}
        reducedMotion={reducedMotion}
        active={panelOpen}
        starCanvasRef={starCanvasRef}
        burstCanvasRef={burstCanvasRef}
      />

      {count > 1 ? (
        <>
          <SliderPrimitive.Root
            className="mes-radix-root"
            value={[safeIndex]}
            min={0}
            max={count - 1}
            step={1}
            thumbAlignment="edge"
            data-pending={pending ? "true" : undefined}
            onValueChange={handleValueChange}
            onValueCommit={handleValueCommit}
            data-testid="mes-radix-root"
          >
            <SliderPrimitive.Track className="mes-radix-track">
              <SliderPrimitive.Range className="mes-radix-range" />
            </SliderPrimitive.Track>
            <SliderPrimitive.Thumb
              className="mes-radix-thumb"
              aria-label="推理强度"
              aria-valuetext={currentLevel?.label}
              data-testid="mes-radix-thumb"
            />
          </SliderPrimitive.Root>

          <motion.div
            className={`mes-thumb ${isUltra ? "is-ultra" : ""}`}
            style={{ x: thumbOffsetX }}
            data-testid="mes-thumb-visual"
            aria-hidden="true"
          />
        </>
      ) : null}
    </div>
  );
}
