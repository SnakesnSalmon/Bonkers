/**
 * Main menu: title, live rolling preview of your ball, name entry, ball color
 * swatches, and the mode buttons (Stage with seed entry; Daily, Infinite, Party,
 * Levels, Leaderboards, Level editor in a grid; Settings). On wide screens
 * the ball and name sit beside the buttons. Name and color are saved locally and
 * used in every mode. Works with mouse, keyboard (Tab / arrows / Enter) and touch.
 */
import { CONFIG as C } from '../config.js';
import { drawBall } from '../render/renderer.js';
import { loadProfile, saveProfile, cleanName, getBestTime, saveSetting } from '../core/storage.js';
import { dailySeed } from '../modes/stageMode.js';
import { getBestDepth } from '../modes/infiniteMode.js';
import { leaderboard } from '../online/leaderboard.js';
import { formatTime } from './hud.js';

export class Menu {
  /** @param {{onStage:(seed:string)=>void, onDaily:()=>void, onInfinite:(seed:string)=>void}} opts */
  constructor(parent, opts) {
    this.profile = loadProfile();
    const today = dailySeed();
    const dailyBest = getBestTime(today);
    this.root = document.createElement('div');
    this.root.id = 'menu';
    this.root.innerHTML = `
      <div class="menu-card">
        <div class="menu-side">
          <h1>Bonkers</h1>
          <canvas class="menu-preview" aria-label="Your ball"></canvas>
          <label class="menu-name">Name <input name="name" maxlength="${C.player.NAME_MAX_LENGTH}" spellcheck="false" autocomplete="off" /></label>
          <div class="menu-swatches" role="radiogroup" aria-label="Ball color"></div>
        </div>
        <div class="menu-main">
        <div class="menu-modes">
          <div class="menu-stage">
            <button type="button" data-cmd="stage" class="menu-primary">Stage</button>
            <input name="seed" placeholder="seed (optional)" maxlength="24" spellcheck="false" autocomplete="off" />
          </div>
          <div class="menu-grid">
            <button type="button" data-cmd="daily">Daily <small>${today.replace('daily-', '')} · best ${formatTime(dailyBest)}</small></button>
            <button type="button" data-cmd="infinite">Infinite <small>best depth ${getBestDepth() == null ? '–' : Math.floor(getBestDepth())} · uses the seed</small></button>
            <button type="button" data-cmd="party">Party <small>race friends (up to ${C.party.PARTY_MAX_PLAYERS})</small></button>
            <button type="button" data-cmd="levels">Levels <small>made by other players</small></button>
            <button type="button" data-cmd="leaderboards">Leaderboards <small>Daily and Infinite</small></button>
            <button type="button" data-cmd="editor">Level editor <small>build your own</small></button>
          </div>
          <div class="menu-party" hidden>
            <button type="button" data-cmd="party-new" class="menu-primary">Create a party</button>
            <div class="menu-party-join">
              <input name="party" placeholder="code" maxlength="${C.party.PARTY_CODE_LENGTH}" spellcheck="false" autocomplete="off" />
              <button type="button" data-cmd="party-join">Join</button>
            </div>
          </div>
          <button type="button" data-cmd="settings" class="menu-small">Settings</button>
        </div>
        <div class="menu-replays" hidden></div>
        <div class="menu-settings" hidden>
          <label><span>Sound</span><input type="checkbox" data-set="audio.AUDIO_ENABLED" /></label>
          <label><span>Volume</span><input type="range" min="0" max="1" step="0.05" data-set="audio.MASTER_VOLUME" /></label>
          <label><span>Touch controls</span>
            <select data-set="ui.TOUCH_CONTROLS"><option value="auto">auto</option><option value="always">always</option><option value="never">never</option></select>
          </label>
          <label><span>Party chat</span><input type="checkbox" data-set="party.CHAT_ENABLED_DEFAULT" /></label>
          <label><span>Debug readout</span><input type="checkbox" data-set="debug.DEBUG_HUD" /></label>
        </div>
        <p class="menu-keys">Keys: A/D move · Space jump · E item · R restart · Esc pause</p>
        <p class="menu-legal"><a href="privacy.html">Privacy</a> · <a href="terms.html">Terms</a></p>
        </div>
      </div>
    `;
    parent.appendChild(this.root);
    const $ = (sel) => this.root.querySelector(sel);

    // Name: typed freely, cleaned (trimmed / fallback) when saved.
    const nameInput = $('input[name=name]');
    nameInput.value = this.profile.name;
    nameInput.addEventListener('input', () => {
      this.profile.name = nameInput.value;
      saveProfile(this.profile);
    });
    nameInput.addEventListener('blur', () => {
      nameInput.value = cleanName(nameInput.value);
    });

    // Color swatches (arrow keys move the selection).
    const swatches = $('.menu-swatches');
    for (const color of C.player.BALL_COLOR_OPTIONS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'swatch';
      b.style.background = color;
      b.dataset.color = color;
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-label', color);
      b.addEventListener('click', () => this.setColor(color));
      swatches.appendChild(b);
    }
    swatches.addEventListener('keydown', (e) => {
      const list = C.player.BALL_COLOR_OPTIONS;
      const i = list.indexOf(this.profile.color);
      const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      this.setColor(list[(i + d + list.length) % list.length]);
      swatches.querySelector(`[data-color="${this.profile.color}"]`).focus();
    });
    this.setColor(this.profile.color);

    // Modes.
    const seedInput = $('input[name=seed]');
    const startStage = () => opts.onStage(seedInput.value.trim());
    seedInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') startStage();
    });
    this.root.addEventListener('click', (e) => {
      const cmd = e.target.closest('[data-cmd]')?.dataset.cmd;
      if (cmd === 'stage') startStage();
      if (cmd === 'daily') opts.onDaily();
      if (cmd === 'infinite') opts.onInfinite(seedInput.value.trim());
      if (cmd === 'settings') $('.menu-settings').hidden = !$('.menu-settings').hidden;
      if (cmd === 'party') {
        $('.menu-party').hidden = !$('.menu-party').hidden;
        if (!$('.menu-party').hidden) $('input[name=party]').focus();
      }
      if (cmd === 'party-new') location.search = 'party=new';
      if (cmd === 'editor') location.search = 'editor';
      if (cmd === 'levels') location.search = 'levels';
      if (cmd === 'leaderboards') location.search = 'leaderboards';
      if (cmd === 'party-join') joinParty();
      const watch = e.target.closest('[data-watch]')?.dataset.watch;
      if (watch) location.search = `run=${watch}`;
    });

    // Party: join by code (any case).
    const partyInput = $('input[name=party]');
    const joinParty = () => {
      const code = partyInput.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (code.length === C.party.PARTY_CODE_LENGTH) location.search = `party=${code}`;
      else partyInput.focus();
    };
    partyInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') joinParty();
    });

    // Your best recorded runs (watch them again).
    this.showReplays(today);

    // Settings (saved locally, applied to the config).
    for (const el of this.root.querySelectorAll('[data-set]')) {
      const [section, key] = el.dataset.set.split('.');
      const v = C[section][key];
      if (el.type === 'checkbox') el.checked = v;
      else el.value = String(v);
      el.addEventListener('change', () => {
        const value = el.type === 'checkbox' ? el.checked : el.type === 'range' ? Number(el.value) : el.value;
        saveSetting(section, key, value);
      });
    }

    this.startPreview($('.menu-preview'));
    $('.menu-primary').focus();
  }

  setColor(color) {
    this.profile.color = color;
    saveProfile(this.profile);
    for (const b of this.root.querySelectorAll('.swatch')) {
      const on = b.dataset.color === color;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    }
  }

  /** A ball rolling in place over a moving floor, in the chosen color. */
  startPreview(canvas) {
    const ctx = canvas.getContext('2d');
    const css = 140;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = css * dpr;
    canvas.height = css * dpr;
    let last = performance.now();
    let angle = 0;
    let offset = 0;
    const draw = (now) => {
      if (!this.root.isConnected) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const speed = 3; // presentation only: rolling speed of the preview (units/s)
      angle -= speed * dt;
      offset = (offset + speed * dt) % 2;
      const ppu = css / 4.2; // a ~4 unit wide window around the ball
      ctx.setTransform(dpr * ppu, 0, 0, -dpr * ppu, (dpr * css) / 2, dpr * css * 0.62);
      ctx.clearRect(-3, -3, 6, 6);
      // Floor with moving marks, so the roll reads.
      ctx.fillStyle = C.render.PLATFORM_FILL;
      ctx.fillRect(-2.2, -1.6, 4.4, 0.6);
      ctx.fillStyle = C.render.PLATFORM_TOP;
      for (let x = -3 - offset; x < 3; x += 2) ctx.fillRect(x, -1.06, 0.8, 0.06);
      drawBall(ctx, 0, 0, 1, angle, this.profile.color);
      requestAnimationFrame(draw);
    };
    requestAnimationFrame(draw);
  }

  /** "Watch" buttons for this device's best Daily (today) and Infinite runs. */
  async showReplays(today) {
    const el = this.root.querySelector('.menu-replays');
    const [daily] = await leaderboard.top(`daily:${today}`, 1);
    const [inf] = await leaderboard.top('infinite', 1);
    const parts = [];
    if (daily) parts.push(`<button type="button" data-watch="${daily.code}">▶ Watch your best Daily <small>${formatTime(daily.result.time)}</small></button>`);
    if (inf) parts.push(`<button type="button" data-watch="${inf.code}">▶ Watch your deepest run <small>depth ${Math.floor(inf.result.depth)}</small></button>`);
    el.innerHTML = parts.join('');
    el.hidden = !parts.length;
  }

}
