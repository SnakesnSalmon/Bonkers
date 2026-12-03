/**
 * Compound platform shapes (Milestone 3).
 *
 * Build process for every platform:
 *  1. The landing surface comes first: a top polyline from (x0, yL) to
 *     (x1, yR) at the requested landing angle (with an optional flat safe
 *     spot). The primary primitive is built below it and defines it.
 *  2. Secondary primitives (count from COMPOUND_COUNT_WEIGHTS) are attached
 *     at random points on the primary's sides/bottom, with size
 *     SECONDARY_SCALE_RANGE x the primary, random rotation and type. They are
 *     clipped to stay under the landing surface (extended level beyond its
 *     ends), so they make lips, ledges, overhangs and steps but never cover
 *     the landing surface.
 *  3. Boolean union (polygon-clipping): one outline, no internal seams.
 *  4. Cleanup: drop near-duplicate / nearly collinear vertices, fill notches
 *     narrower than BALL_DIAMETER * NOTCH_MIN_FACTOR, remove slivers/spikes.
 *  5. Convex decomposition (poly-decomp) for the physics fixtures.
 *
 * Primitive types: irregular, wedge, hump, block, roof (peaked), triangle.
 */
import polygonClipping from '../../vendor/polygon-clipping.mjs';
import decomp from '../../vendor/poly-decomp.mjs';
import { Settings } from '../../vendor/planck.mjs';
import { CONFIG as C } from '../config.js';
import {
  ensureCCW,
  polygonArea,
  simplify,
  fillNotchesAndSpikes,
  isSimplePolygon,
  splitConvex,
  isConvex,
  bounds,
} from '../level/generator/geometry.js';

export const PRIMITIVE_TYPES = ['irregular', 'wedge', 'hump', 'block', 'roof', 'triangle'];

const key = ([x, y]) => `${Math.round(x * 1e5)},${Math.round(y * 1e5)}`;

/**
 * Landing-surface top polyline for a primitive type, left to right.
 * The ends are always exactly (x0, yL) and (x1, yR).
 */
function topPolyline(type, rng, x0, x1, yL, yR, vertexCount, safeSpot) {
  const w = x1 - x0;
  const line = (x) => yL + ((yR - yL) * (x - x0)) / w;
  const pts = [[x0, yL]];
  if (safeSpot) {
    // A flat section (safe spot) at the middle; the rest gets a bit steeper.
    const s = Math.min(safeSpot.width, w * 0.6);
    const cx = Math.min(x1 - s / 2 - w * 0.15, Math.max(x0 + s / 2 + w * 0.15, safeSpot.x));
    const y = line(cx);
    pts.push([cx - s / 2, y], [cx + s / 2, y]);
  } else if (type === 'hump') {
    const k = Math.max(3, Math.min(8, vertexCount - 2));
    const h = w * rng.range(0.06, 0.14);
    for (let i = 1; i < k; i++) {
      const t = i / k;
      pts.push([x0 + w * t, line(x0 + w * t) + h * Math.sin(Math.PI * t)]);
    }
  } else if (type === 'roof') {
    // Peak near the HIGH end, so the long side keeps the landing angle.
    const tPeak = rng.range(0.12, 0.28);
    const t = yL >= yR ? tPeak : 1 - tPeak;
    const x = x0 + w * t;
    pts.push([x, line(x) + Math.min(1.2, w * rng.range(0.05, 0.1))]);
  } else if (type === 'irregular') {
    const k = Math.max(0, Math.min(4, Math.floor(vertexCount / 3)));
    const jitter = Math.min(0.2, w * 0.025);
    for (let i = 1; i <= k; i++) {
      const x = x0 + (w * i) / (k + 1) + rng.range(-0.1, 0.1) * (w / (k + 1));
      pts.push([x, line(x) + rng.range(-jitter, jitter)]);
    }
  }
  pts.push([x1, yR]);
  return pts;
}

