/**
 * Fairness: can the BASE character (no modifiers, no items) get from one
 * platform to the next?
 *
 * A transition is fair when at least one way exists, using at most the
 * profile's FAIRNESS_MARGIN of the base ball's ability:
 *   - exit speed up to margin x the speed the run-up allows (input up to
 *     CONTROL_SPEED_CAP plus what the slope adds),
 *   - an optional jump at the edge with margin x JUMP_MAX_VELOCITY,
 *   - steering in the air like a player would (air control, control cap),
 *   - and a landing whose impact, by the game's real impact rule, is at most
 *     margin x DEATH_IMPACT_SPEED, on a surface the ball can stand on.
 *
 * Trajectories are quick analytic estimates (fixed small time step, no
 * physics engine). The successful trajectory is returned so the generator
 * can keep other platforms out of it.
 */
import { CONFIG as C } from '../../config.js';
import { computePlayerStats } from '../../modifiers/stats.js';
import { closestOnPolygon, edgeNormal, pointInPolygon, pointSegment, topAt, translate, bounds } from './geometry.js';

const DEG = Math.PI / 180;
// Landings must touch down at least this far inside the target's ends.
const LANDING_END_MARGIN = 0.6;
// Speed at which a ball rolling off an edge from (nearly) rest leaves it
// after pivoting around the corner: sqrt(4/7 * g * r) for a rolling disc.
const leaveSpeed = () => Math.sqrt((4 / 7) * C.world.GRAVITY * C.ball.BALL_RADIUS);

/**
 * Abilities scaled by a fairness margin: the base character's, or (assist
 * checks) those of a ball with some modifiers, from its computed stats.
 */
export function ability(margin, stats = null) {
  const s = stats ?? computePlayerStats([]);
  return {
    margin,
    g: C.world.GRAVITY,
    r: C.ball.BALL_RADIUS,
    cap: s.speedCap,
    accel: s.groundAccel,
    airAccel: s.groundAccel * s.airControl,
    brake: s.groundAccel * s.counterSteer,
    airBrake: s.groundAccel * s.airControl * s.counterSteer,
    jumpV: s.jumpMax * margin,
    // Jump strengths a player can pick by holding jump longer or shorter:
    // full, medium and a short hop (lower arcs clear low ceilings).
    jumpVs: [s.jumpMax, (s.jumpMax + s.jumpMin) / 2, s.jumpMin].map((v) => v * margin),
    blend: s.jumpNormalBlend,
    impactLimit: s.deathImpactSpeed * margin,
    groundCos: Math.cos(s.groundMaxSlopeAngle * DEG),
    capCos: Math.cos(C.death.IMPACT_FALL_CAP_MAX_SLOPE * DEG),
    // Mid-air abilities (assist checks).
    airJumpV: s.airJumps > 0 ? s.airJumpVelocity : 0,
    airBrakeMult: s.airBrake ? s.airBrakeMult : 1,
    // Falling this fast, the rope and Double Jump don't work (Player.tooFastToSave).
    lockSpeed: s.deathImpactSpeed * C.death.ABILITY_LOCK_RATIO,
  };
}

/**
 * Exit speeds reachable on a straight run-up of horizontal length L that
 * drops dh toward the exit (dh < 0 = uphill). Rolling disc: gravity adds
 * (2/3) g sin(theta) along the slope; input adds `accel` while below the cap.
 * @returns {{vmin:number, vmax:number}|null} null if the exit can't be reached
 */
export function runup(L, dh, ab) {
  const len = Math.max(0.01, Math.hypot(L, dh));
  const sin = dh / len;
  const ag = (2 / 3) * ab.g * sin;
  const dt = 1 / 120;
  let v = 0;
  let s = 0;
  for (let i = 0; i < 4000 && s < len; i++) {
    const a = ag + (v < ab.cap ? ab.accel : 0);
    v += a * dt;
    if (v <= 0) return null; // can't climb to the exit
    s += v * dt;
  }
  // Slowest exit: brake the whole way (if gravity beats the brake, the ball
  // can't be held back completely).
  const net = ag - ab.brake;
  const vmin = net > 0 ? Math.sqrt(2 * net * len) : 0;
  return { vmin, vmax: v };
}

