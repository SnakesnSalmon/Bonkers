/**
 * Sharing levels (Milestone 10c): share codes are the level JSON compressed
 * with lz-string (URL-safe), so a level fits in a link: ?level=<code>.
 * Decoding always goes through parseLevel (format.js): a shared level is
 * checked like any file from another player.
 */
import LZString from '../../vendor/lz-string.mjs';
import { CONFIG as C } from '../config.js';
import { LevelError, parseLevel } from './format.js';

/** Level -> share code. */
export function encodeLevelCode(level) {
  return LZString.compressToEncodedURIComponent(JSON.stringify(level));
}

/**
 * Share code (or a link holding one) -> checked level. Throws LevelError.
 * @returns {{level: object, warnings: string[]}}
 */
export function decodeLevelCode(input) {
  let code = String(input ?? '').trim();
  const m = /[?&]level=([^&#\s]+)/.exec(code);
  if (m) code = m[1];
  if (!code) throw new LevelError('Paste a level code or link first.');
  if (code.length > C.editor.LEVEL_MAX_BYTES) throw new LevelError('That code is too long to be a level.');
  const text = LZString.decompressFromEncodedURIComponent(code);
  if (!text) throw new LevelError("That isn't a level code (it couldn't be unpacked).");
  return parseLevel(text);
}

/** A link that opens the level in the game. */
export function levelLink(level, base = `${location.origin}${location.pathname}`) {
  return `${base}?level=${encodeLevelCode(level)}`;
}

/** A tidy file name for a level's .json export. */
export function levelFileName(level) {
  const slug = (level.name || 'level')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  return `${slug || 'level'}.bonkers.json`;
}
