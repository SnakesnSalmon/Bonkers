/**
 * Online Daily and Infinite leaderboards (Supabase table run_scores): each
 * signed-in player's best per board, with the run's recording so anyone can
 * watch it. Boards are named as in leaderboard.js: 'daily:<daily seed>' (time,
 * lower is better) and 'infinite' (depth, any seed, higher is better).
 */
import { CONFIG as C } from '../config.js';
import { boardFor, rankable } from './leaderboard.js';
import { onlineErrorMessage } from './levels.js';

/** Is a board scored by depth (higher is better)? */
export const byDepth = (board) => board === 'infinite';

/** The board name for a day ('2026-12-04'), or 'infinite'. */
export const dailyBoard = (day) => `daily:daily-${day}`;

/** The day (YYYY-MM-DD, UTC) n days before / after another. */
export function shiftDay(day, n) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Can a run go on an online board? (ranked, and a Daily only while it can still be posted) */
export function postable(rec, now = new Date()) {
  if (!rankable(rec)) return false;
  const board = boardFor(rec);
  if (board === 'infinite') return String(rec.seed).length >= 1 && String(rec.seed).length <= 24;
  if (!board.startsWith('daily:')) return false; // stage seeds have no online board
  const day = String(rec.seed).slice(6);
  const today = now.toISOString().slice(0, 10);
  return day <= today && day >= shiftDay(today, -C.online.DAILY_POST_DAYS_LATE);
}

/** The score a recording claims (time or depth). */
export const scoreOf = (rec) => (boardFor(rec) === 'infinite' ? rec.result.depth : rec.result.time);

/** Is score a better than b on this board? */
export const betterScore = (board, a, b) => b == null || (byDepth(board) ? a > b : a < b);

/** A board's top entries (without the recordings). */
export async function boardScores(client, board) {
  const { data, error } = await client
    .from('run_scores')
    .select('user_id, player_name, color, seed, score, created_at')
    .eq('board', board)
    .order('score', { ascending: !byDepth(board) })
    .order('created_at')
    .limit(C.online.RUN_LEADERBOARD_SIZE);
  if (error) throw new Error(onlineErrorMessage(error));
  return data ?? [];
}

/** The signed-in player's entry on a board and its rank, or null. */
export async function myScore(client, board, userId) {
  const { data, error } = await client.from('run_scores').select('user_id, player_name, color, seed, score, created_at').eq('board', board).eq('user_id', userId).maybeSingle();
  if (error || !data) return null;
  const q = client.from('run_scores').select('user_id', { count: 'exact', head: true }).eq('board', board);
  const { count } = await (byDepth(board) ? q.gt('score', data.score) : q.lt('score', data.score));
  return { ...data, rank: (count ?? 0) + 1 };
}

/** An entry's input recording (share code). */
export async function scoreRun(client, board, userId) {
  const { data, error } = await client.from('run_scores').select('run').eq('board', board).eq('user_id', userId).maybeSingle();
  if (error || !data) throw new Error(error ? onlineErrorMessage(error) : 'That run is gone.');
  return data.run;
}

/** Post a run (signed in). Returns the player's best on the board. */
export async function submitScore(client, rec, run) {
  const { data, error } = await client.rpc('submit_score', {
    p_board: boardFor(rec),
    p_seed: String(rec.seed),
    p_score: scoreOf(rec),
    p_run: run,
    p_name: rec.name,
    p_color: rec.color ?? '',
  });
  if (error) throw new Error(onlineErrorMessage(error));
  return data;
}

/** Admin: remove an entry. */
export async function deleteScore(client, board, userId) {
  const { error } = await client.from('run_scores').delete().eq('board', board).eq('user_id', userId);
  if (error) throw new Error(onlineErrorMessage(error));
}
