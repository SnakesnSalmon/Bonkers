/**
 * Platform data model.
 *
 * A platform has:
 *  - outline: the full (possibly concave) polygon, used for rendering so there
 *    are no visible internal seams. Counter-clockwise, world coordinates.
 *  - parts: convex polygons used for physics fixtures.
 *  - surfaceType: key into CONFIG.platforms.SURFACE_TYPES (per-type friction /
 *    restitution). Only "normal" exists for now.
 *  - shortcut: shortcut platforms get a subtle tint.
 *  - kind: role in the stage (start, side, runway, shortcut, goal, ...).
 *
 * Platforms are defined in wrapped coordinates; they may extend past the stage
 * edges (e.g. x from 44 to 72), and the Level creates ghost bodies so the wrap
 * is seamless.
 *
 * update(dt) is a per-tick hook kept separate from the static data, so
 * kinematic (moving) platforms can be added later by overriding it.
 */
import { CONFIG as C } from '../config.js';

let nextPlatformId = 1;

export class Platform {
  /**
   * @param {object} def
   * @param {number[][]} def.outline  [[x, y], ...]
   * @param {number[][][]} [def.parts] convex polygons; defaults to [outline] (outline must then be convex)
   * @param {string} [def.surfaceType]
   * @param {boolean} [def.shortcut]
   */
  constructor({ outline, parts, surfaceType = 'normal', shortcut = false, kind = 'normal' }) {
    this.id = nextPlatformId++;
    this.outline = ensureCounterClockwise(outline);
    this.parts = (parts ?? [outline]).map(ensureCounterClockwise);
    this.surfaceType = surfaceType;
    this.shortcut = shortcut;
    /** Role in the stage: 'normal', 'start', 'side', 'runway', 'shortcut', 'goal'. */
    this.kind = kind;
    this.motion = 'static'; // 'kinematic' (moving platforms) later
    this.bounds = computeBounds(this.parts.concat([this.outline]));
    // Physics bodies (original + wrap ghosts), filled in by the Level.
    this.bodies = [];
  }

  /** Friction/restitution for this platform's surface type. */
  get surface() {
    const types = C.platforms.SURFACE_TYPES;
    return types[this.surfaceType] ?? types.normal;
  }

  /** Per-tick hook. Static platforms do nothing; moving platforms will override. */
  update(_dt) {}
}

export function polygonArea(points) {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

function ensureCounterClockwise(points) {
  return polygonArea(points) < 0 ? points.slice().reverse() : points.slice();
}

function computeBounds(polys) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const poly of polys) {
    for (const [x, y] of poly) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  return { minX, minY, maxX, maxY };
}
