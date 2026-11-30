Build an original 2D browser game called "Bonkers" (working title) in JavaScript. Use a proper 2D physics engine
(Matter.js or Planck.js); don't write the physics yourself. Use a fixed physics
timestep so runs are deterministic: same seed + same inputs = same result.

Keep the code modular, with separate modules for: player/physics, input, level
generation, platform shapes, items, modifiers/perks, game modes, rendering/camera,
HUD/UI, and config.

=====================================================================
CONFIG RULE (IMPORTANT)
=====================================================================
Every tunable value in the CONFIG LIST at the end of this prompt MUST exist in a
single config file (config.js) with the given default, grouped by section and
commented. Never hardcode gameplay numbers anywhere else; all code reads from
config. If you need an extra tunable value, add it to config.js too. When a
milestone is done, list any config values that aren't used yet and say which
milestone will use them.

=====================================================================
CORE CONCEPT
=====================================================================
The player is a heavy ball descending a tall vertical stage by rolling, jumping,
and dropping from platform to platform. Hitting a surface head-on too hard kills
the player. There are three modes:
- Stage (free play): one stage per seed, a good run takes about 1 minute; reach
  the goal at the bottom as fast as possible. Death means a full restart from the
  top.
- Daily: a stage mode run whose seed comes from the date (UTC), so everyone gets
  the same stage each day.
- Infinite (roguelike): endless descent with perks and items (see below).

=====================================================================
PLAYER / MOVEMENT
=====================================================================
- High mass and inertia: slow to start, slow to stop, real rolling with rotation
  and friction. Spin is purely physical/visual; no mechanics depend on spin.
- Left/right input applies acceleration (GROUND_ACCELERATION), but input can only
  push the ball up to CONTROL_SPEED_CAP. Above the cap, input adds nothing in that
  direction.
- NO overall maximum speed. Speed from gravity, slopes, falls, and ropes is kept,
  and the player's own input must never clamp or cancel it.
- Pressing against the direction of motion slows the ball gradually
  (COUNTER_STEER_STRENGTH).
- The ball rolls off slopes naturally and carries that momentum into the air.
- Air control: steering mid-air is weaker than on the ground
  (AIR_CONTROL_MULTIPLIER).
- Variable jump: tap for a short hop, hold for a higher jump (JUMP_MIN_VELOCITY,
  JUMP_MAX_VELOCITY, JUMP_HOLD_TIME, JUMP_CUT_MULTIPLIER on early release). Only
  when grounded (or on a rope; see Rope), with COYOTE_TIME and JUMP_BUFFER_TIME.
- Jump direction is a blend of the surface normal and straight up
  (JUMP_NORMAL_BLEND).

=====================================================================
DEATH RULE (impact-based)
=====================================================================
- Death uses only the head-on part of the impact speed, not total speed.
- On each new collision, take the ball's velocity relative to the surface
  (before the collision is resolved) and measure its component along the
  collision normal. Ignore the tangential component.
- If that exceeds DEATH_IMPACT_SPEED, the player dies. Fast landings on slopes
  the ball rolls along are survivable; the same speed into a flat surface or
  wall is fatal.
- Check only at first contact, not during continuous rolling contact.
- Fast free fall, fast rolling, and rope jerks never kill by themselves.
- On death: brief feedback (flash/shatter), then restart after
  DEATH_RESTART_DELAY (full restart, or a checkpoint respawn in Infinite mode).
- HUD danger meter compares current fall speed with DEATH_IMPACT_SPEED and warns
  above DANGER_WARNING_RATIO.

=====================================================================
STAGE WIDTH & HORIZONTAL WRAP-AROUND
=====================================================================
- The stage is STAGE_WIDTH wide and wraps horizontally like a cylinder: leaving
  one side brings the ball in on the other, with velocity unchanged.
- Generation works in wrapped coordinates (x modulo STAGE_WIDTH); paths can wrap
  across the edge too.
- Platforms near the edges get mirrored "ghost" physics bodies offset by
  ±STAGE_WIDTH, so collisions are seamless across the wrap.
