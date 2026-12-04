/**
 * A party race in progress, on this client. The game itself runs exactly as
 * in single player (own physics, own seed); this adds:
 *   - waiting for the countdown, then starting all together ('start');
 *   - sending our ball to the others PARTY_NETWORK_TICK_RATE times a second,
 *     and drawing theirs as ghosts (ghosts.js);
 *   - live placements; reporting our finish (stage) / run end (infinite);
 *   - infinite: perk popups don't pause, the game runs in slow motion
 *     (PARTY_PERK_SLOWMO_SCALE) for PARTY_PERK_CHOICE_TIME seconds, then the
 *     first card is picked; after our run ends, we watch the others (←/→);
 *   - the results screen (the host can call a rematch, or on a custom level
 *     go back to the lobby to pick the next level), chat, leaving.
 */
import { CONFIG as C } from '../config.js';
import { formatTime } from '../ui/hud.js';
import { GhostBuffer } from './ghosts.js';
import { ChatBox } from './chat.js';
import { PICK_LEVEL_KEY } from './lobby.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const now = () => performance.now() / 1000;

export class PartyRace {
  /**
   * @param {object} room  the Colyseus room
   * @param {HTMLElement} uiRoot
   * @param {{onLeave: () => void, onAutoPick: (i:number) => void}} opts
   */
  constructor(room, uiRoot, opts) {
    this.room = room;
    this.opts = opts;
    this.mode = room.state.mode;
    this.started = room.state.phase === 'race';
    this.ghosts = new GhostBuffer();
    this.sendAt = 0;
    this.sentFinish = false;
    this.sentOver = false;
    this.perkTime = 0;
    this.watch = null; // sessionId we spectate
    this.root = document.createElement('div');
    this.root.id = 'party-race';
    this.root.innerHTML = `
      <div class="race-board"></div>
      <div class="race-countdown" hidden></div>
      <div class="race-watch" hidden></div>
      <div class="race-perk-timer" hidden></div>
      <div class="race-menu" hidden>
        <div class="race-menu-title">Party ${esc(room.state.code)}</div>
        <button type="button" data-act="resume">Back to the race <small>Esc</small></button>
        <button type="button" data-act="end" class="host-only">End the race now</button>
        <button type="button" data-act="leave">Leave the party</button>
        <small>The race goes on while this is open.</small>
      </div>
      <div class="race-results" hidden></div>`;
    uiRoot.appendChild(this.root);
    const $ = (sel) => this.root.querySelector(sel);
    this.boardEl = $('.race-board');
    this.countEl = $('.race-countdown');
    this.watchEl = $('.race-watch');
    this.perkEl = $('.race-perk-timer');
    this.menuEl = $('.race-menu');
    this.resultsEl = $('.race-results');
    this.chat = new ChatBox(this.root, room, { compact: true });
    this.root.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'resume') this.menuEl.hidden = true;
      if (act === 'leave') opts.onLeave();
      if (act === 'rematch') room.send('rematch');
      if (act === 'next-level') {
        try {
          sessionStorage.setItem(PICK_LEVEL_KEY, '1'); // the lobby opens the level picker after the reload
        } catch {
          // no storage: pick from the lobby's Change level button
        }
        room.send('rematch');
      }
      if (act === 'end') {
        room.send('end');
        this.menuEl.hidden = true;
      }
    });
    this.unbind = [
      room.onMessage('ghost', (m) => this.ghosts.push(m, now())),
      room.onMessage('start', () => this.begin()),
    ];
    this.onState = () => this.stateChanged();
    room.onStateChange(this.onState);
  }

  get me() {
    return this.room.state.players.get(this.room.sessionId);
  }

  begin() {
    if (this.started) return;
    this.started = true;
    this.goUntil = now() + 0.8;
  }

  stateChanged() {
    const s = this.room.state;
    // Rematch: back to the lobby (a reload takes the same seat again).
    if (s.phase === 'lobby') location.reload();
    for (const id of this.ghosts.tracks.keys()) if (!s.players.has(id)) this.ghosts.remove(id);
  }

  /** Slow motion while a perk popup is open (infinite). */
  timeScale(game) {
    return game.mode.pendingPerk ? C.party.PARTY_PERK_SLOWMO_SCALE : 1;
  }

  /** May R restart now? (Stage: until we've finished. Infinite: never, a run is one life.) */
  allowRestart(game) {
    return this.mode !== 'infinite' && !game.mode.goalReached;
  }

  /** Keys during the race; returns true if used. */
  keydown(e, game) {
    if (this.chat.typing) return true;
    if (e.code === 'Escape') {
      this.menuEl.hidden = !this.menuEl.hidden;
      this.menuEl.querySelector('.host-only').hidden = this.room.state.hostId !== this.room.sessionId;
      return true;
    }
    if (e.code === 'Enter' || e.code === 'KeyT') {
      this.chat.open();
      e.preventDefault();
      return true;
    }
    if (this.watching(game) && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
      this.cycleWatch(e.code === 'ArrowRight' ? 1 : -1);
      return true;
    }
    return false;
  }

  /** Our race is over (finished or run ended): show the others. */
  watching(game) {
    return this.mode === 'infinite' ? !!game.mode.over : !!game.mode.goalReached;
  }

  /** Others still racing, in join order. */
  othersRacing() {
    return [...this.room.state.players.entries()]
      .filter(([id, p]) => id !== this.room.sessionId && p.racing && !p.over && !p.finished && this.ghosts.tracks.has(id))
      .sort((a, b) => a[1].order - b[1].order)
      .map(([id]) => id);
  }

  cycleWatch(dir) {
    const list = this.othersRacing();
    if (!list.length) return;
    const i = list.indexOf(this.watch);
    this.watch = list[(i + dir + list.length) % list.length];
  }

  /** Once per rendered frame. */
  frame(game, frameDt) {
    const s = this.room.state;
    const pl = game.player;
    const t = now();
    // Countdown / GO.
    if (s.phase === 'countdown') this.show(this.countEl, String(s.countdown));
    else if (this.started && t < (this.goUntil ?? 0)) this.show(this.countEl, 'GO!');
    else this.show(this.countEl, null);
    if (!this.started) return;
    // Our ball, to the others.
    if (t >= this.sendAt && s.phase === 'race') {
      this.sendAt = t + 1 / C.party.PARTY_NETWORK_TICK_RATE;
      const p = pl.position;
      const v = pl.velocity;
      this.room.send('pos', { x: p.x, y: p.y, vx: v.x, vy: v.y, a: pl.angle, r: game.attempt * 1000 + pl.respawnId, dead: pl.dead || !!game.mode.over, d: this.score(game) });
    }
    // Results of our own race.
    if (this.mode !== 'infinite' && game.mode.goalReached && !this.sentFinish) {
      this.sentFinish = true;
      this.room.send('finish', { time: game.mode.time(game) });
    }
    if (this.mode === 'infinite' && game.mode.over && !this.sentOver) {
      this.sentOver = true;
      this.room.send('over', { depth: game.mode.maxDepth });
    }
    // Perk popups: limited time, then the first card.
    if (game.mode.pendingPerk) {
      this.perkTime += frameDt;
      const left = C.party.PARTY_PERK_CHOICE_TIME - this.perkTime;
      this.show(this.perkEl, `Pick a perk: ${Math.max(0, Math.ceil(left))}`);
      if (left <= 0) this.opts.onAutoPick(0);
    } else {
      this.perkTime = 0;
      this.show(this.perkEl, null);
    }
    // Results: the race screen takes over (no solo goal / run-over banner, no spectating).
    this.root.parentElement?.classList.toggle('party-results', s.phase === 'results');
    // Watching the others.
    if (this.watching(game) && s.phase !== 'results') {
      const list = this.othersRacing();
      if (!list.includes(this.watch)) this.watch = list[0] ?? null;
      const name = this.watch ? s.players.get(this.watch)?.name : null;
      this.show(this.watchEl, name ? `Watching ${esc(name)} · ←/→ to switch` : s.phase === 'results' ? null : 'Waiting for the others…', true);
    } else {
      this.watch = null;
      this.show(this.watchEl, null);
    }
    this.boardT = (this.boardT ?? 0) - frameDt;
    if (this.boardT <= 0) {
      this.boardT = 0.25;
      this.renderBoard(game);
    }
    this.renderResults();
    this.chat.update();
  }

  show(el, text, html = false) {
    const key = text ?? '';
    if (el._shown === key) return;
    el._shown = key;
    el.hidden = text === null;
    if (text !== null) el[html ? 'innerHTML' : 'textContent'] = text;
  }

  /** Ghosts to draw now: [{x, y, a, color, name, dead}]. */
  ghostList() {
    const t = now();
    const out = [];
    this.room.state.players.forEach((p, id) => {
      if (id === this.room.sessionId) return;
      const g = this.ghosts.at(id, t);
      if (g) out.push({ ...g, color: p.color, name: p.name });
    });
    return out;
  }

  /**
   * Depth bar (party): every racer as a dot in their color, at their current
   * depth (or their final one once done). Stage: 0 = top, 1 = the goal.
   * Infinite: scaled to the deepest racer.
   * @returns {{frac:number, color:string, mine:boolean, name:string}[]}
   */
  depthDots(game) {
    const s = this.room.state;
    const t = now();
    const list = [];
    s.players.forEach((p, id) => {
      if (!p.racing) return;
      const mine = id === this.room.sessionId;
      const done = this.mode === 'infinite' ? p.over || (mine && game.mode.over) : p.finished || (mine && game.mode.goalReached);
      let depth;
      if (mine) depth = done ? this.score(game) : -game.player.position.y;
      else {
        const g = done ? null : this.ghosts.at(id, t);
        depth = g ? -g.y : p.depth;
      }
      list.push({ depth: Math.max(0, depth), color: p.color, mine, name: p.name });
    });
    const scale = this.mode === 'infinite' ? Math.max(100, ...list.map((d) => d.depth)) * 1.15 : game.mode.stageDepth || 1;
    return list.map((d) => ({ ...d, frac: Math.min(1, d.depth / scale) }));
  }

  /** What the camera follows while we watch someone (or null: our own ball). */
  followTarget() {
    if (!this.watch) return null;
    return this.ghosts.at(this.watch, now());
  }

  /** Our depth for the placements: the deepest point we touched a platform at (not where a fall took us). */
  score(game) {
    return this.mode === 'infinite' ? game.mode.maxDepth ?? 0 : game.deepestTouch ?? 0;
  }

  /** Live placements: stage = finished by time, then by depth; infinite = by depth. */
  ranking(game) {
    const s = this.room.state;
    const rows = [];
    s.players.forEach((p, id) => {
      if (!p.racing && s.phase !== 'lobby') return;
      const mine = id === this.room.sessionId;
      const depth = mine && game.player ? Math.max(p.depth, this.score(game)) : p.depth;
      rows.push({ id, name: p.name, color: p.color, finished: p.finished, time: p.time, depth, over: p.over, connected: p.connected, place: p.place, mine });
    });
    const inf = this.mode === 'infinite';
    rows.sort((a, b) => {
      if (a.place && b.place) return a.place - b.place;
      if (inf) return b.depth - a.depth;
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      return a.finished ? a.time - b.time : b.depth - a.depth;
    });
    return rows;
  }

  renderBoard(game) {
    const rows = this.ranking(game);
    const html = rows
      .map((r, i) => {
        const v = this.mode === 'infinite' ? `${Math.floor(r.depth)}${r.over ? ' ✝' : ''}` : r.finished ? formatTime(r.time) : `${Math.floor(r.depth)} m`;
        return `<li class="${r.mine ? 'mine' : ''}${r.connected ? '' : ' off'}"><b>${i + 1}</b><span class="dot" style="background:${esc(r.color)}"></span><span class="name">${esc(r.name)}</span><span class="v">${v}</span></li>`;
      })
      .join('');
    if (html !== this.boardHtml) {
      this.boardHtml = html;
      this.boardEl.innerHTML = `<ol>${html}</ol>`;
    }
  }

  renderResults() {
    const s = this.room.state;
    const show = s.phase === 'results';
    if (!show) {
      this.resultsEl.hidden = true;
      this.resultsHtml = null;
      return;
    }
    const rows = this.ranking({ mode: {} }).filter((r) => r.place);
    const inf = this.mode === 'infinite';
    const host = s.hostId === this.room.sessionId;
    const html = `
      <div class="results-title">${rows[0] ? `${esc(rows[0].name)} wins!` : 'Results'}</div>
      <ol>${rows
        .map((r) => `<li class="${r.mine ? 'mine' : ''}"><b>${r.place}</b><span class="dot" style="background:${esc(r.color)}"></span><span class="name">${esc(r.name)}</span><span class="v">${inf ? `depth ${Math.floor(r.depth)}` : r.finished ? formatTime(r.time) : `DNF · ${Math.floor(r.depth)} m`}</span></li>`)
        .join('')}</ol>
      <div class="results-actions">${host ? `<button type="button" data-act="rematch">Rematch</button>${this.mode === 'level' ? '<button type="button" data-act="next-level">Next level</button>' : ''}` : '<span>Waiting for the host…</span>'}<button type="button" data-act="leave">Leave</button></div>`;
    if (html !== this.resultsHtml) {
      this.resultsHtml = html;
      this.resultsEl.innerHTML = html;
    }
    this.resultsEl.hidden = false;
  }

  destroy() {
    for (const off of this.unbind) off?.();
    this.room.onStateChange.remove(this.onState);
    this.chat.destroy();
    this.root.remove();
  }
}
