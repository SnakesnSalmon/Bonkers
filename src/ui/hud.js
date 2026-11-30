/**
 * HUD overlay (DOM): title, seed (enter your own or roll a new one), death
 * count, goal banner, a debug readout for tuning, a controls hint and the
 * tuning-panel button. Timer, depth progress, best times, items and modifiers
 * arrive in later milestones.
 *
 * Fall danger has no meter: the screen loses color (renderer) and a whoosh
 * plays (audio) as the fall speed approaches the lethal impact speed.
 */
import { CONFIG as C } from '../config.js';
import { dangerLevel } from '../render/danger.js';

const DEBUG_INTERVAL = 0.1; // seconds between debug-text refreshes (presentation only)

export class Hud {
  /**
   * @param {HTMLElement} parent
   * @param {{modeLabel:string, seed?:string, onSeed?:(seed:string)=>void, onRandomSeed?:()=>void}} opts
   */
  constructor(parent, opts) {
    this.root = document.createElement('div');
    this.root.id = 'hud';
    const seedRow = opts.seed !== undefined
      ? `<form class="hud-seed" autocomplete="off">
           <label>Seed <input name="seed" maxlength="24" spellcheck="false" /></label>
           <button type="submit" title="Play this seed">Go</button>
           <button type="button" data-cmd="random" title="New random seed (N)">🎲</button>
         </form>`
      : '';
    this.root.innerHTML = `
      <div class="hud-top-left">
        <div class="hud-title">Bonkers <span>${opts.modeLabel}</span></div>
        ${seedRow}
        <div class="hud-stats"><span class="hud-deaths">Deaths 0</span></div>
        <pre class="hud-debug"></pre>
      </div>
      <button class="hud-tune" type="button" title="Tuning panel (\`)">⚙</button>
      <div class="hud-map-hint" hidden>MAP VIEW: scroll or drag to look around (Shift+scroll: sideways) · M to return</div>
      <div class="hud-goal" hidden>GOAL!<small>R restart · N new seed</small></div>
      <div class="hud-hint">A/D move · Space jump (hold = higher) · R restart · N new seed · M map · G paths · F fly · \` tuning</div>
    `;
    parent.appendChild(this.root);
    const $ = (sel) => this.root.querySelector(sel);
    this.debugEl = $('.hud-debug');
    this.deathsEl = $('.hud-deaths');
    this.goalEl = $('.hud-goal');
    this.mapHintEl = $('.hud-map-hint');
    $('.hud-tune').addEventListener('click', () => this.onTuneClick?.());
    const form = $('.hud-seed');
    if (form) {
      form.seed.value = opts.seed;
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const v = form.seed.value.trim();
        if (v) opts.onSeed?.(v);
      });
      form.querySelector('[data-cmd=random]').addEventListener('click', () => opts.onRandomSeed?.());
      // Typing in the seed box must not drive the ball.
      form.addEventListener('keydown', (e) => e.stopPropagation());
    }
    this.onTuneClick = null;
    this.timer = 0;
    this.fpsFrames = 0;
    this.fpsTime = 0;
    this.fps = 0;
    this.shownDeaths = -1;
  }

  /** Show/hide the map-view hint. */
  setMapView(on) {
    this.mapHintEl.hidden = !on;
  }

  update(game, frameDt) {
    if (game.deaths !== this.shownDeaths) {
      this.shownDeaths = game.deaths;
      this.deathsEl.textContent = `Deaths ${game.deaths}`;
    }
    const goal = !!game.mode.goalReached;
    if (goal === this.goalEl.hidden) this.goalEl.hidden = !goal;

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
