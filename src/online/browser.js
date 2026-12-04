/**
 * The online level browser (Milestone 10e): main menu > Levels (?levels),
 * and each published level's page (?levelId=<id>).
 *
 * Browser: tabs (Popular, New, Top rated, My levels, Liked; Reports for
 * admins), search by name or author, filters (custom rules, length,
 * difficulty), level cards with a preview drawn from the level, pages. The
 * tab, search, filters and page are kept in the address, so Back returns to
 * the same list.
 *
 * Level page: play, like, report, copy the link, the leaderboard of the
 * current version (watch any time's recording), a time made while signed out
 * (posted after signing in), the author's tools (edit in the editor, delete)
 * and the admin tools (reports, hide / unhide, delete levels and times).
 */
import { CONFIG as C } from '../config.js';
import { load, loadProfile, save } from '../core/storage.js';
import { formatTime } from '../ui/hud.js';
import { currentUser, getClient, onAuthChange, onlineConfigured } from './supabase.js';
import { accountAction, accountHtml } from './account.js';
import {
  REPORT_REASONS,
  TABS,
  amIAdmin,
  browseLevels,
  clearRateText,
  deleteLevelTime,
  deleteOnlineLevel,
  difficultyOf,
  dismissReports,
  dropPendingTime,
  fetchLevel,
  isLiked,
  lengthOf,
  levelLeaderboard,
  levelReports,
  myLevelTime,
  onlineErrorMessage,
  onlineLevelLink,
  pendingTime,
  reportLevel,
  rulesText,
  setLevelStatus,
  setLiked,
  submitLevelTime,
} from './levels.js';
import { drawLevelPreview } from './preview.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const dateText = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '');
const NOT_SET_UP = `<p>Online levels aren't set up in this copy of the game.</p><p class="acct-dim">See the README section <b>Online levels</b>.</p>`;

/**
 * The page frame both screens share: a header (back button, title, account
 * button) with a sign-in panel under it.
 */
export function frame(parent, { back, title }) {
  const root = document.createElement('div');
  root.className = 'lv';
  root.innerHTML = `
    <header class="lv-head">
      <button type="button" data-lv="back">${esc(back)}</button>
      <h1>${esc(title)}</h1>
      <button type="button" data-lv="account" class="lv-acct-btn" hidden>Sign in</button>
    </header>
    <div class="lv-signin" hidden><div class="lv-signin-body"></div><p class="lv-signin-msg"></p></div>
    <div class="lv-main"></div>`;
  parent.appendChild(root);
  return root;
}

/** The account button and sign-in panel. Calls onChange(user) after signing in or out. */
export function accountPanel(root, onChange) {
  const btn = root.querySelector('[data-lv=account]');
  const panel = root.querySelector('.lv-signin');
  const body = panel.querySelector('.lv-signin-body');
  const msgEl = panel.querySelector('.lv-signin-msg');
  let user = null;
  const msg = (text, bad = false) => {
    msgEl.textContent = text;
    msgEl.classList.toggle('bad', bad);
  };
  const render = async () => {
    user = await currentUser();
    btn.hidden = false;
    btn.textContent = user ? 'Account' : 'Sign in';
    body.innerHTML = accountHtml(user);
  };
  btn.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
  });
  body.addEventListener('click', (e) => {
    const act = e.target.closest('[data-acct]')?.dataset.acct;
    if (act) accountAction(act, body, { msg, rerender: render });
  });
  onAuthChange(async (u) => {
    const changed = (u?.id ?? null) !== (user?.id ?? null);
    await render();
    if (changed) {
      if (u) panel.hidden = true;
      onChange(u);
    }
  });
  return {
    render,
    /** Open the panel with a reason ("Sign in to like levels"). */
    ask(reason) {
      panel.hidden = false;
      msg(reason);
      panel.scrollIntoView({ block: 'nearest' });
    },
  };
}

