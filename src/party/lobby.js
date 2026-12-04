/**
 * Party lobby: the code and invite link, the players (name, ball color,
 * host, ready, connection; mute others' chat), the host's mode and seed
 * pickers, ready-up, the host's Start (once everyone is ready), and chat.
 * Also shown to someone who joins while a race is running (they're in from
 * the next round).
 *
 * Custom levels (10f): the host picks one (My levels, the editor's draft, or a
 * pasted share code / level link) and it goes through the party server. Every
 * player sees its name, author, a small picture and its custom rules, and can
 * only be Ready once their game has downloaded and checked it (partyLevel.js).
 */
import { dailySeed } from '../modes/stageMode.js';
import { load } from '../core/storage.js';
import { parseLevel } from '../level/format.js';
import { decodeLevelCode } from '../level/share.js';
import { getClient } from '../online/supabase.js';
import { fetchLevel, rulesText } from '../online/levels.js';
import { drawLevelPreview } from '../online/preview.js';
import { ChatBox, mutedNames, setMuted } from './chat.js';
import { sendPartyLevel } from './partyLevel.js';

const MODE_LABEL = { stage: 'Stage', daily: 'Daily', infinite: 'Infinite', level: 'Custom level' };
/** Set before the host's "Next level" rematch: the lobby opens the level picker after the reload. */
export const PICK_LEVEL_KEY = 'bonkers.partyPickLevel';
const PUBLISHED_ID = /(?:[?&]levelId=|^)([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:[&#\s]|$)/i;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export class Lobby {
  /** @param {{onLeave: () => void, partyLevel: import('./partyLevel.js').PartyLevel}} opts */
  constructor(parent, room, opts) {
    this.room = room;
    this.partyLevel = opts.partyLevel;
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
            <div class="lobby-level" hidden></div>
            <div class="lobby-picker" hidden></div>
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
      if (act === 'ready' && me) room.send('ready', { ready: !me.ready, level: this.partyLevel?.hash ?? '' });
      if (act === 'start') room.send('start');
      if (act === 'leave') opts.onLeave();
      if (act === 'invite') this.copyInvite();
      if (act === 'mute') {
        setMuted(b.dataset.name, !mutedNames().has(b.dataset.name));
        this.render();
      }
      if (act === 'random') this.sendSettings(this.state.mode, String(Math.floor(Math.random() * 1e6)));
      if (act === 'pick') this.openPicker(true);
      if (act === 'pick-close') this.openPicker(false);
      if (act === 'pick-mine') this.pickLevel(() => load('myLevels', {})[b.dataset.id]?.level);
      if (act === 'pick-draft') this.pickLevel(() => load('editorDraft', null));
      if (act === 'pick-paste') this.pickPasted();
    });
    this.root.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.name === 'paste') this.pickPasted();
    });
    this.root.addEventListener('change', (e) => {
      if (e.target.name === 'mode' && e.target.value === 'level' && !this.state.levelHash) {
        // No level sent yet: pick one first (the mode changes once it's in).
        e.target.value = this.state.mode;
        this.openPicker(true);
      } else if (e.target.name === 'mode') this.sendSettings(e.target.value, e.target.value === 'daily' ? dailySeed() : this.state.seed.startsWith('daily-') ? String(Math.floor(Math.random() * 1e6)) : this.state.seed);
      if (e.target.name === 'seed') this.sendSettings(this.state.mode, e.target.value);
    });
    // Back from a "Next level" rematch: straight to the picker (once the room's state is in).
    try {
      this.pickOnJoin = !!sessionStorage.getItem(PICK_LEVEL_KEY);
      sessionStorage.removeItem(PICK_LEVEL_KEY);
    } catch {
      this.pickOnJoin = false;
    }
    this.onState = () => this.render();
    room.onStateChange(this.onState);
    this.render();
  }

  /** A line in the chat (only for us). */
  notice(text) {
    this.chat.add({ notice: true, text });
  }

  // --- Custom level picker (host) ---------------------------------------------

  openPicker(on) {
    const el = this.root.querySelector('.lobby-picker');
    el.hidden = !on;
    if (!on) return;
    const mine = Object.entries(load('myLevels', {}))
      .filter(([, e]) => e?.level)
      .sort((a, b) => (b[1].savedAt ?? 0) - (a[1].savedAt ?? 0));
    const draft = load('editorDraft', null);
    el.innerHTML = `
      <div class="picker-head"><b>Pick a level to race</b><button type="button" data-act="pick-close">✕</button></div>
      <label class="picker-paste">Share code or level link
        <span><input name="paste" placeholder="Paste a code, a level link or a published level's link" spellcheck="false" autocomplete="off" /><button type="button" data-act="pick-paste">Use</button></span>
      </label>
      ${draft ? `<button type="button" class="picker-item" data-act="pick-draft">✏️ The level editor's current level: <b>${esc(draft.name || 'Untitled level')}</b></button>` : ''}
      <div class="picker-list">${
        mine.length
          ? mine.map(([id, e]) => `<button type="button" class="picker-item" data-act="pick-mine" data-id="${esc(id)}">${esc(e.level.name || 'Untitled level')}</button>`).join('')
          : '<p class="picker-empty">No levels in My levels yet (make some in the level editor).</p>'
      }</div>`;
  }

  /** Check a level here first (clearer errors), then send it to the party. */
  pickLevel(get, id = null) {
    try {
      const raw = get();
      if (!raw) throw new Error('That level is gone.');
      const { level } = parseLevel(typeof raw === 'string' ? raw : JSON.stringify(raw));
      sendPartyLevel(this.room, level, id);
      this.openPicker(false);
      this.notice(`Level sent: ${level.name}`);
    } catch (err) {
      this.notice(`That level can't be raced: ${err.message}`);
    }
  }

  /** A pasted share code or link; a published level's link (or id) is fetched. */
  async pickPasted() {
    const input = this.root.querySelector('.lobby-picker input[name=paste]');
    const text = input?.value.trim() ?? '';
    if (!text) return;
    const published = PUBLISHED_ID.exec(text);
    if (!published) {
      this.pickLevel(() => decodeLevelCode(text).level);
      return;
    }
    try {
      const client = await getClient();
      if (!client) throw new Error("online levels aren't set up in this copy of the game");
      const { level } = await fetchLevel(client, published[1]);
      this.pickLevel(() => level, published[1]);
    } catch (err) {
      this.notice(`Couldn't load that level: ${err.message}`);
    }
  }

  /** The custom level everyone races: name, author, picture, rules; or "Downloading…". */
  renderLevel() {
    const s = this.state;
    const el = this.root.querySelector('.lobby-level');
    const on = s.mode === 'level' && !!s.levelHash;
    const pl = this.partyLevel;
    const have = !!pl?.ready;
    const host = this.isHost && s.phase === 'lobby';
    const key = on ? `${s.levelHash}|${have}|${host}|${s.levelName}|${s.levelAuthor}|${s.levelId}` : '';
    if (key === this.levelKey) return;
    this.levelKey = key;
    el.hidden = !on;
    if (!on) {
      el.innerHTML = '';
      return;
    }
    const rules = have ? rulesText(pl.level) : [];
    const name = esc(s.levelName || 'Untitled level');
    el.innerHTML = `
      <canvas class="lobby-level-pic"></canvas>
      <div class="lobby-level-info">
        <div class="lobby-level-name">${s.levelId ? `<a href="?levelId=${esc(s.levelId)}" target="_blank" rel="noopener">${name}</a>` : name}</div>
        ${s.levelAuthor ? `<div class="lobby-level-by">by ${esc(s.levelAuthor)}</div>` : ''}
        ${have ? '' : '<div class="lobby-level-wait">Downloading the level…</div>'}
        ${rules.length ? `<div class="lv-rules"><b>Custom rules</b><ul>${rules.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>` : ''}
        ${host ? '<button type="button" data-act="pick">Change level</button>' : ''}
      </div>`;
    if (have) drawLevelPreview(el.querySelector('canvas'), pl.level, 64, 110);
    else el.querySelector('canvas').hidden = true;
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
           ${s.mode === 'level' ? '' : s.mode === 'daily' ? `<span class="seed">${esc(s.seed)}</span>` : `<label>Seed <input name="seed" value="${esc(s.seed)}" maxlength="32" spellcheck="false" autocomplete="off" /></label><button type="button" data-act="random" title="Random seed">🎲</button>`}`
        : `<span>Mode: <b>${MODE_LABEL[s.mode] ?? s.mode}</b></span> ${s.mode === 'level' ? '' : `<span class="seed">seed ${esc(s.seed)}</span>`}`;
    // Rebuild only on a change, and never under the host's fingers.
    const typing = document.activeElement?.closest?.('.lobby-settings');
    if (settingsHtml !== this.settingsHtml && !typing) {
      $('.lobby-settings').innerHTML = settingsHtml;
      this.settingsHtml = settingsHtml;
    }
    this.renderLevel();
    if (this.pickOnJoin && s.hostId) {
      this.pickOnJoin = false;
      if (host && lobby) this.openPicker(true);
    }
    if (!host || !lobby) this.root.querySelector('.lobby-picker').hidden = true;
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
    // A custom level: ready only once we have it (the server checks the fingerprint too).
    readyBtn.disabled = s.mode === 'level' && !me?.ready && !this.partyLevel?.ready;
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
