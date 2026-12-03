/**
 * Milestone 10a: the level format, its validating loader, and generated
 * stages going through it unchanged.
 * Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG as C } from '../src/config.js';
import { Game } from '../src/core/game.js';
import { emptyFrame } from '../src/input/input.js';
import { generateStage } from '../src/level/generator/stageGenerator.js';
import { LevelError, changedRules, loadLevel, parseLevel, stageToLevel } from '../src/level/format.js';
import { StageMode } from '../src/modes/stageMode.js';

const SEEDS = ['lf-1', 'lf-2', 'hello', '42'];

/** A game straight from the generator's own platforms (how Stage mode loaded before 10a). */
function oldGame(seed) {
  const def = generateStage(seed);
  return new Game({
    name: 'stage',
    setup(game) {
      game.loadLevel(def);
      game.spawnPlayer();
    },
    tick() {},
    restart(game) {
      game.resetWorld();
    },
    afterDeath(game) {
      this.restart(game);
    },
  });
}

const script = (i) => ({ ...emptyFrame(), right: i % 400 < 300, left: i % 400 > 340, jump: i % 97 < 15 });
function play(game, ticks) {
  for (let i = 0; i < ticks; i++) game.tick(script(i), new Set());
  const b = game.player.body;
  const p = b.getPosition();
  const v = b.getLinearVelocity();
  return [p.x, p.y, v.x, v.y, b.getAngle(), b.getAngularVelocity(), game.deaths];
}
const shape = (pf) => ({ outline: pf.outline, parts: pf.parts, kind: pf.kind, shortcut: pf.shortcut, surfaceType: pf.surfaceType });

test('generated stages load through the level format unchanged (same seed = same stage)', () => {
  for (const seed of SEEDS) {
    const before = oldGame(seed);
    const after = new Game(new StageMode(seed));
    const a = before.level.platforms.map(shape);
    const b = after.level.platforms.map(shape);
    assert.equal(b.length, a.length, `${seed}: same number of platforms`);
    assert.deepEqual(b, a, `${seed}: identical platforms, parts and order`);
    assert.deepEqual(after.level.spawn, before.level.spawn, `${seed}: same start`);
    assert.deepEqual(play(after, 2400), play(before, 2400), `${seed}: a scripted run ends bit-identical`);
  }
});

test('a generated stage survives a JSON round trip and validates cleanly', () => {
  const def = generateStage('lf-json');
  const { level } = stageToLevel(def, 'lf-json');
  const text = JSON.stringify(level);
  const { level: back, warnings } = parseLevel(text);
  assert.deepEqual(warnings, []);
  assert.deepEqual(back, level, 'nothing lost or changed');
  const loaded = loadLevel(back); // split into parts at load time (files carry outlines only)
  assert.equal(loaded.platforms.length, def.platforms.length);
  assert.ok(loaded.platforms.every((p) => p.parts.length >= 1));
  assert.deepEqual(changedRules(back), [], 'no custom rules');
});

/** A small valid level to break in different ways. */
const base = () => ({
  formatVersion: 1,
  name: 'Test',
  stageWidth: C.world.STAGE_WIDTH,
  stageHeight: 100,
  start: { x: 10, y: 2 },
  goal: { x: 0, y: -100, width: 50 },
  platforms: [{ points: [[0, 0], [20, 0], [20, -2], [0, -2]], surfaceType: 'normal' }],
});
const rejects = (lv, re) => assert.throws(() => parseLevel(lv), (e) => e instanceof LevelError && re.test(e.message), String(re));

test('bad level files are rejected with a clear message', () => {
  rejects('{nope', /isn't valid JSON/);
  rejects('x'.repeat(C.editor.LEVEL_MAX_BYTES + 1), /too big/);
  rejects({ ...base(), formatVersion: 99 }, /newer version/);
  rejects({ ...base(), formatVersion: undefined }, /formatVersion/);
  rejects({ ...base(), start: undefined }, /start point/);
  rejects({ ...base(), goal: { x: 0, y: -100, width: -5 } }, /goal must be/);
  rejects({ ...base(), stageHeight: C.editor.EDITOR_MAX_STAGE_HEIGHT + 1 }, /too tall/);
  rejects({ ...base(), platforms: [{ points: [[0, 0], [1, 1]] }] }, /at least 3 corners/);
  rejects({ ...base(), platforms: [{ points: [[0, 0], [10, 10], [10, 0], [0, 6]] }] }, /crosses itself/);
  rejects({ ...base(), platforms: [{ points: [[0, 0], ['a', 1], [1, 0]] }] }, /\[x, y\] numbers/);
  rejects({ ...base(), platforms: [{ points: [[0, 0], [1e9, 0], [0, -1]] }] }, /outside the stage/);
  const many = Array.from({ length: C.editor.EDITOR_MAX_VERTICES_PER_PLATFORM + 1 }, (_, i) => [Math.cos(i) * 5 + 20, Math.sin(i) * 5 - 20]);
  rejects({ ...base(), platforms: [{ points: many }] }, /too many corners/);
  rejects({ ...base(), platforms: Array.from({ length: C.editor.EDITOR_MAX_PLATFORMS + 1 }, () => base().platforms[0]) }, /Too many platforms/);
});

test('rules are clamped into their ranges; unknown things are dropped; texts are cleaned', () => {
  const { level, warnings } = parseLevel({
    ...base(),
    name: '  My\u0007 level  ' + 'x'.repeat(100),
    stageWidth: 999,
    rules: {
      gravity: 1000,
      jumpMaxVelocity: 20,
      wrapAround: false,
      teleport: true,
      startingItem: { id: 'rope', level: 9 },
      startingModifiers: [{ id: 'doubleJump', stacks: 7 }, { id: 'nope', stacks: 1 }],
      deathImpactSpeed: C.death.DEATH_IMPACT_SPEED, // the default: not a custom rule
    },
    platforms: [{ ...base().platforms[0], surfaceType: 'lava' }],
  });
  assert.equal(level.name.length, C.editor.LEVEL_NAME_MAX_LENGTH);
  assert.ok(!level.name.includes('\u0007'));
  assert.equal(level.stageWidth, C.levelRules.RULE_STAGE_WIDTH_RANGE[1]);
  assert.equal(level.rules.gravity, C.levelRules.RULE_GRAVITY_RANGE[1]);
  assert.equal(level.rules.jumpMaxVelocity, 20);
  assert.equal(level.rules.wrapAround, false);
  assert.ok(!('teleport' in level.rules) && !('deathImpactSpeed' in level.rules));
  assert.deepEqual(level.rules.startingItem, { id: 'rope', level: C.items.ITEM_MAX_LEVEL });
  assert.deepEqual(level.rules.startingModifiers, [{ id: 'doubleJump', stacks: C.perks.MODIFIER_MAX_STACK }]);
  assert.equal(level.platforms[0].surfaceType, 'normal');
  assert.ok(warnings.length >= 4, warnings.join('; '));
  assert.deepEqual(
    changedRules(level).map((r) => r.key),
    ['stageWidth', 'gravity', 'jumpMaxVelocity', 'wrapAround', 'startingItem', 'startingModifiers'],
  );
});
