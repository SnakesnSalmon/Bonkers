/**
 * The Leaderboards screen (main menu > Leaderboards, ?leaderboards): the
 * online Daily board (today's, or an earlier day's) and the Infinite depth
 * board. Each entry can be watched (&watch=<user id> plays its recording,
 * then comes back here); admins can delete entries. Runs post themselves
 * when a signed-in player finishes; a best kept on this device (signed out)
 * can be posted from here after signing in.
 *
 *   ?leaderboards&board=daily&day=YYYY-MM-DD   (default: today, UTC)
 *   ?leaderboards&board=infinite
 */
import { CONFIG as C } from '../config.js';
import { cleanName, loadProfile } from '../core/storage.js';
import { formatTime } from '../ui/hud.js';
import { currentUser, getClient, onlineConfigured } from './supabase.js';
import { accountPanel, dateText, esc, frame } from './browser.js';
import { amIAdmin, onlineErrorMessage } from './levels.js';
import { leaderboard } from './leaderboard.js';
import { betterScore, boardScores, byDepth, dailyBoard, deleteScore, myScore, postable, shiftDay, submitScore } from './scores.js';

const todayUtc = () => new Date().toISOString().slice(0, 10);
const dayText = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { timeZone: 'UTC', weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' });
const scoreText = (board, score) => (byDepth(board) ? `depth ${Math.floor(score)}` : formatTime(score));

/** Where the screen is (board and day), from / to the address. */
export function boardState(search = location.search) {
  const p = new URLSearchParams(search);
  const today = todayUtc();
  const day = /^\d{4}-\d{2}-\d{2}$/.test(p.get('day') ?? '') && p.get('day') <= today ? p.get('day') : today;
  return { kind: p.get('board') === 'infinite' ? 'infinite' : 'daily', day };
}
export const boardOf = (state) => (state.kind === 'infinite' ? 'infinite' : dailyBoard(state.day));
export function boardSearch(state, extra = {}) {
  const p = new URLSearchParams({ board: state.kind, ...(state.kind === 'daily' && state.day !== todayUtc() ? { day: state.day } : {}), ...extra });
  return `leaderboards&${p}`;
}

export async function showLeaderboards(parent, { onMenu }) {
  const root = frame(parent, { back: '← Menu', title: 'Leaderboards' });
  root.querySelector('[data-lv=back]').addEventListener('click', onMenu);
  const main = root.querySelector('.lv-main');
  if (!onlineConfigured()) {
    main.innerHTML = `<p>Online leaderboards aren't set up in this copy of the game.</p>`;
    return;
  }
  const state = boardState();
  let client;
  try {
    client = await getClient();
  } catch (err) {
    main.innerHTML = `<p class="lv-msg bad">${esc(err.message)}</p>`;
    return;
  }
  let user = null;
  let admin = false;
  let ready = false;
  let note = null;
  const account = accountPanel(root, async (u) => {
    if (!ready) return;
    user = u;
    admin = u ? await amIAdmin(client) : false;
    load();
  });
  await account.render();
  user = await currentUser();
  admin = user ? await amIAdmin(client) : false;

  const msg = (text, bad = false) => {
    note = [text, bad];
    const el = main.querySelector('.lv-msg');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('bad', bad);
  };

  let request = 0;
  const load = async () => {
    history.replaceState(null, '', `${location.pathname}?${boardSearch(state)}`);
    const board = boardOf(state);
    const depth = byDepth(board);
    const today = todayUtc();
    const mineReq = ++request;
    main.innerHTML = `${tabsHtml()}<p class="lv-msg">Loading…</p>`;
    let rows;
    let mine = null;
    try {
      rows = await boardScores(client, board);
      if (user) mine = await myScore(client, board, user.id);
    } catch (err) {
      if (mineReq !== request) return;
      msg(onlineErrorMessage(err), true);
      return;
    }
    if (mineReq !== request) return;
    // This device's best on the board, if it could still go up.
    const [local] = await leaderboard.top(board, 1);
    const localRec = local && { mode: depth ? 'infinite' : 'daily', seed: local.seed, result: local.result, name: local.name, color: local.color };
    const localScore = local && (depth ? local.result.depth : local.result.time);
    const canPost = localRec && postable(localRec) && betterScore(board, localScore, mine?.score);
    const inBoard = mine && rows.some((r) => r.user_id === mine.user_id);
    main.innerHTML = `
      ${tabsHtml()}
      <div class="lb-bar">
        ${
          depth
            ? '<span class="lb-title">Deepest Infinite runs <small>(any seed)</small></span>'
            : `<button type="button" data-act="day" data-n="-1">‹</button><span class="lb-title">${dayText(state.day)}${state.day === today ? ' <small>(today)</small>' : ''}</span><button type="button" data-act="day" data-n="1" ${state.day >= today ? 'disabled' : ''}>›</button>`
        }
        <button type="button" data-act="play" class="lv-primary lv-play">▶ ${depth ? 'Play Infinite' : state.day === today ? "Play today's Daily" : 'Play this Daily'}</button>
      </div>
      ${
        canPost
          ? `<p class="lv-pending">Your best on this device: <b>${scoreText(board, localScore)}</b>. ${user ? '<button type="button" data-act="post">Post it</button>' : '<button type="button" data-act="signin">Sign in to post it</button>'}</p>`
          : ''
      }
      <p class="lv-msg"></p>
      ${
        rows.length
          ? `<table class="lv-board"><thead><tr><th>#</th><th>Player</th><th>${depth ? 'Depth' : 'Time'}</th>${depth ? '<th>Seed</th>' : ''}<th>When</th><th></th></tr></thead><tbody>
            ${rows
              .map(
                (r, i) => `<tr class="${user && r.user_id === user.id ? 'me' : ''}"><td>${i + 1}</td><td><span class="lb-dot" style="background:${esc(/^#[0-9a-f]{3,8}$/i.test(r.color) ? r.color : '#888')}"></span>${esc(r.player_name)}</td><td>${scoreText(board, r.score)}</td>${depth ? `<td>${esc(r.seed)}</td>` : ''}<td>${dateText(r.created_at)}</td>
                <td><button type="button" data-act="watch" data-user="${esc(r.user_id)}">▶ Watch</button>${admin ? ` <button type="button" data-act="delete" data-user="${esc(r.user_id)}" data-name="${esc(r.player_name)}">Delete</button>` : ''}</td></tr>`,
              )
              .join('')}
            </tbody></table>`
          : `<p class="acct-dim">No ${depth ? 'runs' : 'times'} yet.${state.day < shiftDay(today, -C.online.DAILY_POST_DAYS_LATE) && !depth ? '' : user ? ' Play to post the first one!' : ' Sign in and play to post the first one!'}</p>`
      }
      ${mine && !inBoard ? `<p class="lv-mine">Your best: <b>${scoreText(board, mine.score)}</b> (#${mine.rank})</p>` : ''}
      <p class="acct-dim">${user ? `Your runs post themselves when you ${depth ? 'finish an Infinite run' : 'reach the goal'}.` : 'Runs are posted by signed-in players.'} Debug and tuned runs aren't posted.</p>`;
    if (note) msg(...note);
  };
  const tabsHtml = () =>
    `<nav class="lv-tabs" role="tablist">${['daily', 'infinite']
      .map((k) => `<button type="button" role="tab" data-kind="${k}" aria-selected="${k === state.kind}" class="${k === state.kind ? 'on' : ''}">${k === 'daily' ? 'Daily' : 'Infinite'}</button>`)
      .join('')}</nav>`;

  main.addEventListener('click', async (e) => {
    const kind = e.target.closest('[data-kind]')?.dataset.kind;
    if (kind && kind !== state.kind) {
      state.kind = kind;
      note = null;
      return load();
    }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    const board = boardOf(state);
    try {
      if (act === 'day') {
        state.day = shiftDay(state.day, Number(b.dataset.n));
        if (state.day > todayUtc()) state.day = todayUtc();
        note = null;
        load();
      } else if (act === 'play') {
        location.search = state.kind === 'infinite' ? 'infinite=1' : state.day === todayUtc() ? 'daily=1' : `daily=1&day=${state.day}`;
      } else if (act === 'watch') {
        location.search = boardSearch(state, { watch: b.dataset.user });
      } else if (act === 'signin') {
        account.ask('Sign in to post your runs.');
      } else if (act === 'post') {
        const [local] = await leaderboard.top(board, 1);
        if (!local) return;
        b.disabled = true;
        const rec = { mode: state.kind, seed: local.seed, result: local.result, name: cleanName(loadProfile().name), color: local.color };
        await submitScore(client, rec, local.code);
        note = ['Posted!', false];
        load();
      } else if (act === 'delete') {
        if (!window.confirm(`Delete ${b.dataset.name}'s entry from this leaderboard? This can't be undone.`)) return;
        await deleteScore(client, board, b.dataset.user);
        note = ['Entry deleted.', false];
        load();
      }
    } catch (err) {
      b.disabled = false;
      msg(onlineErrorMessage(err), true);
    }
  });
  ready = true;
  load();
}