/** A level's small tags: length, difficulty. */
function tagsHtml(row) {
  const d = difficultyOf(row);
  return `<span class="lv-tag">${lengthOf(row)}</span><span class="lv-tag lv-${d}">${d === 'new' ? 'not rated yet' : d}</span>`;
}

/** "Custom rules" badge; its list shows on hover, or on tap. */
function rulesBadge(level) {
  const lines = rulesText(level);
  if (!lines.length) return '';
  return `<span class="lv-badge" tabindex="0" title="${esc(lines.join('\n'))}">Custom rules<span class="lv-pop">${lines.map(esc).join('<br>')}</span></span>`;
}

function cardHtml(row, i) {
  const status = row.status !== 'published' ? `<span class="lv-badge lv-status">${esc(row.status)}</span>` : '';
  const reports = row.reports ? `<span class="lv-badge lv-status">⚑ ${row.reports}</span>` : '';
  return `<a class="lv-card" href="?levelId=${esc(row.id)}">
    <canvas class="lv-thumb" data-i="${i}"></canvas>
    <span class="lv-info">
      <span class="lv-name">${esc(row.name)}</span>
      <span class="lv-by">by ${esc(row.author_name)}</span>
      <span class="lv-stats"><span title="Likes">♥ ${row.likes}</span><span title="Plays">▶ ${row.plays}</span><span title="Share of plays that reached the goal">${clearRateText(row)} cleared</span></span>
      <span class="lv-stats"><span title="Best time">🏆 ${row.best_time == null ? '–' : `${formatTime(row.best_time)} ${esc(row.best_time_player ?? '')}`}</span></span>
      <span class="lv-tags">${tagsHtml(row)}${rulesBadge(row.level)}${status}${reports}</span>
    </span>
  </a>`;
}

// Tapping a "Custom rules" badge (inside a link) shows its list instead of opening the level.
function badgeTaps(el) {
  el.addEventListener('click', (e) => {
    const badge = e.target.closest('.lv-badge');
    if (!badge || !badge.querySelector('.lv-pop')) return;
    e.preventDefault();
    badge.classList.toggle('open');
  });
}

// =====================================================================
// Browser (?levels)
// =====================================================================

