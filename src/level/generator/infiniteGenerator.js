/**
 * Infinite-mode generator: the stage generator, streamed chunk by chunk.
 *
 * Difficulty grows with depth: d = 1 - exp(-depth / INFINITE_DIFFICULTY_SCALE).
 * Normal paths use profile d (normal -> hard), shortcuts go from hard (t = 1)
 * up to INFINITE_HARD_EXTRAPOLATION, and the number of paths grows with d.
 *
 * Chunk k (CHUNK_HEIGHT tall, top at -k*H) is produced once every path has
 * been generated two chunks further down, so every platform in it already has
 * its outgoing transitions:
 *   1. generate down to -(k+2)H                      (yields per placement)
 *   2. shortcuts starting in chunk k (per window of CHUNK_COUNT chunks,
 *      at most SHORTCUT_MAX_COUNT)
 *   3. validate + replay in real physics every transition leaving chunk k
 *   4. prune chunk-k platforms that can no longer continue downward
 *   5. hand chunk k's platforms to the game ("emitted": never changed again)
 * produceChunk() is a JS generator, so the game can run it in small slices
 * across frames (no hitches). The result never depends on how it was sliced.
 */
import { CONFIG as C } from '../../config.js';
import { StageGenerator, drain } from './stageGenerator.js';
import { wrapDelta } from '../../core/wrap.js';
import { profileAt } from './profiles.js';
import { ability } from './fairness.js';

export class InfiniteGenerator extends StageGenerator {
  constructor(seedInt) {
    super(seedInt, { infinite: true });
    this.H = C.world.CHUNK_HEIGHT;
    this.shortcutsInWindow = new Map();
    this.withdrawn = []; // uids of handed-out platforms to take back with the next chunk
    /** Debug overlay data for the chunks currently loaded (version bumps on change). */
    this.debug = { guides: [], edges: [], version: 0 };
  }

  // --- Difficulty ramp ---------------------------------------------------

  /** 0 at the top, approaching 1 with depth. */
  difficulty(y) {
    return 1 - Math.exp(-Math.max(0, -y) / C.infinite.INFINITE_DIFFICULTY_SCALE);
  }
  normalT(y) {
    return this.difficulty(y);
  }
  shortcutT(y) {
    return 1 + (C.infinite.INFINITE_HARD_EXTRAPOLATION - 1) * this.difficulty(y);
  }
  growthT(y) {
    return this.difficulty(y);
  }

  /** 0 above ASSIST_REQUIRED_START_DEPTH, then ramping up toward 1. */
  assistT(y) {
    const I = C.infinite;
    const past = -y - I.ASSIST_REQUIRED_START_DEPTH;
    return past < 0 ? -1 : 1 - Math.exp(-past / I.ASSIST_RAMP_SCALE);
  }
  assistChance(y) {
    const t = this.assistT(y);
    const I = C.infinite;
    return t < 0 ? 0 : I.ASSIST_GAP_CHANCE_START + (I.ASSIST_GAP_CHANCE_MAX - I.ASSIST_GAP_CHANCE_START) * t;
  }
  assistMargin(y) {
    const t = Math.max(0, this.assistT(y));
    const I = C.infinite;
    return I.ASSIST_MIN_MARGIN + (I.MAX_FAIRNESS_MARGIN - I.ASSIST_MIN_MARGIN) * t;
  }

  // --- Streaming -----------------------------------------------------------

  /** Start platform + starting paths. Call once before producing chunks. */
  start() {
    this.makeStart();
  }

  chunkOf(node) {
    return Math.max(0, Math.floor(-node.bounds.maxY / this.H));
  }

  /** Produce chunk k synchronously (tests, or when the game needs it right now). */
  chunk(k) {
    return drain(this.produceChunk(k));
  }

  /**
   * Generator: produces chunk k's Platform objects. Chunks must be produced
   * in order 0, 1, 2, ...
   */
  *produceChunk(k) {
    const H = this.H;
    yield* this.generateSteps(-(k + 2) * H);

    // Shortcuts that start in this chunk (and end within the next one).
    const win = Math.floor(k / C.world.CHUNK_COUNT);
    const used = this.shortcutsInWindow.get(win) ?? 0;
    const room = C.shortcuts.SHORTCUT_MAX_COUNT - used;
    if (room > 0) {
      const built = this.addShortcuts({
        from: (n) => this.chunkOf(n) === k,
        to: (n) => this.chunkOf(n) >= k && this.chunkOf(n) <= k + 1,
        maxCount: room,
        maxAttempts: Math.max(1, Math.ceil(C.generation.SHORTCUT_MAX_ATTEMPTS / C.world.CHUNK_COUNT)),
      });
      this.shortcutsInWindow.set(win, used + built);
      yield;
    }

    // Validate and verify every transition leaving this chunk (each replayed
    // in physics once). If that cut off platforms already handed out, they get
    // reconnected, or a path restarts from the end of the cut-off chain and
    // generation runs again.
    // (A restarted path may also leave from a platform already handed out.)
    const leaving = () => this.edges.filter((e) => this.chunkOf(e.from) === k || (e.from.emitted && !e.replayed));
    for (let round = 0; ; round++) {
      yield* this.validateSteps(leaving());
      const fresh = leaving().filter((e) => !e.replayed);
      yield* this.verifySteps(fresh);
      for (const e of fresh) {
        e.replayed = true;
        if (e.from.emitted) e.lateDebug = true; // its chunk's debug edges were already sent
      }
      if (!this.finalizeChunk(k, round < C.infinite.INFINITE_MAX_REVIVES)) break;
      yield* this.generateSteps(-(k + 2) * H);
    }
    return this.emitChunk(k);
  }