- Rendering draws wrapped copies near the edges (no visible seam). The camera
  follows the ball smoothly across the wrap.
- All generator distance and overlap checks, and rope targeting, use wrapped
  distance.

=====================================================================
LEVEL GENERATION (seeded)
=====================================================================
- All randomness comes from a seeded PRNG (e.g. mulberry32), never Math.random().
  Use separate seeded streams for level generation and for perk rolls, so they
  don't affect each other. Show the seed on screen and let the player enter one.
- Generate chunk by chunk (CHUNK_HEIGHT each). Stage mode uses CHUNK_COUNT chunks,
  tuned for a ~1 minute run. Infinite mode streams chunks endlessly below the
  player and removes chunks far above.

PATHS
- Start with START_PATH_COUNT paths. They gradually branch as you descend, up to
  MAX_ACTIVE_PATHS.
- Paths snake left and right (PATH_SNAKE_AMPLITUDE, PATH_SNAKE_FREQUENCY) and can
  wrap around the stage edges. They branch (BRANCH_PROBABILITY), cross
  (CROSS_PROBABILITY), and merge (MERGE_PROBABILITY). Paths keep at least
  MIN_PATH_SEPARATION apart unless they're crossing or merging.
- Each path is a corridor PATH_WIDTH wide that platforms are placed in.
- Side-by-side platform choices appear with MULTI_PLATFORM_CHANCE.
- Momentum gaps (MOMENTUM_GAP_FREQUENCY): gaps too far to cross without speed,
  with a slope or runway before them to build it up.
- Every path has a difficulty profile (see DIFFICULTY PROFILES).

SHORTCUT PATHS
- After the main paths are generated, find pairs of points (same path or
  different paths) where pathDistance / directDistance >
  SHORTCUT_MIN_DETOUR_RATIO.
- Connect each chosen pair (SHORTCUT_CHANCE per candidate, at most
  SHORTCUT_MAX_COUNT per stage, or per chunk window in Infinite) with a more
  direct, steeper guide line using the "hard" profile.
- Shortcut platforms get a subtle tint (SHORTCUT_TINT).

FAIRNESS
- Stage and daily modes: every stage must be completable. Along at least one
  main route, every drop is survivable (flat-landing impact under
  DEATH_IMPACT_SPEED, or an angled catch surface that redirects the speed), and
  every gap is clearable with the available run-up, within that profile's
  FAIRNESS_MARGIN (the fraction of the base character's maximum ability a
  required jump or drop may use).
- Validate with quick trajectory estimates or simulation. Adjust or regenerate
  sections that fail. A failing shortcut can just be discarded.
- The stage ends in a clearly marked goal platform.
- Infinite mode: see ASSIST GAPS.

=====================================================================
DIFFICULTY PROFILES
=====================================================================
Two profiles, "normal" and "hard", each with: PLATFORM_DENSITY, GAP_SIZE_RANGE,
PLATFORM_SIZE_RANGE, LANDING_ANGLE_RANGE, DEFLECT_AWAY_CHANCE, SHAPE_WEIGHTS,
COMPOUND_COUNT_WEIGHTS, FAIRNESS_MARGIN.
- Normal paths use "normal"; shortcuts use "hard".
- In stage/daily modes, DEPTH_DIFFICULTY_RAMP moves normal paths that fraction of
  the way toward "hard" by the bottom of the stage.
- Infinite mode interpolates (and later extrapolates) the profiles with depth
  (see INFINITE MODE).

=====================================================================
PLATFORM SHAPES
=====================================================================
LANDING SURFACE & DEFLECTION (applies to all platforms)
- For every platform, generate the top landing surface (edges whose normals face
  upward) first, then build the rest of the polygon below it.
- The landing surface angle comes from the profile's LANDING_ANGLE_RANGE.
- Tilt direction: with probability DEFLECT_AWAY_CHANCE, tilt the landing surface
  away from the next platform on the path (it throws the ball the wrong way
  unless the player reacts); otherwise tilt it toward the next platform, so it
  can be used as a launch ramp.
