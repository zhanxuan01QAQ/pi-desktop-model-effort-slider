/**
 * Numeric design tokens for ModelEffortSelector.
 * CSS custom properties in effort-theme.css mirror these values.
 */
export const EFFORT_TOKENS = {
  panelWidth: 260,
  panelRadius: 16,
  trackHeight: 24,
  thumbSize: 27,
  burstPad: 8,
  starCount: 34,
  maxDpr: 2.5,
  /** Slider snap spring (reference range: stiffness 350–450, damping 28–35, mass 0.5). */
  snapSpring: { stiffness: 400, damping: 30, mass: 0.5 },
  /** Ultra burst delay after entering Ultra (reference: 150–350 ms). */
  burstDelayMs: 150,
  burstLifeMs: [200, 320] as const,
  burstCount: [6, 10] as const,
  /** Ultra exit fade (reference: 120–220 ms). */
  ultraExitMs: 180,
} as const;
