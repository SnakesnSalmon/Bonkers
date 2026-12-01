/**
 * Leaderboards: the interface the game talks to, so online boards can be
 * added later without touching the game (Milestone 7 prepares it; only the
 * local board exists now).
 *
 * Boards (boardFor):
 *   'daily:<daily seed>'   fastest times on that day's stage
 *   'stage:<seed>'         fastest times on a stage seed
 *   'infinite'             deepest Infinite runs (any seed)
 * An entry: { result: {time}|{depth}, name, color, date, seed, code }, where
 * code is the run's share code (replay/runs.js): seed + inputs + perk choices.
 *
 * Online later: submit() sends the code; the server decodes it and replays
 * it headless with verifyRun() (replay/runs.js runs in Node, no DOM) before
 * accepting the claimed time/depth. Runs made with debug flight, the debug
 * perk menu or tuned values are never submitted.
 *
 * @typedef {{submit(rec:object, code:string): Promise<boolean>, top(board:string, n?:number): Promise<object[]>}} Leaderboard
 */
import { load, save } from '../core/storage.js';

/** Which board a recording belongs to (null: not a ranked mode). */
export function boardFor(rec) {
  if (rec.mode === 'daily') return `daily:${rec.seed}`;
  if (rec.mode === 'stage') return `stage:${rec.seed}`;
  if (rec.mode === 'infinite') return 'infinite';
  return null;
}

/** Is result a better than b on this board? */
export function better(board, a, b) {
  if (!b) return true;
  return board === 'infinite' ? a.depth > b.depth : a.time < b.time;
}

/** Can this recording be ranked at all? */
export function rankable(rec) {
  if (!rec || rec.debug || rec.config === 'tuned' || !boardFor(rec)) return false;
  return rec.mode === 'infinite' ? rec.result?.depth > 0 : typeof rec.result?.time === 'number';
}

/** This device's own runs (localStorage), best LOCAL_BOARD_SIZE per board. */
export class LocalLeaderboard {
  constructor(size = 5) {
    this.size = size;
  }

  async submit(rec, code) {
    if (!rankable(rec)) return false;
    const board = boardFor(rec);
    const all = load('runs', {});
    const list = all[board] ?? [];
    const entry = { result: rec.result, name: rec.name, color: rec.color, date: rec.date, seed: rec.seed, code };
    list.push(entry);
    list.sort((a, b) => (better(board, a.result, b.result) ? -1 : better(board, b.result, a.result) ? 1 : 0));
    all[board] = list.slice(0, this.size);
    save('runs', all);
    return all[board].includes(entry);
  }

  async top(board, n = this.size) {
    return (load('runs', {})[board] ?? []).slice(0, n);
  }
}

/** The board the game uses (online boards will plug in here). */
export const leaderboard = new LocalLeaderboard();
