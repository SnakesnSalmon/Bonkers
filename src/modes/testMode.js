/**
 * Test mode: the hand-made test level, free play.
 * Dying (after the death delay), falling out of the bottom, or pressing R
 * all do a full restart from the top.
 *
 * Modes own the rules of a run (setup, restart, what death does, scoring, end
 * conditions) and stay separate from the core game loop. Stage, Daily and
 * Infinite modes will implement the same interface:
 *   setup(game), tick(game, frame), restart(game), afterDeath(game)
 */
import { CONFIG as C } from '../config.js';
import { buildTestLevel } from '../level/testLevel.js';
import { clearItemPlacements, respawnAtCheckpoint } from '../items/useItems.js';

export class TestMode {
  constructor() {
    this.name = 'test';
  }

  setup(game) {
    // The hand-made layout is built for this stage width (it crosses the wrap seam).
    C.world.STAGE_WIDTH = C.debug.TEST_LEVEL_STAGE_WIDTH;
    game.loadLevel(buildTestLevel());
    game.spawnPlayer();
  }

  tick(game, _frame) {
    const player = game.player;
    if (!player.dead && player.position.y < game.level.bottomY - C.debug.TEST_RESPAWN_FALL_MARGIN) {
      this.restart(game);
    }
  }

  restart(game) {
    clearItemPlacements(game);
    game.player.respawn(game.level.spawn);
  }

  /** Called DEATH_RESTART_DELAY after a death: full restart, or a respawn at a planted Checkpoint. */
  afterDeath(game) {
    if (respawnAtCheckpoint(game)) return;
    this.restart(game);
  }
}
