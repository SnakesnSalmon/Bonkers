# Bonkers

An original 2D browser game: a heavy ball descends a tall stage that wraps
around like a cylinder, rolling, jumping and dropping from platform to platform.
Physics by [Planck.js](https://github.com/piqnt/planck.js) (a Box2D port), at a
fixed timestep so runs are deterministic.

**Status: Milestone 8 (all milestones done).** Ball physics, movement, variable jump, air control and
horizontal wrap-around with keyboard and touch input (Milestone 1);
impact-based death, the death effect, full restart and the fall-danger warning
(Milestone 2); and the seeded stage generator: paths that branch, cross, merge
and wrap, compound platform shapes with landing surfaces, side-by-side choices,
momentum gaps, shortcuts, and a fairness check verified in the real physics
engine (Milestone 3); and complete Stage mode: main menu (name, ball color
with a live preview, settings), timer, local best times, depth progress and
the daily seed (Milestone 4); and Infinite mode: an endless descent streamed
chunk by chunk with a difficulty ramp, depth score and local best depth, and
perk popups that add modifiers to the ball (Milestone 5); and items
(Checkpoint, Placeable Platform, Rope) with upgrades, assist gaps deep in
Infinite mode, and guaranteed assist offers (Milestone 6); and run recording
(seed + inputs + perk choices) with exact replays, shareable replay links,
local best runs behind a leaderboard interface, a pause menu, sound effects
and landing feedback (Milestone 7); and parties: rooms by code or link,
a lobby with ready-up, ghost racing on the same seed, an Infinite party mode,
results and rematch, chat with mute, and reconnects (Milestone 8).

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
seed, Daily, Infinite, Settings). Each game is a URL, so you can also link straight to one:

- `http://localhost:5173/?seed=hello`: the generated stage for that seed (any
  text or number).
- `http://localhost:5173/?daily=1`: today's daily stage (seed from the UTC date).
- `http://localhost:5173/?infinite=1&seed=hello`: an Infinite run on that seed.
- `http://localhost:5173/?run=r1....`: watch a recorded run (the links the game makes).
- `http://localhost:5173/?level=test`: the hand-made test level. It is laid
  out for a 60-wide stage, so it uses `debug.TEST_LEVEL_STAGE_WIDTH` instead of
  `world.STAGE_WIDTH` (240).

```powershell
npm test
```

runs headless checks of the movement model (speed cap, acceleration,
counter-steer, air control, jump heights, coyote/buffer, seamless wrap,
determinism), of the death rule (flat vs. slope landings, walls, free fall,
continuous collision, restart timing), of the generator (determinism, 23
seeds validated, geometry sanity, and a real-physics replay proving each
stage's goal is reachable), and of Infinite mode (streaming determinism,
bounded memory, the difficulty ramp, a real-physics route through 10 chunks,
no dead ends handed to the game, perks and modifiers).

```powershell
node tools/gen-report.mjs hello 42
```

prints generation reports (platforms, paths, branches, merges, shortcuts, time).

## Controls

| Action | Keyboard | Touch |
| --- | --- | --- |
| Move | A/D or ←/→ | ◀ ▶ |
| Jump (hold = higher) | Space / W / ↑ | JUMP |
| Restart (Infinite: new run, same seed) | R | — |
| Pause (resume / restart / main menu) | Esc | ☰ button (main menu) |
| Watching a replay: speed ×1 / ×2 / ×4, watch again | 1 / 2 / 4, R | buttons |
| Party race: chat (Enter sends, Esc closes) | Enter / T | — |
| Party race: party menu (leave; host: end the race) | Esc | ☰ button |
| Party race: whom to watch after your run | ← / → | — |
| New random seed (Stage or Infinite) | N | (main menu) |
| Map view (zoomed out; scroll or drag to look around, Shift+scroll sideways) | M | — |
| Generator overlay (paths, trajectories) | G | — |
| Debug flight: float through platforms, steer with move/jump/down (`debug.FLIGHT_SPEED`); on: F 5 times quickly (`FLIGHT_PRESSES`, `FLIGHT_PRESS_WINDOW`), off: F once | F ×5 | — |
| Tuning panel | ` (backquote) | ⚙ button |
| Debug perk menu: give yourself any perk/stacks; pauses the game; runs using it aren't recorded (`debug.DEBUG_PERK_MENU`) | P | ✚ button |
| Use item (Checkpoint: plant / Platform: place / Rope: fire or let go) | E / Shift | ITEM |
| Jump off the rope | Space / W / ↑ | JUMP |
| Swing on the rope | A/D or ←/→ | ◀ ▶ |
| Ground pound / air brake (when owned) | S/↓ · Q | ▼ · BRAKE (appear once owned) |
| Choose perk | 1 / 2 / 3 or click | tap a card |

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

## Party server

Parties need a small server (Colyseus, `server/`). The game page itself stays
static; only the party rooms run there.

**Locally:** in a second terminal, next to `npm start`:

```powershell
npm run server
```

It listens on port 2567 (`party.PARTY_SERVER_PORT`, or the `PORT` environment
variable). A page served from your machine finds it automatically
(`ws://<page host>:2567`), so friends on the same network can join with your
computer's address, e.g. `http://192.168.1.20:5173/?party=ABCD`.