  /**
   * Drop rejected transitions from chunk k; make sure platforms already handed
   * out keep a way down; prune chunk-k platforms that can't go on.
   * Returns true if a path was restarted (generate again, then finalize again).
   */
  finalizeChunk(k, mayRevive = false) {
    const failed = new Set(this.report.failedEdges.map((f) => `${f.from}>${f.to}`));
    for (const e of this.edges.slice()) if (this.chunkOf(e.from) === k && failed.has(`${e.from.id}>${e.to.id}`)) this.removeEdge(e);
    let alive = this.liveNodes();
    // Platforms already handed out (and the chain below them) must keep a way
    // down. Deepest first: reconnecting the end of a chain revives all of it.
    let tries = 0;
    for (const n of this.neededNodes(alive)) {
      if (alive.has(n)) continue;
      if (this.reconnect(n)) {
        alive = this.liveNodes();
        continue;
      }
      if (mayRevive && !n.revived && n.kind !== 'side' && !n.sibling) {
        // Nothing to reconnect to: a new path goes on from here (if that
        // fails too, the next round tries one platform further up).
        n.revived = true;
        const side = n.planned ?? 1;
        const lp = this.launchPoint(n, side);
        const p = this.newPath([n], side, lp.x, { revived: true });
        this.anchorGuide(p, lp.x, lp.y);
        this.report.revives = (this.report.revives ?? 0) + 1;
        return true;
      }
      if (++tries >= 3) break; // the chain's end can't be fixed; the rest is moot
    }
    let pruned = 0;
    for (const n of this.nodes.filter((m) => this.chunkOf(m) === k && !m.emitted)) {
      if (n === this.start || alive.has(n)) continue;
      if (this.removeNode(n) !== false) pruned++;
    }
    this.report.pruned = (this.report.pruned ?? 0) + pruned;
    // Platforms already handed out that still have no way down (very rare:
    // nothing could be placed or reconnected around them). Those in chunk k-1
    // are taken back out of the game with this chunk: the ball is at least a
    // chunk above them then (chunks join LOOKAHEAD >= 1 chunks ahead).
    for (const n of this.nodes.slice()) {
      if (!n.emitted || alive.has(n) || n.stranded || n === this.start) continue;
      if (this.chunkOf(n) >= k - 1 && C.infinite.INFINITE_LOOKAHEAD_CHUNKS >= 1) {
        this.withdrawn.push(n.platform.uid);
        n.emitted = false;
        this.removeNode(n);
        this.report.withdrawn = (this.report.withdrawn ?? 0) + 1;
      } else {
        n.stranded = true;
        this.report.stranded = (this.report.stranded ?? 0) + 1;
      }
    }
    return false;
  }

  /**
   * Platforms that can still lead further down: those from which a path that
   * is still being extended can be reached (transitions only go down, so
   * that's the only way on). Optionally pretending path `without` has ended.
   */
  liveNodes(without = null) {
    const alive = new Set();
    const stack = [];
    for (const p of this.paths) {
      if (!p.active || p === without || p.last.removed || alive.has(p.last)) continue;
      if (without && p.last === without.last) continue; // a branch that hasn't left yet: no way on of its own
      alive.add(p.last);
      stack.push(p.last);
    }
    while (stack.length) {
      for (const e of stack.pop().in) {
        if (e.from.removed || e.from.released || alive.has(e.from)) continue;
        alive.add(e.from);
        stack.push(e.from);
      }
    }
    return alive;
  }

  /**
   * Nodes that lost their way down but must keep one: platforms already
   * handed out, and every platform their transitions lead to. Deepest first
   * (reconnecting the end of a chain revives the whole chain).
   */
  neededNodes(alive) {
    const needed = new Set();
    const stack = this.nodes.filter((n) => n.emitted && !n.stranded && n !== this.start && !alive.has(n));
    for (const n of stack) needed.add(n);
    while (stack.length) {
      for (const e of stack.pop().out) {
        const m = e.to;
        if (m.removed || alive.has(m) || needed.has(m)) continue;
        needed.add(m);
        stack.push(m);
      }
    }
    return [...needed].sort((a, b) => a.bounds.maxY - b.bounds.maxY);
  }