- Steep landings usually deflect rather than kill (impact rule). Tune hard
  platforms so they punish with lost position and momentum, not instant death.
- Hard-profile fairness: each hard platform needs at least one of
  (a) a safe spot (notch or flatter section) at least SAFE_SPOT_MIN_WIDTH wide,
  (b) a deflected trajectory that reaches the next platform with steering/jump,
  (c) a tilt toward the next platform usable as a launch ramp.

COMPOUND PLATFORMS
- Each platform is 1-3 primitive shapes merged together; the count is drawn from
  the profile's COMPOUND_COUNT_WEIGHTS.
- Primitive types: irregular polygon, wedge, hump, block, peaked roof, triangle,
  weighted by the profile's SHAPE_WEIGHTS, each with VERTEX_COUNT_RANGE
  complexity.
- Build process:
  1. Generate the primary shape; it defines the landing surface.
  2. Attach secondary shapes overlapping the primary at random edge points, with
     size SECONDARY_SCALE_RANGE (relative to the primary), random rotation and
     type. Secondaries make lips, ledges, overhangs, steps, or notches.
  3. Merge with a polygon boolean union (e.g. polygon-clipping). No internal
     seams.
  4. Simplify (remove near-duplicate and nearly collinear vertices), then
     decompose into convex parts for physics (e.g. poly-decomp).
- Cleanup: no concave notches or gaps narrower than
  BALL_DIAMETER * NOTCH_MIN_FACTOR (fill or widen them), no slivers or tiny
  spikes.
- Secondaries must not cover up the intended landing surface, except to
  deliberately create a safe-spot notch on a hard platform.
- Platforms keep MIN_PATH_CLEARANCE free so they never block a path (wrapped
  distance).
- Fairness checks run on the final merged shape.

