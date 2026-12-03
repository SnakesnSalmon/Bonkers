/**
 * Per-level rules in play (Milestone 10c): a custom level's rules (format.js
 * RULES, already clamped by the loader) replace the matching game settings
 * while the level is played. Rules the creator didn't set keep the game's
 * values. applyLevelRules() returns a function that puts everything back.
 *
 * startingItem / startingModifiers / timeLimit are handled by LevelMode.
 */
import { CONFIG as C } from '../config.js';

/** rule -> [config section, key] */
const TARGETS = {
  gravity: ['world', 'GRAVITY'],
  deathImpactSpeed: ['death', 'DEATH_IMPACT_SPEED'],
  wrapAround: ['world', 'WRAP_AROUND'],
  controlSpeedCap: ['movement', 'CONTROL_SPEED_CAP'],
  groundAcceleration: ['movement', 'GROUND_ACCELERATION'],
  airControlMultiplier: ['movement', 'AIR_CONTROL_MULTIPLIER'],
  jumpMaxVelocity: ['jump', 'JUMP_MAX_VELOCITY'],
};

/** @returns {() => void} restore */
export function applyLevelRules(level) {
  const saved = [];
  const set = (section, key, value) => {
    saved.push([section, key, C[section][key]]);
    C[section][key] = value;
  };
  set('world', 'STAGE_WIDTH', level.stageWidth);
  const rules = level.rules ?? {};
  for (const [rule, [section, key]] of Object.entries(TARGETS)) {
    if (rule in rules) set(section, key, rules[rule]);
  }
  // A weaker max jump than the minimum hop: the hop shrinks with it.
  if (C.jump.JUMP_MIN_VELOCITY > C.jump.JUMP_MAX_VELOCITY) set('jump', 'JUMP_MIN_VELOCITY', C.jump.JUMP_MAX_VELOCITY);
  return () => {
    for (const [section, key, value] of saved.reverse()) C[section][key] = value;
  };
}
