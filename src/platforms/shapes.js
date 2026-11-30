/**
 * Primitive platform shapes. Each builder returns a convex polygon as
 * [[x, y], ...] in world coordinates (counter-clockwise).
 *
 * Milestone 1 uses these to hand-build the test level. Milestone 3 extends
 * this module with the seeded primitives (irregular polygon, wedge, hump,
 * block, peaked roof, triangle), compound merging and convex decomposition.
 */

/** Axis-aligned rectangle. */
export function block(x0, x1, bottom, top) {
  return [
    [x0, bottom],
    [x1, bottom],
    [x1, top],
    [x0, top],
  ];
}

/** Quad with a flat bottom and a straight sloped top from (x0, yTop0) to (x1, yTop1). */
export function wedge(x0, x1, bottom, yTop0, yTop1) {
  return [
    [x0, bottom],
    [x1, bottom],
    [x1, yTop1],
    [x0, yTop0],
  ];
}

/** Triangle with a flat base and a peak (a "peaked roof"). */
export function roof(x0, x1, base, peakX, peakY) {
  return [
    [x0, base],
    [x1, base],
    [peakX, peakY],
  ];
}

/**
 * Rounded hump on a flat base: a half-sine arc of the given height.
 * Vertex count is clamped to the physics engine's polygon limit by callers.
 */
export function hump(x0, x1, base, height, segments = 8) {
  const pts = [
    [x0, base],
    [x1, base],
  ];
  for (let i = segments - 1; i >= 1; i--) {
    const t = i / segments;
    pts.push([x0 + (x1 - x0) * t, base + height * Math.sin(Math.PI * t)]);
  }
  return pts;
}

/** Points along the top arc of hump(), left to right, excluding the base corners. */
export function humpArc(x0, x1, base, height, segments = 8) {
  const pts = [];
  for (let i = 1; i < segments; i++) {
    const t = i / segments;
    pts.push([x0 + (x1 - x0) * t, base + height * Math.sin(Math.PI * t)]);
  }
  return pts;
}

