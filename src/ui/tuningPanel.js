/**
 * Live tuning panel (toggle with ` or the ⚙ button). Edits CONFIG in place.
 * Movement/physics values apply immediately; generation values apply when
 * you press "Regenerate stage" (same seed, current values). Nothing is saved:
 * use "Copy changes" and paste the values into src/config.js to keep them.
 *
 * Editable: numbers, booleans, strings, and [min, max]-style number lists
 * (typed as "4, 8").
 */
import { CONFIG as C, CONFIG_DEFAULTS as D } from '../config.js';

/** Panel sections: a label, the live object, and its defaults. */
const SECTIONS = [
  ['ball', C.ball, D.ball],
  ['movement', C.movement, D.movement],
  ['jump', C.jump, D.jump],
  ['death', C.death, D.death],
  ['paths (regenerate)', C.paths, D.paths],
  ['shortcuts (regenerate)', C.shortcuts, D.shortcuts],
  ['profile: normal (regenerate)', C.difficulty.PROFILES.normal, D.difficulty.PROFILES.normal, 'difficulty.PROFILES.normal'],
  ['profile: hard (regenerate)', C.difficulty.PROFILES.hard, D.difficulty.PROFILES.hard, 'difficulty.PROFILES.hard'],
  ['difficulty (regenerate)', C.difficulty, D.difficulty, 'difficulty'],
  ['platforms (regenerate)', C.platforms, D.platforms],
  ['generation (regenerate)', C.generation, D.generation],
  ['world', C.world, D.world],
  ['audio', C.audio, D.audio],
  ['camera', C.camera, D.camera],
  ['ui', C.ui, D.ui],
  ['debug', C.debug, D.debug],
];
/** Keys with a fixed set of values. */
const ENUMS = { TOUCH_CONTROLS: ['auto', 'always', 'never'] };

const isNumList = (v) => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'number');
const same = (a, b) => (Array.isArray(a) ? JSON.stringify(a) === JSON.stringify(b) : a === b);

export class TuningPanel {
  /** @param {{onChange?: (obj: object, key: string) => void, onRegenerate?: () => void}} opts */
  constructor(parent, opts = {}) {
    this.onChange = opts.onChange ?? (() => {});
    this.onRegenerate = opts.onRegenerate ?? null;
    this.root = document.createElement('div');
    this.root.id = 'tuning';
    this.root.hidden = true;
    this.root.innerHTML = `
      <div class="tuning-head">
        <strong>Tuning <span class="tuning-count"></span></strong>
        <div>
          ${this.onRegenerate ? '<button type="button" data-cmd="regen" title="Rebuild this seed with the current values">Regenerate stage</button>' : ''}
          <button type="button" data-cmd="copy">Copy changes</button>
          <button type="button" data-cmd="reset">Reset</button>
          <button type="button" data-cmd="close" aria-label="Close">✕</button>
        </div>
      </div>
      <p class="tuning-note">Live edits to config.js values. Sections marked (regenerate) apply on "Regenerate stage". Not saved; copy changes into src/config.js to keep them.</p>
      <div class="tuning-body"></div>
      <textarea class="tuning-out" readonly hidden></textarea>
    `;
    parent.appendChild(this.root);
    this.body = this.root.querySelector('.tuning-body');
    this.countEl = this.root.querySelector('.tuning-count');
    this.out = this.root.querySelector('.tuning-out');
    this.inputs = [];
    this.build();
    this.root.addEventListener('click', (e) => {
      const cmd = e.target?.dataset?.cmd;
      if (cmd === 'close') this.toggle(false);
      if (cmd === 'reset') this.resetAll();
      if (cmd === 'copy') this.copyChanges();
      if (cmd === 'regen') this.onRegenerate?.();
    });
    // Keep game keys (Space, arrows...) from reaching the game while editing.
    this.root.addEventListener('keydown', (e) => e.stopPropagation());
  }

  toggle(force) {
    this.root.hidden = force === undefined ? !this.root.hidden : !force;
  }

  build() {
    for (const [label, obj, defs, path] of SECTIONS) {
      const group = document.createElement('fieldset');
      group.innerHTML = `<legend>${label}</legend>`;
      let rows = 0;
      for (const key of Object.keys(obj)) {
        const desc = Object.getOwnPropertyDescriptor(obj, key);
        if (desc.get) continue; // derived values (BALL_DIAMETER)
        const value = obj[key];
        let type = typeof value;
        if (isNumList(value)) type = 'list';
        else if (type !== 'number' && type !== 'boolean' && type !== 'string') continue;
        const row = document.createElement('label');
        row.className = 'tuning-row';
        row.innerHTML = `<span title="${key}">${key}</span>`;
        let input;
        if (ENUMS[key]) {
          input = document.createElement('select');
          for (const v of ENUMS[key]) input.add(new Option(v, v));
        } else {
          input = document.createElement('input');
          input.type = type === 'number' ? 'number' : type === 'boolean' ? 'checkbox' : 'text';
          if (type === 'number') input.step = 'any';
        }
        const item = { obj, defs, key, type, input, row, path: path ?? label.split(' ')[0] };
        input.addEventListener('change', () => this.commit(item));
        row.appendChild(input);
        group.appendChild(row);
        this.inputs.push(item);
        rows++;
      }
      if (rows) this.body.appendChild(group);
    }
    this.refresh();
  }

  commit(item) {
    const { obj, key, type, input } = item;
    let value;
    if (type === 'number') {
      value = Number(input.value);
      if (!Number.isFinite(value)) return this.refresh();
    } else if (type === 'list') {
      value = input.value.split(',').map((s) => Number(s.trim()));
      if (value.length !== obj[key].length || !value.every(Number.isFinite)) return this.refresh();
    } else if (type === 'boolean') {
      value = input.checked;
    } else {
      value = input.value;
    }
    obj[key] = value;
    this.onChange(obj, key);
    this.refresh();
  }

  display(item) {
    const v = item.obj[item.key];
    return item.type === 'list' ? v.join(', ') : String(v);
  }

  refresh() {
    let changed = 0;
    for (const item of this.inputs) {
      const { obj, defs, key, type, input, row } = item;
      if (type === 'boolean') input.checked = obj[key];
      else if (document.activeElement !== input) input.value = this.display(item);
      const isChanged = !same(obj[key], defs[key]);
      row.classList.toggle('changed', isChanged);
      if (isChanged) changed++;
    }
    this.countEl.textContent = changed ? `(${changed} changed)` : '';
  }

  changes() {
    const out = {};
    for (const { obj, defs, key, path } of this.inputs) {
      if (!same(obj[key], defs[key])) (out[path] ??= {})[key] = obj[key];
    }
    return out;
  }

  resetAll() {
    for (const { obj, defs, key } of this.inputs) {
      if (!same(obj[key], defs[key])) {
        obj[key] = Array.isArray(defs[key]) ? defs[key].slice() : defs[key];
        this.onChange(obj, key);
      }
    }
    this.out.hidden = true;
    this.refresh();
  }

  async copyChanges() {
    const text = JSON.stringify(this.changes(), null, 2);
    this.out.value = text;
    this.out.hidden = false;
    this.out.select();
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Clipboard may be unavailable (http, permissions); the textarea shows the text to copy by hand.
    }
  }
}
