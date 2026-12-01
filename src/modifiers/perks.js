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
 */
import { CONFIG as C } from '../config.js';
import { MODIFIERS, rarityOf } from './definitions.js';
import { ITEMS, ITEM_BY_ID, itemRarity } from '../items/definitions.js';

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
 * Each card: its category by PERK_CATEGORY_WEIGHTS among the categories
 * possible right now, then an option in it:
 *  - modifier: weighted by rarity, below MODIFIER_MAX_STACK;
 *  - item: an item other than the one held (picking it replaces the held one);
 *  - upgrade: the held item's next level (if below ITEM_MAX_LEVEL).
 * Never the same option twice in one popup.
 * @param {import('../core/rng.js').Rng} rng   the perk stream
 * @param {Map<string, number>} owned            modifier id -> stacks
 * @param {{def:object, level:number}|null} [held]  the item the player holds
 * @returns {object[]} options: {category:'modifier', def, rarity, stacks}
 *   | {category:'item', item, rarity, replaces} | {category:'upgrade', item, rarity, level}
 */
export function rollPerkChoices(rng, owned, held = null) {
  const P = C.perks;
  const choices = [];
  const taken = new Set();
  for (let slot = 0; slot < P.PERK_CHOICE_COUNT; slot++) {
    const choice = rollOne(rng, owned, held, taken);
    if (!choice) break;
    choices.push(choice);
  }
  return choices;
}

/** One option (or null if nothing is left to offer). Exported for the guaranteed assist offer. */
export function rollOne(rng, owned, held, taken, only = null) {
  const P = C.perks;
  const allowed = (key) => !taken.has(key) && (!only || only.has(key));
  const mods = MODIFIERS.filter((m) => allowed(m.id) && (owned.get(m.id) ?? 0) < P.MODIFIER_MAX_STACK);
  const items = ITEMS.filter((d) => allowed('item:' + d.id) && d !== held?.def);
  const canUpgrade = held && held.level < C.items.ITEM_MAX_LEVEL && allowed('upgrade:' + held.def.id);
  const W = P.PERK_CATEGORY_WEIGHTS;
  const category = rng.weighted({
    modifier: mods.length ? W.modifier : 0,
    item: items.length ? W.item : 0,
    upgrade: canUpgrade ? W.upgrade : 0,
  });
  if (category === 'modifier') {
    const id = rng.weighted(Object.fromEntries(mods.map((m) => [m.id, P.RARITY_WEIGHTS[rarityOf(m)] ?? 0])));
    if (!id) return null;
    const def = mods.find((m) => m.id === id);
    taken.add(id);
    return { category, def, rarity: rarityOf(def), stacks: owned.get(id) ?? 0 };
  }
  if (category === 'item') {
    const id = rng.weighted(Object.fromEntries(items.map((d) => [d.id, P.RARITY_WEIGHTS[itemRarity(d)] ?? 0])));
    if (!id) return null;
    const item = ITEM_BY_ID[id];
    taken.add('item:' + id);
    return { category, item, rarity: itemRarity(item), replaces: held ? { def: held.def, level: held.level } : null };
  }
  if (category === 'upgrade') {
    taken.add('upgrade:' + held.def.id);
    return { category, item: held.def, rarity: itemRarity(held.def), level: held.level + 1 };
  }
  return null;
}

/**
 * Guaranteed assist offer: if none of `choices` clears what lies ahead, one
 * option (the last card) is replaced by one that does, drawn with the normal
 * category and rarity weights among the assists that clear the most upcoming
 * gaps. Double Jump (ultra rare) only when no other assist would do.
 * @param {string[]} assistIds  assists (modifier/item ids) that would help
 */
export function guaranteeAssist(rng, choices, owned, held, assistIds) {
  if (!assistIds.length) return choices;
  const keyOf = (id) => (ITEM_BY_ID[id] ? 'item:' + id : id);
  const covers = (c) => assistIds.includes((c.def ?? c.item).id) && c.category !== 'upgrade';
  if (choices.some(covers)) {
    for (const c of choices) if (covers(c)) c.assist = true;
    return choices;
  }
  let ids = assistIds.filter((id) => id !== 'doubleJump');
  if (!ids.length) ids = assistIds;
  const only = new Set(ids.map(keyOf));
  const taken = new Set(choices.slice(0, -1).map((c) => (c.category === 'modifier' ? c.def.id : `${c.category}:${c.item.id}`)));
  const forced = rollOne(rng, owned, held, taken, only);
  if (!forced) return choices;
  forced.assist = true;
  return [...choices.slice(0, Math.max(0, choices.length - 1)), forced];
}