/**
 * Highest point on a polygon's boundary at the polygon's extreme x on
 * `side` (-1 left, 1 right): where the ball rolls off that side.
 */
export function exitCorner(outline, side) {
  let ext = side > 0 ? -Infinity : Infinity;
  for (const [x] of outline) ext = side > 0 ? Math.max(ext, x) : Math.min(ext, x);
  let best = null;
  for (const [x, y] of outline) if (Math.abs(x - ext) < 0.05 && (!best || y > best[1])) best = [x, y];
  const t = topAt(outline, best[0] - side * 0.25);
  const n = t ? { x: t.nx, y: t.ny } : { x: 0, y: 1 };
  return { x: best[0], y: best[1], n };
}

/**
 * Ways to leave `node` toward `side`.
 * node: { outline, top (landing polyline, left to right), safeSpot? }
 */
export function launchOptions(node, side, ab, opts = {}) {
  const out = [];
  const exit = exitCorner(node.outline, side);
  const top = node.top;
  const start = side > 0 ? top[0] : top[top.length - 1];
  const L = Math.abs(exit.x - start[0]);
  const dh = start[1] - exit.y;
  const ru = opts.flatRunup ? { vmin: 0, vmax: ab.cap } : runup(L, dh, ab);
  if (ru) {
    out.push({
      kind: 'edge',
      side,
      x: exit.x,
      y: exit.y,
      n: exit.n,
      vmin: Math.max(ru.vmin, leaveSpeed()),
      vmax: Math.max(leaveSpeed(), ru.vmax * ab.margin),
      outline: node.outline,
    });
  }
  if (node.safeSpot) {
    // Stop on the flat safe spot, then jump toward the exit side.
    const s = node.safeSpot;
    const vmax = Math.min(ab.cap, Math.sqrt(2 * ab.accel * s.width)) * ab.margin;
    out.push({ kind: 'spot', side, x: s.x, y: s.y, n: { x: 0, y: 1 }, vmin: 0, vmax, jumpOnly: true, outline: node.outline });
  }
  return out;
}

/**
 * Simulate one attempt. `target` and `obstacles` are {poly, b} in the launch's
 * coordinate frame (already shifted for wrap). Returns the outcome.
 */
function simulate(launch, speed, jump, aimX, target, obstacles, ab, jumpV = ab.jumpV, act = null) {
  const dt = C.generation.FAIRNESS_SIM_DT;
  const { r, g } = ab;
  const side = launch.side;
  // Start: center one radius off the surface at the launch point, moving along the surface.
  const n = launch.n;
  let x = launch.x + n.x * r;
  let y = launch.y + n.y * r;
  const tx = side > 0 ? n.y : -n.y;
  const ty = side > 0 ? -n.x : n.x;
  let vx = tx * speed;
  let vy = ty * speed;
  if (jump) {
    let dx = n.x * ab.blend;
    let dy = n.y * ab.blend + (1 - ab.blend);
    const len = Math.hypot(dx, dy);
    dx /= len;
    dy /= len;
    const along = vx * dx + vy * dy;
    const dv = Math.max(along, 0) + jumpV - along;
    vx += dx * dv;
    vy += dy * dv;
  }
  return fly({ x, y, vx, vy, points: [[x, y]] }, launch, aimX, target, obstacles, ab, act);
}

/**
 * The flight from a state: air steering toward aimX, collisions, landing.
 * act (assist checks), once, at act.frac of the estimated time to reach the
 * target's height (or act.t seconds):
 *   airJump: vertical speed up to ab.airJumpV;  brake: velocity x ab.airBrakeMult;
 *   stop: return the state there ({result: 'stopped', ...}) for the caller.
 */
