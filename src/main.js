/**
 * Browser entry point. Shows the main menu, or runs one game, depending on
 * the URL:
 *   (no parameters)  main menu
 *   ?seed=abc        Stage mode for that seed
 *   ?daily=1         Daily stage (seed from today's UTC date; &day=YYYY-MM-DD an earlier day's)
 *   ?infinite=1&seed=abc   Infinite mode (random seed if none)
 *   ?level=test      the hand-made test level
 *   ?run=<code>      watch a recorded run (replay/runs.js share code)
 *   ?party=CODE      a party (lobby, then races in this same page); ?party=new creates one
 *   ?editor          the level editor (&seed=abc[&daily=1]: that stage, as a level to edit)
 *   ?level=<code>    play a shared custom level (level/share.js); ?level=test is the old test level
 *   ?test=1          the editor's test play (the level comes from this device; Esc returns)
 *   ?levels          the online level browser (online/browser.js; &tab=, &q=, filters, &page=)
 *   ?levelId=<id>    a published level's page; &play=1 plays it; &watch=<user id|creator> watches a time
 *   ?leaderboards    online Daily / Infinite leaderboards (online/boards.js; &board=, &day=, &watch=<user id>)
 *
 * Each page load runs one game. Physics always advances in FIXED_TIMESTEP
 * steps (deterministic); rendering runs at the display rate and interpolates
 * between the last two steps.
 */
import { CONFIG as C } from './config.js';
import { Game } from './core/game.js';
import { applySavedSettings, loadProfile } from './core/storage.js';
import { TestMode } from './modes/testMode.js';
import { StageMode, dailySeed } from './modes/stageMode.js';
import { InfiniteMode } from './modes/infiniteMode.js';
import { InputManager } from './input/input.js';
import { KeyboardSource } from './input/keyboard.js';
import { TouchSource } from './input/touch.js';
import { Renderer } from './render/renderer.js';
import { Hud } from './ui/hud.js';
import { Menu } from './ui/menu.js';
import { TuningPanel } from './ui/tuningPanel.js';
import { PerkPopup } from './ui/perkPopup.js';
import { PerkMenu } from './ui/perkMenu.js';
import { computePlayerStats } from './modifiers/stats.js';
import { AudioManager } from './audio/audio.js';
import { dangerLevel } from './render/danger.js';
import { RunRecorder, RunPlayback, decodeRunCode, encodeRunCode, gameplayConfigHash, modeFor, runResult } from './replay/runs.js';
import { leaderboard, rankable } from './online/leaderboard.js';
import { formatTime } from './ui/hud.js';
import { Sfx } from './audio/sfx.js';
import { GameEvents } from './ui/events.js';
import { connectParty, forgetParty } from './party/net.js';
import { Lobby } from './party/lobby.js';
import { PartyRace } from './party/race.js';
import { PartyLevel, sendPartyLevel } from './party/partyLevel.js';
import { LevelEditor } from './editor/editor.js';
import { LevelMode } from './modes/levelMode.js';
import { decodeLevelCode, levelHash } from './level/share.js';
import { getClient, onlineConfigured, returningFromSignIn } from './online/supabase.js';
import { fetchLevel, keepPendingTime, recordClear, recordPlay, submitLevelTime, timeRun } from './online/levels.js';
import { showLevelBrowser, showLevelPage } from './online/browser.js';
import { boardOf, boardSearch, boardState, showLeaderboards } from './online/boards.js';
import { postable, scoreRun, submitScore } from './online/scores.js';
import { currentUser } from './online/supabase.js';
import { parseLevel } from './level/format.js';
import { load } from './core/storage.js';
import { TestTrail } from './editor/testTrail.js';

const canvas = document.getElementById('game');
const uiRoot = document.getElementById('ui');
applySavedSettings();

const params = new URLSearchParams(location.search);
const randomSeed = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000);
const goToSeed = (seed) => {
  location.search = new URLSearchParams({ seed: seed || randomSeed() }).toString();
};
/** Today's Daily seed, or an earlier day's (never a later one). */
const dailyDaySeed = (day) => (/^\d{4}-\d{2}-\d{2}$/.test(day ?? '') && `daily-${day}` < dailySeed() ? `daily-${day}` : dailySeed());
const goToDaily = () => {
  location.search = 'daily=1';
};
const goToInfinite = (seed) => {
  location.search = new URLSearchParams({ infinite: '1', seed: seed || randomSeed() }).toString();
};
const goToMenu = () => {
  location.search = '';
};