export async function showLevelBrowser(parent, { onMenu }) {
  const root = frame(parent, { back: '← Menu', title: 'Levels' });
  root.querySelector('[data-lv=back]').addEventListener('click', onMenu);
  const main = root.querySelector('.lv-main');
  if (!onlineConfigured()) {
    main.innerHTML = NOT_SET_UP;
    return;
  }
  const params = new URLSearchParams(location.search);
  const state = {
    tab: TABS.some((t) => t.id === params.get('tab')) ? params.get('tab') : 'popular',
    search: params.get('q') ?? '',
    rules: params.get('rules') ?? '',
    length: params.get('length') ?? '',
    difficulty: params.get('difficulty') ?? '',
    page: Math.max(0, (Number(params.get('page')) || 1) - 1),
  };
  const O = C.online;
  main.innerHTML = `
    <nav class="lv-tabs" role="tablist"></nav>
    <div class="lv-filters">
      <input type="search" data-f="search" placeholder="Search by name or author" maxlength="${O.LEVEL_SEARCH_MAX_LENGTH}" />
      <label>Custom rules <select data-f="rules"><option value="">any</option><option value="yes">yes</option><option value="no">no</option></select></label>
      <label>Length <select data-f="length"><option value="">any</option><option value="short">short</option><option value="medium">medium</option><option value="long">long</option></select></label>
      <label>Difficulty <select data-f="difficulty"><option value="">any</option><option value="easy">easy</option><option value="medium">medium</option><option value="hard">hard</option></select></label>
    </div>
    <p class="lv-msg"></p>
    <div class="lv-grid"></div>
    <div class="lv-pages"></div>`;
  const $ = (sel) => main.querySelector(sel);
  for (const el of main.querySelectorAll('[data-f]')) el.value = state[el.dataset.f];

  let client;
  try {
    client = await getClient();
  } catch (err) {
    $('.lv-msg').textContent = err.message;
    return;
  }
  let user = null;
  let admin = false;
  let ready = false; // the list functions below exist
  const account = accountPanel(root, async (u) => {
    if (!ready) return;
    user = u;
    admin = u ? await amIAdmin(client) : false;
    if (!admin && state.tab === 'reports') state.tab = 'popular';
    renderTabs();
    list();
  });
  await account.render();
  user = await currentUser();
  admin = user ? await amIAdmin(client) : false;
  if (!admin && state.tab === 'reports') state.tab = 'popular';

  const renderTabs = () => {
    $('.lv-tabs').innerHTML = TABS.filter((t) => !t.admin || admin)
      .map((t) => `<button type="button" role="tab" data-tab="${t.id}" aria-selected="${t.id === state.tab}" class="${t.id === state.tab ? 'on' : ''}">${t.label}</button>`)
      .join('');
  };
  const remember = () => {
    const p = new URLSearchParams({ levels: '' });
    if (state.tab !== 'popular') p.set('tab', state.tab);
    if (state.search) p.set('q', state.search);
    for (const k of ['rules', 'length', 'difficulty']) if (state[k]) p.set(k, state[k]);
    if (state.page) p.set('page', String(state.page + 1));
    history.replaceState(null, '', `${location.pathname}?${p.toString().replace('levels=', 'levels')}`);
  };

  let request = 0;
  const list = async () => {
    remember();
    const mine = ++request;
    const msg = $('.lv-msg');
    msg.classList.remove('bad');
    const tab = TABS.find((t) => t.id === state.tab);
    if (tab.signedIn && !user) {
      $('.lv-grid').innerHTML = '';
      $('.lv-pages').innerHTML = '';
      msg.innerHTML = `${state.tab === 'mine' ? 'Sign in to see the levels you published.' : 'Sign in to see the levels you liked.'} <button type="button" data-lv="signin">Sign in</button>`;
      return;
    }
    msg.textContent = 'Loading…';
    try {
      const { rows, total } = await browseLevels(client, { ...state, userId: user?.id ?? null });
      if (mine !== request) return;
      const pages = Math.max(1, Math.ceil(total / O.LEVEL_BROWSER_PAGE_SIZE));
      if (state.page >= pages && total) {
        state.page = pages - 1;
        return list();
      }
      const filtered = state.search || state.rules || state.length || state.difficulty;
      msg.textContent = rows.length
        ? ''
        : filtered
          ? 'No levels match. Try other filters.'
          : { mine: "You haven't published any levels yet. Make one in the Level editor, then Publish it.", liked: 'Levels you like show up here.', reports: 'Nothing to review.' }[state.tab] ??
            'No levels yet. Make one in the Level editor and publish it!';
      $('.lv-grid').innerHTML = rows.map(cardHtml).join('');
      for (const cv of $('.lv-grid').querySelectorAll('canvas[data-i]')) drawLevelPreview(cv, rows[Number(cv.dataset.i)].level, 96, 132);
      $('.lv-pages').innerHTML =
        pages > 1
          ? `<button type="button" data-page="-1" ${state.page ? '' : 'disabled'}>‹ Prev</button><span>Page ${state.page + 1} of ${pages}</span><button type="button" data-page="1" ${state.page + 1 < pages ? '' : 'disabled'}>Next ›</button>`
          : '';
    } catch (err) {
      if (mine !== request) return;
      msg.textContent = onlineErrorMessage(err);
      msg.classList.add('bad');
    }
  };

  main.addEventListener('click', (e) => {
    const tab = e.target.closest('[data-tab]')?.dataset.tab;
    if (tab) {
      state.tab = tab;
      state.page = 0;
      renderTabs();
      list();
    }
    const page = e.target.closest('[data-page]')?.dataset.page;
    if (page) {
      state.page = Math.max(0, state.page + Number(page));
      list();
      root.scrollTo?.({ top: 0 });
    }
    if (e.target.closest('[data-lv=signin]')) account.ask('Sign in to see your levels.');
  });
  badgeTaps($('.lv-grid'));
  ready = true;
  let typing = null;
  main.addEventListener('input', (e) => {
    const f = e.target.dataset?.f;
    if (!f) return;
    state[f] = e.target.value;
    state.page = 0;
    clearTimeout(typing);
    typing = setTimeout(list, f === 'search' ? 300 : 0);
  });
  renderTabs();
  list();
}

