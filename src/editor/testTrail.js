/**
 * The test path: while the editor's test play runs, where the ball went, so
 * the editor can show it afterwards as faint outlines (where you fell, where
 * you died). Runs in the game frame; the result goes to the editor with the
 * test-exit message.
 *
 * A run starts at each (re)spawn and ends at a death, the goal, a fall out of
 * the level, or a restart. Only the last TEST_TRAIL_RUNS runs are kept.
 *
 *   trail.afterTick(game)    every physics tick
 *   trail.runs               [{points: [[x, y], ...], end: {kind, x, y} | null}]
 */
import { CONFIG as C } from '../config.js';

const round = (v) => Math.round(v * 100) / 100;

export class TestTrail {
  constructor() {
    this.runs = [];
    this.cur = null;
    this.attempt = null;
  }

  begin(game) {
    this.cur = { points: [], end: null };
    this.attempt = game.attempt;
    this.runs.push(this.cur);
    const E = C.editor;
    while (this.runs.length > E.TEST_TRAIL_RUNS) this.runs.shift();
  }

  finish(kind, x, y) {
    if (this.cur && !this.cur.end) this.cur.end = { kind, x: round(x), y: round(y) };
  }

  /** @param {import('../core/game.js').Game} game */
  afterTick(game) {
    const p = game.player;
    const respawned = !p.dead && this.cur?.end?.kind === 'death'; // back at a checkpoint
    if (game.attempt !== this.attempt || respawned) {
      // A restart (R) ends the run in progress without a mark.
      const last = this.cur?.points.at(-1);
      if (last) this.finish('restart', last[0], last[1]);
      this.begin(game);
    }
    const run = this.cur;
    if (run.end) return;
    const { x, y } = p.position;
    if (p.dead) return this.finish('death', x, y);
    if (game.mode.goalReached) return this.finish('goal', x, y);
    if (y < game.level.bottomY - C.editor.TEST_TRAIL_FALL_MARGIN) return this.finish('fell', x, y);
    if (p.flying) return; // debug flight isn't a path
    if (game.tickCount % C.editor.TEST_TRAIL_SAMPLE_TICKS === 0 && run.points.length < C.editor.TEST_TRAIL_MAX_POINTS) run.points.push([round(x), round(y)]);
  }

  /** The runs worth showing (ones with a path). */
  result() {
    return this.runs.filter((r) => r.points.length || r.end);
  }
}