function fly(st, launch, aimX, target, obstacles, ab, act = null) {
  const dt = C.generation.FAIRNESS_SIM_DT;
  const { r, g } = ab;
  let { x, y, vx, vy } = st;
  const points = st.points;
  const yTarget = target.b.maxY + r;
  const floorY = target.b.minY - 4;
  let actAt = Infinity;
  if (act) {
    const disc = vy * vy + 2 * g * Math.max(0, y - yTarget);
    actAt = act.t ?? Math.max(dt, ((vy + Math.sqrt(Math.max(0, disc))) / g) * act.frac);
  }
  for (let i = 1; i < 600; i++) {
    if (i * dt >= actAt) {
      actAt = Infinity;
      if (act.kind === 'stop') return { result: 'stopped', x, y, vx, vy, points, t: i * dt };
      // (Double Jump does nothing at a lethal fall speed: act.at stays unset.)
      if (act.kind === 'airJump' && -vy < ab.lockSpeed) {
        vy = Math.max(vy, ab.airJumpV);
        act.at = i * dt;
      }
      if (act.kind === 'brake') {
        vx *= ab.airBrakeMult;
        vy *= ab.airBrakeMult;
        act.at = i * dt;
      }
    }
    // Air steering toward aimX, like a player: estimate time until reaching
    // the target's height and the horizontal speed needed to get there.
    const disc = vy * vy + 2 * g * Math.max(0, y - yTarget);
    const tRem = Math.max(0.08, (vy + Math.sqrt(disc)) / g);
    const want = (aimX - x) / tRem;
    const diff = want - vx;
    if (Math.abs(diff) > 1e-6) {
      const dir = Math.sign(diff);
      const braking = vx !== 0 && Math.sign(vx) !== dir;
      let a = braking ? ab.airBrake : ab.airAccel;
      let dv = Math.min(Math.abs(diff), a * dt) * dir;
      if (!braking) {
        // Input never pushes beyond the control cap.
        const room = ab.cap - Math.abs(vx);
        dv = room > 0 ? Math.sign(dv) * Math.min(Math.abs(dv), room) : 0;
      }
      vx += dv;
    }
    vy -= g * dt;
    x += vx * dt;
    y += vy * dt;
    if (i % 3 === 0) points.push([x, y]);

    // Collisions.
    for (const ob of obstacles) {
      if (x < ob.b.minX - r || x > ob.b.maxX + r || y < ob.b.minY - r || y > ob.b.maxY + r) continue;
      const c = closestOnPolygon(x, y, ob.poly);
      if (!c.inside && c.d >= r) continue;
      if (ob.own) {
        // Rolling around our own exit corner is how the ball leaves; ignore it.
        if (Math.hypot(c.x - launch.x, c.y - launch.y) < 0.6 && launch.kind === 'edge') continue;
      }
      if (ob.isTarget) {
        // Back up to the exact moment of first contact (the physics engine
        // resolves it exactly; a late detection would tilt corner normals).
        let lo = 0;
        let hi = 1;
        const px = x - vx * dt;
        const py = y - vy * dt;
        for (let k = 0; k < 10; k++) {
          const mid = (lo + hi) / 2;
          const cm = closestOnPolygon(px + vx * dt * mid, py + vy * dt * mid, ob.poly);
          if (cm.inside || cm.d < r) hi = mid;
          else lo = mid;
        }
        x = px + vx * dt * hi;
        y = py + vy * dt * hi;
        const ce = closestOnPolygon(x, y, ob.poly);
        const normals = contactNormals(x, y, ce, ob.poly);
        // Touching down at the target's very ends is too fragile to count
        // (a hair less speed and the real ball misses).
        if (ce.x - ob.b.minX < LANDING_END_MARGIN || ob.b.maxX - ce.x < LANDING_END_MARGIN) {
          return { result: 'graze', points };
        }
        points.push([x, y]);
        const fall = Math.max(0, -vy);
        let impact = 0;
        for (const nn of normals) {
          const approach = Math.max(0, -(vx * nn.x + vy * nn.y));
          impact = Math.max(impact, nn.y >= ab.capCos - 1e-6 ? Math.min(approach, fall) : approach);
        }
        if (impact > ab.impactLimit) return { result: 'lethal', x, y, impact, points };
        // After the first touch the ball keeps moving on the target (sliding
        // down a steep face into a valley is a NEW contact with its own impact).
        const settled = settle(x, y, vx, vy, ob.poly, ab);
        if (!settled.ok) return { result: settled.reason, x, y, impact: settled.impact, points };
        return { result: 'landed', x, y, impact: Math.max(impact, settled.maxImpact), points, vx, vy, t: i * dt };
      }
      points.push([x, y]);
      return { result: 'blocked', points, by: ob.ref };
    }
    if (y < floorY) return { result: 'miss', points };
  }
  return { result: 'miss', points };
}

