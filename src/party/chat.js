/**
 * Party chat (text only; party members only). The server filters words, caps
 * the length (CHAT_MAX_LENGTH) and the rate (CHAT_RATE_LIMIT); here: showing
 * messages, typing (Enter or T opens the input in a race, Enter sends, Esc
 * closes), and muting players (by name, remembered on this device).
 * Turned off entirely with the "Party chat" setting (CHAT_ENABLED_DEFAULT).
 */
import { CONFIG as C } from '../config.js';
import { load, save } from '../core/storage.js';

const KEEP = 40; // messages kept
const FADE = 8; // seconds a message stays visible in a race (the lobby keeps them)

export function mutedNames() {
  return new Set(load('partyMuted', []));
}

export function setMuted(name, muted) {
  const set = mutedNames();
  if (muted) set.add(name);
  else set.delete(name);
  save('partyMuted', [...set]);
}

export class ChatBox {
  /**
   * @param {HTMLElement} parent
   * @param {object} room  Colyseus room
   * @param {{compact?: boolean}} [opts]  compact: the in-race overlay (fading lines, input on demand)
   */
  constructor(parent, room, opts = {}) {
    this.room = room;
    this.compact = !!opts.compact;
    this.enabled = C.party.CHAT_ENABLED_DEFAULT;
    this.root = document.createElement('div');
    this.root.className = `party-chat${this.compact ? ' compact' : ''}`;
    this.root.innerHTML = `
      <div class="party-chat-lines" aria-live="polite"></div>
      <input class="party-chat-input" maxlength="${C.party.CHAT_MAX_LENGTH}" placeholder="${this.enabled ? 'Say something (Enter)' : 'Chat is off (Settings)'}" ${this.enabled ? '' : 'disabled'} spellcheck="false" autocomplete="off" />`;
    parent.appendChild(this.root);
    this.linesEl = this.root.querySelector('.party-chat-lines');
    this.input = this.root.querySelector('.party-chat-input');
    if (this.compact) this.input.hidden = true;
    this.lines = [];
    this.input.addEventListener('keydown', (e) => {
      e.stopPropagation(); // typing never reaches the game's keys
      if (e.key === 'Enter') {
        const text = this.input.value.trim();
        if (text) room.send('chat', { text });
        this.input.value = '';
        if (this.compact) this.close();
      } else if (e.key === 'Escape') {
        this.input.value = '';
        this.close();
      }
    });
    this.unbind = [room.onMessage('chat', (m) => this.add(m)), room.onMessage('notice', (m) => this.add({ notice: true, text: m.text }))];
  }

  /** Race overlay: open the input (Enter / T). */
  open() {
    if (!this.enabled) return;
    this.input.hidden = false;
    this.input.focus();
    this.root.classList.add('typing');
  }

  close() {
    this.input.blur();
    if (this.compact) this.input.hidden = true;
    this.root.classList.remove('typing');
  }

  get typing() {
    return document.activeElement === this.input;
  }

  add(m) {
    if (!m.notice && (!this.enabled || mutedNames().has(m.name))) return;
    this.lines.push({ ...m, at: performance.now() });
    if (this.lines.length > KEEP) this.lines.shift();
    const el = document.createElement('div');
    el.className = m.notice ? 'line notice' : 'line';
    if (m.notice) el.textContent = m.text;
    else {
      const who = document.createElement('b');
      who.textContent = `${m.name}: `;
      who.style.color = m.color || '#fff';
      el.append(who, document.createTextNode(m.text));
    }
    el.dataset.at = String(performance.now());
    this.linesEl.appendChild(el);
    while (this.linesEl.children.length > KEEP) this.linesEl.firstChild.remove();
    this.linesEl.scrollTop = this.linesEl.scrollHeight;
  }

  /** Race overlay: fade old lines (call once per frame). */
  update() {
    if (!this.compact) return;
    const now = performance.now();
    for (const el of this.linesEl.children) {
      const age = (now - Number(el.dataset.at)) / 1000;
      el.style.opacity = this.typing ? '1' : String(Math.max(0, Math.min(1, FADE - age)));
    }
  }

  destroy() {
    for (const off of this.unbind) off?.();
    this.root.remove();
  }
}
