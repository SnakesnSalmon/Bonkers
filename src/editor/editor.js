/**
 * Level editor (Milestone 10b): view and input. Mouse and keyboard first.
 *
 * View: pan (middle mouse, or Space + drag), zoom (wheel, around the cursor).
 * The stage is drawn with its wrap edges; a faint copy of each platform shows
 * where it continues across the wrap.
 *
 * Tools (keys):
 *   V Select    click / Shift+click / box-drag to select; drag to move; the
 *               round handle rotates (EDITOR_ANGLE_SNAP steps with snapping or
 *               Shift), corner handles scale. With one platform selected its
 *               corners show: drag them, double-click an edge to add one, Delete
 *               removes the clicked corner. The start ball and the goal bar can
 *               be dragged (goal ends resize it).
 *   D Draw      click corners; click the first one or press Enter to close;
 *               Backspace removes the last; Esc cancels.
 *   B Preset    click to place the chosen generator primitive.
 *   S Start / F Goal   click to place (there's exactly one of each).
 *   P Play      test the level now (Shift+P: from the cursor); Esc comes back.
 * Also: N snap to grid, Ctrl+Z / Ctrl+Y undo / redo, Ctrl+C / Ctrl+V / Ctrl+D
 * copy / paste / duplicate, Delete, M combine, Ctrl+A select all, arrows nudge.
 *
 * The working level autosaves to this device every EDITOR_AUTOSAVE_INTERVAL
 * seconds (wrapped in try/catch).
 */
import { CONFIG as C } from '../config.js';
import { load, save } from '../core/storage.js';
import { LevelError, RULES, changedRules, parseLevel, sanitizeRules, stageWidthOk, clampStageWidth } from '../level/format.js';
import { decodeLevelCode, encodeLevelCode, levelFileName, levelLink } from '../level/share.js';
import { seedLevel } from '../level/seedLevel.js';
import { MODIFIERS } from '../modifiers/definitions.js';
import { ITEMS } from '../items/definitions.js';
import { afterSignInLink, openPublish, rememberClear } from './publish.js';
import { EditorDoc, PRESETS, geometryWarnings, newLevel, polyBounds, selectionCenter, snapTo } from './model.js';

