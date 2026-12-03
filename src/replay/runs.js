/**
 * Run recording (Milestone 7): a run is its seed + the per-tick input log +
 * the perk choices, which is enough to replay it exactly (the simulation is
 * deterministic) and so to verify a claimed time/depth, later server-side for
 * online boards (see online/leaderboard.js).
 *
 * A recording covers one ATTEMPT: from the last full restart (Game.resetWorld
 * makes that identical to a new Game) to the finish (Stage: the goal;
 * Infinite: the end of the run).
 *
 * Recording format (JSON, version RUN_VERSION):
 *   { v, mode: 'stage'|'daily'|'infinite'|'test'|'level', seed, config (gameplay config hash),
 *     ticks, frames (run-length encoded input, base64url), perks: [[tick, index], ...],
 *     result: {time} | {depth}, name, color, date, debug (debug flight/perk menu used),
 *     level? (custom levels: levelHash of the level it was played on) }
 * A custom level's recording replays only with that level (opts.level), and
 * its config hash is taken with the level's rules applied, so it also proves
 * the rules matched.
 * Share codes: "r1." + base64url(deflate(JSON)); URL ?run=<code>.
 *
 * Headless and DOM-free (except encodeRunCode/decodeRunCode, which use the
 * standard CompressionStream, also available in Node 18+).
 */
import { CONFIG as C } from '../config.js';
import { Game } from '../core/game.js';
import { emptyFrame } from '../input/input.js';
import { StageMode } from '../modes/stageMode.js';
import { InfiniteMode } from '../modes/infiniteMode.js';
import { TestMode } from '../modes/testMode.js';
import { LevelMode } from '../modes/levelMode.js';
import { levelHash } from '../level/share.js';

export const RUN_VERSION = 2; // 2: perk cards seeded per popup (Milestone 8)

/** Config sections that change the simulation (presentation/UI ones don't count). */
const GAMEPLAY_SECTIONS = [
  'world',
  'ball',
  'movement',
  'jump',
  'death',
  'paths',
  'shortcuts',
  'difficulty',
  'platforms',
  'generation',
  'infinite',
  'perks',
  'modifiers',
  'items',
];

/** FNV-1a hash (hex) of the gameplay config: a recording only replays under the same values. */
export function gameplayConfigHash(config = C) {
  const text = JSON.stringify(GAMEPLAY_SECTIONS.map((k) => config[k]));
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

// --- Input frames <-> codes -------------------------------------------------

const BITS = ['left', 'right', 'jump', 'down', 'item', 'brake'];

export function frameCode(frame) {
  let c = 0;
  for (let i = 0; i < BITS.length; i++) if (frame[BITS[i]]) c |= 1 << i;
  return c;
}

export function codeFrame(code) {
  const f = emptyFrame();
  for (let i = 0; i < BITS.length; i++) f[BITS[i]] = !!(code & (1 << i));
  return f;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function bytesToB64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const chars = i + 1 >= bytes.length ? 2 : i + 2 >= bytes.length ? 3 : 4;
    for (let k = 0; k < chars; k++) out += B64[(n >> (18 - 6 * k)) & 63];
  }
  return out;
}

function b64ToBytes(str) {
  const out = [];
  for (let i = 0; i < str.length; i += 4) {
    const chunk = str.slice(i, i + 4);
    let n = 0;
    for (let k = 0; k < 4; k++) n = (n << 6) | (k < chunk.length ? B64.indexOf(chunk[k]) : 0);
    out.push((n >> 16) & 255);
    if (chunk.length > 2) out.push((n >> 8) & 255);
    if (chunk.length > 3) out.push(n & 255);
  }
  return new Uint8Array(out);
}

/** Per-tick codes -> run-length encoded base64url: (code byte, run length varint) pairs. */
export function encodeFrames(codes) {
  const bytes = [];
  for (let i = 0; i < codes.length; ) {
    let j = i;
    while (j < codes.length && codes[j] === codes[i]) j++;
    bytes.push(codes[i]);
    let n = j - i;
    while (n >= 128) {
      bytes.push((n & 127) | 128);
      n >>>= 7;
    }
    bytes.push(n);
    i = j;
  }
  return bytesToB64(bytes);
}

export function decodeFrames(str) {
  const bytes = b64ToBytes(str);
  const codes = [];
  for (let i = 0; i < bytes.length; ) {
    const code = bytes[i++];
    let n = 0;
    let shift = 0;
    for (;;) {
      const b = bytes[i++];
      n |= (b & 127) << shift;
      if (b < 128) break;
      shift += 7;
    }
    for (let k = 0; k < n; k++) codes.push(code);
  }
  return codes;
}

// --- Recording -------------------------------------------------------------

/**
 * Records the current attempt of a live game. Call afterTick() after every
 * game.tick(), perkChosen() when a perk card is picked, finish() at the end.
 */
export class RunRecorder {
  /** @param {{mode:string, seed:string, name?:string, color?:string}} info */
  constructor(info) {
    this.info = info;
    this.attempt = -1;
    this.codes = [];
    this.perks = [];
    this.config = gameplayConfigHash();
  }

  afterTick(game, frame) {
    if (game.attempt !== this.attempt) {
      // A full restart: a new attempt, a new recording.
      this.attempt = game.attempt;
      this.codes = [];
      this.perks = [];
      this.config = gameplayConfigHash();
    }
    if (game.tickCount - 1 >= game.attemptStartTick) this.codes.push(frameCode(frame));
  }

