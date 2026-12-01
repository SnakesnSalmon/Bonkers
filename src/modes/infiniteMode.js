/**
 * Infinite mode (roguelike): an endless descent streamed chunk by chunk from
 * a seed. Score = the deepest point reached. Each run starts with the base
 * ball (no modifiers); perk popups at depth milestones add modifiers. A run
 * ends on death (checkpoint respawns arrive with items in Milestone 6).
 *
 * Streaming: chunk k joins the physics world when the ball's depth reaches
 * (k - INFINITE_LOOKAHEAD_CHUNKS) chunks; chunks more than
 * INFINITE_RELEASE_CHUNKS above the ball are removed. Those moments depend
 * only on the ball's depth, so runs stay deterministic.
 *
 * Chunks are produced ahead of time:
 *  - in the browser by a Web Worker (infiniteWorker.js), so generation never
 *    costs a frame;
 *  - otherwise (Node tests, or if the worker fails) in this thread, in small
 *    slices per frame (background()).
 * If a chunk is needed before it has arrived, the game waits for it (paused)
 * instead of skipping anything.
 */
import { CONFIG as C, deepCloneData } from '../config.js';
import { Rng, hashSeed } from '../core/rng.js';
import { InfiniteGenerator } from '../level/generator/infiniteGenerator.js';
import { Platform } from '../platforms/platform.js';
import { load, save } from '../core/storage.js';
import { perkDepth, rollPerkChoices } from '../modifiers/perks.js';

const PERK_STREAM = 0x9e3779b1; // perk rolls: a separate seeded stream from level generation

/** seed -> {spawn, chunks: Map(k -> {platforms, edges, guides, withdrawn})}: the opening chunks, so restarts are instant. */
const openings = new Map();

export function getBestDepth() {
  const d = load('bestDepth', null);
  return typeof d === 'number' ? d : null;
}

export class InfiniteMode {
  /** @param {string|number} seed  @param {{worker?: boolean}} [opts] */
  constructor(seed, opts = {}) {
    this.name = 'infinite';
    this.seed = String(seed);
    this.label = 'Infinite';
    this.useWorker = opts.worker ?? typeof Worker !== 'undefined';
  }

  /** Paused while a perk popup is open, or while waiting for a chunk. */
  get paused() {
    return !!this.pendingPerk || this.waiting;
  }

  setup(game) {
    this.stopWorker();
    this.game = game;
    const seedInt = hashSeed(this.seed);
    this.seedInt = seedInt;
    this.perkRng = new Rng((seedInt ^ PERK_STREAM) >>> 0);
    this.ready = new Map(); // chunk -> {platforms, withdrawn} produced, not yet in the world
    this.loaded = new Map(); // chunk -> Platform[] in the world
    this.lastAdded = -1;
    this.released = -1;
    this.spawned = false;
    this.waiting = true;
    this.debug = { guides: [], edges: [], version: 0 };
    game.loadLevel({ name: 'infinite', platforms: [], spawn: { x: 0, y: C.ball.BALL_RADIUS + 0.05 }, labels: [], debug: this.debug });
    game.spawnPlayer();
    game.player.modifiers = [];
    this.resetRun();
    this.best = getBestDepth();
    // Restart on a seed played before: the opening chunks are already known.
    const opening = openings.get(this.seed);
    if (opening) {
      this.setSpawn(opening.spawn);
      for (const [k, c] of opening.chunks) this.received(k, c.platforms, c.edges, c.guides, c.withdrawn);
    }
    if (this.useWorker) this.startWorker();
    else this.startInline();
    this.fill(game);
  }

  resetRun() {
    this.maxDepth = 0;
    this.over = false;
    this.perkIndex = 0;
    this.nextPerkDepth = perkDepth(0);
    this.pendingPerk = null;
    this.perkEarned = false; // a milestone was passed; the perk comes on the next landing
    this.choices = []; // picks made this run (for run recording later)
    this.newBest = false;
    this.usedDebug = false;
  }

  // --- Producers ---------------------------------------------------------------