/**
 * Contact normal(s) at the first touch. On a face: that face's normal. On a
 * corner (vertex): the direction from the corner to the ball AND both edges'
 * normals, so the caller can take the worst case (corner hits are where tiny
 * timing differences change the outcome).
 */
function contactNormals(x, y, c, poly) {
  if (c.inside || c.d < 1e-6) return [edgeNormal(poly, c.edge)];
  const out = [{ x: (x - c.x) / c.d, y: (y - c.y) / c.d }];
  const n = poly.length;
  const a = poly[c.edge];
  const b = poly[(c.edge + 1) % n];
  const atA = Math.hypot(c.x - a[0], c.y - a[1]) < 0.03;
  const atB = Math.hypot(c.x - b[0], c.y - b[1]) < 0.03;
  if (atA || atB) {
    out.push(edgeNormal(poly, c.edge));
    out.push(edgeNormal(poly, atA ? (c.edge - 1 + n) % n : (c.edge + 1) % n));
  }
  return out;
}

/** Edges of a polygon within the ball's reach, each with its contact normal. */
function edgeContacts(x, y, poly, r) {
  const out = [];
  const inside = pointInPolygon(x, y, poly);
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i];
    const [bx, by] = poly[(i + 1) % poly.length];
    const p = pointSegment(x, y, ax, ay, bx, by);
    if (p.d >= r + 0.01) continue;
    let n = p.d > 1e-6 ? { x: (x - p.x) / p.d, y: (y - p.y) / p.d } : edgeNormal(poly, i);
    if (inside) n = edgeNormal(poly, i);
    out.push({ i, d: inside ? -p.d : p.d, n });
  }
  return out;
}

/**
 * What happens right after the first touch on the target: the ball slides or
 * rolls on it (inelastic contact, rolling gravity along the surface) while
 * the player brakes (counter-steer at margin x the base brake). Every edge
 * that starts touching the ball with real approach speed is a new contact
 * and gets the impact rule (a valley: concave corners always separate physics
 * parts, so the game sees a new contact there too). Stops when the ball
 * settles, rolls off, or after a second. Leaving the target before standing
 * on it for a moment is a graze, not a landing.
 * @returns {{ok:boolean, reason?:string, impact?:number, maxImpact:number}}
 */
function settle(x, y, vx, vy, poly, ab) {
  const dt = 1 / 120;
  const { r, g } = ab;
  const brake = ab.brake * ab.margin;
  let maxImpact = 0;
  let standTicks = 0; // time spent on a surface the ball can stand on
  let away = 0;
  let still = 0;
  let prev = new Set(edgeContacts(x, y, poly, r).map((c) => c.i));
  for (let i = 0; i < 120; i++) {
    const contacts = edgeContacts(x, y, poly, r + 0.02);
    let ax = 0;
    let ay = -g;
    if (contacts.length) {
      // Roll on the most upward-facing contact.
      const n = contacts.reduce((a, b) => (b.n.y > a.n.y ? b : a)).n;
      if (n.y >= ab.groundCos) standTicks++;
      const gn = -g * n.y;
      ax = -gn * n.x * (2 / 3);
      ay = (-g - gn * n.y) * (2 / 3);
      const vn = vx * n.x + vy * n.y;
      const tx = vx - vn * n.x;
      const ty = vy - vn * n.y;
      const vt = Math.hypot(tx, ty);
      if (n.y >= ab.groundCos && vt > 0.2) {
        const b = Math.min(brake, vt / dt);
        ax -= (tx / vt) * b;
        ay -= (ty / vt) * b;
      }
      away = 0;
    } else if (++away > 18) {
      // Rolled off / bounced clear after landing: not this landing's problem.
      // Never really on it: a graze.
      return standTicks >= 14 ? { ok: true, maxImpact } : { ok: false, reason: 'graze', maxImpact };
    }
    vx += ax * dt;
    vy += ay * dt;
    x += vx * dt;
    y += vy * dt;
    const now = edgeContacts(x, y, poly, r);
    for (const c of now) {
      if (prev.has(c.i)) continue;
      const approach = -(vx * c.n.x + vy * c.n.y);
      if (approach <= 0.5) continue;
      const fall = Math.max(0, -vy);
      const impact = c.n.y >= ab.capCos - 1e-6 ? Math.min(approach, fall) : approach;
      maxImpact = Math.max(maxImpact, impact);
      if (impact > ab.impactLimit) return { ok: false, reason: 'lethal', impact, maxImpact };
    }
    // Resolve: push out of every touching edge, remove inward velocity.
    for (const c of now.sort((a, b) => a.d - b.d)) {
      const depth = r - c.d;
      if (depth > 0) {
        x += c.n.x * depth;
        y += c.n.y * depth;
      }
      const vn = vx * c.n.x + vy * c.n.y;
      if (vn < 0) {
        vx -= c.n.x * vn;
        vy -= c.n.y * vn;
      }
    }
    prev = new Set(now.map((c) => c.i));
    if (Math.hypot(vx, vy) < 0.3 && contacts.length) {
      if (++still > 12) return standTicks > 0 ? { ok: true, maxImpact } : { ok: false, reason: 'wall', maxImpact };
    } else {
      still = 0;
    }
  }
  return standTicks >= 14 ? { ok: true, maxImpact } : { ok: false, reason: 'wall', maxImpact };
}

