/**
 * Milestone 10c: playing custom levels (rules, wrap-off walls, starting kit,
 * time limit, test-from-cursor) and share codes.
 * Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vec2 } from '../vendor/planck.mjs';
import { CONFIG as C } from '../src/config.js';
import { Game } from '../src/core/game.js';
import { emptyFrame } from '../src/input/input.js';
import { LevelMode } from '../src/modes/levelMode.js';
import { parseLevel, LevelError } from '../src/level/format.js';
import { decodeLevelCode, encodeLevelCode, levelFileName, levelLink } from '../src/level/share.js';
import { newLevel } from '../src/editor/model.js';

const DT = C.world.FIXED_TIMESTEP;
const run = (g, n, f = {}) => {
  for (let i = 0; i < n; i++) g.tick({ ...emptyFrame(), ...f }, new Set());
};

/** A small level: a floor across the stage, the goal right below it. */
function level(rules = {}, extra = {}) {
  return parseLevel({
    ...newLevel(),
    rules,
    stageWidth: 60,
    stageHeight: 40,
    start: { x: 30, y: 1.1 },
    goal: { x: 0, y: -40, width: 60 },
    platforms: [{ points: [[-5, -2], [65, -2], [65, 0], [-5, 0]], surfaceType: 'normal' }],
    ...extra,
  }).level;
}

test('share codes round-trip; links work; broken codes are refused', () => {
  const lv = level({ gravity: 20 });
  const code = encodeLevelCode(lv);
  assert.match(code, /^[A-Za-z0-9+\-$]+$/, 'URL-safe');
  assert.deepEqual(decodeLevelCode(code).level, lv);
  const link = levelLink(lv, 'https://example.test/bonkers/');
  assert.ok(link.startsWith('https://example.test/bonkers/?level='));
  assert.deepEqual(decodeLevelCode(link).level, lv, 'a whole link can be pasted too');
  assert.throws(() => decodeLevelCode('not-a-level'), LevelError);
  assert.throws(() => decodeLevelCode(''), LevelError);
  assert.equal(levelFileName({ name: 'My Cool Level!' }), 'my-cool-level.bonkers.json');
});

test("a level's rules apply while it is played, and are put back afterwards", () => {
  const before = { g: C.world.GRAVITY, w: C.world.STAGE_WIDTH, cap: C.movement.CONTROL_SPEED_CAP, jump: C.jump.JUMP_MAX_VELOCITY };
  const mode = new LevelMode(level({ gravity: 15, controlSpeedCap: 8, jumpMaxVelocity: 10 }));
  const g = new Game(mode);
  assert.equal(C.world.GRAVITY, 15);
  assert.equal(C.world.STAGE_WIDTH, 60);
  run(g, 30);
  run(g, 240, { right: true });
  assert.ok(g.player.velocity.x <= 8 + 1e-6, `control cap 8 (vx=${g.player.velocity.x.toFixed(2)})`);
  // Free fall uses the level's gravity.
  g.player.body.setTransform(new Vec2(30, 30), 0);
  g.player.body.setLinearVelocity(new Vec2(0, 0));
  run(g, 60);
  assert.ok(Math.abs(g.player.velocity.y + 15 * 60 * DT) < 0.05, `gravity 15 (vy=${g.player.velocity.y.toFixed(2)})`);
  mode.dispose();
  assert.deepEqual({ g: C.world.GRAVITY, w: C.world.STAGE_WIDTH, cap: C.movement.CONTROL_SPEED_CAP, jump: C.jump.JUMP_MAX_VELOCITY }, before);
});

test('wrap-around off: solid side walls, the ball never wraps', () => {
  const mode = new LevelMode(level({ wrapAround: false }));
  const g = new Game(mode);
  try {
    assert.equal(C.world.WRAP_AROUND, false);
    run(g, 30);
    let maxX = 0;
    for (let i = 0; i < 600; i++) {
      run(g, 1, { right: true });
      maxX = Math.max(maxX, g.player.position.x);
    }
    assert.ok(maxX <= 60, `stopped by the wall (max x ${maxX.toFixed(2)})`);
    assert.ok(g.player.position.x > 55, 'and right next to it');
    assert.ok(!g.level.platforms.some((p) => g.level.bodies.get(p).length > 1), 'no wrap ghost bodies');
  } finally {
    mode.dispose();
  }
  assert.equal(C.world.WRAP_AROUND, true);
});

test('starting item and modifiers, given again on every restart; test-from-cursor start', () => {
  const lv = level({ startingItem: { id: 'rope', level: 2 }, startingModifiers: [{ id: 'doubleJump', stacks: 1 }] });
  const mode = new LevelMode(lv, { from: { x: 12, y: 1.1 } });
  const g = new Game(mode);
  try {
    assert.equal(g.player.position.x, 12, 'started from the given point');
    assert.equal(g.player.item.def.id, 'rope');
    assert.equal(g.player.item.level, 2);
    assert.deepEqual(g.player.modifiers.map((m) => [m.def.id, m.stacks]), [['doubleJump', 1]]);
    g.player.item = null;
    g.player.modifiers = [];
    g.tick(emptyFrame(), new Set(['restart']));
    assert.equal(g.player.item?.def.id, 'rope', 'item back after a restart');
    assert.equal(g.player.modifiers.length, 1);
  } finally {
    mode.dispose();
  }
});

test('goal: the timer stops there; a time limit ends the attempt', () => {
  // Drop straight onto a goal 10 below the start.
  const mode = new LevelMode(level({}, { platforms: [], goal: { x: 0, y: -10, width: 60 }, stageHeight: 10 }));
  const g = new Game(mode);
  run(g, 1, { right: true });
  run(g, 240);
  assert.ok(mode.goalReached, 'landed on the goal');
  assert.ok(mode.time(g) > 0.5 && mode.time(g) < 2, `time ${mode.time(g).toFixed(2)} s`);
  mode.dispose();

  const timed = new LevelMode(level({ timeLimit: 1 }));
  const g2 = new Game(timed);
  run(g2, 1, { right: true }); // starts the clock
  const deaths = g2.deaths;
  run(g2, Math.ceil(1.05 / DT));
  assert.ok(g2.deaths > deaths, 'out of time = the attempt ends');
  assert.ok(timed.timeUp);
  timed.dispose();
});
