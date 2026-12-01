/**
 * Milestone 6: assist gaps (Infinite, deep down) and the guaranteed assist offer.
 * Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG as C } from '../src/config.js';
import { hashSeed, Rng } from '../src/core/rng.js';
import { Game } from '../src/core/game.js';
import { InfiniteGenerator } from '../src/level/generator/infiniteGenerator.js';
import { ability } from '../src/level/generator/fairness.js';
import { replayGame, replayTransition } from '../src/level/generator/physicsCheck.js';
import { InfiniteMode } from '../src/modes/infiniteMode.js';
import { guaranteeAssist, rollPerkChoices } from '../src/modifiers/perks.js';
import { ITEM_BY_ID, newItem } from '../src/items/definitions.js';
import { MODIFIER_BY_ID } from '../src/modifiers/definitions.js';

const H = C.world.CHUNK_HEIGHT;

test('assist gaps: only past ASSIST_REQUIRED_START_DEPTH; impossible for the base ball; each listed assist clears it in real physics', () => {
  // 'assist-1' has its first assist gap at about depth 3130 (chunk 62).
  const g = new InfiniteGenerator(hashSeed('assist-1'));
  g.start();
  const last = Math.ceil(C.infinite.ASSIST_REQUIRED_START_DEPTH / H) + 3;
  for (let k = 0; k <= last; k++) {
    g.chunk(k);
    if (k > 4) g.releaseAbove(k - 4);
  }
  const gaps = g.edges.filter((e) => e.assist);
  assert.ok(gaps.length >= 1, `found ${gaps.length} assist gap(s)`);
  for (const e of g.debug.edges.filter((d) => d.assist)) {
    assert.ok(-e.assist.y >= C.infinite.ASSIST_REQUIRED_START_DEPTH, `assist gap at depth ${(-e.assist.y).toFixed(0)}`);
  }
  for (const e of gaps) {
    assert.ok(e.assist.ways.length >= C.infinite.ASSIST_MIN_SOLUTIONS, `${e.assist.ways.length} assists clear it`);
    assert.ok(e.assist.margin > 1 && e.assist.margin <= C.infinite.MAX_FAIRNESS_MARGIN + 1e-9);
    assert.ok(!g.evaluate(e.from, e.side, e.to, ability(1)).ok, 'the base ball (full ability) cannot make it');
    // Replay every listed assist in a world with the platforms around it.
    const y = e.plan.launch.y;
    const near = g.nodes.filter((n) => n.platform && n.bounds.minY < y + 30 && n.bounds.maxY > y - 60).map((n) => n.platform);
    const world = replayGame({ name: 'assist', platforms: near, spawn: { x: 0, y: 0 } });
    for (const w of e.assist.ways) {
      const res = replayTransition(world, w.plan, e.from.platform, e.to.platform, { id: w.id, kind: w.kind });
      assert.ok(res.ok, `${w.id} clears the gap in real physics (${res.reason ?? ''})`);
    }
    // ...and without any assist, the same launch fails.
    const none = replayTransition(world, e.plan, e.from.platform, e.to.platform);
    assert.ok(!none.ok, 'without an assist the planned way fails');
  }
});

test('guaranteed assist offer: one card clears what lies ahead (unless already owned); Double Jump only as a last resort', () => {
  const rng = new Rng(3);
  for (let i = 0; i < 200; i++) {
    const owned = new Map();
    const ch = guaranteeAssist(rng, rollPerkChoices(rng, owned, null), owned, null, ['rope', 'airBrake', 'doubleJump']);
    assert.equal(ch.length, C.perks.PERK_CHOICE_COUNT);
    const ok = ch.filter((c) => c.assist);
    assert.ok(ok.length >= 1, 'an assist is offered');
    for (const c of ok) assert.ok(['rope', 'airBrake', 'doubleJump'].includes((c.def ?? c.item).id));
    const keys = ch.map((c) => c.category + (c.def ?? c.item).id);
    assert.equal(new Set(keys).size, keys.length, 'still no duplicates');
    // Forced (not naturally rolled) offers never pick Double Jump while others clear it.
    const forced = ch[ch.length - 1];
    if (forced.assist && !ch.slice(0, -1).some((c) => c.assist)) assert.notEqual((forced.def ?? forced.item).id, 'doubleJump');
  }
  // Only Double Jump clears it: that's what is offered.
  const only = guaranteeAssist(new Rng(9), rollPerkChoices(new Rng(9), new Map(), null), new Map(), null, ['doubleJump']);
  assert.ok(only.some((c) => c.def?.id === 'doubleJump'));
});

test('infinite mode: the popup guarantees an assist for upcoming gaps the player cannot clear', () => {
  const mode = new InfiniteMode('guarantee', { worker: false });
  const g = new Game(mode);
  const player = { grounded: true, dead: false, flying: false, modifiers: [], item: null, detachRope() {} };
  // A (pretend) assist gap below, cleared only by Rope or Air Brake.
  mode.assistGaps.push({ chunk: 3, y: -150, ids: ['rope', 'airBrake'] });
  mode.maxDepth = mode.nextPerkDepth + 1;
  mode.updatePerks(player);
  assert.ok(mode.pendingPerk?.some((c) => c.assist && ['rope', 'airBrake'].includes((c.def ?? c.item).id)), 'offered');
  mode.choosePerk(g, 0);
  // Already holding the Rope: no guarantee needed.
  player.item = newItem(ITEM_BY_ID.rope, 1);
  assert.deepEqual(mode.assistNeeds(player), []);
  player.item = null;
  player.modifiers = [{ def: MODIFIER_BY_ID.airBrake, stacks: 1 }];
  assert.deepEqual(mode.assistNeeds(player), []);
});