const DEG = Math.PI / 180;
const HANDLE = 7; // px: grab radius of handles
const TOOL_KEYS = { KeyV: 'select', KeyD: 'draw', KeyB: 'preset', KeyS: 'start', KeyF: 'goal' };
const TOOL_HINTS = {
  select: 'Click to select (Shift adds) · drag to move · box-drag to select several · double-click an edge to add a corner',
  draw: 'Click to add corners · click the first corner or press Enter to close · Backspace undoes a corner · Esc cancels',
  preset: 'Click to place the preset shape',
  start: 'Click to put the start there',
  goal: 'Click to put the goal there',
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** The draft being edited, from this device (or a fresh level). */
function loadDraft() {
  const raw = load('editorDraft', null);
  if (!raw) return newLevel();
  try {
    return parseLevel(raw).level;
  } catch {
    return newLevel();
  }
}

export class LevelEditor {
  /** @param {{onMenu: () => void}} opts */
  constructor(canvas, uiRoot, opts) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.opts = opts;
    this.doc = new EditorDoc(loadDraft());
    this.localId = load('editorDraftId', null); // the My levels entry being edited (null = not saved there)
    this.tool = 'select';
    this.preset = 'block';
    this.presetSeed = 1;
    this.snap = true;
    this.showTrail = true; // the last test play's path (H)
    this.testTrail = null;
    this.selection = new Set();
    this.vertex = null; // selected corner {p, i}
    this.drawPts = [];
    this.drag = null;
    this.clipboard = [];
    this.pasteCount = 0;
    this.mouse = { x: 0, y: 0, sx: 0, sy: 0 };
    this.space = false;
    this.savedVersion = this.doc.version;
    this.buildUi(uiRoot);
    this.resize();
    this.fitView();
    this.bind();
    this.autosave = setInterval(() => this.saveDraft(), C.editor.EDITOR_AUTOSAVE_INTERVAL * 1000);
    this.dirty = true;
    const loop = () => {
      if (this.dirty) this.draw();
      this.dirty = false;
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    // ?editor&open=<My levels id>: a level page's "Edit in the editor" (10e).
    const openId = new URLSearchParams(location.search).get('open');
    if (openId) {
      history.replaceState(null, '', `${location.pathname}?editor`);
      this.openFromMyLevels(openId);
    }
    // ?editor&seed=<seed>[&daily=1]: a stage's "Open in editor" (10g).
    const seed = new URLSearchParams(location.search).get('seed');
    if (seed && !openId) {
      const daily = new URLSearchParams(location.search).get('daily') === '1';
      history.replaceState(null, '', `${location.pathname}?editor`);
      setTimeout(() => this.openSeed(seed, { daily, keepDraft: true }), 0); // after the first paint
    }
  }

  /**
   * Keep the current draft in My levels (before opening another level) if it isn't saved there.
   * @returns {boolean} whether it was kept just now (a toast says so unless quiet)
   */
  keepDraft(quiet = false) {
    const saved = this.localId && JSON.stringify(this.myLevels()[this.localId]?.level) === JSON.stringify(this.level);
    const blank = JSON.stringify(this.level) === JSON.stringify(newLevel());
    const kept = !saved && !blank && this.saveToMyLevels(true);
    if (kept && !quiet) this.toast('Your previous draft was kept in My levels', 3);
    return kept;
  }

  /** Open a My levels entry, first keeping the current draft in My levels if it isn't saved there. */
  openFromMyLevels(id) {
    const entry = this.myLevels()[id];
    if (!entry || id === this.localId) return;
    this.keepDraft();
    this.openLevel(entry.level, id);
  }

  /**
   * Open a seed's generated stage as a new, editable level ("Seed <seed> (edited)").
   * @returns {boolean} whether it opened (failures are shown as a toast)
   */
  openSeed(seed, { daily = false, keepDraft = false } = {}) {
    let res;
    try {
      res = seedLevel(seed, { daily });
    } catch (err) {
      this.toast(err instanceof LevelError ? err.message : `Couldn't make that stage: ${err.message}`, 4);
      return false;
    }
    const kept = keepDraft && this.keepDraft(true);
    this.openLevel(res.level);
    this.toast(`Opened seed ${res.level.sourceSeed}${kept ? ' (your previous draft is in My levels)' : ': Save keeps it in My levels'}`, 4);
    return true;
  }

  get level() {
    return this.doc.level;
  }

  // --- Setup -----------------------------------------------------------------

  buildUi(uiRoot) {
    const surfaces = Object.keys(C.platforms.SURFACE_TYPES);
    this.ui = document.createElement('div');
    this.ui.id = 'editor-ui';
    this.ui.innerHTML = `
      <div class="ed-top">
        <button type="button" data-act="menu" title="Main menu">☰</button>
        <input name="levelName" maxlength="${C.editor.LEVEL_NAME_MAX_LENGTH}" spellcheck="false" autocomplete="off" />
        <button type="button" data-act="undo" title="Undo (Ctrl+Z)">↶</button>
        <button type="button" data-act="redo" title="Redo (Ctrl+Y)">↷</button>
        <button type="button" data-act="play" class="ed-play" title="Play (P) · Shift+click or Shift+P: from the cursor">▶ Play</button>
        <button type="button" data-act="save" title="Save to My levels">Save</button>
        <button type="button" data-act="mylevels" title="Your saved levels">My levels</button>
        <button type="button" data-act="share" title="Share code, link, .json; import">Share</button>
        <button type="button" data-act="publish" title="Publish online (needs a clear in test play)">Publish</button>
        <button type="button" data-act="new" title="Start a new level">New</button>
        <span class="ed-saved"></span>
      </div>
      <div class="ed-tools">
        <button type="button" data-tool="select" title="Select (V)">⬚<small>V</small></button>
        <button type="button" data-tool="draw" title="Draw polygon (D)">✎<small>D</small></button>
        <button type="button" data-tool="preset" title="Preset shape (B)">◆<small>B</small></button>
        <select name="preset" title="Preset shape">${PRESETS.map((p) => `<option value="${p}">${p}</option>`).join('')}</select>
        <button type="button" data-tool="start" title="Start point (S)">●<small>S</small></button>
        <button type="button" data-tool="goal" title="Goal (F)">⚑<small>F</small></button>
        <label class="ed-snap" title="Snap to grid (N)"><input type="checkbox" name="snap" checked /> Snap</label>
        <label class="ed-snap" title="Show where the ball went in the last test play (H)"><input type="checkbox" name="trail" checked /> Test path</label>
      </div>
      <div class="ed-panel">
        <section class="ed-sel">
          <h3>Selection <span class="ed-count"></span></h3>
          <label>Surface <select name="surface">${surfaces.map((s) => `<option value="${s}">${s}</option>`).join('')}</select></label>
          <div class="ed-row">
            <button type="button" data-act="copy" title="Ctrl+C">Copy</button>
            <button type="button" data-act="paste" title="Ctrl+V">Paste</button>
            <button type="button" data-act="duplicate" title="Ctrl+D">Duplicate</button>
          </div>
          <div class="ed-row">
            <button type="button" data-act="combine" title="Merge overlapping platforms (M)">Combine</button>
            <button type="button" data-act="delete" title="Delete">Delete</button>
          </div>
        </section>
        <section>
          <h3>Stage</h3>
          <label>Width <input name="stageWidth" type="number" step="1" /></label>
          <label>Height <input name="stageHeight" type="number" step="10" min="10" max="${C.editor.EDITOR_MAX_STAGE_HEIGHT}" /></label>
          <small class="ed-dim">Width: ${C.levelRules.RULE_STAGE_WIDTH_RANGE[0]}–${C.levelRules.RULE_STAGE_WIDTH_RANGE[1]} (or ${C.world.STAGE_WIDTH})</small>
        </section>
        ${this.rulesHtml()}
        <section>
          <h3>Warnings <span class="ed-wcount"></span></h3>
          <ul class="ed-warnings"></ul>
        </section>
      </div>
      <div class="ed-status"><span class="ed-hint"></span><span class="ed-pos"></span></div>
      <div class="ed-toast" hidden></div>
      <div class="ed-mobile" hidden>The editor works best on a computer (mouse and keyboard).</div>`;
    uiRoot.appendChild(this.ui);
    const $ = (s) => this.ui.querySelector(s);
    this.$ = $;
    if (matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches) $('.ed-mobile').hidden = false;
    $('input[name=levelName]').addEventListener('change', (e) => this.doc.change((lv) => (lv.name = e.target.value.trim() || 'Untitled level')) && this.changed());
    $('input[name=snap]').addEventListener('change', (e) => (this.snap = e.target.checked));
    $('input[name=trail]').addEventListener('change', (e) => {
      this.showTrail = e.target.checked;
      this.dirty = true;
    });
    $('select[name=preset]').addEventListener('change', (e) => {
      this.preset = e.target.value;
      this.setTool('preset');
    });
    $('select[name=surface]').addEventListener('change', (e) => this.doc.change((lv) => this.selected().forEach((i) => (lv.platforms[i].surfaceType = e.target.value))) && this.changed());
    $('input[name=stageWidth]').addEventListener('change', (e) => {
      const w = clampStageWidth(Number(e.target.value));
      if (!stageWidthOk(Number(e.target.value))) this.toast(`Stage width set to ${w}`);
      this.doc.change((lv) => {
        lv.stageWidth = w;
        lv.goal.width = Math.min(lv.goal.width, w);
      });
      this.changed();
    });
    $('input[name=stageHeight]').addEventListener('change', (e) => {
      const h = Math.max(10, Math.min(C.editor.EDITOR_MAX_STAGE_HEIGHT, Number(e.target.value) || 10));
      this.doc.change((lv) => (lv.stageHeight = h));
      this.changed();
    });
    this.ui.addEventListener('change', (e) => {
      if (e.target.dataset?.rule) this.onRuleInput(e.target);
    });
    this.ui.addEventListener('click', (e) => {
      const unmod = e.target.closest('[data-unmod]')?.dataset.unmod;
      if (unmod) this.removeStartingModifier(unmod);
      if (e.target.closest('[data-act=play]') && e.shiftKey) {
        this.startTest(true);
        return;
      }
      const tool = e.target.closest('[data-tool]')?.dataset.tool;
      if (tool) this.setTool(tool);
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act) this.action(act);
      const w = e.target.closest('[data-warn]');
      if (w && w.dataset.warn !== '-1') {
        this.selection = new Set([Number(w.dataset.warn)]);
        this.vertex = null;
        this.focusOn(Number(w.dataset.warn));
        this.changed(false);
      }
    });
    this.setTool('select');
    this.syncPanel();
  }

  bind() {
    const c = this.canvas;
    window.addEventListener('resize', () => this.resize());
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('pointerdown', (e) => this.onDown(e));
    c.addEventListener('pointermove', (e) => this.onMove(e));
    c.addEventListener('pointerup', (e) => this.onUp(e));
    c.addEventListener('pointercancel', (e) => this.onUp(e));
    c.addEventListener('dblclick', (e) => this.onDouble(e));
    c.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    window.addEventListener('keydown', (e) => this.onKey(e, true));
    window.addEventListener('keyup', (e) => this.onKey(e, false));
    window.addEventListener('beforeunload', () => this.saveDraft());
    // Test play ended (Esc in the game frame).
    window.addEventListener('message', (e) => {
      if (e.origin !== location.origin) return;
      if (e.data?.type === 'bonkers-test-trail') this.setTrail(e.data.runs);
      if (e.data?.type === 'bonkers-test-exit') this.endTest();
      if (e.data?.type === 'bonkers-test-clear') rememberClear(this, e.data);
    });
    afterSignInLink(this);
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    this.dpr = dpr;
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h}px`;
    this.dirty = true;
  }

  /** Whole stage width in view, the start near the top. */
  fitView() {
    const W = this.level.stageWidth;
    this.ppu = Math.max(2, Math.min(60, (this.w - 340) / (W + 10)));
    this.view = { x: W / 2 + 140 / this.ppu, y: this.level.start.y - this.h / 2 / this.ppu + 12 };
  }

  // --- Coordinates -----------------------------------------------------------

  /** Pointer position on the canvas (CSS px), from page coordinates. */
  at(e) {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  toWorld(sx, sy) {
    return { x: this.view.x + (sx - this.w / 2) / this.ppu, y: this.view.y - (sy - this.h / 2) / this.ppu };
  }

  toScreen(x, y) {
    return { x: this.w / 2 + (x - this.view.x) * this.ppu, y: this.h / 2 - (y - this.view.y) * this.ppu };
  }

  snapped(p) {
    const g = C.editor.EDITOR_GRID_SIZE;
    return this.snap ? { x: snapTo(p.x, g), y: snapTo(p.y, g) } : p;
  }

  // --- Selection helpers --------------------------------------------------------

  selected() {
    return [...this.selection].filter((i) => i < this.level.platforms.length).sort((a, b) => a - b);
  }

  /** Screen positions of the selection's handles (rotate + 4 corners). */
  handles() {
    const sel = this.selected();
    if (!sel.length) return null;
    const { bounds: b, x, y } = selectionCenter(this.level, sel);
    const tl = this.toScreen(b.minX, b.maxY);
    const br = this.toScreen(b.maxX, b.minY);
    return {
      center: { x, y },
      rotate: { x: (tl.x + br.x) / 2, y: tl.y - 26 },
      corners: [
        { x: tl.x - 6, y: tl.y - 6 },
        { x: br.x + 6, y: tl.y - 6 },
        { x: br.x + 6, y: br.y + 6 },
        { x: tl.x - 6, y: br.y + 6 },
      ],
      box: { x0: tl.x - 6, y0: tl.y - 6, x1: br.x + 6, y1: br.y + 6 },
    };
  }

  focusOn(i) {
    const b = polyBounds(this.level.platforms[i].points);
    this.view.x = (b.minX + b.maxX) / 2 + 140 / this.ppu;
    this.view.y = (b.minY + b.maxY) / 2;
  }

  // --- Changes -------------------------------------------------------------------

  /** After any change: recheck warnings, refresh the panel, redraw. */
  changed(recheck = true) {
    if (recheck) this.warnings = geometryWarnings(this.level);
    this.syncPanel();
    this.dirty = true;
  }

  syncPanel() {
    const $ = this.$;
    const lv = this.level;
    const sel = this.selected();
    const name = $('input[name=levelName]');
    if (document.activeElement !== name) name.value = lv.name;
    const sw = $('input[name=stageWidth]');
    if (document.activeElement !== sw) sw.value = lv.stageWidth;
    const sh = $('input[name=stageHeight]');
    if (document.activeElement !== sh) sh.value = lv.stageHeight;
    $('.ed-count').textContent = sel.length ? `(${sel.length})` : '';
    $('.ed-sel').classList.toggle('empty', !sel.length);
    if (sel.length) $('select[name=surface]').value = lv.platforms[sel[0]].surfaceType;
    this.warnings ??= geometryWarnings(lv);
    const list = this.warnings;
    $('.ed-wcount').textContent = list.length ? `(${list.length})` : '';
    $('.ed-warnings').innerHTML = list.length
      ? list.map((w) => `<li data-warn="${w.platform}" class="${w.blocking ? 'bad' : 'warn'}">${w.platform >= 0 ? `Platform ${w.platform + 1} ` : ''}${esc(w.message)}</li>`).join('')
      : '<li class="ok">No problems found</li>';
    $('[data-act=undo]').disabled = !this.doc.undoStack.length;
    $('[data-act=redo]').disabled = !this.doc.redoStack.length;
    $('.ed-saved').textContent = this.doc.version === this.savedVersion ? 'Draft saved on this device' : 'Unsaved changes';
    this.syncRules();
  }

  saveDraft() {
    if (this.doc.version === this.savedVersion) return;
    if (save('editorDraft', this.level)) {
      this.savedVersion = this.doc.version;
      this.syncPanel();
    }
  }

  toast(text) {
    const el = this.$('.ed-toast');
    el.textContent = text;
    el.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => (el.hidden = true), 2200);
  }

  setTool(tool) {
    if (this.tool === 'draw' && tool !== 'draw') this.drawPts = [];
    this.tool = tool;
    for (const b of this.ui.querySelectorAll('[data-tool]')) b.classList.toggle('on', b.dataset.tool === tool);
    this.$('.ed-hint').textContent = TOOL_HINTS[tool];
    this.canvas.style.cursor = tool === 'select' ? 'default' : 'crosshair';
    this.dirty = true;
  }

  action(act) {
    const doc = this.doc;
    const sel = this.selected();
    switch (act) {
      case 'menu':
        this.saveDraft();
        this.opts.onMenu();
        break;
      case 'undo':
        if (doc.undo()) this.afterHistory();
        break;
      case 'redo':
        if (doc.redo()) this.afterHistory();
        break;
      case 'play':
        this.startTest(false);
        break;
      case 'save':
        this.saveToMyLevels();
        break;
      case 'mylevels':
        this.openMyLevels();
        break;
      case 'share':
        this.openShare();
        break;
      case 'publish':
        openPublish(this);
        break;
      case 'resetRules':
        doc.change((lv) => (lv.rules = {}));
        this.changed();
        break;
      case 'new':
        this.openNew();
        break;
      case 'copy':
        if (sel.length) {
          this.clipboard = sel.map((i) => JSON.parse(JSON.stringify(this.level.platforms[i])));
          this.pasteCount = 0;
          this.toast(`Copied ${sel.length} platform${sel.length > 1 ? 's' : ''}`);
        }
        break;
      case 'paste':
        if (this.clipboard.length) {
          const k = ++this.pasteCount;
          let added = [];
          doc.change(() => (added = doc.paste(this.clipboard, 2 * k, -2 * k)));
          this.selection = new Set(added);
          this.changed();
        }
        break;
      case 'duplicate':
        if (sel.length) {
          let added = [];
          doc.change(() => (added = doc.paste(sel.map((i) => this.level.platforms[i]), 2, -2)));
          this.selection = new Set(added);
          this.changed();
        }
        break;
      case 'delete':
        if (this.vertex && sel.length === 1) {
          const { p, i } = this.vertex;
          if (doc.change(() => doc.removeVertex(p, i))) this.vertex = null;
          else this.toast('A platform needs at least 3 corners');
        } else if (sel.length) {
          doc.change(() => doc.removePlatforms(sel));
          this.selection.clear();
        }
        this.vertex = null;
        this.changed();
        break;
      case 'combine': {
        if (sel.length < 2) {
          this.toast('Select two or more overlapping platforms to combine');
          break;
        }
        let at = -1;
        doc.change(() => (at = doc.combine(sel)));
        if (at < 0) this.toast("Those platforms don't overlap: nothing to combine");
        else this.selection = new Set([at]);
        this.changed();
        break;
      }
      default:
    }
  }

  afterHistory() {
    this.selection = new Set(this.selected());
    this.vertex = null;
    this.changed();
  }


  // --- Rules panel (10c) -----------------------------------------------------------

  /** The per-level rules inputs (blank = the game's default). */
  rulesHtml() {
    const num = (key, step, unit = '') => {
      const r = RULES[key];
      const [lo, hi] = r.range();
      return `<label title="${r.label}: ${lo}–${hi}${unit}; blank = the game's ${r.base()}">${r.label}<input data-rule="${key}" type="number" step="${step}" min="${lo}" max="${hi}" placeholder="${r.base()}" /></label>`;
    };
    return `
      <section class="ed-rules">
        <h3>Rules <span class="ed-rcount"></span></h3>
        ${num('gravity', 1)}
        ${num('deathImpactSpeed', 1)}
        ${num('controlSpeedCap', 1)}
        ${num('groundAcceleration', 1)}
        ${num('airControlMultiplier', 0.05)}
        ${num('jumpMaxVelocity', 0.5)}
        ${num('timeLimit', 5, ' s (0 = none)')}
        <label>Wrap-around <select data-rule="wrapAround"><option value="">on</option><option value="off">off (walls)</option></select></label>
        <label>Starting item <select data-rule="startingItem"><option value="">none</option>${ITEMS.map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('')}</select></label>
        <label>Item level <select data-rule="startingItemLevel">${Array.from({ length: C.items.ITEM_MAX_LEVEL }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('')}</select></label>
        <div class="ed-mods"></div>
        <label>Add modifier <select data-rule="addModifier"><option value="">…</option>${MODIFIERS.map((m) => `<option value="${m.id}">${m.icon} ${esc(m.name)}</option>`).join('')}</select></label>
        <button type="button" data-act="resetRules">Reset rules to defaults</button>
      </section>`;
  }

  /** A rules input changed: rebuild the rules (clamped by the loader's rules). */
  onRuleInput(el) {
    const key = el.dataset.rule;
    const rules = JSON.parse(JSON.stringify(this.level.rules ?? {}));
    if (key === 'wrapAround') {
      if (el.value === 'off') rules.wrapAround = false;
      else delete rules.wrapAround;
    } else if (key === 'startingItem') {
      if (el.value) rules.startingItem = { id: el.value, level: Number(this.$('[data-rule=startingItemLevel]').value) || 1 };
      else delete rules.startingItem;
    } else if (key === 'startingItemLevel') {
      if (rules.startingItem) rules.startingItem.level = Number(el.value);
    } else if (key === 'addModifier') {
      if (!el.value) return;
      const list = rules.startingModifiers ?? [];
      const have = list.find((m) => m.id === el.value);
      if (have) have.stacks++;
      else list.push({ id: el.value, stacks: 1 });
      rules.startingModifiers = list;
      el.value = '';
    } else if (RULES[key]?.range) {
      if (el.value === '') delete rules[key];
      else rules[key] = Number(el.value);
    }
    this.doc.change((lv) => (lv.rules = sanitizeRules(rules)));
    this.changed();
  }

  removeStartingModifier(id) {
    this.doc.change((lv) => {
      const list = (lv.rules.startingModifiers ?? []).filter((m) => m.id !== id);
      lv.rules = sanitizeRules({ ...lv.rules, startingModifiers: list });
    });
    this.changed();
  }

  syncRules() {
    const r = this.level.rules ?? {};
    for (const el of this.ui.querySelectorAll('[data-rule]')) {
      if (document.activeElement === el) continue;
      const key = el.dataset.rule;
      if (RULES[key]?.range) el.value = key in r ? r[key] : '';
      else if (key === 'wrapAround') el.value = r.wrapAround === false ? 'off' : '';
      else if (key === 'startingItem') el.value = r.startingItem?.id ?? '';
      else if (key === 'startingItemLevel') el.value = String(r.startingItem?.level ?? 1);
    }
    this.$('.ed-mods').innerHTML = (r.startingModifiers ?? [])
      .map((m) => {
        const def = MODIFIERS.find((d) => d.id === m.id);
        return `<span class="ed-mod" title="${esc(def?.describe(m.stacks) ?? '')}">${def?.icon ?? ''} ${esc(def?.name ?? m.id)}${m.stacks > 1 ? ` ×${m.stacks}` : ''}<button type="button" data-unmod="${m.id}" title="Remove">✕</button></span>`;
      })
      .join('');
    const n = changedRules(this.level).length;
    this.$('.ed-rcount').textContent = n ? `(${n} custom)` : '';
  }

  // --- Test play (10c) ----------------------------------------------------------------

  /**
   * Play the level right away (from the start, or from the cursor), in a frame
   * over the editor: Esc in the game comes back to exactly this state.
   */
  startTest(fromCursor) {
    if (this.testFrame) return;
    const blocking = (this.warnings ?? []).filter((w) => w.blocking);
    if (blocking.length) {
      this.toast(`Fix the red problems first: ${blocking[0].platform >= 0 ? `platform ${blocking[0].platform + 1} ` : ''}${blocking[0].message}`);
      return;
    }
    let level;
    try {
      level = parseLevel(this.level).level;
    } catch (err) {
      this.toast(err instanceof LevelError ? err.message : 'This level can’t be played yet');
      return;
    }
    const from = fromCursor ? this.snapped({ x: this.mouse.x, y: this.mouse.y }) : null;
    if (!save('editorTest', { level, from })) {
      this.toast("Couldn't start the test (no storage on this device)");
      return;
    }
    this.saveDraft();
    const f = document.createElement('iframe');
    f.className = 'ed-test';
    f.src = `${location.pathname}?test=1`;
    f.title = 'Test play';
    document.body.appendChild(f);
    f.addEventListener('load', () => f.contentWindow?.focus());
    this.testFrame = f;
  }

  /** The last test play's path (testTrail.js): shown as faint outlines until the next test. */
  setTrail(runs) {
    this.testTrail = Array.isArray(runs) ? runs : null;
    const deaths = (this.testTrail ?? []).filter((r) => r.end && r.end.kind !== 'goal' && r.end.kind !== 'restart').length;
    if (this.testTrail?.length && this.showTrail) this.toast(deaths ? 'Red marks show where you died or fell (H hides the test path)' : 'Faint outlines show your test path (H hides it)');
  }

  endTest() {
    this.testFrame?.remove();
    this.testFrame = null;
    window.focus();
    this.dirty = true;
  }

  // --- My levels & sharing (10c) ---------------------------------------------------------

  myLevels() {
    return load('myLevels', {});
  }

  /** Save the working level into My levels (as itself, or a new entry). */
  saveToMyLevels(quiet = false) {
    const all = this.myLevels();
    this.localId ??= globalThis.crypto?.randomUUID?.() ?? `lv-${Date.now().toString(36)}`;
    all[this.localId] = { ...all[this.localId], level: this.level, savedAt: Date.now() };
    const ok = save('myLevels', all);
    if (ok) {
      save('editorDraftId', this.localId);
      if (!quiet) this.toast(`Saved "${this.level.name}" to My levels`);
    } else this.toast("Couldn't save: this device's storage may be full");
    return ok;
  }

  /** The online level published from this My levels entry (null: not published). */
  onlineId() {
    return (this.localId && this.myLevels()[this.localId]?.onlineId) || null;
  }

  setOnlineId(id) {
    const all = this.myLevels();
    if (!this.localId || !all[this.localId]) return;
    all[this.localId].onlineId = id;
    save('myLevels', all);
  }

  /** Put a level into the editor (undoable), as a new My levels entry unless `id` is given. */
  openLevel(level, id = null) {
    this.doc.change((lv) => {
      for (const k of Object.keys(lv)) delete lv[k];
      Object.assign(lv, JSON.parse(JSON.stringify(level)));
    });
    this.localId = id;
    save('editorDraftId', id);
    this.selection.clear();
    this.vertex = null;
    this.fitView();
    this.changed();
  }

  /** A dialog over the editor; returns its body element. */
  modal(title, html) {
    this.closeModal();
    const m = document.createElement('div');
    m.className = 'ed-modal';
    m.innerHTML = `<div class="ed-modal-card"><div class="ed-modal-head"><h2>${esc(title)}</h2><button type="button" data-close title="Close (Esc)">✕</button></div><div class="ed-modal-body">${html}</div></div>`;
    m.addEventListener('click', (e) => {
      if (e.target === m || e.target.closest('[data-close]')) this.closeModal();
    });
    this.ui.appendChild(m);
    this.modalEl = m;
    return m.querySelector('.ed-modal-body');
  }

  closeModal() {
    this.modalEl?.remove();
    this.modalEl = null;
  }

  /** New: a blank level, or a seed's generated stage to edit (10g). Undo brings the old one back. */
  openNew() {
    const body = this.modal(
      'New level',
      `<div class="ed-row"><button type="button" data-new="blank">Blank level</button></div>
       <h3>Start from a seed</h3>
       <p class="ed-dim">The stage that seed makes in Stage mode, as a level you can change.</p>
       <div class="ed-row"><input data-new="seed" maxlength="32" placeholder="Seed, e.g. 4242" /><button type="button" data-new="open">Open seed</button></div>
       <p class="ed-dim">Undo brings back the level you have open now.</p>`,
    );
    const input = body.querySelector('[data-new=seed]');
    const fromSeed = () => {
      const btn = body.querySelector('[data-new=open]');
      btn.disabled = true;
      btn.textContent = 'Making the stage…';
      // Let the button repaint before the (blocking) generation.
      setTimeout(() => {
        if (this.openSeed(input.value)) this.closeModal();
        else {
          btn.disabled = false;
          btn.textContent = 'Open seed';
        }
      }, 30);
    };
    body.addEventListener('click', (e) => {
      const act = e.target.closest('[data-new]')?.dataset.new;
      if (act === 'blank') {
        this.openLevel(newLevel());
        this.closeModal();
      } else if (act === 'open') fromSeed();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') fromSeed();
    });
    input.focus();
  }

  openMyLevels() {
    const all = Object.entries(this.myLevels()).sort((a, b) => b[1].savedAt - a[1].savedAt);
    const body = this.modal(
      'My levels',
      all.length
        ? `<ul class="ed-mylevels">${all
            .map(
              ([id, e]) => `<li data-id="${esc(id)}"><span class="name">${esc(e.level.name)}${id === this.localId ? ' <small>(open)</small>' : ''}${e.onlineId ? ' <small>· published</small>' : ''}</span>
              <small>${e.level.platforms.length} platforms · ${new Date(e.savedAt).toLocaleString()}</small>
              <span class="ed-row"><button type="button" data-my="open">Open</button><button type="button" data-my="play">Play</button><button type="button" data-my="delete">Delete</button></span></li>`,
            )
            .join('')}</ul>`
        : '<p class="ed-dim">Nothing saved yet. Use Save to keep the level you are working on.</p>',
    );
    body.addEventListener('click', (e) => {
      const act = e.target.closest('[data-my]')?.dataset.my;
      const id = e.target.closest('[data-id]')?.dataset.id;
      if (!act || !id) return;
      const entry = this.myLevels()[id];
      if (!entry) return;
      if (act === 'open') {
        this.openLevel(entry.level, id);
        this.closeModal();
      } else if (act === 'play') {
        location.href = levelLink(entry.level);
      } else if (act === 'delete' && window.confirm(`Delete "${entry.level.name}" from My levels? This can't be undone.`)) {
        const left = this.myLevels();
        delete left[id];
        save('myLevels', left);
        if (id === this.localId) {
          this.localId = null;
          save('editorDraftId', null);
        }
        this.openMyLevels();
      }
    });
  }

  openShare() {
    const code = encodeLevelCode(this.level);
    const link = levelLink(this.level);
    const body = this.modal(
      'Share & import',
      `<h3>Share "${esc(this.level.name)}"</h3>
       <label class="ed-block">Link (opens the level in the game)<input readonly value="${esc(link)}" data-share="link" /></label>
       ${link.length > 8000 ? '<p class="ed-warn">This link is long: some chat apps cut long links. The code or the .json file always work.</p>' : ''}
       <div class="ed-row"><button type="button" data-share="copyLink">Copy link</button><button type="button" data-share="copyCode">Copy code</button><button type="button" data-share="download">Download .json</button></div>
       <small class="ed-dim">Code: ${code.length} characters</small>
       <h3>Import a level</h3>
       <textarea data-share="paste" rows="3" placeholder="Paste a level code or link"></textarea>
       <div class="ed-row"><button type="button" data-share="import">Open pasted level</button><label class="ed-file">Open a .json file<input type="file" accept=".json,application/json" data-share="file" /></label></div>
       <p class="ed-share-msg"></p>`,
    );
    const msg = (t, bad = false) => {
      const el = body.querySelector('.ed-share-msg');
      el.textContent = t;
      el.classList.toggle('bad', bad);
    };
    const copy = async (text, what) => {
      try {
        await navigator.clipboard.writeText(text);
        msg(`${what} copied`);
      } catch {
        window.prompt(`Copy the ${what.toLowerCase()}:`, text);
      }
    };
    const open = (fn) => {
      try {
        const { level, warnings } = fn();
        this.openLevel(level);
        this.closeModal();
        this.toast(warnings.length ? `Opened "${level.name}" (${warnings.length} thing${warnings.length > 1 ? 's' : ''} fixed: ${warnings[0]})` : `Opened "${level.name}"`);
      } catch (err) {
        msg(err instanceof LevelError ? err.message : `That didn't work: ${err.message}`, true);
      }
    };
    body.addEventListener('click', (e) => {
      const act = e.target.closest('[data-share]')?.dataset.share;
      if (act === 'copyLink') copy(link, 'Link');
      if (act === 'copyCode') copy(code, 'Code');
      if (act === 'download') {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([JSON.stringify(this.level, null, 2)], { type: 'application/json' }));
        a.download = levelFileName(this.level);
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      }
      if (act === 'import') open(() => decodeLevelCode(body.querySelector('[data-share=paste]').value));
    });
    body.querySelector('[data-share=file]').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (file.size > C.editor.LEVEL_MAX_BYTES) return msg(`That file is too big (max ${Math.round(C.editor.LEVEL_MAX_BYTES / 1000)} kB)`, true);
      const text = await file.text();
      open(() => parseLevel(text));
    });
  }

  // --- Input ----------------------------------------------------------------------

  onWheel(e) {
    e.preventDefault();
    const before = this.toWorld(...this.at(e));
    const k = Math.pow(1.0015, -e.deltaY * (e.deltaMode === 1 ? 16 : 1));
    this.ppu = Math.max(1.5, Math.min(150, this.ppu * k));
    const after = this.toWorld(...this.at(e));
    this.view.x += before.x - after.x;
    this.view.y += before.y - after.y;
    this.dirty = true;
  }

  onDown(e) {
    try {
      this.canvas.setPointerCapture(e.pointerId); // keep the drag when the pointer leaves the canvas
    } catch {
      // (no capture: the drag still works while over the canvas)
    }
    const m = this.toWorld(...this.at(e));
    const [smx, smy] = this.at(e);
    const sm = { x: smx, y: smy };
    if (e.button === 1 || (e.button === 0 && this.space) || e.button === 2) {
      this.drag = { kind: 'pan', sx: sm.x, sy: sm.y, vx: this.view.x, vy: this.view.y };
      return;
    }
    if (e.button !== 0) return;
    const doc = this.doc;
    const lv = this.level;
    const tol = HANDLE / this.ppu;
    if (this.tool === 'draw') {
      const p = this.snapped(m);
      const first = this.drawPts[0];
      if (first && this.drawPts.length >= 3 && Math.hypot(first[0] - p.x, first[1] - p.y) * this.ppu <= HANDLE + 3) this.closeDraw();
      else this.drawPts.push([p.x, p.y]);
      this.dirty = true;
      return;
    }
    if (this.tool === 'preset') {
      const p = this.snapped(m);
      let at = -1;
      doc.change(() => (at = doc.addPreset(this.preset, p.x, p.y, this.presetSeed++)));
      this.selection = new Set([at]);
      this.setTool('select');
      this.changed();
      return;
    }
    if (this.tool === 'start' || this.tool === 'goal') {
      const p = this.snapped(m);
      doc.change((l) => {
        if (this.tool === 'start') l.start = { x: p.x, y: p.y };
        else l.goal = { ...l.goal, x: Math.min(Math.max(p.x - l.goal.width / 2, -l.stageWidth), 2 * l.stageWidth - l.goal.width), y: p.y };
      });
      this.changed();
      return;
    }
    // Select tool.
    const sel = this.selected();
    const h = this.handles();
    // A corner of the single selected platform.
    if (sel.length === 1) {
      const vi = doc.vertexAt(sel[0], m.x, m.y, tol);
      if (vi >= 0) {
        this.vertex = { p: sel[0], i: vi };
        doc.begin();
        this.drag = { kind: 'vertex', p: sel[0], i: vi };
        this.dirty = true;
        return;
      }
    }
    if (h) {
      if (Math.hypot(sm.x - h.rotate.x, sm.y - h.rotate.y) <= HANDLE + 2) {
        this.startTransform('rotate', h.center, m);
        return;
      }
      if (h.corners.some((c) => Math.hypot(sm.x - c.x, sm.y - c.y) <= HANDLE + 2)) {
        this.startTransform('scale', h.center, m);
        return;
      }
    }
    // Start ball / goal bar.
    if (Math.hypot(m.x - lv.start.x, m.y - lv.start.y) <= C.ball.BALL_RADIUS + tol) {
      doc.begin();
      this.drag = { kind: 'start', ox: lv.start.x - m.x, oy: lv.start.y - m.y };
      return;
    }
    const g = lv.goal;
    const inGoalY = m.y <= g.y + tol && m.y >= g.y - C.generation.GOAL_THICKNESS;
    if (inGoalY && Math.abs(m.x - g.x) <= tol) return this.startGoal('left', m);
    if (inGoalY && Math.abs(m.x - (g.x + g.width)) <= tol) return this.startGoal('right', m);
    if (inGoalY && m.x > g.x && m.x < g.x + g.width && doc.platformAt(m.x, m.y) < 0) return this.startGoal('move', m);
    // Platforms.
    const hit = doc.platformAt(m.x, m.y);
    if (hit >= 0) {
      if (e.shiftKey) {
        if (this.selection.has(hit)) this.selection.delete(hit);
        else this.selection.add(hit);
      } else if (!this.selection.has(hit)) this.selection = new Set([hit]);
      this.vertex = null;
      const moving = this.selected();
      if (moving.length && this.selection.has(hit)) {
        doc.begin();
        this.drag = { kind: 'move', start: m, orig: moving.map((i) => [i, lv.platforms[i].points.map((q) => q.slice())]) };
      }
      this.changed(false);
      return;
    }
    // Empty space: box select.
    if (!e.shiftKey) this.selection.clear();
    this.vertex = null;
    this.drag = { kind: 'box', start: m, cur: m, add: e.shiftKey, base: new Set(this.selection) };
    this.changed(false);
  }

  startTransform(kind, center, m) {
    this.doc.begin();
    const sel = this.selected();
    this.drag = { kind, center, start: m, orig: sel.map((i) => [i, this.level.platforms[i].points.map((q) => q.slice())]) };
  }

  startGoal(part, m) {
    this.doc.begin();
    this.drag = { kind: 'goal', part, start: m, orig: { ...this.level.goal } };
  }

  onMove(e) {
    const m = this.toWorld(...this.at(e));
    const [sx, sy] = this.at(e);
    this.mouse = { ...m, sx, sy };
    const sp = this.snapped(m);
    this.$('.ed-pos').textContent = `x ${sp.x.toFixed(1)}  ·  depth ${(-sp.y).toFixed(1)}  ·  zoom ${this.ppu.toFixed(1)}`;
    const d = this.drag;
    this.dirty = true;
    if (!d) return;
    const lv = this.level;
    const g = C.editor.EDITOR_GRID_SIZE;
    if (d.kind === 'pan') {
      this.view.x = d.vx - (sx - d.sx) / this.ppu;
      this.view.y = d.vy + (sy - d.sy) / this.ppu;
    } else if (d.kind === 'move') {
      let dx = m.x - d.start.x;
      let dy = m.y - d.start.y;
      if (this.snap) {
        dx = snapTo(dx, g);
        dy = snapTo(dy, g);
      }
      for (const [i, pts] of d.orig) lv.platforms[i].points = EditorDoc.moved(pts, dx, dy);
    } else if (d.kind === 'rotate') {
      let a = Math.atan2(m.y - d.center.y, m.x - d.center.x) - Math.atan2(d.start.y - d.center.y, d.start.x - d.center.x);
      if (this.snap || e.shiftKey) a = snapTo(a, C.editor.EDITOR_ANGLE_SNAP * DEG);
      d.angle = a;
      for (const [i, pts] of d.orig) lv.platforms[i].points = EditorDoc.rotated(pts, d.center.x, d.center.y, a);
    } else if (d.kind === 'scale') {
      const k0 = Math.hypot(d.start.x - d.center.x, d.start.y - d.center.y) || 1;
      const k = Math.max(0.05, Math.min(50, Math.hypot(m.x - d.center.x, m.y - d.center.y) / k0));
      for (const [i, pts] of d.orig) lv.platforms[i].points = EditorDoc.scaled(pts, d.center.x, d.center.y, k);
    } else if (d.kind === 'vertex') {
      lv.platforms[d.p].points[d.i] = [sp.x, sp.y];
    } else if (d.kind === 'start') {
      const p = this.snapped({ x: m.x + d.ox, y: m.y + d.oy });
      lv.start = { x: p.x, y: p.y };
    } else if (d.kind === 'goal') {
      const o = d.orig;
      let dx = m.x - d.start.x;
      let dy = m.y - d.start.y;
      if (this.snap) {
        dx = snapTo(dx, g);
        dy = snapTo(dy, g);
      }
      const W = lv.stageWidth;
      if (d.part === 'move') lv.goal = { ...o, x: o.x + dx, y: o.y + dy };
      else if (d.part === 'left') {
        const right = o.x + o.width;
        const x = Math.max(right - W, Math.min(right - 1, o.x + dx));
        lv.goal = { ...o, x, width: right - x };
      } else lv.goal = { ...o, width: Math.max(1, Math.min(W, o.width + dx)) };
    } else if (d.kind === 'box') {
      d.cur = m;
      const inside = this.doc.platformsInBox(d.start.x, d.start.y, m.x, m.y);
      this.selection = new Set([...(d.add ? d.base : []), ...inside]);
    }
    if (d.kind !== 'pan' && d.kind !== 'box') this.changed();
  }

  onUp(_e) {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    if (d.kind !== 'pan' && d.kind !== 'box') this.doc.end();
    this.changed(d.kind !== 'pan' && d.kind !== 'box');
  }

  onDouble(e) {
    if (this.tool !== 'select') return;
    const sel = this.selected();
    if (sel.length !== 1) return;
    const m = this.toWorld(...this.at(e));
    const edge = this.doc.edgeAt(sel[0], m.x, m.y, HANDLE / this.ppu);
    if (!edge) return;
    const p = this.snapped({ x: edge.x, y: edge.y });
    let at = -1;
    if (this.level.platforms[sel[0]].points.length >= C.editor.EDITOR_MAX_VERTICES_PER_PLATFORM) {
      this.toast(`Platforms have at most ${C.editor.EDITOR_MAX_VERTICES_PER_PLATFORM} corners`);
      return;
    }
    this.doc.change(() => (at = this.doc.insertVertex(sel[0], edge.i, p.x, p.y)));
    this.vertex = { p: sel[0], i: at };
    this.changed();
  }

  closeDraw() {
    const pts = this.drawPts;
    this.drawPts = [];
    if (pts.length < 3) return;
    let at = -1;
    this.doc.change(() => (at = this.doc.addPlatform(pts)));
    this.selection = new Set([at]);
    this.changed();
  }

  onKey(e, down) {
    if (e.target?.closest?.('input, select, textarea')) return;
    if (e.code === 'Space') {
      this.space = down;
      this.canvas.style.cursor = down ? 'grab' : this.tool === 'select' ? 'default' : 'crosshair';
      e.preventDefault();
      return;
    }
    if (!down) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.code;
    if (ctrl && k === 'KeyZ') this.action(e.shiftKey ? 'redo' : 'undo');
    else if (ctrl && k === 'KeyY') this.action('redo');
    else if (ctrl && k === 'KeyC') this.action('copy');
    else if (ctrl && k === 'KeyV') this.action('paste');
    else if (ctrl && k === 'KeyD') this.action('duplicate');
    else if (ctrl && k === 'KeyA') {
      this.selection = new Set(this.level.platforms.map((_, i) => i));
      this.changed(false);
    } else if (ctrl) return;
    else if (k === 'Escape' && this.modalEl) this.closeModal();
    else if (this.modalEl) return; // a dialog is open: keys belong to it
    else if (k === 'KeyP') this.startTest(e.shiftKey);
    else if (TOOL_KEYS[k]) this.setTool(TOOL_KEYS[k]);
    else if (k === 'KeyN') {
      this.snap = !this.snap;
      this.$('input[name=snap]').checked = this.snap;
      this.toast(this.snap ? 'Snap to grid on' : 'Snap to grid off');
    } else if (k === 'KeyM') this.action('combine');
    else if (k === 'KeyH') {
      this.showTrail = !this.showTrail;
      this.$('input[name=trail]').checked = this.showTrail;
      this.toast(this.showTrail ? 'Test path shown' : 'Test path hidden');
      this.dirty = true;
    }
    else if (k === 'Enter' && this.tool === 'draw') this.closeDraw();
    else if (k === 'Backspace' && this.tool === 'draw') {
      this.drawPts.pop();
      this.dirty = true;
    } else if (k === 'Delete' || k === 'Backspace') this.action('delete');
    else if (k === 'Escape') {
      if (this.drag && this.drag.kind !== 'pan') {
        this.doc.cancel();
        this.drag = null;
      } else if (this.drawPts.length) this.drawPts = [];
      else {
        this.selection.clear();
        this.vertex = null;
      }
      this.changed();
    } else if (k.startsWith('Arrow') && this.selected().length) {
      const step = C.editor.EDITOR_GRID_SIZE * (e.shiftKey ? 10 : 1);
      const dx = k === 'ArrowLeft' ? -step : k === 'ArrowRight' ? step : 0;
      const dy = k === 'ArrowDown' ? -step : k === 'ArrowUp' ? step : 0;
      this.doc.change((lv) => this.selected().forEach((i) => (lv.platforms[i].points = EditorDoc.moved(lv.platforms[i].points, dx, dy))));
      this.changed();
    } else return;
    e.preventDefault();
  }

  // --- Drawing --------------------------------------------------------------------

  draw() {
    const { ctx, level: lv } = this;
    const W = lv.stageWidth;
    const R = C.render;
    const d = this.dpr;
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.fillStyle = '#0b0d1a';
    ctx.fillRect(0, 0, this.w, this.h);
    // World transform (y up).
    ctx.setTransform(d * this.ppu, 0, 0, -d * this.ppu, d * (this.w / 2 - this.view.x * this.ppu), d * (this.h / 2 + this.view.y * this.ppu));
    const vl = this.toWorld(0, 0);
    const vr = this.toWorld(this.w, this.h);
    // Stage area and its wrap edges.
    ctx.fillStyle = R.BACKGROUND_TOP;
    ctx.fillRect(0, -lv.stageHeight - 10, W, lv.stageHeight + 30);
    this.drawGrid(vl, vr);
    ctx.lineWidth = 2 / this.ppu;
    ctx.setLineDash([6 / this.ppu, 4 / this.ppu]);
    ctx.strokeStyle = lv.rules?.wrapAround === false ? '#ff9b6b' : 'rgba(125, 200, 255, 0.6)';
    for (const x of [0, W]) {
      ctx.beginPath();
      ctx.moveTo(x, vr.y);
      ctx.lineTo(x, vl.y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    const bad = new Set((this.warnings ?? []).filter((w) => w.platform >= 0 && w.blocking).map((w) => w.platform));
    const warn = new Set((this.warnings ?? []).filter((w) => w.platform >= 0 && !w.blocking).map((w) => w.platform));
    // Faint copies across the wrap (where each platform continues).
    ctx.globalAlpha = 0.22;
    for (const p of lv.platforms) for (const dx of [-W, W]) this.fillPoly(p.points, dx, R.PLATFORM_FILL);
    ctx.globalAlpha = 1;
    // Platforms.
    lv.platforms.forEach((p, i) => {
      this.fillPoly(p.points, 0, p.kind === 'shortcut' ? '#5a4a70' : R.PLATFORM_FILL);
      ctx.lineWidth = (this.selection.has(i) ? 3 : 1.5) / this.ppu;
      ctx.strokeStyle = bad.has(i) ? '#ff5a5a' : warn.has(i) ? '#ffc46b' : this.selection.has(i) ? '#7cc4ff' : R.PLATFORM_TOP;
      this.strokePoly(p.points);
    });
    // Goal and start.
    const g = lv.goal;
    ctx.fillStyle = 'rgba(125, 255, 176, 0.35)';
    ctx.fillRect(g.x, g.y - C.generation.GOAL_THICKNESS, g.width, C.generation.GOAL_THICKNESS);
    ctx.fillStyle = '#7dffb0';
    ctx.fillRect(g.x, g.y - 0.25, g.width, 0.25);
    if (this.showTrail) this.drawTrail();
    ctx.beginPath();
    ctx.arc(lv.start.x, lv.start.y, C.ball.BALL_RADIUS, 0, Math.PI * 2);
    ctx.fillStyle = C.player.BALL_COLOR_OPTIONS[0];
    ctx.fill();
    // Polygon being drawn.
    if (this.tool === 'draw' && this.drawPts.length) {
      const sp = this.snapped(this.mouse);
      ctx.beginPath();
      this.drawPts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.lineTo(sp.x, sp.y);
      ctx.strokeStyle = '#7cc4ff';
      ctx.lineWidth = 2 / this.ppu;
      ctx.stroke();
    }
    // Screen space: labels, handles, box.
    ctx.setTransform(d, 0, 0, d, 0, 0);
    this.drawLabels();
    if (this.tool === 'draw') {
      for (const [i, [x, y]] of this.drawPts.entries()) this.dot(this.toScreen(x, y), i === 0 ? '#7dffb0' : '#7cc4ff', i === 0 ? 6 : 4);
      this.dot(this.toScreen(this.snapped(this.mouse).x, this.snapped(this.mouse).y), 'rgba(255,255,255,0.6)', 3);
    }
    const sel = this.selected();
    if (this.tool === 'select' && sel.length) {
      const h = this.handles();
      ctx.strokeStyle = 'rgba(124, 196, 255, 0.7)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(h.box.x0, h.box.y0, h.box.x1 - h.box.x0, h.box.y1 - h.box.y0);
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(h.rotate.x, h.box.y0);
      ctx.lineTo(h.rotate.x, h.rotate.y);
      ctx.stroke();
      this.dot(h.rotate, '#ffd76b', 6);
      for (const c of h.corners) this.square(c, '#7cc4ff');
      if (sel.length === 1) {
        const pts = lv.platforms[sel[0]].points;
        pts.forEach(([x, y], i) => this.square(this.toScreen(x, y), this.vertex && this.vertex.p === sel[0] && this.vertex.i === i ? '#ffd76b' : '#ffffff', 4));
      }
      if (this.drag?.kind === 'rotate') {
        ctx.fillStyle = '#ffd76b';
        ctx.font = '600 13px system-ui, sans-serif';
        ctx.fillText(`${Math.round((this.drag.angle ?? 0) / DEG)}°`, h.rotate.x + 10, h.rotate.y + 4);
      }
    }
    if (this.drag?.kind === 'box') {
      const a = this.toScreen(this.drag.start.x, this.drag.start.y);
      const b = this.toScreen(this.drag.cur.x, this.drag.cur.y);
      ctx.fillStyle = 'rgba(124, 196, 255, 0.12)';
      ctx.strokeStyle = 'rgba(124, 196, 255, 0.8)';
      ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
      ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
    }
  }

  /**
   * The last test play's path: a faint ball outline every few ticks (older
   * runs fainter), and where each run ended: red = died, orange = fell out
   * of the level, green = reached the goal.
   */
  drawTrail() {
    const runs = this.testTrail;
    if (!runs?.length) return;
    const { ctx } = this;
    const r = C.ball.BALL_RADIUS;
    runs.forEach((run, i) => {
      const newest = i === runs.length - 1;
      ctx.lineWidth = 1.5 / this.ppu;
      ctx.strokeStyle = newest ? 'rgba(255, 255, 255, 0.35)' : 'rgba(255, 255, 255, 0.13)';
      for (const [x, y] of run.points) {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      const end = run.end;
      const color = { death: '255, 90, 90', fell: '255, 160, 70', goal: '125, 255, 176' }[end?.kind];
      if (!color) return;
      const a = newest ? 0.9 : 0.45;
      ctx.fillStyle = `rgba(${color}, ${a * 0.3})`;
      ctx.strokeStyle = `rgba(${color}, ${a})`;
      ctx.lineWidth = 2.5 / this.ppu;
      ctx.beginPath();
      ctx.arc(end.x, end.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      if (end.kind !== 'goal') {
        const k = r * 0.6;
        ctx.beginPath();
        ctx.moveTo(end.x - k, end.y - k);
        ctx.lineTo(end.x + k, end.y + k);
        ctx.moveTo(end.x - k, end.y + k);
        ctx.lineTo(end.x + k, end.y - k);
        ctx.stroke();
      }
    });
  }

  drawGrid(vl, vr) {
    const { ctx } = this;
    let step = C.editor.EDITOR_GRID_SIZE;
    while (step * this.ppu < 8) step *= 5;
    ctx.beginPath();
    for (let x = Math.floor(vl.x / step) * step; x <= vr.x; x += step) {
      ctx.moveTo(x, vr.y);
      ctx.lineTo(x, vl.y);
    }
    for (let y = Math.floor(vr.y / step) * step; y <= vl.y; y += step) {
      ctx.moveTo(vl.x, y);
      ctx.lineTo(vr.x, y);
    }
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.lineWidth = 1 / this.ppu;
    ctx.stroke();
  }

  fillPoly(pts, dx, color) {
    const { ctx } = this;
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x + dx, y) : ctx.moveTo(x + dx, y)));
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  strokePoly(pts) {
    const { ctx } = this;
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.stroke();
  }

  drawLabels() {
    const { ctx, level: lv } = this;
    ctx.font = '700 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    const s = this.toScreen(lv.start.x, lv.start.y + 2);
    ctx.fillStyle = '#fff';
    ctx.fillText('START', s.x, s.y);
    const g = this.toScreen(lv.goal.x + lv.goal.width / 2, lv.goal.y - C.generation.GOAL_THICKNESS / 2);
    ctx.fillStyle = '#0b2a1a';
    ctx.fillText('GOAL', g.x, g.y + 4);
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(125, 200, 255, 0.7)';
    const top = this.toScreen(0, 6);
    ctx.textAlign = 'right';
    ctx.fillText('wrap edge', this.toScreen(lv.stageWidth, 0).x - 6, top.y);
    ctx.textAlign = 'left';
  }

  dot(p, color, r) {
    const { ctx } = this;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  square(p, color, r = 5) {
    const { ctx } = this;
    ctx.fillStyle = color;
    ctx.fillRect(p.x - r, p.y - r, 2 * r, 2 * r);
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.lineWidth = 1;
    ctx.strokeRect(p.x - r, p.y - r, 2 * r, 2 * r);
  }
}
