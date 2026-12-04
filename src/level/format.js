/**
 * The level format (Milestone 10): one versioned JSON shape for every level:
 * generated stages, hand-made levels, the editor, sharing and parties.
 *
 *   {
 *     formatVersion: 1,
 *     id?: string,                 (set when uploaded)
 *     name, author, description,
 *     rules: { ...see RULES },     (only what the creator changed)
 *     stageWidth, stageHeight,     (stageHeight = how deep the goal is)
 *     start: { x, y },             (ball center at the start)
 *     goal: { x, y, width },       (goal surface: top-left at (x, y))
 *     platforms: [ { points: [[x, y], ...], surfaceType, kind? } ],
 *     sourceSeed?: string          (made by editing a generated stage)
 *   }
 *
 * Polygons are plain outlines; they are split into convex physics parts when
 * the level loads. `kind` is a looks-only hint ('shortcut' tints a platform).
 *
 * Levels come from other players, so nothing is trusted: parseLevel() checks
 * size, types, number ranges, vertex counts and polygon sanity, clamps rules
 * into their ranges, and rejects a bad file with a clear message (LevelError).
 * migrateLevel() upgrades older formatVersions first, so old levels keep working.
 */
import { CONFIG as C } from '../config.js';
import { Platform } from '../platforms/platform.js';
import { decompose } from '../platforms/compound.js';
import { isSimplePolygon, polygonArea } from './generator/geometry.js';
import { MODIFIER_BY_ID } from '../modifiers/definitions.js';
import { ITEM_BY_ID } from '../items/definitions.js';

export class LevelError extends Error {}

const E = () => C.editor;
const R = () => C.levelRules;

/** Looks-only platform kinds a level may use. */
export const LEVEL_KINDS = ['normal', 'start', 'side', 'runway', 'shortcut'];
const KINDS = LEVEL_KINDS;

/**
 * Per-level rules: key -> how to read and clamp it, and the game's default.
 * (The stage width is the level's own stageWidth; wrapAround is a rule.)
 */
export const RULES = {
  gravity: { label: 'Gravity', range: () => R().RULE_GRAVITY_RANGE, base: () => C.world.GRAVITY },
  deathImpactSpeed: { label: 'Lethal impact speed', range: () => R().RULE_DEATH_IMPACT_SPEED_RANGE, base: () => C.death.DEATH_IMPACT_SPEED },
  wrapAround: { label: 'Wrap-around', bool: true, base: () => true },
  controlSpeedCap: { label: 'Control speed cap', range: () => R().RULE_CONTROL_SPEED_CAP_RANGE, base: () => C.movement.CONTROL_SPEED_CAP },
  groundAcceleration: { label: 'Ground acceleration', range: () => R().RULE_GROUND_ACCELERATION_RANGE, base: () => C.movement.GROUND_ACCELERATION },
  airControlMultiplier: { label: 'Air control', range: () => R().RULE_AIR_CONTROL_RANGE, base: () => C.movement.AIR_CONTROL_MULTIPLIER },
  jumpMaxVelocity: { label: 'Jump strength', range: () => R().RULE_JUMP_MAX_VELOCITY_RANGE, base: () => C.jump.JUMP_MAX_VELOCITY },
  timeLimit: { label: 'Time limit', range: () => R().RULE_TIME_LIMIT_RANGE, base: () => 0 },
  startingItem: { label: 'Starting item', base: () => null },
  startingModifiers: { label: 'Starting modifiers', base: () => [] },
};

const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** Text from a player: a string, control characters removed, trimmed, capped. */
function cleanText(v, max) {
  if (typeof v !== 'string') return '';
  return v
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, max);
}

/** The stage widths a level may use: the creator range, plus the game's own width. */
export function stageWidthOk(w) {
  return isNum(w) && ((w >= R().RULE_STAGE_WIDTH_RANGE[0] && w <= R().RULE_STAGE_WIDTH_RANGE[1]) || w === C.world.STAGE_WIDTH);
}