/** Body below the top polyline: bottom vertices from right to left. */
function bottomVertices(type, rng, top, thickness, vertexCount) {
  const x0 = top[0][0];
  const x1 = top[top.length - 1][0];
  const w = x1 - x0;
  const minTop = Math.min(...top.map((p) => p[1]));
  const yL = top[0][1];
  const yR = top[top.length - 1][1];
  switch (type) {
    case 'wedge': {
      // Thick at one end, thin at the other.
      const thickLeft = rng.chance(0.5);
      const tl = thickLeft ? thickness * 1.4 : thickness * 0.4;
      const tr = thickLeft ? thickness * 0.4 : thickness * 1.4;
      return [[x1, Math.min(yR - tr, minTop - 0.3)], [x0, Math.min(yL - tl, minTop - 0.3)]];
    }
    case 'triangle':
      return [[x0 + w * rng.range(0.35, 0.65), minTop - thickness * 1.6]];
    case 'irregular': {
      const m = Math.max(1, Math.min(6, vertexCount - top.length));
      const pts = [];
      for (let i = 0; i <= m; i++) {
        const x = x1 - (w * i) / m;
        const edge = i === 0 || i === m;
        pts.push([x, minTop - thickness * (edge ? rng.range(0.5, 0.9) : rng.range(0.7, 1.6))]);
      }
      return pts;
    }
    default: {
      // block, hump, roof: flat bottom.
      const y = minTop - thickness;
      return [[x1, y], [x0, y]];
    }
  }
}

/** A small standalone primitive centered on the origin (for secondaries). */
function secondaryShape(type, rng, size) {
  const w = size;
  const h = size * rng.range(0.4, 0.9);
  const x0 = -w / 2;
  const x1 = w / 2;
  const top = topPolyline(type, rng, x0, x1, h / 2, h / 2 + rng.range(-0.3, 0.3) * h, 6, null);
  const body = bottomVertices(type, rng, top, h, 6);
  const poly = top.concat(body);
  const rot = rng.range(-0.7, 0.7);
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  return poly.map(([x, y]) => [x * c - y * s, x * s + y * c]);
}

/** Random point on the primary's non-top edges (sides and bottom). */
function attachPoint(rng, primary, topCount) {
  const edges = [];
  for (let i = topCount - 1; i < primary.length; i++) {
    const a = primary[i];
    const b = primary[(i + 1) % primary.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len > 0.2) edges.push({ a, b, len });
  }
  let r = rng.range(0, edges.reduce((s, e) => s + e.len, 0));
  for (const e of edges) {
    if (r <= e.len) {
      const t = r / e.len;
      return [e.a[0] + (e.b[0] - e.a[0]) * t, e.a[1] + (e.b[1] - e.a[1]) * t];
    }
    r -= e.len;
  }
  return primary[topCount];
}

function toRing(poly) {
  return [poly.map(([x, y]) => [x, y])];
}

function largestRing(multi) {
  let best = null;
  let bestArea = 0;
  for (const polygon of multi) {
    const ring = polygon[0].slice(0, -1); // drop closing point; holes are ignored (filled)
    const a = Math.abs(polygonArea(ring));
    if (a > bestArea) {
      bestArea = a;
      best = ring;
    }
  }
  return best;
}

/** Convex parts for physics, or null if decomposition fails. */
export function decompose(outline) {
  const poly = outline.map(([x, y]) => [x, y]);
  decomp.makeCCW(poly);
  if (isConvex(poly)) return finishParts([poly], poly);
  // Fast decomposition first; it may add helper (Steiner) points, which can
  // land far outside the shape when lines are nearly parallel, so verify.
  // Then the exact decomposition, then plain triangulation as a last resort.
  // The exact one takes exponential time in the number of concave corners
  // (a minute for some shapes), so it's only tried for simple-ish outlines.
  const exact = reflexCount(poly) <= C.platforms.EXACT_DECOMP_MAX_REFLEX;
  const attempts = [
    () => decomp.quickDecomp(poly.map((p) => p.slice())),
    () => (exact ? decomp.decomp(poly.map((p) => p.slice())) : null),
    () => triangulate(poly),
  ];
  for (const attempt of attempts) {
    let parts;
    try {
      parts = attempt();
    } catch {
      parts = null;
    }
    const out = parts && parts.length ? finishParts(parts, poly) : null;
    if (out) return out;
  }
  return null;
}

