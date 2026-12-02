/**
 * Seeded stage generator (Milestone 3).
 *
 * Overview
 * --------
 * A PATH is a chain of platforms the ball descends: it leaves one platform
 * over an edge (or jumps from a safe spot), flies a horizontal GAP while
 * dropping, and lands on the next platform's landing surface. Every platform
 * decides its exit side when it is created ("planned exit"), so its landing
 * surface can tilt toward that exit (a launch ramp) or, with
 * DEFLECT_AWAY_CHANCE, away from it. Exits stay inside a corridor PATH_WIDTH
 * wide around the path's guide line, which snakes left/right
 * (PATH_SNAKE_AMPLITUDE / PATH_SNAKE_FREQUENCY). Coordinates are unbounded:
 * paths simply wrap around the cylinder, and every distance check is wrapped.
 *
 * Paths branch (BRANCH_PROBABILITY: a platform's other side starts a new
 * path), cross (CROSS_PROBABILITY: a path's guide moves through a
 * neighbour's), and merge (MERGE_PROBABILITY: a path's next landing is
 * another path's platform). Paths keep MIN_PATH_SEPARATION apart otherwise.
 * Side-by-side choices (MULTI_PLATFORM_CHANCE) and momentum gaps
 * (MOMENTUM_GAP_FREQUENCY) are placed along paths. Shortcuts connect points
 * whose path distance is much longer than their direct distance, using the
 * "hard" profile. The stage ends on a full-width goal platform.
 *
 * Fairness: every transition is checked with a trajectory estimate of the
 * base ball (see fairness.js) as it is placed, against the final merged
 * platform shape. The successful trajectory and the space above each landing
 * surface become keep-out zones (MIN_PATH_CLEARANCE) so later platforms never
 * block a path. Afterwards:
 *   1. validate()       re-checks every transition against the final layout,
 *   2. verifyPhysics()  replays every transition in the real physics engine
 *                       (falling back to other options the estimate found),
 *   3. finalizeRoutes() drops rejected transitions, prunes every platform that
 *                       can no longer reach the goal (no dead ends), and
 *                       checks the goal is reachable from the start.
 * Failing shortcuts / side-by-side spots are discarded; a stage that can't be
 * completed is regenerated from a derived seed (deterministically).
 */
import { CONFIG as C } from '../../config.js';
import { Rng, hashSeed } from '../../core/rng.js';
import { wrapDelta } from '../../core/wrap.js';
import { Platform } from '../../platforms/platform.js';
import { buildCompoundPlatform, buildBlock } from '../../platforms/compound.js';
import { profileAt, isHardProfile } from './profiles.js';
import { SpatialIndex, expandBounds } from './spatialIndex.js';
import { ability, launchOptions, evaluateTransition, evaluateAssist, maxReach, exitCorner } from './fairness.js';
import { activeAssists, assistStats } from './assists.js';
import { bounds, translate, polygonDistance, polylinePolygonDistance } from './geometry.js';
import { replayGame, replayTransition } from './physicsCheck.js';

const DEG = Math.PI / 180;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** How the fairness check got across (kept for debugging and real-physics replays). */
function planOf(res) {
  const L = res.launch;
  const plan = { launch: { kind: L.kind, x: L.x, y: L.y, n: L.n, side: L.side }, speed: res.speed, jump: res.jump, jumpV: res.jumpV, aimX: res.aimX };
  // Assist plans: when to act, and what (see fairness.js evaluateAssist).
  if (res.act) plan.act = { ...res.act };
  if (res.placed) plan.placed = { ...res.placed };
  if (res.second) plan.second = planOf(res.second);
  if (res.anchor) {
    plan.anchor = { ...res.anchor };
    plan.release = res.release;
  }
  return plan;
}

/**
 * Generate a stage-mode stage. Retries with derived seeds if the result
 * can't be validated (rare). Same seed => same stage.
 * @returns {{name:string, platforms:Platform[], spawn:{x:number,y:number}, labels:object[],
 *           goalY:number, debug:object, report:object}}
 */
export function generateStage(seed, opts = {}) {
  const base = hashSeed(seed);
  let result = null;
  for (let attempt = 0; attempt <= C.generation.MAX_REGENERATIONS; attempt++) {
    const gen = new StageGenerator((base + attempt * 0x9e3779b9) >>> 0, { chunks: opts.chunks });
    result = gen.run();
    result.report.seed = String(seed);
    result.report.regenerations = attempt;
    if (result.report.completable) break;
  }
  return result;
}

/** Run a step generator (see *generateSteps etc.) to completion; returns its result. */
export function drain(gen) {
  for (;;) {
    const r = gen.next();
    if (r.done) return r.value;
  }
}

export class StageGenerator {
  /**
   * @param {number} seedInt
   * @param {{infinite?: boolean, chunks?: number}} [opts]  chunks: stage length (default CHUNK_COUNT)
   */
  constructor(seedInt, opts = {}) {
    this.W = C.world.STAGE_WIDTH;
    this.infinite = !!opts.infinite;
    this.chunks = opts.chunks ?? C.world.CHUNK_COUNT;
    // Infinite mode has no bottom and no goal.
    this.depth = this.infinite ? Infinity : this.chunks * C.world.CHUNK_HEIGHT;
    this.goalTop = -this.depth;
    const root = new Rng(seedInt);
    this.rng = root.fork(); // path decisions
    this.shapeRng = root.fork(); // platform shapes
    this.shortRng = root.fork(); // shortcut selection
    this.snakePhase = this.rng.range(0, Math.PI * 2);
    this.index = new SpatialIndex(this.W);
    this.nodes = [];
    this.edges = [];
    this.paths = [];
    this.nextId = 1;
    this.report = {
      branches: 0,
      merges: 0,
      crosses: 0,
      deadEnds: 0,
      sideSpots: 0,
      momentumGaps: 0,
      shortcuts: 0,
      shortcutCandidates: 0,
      emergencyPlacements: 0,
      failedEdges: [],
    };
  }

  // =====================================================================
  // Main
  // =====================================================================

  run() {
    const t0 = performance.now();
    this.makeStart();
    this.makeGoal();
    // Chunk by chunk (Infinite mode will stream the same way).
    for (let chunk = 0; chunk < this.chunks; chunk++) this.generateUntil(-(chunk + 1) * C.world.CHUNK_HEIGHT);
    this.generateUntil(-Infinity); // whatever is left above the goal
    this.cleanupSideSpots();
    this.addShortcuts();
    this.validate();
    this.verifyPhysics();
    this.finalizeRoutes();
    this.report.ms = Math.round(performance.now() - t0);
    return this.output();
  }

  /** Step paths (highest first) until every active path's launch point is below y. */
  generateUntil(y) {
    drain(this.generateSteps(y));
  }

  /** Same as generateUntil, yielding after every placement (for time-sliced streaming). */
  *generateSteps(y) {
    for (let guard = 0; guard < 20000; guard++) {
      let best = null;
      let bestY = -Infinity;
      for (const p of this.paths) {
        if (!p.active) continue;
        const ly = this.launchPoint(p.last, p.exitSide).y;
        if (ly > bestY) {
          bestY = ly;
          best = p;
        }
      }
      if (!best || bestY <= y) return;
      this.step(best);
      yield;
    }
  }

  // =====================================================================
  // Difficulty by depth (Infinite mode overrides these)
  // =====================================================================

  /** Profile t for normal paths at height y: Stage ramps toward hard by DEPTH_DIFFICULTY_RAMP. */
  normalT(y) {
    return C.difficulty.DEPTH_DIFFICULTY_RAMP * clamp(-y / this.depth, 0, 1);
  }

