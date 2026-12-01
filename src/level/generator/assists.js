/**
 * Assists (Infinite mode, Milestone 6): the modifiers and items that can get
 * the ball across an "assist gap", a transition the base character can't make
 * (fairness above 1.0).
 *
 * Each assist: id (the modifier or item id), what it is ('modifier'/'item'),
 * and how the generator checks it (kind, see fairness.js evaluateAssist):
 *   stats    a stat change (the check uses the ball's stats with that modifier)
 *   airJump  Double Jump;  brake  Air Brake;  platform / rope  the items.
 * Checks use the assist at its base level: 1 stack, or item level 1.
 * Which assists are used at all: CONFIG.infinite.ASSIST_TYPES.
 */
import { CONFIG as C } from '../../config.js';
import { MODIFIER_BY_ID } from '../../modifiers/definitions.js';
import { computePlayerStats } from '../../modifiers/stats.js';

export const ASSISTS = [
  { id: 'springLegs', type: 'modifier', kind: 'stats' },
  { id: 'reinforcedShell', type: 'modifier', kind: 'stats' },
  { id: 'airSteering', type: 'modifier', kind: 'stats' },
  { id: 'overdrive', type: 'modifier', kind: 'stats' },
  { id: 'doubleJump', type: 'modifier', kind: 'airJump' },
  { id: 'airBrake', type: 'modifier', kind: 'brake' },
  { id: 'platform', type: 'item', kind: 'platform' },
  { id: 'rope', type: 'item', kind: 'rope' },
];

export const ASSIST_BY_ID = Object.fromEntries(ASSISTS.map((a) => [a.id, a]));

/** Assists the generator may use (config order). */
export function activeAssists() {
  return (C.infinite.ASSIST_TYPES ?? []).map((id) => ASSIST_BY_ID[id]).filter(Boolean);
}

/** The ball's stats with this assist (modifiers at 1 stack; items don't change stats). */
export function assistStats(assist) {
  return computePlayerStats(assist.type === 'modifier' ? [{ def: MODIFIER_BY_ID[assist.id], stacks: 1 }] : []);
}

/** Does the player already have this assist (owned modifier, or the item with uses left)? */
export function playerHasAssist(player, id) {
  const a = ASSIST_BY_ID[id];
  if (!a) return false;
  if (a.type === 'modifier') return player.modifiers.some((m) => m.def.id === id && m.stacks > 0);
  const it = player.item;
  return !!it && it.def.id === id && (it.charges === null || it.charges > 0);
}