/** Clamp a stage width into what's allowed (the game's width is always fine). */
export function clampStageWidth(w) {
  if (!isNum(w)) return C.world.STAGE_WIDTH;
  return stageWidthOk(w) ? w : clamp(w, R().RULE_STAGE_WIDTH_RANGE);
}

/**
 * Rules: known keys only, numbers clamped into their ranges, items/modifiers
 * checked against the real lists. Unknown or broken entries are dropped
 * (with a warning). Values equal to the game's default are dropped too.
 */
export function sanitizeRules(raw, warnings = []) {
  const out = {};
  if (raw === undefined || raw === null) return out;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    warnings.push('rules ignored (not an object)');
    return out;
  }
  for (const [key, value] of Object.entries(raw)) {
    const rule = RULES[key];
    if (!rule) {
      warnings.push(`unknown rule "${key}" ignored`);
      continue;
    }
    if (rule.bool) {
      if (typeof value === 'boolean') out[key] = value;
      else warnings.push(`rule ${key}: not true/false, ignored`);
    } else if (rule.range) {
      if (!isNum(value)) {
        warnings.push(`rule ${key}: not a number, ignored`);
        continue;
      }
      const v = clamp(value, rule.range());
      if (v !== value) warnings.push(`rule ${key}: ${value} clamped to ${v}`);
      out[key] = v;
    } else if (key === 'startingItem') {
      if (value === null) continue;
      const def = ITEM_BY_ID[value?.id];
      if (!def) {
        warnings.push('startingItem: unknown item, ignored');
        continue;
      }
      const level = isNum(value.level) ? clamp(Math.round(value.level), [1, C.items.ITEM_MAX_LEVEL]) : 1;
      out.startingItem = { id: def.id, level };
    } else if (key === 'startingModifiers') {
      if (!Array.isArray(value)) {
        warnings.push('startingModifiers: not a list, ignored');
        continue;
      }
      const seen = new Map();
      for (const m of value.slice(0, 64)) {
        const def = MODIFIER_BY_ID[m?.id];
        if (!def) {
          warnings.push('startingModifiers: unknown modifier ignored');
          continue;
        }
        const stacks = isNum(m.stacks) ? clamp(Math.round(m.stacks), [1, C.perks.MODIFIER_MAX_STACK]) : 1;
        seen.set(def.id, Math.min(C.perks.MODIFIER_MAX_STACK, (seen.get(def.id) ?? 0) + stacks));
      }
      if (seen.size) out.startingModifiers = [...seen].map(([id, stacks]) => ({ id, stacks }));
    }
  }
  // Defaults aren't "custom rules".
  for (const key of Object.keys(out)) {
    const base = RULES[key].base();
    if (JSON.stringify(out[key]) === JSON.stringify(base)) delete out[key];
  }
  return out;
}

/** Stage widths that are not a custom rule: the game's own and a new level's. */
export const plainStageWidth = (w) => w === C.world.STAGE_WIDTH || w === E().EDITOR_NEW_LEVEL_STAGE_WIDTH;

/** The rules (and stage width) a level changes from the defaults: [{key, label, value}]. */
export function changedRules(level) {
  const list = Object.entries(level.rules ?? {}).map(([key, value]) => ({ key, label: RULES[key]?.label ?? key, value }));
  if (!plainStageWidth(level.stageWidth)) list.unshift({ key: 'stageWidth', label: 'Stage width', value: level.stageWidth });
  return list;
}

/**
 * Upgrade an older level to the current formatVersion (one step per version,
 * so every old level keeps working). Version 1 is the first: nothing to do yet.
 */
export function migrateLevel(raw) {
  if (!raw || typeof raw !== 'object') throw new LevelError('Not a level (expected a JSON object).');
  let level = raw;
  const version = level.formatVersion;
  if (!Number.isInteger(version) || version < 1) throw new LevelError('Not a level: missing formatVersion.');
  if (version > E().LEVEL_FORMAT_VERSION) throw new LevelError(`This level was made with a newer version of Bonkers (format ${version}). Update the game to play it.`);
  // Future: if (level.formatVersion === 1) level = { ...level, formatVersion: 2, ... };
  return level;
}