  /** Profile t for shortcuts at height y ("hard"). */
  shortcutT(_y) {
    return 1;
  }

  /** Chance that a placement at height y is an assist gap (Stage: never). */
  assistChance(_y) {
    return 0;
  }

  /** Fairness margin (> 1) an assist gap at height y may need. */
  assistMargin(_y) {
    return 1;
  }

  /** 0..1: how far the allowed path count has grown from START to MAX_ACTIVE_PATHS. */
  growthT(y) {
    return Math.min(1, clamp(-y / this.depth, 0, 1) / C.generation.PATH_GROWTH_DEPTH_FRACTION);
  }

  // =====================================================================
  // Start & goal
  // =====================================================================

  makeStart() {
    const G = C.generation;
    const x0 = this.rng.range(0, this.W);
    const half = G.START_PLATFORM_WIDTH / 2;
    const shape = buildBlock(x0 - half, x0 + half, 0, 2);
    this.start = this.addNode(this.nodeData(shape, {}), null, 'start');
    this.spawn = { x: x0, y: C.ball.BALL_RADIUS + 0.05 };
    const count = this.rng.int(C.paths.START_PATH_COUNT[0], C.paths.START_PATH_COUNT[1]);
    const sides = count >= 2 ? [-1, 1] : [this.rng.sign()];
    for (const side of sides) {
      const p = this.newPath([this.start], side, x0 + side * (half + 3));
      if (count >= 2 && this.rng.chance(C.generation.BRANCH_MIRROR_SNAKE_CHANCE)) {
        // Two starting paths snake in opposite directions, starting at their exits.
        p.snakeSign = side;
        this.anchorGuide(p, x0 + side * (half + 3), 0);
      } else {
        p.targetBase = x0 + side * (count >= 2 ? C.paths.MIN_PATH_SEPARATION * 0.6 : half);
      }
    }
  }

  makeGoal() {
    const t = C.generation.GOAL_THICKNESS;
    const outline = [
      [0, this.goalTop - t],
      [this.W, this.goalTop - t],
      [this.W, this.goalTop],
      [0, this.goalTop],
    ];
    this.goal = { id: this.nextId++, kind: 'goal', outline, parts: [outline], top: [[0, this.goalTop], [this.W, this.goalTop]], bounds: bounds(outline), out: [], in: [], items: [] };
  }

  /** Goal surface as a polygon around x (it is infinitely wide on the cylinder). */
  goalPolyAround(x) {
    const t = C.generation.GOAL_THICKNESS;
    return [
      [x - 30, this.goalTop - t],
      [x + 30, this.goalTop - t],
      [x + 30, this.goalTop],
      [x - 30, this.goalTop],
    ];
  }

  /** Largest drop onto the flat goal that a profile's fairness margin allows. */
  goalReach(profile) {
    const v = C.death.DEATH_IMPACT_SPEED * profile.FAIRNESS_MARGIN;
    return (v * v) / (2 * C.world.GRAVITY) - 0.4;
  }

  // =====================================================================
  // Paths & guides
  // =====================================================================

  newPath(nodes, exitSide, base, extra = {}) {
    const p = {
      id: this.paths.length,
      nodes: nodes.slice(),
      get last() {
        return this.nodes[this.nodes.length - 1];
      },
      exitSide,
      base,
      targetBase: base,
      lastY: this.launchPoint(nodes[nodes.length - 1], exitSide).y,
      phaseOffset: this.rng.range(-0.4, 0.4),
      snakeSign: 1, // +1 / -1: which way this path's guide snakes (mirrored branches use -1 x parent)
      active: true,
      steps: 0,
      lastBranch: 0,
      crossing: null,
      guide: [],
      ...extra,
    };
    this.paths.push(p);
    return p;
  }

  /** The snake part of a path's guide at height y (without its center). */
  snake(p, y) {
    const s = C.paths;
    return p.snakeSign * s.PATH_SNAKE_AMPLITUDE * Math.sin(s.PATH_SNAKE_FREQUENCY * -y + this.snakePhase + p.phaseOffset);
  }

  guideX(p, y) {
    return p.base + this.snake(p, y);
  }

  /** Set a path's center so its guide passes through x at height y (no drift afterwards). */
  anchorGuide(p, x, y) {
    p.base = x - this.snake(p, y);
    p.targetBase = p.base;
  }

  /**
   * Two paths snaking in opposite directions spread apart and come back
   * together on their own; they may cross or merge there instead of pushing
   * each other away.
   */
  mirrored(p, q) {
    return p.snakeSign !== q.snakeSign;
  }

  /** Move the guide's center toward its target, at most GUIDE_DRIFT_RATE per unit of depth. */
  updateBase(p, y) {
    const dy = Math.max(0, p.lastY - y);
    p.lastY = y;
    const max = C.generation.GUIDE_DRIFT_RATE * dy;
    p.base += clamp(p.targetBase - p.base, -max, max);
    if (p.crossing !== null && Math.abs(p.targetBase - p.base) < 0.5) p.crossing = null;
  }

  activePaths() {
    return this.paths.filter((p) => p.active);
  }

  /** Paths allowed at height y: grows from the start count to MAX_ACTIVE_PATHS. */
  allowedPaths(y) {
    const startMax = C.paths.START_PATH_COUNT[1];
    return Math.round(startMax + (C.paths.MAX_ACTIVE_PATHS - startMax) * this.growthT(y));
  }

  keepSeparated(p, y) {
    const sep = C.paths.MIN_PATH_SEPARATION;
    for (const q of this.activePaths()) {
      if (q === p || p.crossing === q.id || q.crossing === p.id || this.mirrored(p, q)) continue;
      const d = wrapDelta(this.guideX(p, y) - this.guideX(q, y));
      if (Math.abs(d) < sep) p.targetBase = p.base + (d >= 0 ? 1 : -1) * (sep - Math.abs(d) + 1);
    }
  }

  // =====================================================================
  // Nodes, edges & keep-out zones
  // =====================================================================

  /** Minimal stand-in for a candidate: its landing surface over a thin body. */
  proxyData(x0, x1, yL, yR) {
    const t = C.generation.PLATFORM_THICKNESS_RANGE[0];
    const outline = [
      [x0, yL - t],
      [x1, yR - t],
      [x1, yR],
      [x0, yL],
    ];
    return this.nodeData({ outline, parts: [outline], top: [[x0, yL], [x1, yR]], bounds: bounds(outline) });
  }

  /** Platform data for a built shape (not yet added). */
  nodeData(shape, { safeSpot = null } = {}) {
    const H = C.ball.BALL_DIAMETER + C.platforms.MIN_PATH_CLEARANCE;
    const top = shape.top;
    const headroom = [...top, ...top.slice().reverse().map(([x, y]) => [x, y + H])];
    let spot = null;
    if (safeSpot) {
      // Locate the flat section in the final top polyline.
      for (let i = 0; i < top.length - 1; i++) {
        const [ax, ay] = top[i];
        const [bx, by] = top[i + 1];
        if (Math.abs(ay - by) < 1e-6 && bx - ax >= safeSpot.width * 0.9) spot = { x: (ax + bx) / 2, y: ay, width: bx - ax };
      }
    }
    return { outline: shape.outline, parts: shape.parts, top, bounds: shape.bounds, headroom, safeSpot: spot, type: shape.type, count: shape.count };
  }

