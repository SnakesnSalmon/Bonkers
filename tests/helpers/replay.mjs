/** Test helper: replay a generated transition (debug edge) in the real game. */
import { replayTransition } from '../../src/level/generator/physicsCheck.js';

export function replayEdge(game, e) {
  return replayTransition(game, e.plan, e.from, e.to);
}