/**
 * Check and clean a level (already migrated). Returns the sanitized level and
 * any warnings; throws LevelError with a clear message if it can't be used.
 * @returns {{level: object, warnings: string[]}}
 */
export function validateLevel(raw) {
  const warnings = [];
  const fail = (msg) => {
    throw new LevelError(msg);
  };
  const level = {
    formatVersion: E().LEVEL_FORMAT_VERSION,
    name: cleanText(raw.name, E().LEVEL_NAME_MAX_LENGTH) || 'Untitled level',
    author: cleanText(raw.author, C.player.NAME_MAX_LENGTH),
    description: cleanText(raw.description, E().LEVEL_DESCRIPTION_MAX_LENGTH),
  };
  if (typeof raw.id === 'string' && raw.id.length <= 64) level.id = raw.id;
  if (typeof raw.sourceSeed === 'string' || isNum(raw.sourceSeed)) level.sourceSeed = String(raw.sourceSeed).slice(0, 32);
  level.rules = sanitizeRules(raw.rules, warnings);

  // Stage size.
  if (raw.stageWidth !== undefined && !isNum(raw.stageWidth)) fail('stageWidth must be a number.');
  level.stageWidth = clampStageWidth(raw.stageWidth ?? C.world.STAGE_WIDTH);
  if (raw.stageWidth !== undefined && level.stageWidth !== raw.stageWidth) warnings.push(`stageWidth clamped to ${level.stageWidth}`);
  if (!isNum(raw.stageHeight) || raw.stageHeight <= 0) fail('stageHeight must be a positive number.');
  if (raw.stageHeight > E().EDITOR_MAX_STAGE_HEIGHT) fail(`The level is too tall (stageHeight ${raw.stageHeight}, max ${E().EDITOR_MAX_STAGE_HEIGHT}).`);
  level.stageHeight = raw.stageHeight;
  const W = level.stageWidth;
  const inX = (x) => x >= -W && x <= 2 * W;
  const inY = (y) => y <= 100 && y >= -level.stageHeight - 100;

  // Start and goal.
  const s = raw.start;
  if (!s || !isNum(s.x) || !isNum(s.y)) fail('The level needs a start point (start: {x, y}).');
  if (!inX(s.x) || !inY(s.y)) fail('The start point is outside the stage.');
  level.start = { x: s.x, y: s.y };
  const g = raw.goal;
  if (!g || !isNum(g.x) || !isNum(g.y) || !isNum(g.width)) fail('The level needs a goal (goal: {x, y, width}).');
  if (g.width <= 0 || g.width > W) fail(`The goal must be between 0 and ${W} wide.`);
  if (!inX(g.x) || !inY(g.y)) fail('The goal is outside the stage.');
  level.goal = { x: g.x, y: g.y, width: g.width };

  // Platforms.
  if (!Array.isArray(raw.platforms)) fail('platforms must be a list.');
  if (raw.platforms.length > E().EDITOR_MAX_PLATFORMS) fail(`Too many platforms (${raw.platforms.length}, max ${E().EDITOR_MAX_PLATFORMS}).`);
  const surfaces = Object.keys(C.platforms.SURFACE_TYPES);
  level.platforms = raw.platforms.map((p, i) => {
    const pts = p?.points;
    const where = `Platform ${i + 1}`;
    if (!Array.isArray(pts) || pts.length < 3) fail(`${where} needs at least 3 corners.`);
    if (pts.length > E().EDITOR_MAX_VERTICES_PER_PLATFORM) fail(`${where} has too many corners (${pts.length}, max ${E().EDITOR_MAX_VERTICES_PER_PLATFORM}).`);
    const points = pts.map((pt) => {
      if (!Array.isArray(pt) || !isNum(pt[0]) || !isNum(pt[1])) fail(`${where} has a corner that isn't [x, y] numbers.`);
      if (!inX(pt[0]) || !inY(pt[1])) fail(`${where} is outside the stage.`);
      return [pt[0], pt[1]];
    });
    if (Math.abs(polygonArea(points)) < 0.01) fail(`${where} has no area.`);
    if (!isSimplePolygon(points)) fail(`${where} crosses itself.`);
    let surfaceType = p.surfaceType ?? 'normal';
    if (!surfaces.includes(surfaceType)) {
      warnings.push(`${where}: unknown surface "${surfaceType}", using normal`);
      surfaceType = 'normal';
    }
    const out = { points, surfaceType };
    if (p.kind !== undefined && p.kind !== 'normal') {
      if (KINDS.includes(p.kind)) out.kind = p.kind;
      else warnings.push(`${where}: unknown kind "${p.kind}" ignored`);
    }
    return out;
  });
  return { level, warnings };
}

