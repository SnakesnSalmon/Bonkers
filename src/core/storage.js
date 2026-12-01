/**
 * Local persistence (localStorage), always wrapped in try/catch: the game
 * works without it (private mode, blocked storage, Node tests).
 *
 * Stored: the player profile (name, ball color), settings, and local best
 * times per seed. Keys are prefixed "bonkers.".
 */
import { CONFIG as C } from '../config.js';

const PREFIX = 'bonkers.';

export function load(key, fallback) {
  try {
    const raw = globalThis.localStorage?.getItem(PREFIX + key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function save(key, value) {
  try {
    globalThis.localStorage?.setItem(PREFIX + key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Profile: name + ball color (used in every mode, and for parties later)
// ---------------------------------------------------------------------------

/** Trim, cap at NAME_MAX_LENGTH, fall back to DEFAULT_PLAYER_NAME if empty. */
export function cleanName(name) {
  const n = String(name ?? '').trim().slice(0, C.player.NAME_MAX_LENGTH).trim();
  return n || C.player.DEFAULT_PLAYER_NAME;
}

export function loadProfile() {
  const p = load('profile', {});
  const colors = C.player.BALL_COLOR_OPTIONS;
  return {
    name: cleanName(p.name),
    color: colors.includes(p.color) ? p.color : colors[0],
  };
}

export function saveProfile(profile) {
  save('profile', { name: cleanName(profile.name), color: profile.color });
}

// ---------------------------------------------------------------------------
// Best times (stage / daily), keyed by seed
// ---------------------------------------------------------------------------

export function getBestTime(seedKey) {
  const t = load('bestTimes', {})[seedKey];
  return typeof t === 'number' ? t : null;
}

/** Record a finish time; returns true if it is a new best. */
export function recordTime(seedKey, seconds) {
  const all = load('bestTimes', {});
  const prev = all[seedKey];
  if (typeof prev === 'number' && prev <= seconds) return false;
  all[seedKey] = seconds;
  save('bestTimes', all);
  return true;
}

// ---------------------------------------------------------------------------
// Settings: player-facing options, applied onto CONFIG at startup
// ---------------------------------------------------------------------------

/** Settings shown in the menu: [config section, key]. */
export const SETTINGS = [
  ['audio', 'AUDIO_ENABLED'],
  ['audio', 'MASTER_VOLUME'],
  ['ui', 'TOUCH_CONTROLS'],
  ['party', 'CHAT_ENABLED_DEFAULT'],
  ['debug', 'DEBUG_HUD'],
];

export function applySavedSettings() {
  const saved = load('settings', {});
  for (const [section, key] of SETTINGS) {
    const v = saved[`${section}.${key}`];
    if (v !== undefined && typeof v === typeof C[section][key]) C[section][key] = v;
  }
}

export function saveSetting(section, key, value) {
  const saved = load('settings', {});
  saved[`${section}.${key}`] = value;
  save('settings', saved);
  C[section][key] = value;
}
