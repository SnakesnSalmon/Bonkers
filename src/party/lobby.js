/**
 * Party lobby: the code and invite link, the players (name, ball color,
 * host, ready, connection; mute others' chat), the host's mode and seed
 * pickers, ready-up, the host's Start (once everyone is ready), and chat.
 * Also shown to someone who joins while a race is running (they're in from
 * the next round).
 */
import { dailySeed } from '../modes/stageMode.js';
import { ChatBox, mutedNames, setMuted } from './chat.js';

const MODE_LABEL = { stage: 'Stage', daily: 'Daily', infinite: 'Infinite' };

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export class Lobby {
  /** @param {{onLeave: () => void}} opts */
  constructor(parent, room, opts) {
    this.room = room;
    this.root = document.createElement('div');
    this.root.id = 'party-lobby';
    this.root.innerHTML = `
      <div class="lobby-card">
        <div class="lobby-head">
          <h1>Party <span class="lobby-code"></span></h1>
          <button type="button" data-act="invite">🔗 Copy invite link</button>
        </div>
        <div class="lobby-body">
          <div class="lobby-left">
            <ul class="lobby-players"></ul>
            <div class="lobby-settings"></div>
            <div class="lobby-status"></div>
            <div class="lobby-actions">
              <button type="button" data-act="ready" class="lobby-ready">Ready</button>
              <button type="button" data-act="start" class="lobby-start">Start</button>
              <button type="button" data-act="leave">Leave</button>
            </div>
          </div>
          <div class="lobby-chat"></div>
        </div>
      </div>`;
    parent.appendChild(this.root);
    this.chat = new ChatBox(this.root.querySelector('.lobby-chat'), room);
    this.root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const act = b.dataset.act;
      const me = this.me;
      if (act === 'ready' && me) room.send('ready', { ready: !me.ready });
      if (act === 'start') room.send('start');
      if (act === 'leave') opts.onLeave();
      if (act === 'invite') this.copyInvite();
      if (act === 'mute') {
        setMuted(b.dataset.name, !mutedNames().has(b.dataset.name));
        this.render();
      }
      if (act === 'random') this.sendSettings(this.state.mode, String(Math.floor(Math.random() * 1e6)));
    });
    this.root.addEventListener('change', (e) => {
      if (e.target.name === 'mode') this.sendSettings(e.target.value, e.target.value === 'daily' ? dailySeed() : this.state.seed.startsWith('daily-') ? String(Math.floor(Math.random() * 1e6)) : this.state.seed);
      if (e.target.name === 'seed') this.sendSettings(this.state.mode, e.target.value);
    });
    this.onState = () => this.render();
    room.onStateChange(this.onState);
    this.render();
  }

  get state() {
    return this.room.state;
  }

  get me() {
    return this.state.players?.get(this.room.sessionId);
  }

  get isHost() {
    return this.state.hostId === this.room.sessionId;
  }

  sendSettings(mode, seed) {
    this.room.send('settings', { mode, seed: mode === 'daily' ? dailySeed() : seed });
  }

  async copyInvite() {
    const url = `${location.origin}${location.pathname}?party=${this.state.code}`;
    try {
      await navigator.clipboard.writeText(url);
      this.chat.add({ notice: true, text: 'Invite link copied: send it to your friends' });
    } catch {
      window.prompt('Send this link to your friends:', url);
    }
  }

  render() {
    const s = this.state;
    if (!s?.players) return;
    const $ = (sel) => this.root.querySelector(sel);
    $('.lobby-code').textContent = s.code;
    const muted = mutedNames();
    const list = [...s.players.entries()].sort((a, b) => a[1].order - b[1].order);
    $('.lobby-players').innerHTML = list
      .map(([id, p]) => {
        const mine = id === this.room.sessionId;
        const tags = [id === s.hostId ? '<span class="tag host" title="Host">👑</span>' : '', p.connected ? '' : '<span class="tag off">reconnecting…</span>', mine ? '<span class="tag you">you</span>' : ''].join('');
        const mute = mine ? '' : `<button type="button" class="mute" data-act="mute" data-name="${esc(p.name)}" title="${muted.has(p.name) ? 'Unmute' : 'Mute'} chat">${muted.has(p.name) ? '🔇' : '🔈'}</button>`;
        return `<li class="${p.ready ? 'ready' : ''}"><span class="dot" style="background:${esc(p.color)}"></span><span class="name">${esc(p.name)}</span>${tags}<span class="state">${p.ready ? 'Ready ✓' : '…'}</span>${mute}</li>`;
      })
      .join('');
    const host = this.isHost;
    const lobby = s.phase === 'lobby';
    const settingsHtml =
      host && lobby
        ? `<label>Mode <select name="mode">${Object.entries(MODE_LABEL).map(([k, v]) => `<option value="${k}" ${k === s.mode ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
           ${s.mode === 'daily' ? `<span class="seed">${esc(s.seed)}</span>` : `<label>Seed <input name="seed" value="${esc(s.seed)}" maxlength="32" spellcheck="false" autocomplete="off" /></label><button type="button" data-act="random" title="Random seed">🎲</button>`}`
        : `<span>Mode: <b>${MODE_LABEL[s.mode] ?? s.mode}</b></span> <span class="seed">seed ${esc(s.seed)}</span>`;
    // Rebuild only on a change, and never under the host's fingers.
    const typing = document.activeElement?.closest?.('.lobby-settings');
    if (settingsHtml !== this.settingsHtml && !typing) {
      $('.lobby-settings').innerHTML = settingsHtml;
      this.settingsHtml = settingsHtml;
    }
    const me = this.me;
    const everyone = list.filter(([, p]) => p.connected);
    const ready = everyone.filter(([, p]) => p.ready).length;
    let status = '';
    if (s.phase === 'lobby') status = host ? (ready === everyone.length ? 'Everyone is ready: start when you like' : `Waiting for everyone to be ready (${ready}/${everyone.length})`) : `Waiting for the host to start (${ready}/${everyone.length} ready)`;
    else if (s.phase === 'countdown') status = `Starting in ${s.countdown}…`;
    else if (s.phase === 'race') status = me?.racing ? 'Race in progress' : 'A race is running: you are in from the next one';
    else status = 'Results are in: waiting for the host (rematch)';
    $('.lobby-status').textContent = status;
    const readyBtn = $('.lobby-ready');
    readyBtn.hidden = !lobby;
    readyBtn.textContent = me?.ready ? 'Not ready' : 'Ready';
    readyBtn.classList.toggle('on', !!me?.ready);
    const startBtn = $('.lobby-start');
    startBtn.hidden = !host || !lobby;
    startBtn.disabled = ready !== everyone.length;
  }

  destroy() {
    this.room.onStateChange.remove(this.onState);
    this.chat.destroy();
    this.root.remove();
  }
}

export const partyModeLabel = (mode) => MODE_LABEL[mode] ?? mode;
