/**
 * Milestone 6: items (Checkpoint, Placeable Platform, Rope), item perks.
 * Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vec2 } from '../vendor/planck.mjs';
import { CONFIG as C } from '../src/config.js';
import { Rng } from '../src/core/rng.js';
import { Game } from '../src/core/game.js';
import { emptyFrame } from '../src/input/input.js';
import { Platform } from '../src/platforms/platform.js';
import { replayGame } from '../src/level/generator/physicsCheck.js';
import { InfiniteMode } from '../src/modes/infiniteMode.js';
import { respawnAtCheckpoint } from '../src/items/useItems.js';
import { ITEM_BY_ID, newItem, upgradeItem, ropeLength } from '../src/items/definitions.js';
import { rollPerkChoices } from '../src/modifiers/perks.js';
import { MODIFIER_BY_ID } from '../src/modifiers/definitions.js';

const DT = C.world.FIXED_TIMESTEP;
const H = C.world.CHUNK_HEIGHT;

const box = (x0, x1, y0, y1) => new Platform({ outline: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });

/** A small world: a floor far below and optional extra platforms. */
function world(extra = []) {
  const g = replayGame({ name: 'items', platforms: [box(0, 60, -60, -59), ...extra], spawn: { x: 30, y: 10 } });
  return g;
}

function put(g, x, y, vx = 0, vy = 0) {
  const b = g.player.body;
  b.setTransform(new Vec2(x, y), 0);
  b.setLinearVelocity(new Vec2(vx, vy));
  b.setAngularVelocity(0);
  g.player.resetState();
}

const run = (g, n, f = {}) => {
  for (let i = 0; i < n; i++) g.tick({ ...emptyFrame(), ...f }, new Set());
};
const press = (g, f = { item: true }) => {
  run(g, 1, f);
  run(g, 1); // release
};

test('placeable platform: appears under the ball mid-fall, uses a charge, item gone when empty', () => {
  const g = world();
  g.player.item = newItem(ITEM_BY_ID.platform, 2);
  assert.equal(g.player.item.charges, C.items.PLATFORM_CHARGES_BY_LEVEL[1]);
  put(g, 30, 0, 0, -8);
  press(g);
  assert.equal(g.placed.length, 1, 'one placed platform');
  const pf = g.placed[0].platform;
  assert.equal(pf.kind, 'placed');
  assert.ok(Math.abs(pf.bounds.maxX - pf.bounds.minX - C.items.PLACED_PLATFORM_WIDTH_BY_LEVEL[1]) < 1e-9, 'level-2 width');
  run(g, 30);
  assert.ok(!g.player.dead, 'a slow landing on it is safe');
  assert.ok(g.player.grounded && g.player.groundPlatform === pf, 'standing on the placed platform');
  assert.equal(g.player.item.charges, 1);
  put(g, 30, -10, 0, -5);
  press(g);
  assert.equal(g.player.item, null, 'out of charges: the item is gone');
});

test('placeable platform: the impact rule still applies (too fast = death)', () => {
  const g = world();
  g.player.item = newItem(ITEM_BY_ID.platform, 1);
  put(g, 30, 0, 0, -(C.death.DEATH_IMPACT_SPEED + 5));
  press(g);
  run(g, 5);
  assert.ok(g.player.dead, 'landing on it head-on above the lethal speed kills');
});

test('checkpoint: only planted on the ground; death respawns there at rest until the respawns run out', () => {
  // A mode that does what Stage/Infinite do on death: the checkpoint first.
  const g = new Game({
    setup(game) {
      game.loadLevel({ name: 'cp', platforms: [box(10, 50, -1, 0), box(0, 60, -60, -59)], spawn: { x: 30, y: 10 } });
      game.spawnPlayer();
    },
    tick() {},
    restart(game) {
      game.player.respawn(game.level.spawn);
    },
    afterDeath(game) {
      if (!respawnAtCheckpoint(game)) this.restart(game);
    },
  });
  g.player.item = newItem(ITEM_BY_ID.checkpoint, 2);
  put(g, 30, 5, 0, 0);
  press(g); // mid-air: nothing
  assert.equal(g.player.item.checkpoint, null);
  run(g, 120);
  assert.ok(g.player.grounded);
  press(g);
  const cp = g.player.item.checkpoint;
  assert.ok(cp && Math.abs(cp.x - 30) < 0.5, 'planted where the ball stands');
  for (let life = 2; life >= 1; life--) {
    put(g, 45, -30, 0, 0);
    g.killPlayer();
    run(g, Math.ceil(C.death.DEATH_RESTART_DELAY / DT) + 2);
    assert.ok(!g.player.dead, 'respawned');
    const p = g.player.position;
    assert.ok(Math.hypot(p.x - cp.x, p.y - cp.y) < 0.3, 'at the checkpoint');
    assert.equal(g.player.item?.charges ?? 0, life - 1);
  }
  assert.equal(g.player.item, null, 'used up');
});

