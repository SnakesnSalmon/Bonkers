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

test("a test-play clear is recorded on its level and verifies; another level or rules don't", async () => {
  const { RunRecorder, runResult, verifyRun, encodeRunCode, decodeRunCode } = await import('../src/replay/runs.js');
  const { levelHash } = await import('../src/level/share.js');
  const lv = level({ gravity: 22 }, { platforms: [], goal: { x: 0, y: -10, width: 60 }, stageHeight: 10 });
  const gravity = C.world.GRAVITY;
  const mode = new LevelMode(lv, { test: true });
  const g = new Game(mode);
  const rec = new RunRecorder({ mode: 'level', seed: mode.seed, level: levelHash(lv) });
  for (let i = 0; i < 600 && !mode.goalReached; i++) {
    const f = { ...emptyFrame(), right: i < 20 };
    g.tick(f, new Set());
    rec.afterTick(g, f);
  }
  assert.ok(mode.goalReached);
  const run = rec.finish(runResult(g));
  mode.dispose();
  assert.equal(run.level, levelHash(lv));
  const back = await decodeRunCode(await encodeRunCode(run));
  const ok = verifyRun(back, { level: lv });
  assert.ok(ok.ok, `verifies (${ok.reason})`);
  assert.equal(ok.result.time, run.result.time);
  assert.equal(C.world.GRAVITY, gravity, 'verifying puts the game rules back');
  assert.equal(verifyRun(back, { level: level({ gravity: 30 }, { platforms: [], goal: { x: 0, y: -10, width: 60 }, stageHeight: 10 }) }).reason, 'level');
  assert.equal(verifyRun(back).reason, 'level', 'needs its level');
  const renamed = { ...lv, name: 'Another name', description: 'x' };
  assert.equal(levelHash(renamed), levelHash(lv), 'names and descriptions are not part of the hash');
});

test('publishing rules: a clear counts only for the same level; words are filtered', async () => {
  const { publishProblems, uploadRow } = await import('../src/online/levels.js');
  const { levelHash } = await import('../src/level/share.js');
  const lv = level();
  assert.match(publishProblems(lv, null, 'Ann').problems.join(' '), /test play/);
  const clear = { hash: levelHash(lv), time: 2.5, run: 'r1.x' };
  assert.deepEqual(publishProblems(lv, clear, 'Ann').problems, []);
  assert.deepEqual(publishProblems({ ...lv, name: 'Renamed' }, clear, 'Ann').problems, [], 'renaming keeps the clear');
  const moved = JSON.parse(JSON.stringify(lv));
  moved.platforms[0].points[0][0] -= 1;
  assert.match(publishProblems(moved, clear, 'Ann').problems.join(' '), /test play/, 'a changed level needs a new clear');
  assert.match(publishProblems({ ...lv, rules: { gravity: 25 } }, clear, 'Ann').problems.join(' '), /test play/, 'changed rules too');
  assert.match(publishProblems({ ...lv, name: 'Shit level' }, clear, 'Ann').problems.join(' '), /isn’t allowed/);
  assert.match(publishProblems(lv, clear, 'fucker').problems.join(' '), /Your name/);
  const row = uploadRow({ ...lv, id: 'abc' }, { name: 'Ann', time: 2.5, run: 'r1.x' });
  assert.equal(row.level_json.id, undefined);
  assert.equal(row.level_json.author, 'Ann');
  assert.deepEqual([row.author_name, row.creator_time, row.creator_run], ['Ann', 2.5, 'r1.x']);
});

test('test path: where the ball went, and how each run ended (died, fell out, restarted)', async () => {
  const { TestTrail } = await import('../src/editor/testTrail.js');
  const E = C.editor;
  // A hard landing from high up: the run ends in a death, with outlines on the way down.
  let mode = new LevelMode(level({}, { stageHeight: 400, goal: { x: 0, y: -400, width: 60 } }), { test: true });
  let g = new Game(mode);
  let trail = new TestTrail();
  try {
    g.player.body.setTransform(new Vec2(30, 150), 0);
    for (let i = 0; i < 600 && !g.player.dead; i++) {
      run(g, 1);
      trail.afterTick(g);
    }
    assert.ok(g.player.dead, 'the landing killed the ball');
    let [r] = trail.result();
    assert.equal(r.end.kind, 'death');
    assert.ok(Math.abs(r.end.y) < 3, `died on the floor (y ${r.end.y})`);
    assert.ok(r.points.length > 10 && r.points.every(([, y]) => y <= 151), 'outlines along the fall');
    // After the restart a new run starts.
    for (let i = 0; i < (C.death.DEATH_RESTART_DELAY + 0.5) / DT; i++) {
      run(g, 1);
      trail.afterTick(g);
    }
    assert.equal(trail.result().length, 2);
    // R ends the run in progress without a mark; only the last few runs are kept.
    for (let n = 0; n < E.TEST_TRAIL_RUNS + 2; n++) {
      g.tick(emptyFrame(), new Set(['restart']));
      trail.afterTick(g);
      for (let i = 0; i < 12; i++) {
        run(g, 1);
        trail.afterTick(g);
      }
    }
    assert.equal(trail.runs.length, E.TEST_TRAIL_RUNS);
    assert.equal(trail.runs.at(-2).end.kind, 'restart');
  } finally {
    mode.dispose();
  }

  // No floor under the start and a goal off to the side: the run ends where it fell out.
  mode = new LevelMode(
    level({}, { start: { x: 40, y: 1.1 }, goal: { x: 0, y: -40, width: 5 }, platforms: [{ points: [[0, -2], [5, -2], [5, 0], [0, 0]], surfaceType: 'normal' }] }),
    { test: true },
  );
  g = new Game(mode);
  trail = new TestTrail();
  try {
    for (let i = 0; i < 1200 && !trail.cur?.end; i++) {
      run(g, 1);
      trail.afterTick(g);
    }
    const [r] = trail.result();
    assert.equal(r.end?.kind, 'fell');
    assert.ok(r.end.y < g.level.bottomY - E.TEST_TRAIL_FALL_MARGIN + 1, `ended below the level (y ${r.end.y})`);
    assert.ok(Math.abs(r.end.x - 40) < 1, 'straight down from the start');
  } finally {
    mode.dispose();
  }
});

test('party race on a custom level: the clock runs from the race start; a time limit counts per try', () => {
  const mode = new LevelMode(level({ timeLimit: 1 }), { raceClock: true });
  const g = new Game(mode);
  try {
    run(g, Math.round(0.6 / DT)); // no input yet: the race clock runs anyway
    assert.ok(Math.abs(mode.time(g) - 0.6) < 1e-6, `race clock ${mode.time(g)}`);
    g.tick(emptyFrame(), new Set(['restart'])); // a new try
    run(g, Math.round(0.6 / DT));
    assert.ok(!mode.timeUp, 'this try has only taken 0.6 s');
    assert.ok(mode.time(g) > 1.1, `the race time keeps counting (${mode.time(g).toFixed(2)})`);
    run(g, Math.round(0.5 / DT));
    assert.ok(mode.timeUp, 'over the limit within one try');
  } finally {
    mode.dispose();
  }
});
