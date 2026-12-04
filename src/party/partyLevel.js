/**
 * Custom levels in parties (Milestone 10f), client side.
 *
 * The host sends a level to the party server (sendPartyLevel). Every player,
 * the host too, then fetches it from the server and checks it: the level is
 * parsed with the game's own loader and its levelHash must match the room's.
 * A mismatch (or a broken download) is fetched again. The checked level is
 * kept for the page (and in sessionStorage, so the reload back to the lobby
 * after a race doesn't download it again).
 *
 *   const pl = new PartyLevel(room, {onChange, onError})
 *   pl.level      the room's level once we have the right version, else null
 *   pl.ready      we have it
 *   sendPartyLevel(room, level, id)
 */
import { CONFIG as C } from '../config.js';
import { parseLevel } from '../level/format.js';
import { levelHash } from '../level/share.js';

const STORE = 'bonkers.partyLevel';
const RETRY_SECONDS = 2;

/** Send a level to the party (host only; the server checks it). */
export function sendPartyLevel(room, level, id = null) {
  const json = JSON.stringify(level);
  // Bytes, not characters: the server would drop the connection over a too-big message.
  if (new TextEncoder().encode(json).length > C.party.PARTY_MAX_LEVEL_BYTES) throw new Error(`That level is too big to race (over ${Math.round(C.party.PARTY_MAX_LEVEL_BYTES / 1000)} KB).`);
  room.send('level', { json, id: id ?? undefined });
}

/** Check a level download against the hash it should have. Returns the level, or null. */
export function checkPartyLevel(json, hash) {
  try {
    const { level } = parseLevel(json);
    return levelHash(level) === hash ? level : null;
  } catch {
    return null;
  }
}

export class PartyLevel {
  /**
   * @param {object} room
   * @param {{onChange?: () => void, onError?: (message: string) => void}} [opts]
   */
  constructor(room, opts = {}) {
    this.room = room;
    this.opts = opts;
    this.hash = null;
    this.level = null;
    this.askedAt = -Infinity;
    // Already downloaded on this page before (the reload after a race)?
    try {
      const saved = JSON.parse(sessionStorage.getItem(STORE) ?? 'null');
      const level = saved && checkPartyLevel(saved.json, saved.hash);
      if (level) {
        this.hash = saved.hash;
        this.level = level;
      }
    } catch {
      // nothing saved
    }
    this.unbind = [
      room.onMessage('levelData', (m) => this.received(m)),
      room.onMessage('levelError', (m) => opts.onError?.(String(m?.message ?? 'That level can’t be raced.'))),
    ];
    this.onState = () => this.check();
    room.onStateChange(this.onState);
    this.timer = setInterval(() => this.check(), 1000);
    this.check();
  }

  /** The room wants a level we don't have (the right version of): ask for it. */
  get wanted() {
    const h = this.room.state?.levelHash;
    return h && h !== this.hash ? h : null;
  }

  get ready() {
    const h = this.room.state?.levelHash;
    return !!h && h === this.hash && !!this.level;
  }

  check() {
    if (!this.wanted) return;
    const now = performance.now() / 1000;
    if (now - this.askedAt < RETRY_SECONDS) return;
    this.askedAt = now;
    this.room.send('getLevel');
  }

  received(msg) {
    const hash = String(msg?.hash ?? '');
    if (hash !== this.room.state?.levelHash) return; // an older level: the newer one is coming
    const level = typeof msg?.json === 'string' ? checkPartyLevel(msg.json, hash) : null;
    if (!level) {
      // Not the version everyone has: ask again shortly.
      this.askedAt = performance.now() / 1000 - RETRY_SECONDS + 0.5;
      return;
    }
    this.hash = hash;
    this.level = level;
    try {
      sessionStorage.setItem(STORE, JSON.stringify({ hash, json: msg.json }));
    } catch {
      // no storage: it's downloaded again after a reload
    }
    this.opts.onChange?.();
  }

  destroy() {
    clearInterval(this.timer);
    this.room.onStateChange.remove(this.onState);
    for (const off of this.unbind) off?.();
  }
}