// Back from an email sign-in link: let the online code read the session from the address.
if (onlineConfigured() && returningFromSignIn()) getClient().catch((err) => console.warn('[bonkers] sign-in', err));

if (params.has('editor')) {
  window.bonkers = { editor: new LevelEditor(canvas, uiRoot, { onMenu: goToMenu }), CONFIG: C };
} else if (params.has('party')) {
  runParty(params.get('party'));
} else if (params.has('run')) {
  // Watch a recorded run.
  decodeRunCode(params.get('run'))
    .then((rec) => runGame(rec))
    .catch((err) => {
      console.warn('[bonkers] bad run code', err);
      uiRoot.innerHTML = '<div class="menu"><div class="menu-panel"><h1>Bonkers</h1><p>That replay link is broken or incomplete.</p><button type="button" onclick="location.search=\'\'">Main menu</button></div></div>';
      canvas.hidden = true;
    });
} else if (params.has('test')) {
  // The editor's test play (in a frame over the editor; Esc goes back to it).
  const exit = () => (window.parent !== window ? window.parent.postMessage({ type: 'bonkers-test-exit' }, location.origin) : goToMenu());
  try {
    const t = load('editorTest', null);
    runGame(null, null, { level: parseLevel(t.level).level, from: t.from ?? null, test: true, onExit: exit });
  } catch (err) {
    console.warn('[bonkers] test play failed', err);
    exit();
  }
} else if (params.has('level') && params.get('level') !== 'test') {
  // A shared custom level.
  try {
    runGame(null, null, { level: decodeLevelCode(params.get('level')).level });
  } catch (err) {
    canvas.hidden = true;
    uiRoot.innerHTML = '<div class="party-panel"><div class="menu-card"><h1>Bonkers</h1><p></p><button type="button">Main menu</button></div></div>';
    uiRoot.querySelector('p').textContent = `That level link doesn't work: ${err.message}`;
    uiRoot.querySelector('button').addEventListener('click', goToMenu);
  }
} else if (params.has('levels')) {
  // The online level browser.
  canvas.hidden = true;
  showLevelBrowser(uiRoot, { onMenu: goToMenu });
} else if (params.has('levelId') && (params.has('play') || params.has('watch'))) {
  // Play a published level, or watch a time posted on it (back to its page after).
  canvas.hidden = true;
  const id = params.get('levelId');
  const watch = params.get('watch');
  const panel = showPanel(watch ? 'Loading the replay…' : 'Loading the level…');
  const back = () => {
    location.search = `levelId=${encodeURIComponent(id)}`;
  };
  getClient()
    .then(async (client) => {
      if (!client) throw new Error("Online levels aren't set up in this copy of the game.");
      const { level, version } = await fetchLevel(client, id);
      const rec = watch ? await decodeRunCode(await timeRun(client, id, version, watch)) : null;
      panel.remove();
      canvas.hidden = false;
      if (!rec) recordPlay(client, level.id);
      runGame(rec, null, { level, online: { client, id: level.id, version }, onExit: back });
    })
    .catch((err) => {
      panel.remove();
      showPanel(`${watch ? "That replay can't be shown" : "That level can't be opened"}: ${err.message}`, true);
    });
} else if (params.has('leaderboards') && params.has('watch')) {
  // Watch an entry on an online leaderboard (back to the board after).
  canvas.hidden = true;
  const state = boardState();
  const panel = showPanel('Loading the replay…');
  const back = () => {
    location.search = boardSearch(state);
  };
  getClient()
    .then(async (client) => {
      if (!client) throw new Error("Online leaderboards aren't set up in this copy of the game.");
      const rec = await decodeRunCode(await scoreRun(client, boardOf(state), params.get('watch')));
      panel.remove();
      canvas.hidden = false;
      runGame(rec, null, null, { onExit: back });
    })
    .catch((err) => {
      panel.remove();
      showPanel(`That replay can't be shown: ${err.message}`, true);
    });
} else if (params.has('leaderboards')) {
  canvas.hidden = true;
  showLeaderboards(uiRoot, { onMenu: goToMenu });
} else if (params.has('levelId')) {
  // A published level's page.
  canvas.hidden = true;
  showLevelPage(uiRoot, params.get('levelId'), {
    onBack: () => {
      location.search = 'levels';
    },
  });
} else if (params.has('infinite') && !params.get('seed')) {
  goToInfinite(); // give the run a seed in the URL (so it can be replayed/shared)
} else if (params.has('seed') || params.has('daily') || params.has('infinite') || params.get('level') === 'test') {
  runGame();
} else {
  canvas.hidden = true;
  new Menu(uiRoot, { onStage: goToSeed, onDaily: goToDaily, onInfinite: goToInfinite });
}