/**
 * Evaluate a transition. Coordinates of target/obstacles must already be in
 * the launch's wrap frame.
 * @param {object[]} launches    from launchOptions()
 * @param {number[][]} targetPoly
 * @param {{poly:number[][], ref?:any, own?:boolean}[]} obstacles
 * @param {object} ab            ability(margin)
 * @param {{aimFraction?:number, aimX?:number, all?:boolean, noJump?:boolean}} [opts]  all: also
 *        return every successful option in `alternatives` (for real-physics fallbacks);
 *        noJump: only try rolling off (no jump)
 * @returns {{ok:boolean, launch?:object, speed?:number, jump?:boolean, landing?:object, points?:number[][], alternatives?:object[]}}
 */
export function evaluateTransition(launches, targetPoly, obstacles, ab, opts = {}) {
  const target = { poly: targetPoly, b: bounds(targetPoly), isTarget: true };
  const obs = [target, ...obstacles.map((o) => ({ ...o, b: bounds(o.poly) }))];
  const samples = Math.max(2, C.generation.FAIRNESS_SPEED_SAMPLES);
  let lastFail = null;
  const found = [];
  for (const launch of launches) {
    const side = launch.side;
    // Aim a little past the near end of the target's top, in the travel direction.
    const tb = target.b;
    const nearX = side > 0 ? tb.minX : tb.maxX;
    const span = tb.maxX - tb.minX;
    const aim = opts.aimX ?? nearX + side * Math.min(span * (opts.aimFraction ?? 0.35), span - ab.r);
    if (opts.noJump && launch.jumpOnly) continue;
    // Rolling off first, then jumps from full height down to a short hop.
    const tries = launch.jumpOnly ? [] : [0];
    if (!opts.noJump) tries.push(...ab.jumpVs);
    for (const jv of tries) {
      const jump = jv > 0;
      for (let k = 0; k < samples; k++) {
        const speed = launch.vmin + ((launch.vmax - launch.vmin) * k) / (samples - 1);
        const res = simulate(launch, speed, jump, aim, target, obs, ab, jv);
        if (res.result === 'landed') {
          const ok = { ok: true, launch, speed, jump, aimX: aim, jumpV: jv, landing: { x: res.x, y: res.y, impact: res.impact }, points: res.points };
          if (!opts.all) return ok;
          found.push(ok);
          if (found.length >= 16) return { ...found[0], alternatives: found };
          continue;
        }
        lastFail = res.result;
      }
    }
  }
  if (found.length) return { ...found[0], alternatives: found };
  return { ok: false, reason: lastFail ?? 'no-launch' };
}

