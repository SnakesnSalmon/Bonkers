/**
 * Horizontal wrap-around helpers. The stage is a cylinder STAGE_WIDTH wide:
 * x and x + STAGE_WIDTH are the same place. Every horizontal distance check
 * in the game (generator overlap tests, rope targeting, camera follow) must
 * go through these helpers.
 */
import { CONFIG as C } from '../config.js';

/** Map any x into [0, width). */
export function wrapX(x, width = C.world.STAGE_WIDTH) {
  const r = x % width;
  return r < 0 ? r + width : r;
}

/** Shortest signed horizontal offset equivalent to dx, in [-width/2, width/2]. */
export function wrapDelta(dx, width = C.world.STAGE_WIDTH) {
  return dx - width * Math.round(dx / width);
}

/** Euclidean distance between two points using the wrapped horizontal offset. */
export function wrappedDistance(ax, ay, bx, by, width = C.world.STAGE_WIDTH) {
  return Math.hypot(wrapDelta(bx - ax, width), by - ay);
}

/** Linear interpolation from a to b along the shortest wrapped path. */
export function wrapLerp(a, b, t, width = C.world.STAGE_WIDTH) {
  return a + wrapDelta(b - a, width) * t;
}