test('rope: attaches overhead, removes speed along the rope, slides down and lets go at its end', () => {
  const g = world([box(20, 40, 20, 21)]);
  g.player.item = newItem(ITEM_BY_ID.rope, 1);
  put(g, 30, 13, 5, -10);
  press(g);
  const pl = g.player;
  assert.ok(pl.rope, 'attached');
  const a = pl.ropeAnchor;
  assert.ok(Math.abs(a.y - 20) < 0.05 && Math.abs(a.x - 30) < 1, `anchor on the platform's underside (${a.x.toFixed(2)}, ${a.y.toFixed(2)})`);
  // Attach: radial (vertical) part gone, the rest x ROPE_ATTACH_SPEED_MULT (then a tick of gravity/swing).
  assert.ok(pl.velocity.x > 0 && pl.velocity.x < 5 * C.items.ROPE_ATTACH_SPEED_MULT + 0.5, `vx=${pl.velocity.x.toFixed(2)}`);
  let maxD = 0;
  let ticks = 0;
  while (pl.rope && ticks < 2000) {
    run(g, 1);
    ticks++;
    const p = pl.position;
    const an = pl.ropeAnchor ?? a;
    maxD = Math.max(maxD, Math.hypot(p.x - an.x, p.y - an.y) - (pl.rope?.length ?? ropeLength(1)));
  }
  assert.ok(!pl.rope, 'slid off the end');
  assert.ok(maxD < 0.05, `never beyond the rope's length (+${maxD.toFixed(3)})`);
  const expect = (ropeLength(1) - 7) / C.items.ROPE_SLIDE_SPEED;
  assert.ok(Math.abs(ticks * DT - expect) < 0.4, `slide time ${(ticks * DT).toFixed(2)} s ≈ ${expect.toFixed(2)} s`);
  assert.ok(!pl.dead, 'rope jerks never kill');
});

test('rope: jump lets go with ROPE_JUMP_VELOCITY; miss = short cooldown; Double Jump not spent', () => {
  const g = world([box(20, 40, 20, 21)]);
  const pl = g.player;
  pl.item = newItem(ITEM_BY_ID.rope, 1);
  pl.modifiers = [{ def: MODIFIER_BY_ID.doubleJump, stacks: 1 }];
  run(g, 1);
  put(g, 30, 14, 0, 0);
  pl.airJumpsLeft = 1;
  press(g);
  assert.ok(pl.rope);
  run(g, 40, { right: true }); // pump the swing
  assert.ok(pl.velocity.x > 1, 'swing pumped to the right');
  press(g, { jump: true });
  assert.ok(!pl.rope, 'let go');
  assert.ok(pl.velocity.y > C.items.ROPE_JUMP_VELOCITY * (1 - C.jump.JUMP_NORMAL_BLEND) * 0.8, `jumped (vy=${pl.velocity.y.toFixed(1)})`);
  assert.equal(pl.airJumpsLeft, 1, 'the rope jump did not use the air jump');

  // Nothing overhead: a miss.
  put(g, 30, -40, 0, 0);
  pl.cooldowns.rope = 0;
  press(g);
  assert.ok(!pl.rope, 'nothing in range');
  assert.ok(pl.cooldowns.rope > 0 && pl.cooldowns.rope <= C.items.ROPE_MISS_COOLDOWN, 'miss cooldown');
});

test('rope: works across the wrap seam (anchor follows the wrapped ball)', () => {
  const W = C.world.STAGE_WIDTH;
  const g = replayGame({ name: 'wrap', platforms: [box(W - 10, W + 10, 20, 21), box(0, W, -60, -59)], spawn: { x: 5, y: 0 } });
  const pl = g.player;
  pl.item = newItem(ITEM_BY_ID.rope, 3);
  put(g, W - 1.5, 13, 0, 0);
  press(g);
  assert.ok(pl.rope, 'attached near the seam');
  let wrapped = false;
  let maxD = 0;
  for (let i = 0; i < 240 && pl.rope; i++) {
    run(g, 1, { right: true });
    const p = pl.position;
    if (p.x < 10) wrapped = true;
    const an = pl.ropeAnchor;
    if (an) maxD = Math.max(maxD, Math.hypot(p.x - an.x, p.y - an.y) - pl.rope.length);
  }
  assert.ok(wrapped, 'swung across the seam');
  assert.ok(maxD < 0.05, `rope length held across the wrap (+${maxD.toFixed(3)})`);
});

