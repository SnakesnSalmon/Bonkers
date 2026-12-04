/**
 * "Open seed in editor" (10g): a seed's generated stage as an editable level,
 * named "Seed <seed> (edited)", with sourceSeed recorded.
 */
import { CONFIG as C } from '../config.js';
import { LevelError, stageToLevel, validateLevel } from './format.js';
import { generateStage } from './generator/stageGenerator.js';
import { dailyChunkCount } from '../modes/stageMode.js';

/** "Seed <seed> (edited)", with a long seed shortened to fit LEVEL_NAME_MAX_LENGTH. */
export function seedLevelName(seed) {
  const room = C.editor.LEVEL_NAME_MAX_LENGTH - 'Seed  (edited)'.length;
  const s = seed.length > room ? `${seed.slice(0, room - 1)}…` : seed;
  return `Seed ${s} (edited)`;
}

/**
 * Generate the stage for `seed` (daily: the Daily's shorter length) as a checked level.
 * @returns {{level: object, warnings: string[]}}
 */
export function seedLevel(seed, { daily = false } = {}) {
  const s = String(seed ?? '').trim();
  if (!s) throw new LevelError('Type a seed first.');
  const def = generateStage(s, { chunks: daily ? dailyChunkCount() : undefined });
  const { level } = stageToLevel(def, s);
  level.name = seedLevelName(s);
  return validateLevel(level);
}