/**
 * Text (a .json file, a decoded share code) or an object -> a checked,
 * migrated level. Throws LevelError with a message for the player.
 * @returns {{level: object, warnings: string[]}}
 */
export function parseLevel(input) {
  let raw = input;
  if (typeof input === 'string') {
    if (input.length > E().LEVEL_MAX_BYTES) throw new LevelError(`The level is too big (${Math.round(input.length / 1000)} kB, max ${Math.round(E().LEVEL_MAX_BYTES / 1000)} kB).`);
    try {
      raw = JSON.parse(input);
    } catch {
      throw new LevelError("That isn't a level file (it isn't valid JSON).");
    }
  }
  return validateLevel(migrateLevel(raw));
}

/**
 * A checked level -> what Game.loadLevel takes: Platform objects (convex
 * parts made here), the goal platform, spawn, depth and rules.
 * @param {object} level  from parseLevel() / stageToLevel()
 * @param {{parts?: number[][][][]}} [opts]  parts: convex parts per platform, when the
 *   level was just generated in this page (the generator's own split; files never carry them)
 */
export function loadLevel(level, opts = {}) {
  const platforms = level.platforms.map((p, i) => {
    const parts = opts.parts?.[i] ?? decompose(p.points);
    if (!parts) throw new LevelError(`Platform ${i + 1} has a shape the physics can't use.`);
    return new Platform({ outline: p.points, parts, surfaceType: p.surfaceType, kind: p.kind ?? 'normal', shortcut: p.kind === 'shortcut' });
  });
  // The goal: a band GOAL_THICKNESS deep under its top edge.
  const { x, y, width } = level.goal;
  const t = C.generation.GOAL_THICKNESS;
  const outline = [
    [x, y - t],
    [x + width, y - t],
    [x + width, y],
    [x, y],
  ];
  platforms.push(new Platform({ outline, parts: [outline], kind: 'goal' }));
  return {
    name: level.name,
    platforms,
    spawn: { ...level.start },
    labels: [],
    goalY: y,
    stageWidth: level.stageWidth,
    rules: level.rules,
    level,
  };
}

/**
 * A generated stage (generateStage output) -> the level format, plus the
 * generator's convex parts (so it loads exactly as generated).
 * @returns {{level: object, parts: number[][][][]}}
 */
export function stageToLevel(def, seed) {
  const plats = def.platforms.filter((p) => p.kind !== 'goal');
  const goal = def.platforms.find((p) => p.kind === 'goal');
  const level = {
    formatVersion: E().LEVEL_FORMAT_VERSION,
    name: `Stage ${seed}`,
    author: '',
    description: '',
    rules: {},
    stageWidth: C.world.STAGE_WIDTH,
    stageHeight: -def.goalY,
    start: { ...def.spawn },
    goal: { x: goal.bounds.minX, y: goal.bounds.maxY, width: goal.bounds.maxX - goal.bounds.minX },
    platforms: plats.map((p) => {
      const out = { points: p.outline.map(([x, y]) => [x, y]), surfaceType: p.surfaceType };
      const kind = p.shortcut ? 'shortcut' : p.kind;
      if (kind && kind !== 'normal') out.kind = kind;
      return out;
    }),
    sourceSeed: String(seed),
  };
  return { level, parts: plats.map((p) => p.parts) };
}