// =====================================================================
// Level page (?levelId=<id>)
// =====================================================================

export async function showLevelPage(parent, id, { onBack }) {
  const root = frame(parent, { back: '← Levels', title: 'Level' });
  root.querySelector('[data-lv=back]').addEventListener('click', onBack);
  const main = root.querySelector('.lv-main');
  if (!onlineConfigured()) {
    main.innerHTML = NOT_SET_UP;
    return;
  }
  main.innerHTML = '<p class="lv-msg">Loading the level…</p>';
  let client;
  let data;
  try {
    client = await getClient();
    data = await fetchLevel(client, id);
  } catch (err) {
    main.innerHTML = '<p class="lv-msg bad"></p>';
    main.firstChild.textContent = `That level can't be opened: ${err.message}`;
    return;
  }
  const { level, version } = data;
  let row = data.row;
  document.title = `Bonkers · ${row.name}`;
  root.querySelector('h1').textContent = row.name;

  let user = null;
  let admin = false;
  let liked = false;
  let board = [];
  let mine = null;
  let reports = [];
  let reporting = false;
  let note = null; // [text, bad]
  let ready = false;
  const account = accountPanel(root, () => ready && refresh());
  await account.render();

  const refresh = async () => {
    user = await currentUser();
    try {
      [admin, liked, board, mine] = await Promise.all([
        user ? amIAdmin(client) : false,
        user ? isLiked(client, id).catch(() => false) : false,
        levelLeaderboard(client, id, version).catch(() => []),
        user ? myLevelTime(client, id, version, user.id) : null,
      ]);
      reports = admin ? await levelReports(client, id).catch(() => []) : [];
      if (admin || user?.id === row.author_id) row = (await fetchLevel(client, id).catch(() => null))?.row ?? row;
    } catch (err) {
      note = [onlineErrorMessage(err), true];
    }
    render();
  };

  const render = () => {
    const author = user && user.id === row.author_id;
    const pending = pendingTime(id, version);
    const rules = rulesText(level);
    const open = reports.filter((r) => !r.resolved);
    const inBoard = mine && board.some((b) => b.user_id === mine.user_id);
    main.innerHTML = `
      <div class="lv-detail">
        <canvas class="lv-big"></canvas>
        <div class="lv-about">
          <p class="lv-by">by <b>${esc(row.author_name)}</b> · ${dateText(row.created_at)}${row.version > 1 ? ` · version ${row.version} (${dateText(row.updated_at)})` : ''}${row.status !== 'published' ? ` · <span class="lv-badge lv-status">${esc(row.status)}</span>` : ''}</p>
          ${row.description ? `<p class="lv-desc">${esc(row.description)}</p>` : ''}
          <p class="lv-stats"><span>♥ ${row.likes} likes</span><span>▶ ${row.plays} plays</span><span>${clearRateText(row)} cleared</span><span>Creator's time ${formatTime(row.creator_time)}</span></p>
          <p class="lv-tags">${tagsHtml(row)}</p>
          ${rules.length ? `<div class="lv-rules"><b>Custom rules</b><ul>${rules.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>` : ''}
          <div class="lv-actions">
            <button type="button" data-act="play" class="lv-primary">▶ Play</button>
            <button type="button" data-act="race" title="Make a party that races this level">Race with friends</button>
            <button type="button" data-act="like" class="${liked ? 'on' : ''}" aria-pressed="${liked}">${liked ? '♥ Liked' : '♡ Like'}</button>
            <button type="button" data-act="copy">Copy link</button>
            <button type="button" data-act="watch" data-user="creator">Watch the creator's clear</button>
            <button type="button" data-act="report">⚑ Report</button>
          </div>
          ${
            reporting
              ? `<div class="lv-report"><b>What's wrong with this level?</b>
                ${REPORT_REASONS.map((r, i) => `<label><input type="radio" name="reason" value="${r.id}" ${i ? '' : 'checked'} /> ${r.label}</label>`).join('')}
                <textarea data-in="note" maxlength="${C.editor.LEVEL_DESCRIPTION_MAX_LENGTH}" placeholder="Anything else? (optional)"></textarea>
                <div class="acct-row"><button type="button" data-act="send-report">Send report</button><button type="button" data-act="cancel-report">Cancel</button></div></div>`
              : ''
          }
          ${
            pending
              ? `<p class="lv-pending">You finished this level in <b>${formatTime(pending.time)}</b> while signed out. ${user ? '<button type="button" data-act="post">Post it to the leaderboard</button>' : '<button type="button" data-act="signin">Sign in to post it</button>'}</p>`
              : ''
          }
          ${author ? `<div class="lv-owner"><b>Your level</b> <button type="button" data-act="edit">Edit in the editor</button> <button type="button" data-act="delete">Delete level</button></div>` : ''}
          ${
            admin
              ? `<div class="lv-admin"><b>Admin</b> · status <b>${esc(row.status)}</b> · ${open.length} open report${open.length === 1 ? '' : 's'}
                ${reports.length ? `<ul>${reports.map((r) => `<li class="${r.resolved ? 'done' : ''}">${esc(REPORT_REASONS.find((x) => x.id === r.reason)?.label ?? r.reason)}${r.note ? `: “${esc(r.note)}”` : ''} <small>${dateText(r.created_at)}${r.resolved ? ' · reviewed' : ''}</small></li>`).join('')}</ul>` : ''}
                <div class="acct-row">
                  ${row.status === 'published' ? '<button type="button" data-act="hide">Hide</button>' : '<button type="button" data-act="unhide">Unhide</button>'}
                  ${open.length ? '<button type="button" data-act="dismiss">Mark reports reviewed</button>' : ''}
                  ${author ? '' : '<button type="button" data-act="delete">Delete level</button>'}
                </div></div>`
              : ''
          }
          <p class="lv-msg"></p>
        </div>
      </div>
      <h2>Leaderboard${row.version > 1 ? ` <small>(version ${row.version}; older versions' times are kept apart)</small>` : ''}</h2>
      ${
        board.length
          ? `<table class="lv-board"><thead><tr><th>#</th><th>Player</th><th>Time</th><th>When</th><th></th></tr></thead><tbody>
            ${board
              .map(
                (b, i) => `<tr class="${mine && b.user_id === mine.user_id ? 'me' : ''}"><td>${i + 1}</td><td>${esc(b.player_name)}</td><td>${formatTime(b.time)}</td><td>${dateText(b.created_at)}</td>
                <td><button type="button" data-act="watch" data-user="${esc(b.user_id)}">▶ Watch</button>${admin ? ` <button type="button" data-act="deltime" data-user="${esc(b.user_id)}">Delete</button>` : ''}</td></tr>`,
              )
              .join('')}
            </tbody></table>`
          : `<p class="acct-dim">No times yet. ${user ? 'Finish the level to post the first one!' : 'Sign in and finish the level to post the first one!'}</p>`
      }
      ${mine && !inBoard ? `<p class="lv-mine">Your best: <b>${formatTime(mine.time)}</b> (#${mine.rank})</p>` : ''}
      ${user ? '' : '<p class="acct-dim">Times are posted by signed-in players.</p>'}`;
    drawLevelPreview(main.querySelector('.lv-big'), level, 200, 320);
    if (note) msg(...note);
  };

  const msg = (text, bad = false) => {
    note = [text, bad];
    const el = main.querySelector('.lv-msg');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('bad', bad);
  };
  const go = (search) => {
    location.search = search;
  };
  const sure = (text) => window.confirm(text);

  main.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    try {
      if (act === 'play') go(`levelId=${id}&play=1`);
      else if (act === 'race') go(`party=new&raceLevel=${id}`);
      else if (act === 'watch') go(`levelId=${id}&watch=${encodeURIComponent(b.dataset.user)}`);
      else if (act === 'copy') {
        const url = onlineLevelLink(id);
        try {
          await navigator.clipboard.writeText(url);
          msg('Link copied');
        } catch {
          window.prompt('Copy the link:', url);
        }
      } else if (act === 'like') {
        if (!user) return account.ask('Sign in to like levels.');
        b.disabled = true;
        await setLiked(client, id, user.id, !liked);
        row = { ...row, likes: row.likes + (liked ? -1 : 1) };
        liked = !liked;
        note = null;
        render();
      } else if (act === 'report') {
        if (!user) return account.ask('Sign in to report a level.');
        reporting = !reporting;
        render();
      } else if (act === 'cancel-report') {
        reporting = false;
        render();
      } else if (act === 'send-report') {
        const reason = main.querySelector('input[name=reason]:checked')?.value ?? 'broken';
        await reportLevel(client, id, reason, main.querySelector('[data-in=note]')?.value ?? '');
        reporting = false;
        note = ['Thanks! The report was sent.', false];
        render();
      } else if (act === 'signin') account.ask('Sign in to post your time.');
      else if (act === 'post') {
        const p = pendingTime(id, version);
        if (!p) return;
        b.disabled = true;
        const best = await submitLevelTime(client, { ...p, name: loadProfile().name });
        dropPendingTime(id);
        note = [best < p.time - 1e-9 ? `Posted. Your best stays ${formatTime(best)}.` : `Posted: ${formatTime(p.time)}`, false];
        await refresh();
      } else if (act === 'edit') {
        openInEditor(level, id);
      } else if (act === 'delete') {
        if (!sure(`Delete "${row.name}" for everyone? Its likes and leaderboard go too. This can't be undone.`)) return;
        await deleteOnlineLevel(client, id);
        forgetOnlineId(id);
        go('levels&tab=mine');
      } else if (act === 'hide' || act === 'unhide') {
        await setLevelStatus(client, id, act === 'hide' ? 'hidden' : 'published');
        note = [act === 'hide' ? 'Hidden: only you and the author can see it now.' : 'Visible to everyone again.', false];
        await refresh();
      } else if (act === 'dismiss') {
        await dismissReports(client, id);
        note = ['Reports marked as reviewed.', false];
        await refresh();
      } else if (act === 'deltime') {
        const t = board.find((x) => x.user_id === b.dataset.user);
        if (!t || !sure(`Delete ${t.player_name}'s time ${formatTime(t.time)}?`)) return;
        await deleteLevelTime(client, id, version, t.user_id);
        note = ['Time deleted.', false];
        await refresh();
      }
    } catch (err) {
      b.disabled = false;
      msg(onlineErrorMessage(err), true);
    }
  });
  ready = true;
  await refresh();
}

/** Put a published level into My levels (linked to it, so Publish updates it) and open the editor. */
export function openInEditor(level, onlineId) {
  const all = load('myLevels', {});
  let localId = Object.keys(all).find((k) => all[k].onlineId === onlineId);
  if (!localId) {
    localId = globalThis.crypto?.randomUUID?.() ?? `lv-${Date.now().toString(36)}`;
    const { id, ...copy } = level;
    all[localId] = { level: copy, savedAt: Date.now(), onlineId };
    if (!save('myLevels', all)) throw new Error("Couldn't save it on this device (storage full?)");
  }
  location.search = `editor&open=${encodeURIComponent(localId)}`;
}

/** A deleted level: My levels entries stop pointing at it. */
function forgetOnlineId(onlineId) {
  const all = load('myLevels', {});
  let changed = false;
  for (const e of Object.values(all)) {
    if (e.onlineId === onlineId) {
      delete e.onlineId;
      changed = true;
    }
  }
  if (changed) save('myLevels', all);
}
