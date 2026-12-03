MILESTONE 10: LEVEL EDITOR, ONLINE LEVEL BROWSER & CUSTOM LEVEL RACING

This adds to the existing, already published game "Bonkers". Before changing
anything, read the existing codebase and game-prompt.md (or GAME_SPEC.md) and
reuse the existing physics, platform, rendering, party, and config code. Don't
rewrite systems that already work. All new tunable values go in config.js, like
everything else (see CONFIG at the end).

Work in the sub-steps listed under STEPS. Stop after each one so I can test it.
Tell me before any change that could break the live game, player saves, or the
party server.

=====================================================================
1. LEVEL DATA FORMAT
=====================================================================
- Define one versioned JSON level format used by everything: hand-made levels,
  generated stages, the editor, sharing, and parties.
  {
    formatVersion, id (when uploaded), name, author, description,
    rules: { ... see PER-LEVEL RULES ... },
    stageWidth, stageHeight,
    start: { x, y },
    goal: { x, y, width },
    platforms: [ { points: [[x,y], ...], surfaceType } ],
    sourceSeed (optional; set when the level was made by editing a seed)
  }
- Refactor if needed so the seeded generator outputs this same format, and the
  game loads any level through one loader. Generated stages must play exactly the
  same as before (same seed = same stage); verify this with a few seeds.
- The loader validates and sanitizes everything (types, number ranges, vertex
  counts, max sizes) and rejects bad files with a clear message. Never trust
  level files, since they come from other players.
- Store polygons as plain outlines; convex decomposition happens at load time.
- Include a migration step keyed on formatVersion, so old levels keep working
  when the format changes later.

=====================================================================
2. PER-LEVEL RULES
=====================================================================
Creators can override these per level. Each has a min/max range in config, and
values outside the range are clamped on load:
- gravity
- deathImpactSpeed
- stageWidth and wrapAround (on/off; off = solid side walls)
- controlSpeedCap, groundAcceleration, airControlMultiplier
- jumpMaxVelocity
- startingItem (none / checkpoint / placeable platform / rope) and its level
- startingModifiers (list, with stack counts, from the existing modifier list)
- timeLimit (optional; 0 = none)
Rules not set by the creator use the game's defaults. The level browser and
lobby show a "Custom rules" badge, with the list of changed rules shown on hover
or tap.

=====================================================================
3. EDITOR
=====================================================================
Built for mouse and keyboard first (touch support comes later; on phones, show
"the editor works best on a computer" but still allow testing and browsing).

Core tools
- Pan (middle mouse / space + drag) and zoom (wheel). The view shows the stage
  bounds and the wrap-around edges (with a faint preview of the wrapped side).
- Platform tools:
  - Draw polygon: click to place corners, close the shape by clicking the first
    corner or pressing Enter.
  - Preset shapes: the same primitives the generator uses (block, wedge, hump,
    roof, irregular), placed with one click and then reshaped.
  - Select, move, rotate, scale, delete; multi-select with a box or shift-click.
  - Vertex edit: drag corners, add a corner on an edge (double-click), delete a
    corner.
  - Combine: merge overlapping selected platforms into one shape (the same union
    + cleanup as the generator).
- Start point and goal placement (exactly one of each).
- Surface type selector per platform (only "normal" exists now; the UI should
  list whatever surface types exist, so new ones show up automatically).
- Snap to grid (toggle, EDITOR_GRID_SIZE), and angle snap when rotating
  (EDITOR_ANGLE_SNAP).
- Undo/redo (Ctrl+Z / Ctrl+Y, at least EDITOR_UNDO_LIMIT steps), copy/paste,
  duplicate.
- Rules panel to edit the per-level rules.
- Live geometry warnings: self-intersecting shapes, notches narrower than the
  ball (NOTCH_MIN_FACTOR), platforms outside the stage, too many vertices.
  Invalid shapes are highlighted and block publishing.

Test play
- A Play button tests the level instantly from the start, and Shift+Play tests
  from the cursor position. Esc returns to the editor exactly where you were.
- Show impact speed debugging in test mode (optional toggle): the impact speed
  of each landing, colored safe/lethal.

Saving & limits
- Autosave the current level to the device (localStorage/IndexedDB, wrapped in
  try/catch), plus a "My levels" list for local drafts.
- Export/import as a share code and as a .json file. Share codes are the level
  JSON compressed with lz-string. Also support links like
  ?level=<code> (short levels) or ?levelId=<id> (uploaded levels).
- Limits (config): EDITOR_MAX_PLATFORMS, EDITOR_MAX_VERTICES_PER_PLATFORM,
  EDITOR_MAX_STAGE_HEIGHT, LEVEL_NAME_MAX_LENGTH, LEVEL_DESCRIPTION_MAX_LENGTH.

Edit a seed (optional; do this last, it can be skipped)
- "Open seed in editor": generate the stage for a seed and load it as an
  editable level, with sourceSeed recorded and the name "Seed <seed> (edited)".

=====================================================================
4. ONLINE LEVEL BROWSER
=====================================================================
Backend
- Use Supabase (free tier: Postgres database + auth). If the existing party
  server already has a database that fits better, explain the trade-off and ask
  me before choosing.