  /** A perk card was picked (between ticks, while the game is paused). */
  perkChosen(game, index) {
    this.perks.push([game.tickCount - game.attemptStartTick, index]);
  }

  /** The recording of the attempt so far, with its result. */
  finish(result, debug = false) {
    return {
      v: RUN_VERSION,
      mode: this.info.mode,
      seed: String(this.info.seed),
      config: this.config === gameplayConfigHash() ? this.config : 'tuned',
      ticks: this.codes.length,
      frames: encodeFrames(this.codes),
      perks: this.perks.slice(),
      result,
      name: this.info.name ?? '',
      color: this.info.color ?? '',
      date: new Date().toISOString().slice(0, 10),
      debug: !!debug,
      ...(this.info.level ? { level: this.info.level } : {}),
    };
  }
}

// --- Replaying -------------------------------------------------------------

/**
 * A fresh mode for a recording (in-thread generation for headless replays).
 * @param {{worker?: boolean, level?: object}} [opts]  level: the custom level of a 'level' recording
 */
export function modeFor(rec, opts = {}) {
  if (rec.mode === 'level') {
    if (!opts.level) throw new Error('a level recording needs its level');
    return new LevelMode(opts.level);
  }
  if (rec.mode === 'infinite') return new InfiniteMode(rec.seed, { worker: opts.worker ?? false });
  if (rec.mode === 'daily') return new StageMode(rec.seed, { daily: true });
  if (rec.mode === 'test') return new TestMode();
  return new StageMode(rec.seed);
}

/**
 * Plays a recording back tick by tick: next() advances one tick (applying
 * the perk choice due at that tick first). Used headless (verifyRun) and by
 * the in-game replay viewer.
 */
export class RunPlayback {
  constructor(rec, game) {
    this.rec = rec;
    this.game = game;
    this.codes = decodeFrames(rec.frames);
    this.perks = rec.perks.slice();
    this.t = 0;
  }

  get done() {
    return this.t >= this.codes.length;
  }

  /**
   * The frame for the next tick, after making the perk pick due now (if any).
   * Returns null when done, or when a pick is due but its popup isn't open
   * yet (the game is still waiting for chunks): try again later.
   */
  nextFrame() {
    if (this.done) return null;
    const mode = this.game.mode;
    while (this.perks.length && this.perks[0][0] <= this.t) {
      if (!mode.pendingPerk) {
        if (mode.paused) return null; // the popup comes once generation catches up
        this.perks.shift(); // no popup here: the recording doesn't match this game
        continue;
      }
      mode.choosePerk(this.game, this.perks.shift()[1]);
    }
    return codeFrame(this.codes[this.t++]);
  }
}

/** What a finished attempt achieved. */
export function runResult(game) {
  const mode = game.mode;
  if (mode.name === 'infinite') return { depth: mode.maxDepth };
  if (typeof mode.time === 'function') return mode.goalReached ? { time: mode.time(game) } : { time: null };
  return {};
}

/**
 * Replay a recording headless from a new Game and return what it achieved.
 * @returns {{result:object, game:Game}}
 */
export function replayRun(rec, opts = {}) {
  const mode = modeFor(rec, { worker: false, level: opts.level });
  try {
    const game = new Game(mode);
    const config = gameplayConfigHash(); // with a custom level's rules applied
    const pb = new RunPlayback(rec, game);
    const none = new Set();
    for (let f = pb.nextFrame(); f; f = pb.nextFrame()) game.tick(f, none);
    return { result: runResult(game), game, config };
  } finally {
    mode.dispose?.(); // a custom level puts the game's own rules back
  }
}

/**
 * Does the recording really achieve its claimed result? (Same gameplay
 * config required.) Exact: the simulation is deterministic.
 * @returns {{ok:boolean, reason?:string, result?:object}}
 */
export function verifyRun(rec, opts = {}) {
  if (!rec || rec.v !== RUN_VERSION) return { ok: false, reason: 'version' };
  if (rec.mode === 'level' && (!opts.level || rec.level !== levelHash(opts.level))) return { ok: false, reason: 'level' };
  if (rec.mode !== 'level' && rec.config !== gameplayConfigHash()) return { ok: false, reason: 'config' };
  const { result, config } = replayRun(rec, opts);
  if (rec.config !== config) return { ok: false, reason: 'config' };
  const claim = rec.result ?? {};
  if ('time' in claim) {
    if (result.time === null || result.time === undefined || Math.abs(result.time - claim.time) > 1e-9) return { ok: false, reason: 'time', result };
  } else if ('depth' in claim) {
    if (Math.abs((result.depth ?? -1) - claim.depth) > 1e-6) return { ok: false, reason: 'depth', result };
  }
  return { ok: true, result };
}

// --- Share codes -------------------------------------------------------------

async function pipe(bytes, stream) {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

/** Recording -> short text code ("r1." + base64url of deflated JSON). */
export async function encodeRunCode(rec) {
  const json = new TextEncoder().encode(JSON.stringify(rec));
  return 'r1.' + bytesToB64(await pipe(json, new CompressionStream('deflate-raw')));
}

/** Text code -> recording (throws on a malformed code). */
export async function decodeRunCode(code) {
  if (!code.startsWith('r1.')) throw new Error('not a Bonkers run code');
  const bytes = await pipe(b64ToBytes(code.slice(3)), new DecompressionStream('deflate-raw'));
  return JSON.parse(new TextDecoder().decode(bytes));
}
