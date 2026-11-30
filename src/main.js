/**
 * Browser entry point. Shows the main menu, or runs one game, depending on
 * the URL:
 *   (no parameters)  main menu
 *   ?seed=abc        Stage mode for that seed
 *   ?daily=1         Daily stage (seed from today's UTC date)
 *   ?level=test      the hand-made test level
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
import { InputManager } from './input/input.js';
import { KeyboardSource } from './input/keyboard.js';
import { TouchSource } from './input/touch.js';
import { Renderer } from './render/renderer.js';
import { Hud } from './ui/hud.js';
import { Menu } from './ui/menu.js';
import { TuningPanel } from './ui/tuningPanel.js';
import { AudioManager } from './audio/audio.js';
import { dangerLevel } from './render/danger.js';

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
const goToMenu = () => {
  location.search = '';
};

if (params.has('seed') || params.has('daily') || params.get('level') === 'test') {
  runGame();
} else {
  canvas.hidden = true;
  new Menu(uiRoot, { onStage: goToSeed, onDaily: goToDaily });
}

function runGame() {
  const profile = loadProfile();
  const input = new InputManager();
  input.addSource(new KeyboardSource());
  const touch = input.addSource(new TouchSource(uiRoot));
  touch.setButtonEnabled('item', false); // items arrive in Milestone 6

  const makeMode = () => {
    if (params.get('level') === 'test') return new TestMode();
    if (params.has('daily')) return new StageMode(dailySeed(), { daily: true });
    return new StageMode(params.get('seed'));
  };
  let mode = makeMode();
  const makeGame = () => {
    const g = new Game(mode);
    g.ballColor = profile.color;
    g.playerName = profile.name;
    return g;
  };
  let game = makeGame();
  const renderer = new Renderer(canvas);
  const title = mode.name === 'test' ? 'test level' : mode.daily ? mode.label : `stage · seed ${mode.seed}`;
  const hud = new Hud(uiRoot, { title, onMenu: goToMenu });
  document.title = `Bonkers · ${title}`;
  if (game.level.report) console.info('[bonkers] stage generated', game.level.report);
  const audio = new AudioManager();
  const tuning = new TuningPanel(uiRoot, {
    onChange: (obj) => {
      if (obj === C.ui) touch.applyLayout();
    },
    // Rebuild the current stage with the current (tuned) values, without a reload.
    onRegenerate: () => {
      mode = makeMode();
      game = makeGame();
      window.bonkers.game = game;
      if (game.level.report) console.info('[bonkers] stage regenerated', game.level.report);
    },
  });
  hud.onTuneClick = () => tuning.toggle();

  // Non-gameplay keys: menu, tuning panel, new seed, map view, path overlay, flight.
  window.addEventListener('keydown', (e) => {
    if (e.repeat || e.target?.tagName === 'INPUT') return;
    if (e.code === 'Escape') {
      goToMenu();
    } else if (e.code === 'Backquote') {
      tuning.toggle();
      e.preventDefault();
    } else if (e.code === 'KeyN' && mode.name === 'stage') {
      goToSeed(randomSeed());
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
    if (document.hidden) input.releaseAll();
  });

  // Handy for tuning from the dev console: bonkers.CONFIG.movement.CONTROL_SPEED_CAP = 18
  window.bonkers = { game, CONFIG: C, input, audio, renderer };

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

    let steps = 0;
    while (accumulator >= step && steps < C.world.MAX_STEPS_PER_FRAME) {
      const { frame: inputFrame, meta } = input.sample();
      game.tick(inputFrame, meta);
      accumulator -= step;
      steps++;
    }
    // Too far behind (slow device / tab was hidden): drop the backlog instead of
    // spiralling. The game slows down; it never skips physics steps.
    if (accumulator >= step) accumulator %= step;

    renderer.render(game, accumulator / step, frameDt);
    hud.update(game, frameDt);
    audio.update(dangerLevel(game.player));
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