  addNode(data, path, kind = 'normal', extra = {}) {
    const node = { id: this.nextId++, kind, pathId: path ? path.id : null, ...data, out: [], in: [], items: [], ...extra };
    node.items.push(this.index.add({ kind: 'platform', poly: node.outline, bounds: node.bounds, node }));
    node.items.push(this.index.add({ kind: 'zone', poly: node.headroom, bounds: bounds(node.headroom), node }));
    this.nodes.push(node);
    if (path) path.nodes.push(node);
    return node;
  }

  /** Remove a platform (and its transitions). Never one already handed to the game. */
  removeNode(node) {
    if (node.emitted) return false;
    for (const it of node.items) this.index.remove(it);
    for (const e of [...node.out, ...node.in]) this.removeEdge(e);
    this.nodes.splice(this.nodes.indexOf(node), 1);
    node.removed = true;
  }

  addEdge(from, to, side, res, kind, margin) {
    const edge = {
      id: this.nextId++,
      from,
      to,
      side,
      kind,
      margin,
      points: res.points,
      landing: res.landing,
      jump: res.jump,
      speed: res.speed,
      // How the fairness check got across (kept for debugging and for the
      // real-physics replay test).
      plan: planOf(res),
      items: [],
    };
    if (to !== this.goal) edge.items.push(this.index.add({ kind: 'zone', line: res.points, bounds: bounds(res.points), edge }));
    from.out.push(edge);
    to.in.push(edge);
    this.edges.push(edge);
    return edge;
  }

  removeEdge(e) {
    for (const it of e.items) this.index.remove(it);
    e.from.out.splice(e.from.out.indexOf(e), 1);
    e.to.in.splice(e.to.in.indexOf(e), 1);
    const i = this.edges.indexOf(e);
    if (i >= 0) this.edges.splice(i, 1);
  }

  /** Exit corner of a node on a side (cached). */
  launchPoint(node, side) {
    node._exit ??= {};
    return (node._exit[side] ??= exitCorner(node.outline, side));
  }

  /**
   * Is a candidate platform clear of everything placed so far?
   *  - at least BALL_DIAMETER * NOTCH_MIN_FACTOR from other platforms (no crevices),
   *  - out of every landing surface's headroom (and its own headroom free),
   *  - MIN_PATH_CLEARANCE from the ball's edge along every validated trajectory
   *    (only "not blocking" for the edge the ball just used to arrive).
   */
  clearanceOK(cand, prevEdge = null) {
    const r = C.ball.BALL_RADIUS;
    const cl = C.platforms.MIN_PATH_CLEARANCE;
    const notch = C.ball.BALL_DIAMETER * C.platforms.NOTCH_MIN_FACTOR;
    if (cand.bounds.minY < this.goalTop + 0.5) return false;
    const hb = bounds(cand.headroom);
    const q = expandBounds(
      { minX: Math.min(cand.bounds.minX, hb.minX), minY: cand.bounds.minY, maxX: Math.max(cand.bounds.maxX, hb.maxX), maxY: hb.maxY },
      Math.max(notch, r + cl) + 0.5,
    );
    for (const { item, dx } of this.index.query(q)) {
      if (item.kind === 'platform') {
        const poly = translate(item.poly, dx);
        if (polygonDistance(cand.outline, poly) < notch) return false;
        if (polygonDistance(cand.headroom, poly) < 0.05) return false;
      } else if (item.poly) {
        if (polygonDistance(cand.outline, translate(item.poly, dx)) < 0.05) return false;
      } else {
        const need = item.edge === prevEdge ? r + 0.3 : r + cl;
        if (polylinePolygonDistance(translate(item.line, dx), cand.outline) < need) return false;
      }
    }
    return true;
  }

  /**
   * Fairness of launching from `from` toward `side` and landing on `target`
   * (node or candidate data). Coordinates are brought into the launch's wrap frame.
   */
  evaluate(from, side, target, ab, opts = {}) {
    const launches = launchOptions(from, side, ab);
    if (!launches.length) return { ok: false, reason: 'no-launch' };
    const lp = launches[0];
    let targetPoly;
    if (target === this.goal) {
      targetPoly = this.goalPolyAround(lp.x + side * 6);
    } else {
      const cx = (target.bounds.minX + target.bounds.maxX) / 2;
      targetPoly = translate(target.outline, wrapDelta(cx - lp.x) - (cx - lp.x));
    }
    const tb = bounds(targetPoly);
    const q = expandBounds(
      {
        minX: Math.min(lp.x, tb.minX),
        minY: Math.min(lp.y, tb.minY),
        maxX: Math.max(lp.x, tb.maxX),
        // A rope may attach to anything within its reach above the ball.
        maxY: Math.max(lp.y, tb.maxY) + (opts.assist === 'rope' ? C.items.ROPE_LENGTH_BY_LEVEL[0] : 4),
      },
      4,
    );
    const obstacles = [];
    for (const { item, dx } of this.index.query(q, (it) => it.kind === 'platform' && it.node !== target)) {
      obstacles.push({ poly: translate(item.poly, dx), own: item.node === from, ref: item.node });
    }
    const evalOpts = target === this.goal ? { aimX: lp.x + side * 3 } : opts;
    if (opts.assist) return evaluateAssist(opts.assist, launches, targetPoly, obstacles, ab, evalOpts);
    return evaluateTransition(launches, targetPoly, obstacles, ab, evalOpts);
  }

  profileFor(p, y) {
    return profileAt(p.isShortcut ? this.shortcutT(y) : this.normalT(y));
  }

  // =====================================================================
  // Stepping
  // =====================================================================

  step(p) {
    const cur = p.last;
    const s = p.exitSide;
    const launch = this.launchPoint(cur, s);
    this.updateBase(p, launch.y);
    const profile = this.profileFor(p, launch.y);
    p.guide.push([this.guideX(p, launch.y), launch.y]);
    p.steps++;

    // Close enough to the goal: finish (Stage mode only).
    if (this.goal && launch.y - this.goalTop <= this.goalReach(profile) && this.finishToGoal(p, profile)) return;

    this.keepSeparated(p, launch.y);
    if (this.maybeMerge(p, profile, false)) return;
    this.maybeCross(p);
    this.maybeBranch(p, launch.y);

    if (this.placeNext(p, cur, s, profile)) return;
    this.handleStuck(p, profile);
  }

  maybeCross(p) {
    if (p.crossing !== null || !this.rng.chance(C.paths.CROSS_PROBABILITY)) return;
    const others = this.activePaths().filter((q) => q !== p);
    if (!others.length) return;
    const y = p.lastY;
    let q = null;
    let best = Infinity;
    for (const o of others) {
      const d = Math.abs(wrapDelta(this.guideX(p, y) - this.guideX(o, y)));
      if (d < best) {
        best = d;
        q = o;
      }
    }
    const d = wrapDelta(p.base - q.base);
    p.crossing = q.id;
    p.targetBase = p.base - (d >= 0 ? 1 : -1) * (Math.abs(d) + C.paths.MIN_PATH_SEPARATION * 1.1);
    this.report.crosses++;
  }

