/**
 * Debug perk menu (P, or the ✚ HUD button): give yourself any modifier, any
 * number of stacks (up to MODIFIER_MAX_STACK), or any item at any level, in
 * any mode. The game pauses
 * while it is open. Using it marks the run as debug: no best time / best depth
 * is recorded. Turn it off with debug.DEBUG_PERK_MENU.
 *
 * Click a card (or its +) to add a stack, − or right-click to remove one.
 * Items: pick a level to hold that item (replacing the current one).
 */
import { CONFIG as C } from '../config.js';
import { MODIFIERS, MODIFIER_BY_ID, rarityOf } from '../modifiers/definitions.js';
import { ITEMS, ITEM_BY_ID, itemRarity, newItem } from '../items/definitions.js';

const GROUPS = [
  ['ball', 'Ball'],
  ['movement', 'Movement'],
  ['jump', 'Jump'],
  ['death', 'Survival'],
];

export class PerkMenu {
  /**
   * @param {HTMLElement} parent
   * @param {{getGame: () => any, onChange?: () => void}} opts
   */
  constructor(parent, opts) {
    this.getGame = opts.getGame;
    this.onChange = opts.onChange;
    this.root = document.createElement('div');
    this.root.className = 'perk-menu';
    this.root.hidden = true;
    parent.appendChild(this.root);
    this.shownKey = null;

    this.root.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn) {
        if (e.target === this.root) this.close(); // click outside the panel
        return;
      }
      const { act, id } = btn.dataset;
      if (act === 'close') this.close();
      else if (act === 'clear') this.clear();
      else if (act === 'add') this.change(id, +1);
      else if (act === 'remove') this.change(id, -1);
      else if (act === 'item') this.setItem(id, Number(btn.dataset.level));
      else if (act === 'noitem') this.setItem(null);
    });
    this.root.addEventListener('contextmenu', (e) => {
      const card = e.target.closest('[data-id]');
      if (!card) return;
      e.preventDefault();
      this.change(card.dataset.id, -1);
    });
  }

  get open() {
    return !this.root.hidden;
  }

  toggle() {
    if (this.open) this.close();
    else {
      this.root.hidden = false;
      this.shownKey = null;
      this.render();
    }
  }

  close() {
    this.root.hidden = true;
  }

  /** Add (+1) or remove (-1) one stack of modifier `id`. */
  change(id, delta) {
    const game = this.getGame();
    const def = MODIFIER_BY_ID[id];
    if (!game || !def) return;
    const mods = game.player.modifiers;
    const have = mods.find((m) => m.def === def);
    const stacks = Math.max(0, Math.min(C.perks.MODIFIER_MAX_STACK, (have?.stacks ?? 0) + delta));
    if (stacks === (have?.stacks ?? 0)) return;
    if (have && stacks === 0) mods.splice(mods.indexOf(have), 1);
    else if (have) have.stacks = stacks;
    else mods.push({ def, stacks });
    game.mode.usedDebug = true; // not a fair run any more: no best recorded
    this.onChange?.();
    this.render();
  }

  /** Hold item `id` at `level` (fresh charges), or no item. */
  setItem(id, level = 1) {
    const game = this.getGame();
    if (!game) return;
    game.player.detachRope();
    game.player.item = id ? newItem(ITEM_BY_ID[id], level) : null;
    game.mode.usedDebug = true;
    this.onChange?.();
    this.render();
  }

  clear() {
    const game = this.getGame();
    if (!game || (!game.player.modifiers.length && !game.player.item)) return;
    game.player.modifiers.length = 0;
    game.player.detachRope();
    game.player.item = null;
    game.mode.usedDebug = true;
    this.onChange?.();
    this.render();
  }

  /** Rebuild when open and the owned modifiers changed (cheap key check). */
  render() {
    if (!this.open) return;
    const game = this.getGame();
    const owned = new Map((game?.player.modifiers ?? []).map((m) => [m.def.id, m.stacks]));
    const held = game?.player.item;
    const key = [...owned].join('|') + `|${held?.def.id}:${held?.level}:${held?.charges}`;
    if (key === this.shownKey) return;
    this.shownKey = key;
    const max = C.perks.MODIFIER_MAX_STACK;
    const colors = C.render.RARITY_COLORS;
    const card = (def) => {
      const n = owned.get(def.id) ?? 0;
      const rarity = rarityOf(def);
      return `
        <div class="pm-card${n ? ' owned' : ''}" data-id="${def.id}" style="--rarity:${colors[rarity] ?? '#fff'}">
          <button type="button" class="pm-main" data-act="add" data-id="${def.id}" ${n >= max ? 'disabled' : ''} title="Add a stack">
            <span class="pm-icon">${def.icon}</span>
            <span class="pm-name">${def.name}</span>
            <span class="pm-desc">${def.describe(Math.max(1, n))}</span>
          </button>
          <div class="pm-stacks">
            <button type="button" data-act="remove" data-id="${def.id}" ${n ? '' : 'disabled'} title="Remove a stack">−</button>
            <span>${n}/${max}</span>
            <button type="button" data-act="add" data-id="${def.id}" ${n >= max ? 'disabled' : ''} title="Add a stack">+</button>
          </div>
        </div>`;
    };
    this.root.innerHTML = `
      <div class="pm-panel">
        <div class="pm-head">
          <span class="pm-title">Perks (debug)</span>
          <span class="pm-note">Runs using this aren't recorded</span>
          <button type="button" class="pm-clear" data-act="clear">Remove all</button>
          <button type="button" class="pm-close" data-act="close" title="Close (P)">✕</button>
        </div>
        <div class="pm-group">Item (one at a time)</div>
        <div class="pm-grid">${ITEMS.map((def) => {
          const mine = held?.def === def;
          const levels = Array.from({ length: C.items.ITEM_MAX_LEVEL }, (_, i) => i + 1);
          return `
          <div class="pm-card${mine ? ' owned' : ''}" style="--rarity:${colors[itemRarity(def)] ?? '#fff'}">
            <div class="pm-main">
              <span class="pm-icon">${def.icon}</span>
              <span class="pm-name">${def.name}${mine ? ` · Lv ${held.level}${held.charges !== null ? ` · ×${held.charges}` : ''}` : ''}</span>
              <span class="pm-desc">${def.describe(mine ? held.level : 1)}</span>
            </div>
            <div class="pm-stacks">
              ${levels.map((l) => `<button type="button" class="pm-level" data-act="item" data-id="${def.id}" data-level="${l}" title="Hold ${def.name} at level ${l}">Lv${l}</button>`).join('')}
            </div>
          </div>`;
        }).join('')}</div>
        <div class="pm-stacks pm-noitem"><button type="button" class="pm-level" data-act="noitem" ${held ? '' : 'disabled'}>No item</button></div>
        ${GROUPS.map(
          ([g, label]) => `
          <div class="pm-group">${label}</div>
          <div class="pm-grid">${MODIFIERS.filter((m) => m.group === g).map(card).join('')}</div>`,
        ).join('')}
        <div class="pm-hint">Click or + to add a stack · − or right-click to remove · P / Esc to close</div>
      </div>`;
  }
}
