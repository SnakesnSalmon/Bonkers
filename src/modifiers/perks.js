/**
 * Perk popups (Infinite mode).
 *
 * Schedule: the first popup at PERK_FIRST_DEPTH, then every
 * PERK_DEPTH_INTERVAL, the interval multiplied by PERK_INTERVAL_GROWTH after
 * each one.
 *
 * Rolls use their own seeded stream (separate from level generation), so the
 * same seed offers the same choices at the same depths. Each option's
 * category is drawn with PERK_CATEGORY_WEIGHTS among the categories that are
 * possible right now; modifiers are weighted by rarity (RARITY_WEIGHTS),
 * never duplicated in one popup, and never offered past MODIFIER_MAX_STACK.
 * Items and item upgrades arrive in Milestone 6; until then only the modifier
 * category is possible.
 */
import { CONFIG as C } from '../config.js';
import { MODIFIERS, rarityOf } from './definitions.js';

/** Depth of the n-th popup (n = 0, 1, 2, ...). */
export function perkDepth(n) {
  const P = C.perks;
  let depth = P.PERK_FIRST_DEPTH;
  let interval = P.PERK_DEPTH_INTERVAL;
  for (let i = 0; i < n; i++) {
    depth += interval;
    interval *= P.PERK_INTERVAL_GROWTH;
  }
  return depth;
}

/**
 * Roll the options for one popup.
 * @param {import('../core/rng.js').Rng} rng   the perk stream
 * @param {Map<string, number>} owned            modifier id -> stacks
 * @returns {{category:string, def:object, rarity:string, stacks:number}[]}
 */
export function rollPerkChoices(rng, owned) {
  const P = C.perks;
  const choices = [];
  const taken = new Set();
  for (let slot = 0; slot < P.PERK_CHOICE_COUNT; slot++) {
    const pool = MODIFIERS.filter((m) => !taken.has(m.id) && (owned.get(m.id) ?? 0) < P.MODIFIER_MAX_STACK);
    // Categories possible right now (items/upgrades: Milestone 6).
    const weights = { modifier: pool.length ? P.PERK_CATEGORY_WEIGHTS.modifier : 0 };
    const category = rng.weighted(weights);
    if (category !== 'modifier') break;
    const byId = {};
    for (const m of pool) byId[m.id] = P.RARITY_WEIGHTS[rarityOf(m)] ?? 0;
    const id = rng.weighted(byId);
    if (!id) break;
    const def = pool.find((m) => m.id === id);
    taken.add(id);
    choices.push({ category, def, rarity: rarityOf(def), stacks: owned.get(id) ?? 0 });
  }
  return choices;
}