test('item perks: items and upgrades in the popup; never the held item; upgrades only below max level', () => {
  const rng = new Rng(7);
  let sawItem = false;
  let sawUpgrade = false;
  for (let i = 0; i < 300; i++) {
    const held = i % 3 === 0 ? null : newItem(ITEM_BY_ID.rope, i % 3 === 1 ? 1 : C.items.ITEM_MAX_LEVEL);
    const ch = rollPerkChoices(rng, new Map(), held);
    assert.equal(ch.length, C.perks.PERK_CHOICE_COUNT);
    const keys = ch.map((c) => c.category + ':' + (c.def ?? c.item).id);
    assert.equal(new Set(keys).size, keys.length, 'no duplicates');
    for (const c of ch) {
      if (c.category === 'item') {
        sawItem = true;
        assert.notEqual(c.item, held?.def, 'never offers the item already held');
        assert.equal(!!c.replaces, !!held, 'warns when it replaces the held item');
      }
      if (c.category === 'upgrade') {
        sawUpgrade = true;
        assert.ok(held && held.level < C.items.ITEM_MAX_LEVEL && c.item === held.def && c.level === held.level + 1);
      }
    }
  }
  assert.ok(sawItem && sawUpgrade);
  // Upgrades add the new level's extra charges.
  const it = newItem(ITEM_BY_ID.checkpoint, 1);
  it.charges = 0;
  upgradeItem(it);
  assert.equal(it.charges, C.items.CHECKPOINT_RESPAWNS_BY_LEVEL[1] - C.items.CHECKPOINT_RESPAWNS_BY_LEVEL[0]);
});

test('infinite: a checkpoint respawn brings back the released chunks around it', () => {
  const mode = new InfiniteMode('cp-restore', { worker: false });
  const g = new Game(mode);
  const pl = g.player;
  run(g, 90);
  assert.ok(pl.grounded, 'on the start platform');
  pl.item = newItem(ITEM_BY_ID.checkpoint, 1);
  press(g);
  const cp = pl.item.checkpoint;
  assert.ok(cp);
  const startPlatforms = mode.loaded.get(0).slice();
  // Dive 6 chunks: the top chunks are released (and archived).
  pl.setFlying(true);
  pl.body.setTransform(new Vec2(cp.x, -6.3 * H), 0);
  run(g, 1);
  assert.ok(!mode.loaded.has(0), 'chunk 0 released');
  pl.setFlying(false);
  g.killPlayer();
  run(g, Math.ceil(C.death.DEATH_RESTART_DELAY / DT) + 2);
  assert.ok(!mode.over, 'the run goes on');
  assert.ok(Math.hypot(pl.position.x - cp.x, pl.position.y - cp.y) < 0.3, 'respawned at the checkpoint');
  assert.ok(mode.loaded.has(0), 'chunk 0 is back');
  for (const p of startPlatforms) assert.ok(g.level.bodies.has(p), 'its platforms are in the world again');
  run(g, 60);
  assert.ok(!pl.dead && pl.grounded, 'standing at the checkpoint');
  assert.equal(pl.item, null, 'the single respawn is used up');
});

test('falling at a lethal speed: the rope and Double Jump do nothing (no saving a fatal fall)', () => {
  const lethal = C.death.DEATH_IMPACT_SPEED * C.death.ABILITY_LOCK_RATIO;
  // Rope: a platform overhead in reach. Too fast: no rope, no cooldown, the fall goes on.
  let g = world([box(20, 40, 20, 21)]);
  let pl = g.player;
  pl.item = newItem(ITEM_BY_ID.rope, 1);
  run(g, 1);
  put(g, 30, 13, 0, -(lethal + 2));
  assert.ok(pl.tooFastToSave);
  press(g);
  assert.ok(!pl.rope, 'the rope did not fire');
  assert.equal(pl.cooldowns.rope, 0, 'and costs nothing: it works again once slower');
  assert.ok(pl.velocity.y < -lethal, 'still falling fast');
  // Just under the limit it still works.
  put(g, 30, 13, 0, -(lethal - 2));
  assert.ok(!pl.tooFastToSave);
  press(g);
  assert.ok(pl.rope, 'below the limit the rope catches');

  // Double Jump: too fast, the jump press does nothing and the air jump is kept.
  g = world();
  pl = g.player;
  pl.modifiers = [{ def: MODIFIER_BY_ID.doubleJump, stacks: 1 }];
  run(g, 1);
  put(g, 30, 0, 0, -(lethal + 2));
  pl.airJumpsLeft = 1;
  press(g, { jump: true });
  assert.equal(pl.airJumpsLeft, 1, 'not used');
  assert.ok(pl.velocity.y < -lethal, `no jump (vy=${pl.velocity.y.toFixed(1)})`);
  put(g, 30, 0, 0, -(lethal - 2));
  pl.airJumpsLeft = 1;
  press(g, { jump: true });
  assert.equal(pl.airJumpsLeft, 0, 'used below the limit');
  assert.ok(pl.velocity.y > 0, `jumped (vy=${pl.velocity.y.toFixed(1)})`);
});
