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
import { perkDepth, rollPerkChoices, guaranteeAssist } from '../modifiers/perks.js';
import { activeAssists, playerHasAssist } from '../level/generator/assists.js';
import { respawnAtCheckpoint } from '../items/useItems.js';
import { newItem, upgradeItem } from '../items/definitions.js';

const PERK_STREAM = 0x9e3779b1; // perk rolls: a separate seeded stream from level generation

/** seed -> {spawn, chunks: Map(k -> {platforms, edges, guides, withdrawn})}: the opening chunks, so restarts are instant. */
const openings = new Map();

export function getBestDepth() {
  const d = load('bestDepth', null);
  return typeof d === 'number' ? d : null;
}

/** Give the player a perk option (modifier stack, new item, or item upgrade). */
export function applyPerk(player, choice) {
  if (choice.category === 'modifier') {
    const have = player.modifiers.find((m) => m.def === choice.def);
    if (have) have.stacks++;
    else player.modifiers.push({ def: choice.def, stacks: 1 });
  } else if (choice.category === 'item') {
    // Replaces the held item (its upgrades, charges and placed checkpoint are lost).
    player.detachRope();
    player.item = newItem(choice.item, 1);
  } else if (choice.category === 'upgrade' && player.item?.def === choice.item) {
    upgradeItem(player.item);
  }
}

export class InfiniteMode {
  /**
   * @param {string|number} seed
   * @param {{worker?: boolean, party?: boolean}} [opts]  party: perk popups don't
   *   pause the game (main.js runs it in slow motion and picks for the player in time)
   */
  constructor(seed, opts = {}) {
    this.name = 'infinite';
    this.party = !!opts.party;
    this.seed = String(seed);
    this.label = 'Infinite';
    this.useWorker = opts.worker ?? typeof Worker !== 'undefined';
  }

  /** Paused while a perk popup is open, or while waiting for a chunk (or for what the next popup must know). */
  get paused() {
    return (!!this.pendingPerk && !this.party) || this.waiting || this.waitingPerk;
  }