  maybeBranch(p, y) {
    if (this.activePaths().length >= this.allowedPaths(y)) return;
    if (p.steps - p.lastBranch < C.generation.BRANCH_MIN_STEPS) return;
    if (!this.rng.chance(C.paths.BRANCH_PROBABILITY)) return;
    const sep = C.paths.MIN_PATH_SEPARATION;
    const cur = p.last;
    if (cur.kind === 'side' || cur.sibling) return;
    if (this.rng.chance(C.generation.BRANCH_MIRROR_SNAKE_CHANCE)) {
      // Mirrored branch: starts where the parent is and snakes the opposite
      // way, so the two spread apart (and meet again further down).
      const child = this.newPath([cur], -p.exitSide, p.base, { parent: p.id, phaseOffset: p.phaseOffset, snakeSign: -p.snakeSign });
      this.anchorGuide(child, this.guideX(p, y), y);
      child.lastBranch = 0;
      p.lastBranch = p.steps;
      this.report.branches++;
      this.report.mirroredBranches = (this.report.mirroredBranches ?? 0) + 1;
      return;
    }
    // Room for a new guide (same snake, shifted) on either side?
    for (const dir of this.rng.shuffle([-1, 1])) {
      const base = p.base + dir * sep;
      const gx = base + (this.guideX(p, y) - p.base);
      const crowded = this.activePaths().some((q) => q !== p && Math.abs(wrapDelta(gx - this.guideX(q, y))) < sep * 0.9);
      if (crowded) continue;
      const child = this.newPath([cur], -p.exitSide, p.base, { parent: p.id, snakeSign: p.snakeSign });
      child.targetBase = base;
      child.lastBranch = 0;
      p.lastBranch = p.steps;
      this.report.branches++;
      return;
    }
  }

  maybeMerge(p, profile, forced) {
    const others = this.activePaths().filter((q) => q !== p && !q.isShortcut);
    if (!others.length || p.nodes.length < 3) return false;
    const y = this.launchPoint(p.last, p.exitSide).y;
    const sep = C.paths.MIN_PATH_SEPARATION;
    if (!forced) {
      const near = others.some((q) => Math.abs(wrapDelta(this.guideX(p, y) - this.guideX(q, y))) < sep * 1.4);
      if (!near || !this.rng.chance(C.paths.MERGE_PROBABILITY)) return false;
    }
    const ab = ability(profile.FAIRNESS_MARGIN);
    const maxDrop = (C.generation.PATH_DROP_RANGE[1] / profile.PLATFORM_DENSITY) * 1.3;
    const cands = [];
    for (const q of others) {
      for (const n of q.nodes) {
        if (n.kind === 'start' || n.removed) continue;
        const top = n.bounds.maxY;
        if (top > y - 2 || top < y - maxDrop) continue;
        const lp = this.launchPoint(p.last, p.exitSide);
        const cx = (n.bounds.minX + n.bounds.maxX) / 2;
        if (Math.abs(wrapDelta(cx - lp.x)) > 25) continue;
        cands.push({ q, n, top });
      }
    }
    cands.sort((a, b) => b.top - a.top);
    for (const { q, n } of cands.slice(0, 5)) {
      for (const side of [p.exitSide, -p.exitSide]) {
        if (side !== p.exitSide && !forced) continue;
        const res = this.evaluate(p.last, side, n, ab);
        if (!res.ok) continue;
        this.addEdge(p.last, n, side, res, 'merge', ab.margin);
        this.resolveSibling(p.last, n, ab);
        p.active = false;
        p.mergedInto = q.id;
        this.report.merges++;
        return true;
      }
    }
    return false;
  }

  finishToGoal(p, profile) {
    const ab = ability(profile.FAIRNESS_MARGIN);
    for (const side of [p.exitSide, -p.exitSide]) {
      const res = this.evaluate(p.last, side, this.goal, ab);
      if (!res.ok) continue;
      this.addEdge(p.last, this.goal, side, res, 'goal', ab.margin);
      this.resolveSibling(p.last, this.goal, ab);
      p.active = false;
      p.reachedGoal = true;
      return true;
    }
    return false;
  }

  /** A side-by-side spot must reach the same next landing as its partner, or it goes. */
  resolveSibling(node, target, ab) {
    const S = node.sibling;
    if (!S) return;
    const res = this.evaluate(S, S.planned, target, ab);
    if (res.ok) this.addEdge(S, target, S.planned, res, 'side', ab.margin);
    else this.removeSideSpot(node);
    node.sibling = null;
  }

  removeSideSpot(node) {
    const S = node.sibling;
    if (!S) return;
    node.sibling = null;
    if (this.removeNode(S) !== false) this.report.sideSpots--;
  }

  handleStuck(p, profile) {
    // 1) Merge into a neighbour.
    if (this.maybeMerge(p, profile, true)) return;
    // 2) Try leaving the platform the other way.
    if (this.placeNext(p, p.last, -p.exitSide, profile)) return;
    // 3) Back up: drop the last platform and retry from the one before.
    if (this.backtrack(p)) return;
    // 4) A branch that never placed a platform of its own just disappears.
    const others = this.activePaths().filter((q) => q !== p);
    if (p.nodes.length === 1 && others.length && this.canAbandon(p)) {
      p.active = false;
      p.vanished = true;
      return;
    }
    // 5) Other paths remain: this one is a dead end (pruned after validation).
    if (others.length && this.canAbandon(p)) {
      this.removeSideSpot(p.last);
      p.active = false;
      p.deadEnd = true;
      this.report.deadEnds++;
      return;
    }
    // 6) The last path must go on: simple flat platforms, relaxed.
    this.report.emergencyPlacements++;
    if (this.placeNext(p, p.last, p.exitSide, profile, { emergency: true })) return;
    if (this.placeNext(p, p.last, -p.exitSide, profile, { emergency: true })) return;
    p.active = false;
    p.deadEnd = true;
    this.report.deadEnds++;
  }

  /** May path p end as a dead end? (Infinite mode: not if that strands platforms already handed out.) */
  canAbandon(_p) {
    return true;
  }

  /**
   * Remove a stuck path's last platform so the next step retries from the
   * one before (with fresh random values). Only for a plain platform nothing
   * else depends on; limited per path.
   */
  backtrack(p) {
    if ((p.backtracks ?? 0) >= C.generation.MAX_BACKTRACKS || p.nodes.length < 3) return false;
    const last = p.last;
    if (last.emitted || last.in.length !== 1 || last.out.length || last.sibling || last.kind === 'side') return false;
    if (this.paths.some((q) => q !== p && q.nodes.includes(last))) return false;
    this.removeNode(last);
    p.nodes.pop();
    p.exitSide = p.last.planned ?? p.exitSide;
    p.backtracks = (p.backtracks ?? 0) + 1;
    this.report.backtracks = (this.report.backtracks ?? 0) + 1;
    return true;
  }

  /** Pick the planned exit (continue = far end, reverse = near end) that keeps exits in the corridor. */
  chooseExit(p, x0, x1, s, y, guideFn) {
    const target = guideFn ? guideFn(y) : this.guideX(p, y);
    const corridor = p.isShortcut ? C.generation.SHORTCUT_CORRIDOR : C.paths.PATH_WIDTH / 2 + C.generation.PATH_EXIT_CORRIDOR_SLACK;
    const far = s > 0 ? x1 : x0;
    const near = s > 0 ? x0 : x1;
    const dFar = Math.abs(wrapDelta(far - target));
    const dNear = Math.abs(wrapDelta(near - target));
    const inFar = dFar <= corridor;
    const inNear = dNear <= corridor;
    if (inFar && inNear) return this.rng.chance(0.5) ? s : -s;
    if (inFar) return s;
    if (inNear) return -s;
    return dFar < dNear ? s : -s;
  }

