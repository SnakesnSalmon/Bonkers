/**
 * Milestone 5: Infinite mode (streaming generator, difficulty ramp), perks
 * and modifiers.
 * Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vec2 } from '../vendor/planck.mjs';
import { CONFIG as C } from '../src/config.js';
import { hashSeed, Rng } from '../src/core/rng.js';
import { InfiniteGenerator } from '../src/level/generator/infiniteGenerator.js';
import { replayGame, replayTransition } from '../src/level/generator/physicsCheck.js';
import { perkDepth, rollPerkChoices } from '../src/modifiers/perks.js';
import { MODIFIERS, MODIFIER_BY_ID } from '../src/modifiers/definitions.js';
import { computePlayerStats } from '../src/modifiers/stats.js';
import { Game } from '../src/core/game.js';
import { TestMode } from '../src/modes/testMode.js';
import { InfiniteMode } from '../src/modes/infiniteMode.js';
import { emptyFrame } from '../src/input/input.js';

const H = C.world.CHUNK_HEIGHT;

function stream(seed, chunks) {
  const g = new InfiniteGenerator(hashSeed(seed));
  g.start();
  const out = [];
  for (let k = 0; k < chunks; k++) out.push(g.chunk(k));
  return { g, chunks: out };
}

test('infinite: same seed => same chunks; produced in order', () => {
  const a = stream('inf-a', 4).chunks.map((c) => c.platforms.map((p) => p.outline));
  const b = stream('inf-a', 4).chunks.map((c) => c.platforms.map((p) => p.outline));
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

test('infinite: chunks stream with bounded memory, difficulty ramps', () => {
  const g = new InfiniteGenerator(hashSeed('inf-b'));
  g.start();
  let maxHeld = 0;
  for (let k = 0; k < 24; k++) {
    const { platforms } = g.chunk(k);
    assert.ok(platforms.length > 0, `chunk ${k} has platforms`);
    for (const p of platforms) assert.ok(p.bounds.maxY <= -k * H + 1 && p.bounds.maxY > -(k + 1) * H - 1, `platform belongs to chunk ${k}`);
    if (k >= 3) g.releaseAbove(k - 2);
    maxHeld = Math.max(maxHeld, g.nodes.length);
  }
  assert.ok(maxHeld < 200, `generator keeps a bounded number of platforms (${maxHeld})`);
  assert.equal(g.normalT(0), 0);
  const d1000 = g.normalT(-1000);
  const expected = 1 - Math.exp(-1000 / C.infinite.INFINITE_DIFFICULTY_SCALE);
  assert.ok(Math.abs(d1000 - expected) < 1e-9, 'd = 1 - exp(-depth / scale)');
  assert.ok(g.shortcutT(-1e9) <= C.infinite.INFINITE_HARD_EXTRAPOLATION + 1e-9 && g.shortcutT(-1e9) > 1, 'shortcuts extrapolate past hard');
});

test('infinite: real physics route from the start down through 10 chunks', () => {
  const { g } = stream('inf-c', 10);
  const all = g.debug.edges;
  const platforms = [...new Set(all.flatMap((e) => [e.from, e.to]))];
  const game = replayGame({ name: 'verify', platforms, spawn: g.spawn });
  const ok = new Map(all.map((e) => [e, replayTransition(game, e.plan, e.from, e.to).ok]));
  const start = platforms.find((p) => p.kind === 'start');
  const seen = new Set([start]);
  const queue = [start];
  let deepest = 0;
  while (queue.length) {
    const n = queue.shift();
    deepest = Math.max(deepest, -n.bounds.maxY);
    for (const e of all) {
      if (e.from === n && ok.get(e) && !seen.has(e.to)) {
        seen.add(e.to);
        queue.push(e.to);
      }
    }
  }
  assert.ok(deepest > 8 * H, `reached depth ${deepest.toFixed(0)} in real physics`);
});

test('perks: schedule, no duplicates, max stacks, rarity weighting', () => {
  assert.equal(perkDepth(0), C.perks.PERK_FIRST_DEPTH);
  assert.equal(perkDepth(1), C.perks.PERK_FIRST_DEPTH + C.perks.PERK_DEPTH_INTERVAL);
  assert.ok(Math.abs(perkDepth(2) - (perkDepth(1) + C.perks.PERK_DEPTH_INTERVAL * C.perks.PERK_INTERVAL_GROWTH)) < 1e-9);

  const rng = new Rng(7);
  const counts = {};
  for (let i = 0; i < 3000; i++) {
    const choices = rollPerkChoices(rng, new Map());
    assert.equal(choices.length, C.perks.PERK_CHOICE_COUNT);
    assert.equal(new Set(choices.map((c) => c.category + (c.def ?? c.item).id)).size, choices.length, 'no duplicates in one popup');
    for (const c of choices) if (c.category === 'modifier') counts[c.rarity] = (counts[c.rarity] ?? 0) + 1;
  }
  assert.ok(counts.common > counts.rare && counts.rare > counts.ultraRare && counts.ultraRare > 0, JSON.stringify(counts));

  // Maxed modifiers are not offered.
  const owned = new Map(MODIFIERS.filter((m) => m.id !== 'grippy').map((m) => [m.id, C.perks.MODIFIER_MAX_STACK]));
  const offered = new Set();
  for (let i = 0; i < 50; i++) for (const c of rollPerkChoices(new Rng(i), owned)) if (c.category === 'modifier') offered.add(c.def.id);
  assert.deepEqual([...offered], ['grippy']);
});

test('modifiers: stat effects stack per pick', () => {
  const mods = (list) => list.map(([id, stacks]) => ({ def: MODIFIER_BY_ID[id], stacks }));
  const s = computePlayerStats(mods([['overdrive', 2], ['reinforcedShell', 1], ['airSteering', 3], ['doubleJump', 2], ['groundPound', 1]]));
  assert.ok(Math.abs(s.speedCap - C.movement.CONTROL_SPEED_CAP * C.modifiers.OVERDRIVE_CAP_MULT ** 2) < 1e-9);
  assert.ok(Math.abs(s.deathImpactSpeed - C.death.DEATH_IMPACT_SPEED * C.modifiers.REINFORCED_SHELL_MULT) < 1e-9);
  assert.ok(Math.abs(s.airControl - (C.movement.AIR_CONTROL_MULTIPLIER + 3 * C.modifiers.AIR_STEERING_BONUS)) < 1e-9);
  assert.equal(s.airJumps, 2 * C.modifiers.DOUBLE_JUMP_COUNT_PER_STACK);
  assert.ok(s.groundPound && s.groundPoundVelocity === C.modifiers.GROUND_POUND_VELOCITY);
  for (const m of MODIFIERS) assert.ok(typeof m.describe(1) === 'string' && C.perks.MODIFIER_RARITY[m.id], `${m.id} is complete`);
});

test('active modifiers: double jump, ground pound, air brake', () => {
  const g = new Game(new TestMode());
  const pl = g.player;
  const run = (n, f = {}) => {
    for (let i = 0; i < n; i++) g.tick({ ...emptyFrame(), ...f }, new Set());
  };
  pl.modifiers = [
    { def: MODIFIER_BY_ID.doubleJump, stacks: 1 },
    { def: MODIFIER_BY_ID.groundPound, stacks: 1 },
    { def: MODIFIER_BY_ID.airBrake, stacks: 1 },
  ];
  run(30); // settle on the start block (refills air jumps)
  pl.body.setTransform(new Vec2(30, 20), 0); // open air
  pl.body.setLinearVelocity(new Vec2(4, -5));
  run(Math.ceil(C.jump.COYOTE_TIME / C.world.FIXED_TIMESTEP) + 2); // let coyote time run out
  run(1, { jump: true });
  assert.ok(pl.velocity.y > C.modifiers.DOUBLE_JUMP_VELOCITY - 1, `air jump (vy=${pl.velocity.y.toFixed(1)})`);
  run(2);
  run(1, { jump: true });
  assert.ok(pl.velocity.y < C.modifiers.DOUBLE_JUMP_VELOCITY - 0.5, 'only one air jump per stack');

  run(1, { down: true });
  assert.ok(pl.velocity.y <= -C.modifiers.GROUND_POUND_VELOCITY + 0.5, `ground pound (vy=${pl.velocity.y.toFixed(1)})`);
  assert.ok(pl.cooldowns.groundPound > 0, 'ground pound cooldown started');

  const before = Math.hypot(pl.velocity.x, pl.velocity.y);
  run(1, { brake: true });
  const after = Math.hypot(pl.velocity.x, pl.velocity.y);
  assert.ok(after < before * (C.modifiers.AIR_BRAKE_VELOCITY_MULT + 0.1), `air brake (${before.toFixed(1)} -> ${after.toFixed(1)})`);
  run(1);
  run(1, { brake: true });
  assert.ok(pl.cooldowns.airBrake > C.modifiers.AIR_BRAKE_COOLDOWN - 0.1, 'air brake on cooldown, second press ignored');
});

test('infinite mode: chunks join and leave the world with depth (in-thread producer)', () => {
  const mode = new InfiniteMode('mode-stream', { worker: false });
  const g = new Game(mode);
  const L = C.infinite.INFINITE_LOOKAHEAD_CHUNKS;
  assert.ok(!mode.paused, 'ready to play after setup');
  assert.equal(mode.lastAdded, L, 'chunks 0..LOOKAHEAD in the world at the start');
  const count0 = g.level.platforms.length;
  assert.ok(count0 > 0);
  // Fly down 5 chunks: chunks ahead are added, chunks far above are removed.
  g.player.setFlying(true);
  g.player.body.setTransform(new Vec2(g.player.position.x, -5.5 * H), 0);
  g.tick(emptyFrame(), new Set());
  assert.equal(mode.lastAdded, 5 + L);
  assert.equal(mode.released, 5 - C.infinite.INFINITE_RELEASE_CHUNKS - 1);
  for (let k = 0; k <= mode.released; k++) assert.ok(!mode.loaded.has(k), `chunk ${k} released`);
  assert.ok(mode.usedDebug, 'flight disqualifies the best depth');
  // Same seed, same platforms as the bare generator.
  const { chunks } = stream('mode-stream', 6 + L);
  const want = chunks.slice(mode.released + 1).flatMap((c) => c.platforms.map((p) => p.outline));
  const have = [...mode.loaded.values()].flat().map((p) => p.outline);
  assert.deepEqual(have, want);
});

test('infinite: every platform handed to the game keeps a way down', () => {
  // Regression: a path that dead-ended (or a transition rejected in physics)
  // one chunk below could leave platforms already handed out with nowhere to go.
  // strand-3/32/36/44 hit those cases (and a 77 s convex decomposition).
  for (const seed of ['strand-3', 'strand-32', 'strand-36', 'strand-44', 'inf-2']) {
    const g = new InfiniteGenerator(hashSeed(seed));
    g.start();
    const CH = 12;
    const t0 = performance.now();
    for (let k = 0; k < CH; k++) g.chunk(k);
    assert.ok(performance.now() - t0 < 15000, `${seed}: generation time`);
    const alive = g.liveNodes();
    for (const n of g.nodes) {
      if (!n.emitted || g.chunkOf(n) >= CH - 1) continue;
      const on = n.out.some((e) => !e.to.removed && (e.to.emitted || alive.has(e.to)));
      assert.ok(on, `${seed}: platform ${n.id} (chunk ${g.chunkOf(n)}) has a way down`);
    }
  }
});

test('perks: earned at a milestone, handed out on the next safe landing; one per fall', () => {
  const mode = new InfiniteMode('perk-landing', { worker: false });
  new Game(mode);
  const player = { grounded: false, dead: false, flying: false, modifiers: [], item: null, detachRope() {} };
  // Fall past three milestones without touching the ground.
  mode.maxDepth = perkDepth(2) + 10;
  mode.updatePerks(player);
  assert.ok(mode.perkEarned && !mode.pendingPerk, 'earned, not shown while falling');
  player.flying = true;
  player.grounded = true;
  mode.updatePerks(player);
  assert.ok(!mode.pendingPerk, 'not while flying');
  player.flying = false;
  player.dead = true;
  mode.updatePerks(player);
  assert.ok(!mode.pendingPerk, 'not when the landing killed the ball');
  player.dead = false;
  mode.updatePerks(player);
  assert.ok(mode.pendingPerk?.length, 'popup on a safe landing');
  mode.choosePerk({ player }, 0);
  assert.equal(player.modifiers.length + (player.item ? 1 : 0), 1, 'got the perk');
  // The milestones passed during that fall don't give more perks.
  mode.updatePerks(player);
  assert.ok(!mode.perkEarned && !mode.pendingPerk, 'one perk for the whole fall');
  assert.equal(mode.nextPerkDepth, perkDepth(3));
});

test('infinite score: the deepest point touching a platform, not where a fall goes', () => {
  const mode = new InfiniteMode('touch-score', { worker: false });
  const g = new Game(mode);
  const run = (n) => {
    for (let i = 0; i < n; i++) g.tick(emptyFrame(), new Set());
  };
  run(60);
  assert.ok(g.player.grounded);
  const start = mode.maxDepth;
  // Into open air far below the start, falling: the score doesn't follow.
  const b = g.player.body;
  b.setTransform(new Vec2(g.player.position.x, -200), 0);
  b.setLinearVelocity(new Vec2(0, -5));
  run(5);
  assert.ok(!g.player.grounded && -g.player.position.y > 200);
  assert.equal(mode.maxDepth, start, 'a fall alone does not raise the score');
  assert.equal(mode.depth(g), start, 'the HUD shows the score');
  // Land on a platform down there: now it counts.
  const pf = g.level.platforms.find((p) => p.bounds.maxY < -150 && p.bounds.maxX - p.bounds.minX > 4);
  const top = pf.outline.reduce((m, [, y]) => Math.max(m, y), -Infinity);
  b.setTransform(new Vec2((pf.bounds.minX + pf.bounds.maxX) / 2, top + 1.3), 0);
  b.setLinearVelocity(new Vec2(0, 0));
  run(40);
  assert.ok(mode.maxDepth > 150, `score after landing: ${mode.maxDepth.toFixed(1)}`);
  assert.ok(Math.abs(g.deepestTouch - mode.maxDepth) < 1e-9);
});