/**
 * Farthest horizontal landing distance onto a flat floor `drop` below the
 * launch point, within the impact limit (momentum-gap and jump-gap sizing).
 * opts.jump: true = only jumping launches, false = only rolling off (no jump),
 * undefined = either.
 */
export function maxReach(launches, drop, ab, opts = {}) {
  let best = 0;
  for (const launch of launches) {
    const side = launch.side;
    const floorY = launch.y - drop;
    const floor = [
      [launch.x - side * 2, floorY - 3],
      [launch.x + side * 80, floorY - 3],
      [launch.x + side * 80, floorY],
      [launch.x - side * 2, floorY],
    ];
    const target = { poly: floor, b: bounds(floor), isTarget: true };
    for (const jump of launch.jumpOnly ? [true] : [false, true]) {
      if (opts.jump !== undefined && jump !== opts.jump) continue;
      const res = simulate(launch, launch.vmax, jump, launch.x + side * 200, target, [target], ab);
      if (res.result === 'landed') best = Math.max(best, Math.abs(res.x - launch.x));
    }
  }
  return best;
}

export { translate };

// ===========================================================================
// Assist checks (Infinite mode assist gaps, Milestone 6)
// ===========================================================================

/** Nearest hit of a ray from (ox, oy) along unit (dx, dy), up to len, on any polygon edge. */
function rayHit(ox, oy, dx, dy, len, polys) {
  let best = null;
  for (const poly of polys) {
    for (let i = 0; i < poly.length; i++) {
      const [ax, ay] = poly[i];
      const [bx, by] = poly[(i + 1) % poly.length];
      const ex = bx - ax;
      const ey = by - ay;
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-12) continue;
      const t = ((ax - ox) * ey - (ay - oy) * ex) / den;
      const u = ((ax - ox) * dy - (ay - oy) * dx) / den;
      if (t < 0 || t > len || u < 0 || u > 1) continue;
      if (!best || t < best.d) best = { x: ox + dx * t, y: oy + dy * t, d: t };
    }
  }
  return best;
}

/** Where the rope would attach from (x, y): the nearest surface inside the aim cone (like aimRope in the game). */
export function ropeAnchor(x, y, len, polys) {
  const half = (C.items.ROPE_AIM_CONE_ANGLE / 2) * DEG;
  const n = Math.max(2, C.items.ROPE_AIM_RAYS);
  let best = null;
  for (let i = 0; i < n; i++) {
    const a = -half + (2 * half * i) / (n - 1);
    const hit = rayHit(x, y, Math.sin(a), Math.cos(a), len, polys);
    if (hit && (!best || hit.d < best.d)) best = hit;
  }
  return best;
}

/**
 * On the rope from state st: attach (speed along the rope removed, the rest
 * x ROPE_ATTACH_SPEED_MULT), pump the swing toward aimX, slide down; let go
 * with a rope jump after `release` seconds (null = slide off the end). Then
 * the normal flight. Touching anything while on the rope hands over to the
 * flight (which judges the contact).
 */