/** Result text for a recording ("1:02.34" / "depth 812"). */
function resultText(result) {
  if (!result) return '';
  if (typeof result.time === 'number') return formatTime(result.time);
  if (typeof result.depth === 'number') return `depth ${Math.floor(result.depth)}`;
  return 'unfinished';
}

/** A message panel (connecting, errors) with an optional main-menu button. */
function showPanel(text, withButton = false) {
  const el = document.createElement('div');
  el.className = 'party-panel';
  el.innerHTML = `<div class="menu-card"><h1>Bonkers</h1><p></p>${withButton ? '<button type="button">Main menu</button>' : ''}</div>`;
  el.querySelector('p').textContent = text;
  el.querySelector('button')?.addEventListener('click', goToMenu);
  uiRoot.appendChild(el);
  return el;
}

/**
 * Party page: connect (create / join / rejoin our seat), show the lobby; when
 * a race we're in counts down, start the game in this same page (the stage is
 * generated during the countdown). A rematch reloads the page, which takes the
 * same seat again (net.js), back in the lobby.
 */
async function runParty(code) {
  canvas.hidden = true;
  const panel = showPanel(code === 'new' ? 'Creating a party…' : `Joining party ${code.toUpperCase()}…`);
  let room;
  try {
    room = await connectParty(code, loadProfile());
  } catch (err) {
    panel.remove();
    console.warn('[bonkers] party connection failed', err);
    const why = /full/i.test(String(err?.message)) ? 'That party is full.' : code === 'new' ? "Couldn't reach the party server." : `Couldn't join party ${code.toUpperCase()}: it may have ended, or the server is unreachable.`;
    showPanel(why, true);
    return;
  }
  panel.remove();
  const raceLevel = code === 'new' ? params.get('raceLevel') : null;
  history.replaceState(null, '', `?party=${room.roomId}`);
  let lobby = null;
  let inRace = false;
  let leaving = false;
  // A custom level race: the level, downloaded from the party and checked (10f).
  const partyLevel = new PartyLevel(room, {
    onChange: () => {
      lobby?.render();
      follow();
    },
    onError: (message) => lobby?.notice(message),
  });
  const leave = async () => {
    leaving = true;
    partyLevel.destroy();
    forgetParty(room.roomId);
    try {
      await room.leave();
    } catch {
      // gone anyway
    }
    goToMenu();
  };
  room.onLeave(() => {
    if (leaving) return;
    lobby?.destroy();
    showPanel('Disconnected from the party.', true);
  });
  const follow = () => {
    const s = room.state;
    const me = s.players?.get(room.sessionId);
    if (inRace || !me?.racing) return;
    // A custom level we don't have yet (the right version): wait for the download.
    const level = s.mode === 'level' ? (partyLevel.ready ? partyLevel.level : null) : undefined;
    if (s.phase === 'countdown' && level !== null) {
      inRace = true;
      lobby?.destroy();
      lobby = null;
      canvas.hidden = false;
      runGame(null, { room, onLeave: leave, level });
    } else if (s.phase === 'race') {
      room.send('forfeit'); // back mid-race without our game (page reloaded, or no level): out of this one
    }
  };
  lobby = new Lobby(uiRoot, room, { onLeave: leave, partyLevel });
  room.onStateChange(follow);
  follow();
  // "Race with friends" on a level page: the new party starts on that level.
  if (raceLevel) {
    try {
      const client = await getClient();
      if (!client) throw new Error("online levels aren't set up in this copy of the game");
      const { level } = await fetchLevel(client, raceLevel);
      sendPartyLevel(room, level, raceLevel);
    } catch (err) {
      lobby?.notice(`Couldn't load that level: ${err.message}`);
    }
  }
}