EXTENSIBILITY (design for these, don't build them yet)
- Every platform has a surfaceType property with per-type physics (friction,
  restitution). Only "normal" exists now; later: slippery, bouncy, conveyor.
- Keep platform update logic separate so kinematic moving platforms can be added
  later.
- Keep mode logic (stage, daily, infinite) separate from the core game.
- Keep perk/modifier/item definitions data-driven so more can be added easily
  (including modifiers with downsides later).

=====================================================================
INFINITE MODE (roguelike)
=====================================================================
STRUCTURE
- Endless descent, streamed chunk by chunk from a seed. The score is maximum
  depth reached.
- A run ends on death, unless the player has a placed checkpoint with respawns
  left. Each run starts with a fresh base character: no modifiers, no item. There
  is no permanent progression or unlocks between runs for now.

DIFFICULTY RAMP
- Difficulty grows slowly and smoothly with depth:
  d = 1 - exp(-depth / INFINITE_DIFFICULTY_SCALE).
  The normal profile moves toward the hard profile as d goes up, and shortcuts
  get harder beyond "hard" up to INFINITE_HARD_EXTRAPOLATION.
- Branch counts, gap sizes, landing angles, deflect chance, and platform density
  all follow this ramp.

ASSIST GAPS (fairness above 1.0)
- Below ASSIST_REQUIRED_START_DEPTH, the normal fairness rules apply.
- Past that depth, some required gaps/drops may exceed fairness 1.0, meaning
  they're impossible for the base character and need an item or modifier
  (rope, placeable platform, spring legs, air brake, reinforced shell, double
  jump, etc.).
- Both the chance of an assist gap (ASSIST_GAP_CHANCE_START, growing toward
  ASSIST_GAP_CHANCE_MAX) and the allowed fairness (up to MAX_FAIRNESS_MARGIN)
  increase with depth.
- The generator tags each assist gap with the list of assists that can clear it,
  and validates that each listed assist (at base level) really can clear it.
  Every assist gap must be clearable by at least ASSIST_MIN_SOLUTIONS different
  assists.
- The perk popup before an assist-gap section guarantees at least one offered
  option that can clear the upcoming assist gaps (unless the player already has
  one).

PERK POPUPS
- At depth milestones (first at PERK_FIRST_DEPTH, then every PERK_DEPTH_INTERVAL,
  with the interval multiplied by PERK_INTERVAL_GROWTH each time), the game
  pauses and shows a popup with PERK_CHOICE_COUNT options. The player picks one.
- Options are drawn (seeded perk RNG) from three categories, using
  PERK_CATEGORY_WEIGHTS:
  - Modifier: a permanent stat change for this run.
  - Item: a new item. Picking it replaces the current item, and the old item's
    upgrades are lost. The popup warns about this.
  - Item upgrade: raises the current item's level (only offered when the player
    holds an item that's below ITEM_MAX_LEVEL).
- No duplicate options in one popup. Modifiers can be picked multiple times up to
  MODIFIER_MAX_STACK; their effects stack per pick using the values in config.
- Modifier rarity: each modifier has a rarity tier, and options are weighted by
  RARITY_WEIGHTS. Default tiers (in config as MODIFIER_RARITY):
  - common: all Ball, Movement, and Death modifiers
  - rare: all Jump modifiers (Spring Legs, Long Coyote, Ramp Launcher,
    Ground Pound)
  - ultra rare: Double Jump
  Show the rarity on the perk card (border color/label).
- The guaranteed assist offer before assist gaps uses the normal rarity weights
  among the assists that can clear the gap, so it only picks Double Jump when no
  other valid assist exists.
- Works with mouse/keyboard (1/2/3 keys or click) and touch (tap a card).

MODIFIERS (each value per stack is in config)
Ball:
- Heavyweight: mass x HEAVYWEIGHT_MASS_MULT (keeps momentum, slower to start)
- Featherweight: mass x FEATHERWEIGHT_MASS_MULT (quicker control, less momentum)
- Grippy: friction + GRIPPY_FRICTION_BONUS
- Rubber Shell: restitution + RUBBER_RESTITUTION_BONUS
- Compact: radius x COMPACT_RADIUS_MULT
- Momentum Keeper: rolling damping x MOMENTUM_KEEPER_DAMPING_MULT
Movement:
- Quick Start: ground acceleration x QUICK_START_ACCEL_MULT
- Overdrive: CONTROL_SPEED_CAP x OVERDRIVE_CAP_MULT
- Air Steering: AIR_CONTROL_MULTIPLIER + AIR_STEERING_BONUS
- Strong Brakes: COUNTER_STEER_STRENGTH x STRONG_BRAKES_MULT
Jump:
- Spring Legs: JUMP_MAX_VELOCITY x SPRING_LEGS_MULT
- Double Jump: + DOUBLE_JUMP_COUNT_PER_STACK extra air jumps, each with
  DOUBLE_JUMP_VELOCITY
- Long Coyote: COYOTE_TIME + LONG_COYOTE_BONUS
- Ramp Launcher: JUMP_NORMAL_BLEND + RAMP_LAUNCHER_BLEND_BONUS and slope jump
  power x RAMP_LAUNCHER_POWER_MULT
- Ground Pound: press down mid-air to slam down at GROUND_POUND_VELOCITY (the
  impact rule still applies), cooldown GROUND_POUND_COOLDOWN
Death:
- Reinforced Shell: DEATH_IMPACT_SPEED x REINFORCED_SHELL_MULT
- Air Brake: press to multiply velocity by AIR_BRAKE_VELOCITY_MULT, cooldown
  AIR_BRAKE_COOLDOWN
- Danger Sense: shows the predicted impact speed and lethal/safe color on the
  surface below (information only), looking ahead DANGER_SENSE_RANGE
No modifiers with downsides for now (Heavyweight/Featherweight are trade-offs,
not penalties).

ITEMS (one item held at a time; upgrades are lost when it's replaced)
Use the item with the item key/button. Each item has levels 1..ITEM_MAX_LEVEL.

Checkpoint
- Place it where the ball is currently grounded (not usable mid-air). After that,
  death respawns the ball at the checkpoint at rest instead of ending the run.
- If it's never placed, it does nothing.
- Respawns per checkpoint by level: CHECKPOINT_RESPAWNS_BY_LEVEL. When they run
  out, the checkpoint is used up and the item is gone.
- Show the remaining respawns on the HUD and on the checkpoint marker.

Placeable Platform
- Instantly spawns a small flat platform (PLACED_PLATFORM_WIDTH_BY_LEVEL wide,
  PLACED_PLATFORM_THICKNESS thick) directly under the ball, even mid-fall.
- The landing uses the normal impact rule: if the ball is already falling faster
  than DEATH_IMPACT_SPEED, it still dies.
- Placed platforms stay for PLACED_PLATFORM_LIFETIME seconds (0 = permanent).
- Charges by level: PLATFORM_CHARGES_BY_LEVEL. The item is gone when the charges
  run out.

Rope
- Fires upward instantly, even mid-air. It attaches to the nearest platform
  surface point above the ball within ROPE_LENGTH_BY_LEVEL (base ROPE_LENGTH = 10)
  inside an upward cone of ROPE_AIM_CONE_ANGLE (wrapped distance). Nothing in
  range = no attach, and a short "miss" cooldown (ROPE_MISS_COOLDOWN).
- On attach: remove the velocity component along the rope and multiply the rest
  by ROPE_ATTACH_SPEED_MULT (slows the ball). Rope jerks never kill.
- While attached, the ball swings on the rope with its momentum (a pendulum via a
  distance constraint; the player can pump the swing with left/right at
  ROPE_SWING_CONTROL).
- The ball also slides down the rope at ROPE_SLIDE_SPEED (the constraint length
  grows). When it reaches the end of the rope, it slides off and detaches,
  keeping its velocity.
- Pressing jump while on the rope detaches and jumps (ROPE_JUMP_VELOCITY, in the
  swing direction blended with up, using JUMP_NORMAL_BLEND).
- Uses per attach: unlimited, with ROPE_COOLDOWN between attaches.
- Upgrades increase the length via ROPE_LENGTH_BY_LEVEL.

=====================================================================
MODES, SCORING & FUTURE ONLINE
=====================================================================
- Stage/Daily: the timer starts on first input and stops at the goal. Local best
  time per seed (localStorage).
- Infinite: show current depth and local best depth (localStorage).
- Future (don't build yet, but prepare a clean interface): online timed
  leaderboards for daily stages, and a record-depth board for infinite mode.
  Record runs as seed + per-tick input log (plus perk choices) so they can later
  be replayed and verified server-side.

=====================================================================
PARTIES (multiplayer, Milestone 8)
=====================================================================
- Use Colyseus (preferred) or PartyKit for the server. Party rooms are joinable by
  a short code or link, up to PARTY_MAX_PLAYERS players. Room codes are
  PARTY_CODE_LENGTH characters.
- Lobby: player list with names and ball colors, ready-up, and the host picks the mode
  (stage/daily/infinite) and seed. Start with a countdown (PARTY_COUNTDOWN).
- Race: everyone plays the same seed at the same time. Each client runs its own
  physics. Other players appear as semi-transparent ghost balls with name tags,
  with no collisions between players. Clients send position/velocity
  PARTY_NETWORK_TICK_RATE times per second, and remote ghosts are smoothed with
  interpolation (PARTY_INTERPOLATION_DELAY).
- Wrap-around: ghosts must render correctly across the stage edges.
- Stage/daily party: first to the goal wins; show live placements. Players who
  die restart as normal.
- Infinite party: everyone gets the same seeded perk choices at the same depths
  (each player picks for themselves). Perk popups don't pause the game in party
  mode; the player gets PARTY_PERK_CHOICE_TIME seconds of slow motion
  (PARTY_PERK_SLOWMO_SCALE) to choose, otherwise the first option is picked
  automatically. Deepest depth when everyone has died wins. Dead players spectate
  the others.
- Results screen with times/depths and a rematch button.
- Interaction: party-only text chat (CHAT_ENABLED_DEFAULT) with a word filter,
  max length CHAT_MAX_LENGTH, rate limit CHAT_RATE_LIMIT, and per-player mute.
  No emotes for now. No public chat.
- Friends only: parties are joined only by code or link. No public matchmaking
  or server browser.
- Players use the name and ball color chosen on the main menu. Ghost balls are
  drawn in each player's chosen color, with their name tag. Duplicate colors are
  allowed (name tags tell players apart).
- Disconnects: a player can rejoin a race in progress within
  PARTY_RECONNECT_GRACE seconds. If the host leaves, host passes to the next
  player.
- The server validates basics (room membership, rate limits, plausible
  positions); full anti-cheat comes later with run recordings.
- Explain free hosting for the server (e.g. Render or Fly.io) alongside the
  static client.

=====================================================================
MAIN MENU
=====================================================================
- Title "Bonkers". Buttons: Stage (with seed entry), Daily, Infinite, Party
  (create / join by code), Settings.
- Player name: a text field, typed freely, max NAME_MAX_LENGTH characters
  (trim whitespace; fall back to DEFAULT_PLAYER_NAME if empty).
- Ball color select: a row of color swatches from BALL_COLOR_OPTIONS with a live
  preview of the rolling ball. The default is BALL_COLOR_OPTIONS[0].
- Save the name and color in localStorage (wrapped in try/catch; works without
  it). The chosen color is used for the player's ball in every mode.
- Works with mouse, keyboard, and touch.

=====================================================================
CONTROLS
=====================================================================
- Keyboard: A/D or arrow keys = move, Space/W/Up = jump (hold for a higher jump;
  also jumps off the rope), S/Down = ground pound (if owned), E/Shift = use item,
  Q = air brake (if owned), R = restart, 1/2/3 = choose perk.
- Touch (phones): on-screen left, right, jump, and item buttons (plus ability
  buttons that only appear when owned), with multi-touch, so you can move and
  jump at the same time. Hold jump for a higher jump. Tap a perk card to choose.
  Sizes and opacity come from config.
- Portrait-friendly layout that scales to any screen size.

=====================================================================
CAMERA / PRESENTATION / HUD
=====================================================================
- The camera smoothly follows the ball (CAMERA_SMOOTHING), looking ahead in the
  direction of fall (CAMERA_LOOKAHEAD), base zoom CAMERA_ZOOM.
- Clean, original vector art style (solid shapes, subtle outlines). Shortcut
  platforms tinted. Rope drawn as a line to the anchor.
- HUD: seed, timer (stage/daily) or depth (infinite), danger meter, depth
  progress, death count, best time/depth, current item + level + remaining
  charges/respawns, owned modifiers (icons with stack counts), cooldown
  indicators.

=====================================================================
MILESTONES (stop after each so I can test and tune)
=====================================================================
1. config.js with EVERY value from the config list. Ball physics, movement,
   variable jump, air control, and wrap-around on a hand-made test level, with
   keyboard and touch input.
2. Impact-based death and full restart.
3. Seeded generator: paths (branch/cross/merge/wrap), then compound platform
   shapes with landing surfaces, then multi-platform spots and momentum gaps,
   then shortcuts, then the fairness check.
4. Stage mode complete: goal, timer, HUD, local best times, daily seed, and the
   main menu (name entry and ball color select).
5. Infinite mode: chunk streaming, difficulty ramp, and perk popups with
   modifiers.
6. Items (checkpoint, placeable platform, rope) with upgrades, then assist gaps
   and guaranteed assist offers.
7. Polish and run recording (seed + inputs + perk choices).
8. Parties: rooms by code/link, lobby, ghost racing, infinite party mode,
   results/rematch, chat, reconnects (see PARTIES).

=====================================================================
SETUP
=====================================================================
Put the project in a Git repo. Explain how to run it locally and how to host it
for free (GitHub Pages or itch.io). Keep the code readable and commented.

=====================================================================
CONFIG LIST (all must be in config.js; defaults are starting points)
=====================================================================
Units: world units, with the ball radius = 1. Times in seconds. Angles in degrees.

Physics & world
- GRAVITY = 30
- FIXED_TIMESTEP = 1/120
- STAGE_WIDTH = 60
- CHUNK_HEIGHT = 50
- CHUNK_COUNT = 12 (stage mode; tune for a ~1 minute run)

Ball
- BALL_RADIUS = 1 (BALL_DIAMETER is derived as 2 * BALL_RADIUS)
- BALL_MASS = 5
- BALL_FRICTION = 0.6
- BALL_RESTITUTION = 0.1
- BALL_ROLLING_DAMPING = 0.02

Movement
- GROUND_ACCELERATION = 18
- CONTROL_SPEED_CAP = 14
- COUNTER_STEER_STRENGTH = 0.6
- AIR_CONTROL_MULTIPLIER = 0.5

Jump
- JUMP_MIN_VELOCITY = 8
- JUMP_MAX_VELOCITY = 16
- JUMP_HOLD_TIME = 0.25
- JUMP_CUT_MULTIPLIER = 0.5
- JUMP_NORMAL_BLEND = 0.5
- COYOTE_TIME = 0.1
- JUMP_BUFFER_TIME = 0.1

Death
- DEATH_IMPACT_SPEED = 25
- DANGER_WARNING_RATIO = 0.75
- DEATH_RESTART_DELAY = 0.6

Paths
- START_PATH_COUNT = [1, 2] (random in range)
- MAX_ACTIVE_PATHS = 6
- PATH_WIDTH = 10
- MIN_PATH_SEPARATION = 12
- PATH_SNAKE_AMPLITUDE = 15
- PATH_SNAKE_FREQUENCY = 0.03
- BRANCH_PROBABILITY = 0.15
- MERGE_PROBABILITY = 0.08
- CROSS_PROBABILITY = 0.1
- MULTI_PLATFORM_CHANCE = 0.2
- MOMENTUM_GAP_FREQUENCY = 0.15

Shortcuts
- SHORTCUT_MIN_DETOUR_RATIO = 1.8
- SHORTCUT_CHANCE = 0.5
- SHORTCUT_MAX_COUNT = 3
- SHORTCUT_TINT = subtle color (e.g. a slight warm tint)

Difficulty profiles
- normal:
  PLATFORM_DENSITY = 1.0, GAP_SIZE_RANGE = [3, 8], PLATFORM_SIZE_RANGE = [4, 14],
  LANDING_ANGLE_RANGE = [0, 25], DEFLECT_AWAY_CHANCE = 0.15,
  SHAPE_WEIGHTS = mostly flat/irregular,
  COMPOUND_COUNT_WEIGHTS = {1: 0.5, 2: 0.35, 3: 0.15}, FAIRNESS_MARGIN = 0.8
- hard:
  PLATFORM_DENSITY = 0.5, GAP_SIZE_RANGE = [6, 14], PLATFORM_SIZE_RANGE = [2, 7],
  LANDING_ANGLE_RANGE = [35, 65], DEFLECT_AWAY_CHANCE = 0.6,
  SHAPE_WEIGHTS = mostly roof/wedge/hump,
  COMPOUND_COUNT_WEIGHTS = {1: 0.4, 2: 0.4, 3: 0.2}, FAIRNESS_MARGIN = 0.95
- DEPTH_DIFFICULTY_RAMP = 0.3

Platform shapes
- VERTEX_COUNT_RANGE = [3, 10]
- SECONDARY_SCALE_RANGE = [0.3, 0.8]
- NOTCH_MIN_FACTOR = 1.5
- SAFE_SPOT_MIN_WIDTH = 2.5
- MIN_PATH_CLEARANCE = 3

Infinite mode
- INFINITE_DIFFICULTY_SCALE = 2000 (depth units)
- INFINITE_HARD_EXTRAPOLATION = 1.3 (how far past "hard" the deepest sections go)
- ASSIST_REQUIRED_START_DEPTH = 3000
- ASSIST_GAP_CHANCE_START = 0.05
- ASSIST_GAP_CHANCE_MAX = 0.3
- MAX_FAIRNESS_MARGIN = 1.4
- ASSIST_MIN_SOLUTIONS = 2

Perks
- PERK_FIRST_DEPTH = 300
- PERK_DEPTH_INTERVAL = 400
- PERK_INTERVAL_GROWTH = 1.1
- PERK_CHOICE_COUNT = 3
- PERK_CATEGORY_WEIGHTS = {modifier: 0.6, item: 0.25, upgrade: 0.15}
- MODIFIER_MAX_STACK = 3
- RARITY_WEIGHTS = {common: 1.0, rare: 0.35, ultraRare: 0.05}
- MODIFIER_RARITY = Ball/Movement/Death modifiers: common; Spring Legs,
  Long Coyote, Ramp Launcher, Ground Pound: rare; Double Jump: ultraRare

Modifier values (per stack)
- HEAVYWEIGHT_MASS_MULT = 1.3
- FEATHERWEIGHT_MASS_MULT = 0.75
- GRIPPY_FRICTION_BONUS = 0.15
- RUBBER_RESTITUTION_BONUS = 0.1
- COMPACT_RADIUS_MULT = 0.85
- MOMENTUM_KEEPER_DAMPING_MULT = 0.6
- QUICK_START_ACCEL_MULT = 1.25
- OVERDRIVE_CAP_MULT = 1.2
- AIR_STEERING_BONUS = 0.15
- STRONG_BRAKES_MULT = 1.4
- SPRING_LEGS_MULT = 1.15
- DOUBLE_JUMP_COUNT_PER_STACK = 1
- DOUBLE_JUMP_VELOCITY = 12
- LONG_COYOTE_BONUS = 0.08
- RAMP_LAUNCHER_BLEND_BONUS = 0.15
- RAMP_LAUNCHER_POWER_MULT = 1.2
- GROUND_POUND_VELOCITY = 30
- GROUND_POUND_COOLDOWN = 3
- REINFORCED_SHELL_MULT = 1.15
- AIR_BRAKE_VELOCITY_MULT = 0.5
- AIR_BRAKE_COOLDOWN = 8
- DANGER_SENSE_RANGE = 40

Items
- ITEM_MAX_LEVEL = 3
- CHECKPOINT_RESPAWNS_BY_LEVEL = [1, 2, 3]
- PLATFORM_CHARGES_BY_LEVEL = [1, 2, 3]
- PLACED_PLATFORM_WIDTH_BY_LEVEL = [4, 4.5, 5]
- PLACED_PLATFORM_THICKNESS = 0.6
- PLACED_PLATFORM_LIFETIME = 0 (0 = permanent)
- ROPE_LENGTH = 10
- ROPE_LENGTH_BY_LEVEL = [10, 13, 16]
- ROPE_AIM_CONE_ANGLE = 60
- ROPE_ATTACH_SPEED_MULT = 0.6
- ROPE_SWING_CONTROL = 6
- ROPE_SLIDE_SPEED = 3
- ROPE_JUMP_VELOCITY = 14
- ROPE_COOLDOWN = 1
- ROPE_MISS_COOLDOWN = 0.5

Parties
- PARTY_MAX_PLAYERS = 8
- PARTY_CODE_LENGTH = 4
- PARTY_COUNTDOWN = 3
- PARTY_NETWORK_TICK_RATE = 10 (updates per second)
- PARTY_INTERPOLATION_DELAY = 0.15
- PARTY_PERK_CHOICE_TIME = 5
- PARTY_PERK_SLOWMO_SCALE = 0.3
- PARTY_RECONNECT_GRACE = 30
- CHAT_ENABLED_DEFAULT = true
- CHAT_MAX_LENGTH = 120
- CHAT_RATE_LIMIT = 1 message per second

Main menu & player
- NAME_MAX_LENGTH = 16
- DEFAULT_PLAYER_NAME = "Player"
- BALL_COLOR_OPTIONS = 10-12 distinct, bright colors that show up well on the
  background (e.g. red, orange, yellow, lime, green, teal, cyan, blue, purple,
  pink, white)

Camera & UI
- CAMERA_SMOOTHING = 0.1
- CAMERA_LOOKAHEAD = 8
- CAMERA_ZOOM = 1.0
- TOUCH_BUTTON_SIZE = 80 (px)
- TOUCH_BUTTON_OPACITY = 0.4