  /**
   * Repair: a new fair transition from node n to a nearby lower platform that
   * still leads on, checked in real physics. Returns true on success.
   */
  reconnect(n) {
    const alive = this.liveNodes();
    const profile = profileAt(this.normalT(n.bounds.maxY));
    const ab = ability(profile.FAIRNESS_MARGIN);
    const maxDrop = (C.generation.PATH_DROP_RANGE[1] / profile.PLATFORM_DENSITY) * 2.5;
    this.report.repairs ??= 0;
    this.report.repairsFailed ??= 0;
    for (const side of [n.planned ?? 1, -(n.planned ?? 1)]) {
      const lp = this.launchPoint(n, side);
      const cands = [...alive]
        .filter((m) => m !== n && m.kind !== 'start' && m.kind !== 'side' && m.bounds.maxY < lp.y - 1 && m.bounds.maxY > lp.y - maxDrop)
        .map((m) => ({ m, dx: Math.abs(wrapDelta((m.bounds.minX + m.bounds.maxX) / 2 - lp.x)) }))
        .filter((c) => c.dx < 45)
        .sort((a, b) => a.dx + (lp.y - a.m.bounds.maxY) - (b.dx + (lp.y - b.m.bounds.maxY)));
      for (const { m } of cands.slice(0, 6)) {
        const res = this.evaluate(n, side, m, ab);
        if (!res.ok) continue;
        const e = this.addEdge(n, m, side, res, 'merge', ab.margin);
        const failedBefore = this.report.failedEdges.length;
        drain(this.verifySteps([e]));
        if (this.report.failedEdges.length > failedBefore) {
          this.report.failedEdges.length = failedBefore;
          this.removeEdge(e);
          continue;
        }
        e.replayed = true;
        if (n.emitted) e.lateDebug = true; // its chunk's debug edges were already sent
        this.report.repairs++;
        return true;
      }
    }
    this.report.repairsFailed++;
    return false;
  }

  /** A stuck path may end as a dead end only if every platform already handed out keeps a way down. */
  canAbandon(p) {
    const alive = this.liveNodes(p);
    return this.nodes.every((n) => !n.emitted || n.stranded || n === this.start || alive.has(n));
  }

  /** Mark chunk k's platforms as handed over and return them. */
  emitChunk(k) {
    this.buildPlatforms();
    const nodes = this.nodes.filter((n) => this.chunkOf(n) === k && !n.emitted);
    for (const n of nodes) n.emitted = true;
    // Debug overlay: transitions leaving this chunk, and the guides so far.
    for (const e of this.edges) {
      if ((this.chunkOf(e.from) !== k && !e.lateDebug) || !e.to.platform) continue;
      e.lateDebug = false;
      this.debug.edges.push({
        kind: e.kind,
        points: e.points,
        jump: e.jump,
        jumpGap: !!e.jumpGap,
        plan: e.plan,
        margin: e.margin,
        from: e.from.platform,
        to: e.to.platform,
        fromUid: e.from.id,
        toUid: e.to.id,
        chunk: k,
        // Assist gap: the assists that clear it (for the perk guarantee and the overlay).
        assist: e.assist ? { kind: e.assist.kind, margin: e.assist.margin, ids: e.assist.ways.map((w) => w.id), y: e.plan.launch.y } : null,
      });
    }
    const withdrawn = this.withdrawn;
    this.withdrawn = [];
    if (withdrawn.length) {
      const gone = new Set(withdrawn);
      this.debug.edges = this.debug.edges.filter((e) => !gone.has(e.fromUid) && !gone.has(e.toUid));
    }
    this.debug.guides = this.paths.filter((p) => !p.isShortcut).map((p) => ({ id: p.id, points: p.guide }));
    this.debug.version++;
    return { chunk: k, platforms: nodes.map((n) => n.platform), withdrawn };
  }

  /** Forget chunks above `k` (exclusive): frees memory and spatial-index work. */
  releaseAbove(k) {
    for (const n of this.nodes.slice()) {
      if (!n.emitted || this.chunkOf(n) >= k || n === this.start) continue;
      for (const it of n.items) this.index.remove(it);
      for (const e of [...n.out, ...n.in]) {
        const i = this.edges.indexOf(e);
        if (i < 0) continue; // already gone (both ends released)
        this.edges.splice(i, 1);
        for (const it of e.items) this.index.remove(it);
        // Unlink from the other end too, so released chunks can be garbage collected.
        const j = e.to.in.indexOf(e);
        if (j >= 0) e.to.in.splice(j, 1);
        const o = e.from.out.indexOf(e);
        if (o >= 0) e.from.out.splice(o, 1);
      }
      this.nodes.splice(this.nodes.indexOf(n), 1);
      n.released = true;
    }
    for (const p of this.paths) {
      // Keep path histories short (the last few platforms are all a path needs).
      while (p.nodes.length > 4 && p.nodes[0].released) p.nodes.shift();
      const cut = -k * this.H + this.H;
      while (p.guide.length > 2 && p.guide[0][1] > cut) p.guide.shift();
    }
    const before = this.debug.edges.length;
    this.debug.edges = this.debug.edges.filter((e) => e.chunk >= k);
    if (this.debug.edges.length !== before) this.debug.version++;
  }
}
