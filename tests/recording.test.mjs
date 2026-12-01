/**
 * Milestone 7: run recording (seed + per-tick inputs + perk choices), exact
 * replay and verification.
 * Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG as C } from '../src/config.js';
import { Game } from '../src/core/game.js';
import { StageMode } from '../src/modes/stageMode.js';
import { InfiniteMode } from '../src/modes/infiniteMode.js';
import {
  RunRecorder,
  decodeFrames,
  decodeRunCode,
  encodeFrames,
  encodeRunCode,
  frameCode,
  gameplayConfigHash,
  replayRun,
  runResult,
  verifyRun,
} from '../src/replay/runs.js';

const NONE = new Set();
const RESTART = new Set(['restart']);

/** A scripted "player": deterministic but busy input. */
const script = (i) => ({
  left: i % 500 > 380,
  right: i % 500 < 330,
  jump: i % 113 < 18,
  down: false,
  item: false,
  brake: false,
});

/** Play live (like main.js does) with a recorder; restart at `restartAt`; pick perks as they come. */
function playLive(mode, info, ticks, restartAt) {
  const game = new Game(mode);
  const rec = new RunRecorder(info);
  for (let i = 0; i < ticks; i++) {
    if (mode.pendingPerk) {
      const pick = i % mode.pendingPerk.length;
      rec.perkChosen(game, pick);
      mode.choosePerk(game, pick);
    }
    const f = script(i);
    game.tick(f, i === restartAt ? RESTART : NONE);
    rec.afterTick(game, f);
    if (mode.over) break;
  }
  return { game, rec };
}

const pose = (game) => {
  const b = game.player.body;
  const p = b.getPosition();
  const v = b.getLinearVelocity();
  return [p.x, p.y, v.x, v.y, b.getAngle(), b.getAngularVelocity(), game.player.dead];
};

test('frames: run-length encoding round-trips', () => {
  const codes = [];
  for (let i = 0; i < 5000; i++) codes.push(frameCode(script(i)));
  assert.deepEqual(decodeFrames(encodeFrames(codes)), codes);
  assert.ok(encodeFrames(codes).length < 600, 'compact');
});

test('stage: an attempt recorded after a restart (and deaths) replays bit-identically from a new game', () => {
  const live = playLive(new StageMode('rec-stage'), { mode: 'stage', seed: 'rec-stage' }, 2600, 700);
  assert.ok(live.game.attempt >= 2, 'restarted at least once');
  const run = live.rec.finish(runResult(live.game));
  assert.equal(run.ticks, live.game.tickCount - live.game.attemptStartTick);
  const { game } = replayRun(run);
  assert.deepEqual(pose(game), pose(live.game), 'same final state');
});

test('infinite: a run with perk choices replays exactly and verifies; tampering fails', async () => {
  const saved = C.perks.PERK_FIRST_DEPTH;
  C.perks.PERK_FIRST_DEPTH = 15; // popups early, so the run has choices
  try {
    const mode = new InfiniteMode('rec-inf', { worker: false });
    const live = playLive(mode, { mode: 'infinite', seed: 'rec-inf' }, 3000, 200);
    const run = live.rec.finish(runResult(live.game));
    assert.ok(run.perks.length >= 1, `made ${run.perks.length} perk choice(s)`);
    assert.ok(run.result.depth > 0);
    const check = verifyRun(run);
    assert.ok(check.ok, `verifies (${check.reason ?? ''})`);
    assert.deepEqual(pose(replayRun(run).game), pose(live.game), 'same final state');

    assert.ok(!verifyRun({ ...run, result: { depth: run.result.depth + 5 } }).ok, 'an inflated depth is rejected');
    assert.ok(!verifyRun({ ...run, config: 'tuned' }).ok, 'a run made with other values is rejected');
    // A share code carries it all.
    const code = await encodeRunCode(run);
    assert.ok(code.startsWith('r1.'));
    assert.deepEqual(await decodeRunCode(code), run);
  } finally {
    C.perks.PERK_FIRST_DEPTH = saved;
  }
});

test('gameplay config hash ignores presentation settings', () => {
  const h = gameplayConfigHash();
  const vol = C.audio.MASTER_VOLUME;
  C.audio.MASTER_VOLUME = 0.123;
  assert.equal(gameplayConfigHash(), h);
  C.audio.MASTER_VOLUME = vol;
  const cap = C.movement.CONTROL_SPEED_CAP;
  C.movement.CONTROL_SPEED_CAP = cap + 1;
  assert.notEqual(gameplayConfigHash(), h);
  C.movement.CONTROL_SPEED_CAP = cap;
});

test('local leaderboard: ranks verified-style entries per board; debug or tuned runs are not ranked', async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };
  try {
    const { LocalLeaderboard, boardFor, rankable } = await import('../src/online/leaderboard.js');
    const board = new LocalLeaderboard(3);
    const base = { v: 1, mode: 'daily', seed: 'daily-2026-11-30', config: gameplayConfigHash(), debug: false };
    for (const t of [70, 64, 81, 59]) await board.submit({ ...base, result: { time: t } }, `code-${t}`);
    const top = await board.top('daily:daily-2026-11-30');
    assert.deepEqual(top.map((e) => e.result.time), [59, 64, 70], 'fastest first, capped');
    assert.equal(boardFor({ mode: 'infinite' }), 'infinite');
    assert.ok(!rankable({ ...base, result: { time: 50 }, debug: true }), 'debug runs are not ranked');
    assert.ok(!rankable({ ...base, result: { time: 50 }, config: 'tuned' }), 'tuned runs are not ranked');
    await board.submit({ ...base, mode: 'infinite', result: { depth: 900 } }, 'a');
    await board.submit({ ...base, mode: 'infinite', result: { depth: 1200 } }, 'b');
    assert.equal((await board.top('infinite'))[0].code, 'b', 'deepest first');
  } finally {
    delete globalThis.localStorage;
  }
});

test('infinite: a new run on the same seed (opening chunks cached) replays like a fresh game', () => {
  // Fill the opening-chunk cache the way the browser does (chunks delivered via received()).
  const first = new InfiniteMode('rec-cache', { worker: false });
  const g1 = new Game(first);
  first.background(1000);
  const live = playLive(new InfiniteMode('rec-cache', { worker: false }), { mode: 'infinite', seed: 'rec-cache' }, 900, 300);
  const run = live.rec.finish(runResult(live.game));
  assert.ok(verifyRun(run).ok, 'verifies');
  assert.deepEqual(pose(replayRun(run).game), pose(live.game));
  assert.ok(g1.mode.lastAdded >= 0);
});
