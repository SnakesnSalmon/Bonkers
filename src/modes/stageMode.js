/**
 * Stage mode: one generated stage per seed; reach the goal at the bottom.
 * Death (after the death delay), falling out, or R = full restart from the top.
 *
 * Milestone 3 provides generation + goal detection. Milestone 4 adds the
 * timer, best times, the HUD and the daily seed.
 */
import { CONFIG as C } from '../config.js';
import { generateStage } from '../level/generator/stageGenerator.js';

export class StageMode {
  /** @param {string|number} seed */
  constructor(seed) {
    this.name = 'stage';
    this.seed = String(seed);
    this.goalReached = false;
  }

  setup(game) {
    const def = generateStage(this.seed);
    this.report = def.report;
    game.loadLevel(def);
    game.spawnPlayer();
  }

  tick(game, _frame) {
    const player = game.player;
    if (player.dead) return;
    if (!this.goalReached && player.grounded && player.groundPlatform?.kind === 'goal') this.goalReached = true;
    if (player.position.y < game.level.bottomY - C.debug.TEST_RESPAWN_FALL_MARGIN) this.restart(game);
  }

  restart(game) {
    this.goalReached = false;
    game.player.respawn(game.level.spawn);
  }

  afterDeath(game) {
    this.restart(game);
  }
}
