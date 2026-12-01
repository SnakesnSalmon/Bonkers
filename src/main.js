/**
 * Browser entry point. Shows the main menu, or runs one game, depending on
 * the URL:
 *   (no parameters)  main menu
 *   ?seed=abc        Stage mode for that seed
 *   ?daily=1         Daily stage (seed from today's UTC date)
 *   ?infinite=1&seed=abc   Infinite mode (random seed if none)
 *   ?level=test      the hand-made test level
 *   ?run=<code>      watch a recorded run (replay/runs.js share code)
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

const canvas = document.getElementById('game');
const uiRoot = document.getElementById('ui');
applySavedSettings();

const params = new URLSearchParams(location.search);
const randomSeed = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000);
const goToSeed = (seed) => {
  location.search = new URLSearchParams({ seed: seed || randomSeed() }).toString();
};
const goToDaily = () => {
  location.search = 'daily=1';
};
const goToInfinite = (seed) => {
  location.search = new URLSearchParams({ infinite: '1', seed: seed || randomSeed() }).toString();
};
const goToMenu = () => {
  location.search = '';
};

if (params.has('run')) {
  // Watch a recorded run.
  decodeRunCode(params.get('run'))
    .then((rec) => runGame(rec))
    .catch((err) => {
      console.warn('[bonkers] bad run code', err);
      uiRoot.innerHTML = '<div class="menu"><div class="menu-panel"><h1>Bonkers</h1><p>That replay link is broken or incomplete.</p><button type="button" onclick="location.search=\'\'">Main menu</button></div></div>';
      canvas.hidden = true;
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

/** @param {object|null} replay  a recording to watch instead of playing */
function runGame(replay = null) {
  const profile = loadProfile();
  const input = new InputManager();
  input.addSource(new KeyboardSource());
  const touch = input.addSource(new TouchSource(uiRoot));
  touch.setButtonEnabled('item', false);

  const makeMode = () => {
    if (replay) return modeFor(replay, { worker: true });
    if (params.get('level') === 'test') return new TestMode();
    if (params.has('infinite')) return new InfiniteMode(params.get('seed'));
    if (params.has('daily')) return new StageMode(dailySeed(), { daily: true });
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
    mode.name === 'test' ? 'test level' : mode.name === 'infinite' ? `infinite · seed ${mode.seed}` : mode.daily ? mode.label : `stage · seed ${mode.seed}`;
  const title = replay ? `replay · ${modeTitle}` : modeTitle;
  const hud = new Hud(uiRoot, { title, onMenu: goToMenu });
  document.title = `Bonkers · ${title}`;
  if (game.level.report) console.info('[bonkers] stage generated', game.level.report);
  const audio = new AudioManager();
  const sfx = new Sfx(audio);
  const events = new GameEvents();

  // --- Run recording / replay ------------------------------------------------
  // Live: every attempt is recorded; at its end (goal / run over) it can be
  // watched or shared, and a ranked result goes to the leaderboard.
  const runKind = mode.name === 'infinite' ? 'infinite' : mode.daily ? 'daily' : mode.name;
  const newRecorder = () => new RunRecorder({ mode: runKind, seed: mode.seed ?? '', name: profile.name, color: profile.color });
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
    if (rankable(lastRun)) {
      encodeRunCode(lastRun)
        .then((code) => leaderboard.submit(lastRun, code))
        .catch((err) => console.warn('[bonkers] could not save the run', err));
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
    else if (action === 'play') location.search = replay.mode === 'infinite' ? `infinite=1&seed=${encodeURIComponent(replay.seed)}` : replay.mode === 'daily' ? 'daily=1' : `seed=${encodeURIComponent(replay.seed)}`;
    else replaySpeed = Number(action);
  };

  // --- Pause (Esc) --------------------------------------------------------------
  let paused = false;
  const setPaused = (on) => {
    paused = on && !replay;
    hud.setPaused(paused);
    if (paused) input.releaseAll();
  };
  hud.onPauseAction = (action) => {
    if (action === 'menu') goToMenu();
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
  const perks = new PerkPopup(uiRoot, (i) => {
    if (replay || !game.mode.pendingPerk?.[i]) return;
    recorder?.perkChosen(game, i);
    game.mode.choosePerk(game, i);
    sfx.play('perk');
  });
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
  window.addEventListener('keydown', (e) => {
    if (e.repeat || e.target?.tagName === 'INPUT') return;
    if (e.code === 'Escape' && perkMenu.open) {
      perkMenu.close();
    } else if (e.code === 'Escape' && (replay || game.mode.goalReached || game.mode.over)) {
      goToMenu();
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
      game.player.setFlying(!game.player.flying);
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
    accumulator += frameDt;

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
        if (forceRestart) {
          meta.add('restart');
          forceRestart = false;
        }
        game.tick(inputFrame, meta);
        recorder.afterTick(game, inputFrame);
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

    renderer.render(game, accumulator / step, frameDt);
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
      hud.setRunActions(!!lastRun && lastRunAttempt === game.attempt && (game.mode.goalReached || game.mode.over));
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
