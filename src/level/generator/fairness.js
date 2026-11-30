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
import { closestOnPolygon, edgeNormal, pointInPolygon, pointSegment, topAt, translate, bounds } from './geometry.js';

const DEG = Math.PI / 180;
// Landings must touch down at least this far inside the target's ends.
const LANDING_END_MARGIN = 0.6;
// Speed at which a ball rolling off an edge from (nearly) rest leaves it
// after pivoting around the corner: sqrt(4/7 * g * r) for a rolling disc.
const leaveSpeed = () => Math.sqrt((4 / 7) * C.world.GRAVITY * C.ball.BALL_RADIUS);

/** Base-character abilities scaled by a fairness margin. */
export function ability(margin) {
  const m = C.movement;
  return {
    margin,
    g: C.world.GRAVITY,
    r: C.ball.BALL_RADIUS,
    cap: m.CONTROL_SPEED_CAP,
    accel: m.GROUND_ACCELERATION,
    airAccel: m.GROUND_ACCELERATION * m.AIR_CONTROL_MULTIPLIER,
    brake: m.GROUND_ACCELERATION * m.COUNTER_STEER_STRENGTH,
    airBrake: m.GROUND_ACCELERATION * m.AIR_CONTROL_MULTIPLIER * m.COUNTER_STEER_STRENGTH,
    jumpV: C.jump.JUMP_MAX_VELOCITY * margin,
    // Jump strengths a player can pick by holding jump longer or shorter:
    // full, medium and a short hop (lower arcs clear low ceilings).
    jumpVs: [
      C.jump.JUMP_MAX_VELOCITY,
      (C.jump.JUMP_MAX_VELOCITY + C.jump.JUMP_MIN_VELOCITY) / 2,
      C.jump.JUMP_MIN_VELOCITY,
    ].map((v) => v * margin),
    blend: C.jump.JUMP_NORMAL_BLEND,
    impactLimit: C.death.DEATH_IMPACT_SPEED * margin,
    groundCos: Math.cos(C.movement.GROUND_MAX_SLOPE_ANGLE * DEG),
    capCos: Math.cos(C.death.IMPACT_FALL_CAP_MAX_SLOPE * DEG),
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
function simulate(launch, speed, jump, aimX, target, obstacles, ab, jumpV = ab.jumpV) {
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
  const points = [[x, y]];
  const yTarget = target.b.maxY + r;
  const floorY = target.b.minY - 4;
  for (let i = 1; i < 600; i++) {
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
        return { result: 'landed', x, y, impact: Math.max(impact, settled.maxImpact), points, vx, vy };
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
