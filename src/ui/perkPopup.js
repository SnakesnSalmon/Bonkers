/**
 * Perk popup (Infinite mode): PERK_CHOICE_COUNT cards; pick with 1/2/3, a
 * click, or a tap. The game stays paused while it is open. Cards show the
 * rarity (border color + label), what the modifier does at the stack it would
 * reach, and how many stacks you already have.
 */
import { CONFIG as C } from '../config.js';

const RARITY_LABEL = { common: 'Common', rare: 'Rare', ultraRare: 'Ultra rare' };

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
        ${choices
          .map(
            (c, i) => `
          <button type="button" class="perk-card" data-i="${i}" style="--rarity:${colors[c.rarity] ?? '#fff'}">
            <span class="perk-key">${i + 1}</span>
            <span class="perk-icon">${c.def.icon}</span>
            <span class="perk-name">${c.def.name}</span>
            <span class="perk-rarity">${RARITY_LABEL[c.rarity] ?? c.rarity} · ${c.def.group}</span>
            <span class="perk-desc">${c.def.describe(c.stacks + 1)}</span>
            <span class="perk-owned">${c.stacks ? `Owned ×${c.stacks} → ×${c.stacks + 1}` : 'New'}</span>
          </button>`,
          )
          .join('')}
      </div>
      <div class="perk-hint">1 / 2 / 3, click or tap</div>
    `;
  }
}
