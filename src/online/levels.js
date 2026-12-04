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
 *
 * 10e: the level browser (browseLevels: tabs, search, filters, pages), likes,
 * reports, per-level leaderboards, times posted after a clear (or kept on the
 * device until the player signs in), and the admin tools. Everything here is
 * checked again by the database's row level security.
 */
import { CONFIG as C } from '../config.js';
import { LevelError, parseLevel } from '../level/format.js';
import { levelHash } from '../level/share.js';
import { hasBadWord } from '../core/wordFilter.js';
import { load, save } from '../core/storage.js';
import { ITEM_BY_ID } from '../items/definitions.js';
import { MODIFIER_BY_ID } from '../modifiers/definitions.js';
import { formatTime } from '../ui/hud.js';
import { changedRules } from '../level/format.js';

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
  const { data, error } = await client.from('levels').select(LIST_COLUMNS).eq('id', id).maybeSingle();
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

// --- 10e: the level browser ---------------------------------------------------------

/** What a level card / page needs (not the recordings: they can be big). */
export const LIST_COLUMNS =
  'id, author_id, author_name, name, description, level_json, version, rules_changed, created_at, updated_at, plays, clears, likes, reports, best_time, best_time_player, status, stage_height, clear_rate, creator_time';

export const TABS = [
  { id: 'popular', label: 'Popular' },
  { id: 'new', label: 'New' },
  { id: 'top', label: 'Top rated' },
  { id: 'mine', label: 'My levels', signedIn: true },
  { id: 'liked', label: 'Liked', signedIn: true },
  { id: 'reports', label: 'Reports', admin: true },
];

