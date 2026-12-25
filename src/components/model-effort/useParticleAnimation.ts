import { useEffect, useRef, type RefObject } from "react";
import type { MotionValue } from "motion/react";
import { EFFORT_TOKENS } from "./effort-tokens";

interface StarParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  baseAlpha: number;
  phase: number;
  speed: number;
}

interface BurstParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  life: number;
}

interface BurstState {
  start: number;
  particles: BurstParticle[];
}

export interface ParticleAnimationOptions {
  /** Animation loop allowed: panel open and the Ultra layer is mounted (including exit fade). */
  active: boolean;
  /** Current effort mode is Ultra; burst particles may exist. */
  ultraActive: boolean;
  /** Increment to request a new short burst around the right-end thumb. */
  burstToken: number;
  reducedMotion: boolean;
  pixelRatio: number;
  /** CSS pixel width of the rail (not including the burst canvas padding). */
  width: number;
  /** CSS pixel height of the rail (24). */
  height: number;
  /** Horizontal offset (x) of the thumb within the rail, in CSS pixels. */
  thumbOffsetX: MotionValue<number>;
  thumbSize: number;
  starCanvasRef: RefObject<HTMLCanvasElement | null>;
  burstCanvasRef: RefObject<HTMLCanvasElement | null>;
}

const STAR_COLORS = ["#E4F3FF", "#FFFFFF", "#D9C8FF", "#9FD4FF"];
const BURST_COLORS = ["#FFFFFF", "#CFE6FF", "#D9C1FF", "#B891FF"];
const STAR_RANGE = { min: 24, max: 45 } as const;
const TAU = Math.PI * 2;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function randomBetween(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function pick<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)] as T;
}

function dpr(): number {
  return typeof window !== "undefined"
    ? clamp(window.devicePixelRatio || 1, 1, EFFORT_TOKENS.maxDpr)
    : 1;
}

function prepareCanvas(
  canvas: HTMLCanvasElement,
  cssWidth: number,
  cssHeight: number,
  ratioOverride?: number,
): CanvasRenderingContext2D | null {
  if (cssWidth <= 0 || cssHeight <= 0) return null;
  const ratio = clamp(ratioOverride ?? dpr(), 1, EFFORT_TOKENS.maxDpr);
  const pixelWidth = Math.max(1, Math.round(cssWidth * ratio));
  const pixelHeight = Math.max(1, Math.round(cssHeight * ratio));
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
  const styleWidth = `${cssWidth}px`;
  const styleHeight = `${cssHeight}px`;
  if (canvas.style.width !== styleWidth) canvas.style.width = styleWidth;
  if (canvas.style.height !== styleHeight) canvas.style.height = styleHeight;
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext("2d");
  } catch {
    ctx = null;
  }
  if (!ctx) return null;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, cssWidth, cssHeight);
  return ctx;
}

function clearCanvas(canvas: HTMLCanvasElement | null): void {
  if (!canvas) return;
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
  } catch {
    /* canvas may be detached during teardown */
  }
}

function makeStars(width: number, height: number): StarParticle[] {
  const count = Math.round(
    randomBetween(STAR_RANGE.min, STAR_RANGE.max),
  );
  const stars: StarParticle[] = [];
  for (let index = 0; index < count; index += 1) {
    stars.push({
      x: randomBetween(2, Math.max(2, width - 2)),
      y: randomBetween(3, Math.max(3, height - 3)),
      vx: randomBetween(-2.4, 2.4),
      vy: randomBetween(-1.1, 1.1),
      radius: randomBetween(0.5, 1.5),
      color: pick(STAR_COLORS),
      baseAlpha: randomBetween(0.35, 0.75),
      phase: randomBetween(0, TAU),
      speed: randomBetween(0.8, 2.4),
    });
  }
  return stars;
}