function ropeFly(st, anchor, maxLen, release, launch, aimX, target, obstacles, ab) {
  const dt = C.generation.FAIRNESS_SIM_DT;
  const I = C.items;
  const { r, g } = ab;
  let { x, y, vx, vy } = st;
  const points = st.points.slice();
  const ax = anchor.x;
  const ay = anchor.y;
  let d = Math.hypot(x - ax, y - ay) || 1e-6;
  let ux = (x - ax) / d;
  let uy = (y - ay) / d;
  const vr0 = vx * ux + vy * uy;
  vx = (vx - ux * vr0) * I.ROPE_ATTACH_SPEED_MULT;
  vy = (vy - uy * vr0) * I.ROPE_ATTACH_SPEED_MULT;
  let len = d;
  for (let i = 1; i < 600; i++) {
    const t = i * dt;
    if (release !== null && t >= release) {
      // Rope jump: swing direction blended with up (JUMP_NORMAL_BLEND).
      d = Math.hypot(x - ax, y - ay) || 1;
      ux = (x - ax) / d;
      uy = (y - ay) / d;
      const vr = vx * ux + vy * uy;
      let sx = vx - ux * vr;
      let sy = vy - uy * vr;
      const sl = Math.hypot(sx, sy);
      if (sl > 0.5) {
        sx /= sl;
        sy /= sl;
      } else {
        sx = Math.sign(aimX - x);
        sy = 0;
      }
      let jx = sx * ab.blend;
      let jy = sy * ab.blend + (1 - ab.blend);
      const jl = Math.hypot(jx, jy) || 1;
      jx /= jl;
      jy /= jl;
      const along = vx * jx + vy * jy;
      const dv = Math.max(along, 0) + I.ROPE_JUMP_VELOCITY - along;
      return fly({ x, y, vx: vx + jx * dv, vy: vy + jy * dv, points }, launch, aimX, target, obstacles, ab);
    }
    const prev = { x, y, vx, vy, points };
    // Pump toward the target.
    d = Math.hypot(x - ax, y - ay) || 1;
    let tx = -(y - ay) / d;
    let ty = (x - ax) / d;
    if (tx * (aimX - x) < 0) {
      tx = -tx;
      ty = -ty;
    }
    vx += tx * I.ROPE_SWING_CONTROL * dt;
    vy += ty * I.ROPE_SWING_CONTROL * dt - g * dt;
    x += vx * dt;
    y += vy * dt;
    len += I.ROPE_SLIDE_SPEED * dt;
    if (len >= maxLen) return fly({ x, y, vx, vy, points }, launch, aimX, target, obstacles, ab);
    d = Math.hypot(x - ax, y - ay) || 1;
    if (d > len) {
      ux = (x - ax) / d;
      uy = (y - ay) / d;
      x = ax + ux * len;
      y = ay + uy * len;
      const vr = vx * ux + vy * uy;
      if (vr > 0) {
        vx -= ux * vr;
        vy -= uy * vr;
      }
    }
    if (i % 3 === 0) points.push([x, y]);
    for (const ob of obstacles) {
      if (x < ob.b.minX - r || x > ob.b.maxX + r || y < ob.b.minY - r || y > ob.b.maxY + r) continue;
      const c = closestOnPolygon(x, y, ob.poly);
      if (c.inside || c.d < r) return fly(prev, launch, aimX, target, obstacles, ab);
    }
  }
  return { result: 'miss', points };
}

/** Does obstacle o (with bounds b) overlap the box? (A placed platform there would be inside something.) */
function overlapsBox(o, x0, x1, y0, y1) {
  const b = o.b;
  if (b.maxX < x0 || b.minX > x1 || b.maxY < y0 || b.minY > y1) return false;
  for (const [x, y] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1], [(x0 + x1) / 2, (y0 + y1) / 2]]) {
    const c = closestOnPolygon(x, y, o.poly);
    if (c.inside || c.d < 0.2) return true;
  }
  return false;
}

/**
 * Can the ball make this transition with ONE assist (at its base level, no
 * fairness margin)? `ab` must already carry the assist's stats (see
 * ability(1, stats)). kind:
 *   'stats'     a stat modifier (Spring Legs, Reinforced Shell, Air Steering, Overdrive)
 *   'airJump'   Double Jump: one air jump at some point of the flight
 *   'brake'     Air Brake: once, at some point of the flight
 *   'platform'  Placeable Platform: placed under the ball mid-air, land on it, go on from there
 *   'rope'      Rope: fired mid-air, swing/slide, then let go (jump or slide off)
 * The successful plan says when to act (act.t, seconds after leaving).
 * @returns {{ok:boolean, launch?, speed?, jump?, jumpV?, aimX?, act?, points?, alternatives?}}
 */
