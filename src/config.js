/**
 * Bonkers — central configuration.
 *
 * EVERY tunable gameplay value lives here. No other module may hardcode a
 * gameplay number: read it from CONFIG instead. Values are grouped by section.
 *
 * Units: world units with the ball radius = 1. Times in seconds. Angles in
 * degrees. Velocities in units/second. Y points UP in the physics world, so
 * descending means y decreases (depth = -y).
 *
 * Entries marked "(added)" are not in the original config list; they were
 * needed by the implementation and are kept here so nothing is hardcoded.
 *
 * The object is intentionally mutable: the in-game tuning panel (press `)
 * edits these values live. Copy changed values back into this file to keep
 * them.
 */

export const CONFIG = {
  // ===================================================================
  // Physics & world
  // ===================================================================
  world: {
    GRAVITY: 30, // downward acceleration
    FIXED_TIMESTEP: 1 / 120, // physics step; fixed so runs are deterministic
    STAGE_WIDTH: 240, // the stage wraps horizontally at this width (cylinder)
    WRAP_AROUND: true, // (added) false = solid side walls instead (a custom level rule, Milestone 10)
    CHUNK_HEIGHT: 50, // height of one generated chunk
    CHUNK_COUNT: 12, // stage mode chunk count (tune for a ~1 minute run)
    DAILY_LENGTH_SCALE: 0.6, // (added) daily stages are this x CHUNK_COUNT chunks long (rounded; at least 1)

    VELOCITY_ITERATIONS: 8, // (added) Box2D solver velocity iterations
    POSITION_ITERATIONS: 3, // (added) Box2D solver position iterations
    MAX_STEPS_PER_FRAME: 8, // (added) cap on physics steps per rendered frame (avoids spiral of death)
    // (added) Box2D's per-step movement limit (units). The engine needs one;
    // at 120 Hz, 4 units/step = 480 u/s, far above anything reachable, so in
    // practice there is still no maximum speed.
    MAX_TRANSLATION_PER_STEP: 4,
    // (added) Platforms whose bounds come within this distance of a stage edge
    // get a mirrored "ghost" physics body offset by ±STAGE_WIDTH.
    WRAP_GHOST_MARGIN: 4,
  },

  // ===================================================================
  // Ball
  // ===================================================================
  ball: {
    BALL_RADIUS: 1,
    /** Derived: always 2 * BALL_RADIUS (not directly tunable). */
    get BALL_DIAMETER() {
      return 2 * this.BALL_RADIUS;
    },
    BALL_MASS: 5,
    BALL_FRICTION: 0.6,
    BALL_RESTITUTION: 0.1,
    // Rolling resistance while grounded: the speed along the surface decays by
    // this fraction per second (exponential). No damping in the air.
    BALL_ROLLING_DAMPING: 0.02,
  },

  // ===================================================================
  // Movement
  // ===================================================================
  movement: {
    GROUND_ACCELERATION: 18, // input acceleration on the ground (along the surface)
    CONTROL_SPEED_CAP: 14, // input can push the ball up to this speed, never beyond
    // Pushing against the direction of motion decelerates at
    // GROUND_ACCELERATION * COUNTER_STEER_STRENGTH (x air multiplier in the air).
    COUNTER_STEER_STRENGTH: 1.3,
    AIR_CONTROL_MULTIPLIER: 0.6, // air acceleration = ground acceleration * this
    // (added) Surfaces steeper than this count as walls: no ground acceleration
    // along them and no jumping off them.
    GROUND_MAX_SLOPE_ANGLE: 70,
  },

  // ===================================================================
  // Jump
  // ===================================================================
  // A jump launches at JUMP_MAX_VELOCITY along the jump direction. Releasing
  // jump within JUMP_HOLD_TIME while still rising multiplies the remaining
  // jump velocity by JUMP_CUT_MULTIPLIER, but never below JUMP_MIN_VELOCITY.
  // So a tap = short hop at JUMP_MIN_VELOCITY, a full hold = JUMP_MAX_VELOCITY.
  jump: {
    JUMP_MIN_VELOCITY: 8,
    JUMP_MAX_VELOCITY: 16,
    JUMP_HOLD_TIME: 0.25,
    JUMP_CUT_MULTIPLIER: 0.5,
    JUMP_NORMAL_BLEND: 0.5, // 0 = straight up, 1 = along the surface normal
    COYOTE_TIME: 0.1, // jump still allowed this long after leaving the ground
    JUMP_BUFFER_TIME: 0.1, // a jump pressed this long before landing still fires
    // (added) After a jump, ground contact is ignored this long so the same
    // contact can't immediately count as "grounded" again.
    JUMP_GROUND_LOCKOUT: 0.08,
  },

  // ===================================================================
  // Death
  // ===================================================================
  // On each NEW contact, the ball's velocity relative to the surface (before
  // the collision is resolved) is projected onto the contact normal. Only that
  // head-on part counts: if it exceeds DEATH_IMPACT_SPEED the ball dies.
  // Sliding along a surface, fast falls and fast rolling never kill.
  //
  // Floors, ramps and walls (up to IMPACT_FALL_CAP_MAX_SLOPE steep) only ever
  // EASE an impact: it is the smaller of the head-on speed and the fall speed.
  // Landing on a ramp angled away from you counts for less than a flat
  // landing; hitting a ramp or wall that faces you never counts for more. So
  // the fall-speed warning (grey screen + whoosh) always predicts these deaths.
  // Ceilings (and overhangs) still use the plain head-on speed.
  death: {
    DEATH_IMPACT_SPEED: 29, // head-on (normal) impact speed that kills
    // (added) Surfaces up to this steepness (degrees) use the fall-speed cap
    // above. 90 = floors, ramps and walls; 70 = walls use the head-on rule;
    // 0 = plain head-on rule everywhere.
    IMPACT_FALL_CAP_MAX_SLOPE: 90,
    // Danger warning: when fall speed / DEATH_IMPACT_SPEED rises above this,
    // the screen starts to lose color and the whoosh sound fades in.
    DANGER_WARNING_RATIO: 0.8,
    // (added) At this fall speed / DEATH_IMPACT_SPEED the screen is fully black
    // and white and the whoosh is at full volume. Linear in between.
    DANGER_FULL_RATIO: 1.1,
    // (added) At this fall speed / lethal impact speed (1 = a flat landing
    // would kill) the rope can't be fired and Double Jump doesn't work, so a
    // fatal fall can't be saved (or used to skip a section).
    ABILITY_LOCK_RATIO: 1,
    DEATH_RESTART_DELAY: 0.6, // seconds of death feedback before restart

    // (added) Death feedback, presentation only.
    DEATH_FLASH_DURATION: 0.25, // seconds the screen flash takes to fade
    DEATH_FLASH_COLOR: 'rgba(255, 70, 70, 0.45)',
    SHATTER_PIECES: 12, // wedges the ball breaks into
    SHATTER_SPEED: 9, // base outward speed of the pieces
    SHATTER_SPEED_VARIANCE: 0.5, // each piece's speed is scaled by 1 ± this
    SHATTER_INHERIT_VELOCITY: 0.35, // fraction of the ball's sliding velocity the pieces keep
    SHATTER_SPIN: 12, // max piece spin, radians/second
  },

  // ===================================================================
  // Paths (level generation, Milestone 3)
  // ===================================================================
  paths: {
    START_PATH_COUNT: [1, 2], // random in range (inclusive)
    MAX_ACTIVE_PATHS: 6,
    PATH_WIDTH: 10,
    MIN_PATH_SEPARATION: 12,
    PATH_SNAKE_AMPLITUDE: 60, // how far (units) path guide lines snake left/right of their center
    PATH_SNAKE_FREQUENCY: 0.03,
    BRANCH_PROBABILITY: 0.15,
    MERGE_PROBABILITY: 0.08,
    CROSS_PROBABILITY: 0.1,
    MULTI_PLATFORM_CHANCE: 0.2,
    MOMENTUM_GAP_FREQUENCY: 0.15,
    // (added) Share of platform-to-platform gaps sized so a jump is REQUIRED:
    // wider than the base ball can clear by rolling off at full speed, but
    // within reach of a jump (checked per gap with the fairness estimate).
    // Other gaps come from GAP_SIZE_RANGE as usual.
    JUMP_GAP_CHANCE: 0.3,
  },

  // ===================================================================
  // Shortcuts (Milestone 3)
  // ===================================================================
  shortcuts: {
    SHORTCUT_MIN_DETOUR_RATIO: 1.8,
    SHORTCUT_CHANCE: 0.5,
    SHORTCUT_MAX_COUNT: 3,
    SHORTCUT_TINT: 'rgba(255, 168, 92, 0.22)', // subtle warm overlay on shortcut platforms
  },

  // ===================================================================
  // Difficulty profiles (Milestone 3)
  // ===================================================================
  difficulty: {
    PROFILES: {
      normal: {
        PLATFORM_DENSITY: 1.0,
        GAP_SIZE_RANGE: [3, 8],
        PLATFORM_SIZE_RANGE: [4, 14],
        LANDING_ANGLE_RANGE: [0, 25],
        DEFLECT_AWAY_CHANCE: 0.15,
        // mostly flat/irregular
        SHAPE_WEIGHTS: { irregular: 0.35, block: 0.35, hump: 0.1, wedge: 0.1, roof: 0.05, triangle: 0.05 },
        COMPOUND_COUNT_WEIGHTS: { 1: 0.5, 2: 0.35, 3: 0.15 },
        FAIRNESS_MARGIN: 0.8,
      },
      hard: {
        PLATFORM_DENSITY: 0.5,
        GAP_SIZE_RANGE: [6, 14],
        PLATFORM_SIZE_RANGE: [2, 7],
        LANDING_ANGLE_RANGE: [35, 65],
        DEFLECT_AWAY_CHANCE: 0.6,
        // mostly roof/wedge/hump
        SHAPE_WEIGHTS: { irregular: 0.05, block: 0.05, hump: 0.25, wedge: 0.3, roof: 0.3, triangle: 0.05 },
        COMPOUND_COUNT_WEIGHTS: { 1: 0.4, 2: 0.4, 3: 0.2 },
        FAIRNESS_MARGIN: 0.95,
      },
    },
    // Stage/daily: normal paths move this fraction of the way toward "hard"
    // by the bottom of the stage.
    DEPTH_DIFFICULTY_RAMP: 0.3,
  },

  // ===================================================================
  // Platform shapes (Milestone 3)
  // ===================================================================
  platforms: {
    VERTEX_COUNT_RANGE: [3, 10],
    SECONDARY_SCALE_RANGE: [0.3, 0.8],
    NOTCH_MIN_FACTOR: 1.5, // notches/gaps narrower than BALL_DIAMETER * this are filled
    SAFE_SPOT_MIN_WIDTH: 2.5,
    MIN_PATH_CLEARANCE: 3,
    // (added) The exact convex decomposition (a fallback when the fast one
    // fails) is only tried for outlines with at most this many concave corners:
    // its run time grows exponentially with them.
    EXACT_DECOMP_MAX_REFLEX: 5,
    // (added) Per-surface physics. Box2D mixes friction as sqrt(a*b) and
    // restitution as max(a, b) with the ball's values. Only "normal" exists
    // now; slippery/bouncy/conveyor come later.
    SURFACE_TYPES: {
      normal: { friction: 0.8, restitution: 0.0 },
    },
  },

  // ===================================================================
  // Generator internals (added; Milestone 3)
  // ===================================================================
  generation: {
    // Vertical drop from one platform's exit to the next platform's landing
    // surface, at PLATFORM_DENSITY 1 (divided by the profile's density, so the
    // hard profile's 0.5 doubles it). The fairness check rejects unsafe ones.
    PATH_DROP_RANGE: [4, 8],
    PLATFORM_THICKNESS_RANGE: [1.2, 2.6], // primary shape thickness below the landing surface
    PATH_EXIT_CORRIDOR_SLACK: 3, // exits may stray this far beyond the PATH_WIDTH corridor
    GUIDE_DRIFT_RATE: 0.5, // max change of a path's center x per unit of depth (branch/cross/separate)
    // Stage: the number of paths allowed grows from START_PATH_COUNT to
    // MAX_ACTIVE_PATHS over this fraction of the stage's depth ("gradually").
    PATH_GROWTH_DEPTH_FRACTION: 0.6,
    BRANCH_MIN_STEPS: 4, // a path must place this many platforms between branch events
    // Chance that a new branch (and the second starting path) snakes the
    // opposite way from its parent, so split paths spread apart instead of
    // running side by side. They come back together further down, where they
    // may cross or merge. 0 = all paths snake in parallel.
    BRANCH_MIRROR_SNAKE_CHANCE: 0.8,
    START_PLATFORM_WIDTH: 12,
    GOAL_THICKNESS: 4,
    PLACEMENT_ATTEMPTS: 18, // candidate platforms tried per step before falling back
    MOMENTUM_RUNWAY_LENGTH_RANGE: [14, 20],
    MOMENTUM_RUNWAY_ANGLE_RANGE: [12, 22],
    SHORTCUT_DROP_RANGE: [20, 90], // vertical distance between a shortcut's two ends
    SHORTCUT_MAX_STEPS: 10, // platforms a shortcut may use before it must reach its target
    SHORTCUT_MAX_ATTEMPTS: 24, // shortcut candidates actually tried per stage (generation time budget)
    SHORTCUT_CORRIDOR: 4, // shortcuts stay this close to their straight guide line
    FAIRNESS_SIM_DT: 1 / 60, // trajectory estimate time step
    FAIRNESS_SPEED_SAMPLES: 6, // exit speeds tried per transition
    MAX_BACKTRACKS: 8, // times a stuck path may remove its last platform and retry
    MAX_REGENERATIONS: 4, // whole-stage retries (with derived seeds) if validation fails
    // Assist checks (Infinite assist gaps, Milestone 6): exit speeds tried, when
    // to act (fractions of the time to reach the target's height), and when to
    // let go of the rope (seconds after attaching; sliding off is also tried).
    ASSIST_SPEED_SAMPLES: 3,
    ASSIST_ACTION_FRACTIONS: [0.3, 0.55, 0.75, 0.9],
    ASSIST_ROPE_RELEASES: [0.4, 0.8, 1.2],
  },

  // ===================================================================
  // Infinite mode (Milestones 5-6)
  // ===================================================================
  infinite: {
    INFINITE_DIFFICULTY_SCALE: 2000, // depth units; d = 1 - exp(-depth / scale)
    INFINITE_HARD_EXTRAPOLATION: 1.3, // how far past "hard" the deepest shortcuts go
    ASSIST_REQUIRED_START_DEPTH: 3000,
    ASSIST_GAP_CHANCE_START: 0.05,
    ASSIST_GAP_CHANCE_MAX: 0.3,
    MAX_FAIRNESS_MARGIN: 1.4,
    ASSIST_MIN_SOLUTIONS: 2,
    // (added) Assist gaps: the fairness they need starts at ASSIST_MIN_MARGIN at
    // ASSIST_REQUIRED_START_DEPTH and grows toward MAX_FAIRNESS_MARGIN (chance:
    // ASSIST_GAP_CHANCE_START toward _MAX) over ASSIST_RAMP_SCALE depth units.
    ASSIST_MIN_MARGIN: 1.1,
    ASSIST_RAMP_SCALE: 3000,
    // (added) Assists that may clear an assist gap (modifier or item ids; each
    // is checked at its base level: 1 stack / item level 1).
    ASSIST_TYPES: ['springLegs', 'reinforcedShell', 'airSteering', 'overdrive', 'doubleJump', 'airBrake', 'platform', 'rope'],
    // (added) Share of assist gaps that are long drops (the rest are wide gaps).
    ASSIST_DROP_SHARE: 0.5,
    // (added) Streaming: chunks are generated ahead in small time slices and
    // added to the world this many chunks below the ball.
    INFINITE_LOOKAHEAD_CHUNKS: 2,
    INFINITE_RELEASE_CHUNKS: 2, // chunks this far above the ball are removed
    INFINITE_GEN_BUDGET_MS: 4, // generation time per rendered frame (only without a Web Worker)
    // (added) If a rejected transition cuts off platforms already in the game and
    // nothing nearby can be reconnected, a path restarts from there (at most this
    // many times per chunk).
    INFINITE_MAX_REVIVES: 3,
  },

  // ===================================================================
  // Perks (Milestone 5)
  // ===================================================================
  perks: {
    PERK_FIRST_DEPTH: 100,
    PERK_DEPTH_INTERVAL: 200,
    PERK_INTERVAL_GROWTH: 1.1,
    PERK_CHOICE_COUNT: 3,
    PERK_CATEGORY_WEIGHTS: { modifier: 0.6, item: 0.25, upgrade: 0.15 },
    MODIFIER_MAX_STACK: 3,
    RARITY_WEIGHTS: { common: 1.0, rare: 0.35, ultraRare: 0.05 },
    // (added) Rarity of items (the spec gives none): weights for picking WHICH
    // item an item card offers, and its card border.
    ITEM_RARITY: { checkpoint: 'common', platform: 'common', rope: 'common' },
    MODIFIER_RARITY: {
      // Ball
      heavyweight: 'common',
      featherweight: 'common',
      grippy: 'common',
      rubberShell: 'common',
      compact: 'common',
      momentumKeeper: 'common',
      // Movement
      quickStart: 'common',
      overdrive: 'common',
      airSteering: 'common',
      strongBrakes: 'common',
      // Jump
      springLegs: 'rare',
      longCoyote: 'rare',
      rampLauncher: 'rare',
      groundPound: 'rare',
      doubleJump: 'ultraRare',
      // Death
      reinforcedShell: 'common',
      airBrake: 'common',
      dangerSense: 'common',
    },
  },

  // ===================================================================
  // Modifier values, per stack (Milestone 5)
  // ===================================================================
  modifiers: {
    HEAVYWEIGHT_MASS_MULT: 1.3,
    FEATHERWEIGHT_MASS_MULT: 0.75,
    GRIPPY_FRICTION_BONUS: 0.15,
    RUBBER_RESTITUTION_BONUS: 0.1,
    COMPACT_RADIUS_MULT: 0.85,
    MOMENTUM_KEEPER_DAMPING_MULT: 0.6,
    QUICK_START_ACCEL_MULT: 1.25,
    OVERDRIVE_CAP_MULT: 1.2,
    AIR_STEERING_BONUS: 0.15,
    STRONG_BRAKES_MULT: 1.4,
    SPRING_LEGS_MULT: 1.15,
    DOUBLE_JUMP_COUNT_PER_STACK: 1,
    DOUBLE_JUMP_VELOCITY: 12,
    LONG_COYOTE_BONUS: 0.08,
    RAMP_LAUNCHER_BLEND_BONUS: 0.15,
    RAMP_LAUNCHER_POWER_MULT: 1.2,
    RAMP_LAUNCHER_MIN_SLOPE: 8, // (added) degrees: ground at least this steep counts as a slope for Ramp Launcher
    GROUND_POUND_VELOCITY: 30,
    GROUND_POUND_COOLDOWN: 3,
    REINFORCED_SHELL_MULT: 1.15,
    AIR_BRAKE_VELOCITY_MULT: 0.5,
    AIR_BRAKE_COOLDOWN: 8,
    DANGER_SENSE_RANGE: 40,
  },

  // ===================================================================
  // Items (Milestone 6)
  // ===================================================================
  items: {
    ITEM_MAX_LEVEL: 3,
    CHECKPOINT_RESPAWNS_BY_LEVEL: [1, 2, 3],
    PLATFORM_CHARGES_BY_LEVEL: [1, 2, 3],
    PLACED_PLATFORM_WIDTH_BY_LEVEL: [4, 4.5, 5],
    PLACED_PLATFORM_THICKNESS: 0.6,
    PLACED_PLATFORM_LIFETIME: 0, // seconds; 0 = permanent
    ROPE_LENGTH: 10, // base rope length (= ROPE_LENGTH_BY_LEVEL[0])
    ROPE_LENGTH_BY_LEVEL: [10, 13, 16],
    ROPE_AIM_CONE_ANGLE: 60,
    ROPE_ATTACH_SPEED_MULT: 0.6,
    ROPE_SWING_CONTROL: 6,
    ROPE_SLIDE_SPEED: 3,
    ROPE_JUMP_VELOCITY: 14,
    ROPE_COOLDOWN: 1,
    ROPE_MISS_COOLDOWN: 0.5,
    // (added)
    ROPE_AIM_RAYS: 17, // rays cast across the aim cone to find the nearest surface
    PLACED_PLATFORM_GAP: 0.02, // the placed platform's top is this far below the ball
    CHECKPOINT_MOVABLE: true, // pressing the item key again on the ground moves the checkpoint (keeps its respawns)
    PLACED_PLATFORM_COLOR: '#4f8a7a', // placed platforms (render)
    CHECKPOINT_COLOR: '#ffd36b', // checkpoint flag (render)
    ROPE_COLOR: '#e8d9b0', // rope line (render)
  },

  // ===================================================================
  // Level editor & level format (Milestone 10)
  // ===================================================================
  editor: {
    LEVEL_FORMAT_VERSION: 1, // the level JSON format (level/format.js migrates older ones)
    EDITOR_GRID_SIZE: 1,
    EDITOR_ANGLE_SNAP: 15, // degrees
    EDITOR_UNDO_LIMIT: 200,
    EDITOR_MAX_PLATFORMS: 400,
    EDITOR_MAX_VERTICES_PER_PLATFORM: 24,
    EDITOR_MAX_STAGE_HEIGHT: 3000,
    EDITOR_AUTOSAVE_INTERVAL: 10, // seconds
    LEVEL_NAME_MAX_LENGTH: 40,
    LEVEL_DESCRIPTION_MAX_LENGTH: 300,
    LEVEL_MAX_BYTES: 200000, // (added) largest level file / share code the loader accepts
    // (added) a new level's stage width. Like the game's own STAGE_WIDTH, it is
    // not a "custom rule": only other widths get the Custom rules badge.
    EDITOR_NEW_LEVEL_STAGE_WIDTH: 60,
    // (added) Test path: after a test play the editor shows faint outlines of
    // where the ball went (H toggles), so you can see where you fell.
    TEST_TRAIL_SAMPLE_TICKS: 6, // (added) one outline every this many physics ticks (6 = 20 a second)
    TEST_TRAIL_RUNS: 4, // (added) runs shown: the last few tries (the newest brightest)
    TEST_TRAIL_MAX_POINTS: 3000, // (added) outlines kept per run
    TEST_TRAIL_FALL_MARGIN: 30, // (added) a run that falls this far below the level ends there ("fell")
  },

  // Per-level rules a creator may change ([min, max]; values outside are clamped on load).
  levelRules: {
    RULE_GRAVITY_RANGE: [10, 60],
    RULE_DEATH_IMPACT_SPEED_RANGE: [10, 60],
    // The game's own STAGE_WIDTH is always allowed too (it is 240, above this
    // range's max): the range only limits widths a creator picks.
    RULE_STAGE_WIDTH_RANGE: [30, 150],
    RULE_CONTROL_SPEED_CAP_RANGE: [6, 30],
    RULE_GROUND_ACCELERATION_RANGE: [6, 40],
    RULE_AIR_CONTROL_RANGE: [0, 1],
    RULE_JUMP_MAX_VELOCITY_RANGE: [8, 30],
    RULE_TIME_LIMIT_RANGE: [0, 600], // seconds; 0 = none
  },

  // Online level browser (Milestone 10d-e)
  online: {
    // Your Supabase project (README → Online levels). Both are public by design:
    // the key is the "publishable" (or legacy "anon") key, never the secret one.
    // Leave them blank and the game runs without online levels.
    SUPABASE_URL: 'https://xusgxaqilodmjqcqmccp.supabase.co', // (added) e.g. 'https://abcdefgh.supabase.co'
    SUPABASE_ANON_KEY: 'sb_publishable_Tfxqsd5TAzPZ1KWIv2Hglw_fbGJvWfj', // (added) 'sb_publishable_...' or the legacy anon key
    ONLINE_GOOGLE_SIGN_IN: true, // (added) show "Sign in with Google" (enable Google in Supabase first)
    RUN_CODE_MAX_LENGTH: 500000, // (added) longest input recording stored with an upload or time
    LEVEL_UPLOADS_PER_DAY: 5,
    LEVEL_BROWSER_PAGE_SIZE: 20,
    LEVEL_LEADERBOARD_SIZE: 50,
    LEVEL_REPORT_HIDE_THRESHOLD: 3,
    // Level browser filters (10e). Length = stage height; difficulty = share of plays that reach the goal.
    LEVEL_LENGTH_SHORT_MAX: 400, // (added) shorter than this = "short" (a Stage is ~600)
    LEVEL_LENGTH_LONG_MIN: 1000, // (added) this tall or more = "long"
    LEVEL_DIFFICULTY_MIN_PLAYS: 5, // (added) fewer plays than this = no difficulty yet ("new")
    LEVEL_EASY_CLEAR_RATE: 0.5, // (added) at least this share cleared = "easy"
    LEVEL_HARD_CLEAR_RATE: 0.15, // (added) less than this share cleared = "hard"
    LEVEL_SEARCH_MAX_LENGTH: 40, // (added) longest search text
    // (added) Online Daily / Infinite leaderboards (main menu > Leaderboards).
    RUN_LEADERBOARD_SIZE: 50, // (added) entries shown per board
    DAILY_POST_DAYS_LATE: 1, // (added) a Daily run can still be posted this many days after its day (UTC)
  },

  // ===================================================================
  // Parties (Milestone 8)
  // ===================================================================
  party: {
    PARTY_MAX_PLAYERS: 8,
    PARTY_CODE_LENGTH: 4,
    PARTY_COUNTDOWN: 3,
    PARTY_NETWORK_TICK_RATE: 10, // updates per second
    PARTY_INTERPOLATION_DELAY: 0.15,
    PARTY_PERK_CHOICE_TIME: 5,
    PARTY_PERK_SLOWMO_SCALE: 0.3,
    PARTY_RECONNECT_GRACE: 30,
    CHAT_ENABLED_DEFAULT: true,
    CHAT_MAX_LENGTH: 120,
    CHAT_RATE_LIMIT: 1, // messages per second
    // (added) Where the party server runs. Empty = ws://<this page's host>:PARTY_SERVER_PORT
    // when the page is served locally; set it to your deployed server (e.g.
    // 'wss://bonkers-party.onrender.com') when hosting the game.
    PARTY_SERVER_URL: 'wss://bonkers-ip26.onrender.com',
    PARTY_SERVER_PORT: 2567,
    PARTY_GHOST_ALPHA: 0.45, // (added) other players' balls: opacity
    PARTY_MAX_LEVEL_BYTES: 200000, // Milestone 10: largest custom level the host may send through the server
    PARTY_MESSAGE_OVERHEAD_BYTES: 4096, // (added) room for the message wrapping on top of that (the server's message size limit is the sum)
    // (added) Words the server masks in chat (lowercase; matched as whole words).
    CHAT_FILTER_WORDS: ['fuck', 'shit', 'bitch', 'cunt', 'asshole', 'dick', 'bastard', 'slut', 'whore', 'fag', 'retard', 'nigger', 'nigga'],
    // (added) Server-side sanity limits for position updates (no anti-cheat yet).
    PARTY_MAX_POS_RATE: 20, // updates per second accepted from one player
    PARTY_MAX_SPEED: 400, // units/second; faster = implausible
    PARTY_MAX_JUMP: 40, // units a ball may move between two updates beyond its speed (respawns excepted)
  },

  // ===================================================================
  // Main menu & player (Milestone 4)
  // ===================================================================
  player: {
    NAME_MAX_LENGTH: 16,
    DEFAULT_PLAYER_NAME: 'Player',
    // Bright colors that read well on the dark background. [0] is the default.
    BALL_COLOR_OPTIONS: [
      '#ff4d4d', // red
      '#ff9a2e', // orange
      '#ffd93b', // yellow
      '#a6f03c', // lime
      '#3ccf6e', // green
      '#2ec4b6', // teal
      '#4fd8ff', // cyan
      '#4d7cff', // blue
      '#a66bff', // purple
      '#ff6bc8', // pink
      '#f4f4f4', // white
    ],
  },

  // ===================================================================
  // Camera & UI
  // ===================================================================
  camera: {
    // Fraction of the remaining distance the camera closes per 1/60 s
    // (applied frame-rate independently).
    CAMERA_SMOOTHING: 0.1,
    CAMERA_LOOKAHEAD: 8, // max extra distance shown in the direction of fall
    CAMERA_ZOOM: 1.0,
    CAMERA_VIEW_SIZE: 32, // (added) world units visible along the shorter screen axis at zoom 1
    CAMERA_LOOKAHEAD_SPEED: 25, // (added) fall speed at which the full lookahead is reached
    CAMERA_VERTICAL_BIAS: 4, // (added) camera sits this far below the ball (shows more of what's ahead)
    CAMERA_MAP_VIEW_SIZE: 140, // (added) world units on the shorter axis in the zoomed-out map view (M)
  },
  ui: {
    TOUCH_BUTTON_SIZE: 80, // px
    TOUCH_BUTTON_OPACITY: 0.4,
    TOUCH_BUTTON_MARGIN: 18, // (added) px from the screen edge (plus safe-area insets)
    TOUCH_BUTTON_GAP: 14, // (added) px between touch buttons
    // (added) 'auto' = show on touch screens (or after the first touch),
    // 'always' = also on desktop (mouse-clickable, for testing), 'never'.
    TOUCH_CONTROLS: 'auto',
  },

  // ===================================================================
  // Audio (added; presentation only)
  // ===================================================================
  // Sound starts after the first key press / tap (browser autoplay rules).
  audio: {
    AUDIO_ENABLED: true,
    MASTER_VOLUME: 0.8, // 0..1
    // Whoosh: filtered noise that fades in above DANGER_WARNING_RATIO and is
    // at full strength at DANGER_FULL_RATIO.
    WHOOSH_VOLUME: 0.5, // volume at full strength (0..1)
    WHOOSH_FREQ_MIN: 350, // Hz, band-pass center as the whoosh starts
    WHOOSH_FREQ_MAX: 1500, // Hz, band-pass center at full strength (pitch rises with speed)
    WHOOSH_Q: 0.9, // band-pass sharpness; higher = more whistly
    WHOOSH_FLUTTER_RATE_MIN: 4, // Hz, wind flutter at the start
    WHOOSH_FLUTTER_RATE_MAX: 11, // Hz, wind flutter at full strength
    WHOOSH_FLUTTER_DEPTH: 0.35, // 0..1, how much the flutter modulates the volume
    WHOOSH_RESPONSE: 0.06, // seconds; smoothing so changes never click
    // (added) Sound effects (jump, landing, death, goal, perks, items).
    SFX_ENABLED: true,
    SFX_VOLUME: 0.6, // 0..1, on top of MASTER_VOLUME
  },

  // ===================================================================
  // Render theme (added; presentation only)
  // ===================================================================
  render: {
    BACKGROUND_TOP: '#1b1f3a',
    BACKGROUND_BOTTOM: '#0d0f1f',
    // (added) Morphing background: a new random color (seeded: same seed, same
    // colors) every BACKGROUND_COLOR_INTERVAL depth units, blending smoothly
    // from one to the next. Off = the fixed colors above.
    BACKGROUND_MORPH: true,
    BACKGROUND_COLOR_INTERVAL: 150, // depth units per color
    BACKGROUND_HUE_STEP: [60, 300], // degrees a new color's hue moves from the last one (never too similar)
    BACKGROUND_SATURATION_RANGE: [0.35, 0.65],
    BACKGROUND_LIGHTNESS_RANGE: [0.1, 0.18], // dark, so platforms stand out
    BACKGROUND_BOTTOM_DARKEN: 0.9, // the gradient's bottom: this x the color's lightness
    GRID_COLOR: 'rgba(255, 255, 255, 0.035)',
    GRID_SPACING: 10, // world units; STAGE_WIDTH should be a multiple so the wrap is seamless
    PLATFORM_FILL: '#3a4170',
    PLATFORM_TOP: '#5d68a8', // highlight on upward-facing edges
    PLATFORM_OUTLINE: '#14172e',
    OUTLINE_WIDTH: 0.12, // world units
    LABEL_COLOR: 'rgba(220, 225, 255, 0.55)',
    LABEL_SIZE: 0.9, // world units
    GOAL_COLOR_A: '#e8ecff', // goal band checker colors
    GOAL_COLOR_B: '#2a2f55',
    GOAL_EDGE_COLOR: '#7dffb0',
    GOAL_CHECKER_SIZE: 1.5, // world units
    RARITY_COLORS: { common: '#9aa3c7', rare: '#7c8cff', ultraRare: '#ffc83d' }, // perk card borders
    DANGER_SENSE_COLORS: { safe: '#7dffb0', warn: '#ffc46b', lethal: '#ff5a5a' }, // predicted landing marker
    // (added) Landing feedback (presentation only). Strength = impact / lethal impact.
    LANDING_DUST_MIN: 0.3, // landings at least this hard kick up dust
    LANDING_DUST_COUNT: 12, // dust particles for the hardest landing
    DUST_COLOR: '#c9cfee',
    CAMERA_SHAKE_MIN: 0.5, // landings at least this hard shake the camera
    CAMERA_SHAKE_MAX: 0.5, // world units, for the hardest landing (and a death)
    CAMERA_SHAKE_TIME: 0.3, // seconds to settle
  },

  // ===================================================================
  // Debug / test level (added)
  // ===================================================================
  debug: {
    DEBUG_HUD: true, // speed/velocity/grounded readout
    DEBUG_SHOW_WRAP_SEAM: false, // draw a line where the stage wraps
    DEBUG_SHOW_CONTACTS: false, // draw the ground normal under the ball
    DEBUG_SHOW_PATHS: false, // generator overlay: path guides + validated trajectories (toggle with G)
    FLIGHT_SPEED: 30, // debug flight (toggle with F): units/second in each direction
    FLIGHT_PRESSES: 5, // (added) quick F presses to turn debug flight on (one press turns it off)
    FLIGHT_PRESS_WINDOW: 1, // (added) seconds: at most this long between those presses
    DEBUG_PERK_MENU: true, // (added) P / the ✚ button: give yourself any perk (runs using it aren't recorded)
    TEST_RESPAWN_FALL_MARGIN: 25, // falling this far below the level's bottom respawns the ball
    // The hand-made test level (?level=test) is laid out for a 60-wide stage
    // (its platforms cross the wrap seam at 60), so it uses this width.
    TEST_LEVEL_STAGE_WIDTH: 60,
  },
};

/**
 * Deep snapshot of the defaults, taken at load time, so the tuning panel can
 * show what changed and reset values.
 */
export const CONFIG_DEFAULTS = deepCloneData(CONFIG);

/** Deep-clone plain config data (skips getters such as BALL_DIAMETER). */
export function deepCloneData(obj) {
  if (Array.isArray(obj)) return obj.map(deepCloneData);
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const key of Object.keys(obj)) {
      const desc = Object.getOwnPropertyDescriptor(obj, key);
      if (desc && desc.get) continue;
      out[key] = deepCloneData(obj[key]);
    }
    return out;
  }
  return obj;
}
