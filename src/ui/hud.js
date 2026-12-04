/**
 * HUD overlay (DOM): mode + seed, timer, best time, death count, depth
 * progress, goal banner, an optional debug readout (Settings), the menu and
 * tuning buttons, and a controls hint. Items and modifiers arrive later.
 *
 * Fall danger has no meter: the screen loses color (renderer) and a whoosh
 * plays (audio) as the fall speed approaches the lethal impact speed.
 */
import { CONFIG as C } from '../config.js';
import { dangerLevel } from '../render/danger.js';

const DEBUG_INTERVAL = 0.1; // seconds between debug-text refreshes (presentation only)

/** 83.456 -> "1:23.45" */
export function formatTime(seconds) {
  if (seconds == null) return '–';
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
}

export class Hud {
  /**
   * @param {HTMLElement} parent
   * @param {{title:string, onMenu?:()=>void}} opts
   */
  constructor(parent, opts) {
    this.root = document.createElement('div');
    this.root.id = 'hud';
    this.root.innerHTML = `
      <div class="hud-top-left">
        <div class="hud-title">Bonkers <span></span></div>
        <div class="hud-stats"><span class="hud-deaths">Deaths 0</span></div>
        <div class="hud-mods"></div>
        <div class="hud-item" hidden></div>
        <pre class="hud-debug"></pre>
      </div>
      <div class="hud-timer" hidden>
        <div class="hud-time">0:00.00</div>
        <div class="hud-best">Best –</div>
      </div>
      <div class="hud-buttons">
        <button class="hud-menu" type="button" title="Main menu (Esc)">☰</button>
        <button class="hud-perks" type="button" title="Perk menu (P)">✚</button>
        <button class="hud-tune" type="button" title="Tuning panel (\`)">⚙</button>
      </div>
      <div class="hud-progress" hidden><div class="hud-progress-fill"></div><div class="hud-progress-ball"></div></div>
      <div class="hud-wait" hidden>Generating…</div>
      <div class="hud-perk-ready" hidden>✚ Perk earned: land safely to claim it</div>
      <div class="hud-map-hint" hidden>MAP VIEW: scroll or drag to look around (Shift+scroll: sideways) · M to return</div>
      <div class="hud-goal" hidden>GOAL!<div class="hud-goal-time"></div><small>R retry · N new stage · Esc menu</small></div>
      <div class="hud-over" hidden>RUN OVER<div class="hud-over-depth"></div><small>R new run (same seed) · N new seed · Esc menu</small></div>
      <div class="hud-run" hidden>
        <button type="button" data-run="watch">▶ Watch replay</button>
        <button type="button" data-run="copy">🔗 Copy replay link</button>
      </div>
      <div class="hud-replay" hidden>
        <span class="hud-replay-text"></span>
        <span class="hud-replay-buttons">
          <button type="button" data-rp="1">×1</button><button type="button" data-rp="2">×2</button><button type="button" data-rp="4">×4</button>
          <button type="button" data-rp="restart" title="Watch again (R)">⟲</button>
          <button type="button" data-rp="play">Play this seed</button>
        </span>
      </div>
      <div class="hud-paused" hidden>
        <div class="hud-paused-title">PAUSED</div>
        <button type="button" data-pause="resume">Resume <small>Esc</small></button>
        <button type="button" data-pause="restart">Restart <small>R</small></button>
        <button type="button" data-pause="editor" hidden title="This stage as a level you can change">Open in editor</button>
        <button type="button" data-pause="menu">Main menu</button>
      </div>
      <div class="hud-toast" hidden></div>
      <div class="hud-hint">A/D move · Space jump (hold = higher) · E item · R restart · Esc menu · M map · G paths · F×5 fly · P perks · \` tuning</div>
    `;
    parent.appendChild(this.root);
    const $ = (sel) => this.root.querySelector(sel);
    $('.hud-title span').textContent = opts.title;
    this.debugEl = $('.hud-debug');
    this.deathsEl = $('.hud-deaths');
    this.goalEl = $('.hud-goal');
    this.goalTimeEl = $('.hud-goal-time');
    this.overEl = $('.hud-over');
    this.overDepthEl = $('.hud-over-depth');
    this.modsEl = $('.hud-mods');
    this.itemEl = $('.hud-item');
    this.mapHintEl = $('.hud-map-hint');
    this.waitEl = $('.hud-wait');
    this.perkReadyEl = $('.hud-perk-ready');
    this.timerEl = $('.hud-timer');
    this.timeEl = $('.hud-time');
    this.bestEl = $('.hud-best');
    this.progressEl = $('.hud-progress');
    this.progressFill = $('.hud-progress-fill');
    this.progressBall = $('.hud-progress-ball');
    $('.hud-tune').addEventListener('click', () => this.onTuneClick?.());
    $('.hud-menu').addEventListener('click', () => opts.onMenu?.());
    $('.hud-perks').addEventListener('click', () => this.onPerksClick?.());
    $('.hud-perks').hidden = !C.debug.DEBUG_PERK_MENU;
    this.onTuneClick = null;
    this.onPerksClick = null;
    // Results-screen buttons, the replay banner and the pause overlay report
    // their button through these callbacks (set by main.js).
    this.runEl = $('.hud-run');
    this.replayEl = $('.hud-replay');
    this.replayTextEl = $('.hud-replay-text');
    this.pausedEl = $('.hud-paused');
    this.toastEl = $('.hud-toast');
    this.onRunAction = null;
    this.onReplayAction = null;
    this.onPauseAction = null;
    this.runEl.addEventListener('click', (e) => {
      const b = e.target.closest('[data-run]');
      if (b) this.onRunAction?.(b.dataset.run);
    });
    this.replayEl.addEventListener('click', (e) => {
      const b = e.target.closest('[data-rp]');
      if (b) this.onReplayAction?.(b.dataset.rp);
    });
    this.pausedEl.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pause]');
      if (b) this.onPauseAction?.(b.dataset.pause);
    });
    this.timer = 0;
    this.fpsFrames = 0;
    this.fpsTime = 0;
    this.fps = 0;
    this.shown = {};
  }

  /** Party race: no debug buttons, and the end-of-run hints don't apply (the race screen says what's next). */
  setPartyMode() {
    this.root.classList.add('party');
    for (const sel of ['.hud-perks', '.hud-tune']) this.root.querySelector(sel).hidden = true;
    for (const el of this.root.querySelectorAll('.hud-goal small, .hud-over small')) el.hidden = true;
    this.root.querySelector('.hud-hint').textContent = 'A/D move · Space jump · E item · R restart (stage) · Enter chat · Esc party menu · M map';
  }

  /**
   * Party depth bar: one dot per player in their color (ours on top, with the
   * fill), from PartyRace.depthDots().
   * @param {{frac:number, color:string, mine:boolean, name:string}[]} dots
   */
  setDepthDots(dots) {
    this.dots = dots;
    this.dotEls ??= [];
    const others = dots.filter((d) => !d.mine);
    while (this.dotEls.length < others.length) {
      const el = document.createElement('div');
      el.className = 'hud-progress-dot';
      this.progressEl.insertBefore(el, this.progressBall);
      this.dotEls.push(el);
    }
    this.dotEls.forEach((el, i) => {
      const d = others[i];
      el.hidden = !d;
      if (!d) return;
      el.style.top = `${(d.frac * 100).toFixed(1)}%`;
      el.style.background = d.color;
      el.title = d.name;
    });
    const me = dots.find((d) => d.mine);
    if (me) {
      const pct = `${(me.frac * 100).toFixed(1)}%`;
      this.progressFill.style.height = pct;
      this.progressBall.style.top = pct;
      this.progressBall.style.background = me.color;
    }
  }

  /** The editor's test play: Esc goes back to the editor; I shows impact speeds. */
  setTestMode() {
    this.root.querySelector('.hud-hint').textContent = 'Testing · Esc back to the editor · R restart · I impact speeds · F×5 fly · M map';
    for (const el of this.root.querySelectorAll('.hud-goal small')) el.textContent = 'R try again · Esc back to the editor';
  }

  /** The goal banner's hint line (custom levels). */
  setGoalHint(text) {
    for (const el of this.root.querySelectorAll('.hud-goal small')) el.textContent = text;
    this.root.querySelector('[data-rp=play]').textContent = 'Play this level';
  }

  /** Results-screen buttons (watch / copy the replay of the attempt that just ended). */
  setRunActions(visible) {
    if (this.runEl.hidden === !visible) return;
    this.runEl.hidden = !visible;
  }

  /** Replay viewer banner: text, and which speed is active (or null to hide). */
  setReplay(text, speed) {
    this.replayEl.hidden = text === null;
    if (text === null) return;
    this.set(this.replayTextEl, 'replay', text);
    for (const b of this.replayEl.querySelectorAll('[data-rp]')) b.classList.toggle('active', b.dataset.rp === String(speed));
  }

  /** Show the pause menu's "Open in editor" (Stage mode: the seed as an editable level). */
  setPauseEditor(on) {
    this.pausedEl.querySelector('[data-pause=editor]').hidden = !on;
  }

  setPaused(paused) {
    if (this.pausedEl.hidden === !paused) return;
    this.pausedEl.hidden = !paused;
  }

  /** A short message at the bottom of the screen. */
  toast(text, seconds = 2.2) {
    this.toastEl.textContent = text;
    this.toastEl.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => (this.toastEl.hidden = true), seconds * 1000);
  }

  /** Show/hide the map-view hint. */
  setMapView(on) {
    this.mapHintEl.hidden = !on;
  }

  /** Set text only when it changes (keeps DOM work per frame minimal). */
  set(el, key, text) {
    if (this.shown[key] === text) return;
    this.shown[key] = text;
    el.textContent = text;
  }

  update(game, frameDt) {
    const mode = game.mode;
    this.set(this.deathsEl, 'deaths', `Deaths ${game.deaths}`);

    // Stage: timer, best time, depth progress. Infinite: depth, best depth.
    const timed = typeof mode.time === 'function';
    const deep = typeof mode.depth === 'function';
    if (this.timerEl.hidden === (timed || deep)) this.timerEl.hidden = !(timed || deep);
    const bar = timed || !!this.dots; // parties show the bar in every mode
    if (this.progressEl.hidden === bar) this.progressEl.hidden = !bar;
    if (deep) {
      this.set(this.timeEl, 'time', `${Math.floor(mode.depth(game))}`);
      this.set(this.bestEl, 'best', `depth · best ${mode.best == null ? '–' : Math.floor(mode.best)}`);
      // Infinite: waiting for the generator (start, restart, or extreme speed).
      const waiting = !!mode.waiting || !!mode.waitingPerk;
      if (waiting === this.waitEl.hidden) this.waitEl.hidden = !waiting;
      const earned = !!mode.perkEarned && !mode.over;
      if (earned === this.perkReadyEl.hidden) this.perkReadyEl.hidden = !earned;
      const over = !!mode.over;
      if (over === this.overEl.hidden) this.overEl.hidden = !over;
      if (over) {
        this.set(this.overDepthEl, 'overDepth', `Depth ${Math.floor(mode.maxDepth)}${mode.newBest ? '  ·  New best!' : mode.usedDebug ? '  ·  (debug used, not recorded)' : `  ·  best ${Math.floor(mode.best ?? 0)}`}`);
      }
    }
    this.updateModifiers(game.player);
    this.updateItem(game.player);
    if (timed) {
      this.set(this.timeEl, 'time', formatTime(mode.time(game)));
      this.set(this.bestEl, 'best', mode.hudBest ? mode.hudBest(game) : `Best ${formatTime(mode.best)}`);
    }
    if (timed && !this.dots) {
      const pct = `${(mode.progress(game) * 100).toFixed(1)}%`;
      if (this.shown.progress !== pct) {
        this.shown.progress = pct;
        this.progressFill.style.height = pct;
        this.progressBall.style.top = pct;
        this.progressBall.style.background = game.ballColor;
      }
    }

    const goal = !!mode.goalReached;
    if (goal === this.goalEl.hidden) this.goalEl.hidden = !goal;
    if (goal && timed) {
      const t = formatTime(mode.time(game));
      this.set(this.goalTimeEl, 'goalTime', mode.newBest ? `${t}  ·  New best!` : mode.usedDebug ? `${t}  ·  (debug used, not recorded)` : t);
    }

    this.fpsFrames++;
    this.fpsTime += frameDt;
    this.frameMax = Math.max(this.frameMax ?? 0, frameDt);
    if (this.fpsTime >= 0.5) {
      this.fps = Math.round(this.fpsFrames / this.fpsTime);
      this.avgFrameMs = (this.fpsTime / this.fpsFrames) * 1000;
      this.maxFrameMs = this.frameMax * 1000; // worst frame in the last half second (spikes)
      this.frameMax = 0;
      this.fpsFrames = 0;
      this.fpsTime = 0;
    }
    this.timer += frameDt;
    if (this.timer < DEBUG_INTERVAL) return;
    this.timer = 0;
    this.updateDebug(game);
  }

  /** Owned modifiers: icon, stacks, and a cooldown for the active ones. */
  updateModifiers(player) {
    const mods = player.modifiers;
    const cd = player.cooldowns ?? {};
    const parts = mods.map((m) => {
      const left = m.def.id === 'groundPound' ? cd.groundPound : m.def.id === 'airBrake' ? cd.airBrake : 0;
      return `${m.def.id}:${m.stacks}:${left > 0 ? left.toFixed(1) : ''}`;
    });
    const key = parts.join('|');
    if (this.shown.mods === key) return;
    this.shown.mods = key;
    this.modsEl.innerHTML = mods
      .map((m, i) => {
        const left = parts[i].split(':')[2];
        const keyHint = m.def.active === 'down' ? 'S' : m.def.active === 'brake' ? 'Q' : '';
        return `<span class="hud-mod${left ? ' cooling' : ''}" title="${m.def.name}: ${m.def.describe(m.stacks)}">${m.def.icon}${m.stacks > 1 ? `<b>×${m.stacks}</b>` : ''}${keyHint ? `<i>${left || keyHint}</i>` : ''}</span>`;
      })
      .join('');
  }

  /** Held item: icon, name + level, charges/respawns, and its state (planted, on the rope, cooldown). */
  updateItem(player) {
    const it = player.item;
    let key = '';
    let html = '';
    if (it) {
      const cd = player.cooldowns?.rope ?? 0;
      let state;
      if (it.def.id === 'checkpoint') state = it.checkpoint ? 'planted' : 'E on the ground to plant';
      else if (it.def.id === 'rope') state = player.rope ? 'attached · jump to let go' : player.tooFastToSave ? 'falling too fast' : cd > 0 ? `${cd.toFixed(1)} s` : 'E to fire';
      else state = 'E to place';
      const cooling = it.def.id === 'rope' && cd > 0 && !player.rope;
      const uses = it.charges !== null && it.def.usesLabel ? `<span class="hud-item-uses"><b>×${it.charges}</b> ${it.def.usesLabel}</span>` : '';
      key = `${it.def.id}|${it.level}|${it.charges}|${state}`;
      html =
        `<span class="hud-item-icon">${it.def.icon}</span>` +
        `<span class="hud-item-name">${it.def.name} <small>Lv ${it.level}</small></span>` +
        uses +
        `<span class="hud-item-state${cooling ? ' cooling' : ''}">${state}</span>`;
    }
    if (this.shown.item === key) return;
    this.shown.item = key;
    this.itemEl.hidden = !it;
    this.itemEl.innerHTML = html;
  }

  updateDebug(game) {
    const pl = game.player;
    this.debugEl.hidden = !C.debug.DEBUG_HUD;
    if (!C.debug.DEBUG_HUD) return;
    const v = pl.velocity;
    const p = pl.position;
    const speed = Math.hypot(v.x, v.y);
    const n = pl.groundNormal;
    const slope = Math.round((Math.acos(Math.min(1, n.y)) * 180) / Math.PI);
    const overCap = Math.abs(v.x) > pl.stats.speedCap + 0.05 ? '  (above cap)' : '';
    const limit = pl.stats.deathImpactSpeed;
    const fallPct = pl.dead ? 0 : Math.round((pl.fallSpeed / limit) * 100);
    const lines = [
      `speed ${speed.toFixed(1).padStart(5)}   cap ${pl.stats.speedCap}${overCap}`,
      `vx ${v.x.toFixed(1).padStart(6)}   vy ${v.y.toFixed(1).padStart(6)}`,
      `ground ${pl.flying ? 'FLYING (F to land)' : pl.dead ? '-' : pl.grounded ? `yes (${slope}°)` : 'no'}`,
      `fall ${String(fallPct).padStart(3)}% of lethal   danger ${dangerLevel(pl).toFixed(2)}`,
      `impact ${pl.lastImpact.toFixed(1).padStart(5)} / ${limit}  (last contact, head-on)`,
      `x ${p.x.toFixed(1).padStart(5)}   depth ${(-p.y).toFixed(1)}`,
    ];
    const r = game.level.report;
    if (r) {
      lines.push(
        `stage ${r.platforms} platforms · ${r.paths} paths · ${r.shortcuts} shortcuts · ${r.ms} ms${r.completable ? '' : ' · NOT VALIDATED'}`,
      );
    }
    lines.push(`fps ${this.fps}   frame ${(this.avgFrameMs ?? 0).toFixed(1)} ms avg, ${(this.maxFrameMs ?? 0).toFixed(1)} ms worst`);
    this.debugEl.textContent = lines.join('\n');
  }
}