/** Number of concave (reflex) corners of a CCW polygon. */
function reflexCount(poly) {
  let n = 0;
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[(i + poly.length - 1) % poly.length];
    const [bx, by] = poly[i];
    const [cx, cy] = poly[(i + 1) % poly.length];
    if ((bx - ax) * (cy - by) - (by - ay) * (cx - bx) < 0) n++;
  }
  return n;
}

/** Clean, split and verify convex parts: inside the outline, areas adding up. */
function finishParts(parts, outline) {
  const maxVerts = Settings.maxPolygonVertices ?? 8;
  const b = bounds(outline);
  const eps = 0.05;
  const out = [];
  let area = 0;
  for (let part of parts) {
    part = simplify(ensureCCW(part), 0.02, 0.002);
    const a = Math.abs(polygonArea(part));
    if (part.length < 3 || a < 0.02) continue;
    if (!isConvex(part)) return null;
    for (const [x, y] of part) if (x < b.minX - eps || x > b.maxX + eps || y < b.minY - eps || y > b.maxY + eps) return null;
    area += a;
    out.push(...splitConvex(part, maxVerts));
  }
  const total = Math.abs(polygonArea(outline));
  if (!out.length || Math.abs(area - total) > total * 0.02 + 0.05) return null;
  return out;
}

/** Ear-clipping triangulation of a simple CCW polygon. */
function triangulate(poly) {
  const pts = poly.slice();
  const tris = [];
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inTri = (p, a, b, c) => cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0;
  for (let guard = 0; pts.length > 3 && guard < 1000; guard++) {
    let clipped = false;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[(i - 1 + pts.length) % pts.length];
      const b = pts[i];
      const c = pts[(i + 1) % pts.length];
      if (cross(a, b, c) <= 1e-9) continue; // reflex or degenerate
      if (pts.some((p) => p !== a && p !== b && p !== c && inTri(p, a, b, c))) continue;
      tris.push([a, b, c]);
      pts.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) return null;
  }
  tris.push(pts);
  return tris;
}

/**
 * Build one platform.
 * @param {object} spec
 * @param {import('../core/rng.js').Rng} spec.rng
 * @param {object} spec.profile        difficulty profile (shape/compound weights)
 * @param {number} spec.x0             landing surface left end (x0 < x1)
 * @param {number} spec.x1
 * @param {number} spec.yL             landing surface height at x0
 * @param {number} spec.yR             landing surface height at x1
 * @param {{x:number, width:number}} [spec.safeSpot]  flat section to include
 * @param {string} [spec.type]         force a primitive type
 * @param {number} [spec.count]        force the primitive count
 * @returns {{outline:number[][], parts:number[][][], type:string, count:number} | null}
 */