export function evaluateAssist(kind, launches, targetPoly, obstacles, ab, opts = {}) {
  if (kind === 'stats') return evaluateTransition(launches, targetPoly, obstacles, ab, opts);
  const target = { poly: targetPoly, b: bounds(targetPoly), isTarget: true };
  const obs = [target, ...obstacles.map((o) => ({ ...o, b: bounds(o.poly) }))];
  const G = C.generation;
  const samples = Math.max(2, G.ASSIST_SPEED_SAMPLES);
  const polys = obs.map((o) => o.poly);
  const found = [];
  for (const launch of launches) {
    const side = launch.side;
    const tb = target.b;
    const nearX = side > 0 ? tb.minX : tb.maxX;
    const span = tb.maxX - tb.minX;
    const aim = opts.aimX ?? nearX + side * Math.min(span * 0.35, span - ab.r);
    const tries = launch.jumpOnly ? [] : [0];
    tries.push(...ab.jumpVs);
    for (const jv of tries) {
      const jump = jv > 0;
      for (let k = 0; k < samples; k++) {
        const speed = launch.vmin + ((launch.vmax - launch.vmin) * k) / (samples - 1);
        for (const frac of G.ASSIST_ACTION_FRACTIONS) {
          const base = { launch, speed, jump, jumpV: jv, aimX: aim };
          let res = null;
          let extra = {};
          if (kind === 'airJump' || kind === 'brake') {
            const act = { kind, frac };
            res = simulate(launch, speed, jump, aim, target, obs, ab, jv, act);
            if (act.at === undefined) continue; // over before acting: not this assist's doing
            extra = { act: { kind, t: act.at } };
          } else {
            const st = simulate(launch, speed, jump, aim, target, obs, ab, jv, { kind: 'stop', frac });
            if (st.result !== 'stopped') continue;
            if (kind === 'platform') {
              // Land on a platform placed right under the ball (flat: head-on = fall speed).
              if (Math.max(0, -st.vy) > ab.impactLimit) continue;
              const w = C.items.PLACED_PLATFORM_WIDTH_BY_LEVEL[0];
              const top = st.y - ab.r - C.items.PLACED_PLATFORM_GAP;
              const x0 = st.x - w / 2;
              const x1 = st.x + w / 2;
              const t2 = top - C.items.PLACED_PLATFORM_THICKNESS;
              // Inside (or right against) another platform: not a fair place for it.
              if (obs.some((o) => !o.isTarget && overlapsBox(o, x0 - 0.3, x1 + 0.3, t2 - 0.3, top + 2.2))) continue;
              const placed = [
                [x0, t2],
                [x1, t2],
                [x1, top],
                [x0, top],
              ];
              const node = { outline: placed, top: [[x0, top], [x1, top]] };
              const side2 = Math.sign((tb.minX + tb.maxX) / 2 - st.x) || side;
              const l2 = launchOptions(node, side2, ab);
              const res2 = evaluateTransition(l2, targetPoly, [...obstacles, { poly: placed, own: true }], ab);
              if (!res2.ok) continue;
              res = { result: 'landed', points: st.points.concat(res2.points), x: res2.landing.x, y: res2.landing.y, impact: res2.landing.impact };
              extra = {
                act: { kind: 'platform', t: st.t },
                placed: { x: st.x, top, width: w },
                second: { launch: res2.launch, speed: res2.speed, jump: res2.jump, jumpV: res2.jumpV, aimX: res2.aimX },
              };
            } else if (kind === 'rope') {
              if (-st.vy >= ab.lockSpeed) continue; // too fast to fire the rope
              const maxLen = C.items.ROPE_LENGTH_BY_LEVEL[0];
              const anchor = ropeAnchor(st.x, st.y, maxLen, polys);
              if (!anchor) continue;
              for (const release of [null, ...G.ASSIST_ROPE_RELEASES]) {
                const rr = ropeFly(st, anchor, maxLen, release, launch, aim, target, obs, ab);
                if (rr.result === 'landed') {
                  res = rr;
                  extra = { act: { kind: 'rope', t: st.t }, anchor: { x: anchor.x, y: anchor.y }, release };
                  break;
                }
              }
              if (!res) continue;
            }
          }
          if (res?.result !== 'landed') continue;
          const ok = { ok: true, ...base, ...extra, landing: { x: res.x, y: res.y, impact: res.impact }, points: res.points };
          if (!opts.all) return ok;
          found.push(ok);
          if (found.length >= 6) return { ...found[0], alternatives: found };
        }
      }
    }
  }
  if (found.length) return { ...found[0], alternatives: found };
  return { ok: false, reason: 'no-assist-way' };
}
