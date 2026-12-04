/**
 * Party room (Milestone 8): friends race the same seed together.
 *
 * Joined only by its short code (the room id) or a link with it: no public
 * matchmaking. Up to PARTY_MAX_PLAYERS.
 *
 * Phases:
 *   lobby      players, ready-up; the host picks mode (stage/daily/infinite) and
 *              seed, or a custom level (Milestone 10f, below)
 *   countdown  PARTY_COUNTDOWN seconds after the host starts (everyone ready)
 *   race       each client runs its own physics; positions are relayed to the
 *              others (ghosts); the room keeps progress and placements
 *   results    times/depths and places; the host can call a rematch (-> lobby)
 *
 * Stage / daily: first to the goal wins; the race ends when everyone still
 * connected has finished (or the host ends it). Infinite: deepest run wins;
 * it ends when every connected player's run is over.
 *
 * The server checks basics only: room membership (Colyseus), rate limits,
 * plausible positions, chat length/rate and a word filter. Full anti-cheat
 * comes with run recordings (replay/runs.js verifyRun) later.
 *
 * Custom levels (mode 'level', Milestone 10f): the host sends the level JSON
 * ('level', at most PARTY_MAX_LEVEL_BYTES; a published one also names its id).
 * The server checks it with the game's own loader (parseLevel), keeps it, and
 * puts its fingerprint (levelHash), name, author, id and width in the state.
 * Each player asks for it ('getLevel' -> 'levelData'), checks the hash
 * itself, and can only be ready with the right hash, so everyone races the
 * same version. Stage, daily and infinite are unchanged.
 *
 * Reconnects: a dropped player may come back within PARTY_RECONNECT_GRACE
 * seconds (same seat, same results). If the host leaves, the next player
 * (by join order) becomes host.
 */
import { Room } from '@colyseus/core';
import { schema, t } from '@colyseus/schema';
import { CONFIG as C } from '../src/config.js';
import { parseLevel } from '../src/level/format.js';
import { levelHash } from '../src/level/share.js';

const P = () => C.party;
const MODES = ['stage', 'daily', 'infinite', 'level'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L

export const PartyPlayer = schema(
  {
    name: t.string(),
    color: t.string(),
    order: t.number(), // join order (host succession)
    ready: t.boolean(),
    connected: t.boolean(),
    racing: t.boolean(), // in the current race (joined before it started)
    finished: t.boolean(), // stage: reached the goal
    time: t.number(), // stage: finish time (seconds)
    depth: t.number(), // deepest point reached this race
    over: t.boolean(), // infinite: run ended
    place: t.number(), // results: 1 = winner (0 = not placed)
  },
  'PartyPlayer',
);

export const PartyState = schema(
  {
    phase: t.string(),
    code: t.string(),
    hostId: t.string(),
    mode: t.string(),
    seed: t.string(),
    round: t.number(),
    countdown: t.number(), // seconds left (countdown phase)
    players: t.map(PartyPlayer),
    // Custom level (mode 'level'): its fingerprint and what the lobby shows.
    levelHash: t.string(),
    levelName: t.string(),
    levelAuthor: t.string(),
    levelId: t.string(), // a published level's id ('' = a draft or share code)
    levelWidth: t.number(),
  },
  'PartyState',
);

/** Clean a player name like the menu does (trim, cap, fallback). */
function cleanName(name) {
  const n = String(name ?? '').trim().slice(0, C.player.NAME_MAX_LENGTH).trim();
  return n || C.player.DEFAULT_PLAYER_NAME;
}

function cleanColor(color) {
  return C.player.BALL_COLOR_OPTIONS.includes(color) ? color : C.player.BALL_COLOR_OPTIONS[0];
}

/** Mask filtered words (whole words, any case) with asterisks. */
export function filterChat(text) {
  let out = String(text ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, P().CHAT_MAX_LENGTH);
  for (const w of P().CHAT_FILTER_WORDS) {
    // Whole words, with common endings ("dickens" stays, "fucking" doesn't).
    const word = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`\\b${word}(?:s|es|ed|er|ers|ing|y)?\\b`, 'gi'), (m) => '*'.repeat(m.length));
  }
  return out;
}

const finite = (...v) => v.every((x) => typeof x === 'number' && Number.isFinite(x));