  /**
   * Place the next platform of path p after `cur`, leaving toward side s.
   * Tries PLACEMENT_ATTEMPTS candidates with progressively relaxed values.
   */
  placeNext(p, cur, s, profile, opts = {}) {
    const G = C.generation;
    const ab = ability(profile.FAIRNESS_MARGIN);
    const launch = this.launchPoint(cur, s);
    const A = opts.emergency ? 8 : G.PLACEMENT_ATTEMPTS;
    const minClear = 3; // keep this much room above the goal for the final drop
    const floorY = opts.floorY ?? this.goalTop + minClear;
    let sib = cur.sibling && cur.sibling.planned === -s ? cur.sibling : null;
    const prevEdge = cur.in[0] ?? null;
    // Side-by-side choice (V shape): this platform A goes toward s and leaves
    // back toward the middle; a partner B goes toward -s from the same
    // platform and also leaves toward the middle; both land on one shared C.
    const wantChoice =
      !p.isShortcut &&
      !opts.emergency &&
      cur.kind !== 'start' &&
      cur.kind !== 'side' &&
      !cur.sibling &&
      cur.out.every((e) => e.side === s) &&
      this.rng.chance(C.paths.MULTI_PLATFORM_CHANCE);
    // Jump gap: too wide to roll across, so a jump is required (not for the
    // shared landing of a V or right after a momentum runway).
    const wantJump = !opts.emergency && !sib && !cur.runway && this.rng.chance(C.paths.JUMP_GAP_CHANCE);
    // Assist gap (Infinite, deep down): more than the base character can do,
    // cleared by some modifiers/items. No random draw where the chance is 0,
    // so Stage generation is unaffected.
    const assistChance = !opts.emergency && !sib && !cur.runway && !p.isShortcut && cur.kind !== 'side' && !wantChoice ? this.assistChance(launch.y) : 0;
    const wantAssist = assistChance > 0 && this.rng.chance(assistChance);
    const assistDrop = wantAssist && this.rng.chance(C.infinite.ASSIST_DROP_SHARE);
    const abA = wantAssist ? ability(this.assistMargin(launch.y)) : null;

    for (let a = 0; a < A; a++) {
      const relax = opts.emergency ? 1 : a / A;
      if (sib && a === Math.floor(A / 2)) {
        // Couldn't satisfy both side-by-side platforms: drop the side spot.
        this.removeSideSpot(cur);
        sib = null;
      }
      const simple = opts.emergency || a >= A - 3;
      let usedMomentum = false;
      let usedJumpGap = false;
      let usedAssist = false;
      let h =(this.rng.inRange(G.PATH_DROP_RANGE) / profile.PLATFORM_DENSITY) * (1 - 0.45 * relax);
      h = Math.max(2.5, Math.min(h, launch.y - floorY));
      if (launch.y - h < floorY - 0.01 || h < 2) return null;
      let g = this.rng.inRange(profile.GAP_SIZE_RANGE) * (1 - 0.6 * relax);
      let w = this.rng.inRange(profile.PLATFORM_SIZE_RANGE);
      let ang = this.rng.inRange(profile.LANDING_ANGLE_RANGE) * (1 - 0.7 * relax);
      let runway = false;
      if (simple) {
        w = clamp(w, 5, 9);
        ang = 0;
        g = Math.min(g, 3);
      } else if (cur.runway && a < A / 2) {
        const mg = this.momentumGap(cur, s, h, ab);
        if (mg) {
          g = mg;
          usedMomentum = true;
        }
      } else if (wantAssist && a < A / 2) {
        const sized = this.assistGapSize(cur, s, h, abA, assistDrop);
        if (sized) {
          ({ h, g } = sized);
          if (assistDrop) ang = Math.min(ang, 6); // nearly flat: the drop's speed counts head-on
          usedAssist = true;
        }
      } else if (wantJump && a < A / 2) {
        // A jump adds height before the fall, so keep the drop small enough
        // that a full jump still lands within the impact limit on flat ground.
        const hJump = (ab.impactLimit ** 2 - ab.jumpV ** 2) / (2 * ab.g) - 0.5;
        h = clamp(Math.min(h, hJump), 2.5, h);
        const jg = this.jumpGap(cur, s, h, ab);
        if (jg) {
          g = jg;
          usedJumpGap = true;
        }
      } else if (!p.isShortcut && !wantChoice && !wantJump && !sib && !cur.runway && a < A / 3 && this.rng.chance(C.paths.MOMENTUM_GAP_FREQUENCY)) {
        runway = true;
        w = this.rng.inRange(G.MOMENTUM_RUNWAY_LENGTH_RANGE);
        ang = this.rng.inRange(G.MOMENTUM_RUNWAY_ANGLE_RANGE);
      }
      if (sib && !simple) {
        // Shared landing C of a V: stretch it from under this exit to under
        // the partner's exit, nearly flat so it takes the ball from both sides.
        const xB = launch.x + wrapDelta(this.launchPoint(sib, sib.planned).x - launch.x);
        const far = xB + sib.planned * 2.5;
        w = clamp(Math.abs(far - (launch.x + s * g)) + 1, 5, 22);
        ang *= 0.4;
      }

      const nearX = launch.x + s * g;
      const x0 = s > 0 ? nearX : nearX - w;
      const x1 = s > 0 ? nearX + w : nearX;
      const nearY = launch.y - h;
      const choice = wantChoice && a < A / 2;
      const planned = runway ? s : choice ? -s : this.chooseExit(p, x0, x1, s, nearY, opts.guideFn);
      const toward = runway || simple || a >= A / 2 ? true : !this.rng.chance(profile.DEFLECT_AWAY_CHANCE);
      const lowSide = toward ? planned : -planned;
      const rise = w * Math.tan(ang * DEG);
      const farY = lowSide === -s ? nearY + rise : nearY - rise;
      if (Math.min(nearY, farY) < floorY) continue;
      const [yL, yR] = s > 0 ? [nearY, farY] : [farY, nearY];
      const hard = isHardProfile(profile);
      const safeSpot = hard && !toward && !simple ? { x: (x0 + x1) / 2, width: C.platforms.SAFE_SPOT_MIN_WIDTH * 1.15 } : null;

      // Cheap proxy first: if just the landing surface's block isn't clear,
      // the full compound (which only adds material) won't be either.
      if (!simple && !this.clearanceOK(this.proxyData(x0, x1, yL, yR), prevEdge)) continue;
      const shape = simple
        ? buildBlock(x0, x1, nearY, 1.6)
        : buildCompoundPlatform({
            rng: this.shapeRng,
            profile,
            x0,
            x1,
            yL,
            yR,
            safeSpot,
            type: runway ? 'block' : undefined,
            count: runway ? 1 : undefined,
          });
      if (!shape) continue;
      const cand = this.nodeData(shape, { safeSpot });
      if (!this.clearanceOK(cand, prevEdge)) continue;
      let res;
      let assist = null;
      if (usedAssist) {
        // Possible with the extra margin, impossible for the base character
        // (full ability), and cleared by enough different assists.
        res = this.evaluate(cur, s, cand, abA);
        if (!res.ok || this.evaluate(cur, s, cand, ability(1)).ok) continue;
        const ways = this.findAssists(cur, s, cand);
        if (ways.length < C.infinite.ASSIST_MIN_SOLUTIONS) continue;
        assist = { kind: assistDrop ? 'drop' : 'gap', margin: abA.margin, ways };
      } else {
        res = this.evaluate(cur, s, cand, ab);
      }
      if (!res.ok) continue;
      if (usedJumpGap) {
        // Must really need the jump: rolling off at full ability (no margin)
        // onto the final shape must fail.
        const roll = res.jump ? this.evaluate(cur, s, cand, ability(1), { noJump: true }) : { ok: true };
        if (roll.ok) {
          if (a < A / 2) continue;
          usedJumpGap = false;
        }
      }
      let sibRes = null;
      if (sib) {
        sibRes = this.evaluate(sib, sib.planned, cand, ab);
        if (!sibRes.ok) continue;
      }

      // Accept.
      const kind = p.isShortcut ? 'shortcut' : runway ? 'runway' : 'normal';
      const node = this.addNode(cand, p, kind, { planned, toward, runway, profileT: profile.t, shortcut: !!p.isShortcut, chunk: Math.floor(-nearY / C.world.CHUNK_HEIGHT) });
      const edge = this.addEdge(cur, node, s, res, p.isShortcut ? 'shortcut' : 'main', assist ? assist.margin : ab.margin);
      edge.jumpGap = usedJumpGap && res.jump;
      if (assist) {
        edge.assist = assist;
        // Keep every assist's way clear too, not just the estimate's.
        for (const w of assist.ways) edge.items.push(this.index.add({ kind: 'zone', line: w.points, bounds: bounds(w.points), edge }));
        this.report.assistGaps = (this.report.assistGaps ?? 0) + 1;
      }
      if (sib) {
        this.addEdge(sib, node, sib.planned, sibRes, 'side', ab.margin);
        cur.sibling = null;
      }
      if (usedMomentum) this.report.momentumGaps++;
      if (usedJumpGap && res.jump) this.report.jumpGaps = (this.report.jumpGaps ?? 0) + 1;
      p.exitSide = planned;
      if (choice) this.trySideSpot(p, cur, s, node, profile, ab, h);
      return node;
    }
    if (sib) this.removeSideSpot(cur);
    return null;
  }

