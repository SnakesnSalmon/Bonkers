/**
 * Level mode (Milestone 10c): play a level from the level format (a custom
 * level from the editor, a share code or a file). Like Stage mode: the timer
 * starts on the first input and stops at the goal; death or R is a full
 * restart (or a respawn at a planted Checkpoint).
 *
 * The level's rules apply while it's played (level/rules.js): physics values,
 * the stage width, wrap-around (off = solid side walls), the starting item and
 * modifiers (given again on every restart), and an optional time limit
 * (running out ends the attempt, like a death).
 *
 * In a party race (raceClock, Milestone 10f) the clock runs from the race's
 * start through every restart, like Stage races; a time limit then counts
 * per try (from the latest (re)start), so a slow start never locks anyone out.
 */
import { CONFIG as C } from '../config.js';
import { loadLevel } from '../level/format.js';
import { applyLevelRules } from '../level/rules.js';
import { Platform } from '../platforms/platform.js';
import { MODIFIER_BY_ID } from '../modifiers/definitions.js';
import { ITEM_BY_ID, newItem } from '../items/definitions.js';
import { respawnAtCheckpoint } from '../items/useItems.js';
import { formatTime } from '../ui/hud.js';

export class LevelMode {
  /**
   * @param {object} level  a checked level (format.js parseLevel)
   * @param {{from?: {x:number, y:number}|null, test?: boolean, raceClock?: boolean}} [opts]
   *   from: start somewhere else (the editor's "test from the cursor");
   *   test: the editor's test play; raceClock: a party race (see above)
   */
  constructor(level, opts = {}) {
    this.name = 'level';
    this.level = level;
    this.seed = level.id ?? 'custom';
    this.label = level.name;
    this.from = opts.from ?? null;
    this.test = !!opts.test;
    this.raceClock = !!opts.raceClock;
    this.best = null;
    this.resetRun();
  }

  resetRun() {
    this.goalReached = false;
    this.startTick = this.raceClock ? 0 : null; // the first input's tick; a race: its start
    this.finishTick = null;
    this.timeUp = false;
    this.usedDebug = false; // debug flight / perk menu: not a real clear (can't be published)
  }

  get timeLimit() {
    return this.level.rules?.timeLimit ?? 0;
  }

  setup(game) {
    this.restoreRules?.();
    this.restoreRules = applyLevelRules(this.level);
    const def = loadLevel(this.level);
    if (!C.world.WRAP_AROUND) def.platforms.push(...this.walls());
    if (this.from) def.spawn = { ...this.from };
    this.stageDepth = Math.max(1, def.spawn.y - this.level.goal.y);
    this.startY = def.spawn.y;
    game.loadLevel(def);
    game.spawnPlayer();
    this.giveStart(game.player);
  }

  /** Without wrap-around: solid walls just outside both edges, the whole height. */
  walls() {
    const W = this.level.stageWidth;
    const ys = [this.level.start.y, ...this.level.platforms.flatMap((p) => p.points.map((q) => q[1]))];
    const top = Math.max(...ys) + 60;
    const bottom = this.level.goal.y - C.generation.GOAL_THICKNESS - 60;
    const wall = (x0, x1) => {
      const outline = [
        [x0, bottom],
        [x1, bottom],
        [x1, top],
        [x0, top],
      ];
      return new Platform({ outline, parts: [outline], kind: 'wall' });
    };
    return [wall(-3, 0), wall(W, W + 3)];
  }

  /** The level's starting modifiers and item (fresh on every attempt). */
  giveStart(player) {
    const r = this.level.rules ?? {};
    player.modifiers = (r.startingModifiers ?? []).map((m) => ({ def: MODIFIER_BY_ID[m.id], stacks: m.stacks })).filter((m) => m.def);
    player.item = r.startingItem && ITEM_BY_ID[r.startingItem.id] ? newItem(ITEM_BY_ID[r.startingItem.id], r.startingItem.level) : null;
  }

  tick(game, frame) {
    const player = game.player;
    if (this.startTick === null && frame && (frame.left || frame.right || frame.jump || frame.down || frame.item || frame.brake)) {
      this.startTick = game.tickCount;
    }
    if (player.dead || this.goalReached) return;
    if (player.flying) this.usedDebug = true;
    if (player.grounded && player.groundPlatform?.kind === 'goal' && !player.flying) {
      this.goalReached = true;
      this.finishTick = game.tickCount;
      return;
    }
    // Out of time: the attempt ends like a death.
    if (this.timeLimit > 0 && this.tryTime(game) >= this.timeLimit) {
      this.timeUp = true;
      game.killPlayer();
    }
  }

  time(game) {
    if (this.startTick === null) return 0;
    return ((this.finishTick ?? game.tickCount) - this.startTick) * C.world.FIXED_TIMESTEP;
  }

  /** The time that counts against a time limit: the whole run, or (a race) this try. */
  tryTime(game) {
    if (!this.raceClock) return this.time(game);
    return Math.max(0, ((this.finishTick ?? game.tickCount) - game.attemptStartTick) * C.world.FIXED_TIMESTEP);
  }

  /** 0 at the start, 1 at the goal. */
  progress(game) {
    return Math.min(1, Math.max(0, (this.startY - game.player.position.y) / this.stageDepth));
  }

  /** HUD line under the timer. */
  hudBest(game) {
    if (this.timeLimit > 0) return `Time limit ${formatTime(this.timeLimit)} · ${formatTime(Math.max(0, this.timeLimit - this.tryTime(game)))} left`;
    return this.test ? 'Test play' : this.level.name;
  }

  restart(game) {
    this.resetRun();
    game.resetWorld();
    this.giveStart(game.player);
  }

  afterDeath(game) {
    if (respawnAtCheckpoint(game)) return;
    this.restart(game);
  }

  /** Put the game's own settings back (leaving the level). */
  dispose() {
    this.restoreRules?.();
    this.restoreRules = null;
  }
}