export class PartyRoom extends Room {
  async onCreate(options) {
    this.maxClients = P().PARTY_MAX_PLAYERS;
    this.roomId = options?.code ?? (await this.uniqueCode());
    this.state = new PartyState();
    this.state.phase = 'lobby';
    this.state.code = this.roomId;
    this.state.mode = 'stage';
    this.state.seed = String(Math.floor(Math.random() * 1e6));
    this.state.round = 0;
    this.state.levelHash = '';
    this.state.levelName = '';
    this.state.levelAuthor = '';
    this.state.levelId = '';
    this.state.levelWidth = 0;
    this.levelJson = null; // the custom level (checked, as JSON text)
    this.levelTop = 50; // highest y a ball can plausibly be at
    this.joins = 0;
    /** sessionId -> {lastPos: {x, y, r, at}, posTimes: number[], chatAt: number} */
    this.net = new Map();
    this.setPatchRate(100);

    this.onMessage('settings', (client, msg) => this.onSettings(client, msg));
    this.onMessage('ready', (client, msg) => this.onReady(client, msg));
    this.onMessage('start', (client) => this.onStart(client));
    this.onMessage('pos', (client, msg) => this.onPos(client, msg));
    this.onMessage('finish', (client, msg) => this.onFinish(client, msg));
    this.onMessage('over', (client, msg) => this.onOver(client, msg));
    this.onMessage('forfeit', (client) => this.onForfeit(client));
    this.onMessage('end', (client) => this.isHost(client) && this.state.phase === 'race' && this.endRace());
    this.onMessage('rematch', (client) => this.onRematch(client));
    this.onMessage('chat', (client, msg) => this.onChat(client, msg));
    this.onMessage('level', (client, msg) => this.onLevel(client, msg));
    this.onMessage('getLevel', (client) => this.onGetLevel(client));
    this.onMessage('*', () => {}); // unknown messages: ignored
  }

  async uniqueCode() {
    // The server picks codes (Math.random is fine here: nothing about the game
    // simulation depends on it).
    for (let i = 0; i < 50; i++) {
      let code = '';
      for (let k = 0; k < P().PARTY_CODE_LENGTH; k++) code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
      const taken = await import('@colyseus/core').then(({ matchMaker }) => matchMaker.getRoomById(code)).catch(() => null);
      if (!taken) return code;
    }
    throw new Error('no free party code');
  }

  isHost(client) {
    return client.sessionId === this.state.hostId;
  }

  onJoin(client, options) {
    const p = new PartyPlayer();
    p.name = cleanName(options?.name);
    p.color = cleanColor(options?.color);
    p.order = this.joins++;
    p.ready = false;
    p.connected = true;
    p.racing = false;
    this.resetProgress(p);
    this.state.players.set(client.sessionId, p);
    this.net.set(client.sessionId, { posTimes: [], chatAt: -Infinity, lastPos: null, levelAt: -Infinity });
    if (!this.state.hostId) this.state.hostId = client.sessionId;
    this.notice(`${p.name} joined`);
  }

  /** Dropped without saying goodbye: keep the seat for PARTY_RECONNECT_GRACE seconds. */
  async onDrop(client) {
    const p = this.state.players.get(client.sessionId);
    if (p) p.connected = false;
    try {
      await this.allowReconnection(client, P().PARTY_RECONNECT_GRACE);
    } catch {
      // Gave up waiting: onLeave removes the player.
    }
  }

  onReconnect(client) {
    const p = this.state.players.get(client.sessionId);
    if (p) {
      p.connected = true;
      this.notice(`${p.name} is back`);
    }
  }

  onLeave(client) {
    const p = this.state.players.get(client.sessionId);
    this.state.players.delete(client.sessionId);
    this.net.delete(client.sessionId);
    if (p) this.notice(`${p.name} left`);
    if (this.state.hostId === client.sessionId) this.passHost();
    this.checkRaceEnd();
  }

  /** The next player by join order becomes host. */
  passHost() {
    let next = null;
    this.state.players.forEach((p, id) => {
      if (!next || p.order < next.p.order) next = { id, p };
    });
    this.state.hostId = next ? next.id : '';
    if (next) this.notice(`${next.p.name} is the host now`);
  }

  notice(text) {
    this.broadcast('notice', { text });
  }

  resetProgress(p) {
    p.finished = false;
    p.time = 0;
    p.depth = 0;
    p.over = false;
    p.place = 0;
  }

  // --- Lobby ------------------------------------------------------------------