/** Search text that's safe inside a PostgREST filter: letters, digits, spaces and a few marks. */
export function cleanSearch(text) {
  return String(text ?? '')
    .replace(/[^\p{L}\p{N} _'-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, C.online.LEVEL_SEARCH_MAX_LENGTH);
}

/**
 * One page of levels.
 * @param {object} client  the Supabase client
 * @param {{tab?: string, search?: string, rules?: ''|'yes'|'no', length?: ''|'short'|'medium'|'long',
 *   difficulty?: ''|'easy'|'medium'|'hard', page?: number, userId?: string|null}} o
 * @returns {Promise<{rows: object[], total: number}>}  rows have .level (the checked level, or null)
 */
export async function browseLevels(client, o = {}) {
  const O = C.online;
  const tab = o.tab ?? 'popular';
  const size = O.LEVEL_BROWSER_PAGE_SIZE;
  const page = Math.max(0, Math.floor(o.page ?? 0));
  if ((tab === 'mine' || tab === 'liked') && !o.userId) return { rows: [], total: 0 };
  let q = client.from('levels').select(tab === 'liked' ? `${LIST_COLUMNS}, liked:likes!inner(user_id)` : LIST_COLUMNS, { count: 'exact' });
  if (tab === 'mine') q = q.eq('author_id', o.userId);
  else if (tab === 'reports') q = q.or('reports.gt.0,status.eq.hidden');
  else q = q.eq('status', 'published');
  if (tab === 'liked') q = q.eq('liked.user_id', o.userId);
  const text = cleanSearch(o.search);
  if (text) q = q.or(`name.ilike."*${text}*",author_name.ilike."*${text}*"`);
  if (o.rules === 'yes' || o.rules === 'no') q = q.eq('rules_changed', o.rules === 'yes');
  if (o.length === 'short') q = q.lt('stage_height', O.LEVEL_LENGTH_SHORT_MAX);
  if (o.length === 'medium') q = q.gte('stage_height', O.LEVEL_LENGTH_SHORT_MAX).lt('stage_height', O.LEVEL_LENGTH_LONG_MIN);
  if (o.length === 'long') q = q.gte('stage_height', O.LEVEL_LENGTH_LONG_MIN);
  if (o.difficulty) {
    q = q.gte('plays', O.LEVEL_DIFFICULTY_MIN_PLAYS);
    if (o.difficulty === 'easy') q = q.gte('clear_rate', O.LEVEL_EASY_CLEAR_RATE);
    if (o.difficulty === 'medium') q = q.lt('clear_rate', O.LEVEL_EASY_CLEAR_RATE).gte('clear_rate', O.LEVEL_HARD_CLEAR_RATE);
    if (o.difficulty === 'hard') q = q.lt('clear_rate', O.LEVEL_HARD_CLEAR_RATE);
  }
  const order = {
    popular: [['plays'], ['likes'], ['created_at']],
    top: [['likes'], ['plays'], ['created_at']],
    reports: [['reports'], ['updated_at']],
  }[tab] ?? [['created_at']];
  for (const [col] of order) q = q.order(col, { ascending: false });
  q = q.order('id'); // a stable order across pages
  const { data, error, count } = await q.range(page * size, page * size + size - 1);
  if (error) throw new Error(onlineErrorMessage(error));
  return { rows: (data ?? []).map(withLevel), total: count ?? 0 };
}

/** A row with its level checked (.level; null if it can't be loaded any more). */
export function withLevel(row) {
  const { liked, ...rest } = row;
  try {
    return { ...rest, level: parseLevel(row.level_json).level };
  } catch {
    return { ...rest, level: null };
  }
}

/** "short" / "medium" / "long" from the stage height. */
export function lengthOf(row) {
  const h = row.stage_height ?? row.level?.stageHeight ?? 0;
  return h < C.online.LEVEL_LENGTH_SHORT_MAX ? 'short' : h < C.online.LEVEL_LENGTH_LONG_MIN ? 'medium' : 'long';
}

/** "easy" / "medium" / "hard", or "new" before enough plays. */
export function difficultyOf(row) {
  const O = C.online;
  if ((row.plays ?? 0) < O.LEVEL_DIFFICULTY_MIN_PLAYS || row.clear_rate == null) return 'new';
  return row.clear_rate >= O.LEVEL_EASY_CLEAR_RATE ? 'easy' : row.clear_rate >= O.LEVEL_HARD_CLEAR_RATE ? 'medium' : 'hard';
}

/** "45%" of plays cleared, or "–". */
export function clearRateText(row) {
  return row.clear_rate == null ? '–' : `${Math.round(row.clear_rate * 100)}%`;
}

/** A level's changed rules as text lines ("Gravity: 20", "Wrap-around: off"). */
export function rulesText(level) {
  if (!level) return [];
  return changedRules(level).map(({ key, label, value }) => {
    let v = value;
    if (key === 'wrapAround') v = value ? 'on' : 'off (walls)';
    else if (key === 'timeLimit') v = formatTime(value);
    else if (key === 'startingItem') v = value ? `${ITEM_BY_ID[value.id]?.name ?? value.id} (level ${value.level})` : 'none';
    else if (key === 'startingModifiers') v = value.map((m) => `${MODIFIER_BY_ID[m.id]?.name ?? m.id}${m.stacks > 1 ? ` ×${m.stacks}` : ''}`).join(', ') || 'none';
    return `${label}: ${v}`;
  });
}

// --- Likes and reports ----------------------------------------------------------

export async function isLiked(client, id) {
  const { data, error } = await client.from('likes').select('level_id').eq('level_id', id).maybeSingle();
  if (error) throw new Error(onlineErrorMessage(error));
  return !!data;
}

export async function setLiked(client, id, userId, on) {
  const { error } = on ? await client.from('likes').insert({ level_id: id }) : await client.from('likes').delete().eq('level_id', id).eq('user_id', userId);
  if (error && !(on && error.code === '23505')) throw new Error(onlineErrorMessage(error));
}

export const REPORT_REASONS = [
  { id: 'offensive', label: 'Offensive name or content' },
  { id: 'broken', label: 'Broken or impossible' },
  { id: 'spam', label: 'Spam' },
];

export async function reportLevel(client, id, reason, note = '') {
  const { error } = await client.from('reports').insert({ level_id: id, reason, note: String(note).slice(0, C.editor.LEVEL_DESCRIPTION_MAX_LENGTH) });
  if (error?.code === '23505') throw new Error('You already reported this level. Thanks!');
  if (error) throw new Error(onlineErrorMessage(error));
}

// --- Leaderboards -------------------------------------------------------------

/** The top times on a level's current version (without the recordings). */
export async function levelLeaderboard(client, id, version) {
  const { data, error } = await client
    .from('level_times')
    .select('user_id, player_name, time, created_at')
    .eq('level_id', id)
    .eq('level_version', version)
    .order('time')
    .order('created_at')
    .limit(C.online.LEVEL_LEADERBOARD_SIZE);
  if (error) throw new Error(onlineErrorMessage(error));
  return data ?? [];
}

/** The signed-in player's best on this version and its rank, or null. */
export async function myLevelTime(client, id, version, userId) {
  const { data, error } = await client.from('level_times').select('user_id, player_name, time, created_at').eq('level_id', id).eq('level_version', version).eq('user_id', userId).maybeSingle();
  if (error || !data) return null;
  const { count } = await client.from('level_times').select('user_id', { count: 'exact', head: true }).eq('level_id', id).eq('level_version', version).lt('time', data.time);
  return { ...data, rank: (count ?? 0) + 1 };
}

/** A posted time's input recording (or the creator's clear: userId 'creator'). */
export async function timeRun(client, id, version, userId) {
  if (userId === 'creator') {
    const { data, error } = await client.from('levels').select('creator_run').eq('id', id).maybeSingle();
    if (error || !data) throw new Error(error ? onlineErrorMessage(error) : 'That level is gone.');
    return data.creator_run;
  }
  const { data, error } = await client.from('level_times').select('run').eq('level_id', id).eq('level_version', version).eq('user_id', userId).maybeSingle();
  if (error || !data) throw new Error(error ? onlineErrorMessage(error) : 'That time is gone.');
  return data.run;
}

/** Post a time (signed in). Returns the player's best on this version. */
export async function submitLevelTime(client, { id, version, time, run, name }) {
  const { data, error } = await client.rpc('submit_time', { p_level: id, p_version: version, p_time: time, p_run: run, p_name: name });
  if (error) throw new Error(onlineErrorMessage(error));
  return data;
}

/**
 * A clear made while signed out, kept on this device (one per level: the
 * best) so it can be posted after signing in on the level page.
 */
export function pendingTime(id, version) {
  const p = load('pendingLevelTimes', {})[id];
  return p && p.version === version ? p : null;
}
export function keepPendingTime(entry) {
  const all = load('pendingLevelTimes', {});
  const old = all[entry.id];
  if (old && old.version === entry.version && old.time <= entry.time) return false;
  all[entry.id] = entry;
  // Keep the list small: the 20 newest.
  const ids = Object.keys(all).sort((a, b) => (all[b].at ?? 0) - (all[a].at ?? 0));
  for (const k of ids.slice(20)) delete all[k];
  save('pendingLevelTimes', all);
  return true;
}
export function dropPendingTime(id) {
  const all = load('pendingLevelTimes', {});
  delete all[id];
  save('pendingLevelTimes', all);
}

// --- Authors and admins ---------------------------------------------------------

export async function deleteOnlineLevel(client, id) {
  const { error, count } = await client.from('levels').delete({ count: 'exact' }).eq('id', id);
  if (error) throw new Error(onlineErrorMessage(error));
  if (!count) throw new Error("That level couldn't be deleted (it may not be yours).");
}

export async function amIAdmin(client) {
  const { data, error } = await client.rpc('am_i_admin');
  return !error && data === true;
}

/** Admin: 'published' (unhide) or 'hidden'. */
export async function setLevelStatus(client, id, status) {
  const { error } = await client.from('levels').update({ status }).eq('id', id);
  if (error) throw new Error(onlineErrorMessage(error));
}

/** Admin: a level's reports (open first). */
export async function levelReports(client, id) {
  const { data, error } = await client.from('reports').select('user_id, reason, note, created_at, resolved').eq('level_id', id).order('resolved').order('created_at', { ascending: false });
  if (error) throw new Error(onlineErrorMessage(error));
  return data ?? [];
}

/** Admin: mark a level's open reports as reviewed (its report count goes back to 0). */
export async function dismissReports(client, id) {
  const { error } = await client.from('reports').update({ resolved: true }).eq('level_id', id).eq('resolved', false);
  if (error) throw new Error(onlineErrorMessage(error));
}

/** Admin: remove a time from a leaderboard (the level's best time is worked out again). */
export async function deleteLevelTime(client, id, version, userId) {
  const { error } = await client.from('level_times').delete().eq('level_id', id).eq('level_version', version).eq('user_id', userId);
  if (error) throw new Error(onlineErrorMessage(error));
}