export function buildCompoundPlatform(spec) {
  const { rng, profile, x0, x1, yL, yR } = spec;
  const P = C.platforms;
  const type = spec.type ?? rng.weighted(profile.SHAPE_WEIGHTS);
  const count = spec.count ?? Number(rng.weighted(profile.COMPOUND_COUNT_WEIGHTS));
  const vertexCount = rng.int(P.VERTEX_COUNT_RANGE[0], P.VERTEX_COUNT_RANGE[1]);
  const thickness = rng.inRange(C.generation.PLATFORM_THICKNESS_RANGE);

  const top = topPolyline(type, rng, x0, x1, yL, yR, vertexCount, spec.safeSpot);
  const primary = top.concat(bottomVertices(type, rng, top, thickness, vertexCount));
  const protectedKeys = new Set(top.map(key));

  // Region the secondaries may occupy: under the top polyline, extended
  // level beyond both ends.
  const BIG = 60;
  const minY = Math.min(...primary.map((p) => p[1]));
  const below = [[x0 - BIG, yL], ...top, [x1 + BIG, yR], [x1 + BIG, minY - BIG], [x0 - BIG, minY - BIG]];

  let shapes = [toRing(ensureCCW(primary))];
  const w = x1 - x0;
  for (let i = 1; i < count; i++) {
    const st = rng.weighted(profile.SHAPE_WEIGHTS);
    const size = Math.max(C.ball.BALL_DIAMETER, w * rng.inRange(P.SECONDARY_SCALE_RANGE));
    // (primary is still in build order here: top left->right, then bottom right->left)
    const [ax, ay] = attachPoint(rng, primary, top.length);
    const local = secondaryShape(st, rng, size);
    const placed = local.map(([x, y]) => [x + ax, y + ay]);
    try {
      const clipped = polygonClipping.intersection(toRing(ensureCCW(placed)), toRing(ensureCCW(below)));
      for (const poly of clipped) {
        const ring = poly[0].slice(0, -1);
        if (Math.abs(polygonArea(ring)) > 0.3) shapes.push([ring]);
      }
    } catch {
      // Degenerate clip: skip this secondary.
    }
  }

  let outline;
  try {
    outline = shapes.length > 1 ? largestRing(polygonClipping.union(...shapes)) : ensureCCW(primary);
  } catch {
    outline = ensureCCW(primary);
  }
  if (!outline) return null;

  outline = ensureCCW(outline);
  // Landing-surface vertices survive cleanup (looked up by identity: fast).
  const protectedPts = new Set(outline.filter((p) => protectedKeys.has(key(p))));
  const keep = (p) => protectedPts.has(p);
  outline = simplify(outline, 0.06, 0.02, (i) => keep(outline[i]));
  outline = fillNotchesAndSpikes(outline, C.ball.BALL_DIAMETER * P.NOTCH_MIN_FACTOR, keep);
  outline = ensureCCW(simplify(outline, 0.06, 0.02, (i) => keep(outline[i])));
  if (outline.length < 3 || !isSimplePolygon(outline)) {
    outline = ensureCCW(primary);
  }

  let parts = decompose(outline);
  if (!parts) {
    outline = ensureCCW(primary);
    parts = decompose(outline);
    if (!parts) return null;
  }
  return { outline, parts, type, count, top, bounds: bounds(outline) };
}

/** Plain rectangle platform (start platform, simple fallbacks). */
export function buildBlock(x0, x1, top, thickness) {
  const outline = [
    [x0, top - thickness],
    [x1, top - thickness],
    [x1, top],
    [x0, top],
  ];
  return { outline, parts: [outline], type: 'block', count: 1, top: [[x0, top], [x1, top]], bounds: bounds(outline) };
}

/**
 * Level editor presets: one primitive of the given type (block, wedge, hump,
 * roof, irregular, triangle) with its top from (x0, top) to (x1, top),
 * `thickness` deep. Same shapes the generator uses. Returns a CCW outline.
 */
export function primitiveOutline(type, rng, x0, x1, top, thickness) {
  const vertexCount = rng.int(C.platforms.VERTEX_COUNT_RANGE[0], C.platforms.VERTEX_COUNT_RANGE[1]);
  const line = topPolyline(type, rng, x0, x1, top, top, vertexCount, null);
  return ensureCCW(line.concat(bottomVertices(type, rng, line, thickness, vertexCount)));
}

/**
 * Level editor "Combine": the union of overlapping outlines, cleaned up like
 * generated platforms (near-duplicate and collinear corners removed, notches
 * narrower than the ball filled). null if they don't form one piece.
 */
export function mergeOutlines(outlines) {
  let result;
  try {
    result = polygonClipping.union(...outlines.map((o) => toRing(ensureCCW(o))));
  } catch {
    return null;
  }
  if (result.length !== 1) return null;
  let outline = ensureCCW(result[0][0].slice(0, -1));
  outline = simplify(outline, 0.06, 0.02);
  outline = fillNotchesAndSpikes(outline, C.ball.BALL_DIAMETER * C.platforms.NOTCH_MIN_FACTOR);
  outline = ensureCCW(simplify(outline, 0.06, 0.02));
  return outline.length >= 3 && isSimplePolygon(outline) ? outline : null;
}