Once `PARTY_SERVER_URL` points at your online server (below), a page on
your own computer uses that one too. To try a party server change before
deploying it, open the game as `http://localhost:5173/?partyServer=local`:
that tab then uses the server from `npm run server` (`?partyServer=live`
switches back; this only works on `localhost`).

**Online** (both deploy the repo as is; the server needs Node 22+; check each
host's current free-tier terms, they change):

- **Render** (render.com): New → *Web Service* → connect the GitHub repo.
  Build command `npm install`, start command `npm run server`, instance type
  *Free*. Render sets `PORT` itself. Free services go to sleep when idle, so
  the first party after a quiet spell waits a little while it wakes up.
- **Fly.io**: install `flyctl`, run `fly launch` in the repo (Node app; start
  command `npm run server`, internal port 2567), then `fly deploy`. The
  smallest shared machine is plenty; let it stop when idle to keep the cost at
  or near zero.

Then point the game at it: in `src/config.js` set
`party.PARTY_SERVER_URL` to `'wss://<your-app>.onrender.com'` (or
`'wss://<your-app>.fly.dev'`) and re-publish the static game (GitHub Pages /
itch.io). Pages served over https need the `wss://` address.

## Online levels (Supabase)

Publishing and (from 10e) browsing levels use a free Supabase project: a
Postgres database plus sign-in. The party server isn't used for this because
it has no database, and free Render services lose their files when they sleep.
Playing and sharing levels by link or code work without any of this.

1. **Create the project.** Sign up at supabase.com, then New project. Pick a
   name and a region near your players, and set a database password (keep it
   somewhere; the game doesn't need it). Wait until the project is ready.
2. **Create the tables.** Open SQL Editor, then New query. Paste the whole of
   [supabase/schema.sql](supabase/schema.sql) and click Run. It should report
   *Success. No rows returned*. Running it again later is safe: do that
   whenever a game update changes the file (it's built from `config.js` with
   `npm run supabase-sql`).
3. **Set up sign-in.**
   - **Authentication → Sign In / Providers → Email:** leave it enabled (it is
     by default).
   - **Authentication → URL Configuration:**
     - Set **Site URL** to where the game lives, e.g.
       `https://snakesnsalmon.github.io/Bonkers/`.
     - Under **Redirect URLs**, add `http://localhost:5173/**` and the same
       address with `**` on the end, e.g.
       `https://snakesnsalmon.github.io/Bonkers/**`. Sign-in links can only
       return to these addresses.
   - **Authentication → Emails → Templates:** in both **Magic link** and
     **Confirm signup**, add a line such as `<p>Or type this code in the game:
     <b>{{ .Token }}</b></p>` and save. Players who open the email on another
     device (like a phone) can then type the code in the Publish dialog
     instead of clicking the link.
   - Supabase's built-in email sender only sends a few sign-in emails per
     hour. That's fine to start with. For more, add your own SMTP server
     under Authentication → Emails → SMTP Settings.
4. **Connect the game.**
   - Copy the **Project URL** (Project Settings → Data API, or the Connect
     button), e.g. `https://abcdefgh.supabase.co`.
   - Copy the **Publishable key** (Project Settings → API Keys,
     `sb_publishable_...`; the legacy *anon* key works too).
   - Put both in `src/config.js` → `online.SUPABASE_URL` and
     `online.SUPABASE_ANON_KEY`, then commit and push.
   - Both are meant to be public. **Never** put the *secret* or *service_role*
     key in the game. Row level security in the database decides what each
     player may do.
5. **Make yourself an admin** (for moderation). Sign in once in the game
   (Levels → Sign in, or editor → Publish), then run this in the SQL Editor
   with your own address:

   ```sql
   insert into private.admins (user_id) select id from auth.users where email = 'you@example.com';
   ```

6. **Optional: Google sign-in.**
   - Authentication → Sign In / Providers → Google. It needs an OAuth client
     from Google Cloud; the page links to Supabase's guide.
   - Then set `online.ONLINE_GOOGLE_SIGN_IN` to `true`.

**Moderation (admins).** Signed in as an admin, the level browser has a
**Reports** tab (reported or hidden levels), and every level page has an
**Admin** box: its reports, Hide / Unhide, Mark reports reviewed, and Delete
level, plus a Delete button on each leaderboard time. A level with
`LEVEL_REPORT_HIDE_THRESHOLD` open reports from different players hides
itself until you look at it. The same can be done in the SQL Editor, e.g.
`update public.levels set status = 'published' where id = '...';`

**After a game update that changes `supabase/schema.sql`** (10e did: new
columns for the browser's filters), run the whole file again in the SQL
Editor *before* pushing the game. It only adds what's missing; no data is
lost.

Free projects pause after about a week with no use; open the dashboard to
wake one up. If publishing says *permission denied* or *relation does not
exist*, check Project Settings → Data API: the Data API must be on, with
`public` among the exposed schemas.

## Project layout

```
index.html, style.css     page shell (modules import vendor/ by relative path, so Web Workers can too)
src/
  config.js               ALL tunable values, grouped by section
  main.js                 browser entry: wiring + fixed-timestep loop
  core/game.js            world + level + player, one deterministic tick at a time (no DOM)
  core/wrap.js            wrapped-coordinate math (x mod STAGE_WIDTH)
  core/rng.js             seeded PRNG (mulberry32); never Math.random()
  physics/world.js        Planck world creation, stepping, contact helpers
  player/player.js        ball body, movement, jump, ground detection, wrap, impact/death rule
  modifiers/               modifier definitions (data), stat computation, perk rolls (+ guaranteed assist offer)
  items/                  item definitions (data) and using them (checkpoint, placed platforms, rope aim)
  replay/runs.js          run recording, exact replay, verification, share codes (no DOM: runs in Node too)
  online/leaderboard.js   leaderboard interface; local board now, online later
  audio/sfx.js            synthesized sound effects; ui/events.js turns game state into presentation events
  input/                  InputFrame per tick; keyboard + multi-touch sources
  level/level.js          builds platform bodies + wrap ghost bodies
  level/testLevel.js      hand-made test level (?level=test)
  level/seedLevel.js      a seed's stage as an editable level (editor: New → from a seed)
  level/generator/        seeded stage generator:
    stageGenerator.js       paths, branch/cross/merge, side-by-side, momentum gaps, shortcuts, goal, validation
    infiniteGenerator.js    the same generator streamed chunk by chunk, with the difficulty ramp
    infiniteWorker.js       runs the Infinite generator in a Web Worker (no frame hitches)
    fairness.js             base-ball trajectory estimates (run-up, jump, air steering, impact rule, sliding)
    physicsCheck.js         replays transitions in the real physics engine
    profiles.js             normal/hard difficulty profiles + interpolation
    geometry.js             polygon math
    spatialIndex.js         wrapped spatial queries
  platforms/              platform model (kind, surfaceType, update hook), primitives, compound shapes
  modes/                  mode logic, separate from the core: test level, stage (+ daily), infinite
  render/                 camera (smooth follow across the wrap, fall lookahead), canvas renderer, death effect, fall-danger desaturation
  audio/audio.js          Web Audio: speed whoosh
  ui/                     main menu, HUD (timer/depth, best, deaths, depth bar, modifiers, debug readout), perk popup, live tuning panel
  core/storage.js         local saves: profile (name, color), settings, best times, best depth
  party/                  party client: connection (net.js), lobby, chat, the race (ghosts, placements, results)
server/                   party server (Colyseus): index.mjs starts it, partyRoom.mjs is the room
tests/                    node:test checks of movement, death, the generator, Infinite mode, items, assist gaps, recordings and parties
tools/                    dev server, vendor script, generation report
vendor/                   Planck.js 1.5.1, polygon-clipping 0.15.7 (+ splaytree, robust-predicates),
                          poly-decomp 0.3.0, Colyseus browser SDK 0.18; MIT / Unlicense, licenses in vendor/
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

## Design notes (Milestone 5)

- **Streaming.** The Infinite generator is the Stage generator run chunk by
  chunk (`CHUNK_HEIGHT` tall) with no goal. Chunk k is handed to the game only
  once every path reaches two chunks further down, each transition leaving it
  has been validated and replayed in real physics, and its dead ends are
  pruned. It never changes after that. The game adds chunk k to the physics
  world when the ball is `INFINITE_LOOKAHEAD_CHUNKS` chunks above it, and
  removes chunks `INFINITE_RELEASE_CHUNKS` above the ball. Those moments depend
  only on the ball's depth, so a seed plays the same every time.
- **Web Worker.** Producing a chunk takes 30–100 ms, too long for one frame,
  so in the browser it runs in a Web Worker (`infiniteWorker.js`), far ahead of
  the ball (roughly 15× faster than the ball can fall). The game only adds
  finished chunks. If a chunk is ever needed before it arrives, the game
  pauses ("Generating…") instead of stuttering. Without workers (Node tests)
  it generates in the page in small slices (`INFINITE_GEN_BUDGET_MS`). The
  opening chunks are kept, so R (new run on the same seed) is instant.
- **No dead ends across chunks.** A platform counts as alive only if it still
  leads to a path that is being extended. A path may end as a dead end only if
  nothing already handed to the game depends on it. If a transition fails the
  physics replay after the chunk above went out, the cut-off chain is
  reconnected to a nearby platform, or a path restarts from its end
  (`INFINITE_MAX_REVIVES`). In the very rare case that neither works, the
  platform is taken back out of the game with the next chunk, while the ball
  is still at least a chunk above it.
- **Difficulty ramp.** d = 1 − exp(−depth / `INFINITE_DIFFICULTY_SCALE`).
  Normal paths use profile d (normal → hard), shortcuts go from hard up to
  `INFINITE_HARD_EXTRAPOLATION`, and the number of paths grows with d.
- **Score.** Depth (units below the start), with the local best depth saved
  (`bonkers.bestDepth`). Death ends the run, unless a planted Checkpoint has
  respawns left. Runs that used debug flight or the debug perk menu aren't
  recorded.
- **Perks.** At `PERK_FIRST_DEPTH`, then at intervals growing by
  `PERK_INTERVAL_GROWTH`, a perk is earned; it is handed out the next time
  the ball is on the ground and alive ("land safely to claim it"), so a long
  fall past several milestones earns just one. The game pauses with
  `PERK_CHOICE_COUNT` cards,
  rolled from their own seeded stream: each card's category by
  `PERK_CATEGORY_WEIGHTS` (modifier / item / item upgrade, among those possible),
  modifiers weighted by `RARITY_WEIGHTS`, no duplicates, `MODIFIER_MAX_STACK`
  respected. Every run starts with the base ball and no item.
- **Modifiers** (18, data-driven in `modifiers/definitions.js`): Heavyweight,
  Featherweight, Grippy, Rubber Shell, Compact, Momentum Keeper, Quick Start,
  Overdrive, Air Steering, Strong Brakes, Spring Legs, Double Jump, Long Coyote,
  Ramp Launcher, Ground Pound, Reinforced Shell, Air Brake, Danger Sense.
  Owned ones show as chips on the HUD (with cooldowns for the active ones).
  Danger Sense marks the predicted landing spot and how hard it will hit.
- **Convex decomposition cap.** The exact decomposition (a fallback) takes
  exponential time in an outline's concave corners; one shape took 77 s. It
  now runs only up to `EXACT_DECOMP_MAX_REFLEX` corners, and plain
  triangulation covers the rest.

## Design notes (Milestone 10: level editor)

See [level-editor-prompt.md](level-editor-prompt.md) for the plan (steps 10a-10g).

- **10a, level format** (`src/level/format.js`): one versioned JSON shape for
  every level: name, author, description, per-level rules,
  stageWidth/stageHeight, start, goal, and platforms as plain outlines (+ surface
  type, and a looks-only kind such as 'shortcut'). `parseLevel` takes a file or
  share text and checks size, types, ranges, corner counts and shapes (no
  crossing edges, some area), clamps rules into their `levelRules` ranges, drops
  unknown entries with a warning, and rejects anything unusable with a clear
  message. `migrateLevel` upgrades older `formatVersion`s first. `loadLevel`
  makes the physics parts (convex split at load time) and the goal.
- Generated stages now go through the same format and loader (`stageToLevel`).
  They keep the generator's own convex split, so the same seed still gives
  exactly the same stage: the tests compare platforms and a scripted run bit for
  bit against the old path.
- The game's own stage width (240) is always allowed; `RULE_STAGE_WIDTH_RANGE`
  (30-150) limits only widths a creator picks.
- **10b, editor core** (main menu → Level editor, or `?editor`; `src/editor/`):
  `model.js` is the document (the level, undo/redo up to `EDITOR_UNDO_LIMIT`,
  shape operations, live geometry warnings; no DOM), `editor.js` the view and
  input. Pan with the middle mouse, the right mouse or Space + drag; zoom with
  the wheel. The stage shows its wrap edges and a faint copy of each platform
  across them. Tools: **V** select (Shift+click / box-drag for several; drag to
  move; round handle rotates, snapping to `EDITOR_ANGLE_SNAP` with snap on or
  Shift; corner handles scale; with one platform selected drag its corners,
  double-click an edge to add one, Delete removes the picked corner), **D** draw
  (click corners; click the first or Enter to close), **B** preset (the
  generator's block, wedge, hump, roof, irregular, triangle), **S** start, **F**
  goal (drag its ends to resize). **N** toggles grid snap (`EDITOR_GRID_SIZE`),
  **M** combines overlapping platforms (the generator's union + cleanup), Ctrl+Z /
  Ctrl+Y, Ctrl+C / Ctrl+V / Ctrl+D, arrows nudge. The panel sets the surface type
  (every type in `SURFACE_TYPES` is listed), the stage size, and lists warnings
  (crossing edges, too many corners, gaps or spikes narrower than the ball,
  outside the stage); bad shapes are outlined red. The draft autosaves on this
  device every `EDITOR_AUTOSAVE_INTERVAL` seconds.
- **10c, play, rules, saving and sharing:**
  - **▶ Play / P** tests the level in a frame over the editor (`?test=1`, the
    level handed over in local storage), so Esc comes back to exactly the same
    editor state, undo history included. **Shift+P** (or Shift+click Play)
    starts from the cursor. Red warnings block test play. While testing, **I**
    shows the impact speed of every landing (green safe, yellow close, red
    lethal).
  - **Test path** (added later): back in the editor, faint ball outlines show
    where the ball went in the last few tries (`TEST_TRAIL_RUNS`, the newest
    brightest), and where each one ended: a red ✕ where it died, an orange ✕
    where it fell out of the level, green at the goal. So you can see where
    you fell and put a platform there. **H** or the Test path checkbox hides
    it; the next test replaces it. `editor/testTrail.js` records it in the
    game frame and sends it with Esc.
  - **Rules panel:** gravity, lethal impact speed, speed cap, ground
    acceleration, air control, jump strength, time limit, wrap-around (off = solid
    side walls), a starting item and level, starting modifiers. Blank = the
    game's value; everything is clamped to the `levelRules` ranges. The heading
    counts the rules that differ from the game's.
  - `modes/levelMode.js` plays a custom level. `level/rules.js` applies its rules
    to the config for the run and puts them back afterwards. The starting kit is
    given again after every restart. The timer stops at the goal, and running out
    of time ends the attempt.
  - **Save** keeps the level in **My levels** on this device (Open / Play /
    Delete).
  - **Share:**
    - A code (lz-string, URL-safe) or a link (`?level=<code>`) that opens the
      level straight in the game, plus Download .json.
    - Import takes a pasted code or link, or a .json file.
    - Everything goes through `parseLevel`, so broken or hostile input gets a
      clear message instead of a crash.
- **10d, accounts and publishing** (setup: *Online levels* above):
  - `online/supabase.js` loads the Supabase SDK (`vendor/supabase.js`) only
    when an online feature is used. Sign-in is an email link (or Google); the
    session is kept under `bonkers.auth`.
  - **Publish** (editor top bar) needs a sign-in and a clear of the level in
    test play, from the start (not from the cursor), with no debug flight,
    perk menu or tuning.
    - Test play records every attempt. A clear is sent back to the editor as
      `{hash, time, run}`.
    - It counts only while `levelHash` (rules, size, start, goal, platforms;
      not the name or description) is unchanged.
    - The time and the input recording are uploaded with the level.
      `verifyRun(rec, {level})` replays a level recording; its config hash is
      taken with the level's rules applied, so it also proves the rules.
  - **Publishing again** from the same My levels entry updates that online level.
    The version goes up and its leaderboard starts over; old times are kept
    under their version.
  - **The database is the real gatekeeper** (`supabase/schema.sql`, built from
    `config.js` by `tools/supabase-sql.mjs`):
    - It repeats the loader's checks in SQL: sizes, ranges, known ids, and
      outlines that have area and don't cross.
    - It applies the word filter to names and descriptions, and the daily
      upload limit (deleting a level doesn't refund it).
    - Players can't set counters, status or version.
    - Row level security: anyone reads published levels; only the author
      edits or deletes theirs. Likes and reports are one per player, and
      enough reports hide a level.
    - `tests/supabase.test.mjs` runs all of it in PGlite (Postgres in
      WebAssembly, a dev-only dependency).
  - Published levels open on their own page (see 10e).
- **10e, the level browser** (`online/browser.js`, main menu → **Levels**):
  - **Browser** (`?levels`): tabs Popular (plays), New, Top rated (likes),
    My levels (yours, hidden ones too) and Liked; admins also get Reports.
    Search matches the name or author; filters for custom rules, length
    (stage height: `LEVEL_LENGTH_SHORT_MAX` / `LEVEL_LENGTH_LONG_MIN`) and
    difficulty (share of plays that reach the goal:
    `LEVEL_EASY_CLEAR_RATE` / `LEVEL_HARD_CLEAR_RATE`, only after
    `LEVEL_DIFFICULTY_MIN_PLAYS` plays). `LEVEL_BROWSER_PAGE_SIZE` per page.
    The tab, search, filters and page stay in the address, so Back returns to
    the same list.
  - **Cards** show the name, author, likes, plays, clear rate, best time, tags
    and a "Custom rules" badge (its list on hover or tap). A stage width counts
    as a custom rule only if it is neither the game's (240) nor a new level's
    (`EDITOR_NEW_LEVEL_STAGE_WIDTH`, 60). The preview is drawn
    from the level itself (`online/preview.js`); tall levels are cut into
    side-by-side columns.
  - **Level page** (`?levelId=<id>`): Play (`&play=1`), Like, Copy link,
    Report (offensive / broken / spam, with a note), Watch the creator's clear,
    and the leaderboard of the current version (top
    `LEVEL_LEADERBOARD_SIZE`; Watch any time: `&watch=<user id>`). Your own
    best and rank show even outside the top. The author can open the level in
    the editor (it goes into My levels, linked, so Publish updates it) or
    delete it.
  - **Times:** finishing a published level posts the time and its recording
    when signed in (best per player per version, via `submit_time`). Signed
    out, the best clear is kept on the device and the level page offers to
    post it after signing in. Debug or tuned runs aren't posted. Plays count
    each start; a clear counts once per visit.
  - **Database additions:** `stage_height` and `clear_rate` columns that the
    database computes itself, admins can delete times (the level's best time
    is worked out again), and the browser's queries never fetch the
    recordings (they can be big) until you press Watch.
  - **Sign-in** is one shared block (`online/account.js`) in the browser, the
    level page and the Publish dialog.
- **10f, custom levels in parties** (`party/partyLevel.js`, `party/lobby.js`,
  `server/partyRoom.mjs`):
  - In the party lobby the host's Mode menu has **Custom level**, which opens
    a picker: My levels, the level editor's current level, or a pasted share
    code, level link or published level's link. A level page's **Race with
    friends** makes a new party on that level (`?party=new&raceLevel=<id>`).
  - The host's game sends the level to the party server (at most
    `PARTY_MAX_LEVEL_BYTES`). The server checks it with the game's own loader
    and puts its fingerprint (`levelHash`), name, author and width in the
    room. Each player's game downloads it, checks the fingerprint, and
    downloads it again if it doesn't match. **Ready** only works with the right
    fingerprint (the server checks it too), so everyone races the same version.
  - Everyone sees the name, author, a small picture and the level's custom
    rules, which apply to everyone in the race.
  - The race clock runs from the start, like a party Stage. A level's time
    limit counts per try (from the latest restart), so a slow first try
    doesn't lock anyone out. Party times aren't posted to the level's
    leaderboard.
  - Results: the host can call a **Rematch** (same level) or pick the **Next
    level** (back to the lobby with the picker open). The downloaded level is
    kept for the tab, so a rematch doesn't download it again.
  - The server's ghost checks use the level's own width (wrap) and top.
  - The server's message size limit is `PARTY_MAX_LEVEL_BYTES` +
    `PARTY_MESSAGE_OVERHEAD_BYTES` (Colyseus' default, 4 KB, is too small for
    a level). A bigger message closes that player's connection, so the game
    checks the size before sending.
- **10g, open a seed in the editor** (`level/seedLevel.js`):
  - In the editor, **New** offers a blank level or **Start from a seed**: it
    makes the stage that seed gives in Stage mode as a level you can change,
    named "Seed <seed> (edited)", with `sourceSeed` recorded. Undo brings back
    the level that was open.
  - While playing a seed or the Daily, the pause menu (Esc) has **Open in
    editor** (`?editor&seed=<seed>`, plus `&daily=1` for the Daily's shorter
    length). An unsaved draft that was open in the editor is kept in My
    levels first.
- **Online Daily and Infinite leaderboards** (main menu → **Leaderboards**,
  `?leaderboards`; `online/boards.js` the screen, `online/scores.js` the
  queries; table `run_scores`, written only by `submit_score`):
  - Two boards: each day's Daily (fastest time; browse earlier days with ‹ ›)
    and Infinite (deepest run, any seed). Each signed-in player has one
    entry per board, their best, with its recording: **Watch** plays it and
    comes back to the board.
  - Ranked runs (not debug, not tuned) post themselves when a signed-in
    player reaches the goal / ends an Infinite run; a new best shows a toast.
    Signed out, the device's own best (the local board) can be posted from
    the screen after signing in.
  - A Daily can be posted on its day and up to `DAILY_POST_DAYS_LATE` days
    after (UTC), never before. Earlier Dailies can be played again with
    `?daily=1&day=YYYY-MM-DD` (the board's Play button).
  - Like level times, the server stores the claimed result with the
    recording but doesn't replay it (that would need a server running the
    game); anyone can watch an entry and see whether it reproduces ✓, and
    admins can delete entries.
- **Main menu:** on wide screens the ball, name and colors sit beside the
  buttons; the modes are a two-wide grid on every screen.

## Design notes (Milestone 8)

- **Rooms:** a party is one Colyseus room whose id is its code
  (`PARTY_CODE_LENGTH` letters/digits without look-alikes). Joined only by code
  or link (`?party=CODE`); no public list. Up to `PARTY_MAX_PLAYERS`. Names and
  colors come from the main menu; duplicate colors are fine.
- **Lobby:** player list (host 👑, ready, reconnecting), the host picks the mode
  (Stage / Daily / Infinite) and seed (changing them un-readies everyone),
  everyone readies up, the host starts: a `PARTY_COUNTDOWN` countdown, during
  which each client already builds its stage. Players who arrive during a race
  wait in the lobby for the next one.
- **Race:** every client runs its own physics on the same seed; there are no
  collisions between players. Each sends its ball
  `PARTY_NETWORK_TICK_RATE` times a second; the others draw it as a
  semi-transparent ghost with a name tag, `PARTY_INTERPOLATION_DELAY` in the
  past, interpolated the short way across the wrap. Live placements on the
  right.
- **Stage / Daily:** the clock runs from the start for everyone; deaths and R
  restart as usual (the clock keeps going). First to the goal wins; the race
  ends when everyone still connected has finished, or when the host ends it.
- **Infinite:** perk popups don't pause: the game runs at
  `PARTY_PERK_SLOWMO_SCALE` speed for `PARTY_PERK_CHOICE_TIME` seconds, then
  the first card is taken. Perk cards are now seeded per popup, so everyone
  is offered the same cards at the same depth whatever they picked before
  (run recordings went to version 2 for this). A run ends on death (a
  Checkpoint still respawns); then you watch the others (←/→). Deepest wins
  when every run is over.
- **Results** with times/depths and places; the host's **Rematch** brings
  everyone back to the lobby (the page reloads and takes the same seat).
- **Chat:** party-only; the server masks words in `CHAT_FILTER_WORDS` (whole
  words), caps `CHAT_MAX_LENGTH` and allows `CHAT_RATE_LIMIT` messages a
  second. Mute a player with 🔈 in the lobby (remembered on this device).
  The "Party chat" setting (`CHAT_ENABLED_DEFAULT`) turns it off.
- **Disconnects:** a dropped player keeps their seat for
  `PARTY_RECONNECT_GRACE` seconds (the SDK reconnects by itself; a reloaded
  page rejoins with the token kept in the tab's sessionStorage). Reloading
  mid-race drops you out of that race. If the host leaves, the next player
  (join order) becomes host.
- **Server checks:** room membership (Colyseus), position rate
  (`PARTY_MAX_POS_RATE`), plausible positions (`PARTY_MAX_SPEED`,
  `PARTY_MAX_JUMP`, respawns excepted), finish times no shorter than the race
  has run, chat limits. Full anti-cheat would replay run recordings server-side
  (`verifyRun`, Milestone 7).

## Design notes (Milestone 7)

- **Attempts start fresh.** A full restart (R, or death in Stage mode, or a
  new Infinite run) rebuilds the physics world (`Game.resetWorld`), so an
  attempt plays exactly like a brand-new game. That makes an attempt
  replayable from its own inputs alone.
- **Run recording** (`replay/runs.js`): per attempt, the seed and mode, the
  input of every tick (six buttons, run-length encoded), the perk picks (tick
  and card) and the result (time or depth), plus name, color, date, a hash of
  the gameplay config (presentation settings don't count) and whether debug
  flight or the debug perk menu was used. A 1-minute stage is a few hundred
  bytes. Share codes are the deflated JSON in base64url ("r1." prefix).
- **Replays are exact:** `replayRun` plays a recording in a new headless Game
  (in-thread generation for Infinite) and `verifyRun` checks the claimed
  time/depth, bit for bit; the tests check this, including after restarts,
  deaths and perk picks. Tuned values make a different game: such runs say
  so and aren't ranked.
- **In the game:** after the goal or a run's end, **Watch replay** and **Copy
  replay link** (`?run=<code>`). The viewer plays the run with the recorded
  inputs at ×1/×2/×4, makes the recorded perk picks itself, and at the end
  says whether it reproduced the result ✓.
- **Leaderboards** (`online/leaderboard.js`): the game submits ranked runs
  (not debug, not tuned) through a small interface: boards `daily:<seed>`,
  `stage:<seed>` and `infinite`, entries with the run's share code. The local
  board keeps this device's best 5 per board (the menu's "Watch your best"
  buttons); the online Daily and Infinite boards came in Milestone 10 (see
  there). Replaying entries with `verifyRun` on a server is still to come.
- **Polish:** Esc pauses (resume / restart / main menu), and leaving the tab
  or window pauses too. Synthesized sound effects (`SFX_VOLUME`): jump,
  landing (louder the harder), death, goal, perk pick, items, abilities. Hard
  landings kick up dust and shake the camera (`LANDING_DUST_MIN`,
  `CAMERA_SHAKE_*`). All presentation: recordings are unaffected.

## Design notes (Milestone 6)

- **Items** (one held at a time, data-driven in `items/definitions.js`, levels
  1..`ITEM_MAX_LEVEL`). Picking a new item replaces the held one; the card
  warns that its upgrades are lost. An upgrade card raises the held item's
  level (and adds that level's extra charges). The HUD shows the item, level,
  charges/respawns and state; the touch ITEM button is dimmed without one.
  - **Checkpoint:** E on the ground plants a flag (pressing again moves it,
    `CHECKPOINT_MOVABLE`). Death then respawns the ball there at rest,
    `CHECKPOINT_RESPAWNS_BY_LEVEL` times; then the item is gone. Infinite
    mode keeps the chunks released since the flag was planted and brings them
    back on a respawn.
  - **Placeable Platform:** a flat platform right under the ball, even
    mid-fall; the landing still goes through the impact rule (too fast =
    death). `PLATFORM_CHARGES_BY_LEVEL` uses; lasts
    `PLACED_PLATFORM_LIFETIME` (0 = for good).
  - **Rope:** E fires it: `ROPE_AIM_RAYS` rays across the upward
    `ROPE_AIM_CONE_ANGLE` cone (wrap-aware: they hit the wrap ghost bodies)
    find the nearest surface within `ROPE_LENGTH_BY_LEVEL`. Nothing in reach:
    a `ROPE_MISS_COOLDOWN`. On attach the speed along the rope is removed and
    the rest multiplied by `ROPE_ATTACH_SPEED_MULT`; a Planck rope joint (max
    length only, so it can go slack) holds the ball, which slides down at
    `ROPE_SLIDE_SPEED` and lets go at the end. Left/right pumps the swing
    (`ROPE_SWING_CONTROL`), jump lets go with `ROPE_JUMP_VELOCITY` (swing
    direction blended with up by `JUMP_NORMAL_BLEND`), E lets go too. Joints
    make no contacts, so rope jerks never kill. The anchor moves with the ball
    across the wrap.
  - **No saving a fatal fall** (added later): while the ball falls at
    `ABILITY_LOCK_RATIO` × the lethal impact speed or faster (the point
    where a flat landing kills, `Player.tooFastToSave`), the rope can't be
    fired (the HUD says "falling too fast"; it costs no cooldown) and
    Double Jump does nothing (the air jump is kept). So neither can be used
    to dive through a section and catch yourself at the bottom. The
    generator's assist planning (`fairness.js`, `lockSpeed`) follows the
    same rule, so Infinite never asks for either at that speed.
- **Assist gaps.** Below `ASSIST_REQUIRED_START_DEPTH`, a share of placements
  (`ASSIST_GAP_CHANCE_START` growing toward `_MAX`) becomes an assist gap: a
  wide gap or a long drop (`ASSIST_DROP_SHARE`) sized beyond what the base
  ball can do at full ability (fairness 1.0) but within the assist margin
  (`ASSIST_MIN_MARGIN` growing toward `MAX_FAIRNESS_MARGIN`, over
  `ASSIST_RAMP_SCALE`). The generator checks the base ball really can't make
  it, then which assists at base level can (`ASSIST_TYPES`: Spring Legs,
  Reinforced Shell, Air Steering, Overdrive by their stats; Double Jump, Air
  Brake by acting mid-flight; Placeable Platform by placing one and going on
  from it; Rope by attaching, swinging and letting go). Each listed assist is
  then replayed in the real physics engine with that modifier/item and its key
  presses; it needs at least `ASSIST_MIN_SOLUTIONS`. The G overlay shows
  assist gaps in magenta.
- **Guaranteed assist offer.** Each perk popup looks at the assist gaps
  between here and the next popup (the worker generates that far ahead; the
  game waits if a popup is due before they're known). If the player can't
  clear some of them with what they have, one card is replaced by an assist
  that clears the most of them ("Clears what lies ahead"), drawn with the
  normal weights; Double Jump only if nothing else would do.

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

## Config values

All values from the spec's config list exist in `config.js`. Used so far:
`world.*`, `ball.*`, `movement.*`, `jump.*`, `death.*`, `paths.*`,
`shortcuts.*`, `difficulty.*`, `platforms.*`, `generation.*`, `audio.*`,
`camera.*`, `ui.*`, `render.*`, `debug.*`, `player.*`, `modifiers.*`,
`perks.*`, `items.*`, `infinite.*` and `party.*`: every value is used.

`items.ROPE_LENGTH` (10) is kept from the spec as documentation: the game reads
`ROPE_LENGTH_BY_LEVEL`, whose first entry is the base length.