  onSettings(client, msg) {
    if (!this.isHost(client) || this.state.phase !== 'lobby') return;
    // A custom level only once one has been sent.
    if (MODES.includes(msg?.mode) && (msg.mode !== 'level' || this.levelJson)) this.state.mode = msg.mode;
    if (typeof msg?.seed === 'string') this.state.seed = msg.seed.trim().slice(0, 32) || this.state.seed;
    // Settings changed: everyone confirms again.
    this.state.players.forEach((p) => (p.ready = false));
  }

  onReady(client, msg) {
    const p = this.state.players.get(client.sessionId);
    if (!p || this.state.phase !== 'lobby') return;
    // A custom level: ready only with the level itself (the right version).
    if (msg?.ready && this.state.mode === 'level' && msg.level !== this.state.levelHash) return;
    p.ready = !!msg?.ready;
  }

  /** The host sends a custom level: checked like any level from a player, then kept. */
  onLevel(client, msg) {
    if (!this.isHost(client) || this.state.phase !== 'lobby') return;
    const json = typeof msg?.json === 'string' ? msg.json : '';
    if (!json || json.length > P().PARTY_MAX_LEVEL_BYTES) {
      client.send('levelError', { message: `That level is too big to race (over ${Math.round(P().PARTY_MAX_LEVEL_BYTES / 1000)} KB).` });
      return;
    }
    let level;
    try {
      level = parseLevel(json).level;
    } catch (err) {
      client.send('levelError', { message: `That level can't be raced: ${err?.message ?? 'it is broken'}` });
      return;
    }
    this.levelJson = JSON.stringify(level);
    this.levelTop = Math.max(level.start.y, ...level.platforms.flatMap((pf) => pf.points.map((q) => q[1]))) + 50;
    this.state.levelHash = levelHash(level);
    this.state.levelName = level.name;
    this.state.levelAuthor = level.author ?? '';
    this.state.levelId = typeof msg?.id === 'string' && UUID.test(msg.id) ? msg.id : '';
    this.state.levelWidth = level.stageWidth;
    this.state.mode = 'level';
    this.state.players.forEach((p) => (p.ready = false));
  }

  /** A player asks for the custom level (at most a few times a second). */
  onGetLevel(client) {
    const net = this.net.get(client.sessionId);
    if (!net || !this.levelJson) return;
    const now = this.clock.currentTime;
    if (now - net.levelAt < 500) return;
    net.levelAt = now;
    client.send('levelData', { hash: this.state.levelHash, json: this.levelJson });
  }

  allReady() {
    let n = 0;
    let ready = true;
    this.state.players.forEach((p) => {
      if (!p.connected) return;
      n++;
      if (!p.ready) ready = false;
    });
    return n > 0 && ready;
  }

  onStart(client) {
    if (!this.isHost(client) || this.state.phase !== 'lobby' || !this.allReady()) return;
    this.state.phase = 'countdown';
    this.state.countdown = P().PARTY_COUNTDOWN;
    this.state.round++;
    this.state.players.forEach((p) => {
      this.resetProgress(p);
      p.racing = p.connected;
    });
    this.broadcast('countdown', { seconds: P().PARTY_COUNTDOWN });
    this.countdownTimer = this.clock.setInterval(() => {
      this.state.countdown--;
      if (this.state.countdown > 0) return;
      this.countdownTimer.clear();
      this.state.phase = 'race';
      this.raceStartedAt = this.clock.currentTime;
      this.broadcast('start', { mode: this.state.mode, seed: this.state.seed, round: this.state.round, level: this.state.mode === 'level' ? this.state.levelHash : '' });
    }, 1000);
  }

  // --- Race -------------------------------------------------------------------

