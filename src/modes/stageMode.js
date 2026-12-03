/**
 * Stage mode (and Daily): one generated stage per seed; reach the goal at
 * the bottom as fast as possible.
 *
 *  - The timer starts on the first input and stops at the goal. It counts
 *    physics ticks, so a time is exact and reproducible (seed + input log).
 *  - Death (after the death delay), falling out, or R = full restart from the
 *    top, with the timer reset.
 *  - Local best time per seed (localStorage).
 *  - Daily: the seed comes from today's UTC date, so everyone gets the same
 *    stage each day.
 */
import { CONFIG as C } from '../config.js';
import { respawnAtCheckpoint } from '../items/useItems.js';
import { generateStage } from '../level/generator/stageGenerator.js';
import { loadLevel, stageToLevel } from '../level/format.js';
import { getBestTime, recordTime } from '../core/storage.js';

/** Today's daily seed (UTC date), e.g. "daily-2026-11-29". */
/** Chunks in a daily stage: DAILY_LENGTH_SCALE of a normal stage. */
export function dailyChunkCount() {
  return Math.max(1, Math.round(C.world.CHUNK_COUNT * C.world.DAILY_LENGTH_SCALE));
}

export function dailySeed(date = new Date()) {
  return `daily-${date.toISOString().slice(0, 10)}`;
}

export class StageMode {
  /**
   * @param {string|number} seed
   * @param {{daily?: boolean, raceClock?: boolean}} [opts]  raceClock (party races): the timer
   *   runs from the race start (tick 0), through restarts; no local best times
   */
  constructor(seed, opts = {}) {
    this.name = 'stage';
    this.daily = !!opts.daily;
    this.raceClock = !!opts.raceClock;
    this.seed = String(seed);
    this.label = this.daily ? `Daily ${this.seed.replace('daily-', '')}` : 'Stage';
    this.resetRun();
  }

  resetRun() {
    this.goalReached = false;
    this.startTick = this.raceClock ? 0 : null; // tick of the first input (timer start); a race: its start
    this.finishTick = null; // tick the goal was reached
    this.newBest = false;
  }

  setup(game) {
    // Generated, then loaded like any level (level/format.js): one loader for everything.
    const def = generateStage(this.seed, { chunks: this.daily ? dailyChunkCount() : undefined });
    const { level, parts } = stageToLevel(def, this.seed);
    const loaded = loadLevel(level, { parts });
    this.level = level;
    this.report = def.report;
    this.stageDepth = level.stageHeight;
    this.best = getBestTime(this.seed);
    // The generator overlay (G) refers to platforms: point it at the loaded ones (same order).
    const map = new Map(def.platforms.map((pf, i) => [pf, loaded.platforms[i]]));
    const debug = { ...def.debug, edges: def.debug.edges.map((e) => ({ ...e, from: map.get(e.from), to: map.get(e.to) })) };
    game.loadLevel({ ...loaded, debug, report: def.report });
    game.spawnPlayer();
  }

  tick(game, frame) {
    const player = game.player;
    if (this.startTick === null && frame && (frame.left || frame.right || frame.jump || frame.down || frame.item || frame.brake)) {
      this.startTick = game.tickCount;
    }
    if (player.dead) return;
    if (!this.goalReached && player.grounded && player.groundPlatform?.kind === 'goal' && !player.flying) {
      this.goalReached = true;
      this.finishTick = game.tickCount;
      const t = this.time(game);
      // Runs with debug flight or debug perks are not records.
      if (!this.usedDebug && this.startTick !== null && !this.raceClock) {
        this.newBest = recordTime(this.seed, t);
        if (this.newBest) this.best = t;
      }
    }
    // Stage has no perks: any modifier or item came from the debug perk menu.
    if (player.flying || player.modifiers.length || player.item) this.usedDebug = true;
    if (player.position.y < game.level.bottomY - C.debug.TEST_RESPAWN_FALL_MARGIN) this.restart(game);
  }

  /** Seconds on the clock: 0 before the first input, frozen at the goal. */
  time(game) {
    if (this.startTick === null) return 0;
    const end = this.finishTick ?? game.tickCount;
    return (end - this.startTick) * C.world.FIXED_TIMESTEP;
  }

  /** 0 at the top, 1 at the goal. */
  progress(game) {
    return Math.min(1, Math.max(0, -game.player.position.y / this.stageDepth));
  }

  restart(game) {
    this.resetRun();
    this.usedDebug = false;
    game.resetWorld(); // a fresh world: each attempt replays exactly from a new game
  }

  /** Death: a full restart (or, with a debug-given Checkpoint, a respawn there). */
  afterDeath(game) {
    if (respawnAtCheckpoint(game)) return;
    this.restart(game);
  }
}
