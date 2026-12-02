/**
 * Milestone 3: seeded stage generator.
 * Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG as C } from '../src/config.js';
import { generateStage } from '../src/level/generator/stageGenerator.js';
import { bounds, isConvex, polygonArea, polygonDistance, translate } from '../src/level/generator/geometry.js';
import { Game } from '../src/core/game.js';
import { StageMode } from '../src/modes/stageMode.js';
import { replayEdge } from './helpers/replay.mjs';

const SEEDS = Array.from({ length: 20 }, (_, i) => `seed-${i}`).concat(['1', '42', 'hello']);
const W = C.world.STAGE_WIDTH;

test('same seed => identical stage; different seeds differ', () => {
  const snap = (r) => JSON.stringify({ spawn: r.spawn, p: r.platforms.map((p) => p.outline) });
  assert.equal(snap(generateStage('abc')), snap(generateStage('abc')));
  assert.equal(snap(generateStage(12345)), snap(generateStage('12345')), 'numeric seeds hash like their text');
  assert.notEqual(snap(generateStage('abc')), snap(generateStage('abd')));
});

test('every generated stage validates: completable, no failed transitions, sane geometry', () => {
  const notch = C.ball.BALL_DIAMETER * C.platforms.NOTCH_MIN_FACTOR;
  for (const seed of SEEDS) {
    const t0 = performance.now();
    const st = generateStage(seed);
    const ms = performance.now() - t0;
    const r = st.report;
    assert.ok(r.completable, `${seed}: completable`);
    // Transitions that failed validation (rare) must be gone from the final stage.
    assert.ok(r.failedEdges.length <= 2, `${seed}: rejected transitions ${JSON.stringify(r.failedEdges)}`);
    for (const e of st.debug.edges) assert.ok(e.from && e.to, `${seed}: every remaining transition joins two live platforms`);
    const live = new Set(st.platforms);
    for (const e of st.debug.edges) assert.ok(live.has(e.from) && live.has(e.to), `${seed}: no transition to a pruned platform`);
    assert.ok(ms < 5000, `${seed}: generated in ${ms.toFixed(0)} ms`); // generous: test files run in parallel
    assert.ok(r.platforms > 40, `${seed}: ${r.platforms} platforms`);

    const goal = st.platforms.find((p) => p.kind === 'goal');
    assert.ok(goal, 'has a goal');
    assert.equal(goal.bounds.maxY, -C.world.CHUNK_COUNT * C.world.CHUNK_HEIGHT, 'goal at the stage bottom');
    assert.equal(st.platforms.filter((p) => p.kind === 'start').length, 1, 'one start platform');

    const plats = st.platforms.filter((p) => p.kind !== 'goal');
    for (const p of plats) {
      assert.ok(p.bounds.minX >= 0 && p.bounds.minX < W, `${seed}: platform normalized into [0, W)`);
      assert.ok(p.bounds.minY > goal.bounds.maxY, `${seed}: platforms stay above the goal`);
      let partArea = 0;
      const ob = bounds(p.outline);
      for (const part of p.parts) {
        assert.ok(part.length >= 3 && part.length <= 12, `${seed}: part vertex count ${part.length}`);
        assert.ok(isConvex(part), `${seed}: convex part`);
        assert.ok(Math.abs(polygonArea(part)) > 0.01, `${seed}: part has area`);
        partArea += Math.abs(polygonArea(part));
        // Physics parts must stay inside the drawn outline (no invisible colliders).
        for (const [x, y] of part) {
          const b = ob; // outline bounds (Platform.bounds also includes the parts)
          assert.ok(x >= b.minX - 0.06 && x <= b.maxX + 0.06 && y >= b.minY - 0.06 && y <= b.maxY + 0.06, `${seed}: part inside its platform`);
        }
      }
      const outlineArea = Math.abs(polygonArea(p.outline));
      assert.ok(Math.abs(partArea - outlineArea) <= outlineArea * 0.03 + 0.1, `${seed}: parts cover the outline (${partArea.toFixed(2)} vs ${outlineArea.toFixed(2)})`);
    }
    // No two platforms closer than the notch width (wrapped).
    for (let i = 0; i < plats.length; i++) {
      for (let j = i + 1; j < plats.length; j++) {
        const a = plats[i].bounds;
        const b = plats[j].bounds;
        if (a.maxY + notch < b.minY || b.maxY + notch < a.minY) continue;
        for (const k of [-1, 0, 1]) {
          const bx0 = b.minX + k * W;
          const bx1 = b.maxX + k * W;
          if (a.maxX + notch < bx0 || bx1 + notch < a.minX) continue;
          const d = polygonDistance(plats[i].outline, translate(plats[j].outline, k * W));
          assert.ok(d >= notch - 1e-6, `${seed}: platforms ${i} and ${j} are ${d.toFixed(2)} apart`);
        }
      }
    }
  }
});

test('stages use the generator features (branches, side-by-side, shortcuts, wrap)', () => {
  const totals = { branches: 0, sideSpots: 0, shortcuts: 0, merges: 0, crosses: 0, wrapCross: 0 };
  for (const seed of SEEDS) {
    const st = generateStage(seed);
    for (const k of Object.keys(totals)) if (k in st.report) totals[k] += st.report[k];
    if (st.platforms.some((p) => p.kind !== 'goal' && p.bounds.maxX > W)) totals.wrapCross++;
  }
  for (const [k, v] of Object.entries(totals)) assert.ok(v > 0, `${k} appear across seeds (${v})`);
  assert.ok(totals.shortcuts >= SEEDS.length, `about ${C.shortcuts.SHORTCUT_MAX_COUNT} shortcuts per stage (${totals.shortcuts})`);
});

test('real physics: each stage has a start-to-goal route whose every transition replays safely', () => {
  let total = 0;
  let passed = 0;
  for (const seed of SEEDS.slice(0, 8)) {
    const game = new Game(new StageMode(seed));
    const ok = new Map(); // edge -> replay result
    for (const e of game.level.debug.edges) {
      const r = replayEdge(game, e);
      ok.set(e, r.ok);
      total++;
      if (r.ok) passed++;
    }
    // BFS from the start platform over edges that replayed fine.
    const start = game.level.platforms.find((p) => p.kind === 'start');
    const seen = new Set([start]);
    const queue = [start];
    let reached = false;
    while (queue.length) {
      const n = queue.shift();
      for (const e of game.level.debug.edges) {
        if (e.from !== n || !ok.get(e) || seen.has(e.to)) continue;
        if (e.to.kind === 'goal') reached = true;
        seen.add(e.to);
        queue.push(e.to);
      }
    }
    assert.ok(reached, `${seed}: the goal is reachable in real physics`);
  }
  assert.ok(passed / total > 0.98, `replay agreement ${passed}/${total}`);
});

test('jump gaps: a jump is required (rolling off at full speed falls short) and possible', () => {
  let gaps = 0;
  let rolledAcross = 0;
  for (const seed of SEEDS.slice(0, 6)) {
    const game = new Game(new StageMode(seed));
    for (const e of game.level.debug.edges) {
      if (!e.jumpGap) continue;
      gaps++;
      assert.ok(replayEdge(game, e).ok, `${seed}: the planned jump works`);
      // Same launch, full control-cap speed, no jump, steering toward the far end.
      const roll = { ...e.plan, jump: false, speed: C.movement.CONTROL_SPEED_CAP, aimX: e.plan.aimX + e.plan.launch.side * 20 };
      if (replayEdge(game, { ...e, plan: roll }).ok) rolledAcross++;
    }
  }
  assert.ok(gaps > 20, `jump gaps generated (${gaps})`);
  assert.equal(rolledAcross, 0, `${rolledAcross}/${gaps} jump gaps could be rolled across`);
});

test('daily stages are DAILY_LENGTH_SCALE as long, and completable', async () => {
  const { dailyChunkCount, dailySeed } = await import('../src/modes/stageMode.js');
  const chunks = dailyChunkCount();
  assert.equal(chunks, Math.max(1, Math.round(C.world.CHUNK_COUNT * C.world.DAILY_LENGTH_SCALE)));
  for (let d = 0; d < 6; d++) {
    const seed = dailySeed(new Date(Date.UTC(2026, 11, 1 + d)));
    const st = generateStage(seed, { chunks });
    const goal = st.platforms.find((p) => p.kind === 'goal');
    assert.equal(goal.bounds.maxY, -chunks * C.world.CHUNK_HEIGHT, `${seed}: goal at the shorter depth`);
    assert.ok(st.report.completable, `${seed}: completable`);
  }
});