  /** Position update: sanity checks, then relayed to everyone else as a ghost. */
  onPos(client, msg) {
    if (this.state.phase !== 'race') return;
    const p = this.state.players.get(client.sessionId);
    const net = this.net.get(client.sessionId);
    if (!p || !net || !p.racing) return;
    const now = this.clock.currentTime;
    // Rate limit.
    net.posTimes = net.posTimes.filter((tm) => now - tm < 1000);
    if (net.posTimes.length >= P().PARTY_MAX_POS_RATE) return;
    net.posTimes.push(now);
    // Plausibility.
    const { x, y, vx, vy, a = 0, r = 0 } = msg ?? {};
    if (!finite(x, y, vx, vy, a, r)) return;
    const level = this.state.mode === 'level';
    if (Math.hypot(vx, vy) > P().PARTY_MAX_SPEED || y > (level ? this.levelTop : 50)) return;
    const last = net.lastPos;
    if (last && last.r === r) {
      const dt = (now - last.at) / 1000;
      const W = level ? this.state.levelWidth : C.world.STAGE_WIDTH;
      const dx = Math.min(Math.abs(x - last.x), Math.abs(W - Math.abs(x - last.x))); // wrapped
      const moved = Math.hypot(dx, y - last.y);
      if (moved > P().PARTY_MAX_SPEED * dt + P().PARTY_MAX_JUMP) return;
    }
    net.lastPos = { x, y, r, at: now };
    // Depth for the placements: the client's score (deepest platform touched),
    // never deeper than the ball has actually been seen.
    net.deepest = Math.max(net.deepest ?? 0, -y);
    const d = finite(msg.d) ? msg.d : 0;
    p.depth = Math.max(p.depth, Math.min(d, net.deepest + 1));
    this.broadcast('ghost', { id: client.sessionId, x, y, vx, vy, a, r, dead: !!msg.dead }, { except: client });
  }

  onFinish(client, msg) {
    const p = this.state.players.get(client.sessionId);
    if (this.state.phase !== 'race' || !p?.racing || p.finished || this.state.mode === 'infinite') return;
    const time = Number(msg?.time);
    if (!finite(time) || time <= 0) return;
    // Not faster than the race has been running (a little slack for latency).
    const elapsed = (this.clock.currentTime - this.raceStartedAt) / 1000;
    if (time > elapsed + 2 || time < 1) return;
    p.finished = true;
    p.time = time;
    this.notice(`${p.name} reached the goal`);
    this.checkRaceEnd();
  }

  onOver(client, msg) {
    const p = this.state.players.get(client.sessionId);
    if (this.state.phase !== 'race' || !p?.racing || p.over || this.state.mode !== 'infinite') return;
    const depth = Number(msg?.depth);
    const seen = this.net.get(client.sessionId)?.deepest ?? 0;
    if (finite(depth) && depth >= 0) p.depth = Math.max(p.depth, Math.min(depth, seen + 1));
    p.over = true;
    this.checkRaceEnd();
  }

  /** Out of this race (e.g. reloaded the page mid-race): no longer waited for, not placed. */
  onForfeit(client) {
    const p = this.state.players.get(client.sessionId);
    if (!p || !p.racing || this.state.phase !== 'race') return;
    p.racing = false;
    this.notice(`${p.name} dropped out of the race`);
    this.checkRaceEnd();
  }

  /** Everyone still connected is done: results. */
  checkRaceEnd() {
    if (this.state.phase !== 'race') return;
    let racing = 0;
    let done = 0;
    this.state.players.forEach((p) => {
      if (!p.racing || !p.connected) return;
      racing++;
      if (this.state.mode === 'infinite' ? p.over : p.finished) done++;
    });
    if (racing === 0 || done === racing) this.endRace();
  }

  endRace() {
    const list = [];
    this.state.players.forEach((p) => p.racing && list.push(p));
    const infinite = this.state.mode === 'infinite';
    list.sort((a, b) => {
      if (infinite) return b.depth - a.depth;
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      return a.finished ? a.time - b.time : b.depth - a.depth;
    });
    list.forEach((p, i) => (p.place = i + 1));
    this.state.phase = 'results';
  }

  onRematch(client) {
    if (!this.isHost(client) || this.state.phase !== 'results') return;
    this.state.phase = 'lobby';
    this.state.players.forEach((p) => {
      p.ready = false;
      p.racing = false;
      this.resetProgress(p);
    });
  }

  // --- Chat ---------------------------------------------------------------------

  onChat(client, msg) {
    const p = this.state.players.get(client.sessionId);
    const net = this.net.get(client.sessionId);
    if (!p || !net) return;
    const now = this.clock.currentTime;
    if (now - net.chatAt < 1000 / P().CHAT_RATE_LIMIT) {
      client.send('notice', { text: 'Slow down: one message per second' });
      return;
    }
    const text = filterChat(msg?.text);
    if (!text) return;
    net.chatAt = now;
    this.broadcast('chat', { id: client.sessionId, name: p.name, color: p.color, text });
  }
}
