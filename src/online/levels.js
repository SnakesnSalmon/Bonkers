/**
 * Online levels (Milestone 10d): publishing and fetching levels through
 * Supabase (online/supabase.js). The database runs the same checks again
 * (supabase/schema.sql), so nothing here is trusted by the server; these
 * checks are there to give clear messages before anything is sent.
 *
 * Publishing rules: the creator must have finished the level in test play,
 * from the start, with its current rules (the clear: {hash, time, run}, where
 * hash = levelHash of the level then); the clear time and its input recording
 * are uploaded with it. Names and descriptions go through the word filter,
 * and there's a daily upload limit (LEVEL_UPLOADS_PER_DAY, enforced by the
 * database).
 */
import { CONFIG as C } from '../config.js';
import { LevelError, parseLevel } from '../level/format.js';
import { levelHash } from '../level/share.js';
import { hasBadWord } from '../core/wordFilter.js';

/** The columns a published level is sent with (the rest is the server's). */
export function uploadRow(level, { name, time, run }) {
  const { id, ...levelJson } = level;
  return { author_name: name, level_json: { ...levelJson, author: name }, creator_time: time, creator_run: run };
}

/**
 * What still stands in the way of publishing (empty = ready).
 * @param {object} level  the editor's level
 * @param {{hash:string, time:number, run:string}|null} clear  the last clear in test play
 * @param {string} authorName  the main menu name
 * @returns {{problems: string[], level: object|null, cleared: boolean}}
 */
export function publishProblems(level, clear, authorName) {
  const problems = [];
  let checked = null;
  try {
    checked = parseLevel(level).level;
  } catch (err) {
    problems.push(err instanceof LevelError ? err.message : 'The level can’t be loaded.');
  }
  if (JSON.stringify(level).length > C.editor.LEVEL_MAX_BYTES) problems.push(`The level is too big to upload (max ${Math.round(C.editor.LEVEL_MAX_BYTES / 1000)} kB).`);
  if (hasBadWord(level.name)) problems.push('The level name has a word that isn’t allowed.');
  if (hasBadWord(level.description)) problems.push('The description has a word that isn’t allowed.');
  if (hasBadWord(authorName)) problems.push('Your name (main menu) has a word that isn’t allowed.');
  const cleared = !!(checked && clear && clear.hash === levelHash(checked) && clear.time > 0 && clear.run);
  if (!cleared) problems.push('Finish the level in test play (▶ Play, from the start) with its current rules first.');
  return { problems, level: checked, cleared };
}

/** A database error -> a message for the player. */
export function onlineErrorMessage(err) {
  const msg = err?.message ?? String(err);
  if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) return 'Couldn’t reach the level server. Check your connection and try again.';
  if (/rate limit/i.test(msg)) return 'Too many sign-in emails were sent recently (the free email sender allows only a few per hour). Wait a while and try again, or use the code from the last email.';
  if (/Token has expired or is invalid/i.test(msg)) return 'That code is wrong or has expired. Check it, or send a new email.';
  if (/JWT|not authenticated|row-level security/i.test(msg)) return 'Your sign-in has expired or isn’t allowed to do that. Sign in again.';
  return msg;
}

/**
 * Publish a level, or update the one already published from it (onlineId,
 * when it's still yours; otherwise it goes up as a new level).
 * @returns {Promise<{id:string, version:number, updated:boolean}>}
 */
export async function publishLevel(client, level, clear, authorName, onlineId = null) {
  const row = uploadRow(level, { name: authorName, time: clear.time, run: clear.run });
  if (onlineId) {
    const { data, error } = await client.from('levels').update(row).eq('id', onlineId).select('id, version');
    if (error) throw new Error(onlineErrorMessage(error));
    if (data?.length) return { ...data[0], updated: true };
    // Deleted, or not this account's: publish it as a new level instead.
  }
  const { data, error } = await client.from('levels').insert(row).select('id, version').single();
  if (error) throw new Error(onlineErrorMessage(error));
  return { ...data, updated: false };
}

/** How many more levels this account can publish today. */
export async function uploadsLeft(client) {
  const { data, error } = await client.rpc('uploads_left');
  return error ? null : data;
}

/**
 * A published level by id -> a checked level (with its id and version), plus
 * the row's details. Throws with a message for the player.
 */
export async function fetchLevel(client, id) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw new LevelError('That level link isn’t right (bad level id).');
  const { data, error } = await client.from('levels').select('id, version, level_json, author_name, status').eq('id', id).maybeSingle();
  if (error) throw new Error(onlineErrorMessage(error));
  if (!data) throw new LevelError('That level doesn’t exist any more (or was hidden).');
  const { level } = parseLevel(data.level_json);
  level.id = data.id;
  return { level, version: data.version, row: data };
}

/** A link that opens a published level in the game. */
export function onlineLevelLink(id, base = `${location.origin}${location.pathname}`) {
  return `${base}?levelId=${id}`;
}

/** Count a play / a clear of a published level (fire and forget). */
export function recordPlay(client, id) {
  client?.rpc('record_play', { p_level: id }).then(({ error }) => error && console.warn('[bonkers] record_play', error.message));
}
export function recordClear(client, id) {
  client?.rpc('record_clear', { p_level: id }).then(({ error }) => error && console.warn('[bonkers] record_clear', error.message));
}
