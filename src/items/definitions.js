/**
 * Item definitions (data-driven; add new ones here).
 *
 * The player holds at most one item: { def, level, charges, checkpoint }.
 *  - level 1..ITEM_MAX_LEVEL (upgrades from perk popups),
 *  - charges: respawns (Checkpoint) or placements (Placeable Platform) left;
 *    null for items without a limit (Rope),
 *  - checkpoint: where the Checkpoint was placed (null until placed).
 * Picking a new item replaces the held one; its upgrades are lost.
 * What using an item does lives in useItems.js (and the rope in player.js).
 */
import { CONFIG as C } from '../config.js';

const I = () => C.items;
const byLevel = (arr, level) => arr[Math.min(arr.length, Math.max(1, level)) - 1];
const num = (v) => (Math.round(v * 100) / 100).toString();

export const ITEMS = [
  {
    id: 'checkpoint',
    name: 'Checkpoint',
    icon: '🚩',
    usesLabel: 'respawns',
    uses: (level) => byLevel(I().CHECKPOINT_RESPAWNS_BY_LEVEL, level),
    describe: (level) => {
      const n = byLevel(I().CHECKPOINT_RESPAWNS_BY_LEVEL, level);
      return `Press E on the ground to plant it. Dying respawns you there (${n} time${n === 1 ? '' : 's'}).`;
    },
  },
  {
    id: 'platform',
    name: 'Placeable Platform',
    icon: '▬',
    usesLabel: 'charges',
    uses: (level) => byLevel(I().PLATFORM_CHARGES_BY_LEVEL, level),
    describe: (level) => {
      const n = byLevel(I().PLATFORM_CHARGES_BY_LEVEL, level);
      return `Press E to make a ${num(byLevel(I().PLACED_PLATFORM_WIDTH_BY_LEVEL, level))}-wide platform under you, even mid-fall (${n} charge${n === 1 ? '' : 's'}). Landing still follows the impact rule.`;
    },
  },
  {
    id: 'rope',
    name: 'Rope',
    icon: '🪢',
    usesLabel: null,
    uses: () => null,
    describe: (level) =>
      `Press E to fire it upward (reach ${num(byLevel(I().ROPE_LENGTH_BY_LEVEL, level))}). Swing with A/D, slide down, jump to let go. Unlimited uses.`,
  },
];

export const ITEM_BY_ID = Object.fromEntries(ITEMS.map((d) => [d.id, d]));

/** Rarity tier of an item (for perk rolls and card borders). */
export function itemRarity(def) {
  return C.perks.ITEM_RARITY?.[def.id] ?? 'common';
}

/** A freshly picked item at `level`. */
export function newItem(def, level = 1) {
  return { def, level, charges: def.uses(level), checkpoint: null };
}

/** Raise the item's level by one; charges grow by what the new level adds. */
export function upgradeItem(item) {
  if (item.level >= C.items.ITEM_MAX_LEVEL) return;
  const before = item.def.uses(item.level);
  item.level++;
  const after = item.def.uses(item.level);
  if (item.charges !== null && before !== null && after !== null) item.charges += after - before;
}

/** Rope reach at an item level. */
export function ropeLength(level) {
  return byLevel(C.items.ROPE_LENGTH_BY_LEVEL, level);
}

/** Placed platform width at an item level. */
export function placedPlatformWidth(level) {
  return byLevel(C.items.PLACED_PLATFORM_WIDTH_BY_LEVEL, level);
}
