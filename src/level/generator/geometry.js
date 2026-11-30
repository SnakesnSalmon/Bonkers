/**
 * 2D polygon helpers for the level generator. Points are [x, y] arrays;
 * polygons are arrays of points (no repeated closing point).
 */

export function polygonArea(poly) {
  let a = 0;
  for (let i = 0, n = poly.length; i < n; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % n];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

export function ensureCCW(poly) {
  return polygonArea(poly) < 0 ? poly.slice().reverse() : poly;
}

export function bounds(points) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

export function translate(poly, dx, dy = 0) {
  return poly.map(([x, y]) => [x + dx, y + dy]);
}

export function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Distance from point p to segment ab, plus the closest point. */
export function pointSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = ax + dx * t;
  const cy = ay + dy * t;
  return { d: Math.hypot(px - cx, py - cy), x: cx, y: cy };
}

function segmentsIntersect(a, b, c, d) {
  const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const o1 = o(a, b, c);
  const o2 = o(a, b, d);
  const o3 = o(c, d, a);
  const o4 = o(c, d, b);
  return o1 * o2 < 0 && o3 * o4 < 0;
}

function segmentDistance(a, b, c, d) {
  if (segmentsIntersect(a, b, c, d)) return 0;
  return Math.min(
    pointSegment(a[0], a[1], c[0], c[1], d[0], d[1]).d,
    pointSegment(b[0], b[1], c[0], c[1], d[0], d[1]).d,
    pointSegment(c[0], c[1], a[0], a[1], b[0], b[1]).d,
    pointSegment(d[0], d[1], a[0], a[1], b[0], b[1]).d,
  );
}

/** Minimum distance between two polygons (0 if they overlap). */
export function polygonDistance(A, B) {
  if (pointInPolygon(A[0][0], A[0][1], B) || pointInPolygon(B[0][0], B[0][1], A)) return 0;
  let best = Infinity;
  for (let i = 0; i < A.length; i++) {
    const a = A[i];
    const b = A[(i + 1) % A.length];
    for (let j = 0; j < B.length; j++) {
      const d = segmentDistance(a, b, B[j], B[(j + 1) % B.length]);
      if (d < best) {
        best = d;
        if (best === 0) return 0;
      }
    }
  }
  return best;
}

/** Minimum distance between an open polyline and a polygon (0 if they touch). */
export function polylinePolygonDistance(line, poly) {
  for (const [x, y] of line) if (pointInPolygon(x, y, poly)) return 0;
  let best = Infinity;
  for (let i = 0; i < line.length - 1; i++) {
    for (let j = 0; j < poly.length; j++) {
      const d = segmentDistance(line[i], line[i + 1], poly[j], poly[(j + 1) % poly.length]);
      if (d < best) {
        best = d;
        if (best === 0) return 0;
      }
    }
  }
  return best;
}

/**
 * Closest point on a polygon's boundary to (x, y). `edge` is the index of the
 * closest edge (poly[edge] -> poly[edge + 1]); inside = point is inside.
 */
export function closestOnPolygon(x, y, poly) {
  let best = { d: Infinity, x: 0, y: 0, edge: -1 };
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i];
    const [bx, by] = poly[(i + 1) % poly.length];
    const r = pointSegment(x, y, ax, ay, bx, by);
    if (r.d < best.d) best = { ...r, edge: i };
  }
  return { ...best, inside: pointInPolygon(x, y, poly) };
}

/** Outward unit normal of edge i of a CCW polygon. */
export function edgeNormal(poly, i) {
  const [ax, ay] = poly[i];
  const [bx, by] = poly[(i + 1) % poly.length];
  const len = Math.hypot(bx - ax, by - ay) || 1;
  return { x: (by - ay) / len, y: -(bx - ax) / len };
}

/**
 * Upper envelope of a polygon at x: the highest boundary point on the
 * vertical line through x, with that edge's upward normal. null if x is
 * outside the polygon's x-range.
 */
export function topAt(poly, x) {
  let best = null;
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i];
    const [bx, by] = poly[(i + 1) % poly.length];
    if ((x < ax && x < bx) || (x > ax && x > bx) || ax === bx) continue;
    const t = (x - ax) / (bx - ax);
    const y = ay + (by - ay) * t;
    if (!best || y > best.y) {
      const len = Math.hypot(bx - ax, by - ay);
      let nx = -(by - ay) / len;
      let ny = (bx - ax) / len;
      if (ny < 0) {
        nx = -nx;
        ny = -ny;
      }
      best = { y, nx, ny };
    }
  }
  return best;
}