  /**
   * Momentum gap after a runway: wider than the ball can clear at the
   * control-cap speed (even with a jump), but within reach with the
   * runway's extra speed.
   */
  momentumGap(cur, s, h, ab) {
    const withSpeed = maxReach(launchOptions(cur, s, ab), h, ab);
    const flat = maxReach(launchOptions(cur, s, ab, { flatRunup: true }), h, ab);
    if (withSpeed - flat < 3) return null;
    return this.rng.range(flat + 0.5, withSpeed - 2.5);
  }

  /**
   * Jump gap: wider than the base ball can clear by rolling off at FULL speed
   * (no fairness margin, so even a perfect roll falls short), but within the
   * reach of a jump at the profile's fairness margin.
   */
  jumpGap(cur, s, h, ab) {
    const full = ability(1);
    const roll = maxReach(launchOptions(cur, s, full), h, full, { jump: false });
    const jump = maxReach(launchOptions(cur, s, ab), h, ab, { jump: true });
    if (jump - roll < 3) return null;
    return this.rng.range(roll + 1, jump - 2);
  }

  /**
   * Assist gap sizing: a wide gap (beyond the base character's farthest jump,
   * within reach at the assist margin) or a long drop (a flat landing from
   * there is above the base impact limit, within it at the assist margin).
   * @returns {{h:number, g:number}|null}
   */
  assistGapSize(cur, s, h, abA, drop) {
    const base = ability(1);
    if (drop) {
      const hBase = base.impactLimit ** 2 / (2 * base.g);
      const hMax = abA.impactLimit ** 2 / (2 * abA.g);
      if (hMax - hBase < 2) return null;
      return { h: this.rng.range(hBase + 1, hMax - 0.5), g: this.rng.range(1.5, 4) };
    }
    const far = maxReach(launchOptions(cur, s, abA), h, abA);
    const near = maxReach(launchOptions(cur, s, base), h, base);
    if (far - near < 2.5) return null;
    return { h, g: this.rng.range(near + 1, far - 1) };
  }

  /**
   * Which assists (at base level) get from `cur` (leaving toward s) onto the
   * candidate: [{id, kind, plan, points}].
   */
  findAssists(cur, s, cand) {
    const ways = [];
    for (const a of activeAssists()) {
      const res = this.evaluate(cur, s, cand, ability(1, assistStats(a)), { assist: a.kind });
      if (res.ok) ways.push({ id: a.id, kind: a.kind, plan: planOf(res), points: res.points });
    }
    return ways;
  }

  /**
   * Side-by-side choice (V shape). The new node A sits toward s from `cur`
   * and leaves back toward the middle (-s). Its partner B goes the other way
   * from `cur` (toward -s) and leaves toward the middle (+s). The next step
   * places one shared platform below the middle that both reach.
   */
  trySideSpot(p, cur, s, A, profile, ab, dropA) {
    const launch = this.launchPoint(cur, -s);
    for (let a = 0; a < 6; a++) {
      const g = this.rng.inRange(profile.GAP_SIZE_RANGE) * (1 - a * 0.08);
      const h = clamp(dropA + this.rng.range(-1.5, 1.5), 2.5, launch.y - this.goalTop - 6);
      const w = this.rng.inRange(profile.PLATFORM_SIZE_RANGE);
      const nearX = launch.x - s * g;
      const x0 = s > 0 ? nearX - w : nearX;
      const x1 = s > 0 ? nearX : nearX + w;
      const nearY = launch.y - h;
      const ang = this.rng.inRange(profile.LANDING_ANGLE_RANGE) * (1 - a * 0.1);
      const toward = a >= 3 || !this.rng.chance(profile.DEFLECT_AWAY_CHANCE);
      // B leaves toward +s from its near end; toward-tilt = near end low.
      const rise = w * Math.tan(ang * DEG);
      const farY = toward ? nearY + rise : nearY - rise;
      const [yL, yR] = s > 0 ? [farY, nearY] : [nearY, farY];
      if (!this.clearanceOK(this.proxyData(x0, x1, yL, yR), cur.in[0] ?? null)) continue;
      const shape = buildCompoundPlatform({ rng: this.shapeRng, profile, x0, x1, yL, yR });
      if (!shape) continue;
      const cand = this.nodeData(shape);
      if (!this.clearanceOK(cand, cur.in[0] ?? null)) continue;
      const res = this.evaluate(cur, -s, cand, ab);
      if (!res.ok) continue;
      const B = this.addNode(cand, null, 'side', { planned: s, toward, pathId: p.id, profileT: profile.t });
      this.addEdge(cur, B, -s, res, 'side', ab.margin);
      A.sibling = B;
      this.report.sideSpots++;
      return;
    }
  }

  cleanupSideSpots() {
    for (const n of this.nodes.slice()) {
      if (n.sibling) this.removeSideSpot(n);
    }
  }

  // =====================================================================
  // Shortcuts
  // =====================================================================

  /** Shortest travel distance from a node to every node reachable below it. */
  pathDistancesFrom(a) {
    const dist = new Map([[a, 0]]);
    const order = this.nodes.filter((n) => n.bounds.maxY <= a.bounds.maxY).sort((x, y) => y.bounds.maxY - x.bounds.maxY);
    for (const n of order) {
      const d = dist.get(n);
      if (d === undefined) continue;
      for (const e of n.out) {
        if (e.to === this.goal) continue;
        const pts = e.points;
        let len = 0;
        for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
        // plus rolling across the target to its planned exit
        const exit = e.to.planned !== undefined ? this.launchPoint(e.to, e.to.planned) : null;
        const roll = exit && e.landing ? Math.abs(wrapDelta(exit.x - e.landing.x)) : 0;
        const nd = d + len + roll;
        if (nd < (dist.get(e.to) ?? Infinity)) dist.set(e.to, nd);
      }
    }
    return dist;
  }