function drawStars(
  ctx: CanvasRenderingContext2D,
  stars: StarParticle[],
  width: number,
  height: number,
  time: number,
  dt: number,
  animate: boolean,
): void {
  ctx.clearRect(0, 0, width, height);
  for (const star of stars) {
    if (animate) {
      star.x += star.vx * dt;
      star.y += star.vy * dt;
      if (star.x < 1) {
        star.x = 1;
        star.vx = Math.abs(star.vx);
      } else if (star.x > width - 1) {
        star.x = Math.max(1, width - 1);
        star.vx = -Math.abs(star.vx);
      }
      if (star.y < 2) {
        star.y = 2;
        star.vy = Math.abs(star.vy);
      } else if (star.y > height - 2) {
        star.y = Math.max(2, height - 2);
        star.vy = -Math.abs(star.vy);
      }
    }
    const flicker = animate
      ? 0.55 + 0.45 * Math.sin(time * star.speed + star.phase)
      : 1;
    const alpha = clamp(star.baseAlpha * flicker, 0, 0.75);
    if (alpha <= 0.01) continue;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = star.color;
    ctx.beginPath();
    ctx.arc(star.x, star.y, star.radius, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/**
 * Standalone Canvas 2D particle engine for the Ultra effort track.
 *
 * - Star particles keep stable randomized attributes (position, phase, speed)
 *   initialized once per size; they drift slightly and flicker with sine alpha.
 * - Entering Ultra triggers a short-lived burst around the right-end thumb.
 * - One requestAnimationFrame loop exists only while `active` and visible; it is
 *   stopped on close/unmount/page-hidden and never triggers React re-renders.
 */
export function useParticleAnimation(options: ParticleAnimationOptions): void {
  const {
    active,
    ultraActive,
    burstToken,
    reducedMotion,
    pixelRatio,
    width,
    height,
    thumbOffsetX,
    thumbSize,
    starCanvasRef,
    burstCanvasRef,
  } = options;

  const starsRef = useRef<{ width: number; height: number; stars: StarParticle[] } | null>(
    null,
  );
  const burstRef = useRef<BurstState | null>(null);

  const ensureStars = (w: number, h: number): StarParticle[] => {
    const current = starsRef.current;
    if (current && current.width === w && current.height === h) {
      return current.stars;
    }
    const stars = makeStars(w, h);
    starsRef.current = { width: w, height: h, stars };
    return stars;
  };

  // Continuous animation loop (disabled entirely for reduced motion).
  useEffect(() => {
    if (!active || reducedMotion || width <= 0 || height <= 0) return;
    const starCanvas = starCanvasRef.current;
    if (!starCanvas) return;
    const burstCanvas = burstCanvasRef.current;
    const starPad = 0;
    const pad = EFFORT_TOKENS.burstPad;
    const starCtx = prepareCanvas(starCanvas, width, height, pixelRatio);
    if (!starCtx) {
      starCanvas.dataset.particleState = "unavailable";
      return;
    }
    const burstCtx = burstCanvas
      ? prepareCanvas(burstCanvas, width + pad * 2, height + pad * 2, pixelRatio)
      : null;
    const stars = ensureStars(width, height);
    starCanvas.dataset.particleState = "running";

    let rafId = 0;
    let lastFrame = performance.now();
    let elapsed = 0;

    const drawBurstFrame = (now: number) => {
      if (!burstCtx || !burstCanvas) return;
      const cssW = width + pad * 2;
      const cssH = height + pad * 2;
      burstCtx.clearRect(0, 0, cssW, cssH);
      const burst = burstRef.current;
      if (!burst) return;
      const ageSeconds = (now - burst.start) / 1000;
      let alive = 0;
      burstCtx.globalCompositeOperation = "lighter";
      for (const particle of burst.particles) {
        if (ageSeconds < 0 || ageSeconds >= particle.life) continue;
        alive += 1;
        const progress = ageSeconds / particle.life;
        const x = particle.x + particle.vx * ageSeconds;
        const y = particle.y + particle.vy * ageSeconds + 18 * ageSeconds * ageSeconds;
        const alpha = Math.pow(1 - progress, 1.7);
        const radius = particle.radius * (1 - progress * 0.35);
        // Soft outer glow + bright core.
        burstCtx.globalAlpha = alpha * 0.22;
        burstCtx.fillStyle = particle.color;
        burstCtx.beginPath();
        burstCtx.arc(x, y, radius * 2.6, 0, TAU);
        burstCtx.fill();
        burstCtx.globalAlpha = alpha * 0.85;
        burstCtx.beginPath();
        burstCtx.arc(x, y, radius, 0, TAU);
        burstCtx.fill();
      }
      burstCtx.globalAlpha = 1;
      burstCtx.globalCompositeOperation = "source-over";
      if (alive === 0) {
        burstRef.current = null;
        if (burstCanvas.isConnected) burstCanvas.dataset.burstActive = "false";
      }
    };

    const frame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - lastFrame) / 1000));
      lastFrame = now;
      elapsed += dt;
      drawStars(starCtx, stars, width, height, elapsed, dt, true);
      drawBurstFrame(now);
      rafId = requestAnimationFrame(frame);
    };

    const startLoop = () => {
      if (rafId || document.hidden) return;
      lastFrame = performance.now();
      rafId = requestAnimationFrame(frame);
    };
    const stopLoop = () => {
      if (!rafId) return;
      cancelAnimationFrame(rafId);
      rafId = 0;
    };
    const onVisibilityChange = () => {
      if (document.hidden) stopLoop();
      else startLoop();
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    startLoop();

    return () => {
      stopLoop();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      clearCanvas(starCanvas);
      clearCanvas(burstCanvas);
      if (starCanvas.isConnected) starCanvas.dataset.particleState = "idle";
      if (burstCanvas?.isConnected) burstCanvas.dataset.burstActive = "false";
      burstRef.current = null;
      void starPad;
    };
  }, [active, reducedMotion, width, height, pixelRatio, starCanvasRef, burstCanvasRef]);

  // Reduced motion: draw one static star field, no loop, no burst.
  useEffect(() => {
    if (!active || !reducedMotion || width <= 0 || height <= 0) return;
    const starCanvas = starCanvasRef.current;
    if (!starCanvas) return;
    const ctx = prepareCanvas(starCanvas, width, height, pixelRatio);
    starCanvas.dataset.particleState = "static";
    if (ctx) {
      const stars = ensureStars(width, height);
      drawStars(ctx, stars, width, height, 0, 0, false);
    }
    burstRef.current = null;
    const burstCanvas = burstCanvasRef.current;
    clearCanvas(burstCanvas);
    if (burstCanvas) burstCanvas.dataset.burstActive = "false";
    return () => {
      clearCanvas(starCanvas);
      clearCanvas(burstCanvas);
      if (starCanvas.isConnected) starCanvas.dataset.particleState = "idle";
    };
  }, [active, reducedMotion, width, height, pixelRatio, starCanvasRef, burstCanvasRef]);

  // Leaving Ultra: stop the burst immediately, never accumulate particles.
  useEffect(() => {
    if (ultraActive) return;
    burstRef.current = null;
    const burstCanvas = burstCanvasRef.current;
    clearCanvas(burstCanvas);
    if (burstCanvas?.isConnected) burstCanvas.dataset.burstActive = "false";
  }, [ultraActive, burstCanvasRef]);

  // Entering Ultra: spawn one short-lived burst near the right-end thumb.
  useEffect(() => {
    if (!active || reducedMotion || !ultraActive || burstToken <= 0) return;
    const burstCanvas = burstCanvasRef.current;
    const pad = EFFORT_TOKENS.burstPad;
    const centerX = thumbOffsetX.get() + thumbSize / 2 + pad;
    const centerY = height / 2 + pad;
    const [minCount, maxCount] = EFFORT_TOKENS.burstCount;
    const count = Math.round(randomBetween(minCount, maxCount));
    const [minLife, maxLife] = EFFORT_TOKENS.burstLifeMs;
    const particles: BurstParticle[] = [];
    for (let index = 0; index < count; index += 1) {
      const angle = randomBetween(0, TAU);
      const speed = randomBetween(16, 58);
      particles.push({
        x: centerX + Math.cos(angle) * 3,
        y: centerY + Math.sin(angle) * 3,
        vx: Math.cos(angle) * speed - 5,
        vy: Math.sin(angle) * speed - 14,
        radius: randomBetween(0.9, 1.8),
        color: pick(BURST_COLORS),
        life: randomBetween(minLife, maxLife) / 1000,
      });
    }
    burstRef.current = { start: performance.now(), particles };
    if (burstCanvas) burstCanvas.dataset.burstActive = "true";
  }, [
    burstToken,
    active,
    reducedMotion,
    ultraActive,
    thumbOffsetX,
    thumbSize,
    height,
    burstCanvasRef,
  ]);
}
