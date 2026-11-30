/**
 * Difficulty profiles. A profile is a point between the "normal" (t = 0) and
 * "hard" (t = 1) profiles from config; t > 1 extrapolates beyond hard
 * (Infinite mode's deepest shortcuts, up to INFINITE_HARD_EXTRAPOLATION).
 */
import { CONFIG as C } from '../../config.js';

const lerp = (a, b, t) => a + (b - a) * t;
const lerpRange = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function lerpWeights(a, b, t) {
  const out = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) out[k] = Math.max(0, lerp(a[k] ?? 0, b[k] ?? 0, t));
  return out;
}

/** Profile at difficulty t (0 = normal, 1 = hard, >1 = beyond hard). */
export function profileAt(t) {
  const n = C.difficulty.PROFILES.normal;
  const h = C.difficulty.PROFILES.hard;
  const p = {
    t,
    PLATFORM_DENSITY: Math.max(0.15, lerp(n.PLATFORM_DENSITY, h.PLATFORM_DENSITY, t)),
    GAP_SIZE_RANGE: lerpRange(n.GAP_SIZE_RANGE, h.GAP_SIZE_RANGE, t),
    PLATFORM_SIZE_RANGE: lerpRange(n.PLATFORM_SIZE_RANGE, h.PLATFORM_SIZE_RANGE, t),
    LANDING_ANGLE_RANGE: lerpRange(n.LANDING_ANGLE_RANGE, h.LANDING_ANGLE_RANGE, t),
    DEFLECT_AWAY_CHANCE: clamp(lerp(n.DEFLECT_AWAY_CHANCE, h.DEFLECT_AWAY_CHANCE, t), 0, 1),
    SHAPE_WEIGHTS: lerpWeights(n.SHAPE_WEIGHTS, h.SHAPE_WEIGHTS, t),
    COMPOUND_COUNT_WEIGHTS: lerpWeights(n.COMPOUND_COUNT_WEIGHTS, h.COMPOUND_COUNT_WEIGHTS, t),
    FAIRNESS_MARGIN: lerp(n.FAIRNESS_MARGIN, h.FAIRNESS_MARGIN, t),
  };
  // Keep extrapolated values sane.
  p.PLATFORM_SIZE_RANGE = p.PLATFORM_SIZE_RANGE.map((v) => Math.max(C.ball.BALL_DIAMETER * 1.2, v));
  p.GAP_SIZE_RANGE = p.GAP_SIZE_RANGE.map((v) => Math.max(0.5, v));
  p.LANDING_ANGLE_RANGE = p.LANDING_ANGLE_RANGE.map((v) => clamp(v, 0, C.movement.GROUND_MAX_SLOPE_ANGLE - 3));
  return p;
}

/** True if this profile counts as "hard" for the hard-platform fairness rules. */
export function isHardProfile(p) {
  return p.t >= 0.5;
}