  setup(game) {
    this.stopWorker();
    this.gen = null; // the previous run's in-thread generator (if any) is done
    this.task = null;
    this.game = game;
    const seedInt = hashSeed(this.seed);
    this.seedInt = seedInt;
    this.ready = new Map(); // chunk -> {platforms, withdrawn} produced, not yet in the world
    this.loaded = new Map(); // chunk -> Platform[] in the world (placed platforms included)
    // While a Checkpoint is planted: released chunks it would need again on a
    // respawn (chunk -> {platforms, edges, placed}), and the checkpoint's chunk.
    this.archive = new Map();
    this.checkpointChunk = null;
    // Assist gaps in the chunks received so far: [{chunk, y, ids}] (the perk guarantee).
    this.assistGaps = [];
    this.requested = -1; // chunks asked of the worker so far
    this.lastAdded = -1;
    this.released = -1;
    this.spawned = false;
    this.waiting = true;
    this.debug = { guides: [], edges: [], version: 0 };
    // A fresh world (new run = a new attempt, see Game.resetWorld).
    game.resetWorld({ name: 'infinite', platforms: [], spawn: { x: 0, y: C.ball.BALL_RADIUS + 0.05 }, labels: [], debug: this.debug });
    game.player.modifiers = [];
    game.player.item = null;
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
    this.waitingPerk = false; // the perk is due, but the chunks it must look at aren't generated yet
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
    this.requested = Math.max(this.lastAdded, L) + L + 1;
    this.worker.postMessage({ type: 'init', seed: this.seed, config: deepCloneData(C), upTo: this.requested });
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
    for (const e of edges) {
      this.debug.edges.push({ ...e, chunk: k });
      if (e.assist) this.assistGaps.push({ chunk: k, y: e.assist.y, ids: e.assist.ids });
    }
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
          if (next > this.wantChunk()) break;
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
    if (this.waitingPerk && this.sectionKnown()) this.updatePerks(this.game.player);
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
      if (!chunk && !this.useWorker && this.gen) chunk = this.produceInline(k, false);
      if (!chunk) {
        this.waiting = true;
        this.requestAhead(); // keep the worker going (it may only have been asked up to here)
        return;
      }
      this.ready.delete(k);
      if (chunk.withdrawn?.length) this.withdraw(game, new Set(chunk.withdrawn));
      for (const p of chunk.platforms) game.level.addPlatform(p);
      this.loaded.set(k, chunk.platforms);
      this.lastAdded = k;
    }
    this.requestAhead();
    this.waiting = !this.spawned;
  }

  /** How far ahead chunks must be produced: the world's lookahead, and what the next perk popup must know. */
  wantChunk() {
    return Math.max(this.lastAdded + C.infinite.INFINITE_LOOKAHEAD_CHUNKS + 1, this.guaranteeChunk());
  }

  requestAhead() {
    if (!this.worker) return;
    const want = this.wantChunk();
    if (want <= this.requested) return;
    this.requested = want;
    this.worker.postMessage({ type: 'want', upTo: want });
  }

  // --- Guaranteed assist offer ------------------------------------------------

  /**
   * The depth the next perk popup answers for: up to the popup after it (plus
   * a chunk, since perks are claimed on landing after the milestone).
   */
  perkSectionEnd() {
    let idx = this.perkIndex + 1;
    while (perkDepth(idx) <= this.maxDepth) idx++;
    return perkDepth(idx) + C.world.CHUNK_HEIGHT;
  }

  /** Last chunk the next popup must know about (-1 when no assist gaps can be that deep). */
  guaranteeChunk() {
    const end = this.perkSectionEnd();
    if (end < C.infinite.ASSIST_REQUIRED_START_DEPTH) return -1;
    return Math.floor(end / C.world.CHUNK_HEIGHT) + 1;
  }

  /** Has every chunk up to guaranteeChunk() been produced? */
  sectionKnown() {
    const gc = this.guaranteeChunk();
    for (let k = this.lastAdded + 1; k <= gc; k++) if (!this.ready.has(k)) return false;
    return true;
  }

  /**
   * Assists to guarantee in the next popup: among the assist gaps between here
   * and perkSectionEnd() that the player can't clear with what they have, the
   * assists that clear the most of them. [] if nothing is needed.
   */
  assistNeeds(player) {
    const from = this.currentDepth(this.game) - 1;
    const to = this.perkSectionEnd();
    const open = this.assistGaps.filter((g) => -g.y >= from && -g.y <= to && !g.ids.some((id) => playerHasAssist(player, id)));
    if (!open.length) return [];
    const count = new Map();
    for (const g of open) for (const id of g.ids) count.set(id, (count.get(id) ?? 0) + 1);
    const best = Math.max(...count.values());
    return activeAssists()
      .map((a) => a.id)
      .filter((id) => count.get(id) === best);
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
    const keepFrom = this.checkpointChunk === null ? Infinity : this.checkpointChunk - C.infinite.INFINITE_RELEASE_CHUNKS;
    while (this.released < drop - 1) {
      const k = ++this.released;
      const platforms = this.loaded.get(k) ?? [];
      for (const p of platforms) game.level.removePlatform(p);
      const placed = game.placed.filter((pl) => platforms.includes(pl.platform));
      if (placed.length) game.placed = game.placed.filter((pl) => !placed.includes(pl));
      // A respawn at the checkpoint will need this chunk again.
      if (k >= keepFrom) this.archive.set(k, { platforms, edges: this.debug.edges.filter((e) => e.chunk === k), placed });
      this.loaded.delete(k);
      this.assistGaps = this.assistGaps.filter((g) => g.chunk !== k || k >= keepFrom);
      this.worker?.postMessage({ type: 'release', above: k + 1 });
      if (!this.useWorker) this.gen?.releaseAbove(k + 1);
      changed = true;
    }
    if (changed) {
      this.debug.edges = this.debug.edges.filter((e) => e.chunk > this.released);
      this.debug.version++;
    }
  }

  // --- Items ---------------------------------------------------------------

  chunkOfY(y) {
    return Math.max(0, Math.floor(-y / C.world.CHUNK_HEIGHT));
  }

  /** A placed platform belongs to the chunk it's in (released with it). */
  onPlatformPlaced(_game, platform) {
    const k = this.chunkOfY(platform.bounds.maxY);
    if (!this.loaded.has(k)) this.loaded.set(k, []);
    this.loaded.get(k).push(platform);
  }

  onPlatformRemoved(_game, platform) {
    for (const [k, list] of this.loaded) if (list.includes(platform)) this.loaded.set(k, list.filter((p) => p !== platform));
  }

  onCheckpointPlaced(_game, cp) {
    this.checkpointChunk = this.chunkOfY(cp.y);
    const keepFrom = this.checkpointChunk - C.infinite.INFINITE_RELEASE_CHUNKS;
    for (const k of [...this.archive.keys()]) if (k < keepFrom) this.archive.delete(k);
  }

  /** Respawning at the checkpoint: bring back the chunks released since. */
  beforeCheckpointRespawn(game, cp) {
    const from = Math.max(0, this.chunkOfY(cp.y) - C.infinite.INFINITE_RELEASE_CHUNKS);
    for (let k = this.released; k >= from; k--) {
      const a = this.archive.get(k);
      if (!a) continue;
      for (const p of a.platforms) game.level.addPlatform(p);
      game.placed.push(...a.placed);
      this.loaded.set(k, a.platforms);
      this.debug.edges.push(...a.edges);
      this.archive.delete(k);
    }
    this.released = Math.min(this.released, from - 1);
    this.debug.version++;
  }

  currentDepth(game) {
    return Math.max(0, -game.player.position.y);
  }

  // --- Run -----------------------------------------------------------------

  tick(game, _frame) {
    const player = game.player;
    if (player.flying) this.usedDebug = true;
    // No planted checkpoint any more (used up, or the item was replaced): nothing to keep.
    if (this.checkpointChunk !== null && !player.item?.checkpoint) {
      this.checkpointChunk = null;
      this.archive.clear();
    }
    this.fill(game);
    this.release(game);
    if (player.dead || this.over) return;
    // The score: the deepest point where the ball touched a platform (alive).
    // Falling further, or the fall that kills, doesn't count.
    const depth = this.currentDepth(game);
    if (player.contactCount > 0 && depth > this.maxDepth) this.maxDepth = depth;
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
    // The popup guarantees a way past the assist gaps before the next one, so
    // it must know them: wait (paused) until those chunks are generated.
    if (!this.sectionKnown()) {
      if (this.useWorker) {
        this.waitingPerk = true;
        this.requestAhead();
        return;
      }
      for (let k = Math.max(this.produced, this.lastAdded) + 1; k <= this.guaranteeChunk(); k++) this.produceInline(k);
    }
    this.waitingPerk = false;
    this.perkEarned = false;
    const owned = new Map(player.modifiers.map((m) => [m.def.id, m.stacks]));
    // Each popup has its own seeded stream (by milestone): the same seed offers
    // the same cards at the same depth whatever was picked before (party
    // players see the same choices).
    const rng = new Rng((this.seedInt ^ PERK_STREAM ^ Math.imul(this.perkIndex + 1, 0x85ebca6b)) >>> 0);
    let choices = rollPerkChoices(rng, owned, player.item);
    choices = guaranteeAssist(rng, choices, owned, player.item, this.assistNeeds(player));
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
    applyPerk(game.player, choice);
    this.choices.push({ depth: this.nextPerkDepth, category: choice.category, id: (choice.def ?? choice.item).id });
    this.pendingPerk = null;
    this.advancePerk();
  }

  /** The depth shown on the HUD: the score (deepest platform touched). */
  depth(_game) {
    return this.maxDepth;
  }

  /**
   * Death: respawn at a planted Checkpoint with respawns left; otherwise the
   * run ends (record the depth, show the results; R = new run).
   */
  afterDeath(game) {
    if (this.over) return;
    if (respawnAtCheckpoint(game)) return;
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
