/**
 * On-screen touch controls (multi-touch): left, right, jump, item, plus
 * ability buttons (ground pound, air brake) that only appear once owned.
 *
 * Each pointer is tracked on its own, so you can hold a direction and jump at
 * the same time. Sliding a finger from one button to another switches
 * buttons (handy for left <-> right). Mouse pointers work too, for testing.
 * Sizes/opacity come from CONFIG.ui.
 */
import { CONFIG as C } from '../config.js';
import { InputSource } from './input.js';

const BUTTONS = [
  { action: 'left', label: '◀', group: 'move' },
  { action: 'right', label: '▶', group: 'move' },
  { action: 'item', label: 'ITEM', group: 'act', small: true },
  { action: 'jump', label: 'JUMP', group: 'act', big: true },
  // Ability buttons: hidden until the matching modifier is owned (Milestone 5).
  { action: 'down', label: '▼', group: 'ability', small: true, hidden: true },
  { action: 'brake', label: 'BRAKE', group: 'ability', small: true, hidden: true },
];

export class TouchSource extends InputSource {
  constructor(parent = document.body) {
    super();
    this.root = document.createElement('div');
    this.root.id = 'touch-controls';
    this.buttons = new Map();
    const groups = {};
    for (const name of ['move', 'ability', 'act']) {
      const g = document.createElement('div');
      g.className = `touch-group touch-${name}`;
      this.root.appendChild(g);
      groups[name] = g;
    }
    for (const b of BUTTONS) {
      const el = document.createElement('div');
      el.className = 'touch-btn' + (b.big ? ' big' : '') + (b.small ? ' small' : '');
      el.dataset.action = b.action;
      el.textContent = b.label;
      if (b.hidden) el.hidden = true;
      groups[b.group].appendChild(el);
      this.buttons.set(b.action, el);
    }
    parent.appendChild(this.root);

    /** pointerId -> action currently pressed by that pointer */
    this.pointers = new Map();
    this.root.addEventListener('pointerdown', (e) => this.onDown(e));
    window.addEventListener('pointermove', (e) => this.onMove(e));
    window.addEventListener('pointerup', (e) => this.onUp(e));
    window.addEventListener('pointercancel', (e) => this.onUp(e));
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());

    this.touchSeen = false;
    window.addEventListener(
      'touchstart',
      () => {
        this.touchSeen = true;
        this.updateVisibility();
      },
      { passive: true, capture: true },
    );
    this.applyLayout();
    this.updateVisibility();
  }

  /** Re-read sizes/opacity from config (called after live tuning). */
  applyLayout() {
    const s = this.root.style;
    s.setProperty('--btn-size', `${C.ui.TOUCH_BUTTON_SIZE}px`);
    s.setProperty('--btn-opacity', String(C.ui.TOUCH_BUTTON_OPACITY));
    s.setProperty('--btn-margin', `${C.ui.TOUCH_BUTTON_MARGIN}px`);
    s.setProperty('--btn-gap', `${C.ui.TOUCH_BUTTON_GAP}px`);
    this.updateVisibility();
  }

  updateVisibility() {
    const mode = C.ui.TOUCH_CONTROLS;
    const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    const show = mode === 'always' || (mode === 'auto' && (coarse || this.touchSeen));
    this.root.classList.toggle('visible', show);
    document.body.classList.toggle('touch-ui', show);
  }

  /** Show/hide a button (ability buttons appear only when owned). */
  setButtonVisible(action, visible) {
    const el = this.buttons.get(action);
    if (el) el.hidden = !visible;
  }

  /** Dim a button that currently does nothing (e.g. item with no item held). */
  setButtonEnabled(action, enabled) {
    this.buttons.get(action)?.classList.toggle('disabled', !enabled);
  }

  actionAt(x, y) {
    const el = document.elementFromPoint(x, y);
    const btn = el?.closest?.('.touch-btn');
    return btn && this.root.contains(btn) && !btn.hidden ? btn.dataset.action : null;
  }

  setPointerAction(pointerId, action) {
    const prev = this.pointers.get(pointerId) ?? null;
    if (prev === action) return;
    if (prev) {
      this.release(prev, pointerId);
      this.buttons.get(prev)?.classList.remove('pressed');
    }
    if (action) {
      this.pointers.set(pointerId, action);
      this.press(action, pointerId);
      this.buttons.get(action)?.classList.add('pressed');
    } else {
      this.pointers.delete(pointerId);
    }
  }

  onDown(e) {
    const action = this.actionAt(e.clientX, e.clientY);
    if (!action) return;
    e.preventDefault();
    this.setPointerAction(e.pointerId, action);
  }

  onMove(e) {
    if (!this.pointers.has(e.pointerId)) return;
    this.setPointerAction(e.pointerId, this.actionAt(e.clientX, e.clientY));
  }

  onUp(e) {
    if (this.pointers.has(e.pointerId)) this.setPointerAction(e.pointerId, null);
  }

  releaseAll() {
    super.releaseAll();
    for (const el of this.buttons.values()) el.classList.remove('pressed');
    this.pointers.clear();
  }
}