  /**
   * Add shortcuts. Stage: over the whole stage. Infinite: per chunk window,
   * with opts.from (which nodes may start one), opts.to (which may end one),
   * opts.maxCount and opts.maxAttempts.
   */
  addShortcuts(opts = {}) {
    const S = C.shortcuts;
    const G = C.generation;
    const maxCount = opts.maxCount ?? S.SHORTCUT_MAX_COUNT;
    const maxAttempts = opts.maxAttempts ?? G.SHORTCUT_MAX_ATTEMPTS;
    const isLive = (n) => (n.kind === 'normal' || n.kind === 'runway') && n.out.length > 0 && !n.emitted;
    const live = this.nodes.filter((n) => isLive(n) && (!opts.to || opts.to(n)));
    const starts = this.nodes.filter((n) => isLive(n) && (!opts.from || opts.from(n)));
    const cands = [];
    for (const A of starts) {
      const dist = this.pathDistancesFrom(A);
      const ax = this.launchPoint(A, A.planned ?? 1).x;
      const ay = A.bounds.maxY;
      for (const B of live) {
        if (B === A) continue;
        const dy = ay - B.bounds.maxY;
        if (dy < G.SHORTCUT_DROP_RANGE[0] || dy > G.SHORTCUT_DROP_RANGE[1]) continue;
        const bx = (B.bounds.minX + B.bounds.maxX) / 2;
        const direct = Math.hypot(wrapDelta(bx - ax), dy);
        const pd = dist.get(B) ?? Infinity;
        if (pd / direct > S.SHORTCUT_MIN_DETOUR_RATIO) cands.push({ A, B, ratio: pd / direct, ax, ay, bx: ax + wrapDelta(bx - ax), by: B.bounds.maxY });
      }
    }
    this.report.shortcutCandidates += cands.length;
    // Try candidates through open space first: count platforms near the
    // straight line from A to B (plus a little randomness for variety).
    for (const c of cands) c.score = this.lineCrowding(c.ax, c.ay, c.bx, c.by) + this.shortRng.next();
    cands.sort((a, b) => a.score - b.score);
    const used = new Set();
    let attempts = 0;
    let built = 0;
    for (const c of cands) {
      if (built >= maxCount || attempts >= maxAttempts) break;
      if (used.has(c.A) || used.has(c.B) || c.A.removed || c.B.removed) continue;
      if (!this.shortRng.chance(S.SHORTCUT_CHANCE)) continue;
      attempts++;
      const group = this.buildShortcut(c.A, c.B);
      if (group) {
        used.add(c.A);
        used.add(c.B);
        group.ratio = c.ratio;
        built++;
        this.report.shortcuts++;
      }
    }
    return built;
  }

  /** Number of platforms within a few units of the segment (a, b), sampled every 4 units. */
  lineCrowding(ax, ay, bx, by) {
    const len = Math.hypot(bx - ax, by - ay);
    const n = Math.max(1, Math.ceil(len / 4));
    const seen = new Set();
    for (let i = 1; i < n; i++) {
      const t = i / n;
      const x = ax + (bx - ax) * t;
      const y = ay + (by - ay) * t;
      for (const { item } of this.index.query({ minX: x - 3, maxX: x + 3, minY: y - 3, maxY: y + 3 }, (it) => it.kind === 'platform')) seen.add(item);
    }
    return seen.size;
  }

  /** A more direct, steeper chain of "hard" platforms from A to B. Returns the group or null. */
  buildShortcut(A, B) {
    const profile = profileAt(this.shortcutT(A.bounds.maxY));
    const ab = ability(profile.FAIRNESS_MARGIN);
    const G = C.generation;
    const usedSides = new Set(A.out.map((e) => e.side));
    const sides = [-1, 1].sort((x, y) => (usedSides.has(x) ? 1 : 0) - (usedSides.has(y) ? 1 : 0));
    const bTop = B.bounds.maxY;
    for (const side of sides) {
      const start = this.launchPoint(A, side);
      const bx = start.x + wrapDelta((B.bounds.minX + B.bounds.maxX) / 2 - start.x);
      const guideFn = (y) => start.x + ((bx - start.x) * (start.y - y)) / Math.max(1, start.y - bTop);
      const path = { id: `shortcut-${this.report.shortcuts}`, isShortcut: true, nodes: [A], exitSide: side, get last() { return this.nodes[this.nodes.length - 1]; } };
      const group = { nodes: [], edges: [], A, B };
      let cur = A;
      let s = side;
      let ok = false;
      for (let step = 0; step <= G.SHORTCUT_MAX_STEPS; step++) {
        const res = this.evaluate(cur, s, B, ab);
        if (res.ok) {
          group.edges.push(this.addEdge(cur, B, s, res, 'shortcut', ab.margin));
          ok = true;
          break;
        }
        if (this.launchPoint(cur, s).y < bTop + 2) break;
        const before = cur.out.length;
        const node = this.placeNext(path, cur, s, profile, { guideFn, floorY: bTop + 2.5 });
        if (!node) break;
        group.nodes.push(node);
        group.edges.push(cur.out[before]);
        cur = node;
        s = path.exitSide;
      }
      if (ok) {
        for (const n of group.nodes) n.shortcutGroup = group;
        for (const e of group.edges) e.shortcutGroup = group;
        this.shortcutGroups = (this.shortcutGroups ?? []).concat([group]);
        return group;
      }
      for (const n of group.nodes) this.removeNode(n);
      for (const e of group.edges) if (this.edges.includes(e)) this.removeEdge(e);
    }
    return null;
  }

  removeShortcut(group) {
    for (const e of group.edges) if (this.edges.includes(e)) this.removeEdge(e);
    for (const n of group.nodes) if (!n.removed) this.removeNode(n);
    this.shortcutGroups = this.shortcutGroups.filter((g) => g !== group);
    this.report.shortcuts--;
  }

  // =====================================================================
  // Validation
  // =====================================================================

  /**
   * Re-check every transition against the FINAL set of platforms, discard
   * failing shortcuts/side spots, and check the goal is reachable.
   */
  validate(edges = this.edges) {
    drain(this.validateSteps(edges));
  }

  /** validate(), yielding after every transition. */
  *validateSteps(edges) {
    for (const e of edges.slice()) {
      if (!this.edges.includes(e)) continue; // removed along with a shortcut
      const ab = ability(e.margin ?? profileAt(0).FAIRNESS_MARGIN);
      const res = this.evaluate(e.from, e.side, e.to, ab);
      yield;
      if (res.ok) continue;
      if (e.shortcutGroup) {
        this.removeShortcut(e.shortcutGroup);
      } else if (e.from.kind === 'side' || (e.kind === 'side' && e.to.kind === 'side')) {
        if (this.removeNode(e.kind === 'side' && e.to.kind === 'side' ? e.to : e.from) !== false) this.report.sideSpots--;
      } else {
        this.report.failedEdges.push({ from: e.from.id, to: e.to.id, kind: e.kind, reason: res.reason });
      }
    }
    // Side spots must still have both edges (unless still waiting for their
    // shared landing to be placed, which happens while streaming).
    const pending = new Set(this.nodes.map((m) => m.sibling).filter(Boolean));
    for (const n of this.nodes.slice()) {
      if (n.kind === 'side' && !n.emitted && !pending.has(n) && (n.in.length === 0 || n.out.length === 0)) {
        if (this.removeNode(n) !== false) this.report.sideSpots--;
      }
    }
  }

