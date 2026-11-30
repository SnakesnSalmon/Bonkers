# Bonkers

An original 2D browser game: a heavy ball descends a tall stage that wraps
around like a cylinder, rolling, jumping and dropping from platform to platform.
Physics by [Planck.js](https://github.com/piqnt/planck.js) (a Box2D port), at a
fixed timestep so runs are deterministic.

**Status: Milestone 4.** Ball physics, movement, variable jump, air control and
horizontal wrap-around with keyboard and touch input (Milestone 1);
impact-based death, the death effect, full restart and the fall-danger warning
(Milestone 2); and the seeded stage generator: paths that branch, cross, merge
and wrap, compound platform shapes with landing surfaces, side-by-side choices,
momentum gaps, shortcuts, and a fairness check verified in the real physics
engine (Milestone 3); and complete Stage mode: main menu (name, ball color
with a live preview, settings), timer, local best times, depth progress and
the daily seed (Milestone 4).

## Run locally

Requires [Node.js](https://nodejs.org/) 18+ (only for the dev server and tests;
the game itself is plain static files, no build step).

```powershell
npm install
```

```powershell
npm start
```

Then open http://localhost:5173. (Any static server works. ES modules don't load
from `file://`, so opening `index.html` directly won't work.)

The page opens on the **main menu** (name, ball color, Stage with optional
seed, Daily, Settings). Each game is a URL, so you can also link straight to one:

- `http://localhost:5173/?seed=hello`: the generated stage for that seed (any
  text or number).
- `http://localhost:5173/?daily=1`: today's daily stage (seed from the UTC date).
- `http://localhost:5173/?level=test`: the hand-made test level. It is laid
  out for a 60-wide stage, so it uses `debug.TEST_LEVEL_STAGE_WIDTH` instead of
  `world.STAGE_WIDTH` (180).

```powershell
npm test
```

runs headless checks of the movement model (speed cap, acceleration,
counter-steer, air control, jump heights, coyote/buffer, seamless wrap,
determinism), of the death rule (flat vs. slope landings, walls, free fall,
continuous collision, restart timing), and of the generator (determinism, 23
seeds validated, geometry sanity, and a real-physics replay proving each
stage's goal is reachable).

```powershell
node tools/gen-report.mjs hello 42
```

prints generation reports (platforms, paths, branches, merges, shortcuts, time).

## Controls

| Action | Keyboard | Touch |
| --- | --- | --- |
| Move | A/D or ←/→ | ◀ ▶ |
| Jump (hold = higher) | Space / W / ↑ | JUMP |
| Restart | R | — |
| Back to the main menu | Esc | ☰ button |
| New random stage | N | (main menu) |
| Map view (zoomed out; scroll or drag to look around, Shift+scroll sideways) | M | — |
| Generator overlay (paths, trajectories) | G | — |
| Debug flight: float through platforms, steer with move/jump/down (`debug.FLIGHT_SPEED`) | F | — |
| Tuning panel | ` (backquote) | ⚙ button |
| Use item (Milestone 6) | E / Shift | ITEM |
| Ground pound / air brake (Milestone 5, when owned) | S/↓ · Q | ▼ · BRAKE |
| Choose perk (Milestone 5) | 1 / 2 / 3 | tap a card |

Touch buttons appear automatically on touch screens (multi-touch: move and jump
at the same time; slide between ◀ and ▶). Set `ui.TOUCH_CONTROLS` to `'always'`
to try them with a mouse on desktop.

## Tuning

Every gameplay number lives in [`src/config.js`](src/config.js). In game, press
` to open the live tuning panel: movement/physics edits apply immediately;
generator sections (paths, shortcuts, profiles, platforms, generation) apply
when you press **Regenerate stage** (same seed, current values). Nothing is
saved, so use **Copy changes** and paste the values into `config.js`. From the
dev console you can also poke `bonkers.CONFIG`.

## Host it for free

The game is static files (`index.html`, `style.css`, `src/`, `vendor/`).
`node_modules/` is not needed at runtime: the libraries (Planck.js,
polygon-clipping with its two small dependencies, poly-decomp) are vendored as
ES modules in `vendor/` (refresh them with `npm run vendor` after upgrading).

**GitHub Pages**
1. Push this repo to GitHub.
2. Repo **Settings → Pages → Build and deployment**: Source = *Deploy from a
   branch*, Branch = `main`, folder `/ (root)`.
3. The game is served at `https://<user>.github.io/<repo>/`.

**itch.io**
1. Zip the runtime files (`index.html`, `style.css`, `src/`, `vendor/`) with
   `index.html` at the top level of the zip.
2. Create a new project, Kind = *HTML*, upload the zip, tick *This file will be
   played in the browser*.

(Milestone 8's party server needs a separate host such as Render or Fly.io;
that will be documented then.)

## Project layout

```
index.html, style.css     page shell (import map points the libraries at vendor/)
src/
  config.js               ALL tunable values, grouped by section
  main.js                 browser entry: wiring + fixed-timestep loop
  core/game.js            world + level + player, one deterministic tick at a time (no DOM)
  core/wrap.js            wrapped-coordinate math (x mod STAGE_WIDTH)
  core/rng.js             seeded PRNG (mulberry32); never Math.random()
  physics/world.js        Planck world creation, stepping, contact helpers
  player/player.js        ball body, movement, jump, ground detection, wrap, impact/death rule
  modifiers/stats.js      effective player stats (base config + modifiers later)
  input/                  InputFrame per tick; keyboard + multi-touch sources
  level/level.js          builds platform bodies + wrap ghost bodies
  level/testLevel.js      hand-made test level (?level=test)
  level/generator/        seeded stage generator:
    stageGenerator.js       paths, branch/cross/merge, side-by-side, momentum gaps, shortcuts, goal, validation
    fairness.js             base-ball trajectory estimates (run-up, jump, air steering, impact rule, sliding)
    physicsCheck.js         replays transitions in the real physics engine
    profiles.js             normal/hard difficulty profiles + interpolation
    geometry.js             polygon math
    spatialIndex.js         wrapped spatial queries
  platforms/              platform model (kind, surfaceType, update hook), primitives, compound shapes
  modes/                  mode logic, separate from the core: test level, stage (daily/infinite later)
  render/                 camera (smooth follow across the wrap, fall lookahead), canvas renderer, death effect, fall-danger desaturation
  audio/audio.js          Web Audio: speed whoosh
  ui/                     main menu, HUD (timer, best, deaths, depth bar, debug readout), live tuning panel
  core/storage.js         local saves: profile (name, color), settings, best times
tests/                    node:test checks of movement, death and the generator
tools/                    dev server, vendor script, generation report
vendor/                   Planck.js 1.5.1, polygon-clipping 0.15.7 (+ splaytree, robust-predicates),
                          poly-decomp 0.3.0; MIT / Unlicense, licenses in vendor/
```

## Design notes (Milestone 1)

- **Fixed timestep and determinism.** Physics steps at `FIXED_TIMESTEP`
  (1/120 s). Input is sampled once per tick into an `InputFrame` (presses
  shorter than a tick are latched), so a run is reproducible from seed + per-tick
  input log. Rendering interpolates between ticks.
- **Control cap, no speed cap.** Input pushes only while the speed in the push
  direction is below `CONTROL_SPEED_CAP`. Gravity, slopes and falls can exceed
  it, and input never clamps it.
- **Rolling.** On the ground, input is applied along the surface as a force plus
  the matching torque, so the ball accelerates at exactly `GROUND_ACCELERATION`
  and spins as if rolling without slipping. In the air, only a weaker force
  (`AIR_CONTROL_MULTIPLIER`).
- **Variable jump.** Launch at `JUMP_MAX_VELOCITY` along a blend of surface
  normal and up (`JUMP_NORMAL_BLEND`). Releasing within `JUMP_HOLD_TIME` while
  rising multiplies the jump's velocity by `JUMP_CUT_MULTIPLIER`, but never below
  `JUMP_MIN_VELOCITY`. Tap ≈ 1.1 units high; full hold ≈ 4.3 units.
- **Wrap.** The ball's x is kept in `[0, STAGE_WIDTH)`. Platforms near an edge
  get ghost bodies at ±`STAGE_WIDTH`, and everything is drawn at each wrapped
  copy in view, so there is no seam.

## Design notes (Milestone 2)

- **Impact rule.** On every new contact (Planck's `begin-contact`, which fires
  before the collision is resolved, including in the continuous-collision pass
  for fast impacts), the ball's velocity relative to the surface is projected
  onto the contact normal. Above `DEATH_IMPACT_SPEED` the ball dies. The sliding
  part is ignored, so fast landings along a slope survive while the same fall
  speed onto a flat floor kills. On floors, ramps and walls (up to
  `IMPACT_FALL_CAP_MAX_SLOPE`, 90°) the impact is also capped at the fall
  speed: a ramp angled away eases a landing, and a ramp or wall facing the ball
  never counts for more than a flat landing would. So the fall-speed warning
  always predicts those deaths. Ceilings keep the plain head-on rule. Ongoing rolling contact is never re-checked, so
  free fall and fast rolling never kill by themselves.
- **Death and restart.** The ball shatters (seeded, presentation only) with a
  screen flash. `DEATH_RESTART_DELAY` later (counted in ticks, so it is part of
  the deterministic run), the mode decides what happens: a full restart for
  now, a checkpoint respawn in Infinite mode later. R restarts immediately.
- **Fall danger (no meter).** Instead of the spec's HUD danger meter, the
  game view drains of color as the fall speed approaches `DEATH_IMPACT_SPEED`:
  slightly grey from `DANGER_WARNING_RATIO` (75%), fully black and white at
  `DANGER_FULL_RATIO` (110%). A whoosh (Web Audio, generated noise, no sound
  files) fades in over the same range, rising in pitch and flutter with speed.
  Audio starts after the first key press or tap (browser autoplay rules); its
  values are in the `audio` config section and the tuning panel. The debug
  readout shows the fall speed as a % of lethal and the head-on speed of the
  last contact.
- **Test level.** Two labeled spots are lethal on purpose: a full jump off the
  start edge, and jumping into the momentum gap and missing.

## Design notes (Milestone 4)

- **Timer.** Starts on the first input, stops when the ball lands on the goal;
  it counts physics ticks, so times are exact and reproducible. Death or R is
  a full restart (timer reset). Runs that used debug flight aren't recorded.
- **Best times** are kept per seed in localStorage (`bonkers.bestTimes`). The
  daily seed is `daily-YYYY-MM-DD` from the UTC date, so everyone gets the
  same stage each day; the menu shows today's best.
- **Profile and settings.** Name (trimmed, max `NAME_MAX_LENGTH`, falls back
  to `DEFAULT_PLAYER_NAME`) and ball color (`BALL_COLOR_OPTIONS`, used in
  every mode) are saved locally, as are the menu settings (sound, volume,
  touch controls, debug readout). All storage access is wrapped in try/catch,
  so the game works without it.
- **HUD.** Mode and seed, timer, best time, deaths, and a depth bar (top of the
  stage to the goal) on the right.

## Design notes (Milestone 3)

- **Paths.** Chains of platforms: leave one over an edge (or jump from a safe
  spot), fly a gap (`GAP_SIZE_RANGE`) while dropping (`PATH_DROP_RANGE` ÷
  `PLATFORM_DENSITY`), land on the next. Each platform picks its exit side when
  created, so its landing surface tilts toward it (launch ramp) or, with
  `DEFLECT_AWAY_CHANCE`, away. Exits stay in a `PATH_WIDTH` corridor around a
  snaking guide. Coordinates are unbounded, so paths wrap freely. Paths branch,
  and with `BRANCH_MIRROR_SNAKE_CHANCE` a new branch (and the second starting
  path) snakes the opposite way from its parent, so they spread apart and meet
  again further down. Paths cross and merge, keep `MIN_PATH_SEPARATION` otherwise, and grow from
  `START_PATH_COUNT` to `MAX_ACTIVE_PATHS` with depth. Generation is chunk by chunk.
- **Jump gaps** (`JUMP_GAP_CHANCE`): a share of gaps is sized between how far
  the ball gets rolling off at full speed and how far it gets with a jump, so
  a jump is required. The drop is kept small enough that a full jump still
  lands safely. Each one is checked on the final shape and again in real
  physics (a full-speed roll must fall short); space permitting, about half the
  attempted ones make it. The fairness check also considers medium and short
  jumps, not just full ones.
- **Side-by-side choices** are a V: from one platform go left or right; both
  lead to one shared platform below. **Momentum gaps** follow a downhill
  runway and are too wide to clear at the control cap, even jumping.
- **Compound shapes:** landing surface first, primary below, secondaries
  clipped under the landing surface, union, cleanup (duplicates, collinear
  points, narrow notches, spikes), convex decomposition. Hard platforms tilted
  away from their exit get a flat safe spot.
- **Shortcuts** link platforms whose path/direct distance ratio exceeds
  `SHORTCUT_MIN_DETOUR_RATIO` with a steeper chain of tinted "hard" platforms.
- **Fairness:** each transition is estimated (run-up, edge jump, air steering,
  the real impact rule including sliding into valleys) within
  `FAIRNESS_MARGIN`, then replayed in the real physics engine. Failures fall
  back to other options or are rejected; platforms that can't reach the goal
  are pruned (no dead ends); an uncompletable stage regenerates
  deterministically.
- **Stage length:** a route has ~75–80 transitions, likely over a minute;
  `CHUNK_COUNT` is the knob.

## Config values not used yet

All values from the spec's config list exist in `config.js`. Used so far:
`world.*`, `ball.*`, `movement.*`, `jump.*`, `death.*`, `paths.*`,
`shortcuts.*`, `difficulty.*`, `platforms.*`, `generation.*`, `audio.*`,
`camera.*`, `ui.*`, `render.*`, `debug.*` and `player.*`.

| Not used yet | Milestone |
| --- | --- |
| `infinite.INFINITE_DIFFICULTY_SCALE`, `infinite.INFINITE_HARD_EXTRAPOLATION` | 5 |
| `perks.*`, `modifiers.*` | 5 |
| `items.*`, `infinite.ASSIST_*`, `infinite.MAX_FAIRNESS_MARGIN` | 6 |
| `party.*` | 8 |