  startWorker() {
    try {
      this.worker = new Worker(new URL('../level/generator/infiniteWorker.js', import.meta.url), { type: 'module' });
    } catch {
      this.useWorker = false;
      this.startInline();
      return;
    }
    this.worker.onmessage = (e) => {
      const msg = e.data;
      if (msg.type === 'spawn') this.setSpawn(msg.spawn);
      if (msg.type === 'chunk') {
        const platforms = msg.platforms.map((p) => Object.assign(new Platform(p), { uid: p.uid }));
        this.received(msg.chunk, platforms, msg.edges, msg.guides, msg.withdrawn);
      }
    };
    this.worker.onerror = (err) => {
      console.warn('[bonkers] generation worker failed; generating in the page instead', err.message);
      this.stopWorker();
      this.useWorker = false;
      this.startInline();
    };
    // Up to the chunks the world will want once the opening chunks are in.
    const L = C.infinite.INFINITE_LOOKAHEAD_CHUNKS;
    this.worker.postMessage({ type: 'init', seed: this.seed, config: deepCloneData(C), upTo: Math.max(this.lastAdded, L) + L + 1 });
  }

  stopWorker() {
    this.worker?.terminate();
    this.worker = null;
  }

  startInline() {
    this.gen = new InfiniteGenerator(this.seedInt);
    this.gen.start();
    this.task = null;
    this.produced = -1;
    // Catch up past chunks the world already has (after a worker failure).
    while (this.produced < Math.max(this.lastAdded, ...this.ready.keys(), -1)) this.produceInline(this.produced + 1, false);
    this.setSpawn(this.gen.spawn);
  }

  /** Produce chunk k in this thread (finishing the current slice task if it's k). */
  produceInline(k, keep = true) {
    let result;
    if (this.task && this.taskChunk === k) {
      for (let r = this.task.next(); ; r = this.task.next()) {
        if (r.done) {
          result = r.value;
          break;
        }
      }
      this.task = null;
    } else {
      result = this.gen.chunk(k);
    }
    this.produced = k;
    const edges = this.gen.debug.edges.filter((e) => e.chunk === k);
    if (keep) this.received(k, result.platforms, edges, this.gen.debug.guides, result.withdrawn);
    return { platforms: result.platforms, withdrawn: result.withdrawn };
  }

  setSpawn(spawn) {
    if (!openings.has(this.seed)) openings.set(this.seed, { spawn: { ...spawn }, chunks: new Map() });
    this.game.level.spawn = { ...spawn };
    if (!this.spawned) {
      this.spawned = true;
      this.game.player.respawn(spawn);
    }
  }

  received(k, platforms, edges, guides, withdrawn = []) {
    if (this.ready.has(k) || this.loaded.has(k) || k <= this.released) return; // already have it (opening cache)
    const opening = openings.get(this.seed);
    if (opening && k <= C.infinite.INFINITE_LOOKAHEAD_CHUNKS) opening.chunks.set(k, { platforms, edges, guides, withdrawn });
    this.ready.set(k, { platforms, withdrawn });
    for (const e of edges) this.debug.edges.push({ ...e, chunk: k });
    this.debug.guides = guides;
    this.debug.version++;
    if (this.waiting) this.fill(this.game);
  }

  /** Called once per rendered frame: inline slices, and resuming after a wait. */
  background(budgetMs = C.infinite.INFINITE_GEN_BUDGET_MS) {
    if (!this.useWorker && this.gen) {
      const end = performance.now() + budgetMs;
      while (performance.now() < end) {
        if (!this.task) {
          const next = this.produced + 1;
          if (next > this.lastAdded + C.infinite.INFINITE_LOOKAHEAD_CHUNKS + 1) break;
          this.task = this.gen.produceChunk(next);
          this.taskChunk = next;
        }
        const r = this.task.next();
        if (r.done) {
          this.task = null;
          this.produced = this.taskChunk;
          this.received(this.taskChunk, r.value.platforms, this.gen.debug.edges.filter((e) => e.chunk === this.taskChunk), this.gen.debug.guides, r.value.withdrawn);
        }
      }
    }
    if (this.waiting) this.fill(this.game);
  }

  // --- Streaming into the world ------------------------------------------------

  /** Chunk index the world must contain, given the ball's depth. */
  neededChunk(depth) {
    return Math.floor(depth / C.world.CHUNK_HEIGHT) + C.infinite.INFINITE_LOOKAHEAD_CHUNKS;
  }