  /**
   * Replay every transition in the REAL physics engine (the stage's actual
   * Planck world). If the planned option fails, try the other options the
   * estimate found; a transition with none that works counts as failed.
   */
  verifyPhysics(edges = this.edges) {
    drain(this.verifySteps(edges));
  }

  /** verifyPhysics(), yielding after every replay. */
  *verifySteps(edges) {
    this.buildPlatforms();
    this.report.physicsFixed ??= 0;
    this.report.physicsFailed ??= 0;
    // Replay band by band (CHUNK_HEIGHT tall), each in a small world holding
    // only the platforms near that band: much faster than one world with all.
    const band = C.world.CHUNK_HEIGHT;
    const margin = 40; // covers the longest drop below a launch, and obstacles above it
    const groups = new Map();
    for (const e of edges) {
      const k = Math.floor(-e.plan.launch.y / band);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(e);
    }
    for (const [k, group] of [...groups].sort((x, y) => x[0] - y[0])) {
      const top = -k * band + margin;
      const bottom = -(k + 1) * band - margin;
      const near = this.nodes.filter((n) => !n.removed && n.bounds.minY < top && n.bounds.maxY > bottom);
      const platforms = near.map((n) => n.platform);
      if (this.goal) platforms.push(this.goal.platform);
      const game = replayGame({ name: 'verify', platforms, spawn: this.spawn });
      for (const e of group) {
        if (!this.edges.includes(e)) continue;
        this.verifyEdge(game, e);
        yield;
      }
      game.level.destroy(); // frees this replay world's bodies
    }
  }

  /**
   * Assist gap: replay each listed assist in real physics (with that modifier
   * or item); an assist whose plans all fail is dropped from the list. Too few
   * left: the transition fails.
   */
  verifyAssistEdge(game, e) {
    const kept = [];
    for (const w of e.assist.ways) {
      const assist = { id: w.id, kind: w.kind };
      if (replayTransition(game, w.plan, e.from.platform, e.to.platform, assist).ok) {
        kept.push(w);
        continue;
      }
      const a = activeAssists().find((x) => x.id === w.id);
      const res = this.evaluate(e.from, e.side, e.to, ability(1, assistStats(a)), { assist: w.kind, all: true });
      const alt = (res.alternatives ?? []).find((o) => replayTransition(game, planOf(o), e.from.platform, e.to.platform, assist).ok);
      if (alt) kept.push({ ...w, plan: planOf(alt), points: alt.points });
    }
    e.assist.ways = kept;
    if (kept.length >= C.infinite.ASSIST_MIN_SOLUTIONS) return;
    this.report.physicsFailed++;
    this.report.failedEdges.push({ from: e.from.id, to: e.to.id, kind: e.kind, reason: 'assist' });
  }

  /** Replay one transition; fall back to the estimate's other options; reject if none works. */
  verifyEdge(game, e) {
    if (e.assist) return this.verifyAssistEdge(game, e);
    if (e.jumpGap) {
      // A "jump required" gap that a full-speed roll gets across in real physics is just a gap.
      const roll = { ...e.plan, jump: false, speed: C.movement.CONTROL_SPEED_CAP, aimX: e.plan.aimX + e.plan.launch.side * 20 };
      if (replayTransition(game, roll, e.from.platform, e.to.platform).ok) {
        e.jumpGap = false;
        this.report.jumpGaps--;
      }
    }
    if (replayTransition(game, e.plan, e.from.platform, e.to.platform).ok) return;
    const res = this.evaluate(e.from, e.side, e.to, ability(e.margin), { all: true });
    const alt = (res.alternatives ?? []).find((a) => replayTransition(game, planOf(a), e.from.platform, e.to.platform).ok);
    if (alt) {
      Object.assign(e, { plan: planOf(alt), points: alt.points, landing: alt.landing, jump: alt.jump, speed: alt.speed });
      this.report.physicsFixed++;
      return;
    }
    this.report.physicsFailed++;
    if (e.shortcutGroup) {
      this.removeShortcut(e.shortcutGroup);
    } else if (e.from.kind === 'side' || e.to.kind === 'side') {
      const side = e.from.kind === 'side' ? e.from : e.to;
      if (!side.removed && this.removeNode(side) !== false) this.report.sideSpots--;
    } else {
      this.report.failedEdges.push({ from: e.from.id, to: e.to.id, kind: e.kind, reason: 'physics' });
    }
  }

  /** Reachability over fair transitions; prune dead ends; is the goal reachable from the start? */
  finalizeRoutes() {
    // Which platforms can still reach the goal (over fair transitions)?
    const failed = new Set(this.report.failedEdges.map((f) => `${f.from}>${f.to}`));
    const reach = new Set([this.goal]);
    const queue = [this.goal];
    while (queue.length) {
      const n = queue.shift();
      for (const e of n.in) {
        if (failed.has(`${e.from.id}>${e.to.id}`) || reach.has(e.from)) continue;
        reach.add(e.from);
        queue.push(e.from);
      }
    }
    this.report.completable = reach.has(this.start);
    // Rejected transitions leave the graph (what depended on them is pruned next).
    for (const e of this.edges.slice()) if (failed.has(`${e.from.id}>${e.to.id}`)) this.removeEdge(e);
    // Prune dead ends: every platform left on the stage leads to the goal.
    let pruned = 0;
    for (const n of this.nodes.slice()) {
      if (n !== this.start && !reach.has(n)) {
        this.removeNode(n);
        pruned++;
      }
    }
    this.report.pruned = pruned;
  }

  // =====================================================================
  // Output
  // =====================================================================

  /** Platform objects (wrapped into [0, W)) for every node and the goal; built once. */
  buildPlatforms() {
    const W = this.W;
    for (const n of this.nodes) {
      if (n.platform) continue;
      const dx = -Math.floor(n.bounds.minX / W) * W;
      n.platform = new Platform({
        outline: translate(n.outline, dx),
        parts: n.parts.map((part) => translate(part, dx)),
        shortcut: !!n.shortcut,
        kind: n.kind,
      });
      n.platform.uid = n.id; // the generator's id (stable across threads, unlike Platform.id)
    }
    if (this.goal) this.goal.platform ??= new Platform({ outline: this.goal.outline, parts: this.goal.parts, kind: 'goal' });
  }

  output() {
    const W = this.W;
    const norm = (x) => -Math.floor(x / W) * W;
    this.buildPlatforms();
    const platforms = this.nodes.map((n) => n.platform).concat([this.goal.platform]);

    const debug = {
      guides: this.paths.filter((p) => !p.isShortcut).map((p) => ({ id: p.id, points: p.guide })),
      edges: this.edges.map((e) => ({ kind: e.kind, points: e.points, jump: e.jump, jumpGap: !!e.jumpGap, plan: e.plan, from: e.from.platform, to: e.to.platform, margin: e.margin })),
      nodes: this.nodes.map((n) => ({ id: n.id, kind: n.kind, x: (n.bounds.minX + n.bounds.maxX) / 2, y: n.bounds.maxY, planned: n.planned, toward: n.toward })),
    };
    const r = this.report;
    r.platforms = platforms.length;
    r.paths = this.paths.filter((p) => !p.vanished).length;
    r.maxActivePaths = C.paths.MAX_ACTIVE_PATHS;
    return {
      name: 'stage',
      platforms,
      spawn: { x: this.spawn.x + norm(this.spawn.x), y: this.spawn.y },
      labels: [],
      goalY: this.goalTop,
      debug,
      report: r,
    };
  }
}