/** Remove near-duplicate and nearly collinear vertices. `keep(i)` protects vertices. */
export function simplify(poly, minDist = 0.05, collinearSin = 0.03, keep = () => false) {
  let pts = poly.map((p, i) => ({ p, keep: keep(i) }));
  let changed = true;
  while (changed && pts.length > 3) {
    changed = false;
    for (let i = 0; i < pts.length && pts.length > 3; i++) {
      const prev = pts[(i - 1 + pts.length) % pts.length].p;
      const cur = pts[i];
      const next = pts[(i + 1) % pts.length].p;
      if (cur.keep) continue;
      const ax = cur.p[0] - prev[0];
      const ay = cur.p[1] - prev[1];
      const bx = next[0] - cur.p[0];
      const by = next[1] - cur.p[1];
      const la = Math.hypot(ax, ay);
      const lb = Math.hypot(bx, by);
      const nearDup = la < minDist;
      const collinear = la > 0 && lb > 0 && Math.abs(ax * by - ay * bx) / (la * lb) < collinearSin && ax * bx + ay * by > 0;
      if (nearDup || collinear) {
        pts.splice(i, 1);
        changed = true;
        i--;
      }
    }
  }
  return pts.map((q) => q.p);
}

/** Interior angle at vertex i of a CCW polygon, in radians (> PI = reflex/concave). */
function interiorAngle(poly, i) {
  const n = poly.length;
  const [px, py] = poly[(i - 1 + n) % n];
  const [cx, cy] = poly[i];
  const [nx, ny] = poly[(i + 1) % n];
  const a1 = Math.atan2(py - cy, px - cx);
  const a2 = Math.atan2(ny - cy, nx - cx);
  let ang = a1 - a2;
  while (ang < 0) ang += Math.PI * 2;
  while (ang >= Math.PI * 2) ang -= Math.PI * 2;
  return ang;
}

/**
 * Fill concave notches narrower than minWidth: when two non-adjacent vertices
 * are closer than minWidth and the chord between them runs outside the
 * polygon, the (shorter) chain between them is cut off. Also removes thin
 * spikes (very sharp convex vertices with short edges). CCW input.
 * `keep(point)` marks points that must not be removed (landing surface).
 */
export function fillNotchesAndSpikes(poly, minWidth, keep = () => false, spikeAngle = 0.45, spikeLen = 1.2) {
  let pts = poly.slice();
  for (let guard = 0; guard < 50; guard++) {
    let changed = false;
    const n = pts.length;
    if (n <= 3) break;
    // Spikes.
    for (let i = 0; i < n && !changed; i++) {
      if (keep(pts[i])) continue;
      const ang = interiorAngle(pts, i);
      if (ang < spikeAngle) {
        const prev = pts[(i - 1 + n) % n];
        const next = pts[(i + 1) % n];
        const short = Math.min(Math.hypot(pts[i][0] - prev[0], pts[i][1] - prev[1]), Math.hypot(pts[i][0] - next[0], pts[i][1] - next[1]));
        if (short < spikeLen || ang < spikeAngle / 2) {
          pts.splice(i, 1);
          changed = true;
        }
      }
    }
    if (changed) continue;
    // Narrow notches: chord between i and j (j = i + 2 .. i + n/2) outside the polygon.
    outer: for (let i = 0; i < n; i++) {
      for (let k = 2; k <= Math.floor(n / 2); k++) {
        const j = (i + k) % n;
        const a = pts[i];
        const b = pts[j];
        if (Math.hypot(a[0] - b[0], a[1] - b[1]) >= minWidth) continue;
        const mx = (a[0] + b[0]) / 2;
        const my = (a[1] + b[1]) / 2;
        if (pointInPolygon(mx, my, pts)) continue; // chord inside: not a notch
        // Remove the chain strictly between i and j, unless it holds protected points.
        const chain = [];
        for (let m = 1; m < k; m++) chain.push((i + m) % n);
        if (chain.some((m) => keep(pts[m]))) continue;
        if (n - chain.length < 3) continue;
        const removeSet = new Set(chain);
        pts = pts.filter((_, idx) => !removeSet.has(idx));
        changed = true;
        break outer;
      }
    }
    if (!changed) break;
  }
  return pts;
}

/** True if no two non-adjacent edges intersect. */
export function isSimplePolygon(poly) {
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (Math.abs(i - j) <= 1 || (i === 0 && j === n - 1)) continue;
      if (segmentsIntersect(poly[i], poly[(i + 1) % n], poly[j], poly[(j + 1) % n])) return false;
    }
  }
  return true;
}

/** Split a convex polygon with more than maxVerts vertices into convex pieces. */
export function splitConvex(poly, maxVerts) {
  if (poly.length <= maxVerts) return [poly];
  const mid = Math.floor(poly.length / 2);
  const a = poly.slice(0, mid + 1);
  const b = poly.slice(mid).concat([poly[0]]);
  return [...splitConvex(a, maxVerts), ...splitConvex(b, maxVerts)];
}

export function isConvex(poly) {
  let sign = 0;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const [ax, ay] = poly[i];
    const [bx, by] = poly[(i + 1) % n];
    const [cx, cy] = poly[(i + 2) % n];
    const cross = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
    if (Math.abs(cross) < 1e-9) continue;
    const s = Math.sign(cross);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}