  /** Add chunks up to the needed one; wait (pause) if one isn't ready yet. */
  fill(game) {
    const need = this.neededChunk(this.currentDepth(game));
    while (this.lastAdded < need) {
      const k = this.lastAdded + 1;
      let chunk = this.ready.get(k);
      if (!chunk && !this.useWorker) chunk = this.produceInline(k, false);
      if (!chunk) {
        this.waiting = true;
        return;
      }
      this.ready.delete(k);
      if (chunk.withdrawn?.length) this.withdraw(game, new Set(chunk.withdrawn));
      for (const p of chunk.platforms) game.level.addPlatform(p);
      this.loaded.set(k, chunk.platforms);
      this.lastAdded = k;
      this.worker?.postMessage({ type: 'want', upTo: this.lastAdded + C.infinite.INFINITE_LOOKAHEAD_CHUNKS + 1 });
    }
    this.waiting = !this.spawned;
  }

  /**
   * Take back platforms of earlier chunks the generator found to be dead ends
   * (very rare). Always below the ball: see InfiniteGenerator.finalizeChunk.
   */
  withdraw(game, uids) {
    for (const [k, platforms] of this.loaded) {
      const keep = platforms.filter((p) => !uids.has(p.uid));
      if (keep.length === platforms.length) continue;
      for (const p of platforms) if (uids.has(p.uid)) game.level.removePlatform(p);
      this.loaded.set(k, keep);
    }
    this.debug.edges = this.debug.edges.filter((e) => !uids.has(e.fromUid) && !uids.has(e.toUid));
    this.debug.version++;
  }

  release(game) {
    const drop = Math.floor(this.currentDepth(game) / C.world.CHUNK_HEIGHT) - C.infinite.INFINITE_RELEASE_CHUNKS;
    let changed = false;
    while (this.released < drop - 1) {
      const k = ++this.released;
      for (const p of this.loaded.get(k) ?? []) game.level.removePlatform(p);
      this.loaded.delete(k);
      this.worker?.postMessage({ type: 'release', above: k + 1 });
      if (!this.useWorker) this.gen?.releaseAbove(k + 1);
      changed = true;
    }
    if (changed) {
      this.debug.edges = this.debug.edges.filter((e) => e.chunk > this.released);
      this.debug.version++;
    }
  }

  currentDepth(game) {
    return Math.max(0, -game.player.position.y);
  }

  // --- Run -----------------------------------------------------------------

  tick(game, _frame) {
    const player = game.player;
    if (player.flying) this.usedDebug = true;
    this.fill(game);
    this.release(game);
    if (player.dead || this.over) return;
    const depth = this.currentDepth(game);
    if (depth > this.maxDepth) this.maxDepth = depth;
    this.updatePerks(player);
  }

  /**
   * Passing a depth milestone earns a perk; it's handed out (popup, game
   * paused) the next time the ball is on the ground, alive. Milestones passed
   * while a perk is waiting don't add more, so a long fall earns one perk.
   */
  updatePerks(player) {
    if (this.pendingPerk) return;
    if (!this.perkEarned && this.maxDepth >= this.nextPerkDepth) this.perkEarned = true;
    if (!this.perkEarned || !player.grounded || player.dead || player.flying) return;
    this.perkEarned = false;
    const owned = new Map(player.modifiers.map((m) => [m.def.id, m.stacks]));
    const choices = rollPerkChoices(this.perkRng, owned);
    if (choices.length) this.pendingPerk = choices;
    else this.advancePerk(); // everything maxed out
  }

  /** Next milestone below the deepest point reached (those passed while waiting are skipped). */
  advancePerk() {
    do this.perkIndex++;
    while (perkDepth(this.perkIndex) <= this.maxDepth);
    this.nextPerkDepth = perkDepth(this.perkIndex);
  }

  /** Apply perk option i of the open popup and resume. */
  choosePerk(game, i) {
    const choice = this.pendingPerk?.[i];
    if (!choice) return;
    const mods = game.player.modifiers;
    const have = mods.find((m) => m.def === choice.def);
    if (have) have.stacks++;
    else mods.push({ def: choice.def, stacks: 1 });
    this.choices.push({ depth: this.nextPerkDepth, id: choice.def.id });
    this.pendingPerk = null;
    this.advancePerk();
  }

  depth(game) {
    return this.over ? this.maxDepth : this.currentDepth(game);
  }

  /** Death ends the run: record the depth, show the results (R = new run). */
  afterDeath(_game) {
    if (this.over) return;
    this.over = true;
    if (!this.usedDebug && (this.best === null || this.maxDepth > this.best)) {
      this.best = this.maxDepth;
      this.newBest = true;
      save('bestDepth', this.best);
    }
  }

  /** R: a fresh run on the same seed (rebuilt from the top). */
  restart(game) {
    this.setup(game);
  }
}
