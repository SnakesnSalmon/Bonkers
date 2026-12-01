/**
 * Core game: owns the physics world, the level and the player, and advances
 * them one fixed tick at a time. No DOM access here, so the core also runs
 * headless (Node tests, future server-side replay verification).
 *
 * Tick order (deterministic):
 *   1. meta actions (restart)
 *   2. platform logic (moving platforms later)
 *   3. items (use key), then player input -> forces/jumps   (skipped while dead)
 *   4. physics step (FIXED_TIMESTEP)           (impacts are checked inside it)
 *   5. player contacts/ground state + wrap     (skipped while dead)
 *   6. death: a lethal impact kills the ball; DEATH_RESTART_DELAY later the
 *      mode decides what happens (full restart here, checkpoint later)
 *   7. mode rules
 *
 * The death delay is counted in ticks, so it is part of the deterministic run.
 */
import { CONFIG as C } from '../config.js';
import { createPhysicsWorld, stepPhysics } from '../physics/world.js';
import { Level } from '../level/level.js';
import { Player } from '../player/player.js';
import { updateItems } from '../items/useItems.js';

export class Game {
  /**
   * @param {{setup(game: Game): void, tick(game: Game, frame: object): void,
   *          restart(game: Game): void, afterDeath(game: Game): void}} mode
   */
  constructor(mode) {
    this.world = createPhysicsWorld();
    this.level = null;
    this.player = null;
    this.mode = mode;
    this.tickCount = 0;
    this.deaths = 0;
    this.deathTick = -1; // tick of the most recent death
    this.deathTimer = 0; // seconds left before the mode's afterDeath()
    this.ballColor = C.player.BALL_COLOR_OPTIONS[0];
    /** Platforms made with the Placeable Platform item: [{platform, expireTick}] */
    this.placed = [];
    mode.setup(this);
  }

  loadLevel(def) {
    if (this.level) this.level.destroy();
    this.player?.detachRope?.();
    this.placed = [];
    this.level = new Level(this.world, def);
  }

  spawnPlayer() {
    if (this.player) this.player.respawn(this.level.spawn);
    else this.player = new Player(this.world, this.level.spawn);
  }

  /** Seconds since the most recent death (for the death effect). */
  get timeSinceDeath() {
    return (this.tickCount - this.deathTick) * C.world.FIXED_TIMESTEP;
  }

  /**
   * Advance exactly one fixed step.
   * @param {import('../input/input.js').InputFrame} frame
   * @param {Set<string>} [meta] one-shot actions such as 'restart'
   */
  tick(frame, meta) {
    if (meta?.has('restart')) this.mode.restart(this);
    const dt = C.world.FIXED_TIMESTEP;
    const player = this.player;
    this.level.update(dt);

    if (!player.dead) {
      updateItems(this, frame, dt); // before the player's own input: a rope jump or a placed platform acts this tick
      player.preStep(frame, dt);
    }
    stepPhysics(this.world, dt);
    if (!player.dead) {
      player.postStep(dt);
      if (player.pendingDeath) this.killPlayer();
    } else {
      this.deathTimer -= dt;
      if (this.deathTimer <= 0) this.mode.afterDeath(this);
    }

    this.mode.tick(this, frame);
    this.tickCount++;
  }

  killPlayer() {
    this.player.die();
    this.deaths++;
    this.deathTick = this.tickCount;
    this.deathTimer = C.death.DEATH_RESTART_DELAY;
  }
}
