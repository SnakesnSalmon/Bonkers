/**
 * Milestone 10g: "Open seed in editor": a seed's stage as an editable level.
 * Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG as C } from '../src/config.js';
import { generateStage } from '../src/level/generator/stageGenerator.js';
import { LevelError, parseLevel, stageToLevel } from '../src/level/format.js';
import { dailyChunkCount } from '../src/modes/stageMode.js';
import { seedLevel, seedLevelName } from '../src/level/seedLevel.js';

const strip = (level) => ({ ...level, name: '' });

test('a seed opens as its own stage, named "Seed <seed> (edited)", with sourceSeed', () => {
  const { level, warnings } = seedLevel(' 4242 ');
  assert.deepEqual(warnings, []);
  assert.equal(level.name, 'Seed 4242 (edited)');
  assert.equal(level.sourceSeed, '4242');
  const { level: stage } = stageToLevel(generateStage('4242'), '4242');
  assert.deepEqual(strip(level), strip(stage), 'the same stage Stage mode plays');
  // What the editor keeps (and shares) loads back unchanged.
  const { level: back, warnings: w2 } = parseLevel(JSON.stringify(level));
  assert.deepEqual(w2, []);
  assert.deepEqual(back, level);
});

test("daily: the Daily's shorter length", () => {
  const seed = 'daily-2026-12-04';
  const { level } = seedLevel(seed, { daily: true });
  const { level: stage } = stageToLevel(generateStage(seed, { chunks: dailyChunkCount() }), seed);
  assert.deepEqual(strip(level), strip(stage));
  assert.ok(level.stageHeight <= C.editor.EDITOR_MAX_STAGE_HEIGHT);
});

test('names fit LEVEL_NAME_MAX_LENGTH; an empty seed is an error', () => {
  const long = 'x'.repeat(32);
  const name = seedLevelName(long);
  assert.ok(name.length <= C.editor.LEVEL_NAME_MAX_LENGTH, name);
  assert.match(name, /^Seed x+… \(edited\)$/);
  assert.equal(seedLevelName('abc'), 'Seed abc (edited)');
  assert.throws(() => seedLevel('   '), LevelError);
});