- Tables: levels (id, author_id, author_name, name, description, level_json,
  format_version, rules_changed flag, created_at, updated_at, plays, clears,
  likes, best_time, best_time_player, status), likes, level_times
  (leaderboard per level), reports.
- Use Row Level Security: anyone can read published levels; only signed-in users
  can upload, and only the author can edit or delete their own levels; likes and
  reports are one per user per level.
- Keep secret keys out of the client. Only the public anon key goes in the game.

Accounts
- Browsing and playing levels need no account.
- Uploading, liking, reporting, and posting times need sign-in (Supabase Auth;
  email magic link to start, Google sign-in optional). The display name comes
  from the main menu name.

Publishing rules
- Before uploading, the creator must finish their own level in test play with
  the current rules (proves it's beatable). Store the creator's clear time and
  input recording with the upload, for later verification.
- Run the same loader validation on upload (client side), and again with a
  database function or edge function on the server, so bad data can't be
  uploaded directly.
- Rate limit uploads (LEVEL_UPLOADS_PER_DAY per user).
- Run level names, descriptions, and author names through the same word filter
  as chat.

Browser screen (main menu > Levels)
- Tabs: Popular, New, Top rated, My levels, Liked.
- Search by name or author; filters: custom rules yes/no, length, difficulty
  (from clear rate).
- Level cards: name, author, likes, plays, clear rate, best time, custom rules
  badge, and a small preview image rendered from the level data (no uploaded
  images).
- Level page: play, like, report, per-level leaderboard (top LEVEL_LEADERBOARD_SIZE
  times), copy share link, "Race with friends" (creates a party with this level).
- Pagination (LEVEL_BROWSER_PAGE_SIZE per page).

Moderation
- Report button with reasons (offensive name/content, broken/impossible,
  spam). A level with LEVEL_REPORT_HIDE_THRESHOLD reports from different users is
  hidden automatically until reviewed.
- Give me a simple way to review reports and hide/unhide/delete levels (a
  protected admin page or SQL instructions), with an admin role in the database.

Leaderboards per level
- Times are posted only by signed-in users, along with the input recording.
- If a level is edited after publishing, its version number goes up and old
  times are kept separately (the leaderboard shows the current version).

=====================================================================
5. RACING ON CUSTOM LEVELS (parties)
=====================================================================
- In the party lobby, the host can choose: seed, daily, infinite (as now), or a
  custom level (from the browser, My levels, or a pasted share code).
- The server sends each player the level (or its id, so they download it). Every
  client checks a hash of the level JSON, so everyone plays exactly the same
  version; a mismatch re-downloads.
- Custom rules apply to everyone in the race, and the lobby shows them.
- Custom levels from local drafts (not uploaded) can be raced too: the host's
  client sends the level data through the party server (respect
  PARTY_MAX_LEVEL_BYTES).
- Results screen offers "Rematch" and "Next level" (host picks another).

=====================================================================
STEPS (stop after each one)
=====================================================================
10a. Level data format, loader with validation, and the generator refactor (no
     visible changes; generated stages play the same as before).
10b. Editor core: pan/zoom, platforms, vertex edit, start/goal, snapping,
     undo/redo, geometry warnings.
10c. Test play, per-level rules panel, local saves, share codes/links,
     .json import/export.
10d. Supabase setup (explain each step I need to do in the Supabase dashboard),
     accounts, publishing rules, uploading.
10e. Level browser, level pages, likes, per-level leaderboards, moderation and
     admin tools.
10f. Custom level racing in parties.
10g. (Optional) Open seed in editor.

=====================================================================
CONFIG (add all of these to config.js)
=====================================================================
Editor
- EDITOR_GRID_SIZE = 1
- EDITOR_ANGLE_SNAP = 15 (degrees)
- EDITOR_UNDO_LIMIT = 200
- EDITOR_MAX_PLATFORMS = 400
- EDITOR_MAX_VERTICES_PER_PLATFORM = 24
- EDITOR_MAX_STAGE_HEIGHT = 3000
- EDITOR_AUTOSAVE_INTERVAL = 10 (seconds)
- LEVEL_NAME_MAX_LENGTH = 40
- LEVEL_DESCRIPTION_MAX_LENGTH = 300
- LEVEL_FORMAT_VERSION = 1

Per-level rule ranges ([min, max])
- RULE_GRAVITY_RANGE = [10, 60]
- RULE_DEATH_IMPACT_SPEED_RANGE = [10, 60]
- RULE_STAGE_WIDTH_RANGE = [30, 150]
- RULE_CONTROL_SPEED_CAP_RANGE = [6, 30]
- RULE_GROUND_ACCELERATION_RANGE = [6, 40]
- RULE_AIR_CONTROL_RANGE = [0, 1]
- RULE_JUMP_MAX_VELOCITY_RANGE = [8, 30]
- RULE_TIME_LIMIT_RANGE = [0, 600] (seconds; 0 = none)

Online
- LEVEL_UPLOADS_PER_DAY = 5
- LEVEL_BROWSER_PAGE_SIZE = 20
- LEVEL_LEADERBOARD_SIZE = 50
- LEVEL_REPORT_HIDE_THRESHOLD = 3
- PARTY_MAX_LEVEL_BYTES = 200000