/**
 * @param {object|null} replay  a recording to watch instead of playing
 * @param {{room: object, onLeave: () => void, level?: object}|null} party  a party race (party/race.js); level: a custom level race's level
 * @param {{level: object, from?: object, test?: boolean, onExit?: () => void, online?: {client: object, id: string, version: number}}|null} custom  a custom level (online: a published one)
 * @param {{onExit?: () => void}} [opts]  onExit: where Esc / ☰ go instead of the menu (a replay watched from a leaderboard)
 */
function runGame(replay = null, party = null, custom = null, opts = {}) {
  // Esc / ☰ leave to the menu, or (editor test play) back to the editor.
  // The editor's test play also sends back where the ball went (the test path).
  const trail = custom?.test && !replay ? new TestTrail() : null;
  const exitTo = custom?.onExit ?? opts.onExit ?? goToMenu;
  const leave = () => {
    if (trail && window.parent !== window) window.parent.postMessage({ type: 'bonkers-test-trail', runs: trail.result() }, location.origin);
    exitTo();
  };
  const profile = loadProfile();
  const input = new InputManager();
  input.addSource(new KeyboardSource());
  const touch = input.addSource(new TouchSource(uiRoot));
  touch.setButtonEnabled('item', false);

  const makeMode = () => {
    if (replay) return modeFor(replay, { worker: true, level: custom?.level });
    if (party) {
      // The race: everyone on the room's mode and seed; the stage clock runs from the start.
      const { mode: m, seed } = party.room.state;
      if (m === 'infinite') return new InfiniteMode(seed, { party: true });
      if (m === 'level') return new LevelMode(party.level, { raceClock: true }); // a try's time limit counts per try
      return new StageMode(seed, { daily: m === 'daily', raceClock: true });
    }
    if (custom) return new LevelMode(custom.level, { from: custom.from, test: custom.test });
    if (params.get('level') === 'test') return new TestMode();
    if (params.has('infinite')) return new InfiniteMode(params.get('seed'));
    if (params.has('daily')) return new StageMode(dailyDaySeed(params.get('day')), { daily: true });
    return new StageMode(params.get('seed'));
  };
  let mode = makeMode();
  const makeGame = () => {
    const g = new Game(mode);
    g.ballColor = replay ? replay.color || profile.color : profile.color;
    g.playerName = replay ? replay.name : profile.name;
    return g;
  };
  let game = makeGame();
  const renderer = new Renderer(canvas);
  const modeTitle =
    mode.name === 'level' ? `${custom?.test ? 'testing' : 'level'} · ${mode.label}` : mode.name === 'test' ? 'test level' : mode.name === 'infinite' ? `infinite · seed ${mode.seed}` : mode.daily ? mode.label : `stage · seed ${mode.seed}`;
  const title = replay ? `replay · ${modeTitle}` : party ? `party ${party.room.roomId} · ${party.level ? party.level.name : party.room.state.mode}` : modeTitle;
  let race = null;
  const hud = new Hud(uiRoot, { title, onMenu: () => (race ? race.keydown({ code: 'Escape' }, game) : leave()) });
  if (custom?.test) hud.setTestMode();
  else if (custom) hud.setGoalHint(custom.online ? 'R try again · Esc back to the level page' : 'R try again · Esc menu');
  if (party) hud.setPartyMode();
  document.title = `Bonkers · ${title}`;
  if (game.level.report) console.info('[bonkers] stage generated', game.level.report);
  const audio = new AudioManager();
  const sfx = new Sfx(audio);
  const events = new GameEvents();

  // --- Run recording / replay ------------------------------------------------
  // Live: every attempt is recorded; at its end (goal / run over) it can be
  // watched or shared, and a ranked result goes to the leaderboard.
  // (Party runs are recorded too, but never ranked: boardFor('party') is null.)
  const runKind = party ? 'party' : mode.name === 'infinite' ? 'infinite' : mode.daily ? 'daily' : mode.name;
  const newRecorder = () => new RunRecorder({ mode: runKind, seed: mode.seed ?? '', name: profile.name, color: profile.color, level: custom || party?.level ? levelHash(custom?.level ?? party.level) : undefined });
  let recorder = replay ? null : newRecorder();
  let lastRun = null; // recording of the attempt that just ended
  let lastRunAttempt = -1;
  let playback = replay ? new RunPlayback(replay, game) : null;
  let replaySpeed = 1;
  let replayChecked = null; // after the replay ends: does it reproduce the claimed result?
  const restartReplay = () => {
    mode = makeMode();
    game = makeGame();
    window.bonkers.game = game;
    playback = new RunPlayback(replay, game);
    replayChecked = null;
  };
  const sameConfig = replay ? replay.config === gameplayConfigHash() : true;

  /** Live: the attempt ended (goal or run over): keep its recording, rank it. */
  function checkRunEnd() {
    if (!recorder || lastRunAttempt === game.attempt) return;
    const ended = game.mode.goalReached || game.mode.over;
    if (!ended) return;
    lastRunAttempt = game.attempt;
    lastRun = recorder.finish(runResult(game), !!game.mode.usedDebug);
    if (custom && game.mode.goalReached) customLevelCleared(lastRun);
    if (rankable(lastRun)) {
      const rec = lastRun;
      encodeRunCode(rec)
        .then(async (code) => {
          await leaderboard.submit(rec, code);
          await postOnlineScore(rec, code);
        })
        .catch((err) => console.warn('[bonkers] could not save the run', err));
    }
  }
  /** A Daily time / Infinite depth: post it to the online leaderboard (signed in; quietly skipped otherwise). */
  async function postOnlineScore(rec, code) {
    if (!onlineConfigured() || !postable(rec)) return;
    try {
      if (!(await currentUser())) return; // kept on this device: posted from the Leaderboards screen after signing in
      const best = await submitScore(await getClient(), rec, code);
      const depth = rec.mode === 'infinite';
      const score = depth ? rec.result.depth : rec.result.time;
      if (Math.abs(best - score) < 1e-9) hud.toast(`New best on the online leaderboard: ${depth ? `depth ${Math.floor(score)}` : formatTime(score)}`, 3);
    } catch (err) {
      console.warn('[bonkers] could not post the run', err);
      hud.toast(`Couldn't post to the leaderboard: ${err.message}`, 4);
    }
  }
  /**
   * A custom level was finished: a published level counts the clear (once per
   * visit) and posts the time; the editor's test play reports a clear that
   * counts for publishing.
   */
  let clearCounted = false;
  function customLevelCleared(rec) {
    if (custom.online) {
      if (!clearCounted) recordClear(custom.online.client, custom.online.id);
      clearCounted = true;
      postOnlineTime(rec);
    }
    if (!custom.test) return;
    if (custom.from || rec.debug || rec.config === 'tuned') {
      hud.toast(custom.from ? 'Cleared from the cursor: play from the start to publish' : "Debug or tuning used: this clear can't be used to publish");
      return;
    }
    encodeRunCode(rec)
      .then((run) => {
        window.parent.postMessage({ type: 'bonkers-test-clear', hash: rec.level, time: rec.result.time, run }, location.origin);
        hud.toast('Cleared! This level can be published now');
      })
      .catch((err) => console.warn('[bonkers] could not record the clear', err));
  }
  /** A published level's leaderboard: post the time (or keep it on this device until the player signs in). */
  async function postOnlineTime(rec) {
    if (rec.debug || rec.config === 'tuned') {
      hud.toast("Debug or tuning used: this time isn't posted");
      return;
    }
    const { client, id, version } = custom.online;
    try {
      const entry = { id, version, time: rec.result.time, run: await encodeRunCode(rec), name: profile.name, at: Date.now() };
      if (!(await currentUser())) {
        keepPendingTime(entry);
        hud.toast('Sign in on the level page to post this time', 3);
        return;
      }
      const best = await submitLevelTime(client, entry);
      hud.toast(best < entry.time - 1e-9 ? `Your best stays ${formatTime(best)}` : `Time posted: ${formatTime(entry.time)}`, 3);
    } catch (err) {
      console.warn('[bonkers] could not post the time', err);
      hud.toast(`Couldn't post the time: ${err.message}`, 4);
    }
  }
  const runUrl = (code) => `${location.origin}${location.pathname}?run=${code}`;
  hud.onRunAction = async (action) => {
    if (!lastRun) return;
    const code = await encodeRunCode(lastRun);
    if (action === 'watch') location.search = `run=${code}`;
    if (action === 'copy') {
      try {
        await navigator.clipboard.writeText(runUrl(code));
        hud.toast('Replay link copied');
      } catch {
        window.prompt('Copy this replay link:', runUrl(code));
      }
    }
  };
  hud.onReplayAction = (action) => {
    if (action === 'restart') restartReplay();
    else if (action === 'play' && custom?.online) location.search = `levelId=${encodeURIComponent(custom.online.id)}&play=1`;
    else if (action === 'play') location.search = replay.mode === 'infinite' ? `infinite=1&seed=${encodeURIComponent(replay.seed)}` : replay.mode === 'daily' ? `daily=1&day=${encodeURIComponent(String(replay.seed).slice(6))}` : `seed=${encodeURIComponent(replay.seed)}`;
    else replaySpeed = Number(action);
  };

  // --- Pause (Esc) --------------------------------------------------------------
  let paused = false;
  const setPaused = (on) => {
    paused = on && !replay && !party; // a race never pauses
    hud.setPaused(paused);
    if (paused) input.releaseAll();
  };
  // Stage mode (a seed or the Daily): the pause menu can open the stage in the editor (10g).
  hud.setPauseEditor(mode.name === 'stage' && !party && !replay);
  hud.onPauseAction = (action) => {
    if (action === 'menu') goToMenu();
    if (action === 'editor') location.search = `editor&seed=${encodeURIComponent(mode.seed)}${mode.daily ? '&daily=1' : ''}`;
    setPaused(false);
    if (action === 'restart') forceRestart = true;
  };
  let forceRestart = false;
  // Leaving the tab or window pauses a live game (not one that already ended).
  const autoPause = () => {
    if (!replay && !game.mode.goalReached && !game.mode.over) setPaused(true);
  };
  window.addEventListener('blur', autoPause);
  const tuning = new TuningPanel(uiRoot, {
    onChange: (obj) => {
      if (obj === C.ui) touch.applyLayout();
    },
    // Rebuild the current stage with the current (tuned) values, without a reload.
    onRegenerate: () => {
      mode = makeMode();
      game = makeGame();
      if (recorder) recorder = newRecorder();
      if (replay) playback = new RunPlayback(replay, game);
      window.bonkers.game = game;
      if (game.level.report) console.info('[bonkers] stage regenerated', game.level.report);
    },
  });
  hud.onTuneClick = () => tuning.toggle();
  // Perk picks are part of the recording (replays make them from it instead).
  const pickPerk = (i) => {
    if (replay || !game.mode.pendingPerk?.[i]) return;
    recorder?.perkChosen(game, i);
    game.mode.choosePerk(game, i);
    sfx.play('perk');
  };
  const perks = new PerkPopup(uiRoot, pickPerk);
  if (party) race = new PartyRace(party.room, uiRoot, { onLeave: party.onLeave, onAutoPick: pickPerk });
  // Debug perk menu (P): any modifier, any stacks; pauses the game while open.
  const perkMenu = new PerkMenu(uiRoot, {
    getGame: () => game,
    // Stats now, so the HUD and touch buttons update while paused (the body
    // picks them up on the next physics step).
    onChange: () => (game.player.stats = computePlayerStats(game.player.modifiers)),
  });
  const togglePerkMenu = () => {
    if (C.debug.DEBUG_PERK_MENU) perkMenu.toggle();
  };
  hud.onPerksClick = togglePerkMenu;

  // Non-gameplay keys: menu, tuning panel, new seed, map view, path overlay, flight.
  let flyPresses = 0; // F presses in a row toward turning flight on
  let lastFlyPress = -Infinity;
  window.addEventListener('keydown', (e) => {
    if (e.repeat || e.target?.tagName === 'INPUT') return;
    if (race) {
      // A race: chat, spectating, the party menu; no debug tools, no new seed.
      if (race.keydown(e, game)) return;
      if (['KeyP', 'KeyF', 'Backquote', 'KeyN'].includes(e.code)) return;
    }
    if (e.code === 'Escape' && perkMenu.open) {
      perkMenu.close();
    } else if (e.code === 'Escape' && custom?.test) {
      leave(); // test play: straight back to the editor
    } else if (e.code === 'KeyI' && custom) {
      renderer.showImpacts = !renderer.showImpacts;
      hud.toast(renderer.showImpacts ? 'Impact speeds shown (I)' : 'Impact speeds hidden (I)');
    } else if (e.code === 'Escape' && (replay || game.mode.goalReached || game.mode.over)) {
      leave();
    } else if (e.code === 'Escape') {
      setPaused(!paused);
    } else if (paused && e.code === 'KeyR') {
      setPaused(false); // the restart itself arrives through the input (R)
    } else if (replay && e.code === 'KeyR') {
      restartReplay();
    } else if (replay && ['Digit1', 'Digit2', 'Digit4'].includes(e.code)) {
      replaySpeed = Number(e.code.slice(5));
    } else if (paused || replay) {
      // Nothing else while paused or watching (map view, overlay and tuning still work below).
      if (e.code === 'KeyM') {
        renderer.mapView = !renderer.mapView;
        hud.setMapView(renderer.mapView);
      } else if (e.code === 'KeyG') C.debug.DEBUG_SHOW_PATHS = !C.debug.DEBUG_SHOW_PATHS;
    } else if (e.code === 'KeyP') {
      togglePerkMenu();
    } else if (e.code === 'Backquote') {
      tuning.toggle();
      e.preventDefault();
    } else if (e.code === 'KeyN' && mode.name === 'stage') {
      goToSeed(randomSeed());
    } else if (e.code === 'KeyN' && mode.name === 'infinite') {
      goToInfinite(randomSeed());
    } else if (e.code === 'KeyM') {
      renderer.mapView = !renderer.mapView;
      hud.setMapView(renderer.mapView);
    } else if (e.code === 'KeyG') {
      C.debug.DEBUG_SHOW_PATHS = !C.debug.DEBUG_SHOW_PATHS;
    } else if (e.code === 'KeyF') {
      // Debug flight: FLIGHT_PRESSES quick presses turn it on (so a stray F
      // doesn't spoil a run); one press turns it off.
      const now = performance.now();
      if (game.player.flying) {
        game.player.setFlying(false);
        flyPresses = 0;
      } else {
        flyPresses = now - lastFlyPress <= C.debug.FLIGHT_PRESS_WINDOW * 1000 ? flyPresses + 1 : 1;
        if (flyPresses >= C.debug.FLIGHT_PRESSES) {
          game.player.setFlying(true);
          flyPresses = 0;
        }
      }
      lastFlyPress = now;
    }
  });

  // Map view (M): scroll the mouse wheel / trackpad, or drag (mouse or touch),
  // to look around the stage.
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (!renderer.mapView) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? renderer.height : 1; // lines / pages -> px
      const k = unit / renderer.ppu; // px -> world units
      // Shift + wheel scrolls sideways (around the cylinder).
      const dx = (e.shiftKey ? e.deltaY : e.deltaX) * k;
      const dy = e.shiftKey ? 0 : -e.deltaY * k;
      renderer.panMap(dx, dy, game.level);
    },
    { passive: false },
  );
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (!renderer.mapView) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Capture is a nicety (keeps the drag when the pointer leaves the canvas).
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const k = 1 / renderer.ppu;
    // The stage follows the pointer (drag down = look further up).
    renderer.panMap(-(e.clientX - drag.x) * k, (e.clientY - drag.y) * k, game.level);
    drag.x = e.clientX;
    drag.y = e.clientY;
  });
  const endDrag = (e) => {
    if (drag && e.pointerId === drag.id) drag = null;
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      input.releaseAll();
      autoPause();
    }
  });

  // Handy for tuning from the dev console: bonkers.CONFIG.movement.CONTROL_SPEED_CAP = 18
  window.bonkers = { game, CONFIG: C, input, audio, renderer, get lastRun() { return lastRun; } };

  // -------------------------------------------------------------------------
  // Fixed-timestep loop
  // -------------------------------------------------------------------------
  let accumulator = 0;
  let last = performance.now();

  function frame(now) {
    const frameDt = Math.min(0.25, Math.max(0, (now - last) / 1000));
    last = now;
    const step = C.world.FIXED_TIMESTEP;
    // A party race: nothing moves before the start; slow motion while picking a perk.
    accumulator += race ? (race.started ? frameDt * race.timeScale(game) : 0) : frameDt;

    // Perk popup, perk menu or pause: the game is paused (no physics steps).
    if (replay) accumulator += frameDt * (replaySpeed - 1); // watching faster
    // (A replay doesn't wait at perk popups: the recording makes the pick.)
    const modePaused = game.mode.paused && !(playback && game.mode.pendingPerk);
    if (modePaused || perkMenu.open || paused || playback?.done) accumulator = 0;
    let steps = 0;
    const maxSteps = C.world.MAX_STEPS_PER_FRAME * (replay ? replaySpeed : 1);
    while (accumulator >= step && steps < maxSteps) {
      if (playback) {
        const f = playback.nextFrame(); // makes the recorded perk pick first, if one is due
        if (!f || game.mode.paused) break;
        game.tick(f, new Set());
      } else {
        const { frame: inputFrame, meta } = input.sample();
        if (race && meta.has('restart') && !race.allowRestart(game)) meta.delete('restart');
        if (forceRestart) {
          meta.add('restart');
          forceRestart = false;
        }
        game.tick(inputFrame, meta);
        recorder.afterTick(game, inputFrame);
        trail?.afterTick(game);
        checkRunEnd();
      }
      for (const ev of events.afterTick(game)) {
        sfx.play(ev.type, ev.strength);
        renderer.addEvent(ev, game.player.radius);
      }
      accumulator -= step;
      steps++;
    }
    // Too far behind (slow device / tab was hidden): drop the backlog instead of
    // spiralling. The game slows down; it never skips physics steps.
    if (accumulator >= step) accumulator %= step;

    // Infinite: generate upcoming chunks in small slices (no hitches).
    game.mode.background?.();

    race?.frame(game, frameDt);
    if (race) hud.setDepthDots(race.depthDots(game));
    renderer.render(game, accumulator / step, frameDt, race ? { ghosts: race.ghostList(), follow: race.followTarget() } : {});
    hud.update(game, frameDt);
    perks.update(replay ? null : (game.mode.pendingPerk ?? null), game.mode.nextPerkDepth ?? 0);
    if (replay) {
      if (playback.done && replayChecked === null) {
        const got = runResult(game);
        replayChecked = resultText(got) === resultText(replay.result);
      }
      const who = replay.name || 'Someone';
      const status = playback.done
        ? `finished · ${resultText(replay.result)}${replayChecked ? ' ✓' : ' · did not reproduce (other version or settings)'}`
        : `${resultText(replay.result)}${sameConfig ? '' : ' · made with other settings'}`;
      hud.setReplay(`${who} · ${status}`, replaySpeed);
    } else {
      hud.setReplay(null);
      hud.setRunActions(!race && !custom && !!lastRun && lastRunAttempt === game.attempt && (game.mode.goalReached || game.mode.over));
    }
    // Ability buttons appear on touch screens once owned.
    const st = game.player.stats;
    if (touch.buttons.get('down').hidden === !!st.groundPound) touch.setButtonVisible('down', !!st.groundPound);
    if (touch.buttons.get('brake').hidden === !!st.airBrake) touch.setButtonVisible('brake', !!st.airBrake);
    // The item button is dimmed while no item is held.
    const hasItem = !!game.player.item;
    if (touch.buttons.get('item').classList.contains('disabled') === hasItem) touch.setButtonEnabled('item', hasItem);
    audio.update(dangerLevel(game.player));
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
