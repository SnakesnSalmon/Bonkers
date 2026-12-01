/**
 * Perk popup (Infinite mode): PERK_CHOICE_COUNT cards; pick with 1/2/3, a
 * click, or a tap. The game stays paused while it is open. Cards show the
 * rarity (border color + label), what the modifier does at the stack it would
 * reach, and how many stacks you already have.
 */
import { CONFIG as C } from '../config.js';

const RARITY_LABEL = { common: 'Common', rare: 'Rare', ultraRare: 'Ultra rare' };

/** One card: a modifier, a new item (warns if it replaces the held one) or an item upgrade. */
function card(c, i, colors) {
  const rarity = `${RARITY_LABEL[c.rarity] ?? c.rarity}`;
  let icon, name, tag, desc, foot, warn = '';
  if (c.category === 'modifier') {
    icon = c.def.icon;
    name = c.def.name;
    tag = `${rarity} · ${c.def.group}`;
    desc = c.def.describe(c.stacks + 1);
    foot = c.stacks ? `Owned ×${c.stacks} → ×${c.stacks + 1}` : 'New';
  } else if (c.category === 'item') {
    icon = c.item.icon;
    name = c.item.name;
    tag = `Item · Lv 1`;
    desc = c.item.describe(1);
    foot = 'E / Shift to use';
    if (c.replaces) warn = `<span class="perk-warn">Replaces your ${c.replaces.def.name} Lv ${c.replaces.level} (upgrades lost)</span>`;
  } else {
    icon = c.item.icon;
    name = `${c.item.name} Lv ${c.level}`;
    tag = 'Item upgrade';
    desc = c.item.describe(c.level);
    foot = `Lv ${c.level - 1} → Lv ${c.level}`;
  }
  return `
    <button type="button" class="perk-card perk-${c.category}${c.assist ? ' perk-assist' : ''}" data-i="${i}" style="--rarity:${colors[c.rarity] ?? '#fff'}">
      <span class="perk-key">${i + 1}</span>
      <span class="perk-icon">${icon}</span>
      <span class="perk-name">${name}</span>
      <span class="perk-rarity">${tag}</span>
      <span class="perk-desc">${desc}</span>
      ${warn}
      ${c.assist ? '<span class="perk-assist-tag">Clears what lies ahead</span>' : ''}
      <span class="perk-owned">${foot}</span>
    </button>`;
}

export class PerkPopup {
  /** @param {(index:number)=>void} onPick */
  constructor(parent, onPick) {
    this.onPick = onPick;
    this.root = document.createElement('div');
    this.root.className = 'perk-popup';
    this.root.hidden = true;
    parent.appendChild(this.root);
    this.shownFor = null;
    window.addEventListener('keydown', (e) => {
      if (this.root.hidden) return;
      const i = ['Digit1', 'Digit2', 'Digit3', 'Numpad1', 'Numpad2', 'Numpad3'].indexOf(e.code) % 3;
      if (i >= 0 && i < (this.shownFor?.length ?? 0)) {
        e.preventDefault();
        this.onPick(i);
      }
    });
    this.root.addEventListener('click', (e) => {
      const card = e.target.closest('[data-i]');
      if (card) this.onPick(Number(card.dataset.i));
    });
  }

  /** Show `choices` (or hide when null). Rebuilds only when the choices change. */
  update(choices, depth) {
    if (choices === this.shownFor) return;
    this.shownFor = choices;
    this.root.hidden = !choices;
    if (!choices) return;
    const colors = C.render.RARITY_COLORS;
    this.root.innerHTML = `
      <div class="perk-title">Depth ${Math.floor(depth)}: choose a perk</div>
      <div class="perk-cards">
        ${choices.map((c, i) => card(c, i, colors)).join('')}
      </div>
      <div class="perk-hint">1 / 2 / 3, click or tap</div>
    `;
  }
}
