/**
 * Headless checks of the Milestone 1 movement model against the config.
 * Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vec2 } from '../vendor/planck.mjs';
import { CONFIG as C } from '../src/config.js';
import { Game } from '../src/core/game.js';
import { TestMode } from '../src/modes/testMode.js';
import { emptyFrame } from '../src/input/input.js';

const DT = C.world.FIXED_TIMESTEP;
const secs = (s) => Math.round(s / DT);

function newGame() {
  return new Game(new TestMode());
}

/** Run n ticks; input(i) returns a partial frame. onTick(game, i) is called after each tick. */
function run(game, n, input = () => ({}), onTick = () => {}) {
  for (let i = 0; i < n; i++) {
    game.tick({ ...emptyFrame(), ...input(i) }, new Set());
    onTick(game, i);
  }
}

/** Put the ball somewhere with a given velocity, rolling consistently if on a flat floor. */
function place(game, x, y, vx = 0, vy = 0) {
  const b = game.player.body;
  b.setTransform(new Vec2(x, y), 0);
  b.setLinearVelocity(new Vec2(vx, vy));
  b.setAngularVelocity(-vx / C.ball.BALL_RADIUS);
  game.player.resetState();
}

test('input accelerates the ball up to CONTROL_SPEED_CAP and not beyond', () => {
  const g = newGame();
  run(g, secs(0.3)); // settle on the start block
  let maxVx = 0;
  run(g, secs(1.1), () => ({ right: true }), (gm) => (maxVx = Math.max(maxVx, gm.player.velocity.x)));
  const vx = g.player.velocity.x;
  assert.ok(g.player.grounded, 'still on the start runway');
  assert.ok(vx > C.movement.CONTROL_SPEED_CAP - 0.5, `reached the cap (vx=${vx.toFixed(2)})`);
  assert.ok(maxVx <= C.movement.CONTROL_SPEED_CAP + 1e-6, `never above the cap (max=${maxVx})`);
  // Rolling, not sliding: spin matches speed (omega = -v / r).
  const w = g.player.body.getAngularVelocity();
  assert.ok(Math.abs(w + vx / C.ball.BALL_RADIUS) < 0.5, `rolls without slipping (w=${w.toFixed(2)})`);
});

test('ground acceleration matches GROUND_ACCELERATION', () => {
  const g = newGame();
  run(g, secs(0.3));
  run(g, secs(0.25), () => ({ right: true }));
  const expected = C.movement.GROUND_ACCELERATION * 0.25;
  const vx = g.player.velocity.x;
  assert.ok(Math.abs(vx - expected) < 0.25, `vx=${vx.toFixed(2)} expected≈${expected}`);
});

test('counter-steer brakes at GROUND_ACCELERATION * COUNTER_STEER_STRENGTH', () => {
  const g = newGame();
  place(g, 22, 1.0, 14, 0);
  run(g, 2); // settle contact
  const v0 = g.player.velocity.x;
  run(g, secs(0.25), () => ({ left: true }));
  const decel = (v0 - g.player.velocity.x) / 0.25;
  const expected = C.movement.GROUND_ACCELERATION * C.movement.COUNTER_STEER_STRENGTH;
  assert.ok(Math.abs(decel - expected) < 0.6, `decel=${decel.toFixed(2)} expected≈${expected}`);
});

test('reversing direction never stalls at zero speed', () => {
  // Regression: braking used to stop at exactly zero, and a tiny negative
  // rounding residue then kept the ball "braking" forever while held.
  // Exact repro: roll left into the lowest step, bounce, then hold right.
  const g = newGame();
  run(g, secs(0.3));
  run(g, secs(0.5), () => ({ left: true }));
  run(g, secs(0.5), () => ({ left: true, right: true }));
  run(g, secs(0.6), () => ({ right: true }));
  assert.ok(g.player.velocity.x > 5, `moving right again (vx=${g.player.velocity.x.toFixed(3)})`);

  // Slow leftward drift on flat ground, on the ground and in the air.
  for (const [y, label] of [[1.0, 'ground'], [30, 'air']]) {
    for (const v0 of [-0.3, -1e-12, -3]) {
      const gm = newGame();
      place(gm, 30, y, v0, 0);
      run(gm, secs(1), () => ({ right: true })); // air braking is weak: 0.56 s to stop from -3
      assert.ok(gm.player.velocity.x > 1, `${label}, v0=${v0}: vx=${gm.player.velocity.x.toFixed(3)}`);
    }
  }
});

test('air control is GROUND_ACCELERATION * AIR_CONTROL_MULTIPLIER', () => {
  const g = newGame();
  place(g, 50, 30, 0, 0); // open air
  run(g, secs(0.5), () => ({ right: true }));
  const expected = C.movement.GROUND_ACCELERATION * C.movement.AIR_CONTROL_MULTIPLIER * 0.5;
  assert.ok(!g.player.grounded);
  assert.ok(Math.abs(g.player.velocity.x - expected) < 0.05, `vx=${g.player.velocity.x}`);
});

function jumpPeak(holdTicks) {
  const g = newGame();
  run(g, secs(0.3));
  const y0 = g.player.position.y;
  let peak = y0;
  run(g, secs(1.5), (i) => ({ jump: i < holdTicks }), (gm) => (peak = Math.max(peak, gm.player.position.y)));
  return peak - y0;
}

test('variable jump: tap = short hop, hold = high jump', () => {
  const g = C.world.GRAVITY;
  const tap = jumpPeak(1);
  const full = jumpPeak(secs(1));
  const minH = C.jump.JUMP_MIN_VELOCITY ** 2 / (2 * g);
  const maxH = C.jump.JUMP_MAX_VELOCITY ** 2 / (2 * g);
  assert.ok(Math.abs(tap - minH) < 0.3, `tap height ${tap.toFixed(2)} ≈ ${minH.toFixed(2)}`);
  assert.ok(Math.abs(full - maxH) < 0.2, `full height ${full.toFixed(2)} ≈ ${maxH.toFixed(2)}`);
  const mid = jumpPeak(secs(C.jump.JUMP_HOLD_TIME / 2));
  assert.ok(mid > tap && mid < full, `half hold ${mid.toFixed(2)} is in between`);
});

test('no jump in mid-air; coyote time allows a late jump; buffer allows an early one', () => {
  // Mid-air press does nothing.
  let g = newGame();
  place(g, 50, 30, 0, 0);
  run(g, 1);
  run(g, 3, () => ({ jump: true }));
  assert.ok(g.player.velocity.y < 0, 'still falling');

  // Coyote: roll off the start block's right edge, press jump a few ticks later.
  g = newGame();
  place(g, 38.5, 1.0, 10, 0);
  let leftAt = -1;
  run(g, secs(0.5), () => ({}), (gm, i) => {
    if (leftAt < 0 && !gm.player.grounded) leftAt = i;
  });
  // replay with a jump shortly after leaving the edge
  g = newGame();
  place(g, 38.5, 1.0, 10, 0);
  const pressAt = leftAt + Math.max(1, secs(C.jump.COYOTE_TIME) - 3);
  run(g, pressAt + 1);
  run(g, 2, () => ({ jump: true }));
  assert.ok(g.player.velocity.y > 5, `coyote jump fired (vy=${g.player.velocity.y.toFixed(2)})`);

  // Buffer: a short press shortly BEFORE landing still jumps on landing...
  const dropFrom = () => {
    const gm = newGame();
    place(gm, 25, 3, 0, 0); // 2 units above the floor
    return gm;
  };
  g = dropFrom();
  let landAt = -1;
  run(g, secs(1), () => ({}), (gm, i) => {
    if (landAt < 0 && gm.player.grounded) landAt = i;
  });
  const bufferTicks = secs(C.jump.JUMP_BUFFER_TIME);
  const tryPress = (ticksBeforeLanding) => {
    const gm = dropFrom();
    const at = landAt - ticksBeforeLanding;
    run(gm, secs(1), (i) => ({ jump: i >= at && i < at + 2 }));
    return gm.player.jumpCount > 0;
  };
  assert.ok(tryPress(bufferTicks - 3), 'buffered jump fired on landing');
  // ...but not one pressed long before.
  assert.ok(!tryPress(bufferTicks + 6), 'stale press is ignored');
});

test('wrap-around: rolling across x = STAGE_WIDTH is seamless', () => {
  const g = newGame();
  // Band 1 flat spans x 56..72 (wraps to 0..12), top at y = -13.
  place(g, 57, -12.0, 12, 0);
  run(g, 3);
  let wrapped = false;
  let minY = Infinity;
  let maxY = -Infinity;
  let airborneTicks = 0;
  const W = C.world.STAGE_WIDTH;
  run(g, secs(0.5), () => ({}), (gm) => {
    const p = gm.player.position;
    assert.ok(p.x >= 0 && p.x < W, 'x stays in [0, W)');
    if (p.x < 10) wrapped = true;
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
    if (!gm.player.grounded) airborneTicks++;
  });
  assert.ok(wrapped, 'crossed the seam');
  assert.ok(maxY - minY < 0.02, `no bump at the seam (dy=${(maxY - minY).toFixed(4)})`);
  assert.ok(airborneTicks === 0, `never left the ground (${airborneTicks} ticks airborne)`);
  assert.ok(Math.abs(g.player.velocity.x - 12) < 0.3, 'velocity unchanged across the wrap');
});

test('wrap-around: render interpolation never jumps across the stage', () => {
  // Regression: on the wrap tick prevX must be shifted with the ball, or the
  // interpolated render position lands mid-stage for a frame.
  const W = C.world.STAGE_WIDTH;
  for (const vx of [12, -12]) {
    const g = newGame();
    // Band 1 flat spans x 56..72 (wraps to 0..12): start near the seam on it.
    place(g, vx > 0 ? 59.5 : 0.5, -12.0, vx, 0);
    let wraps = 0;
    let lastX = g.player.position.x;
    run(g, secs(0.3), () => ({}), (gm) => {
      const pl = gm.player;
      const x = pl.position.x;
      if (Math.abs(x - lastX) > W / 2) wraps++;
      lastX = x;
      assert.ok(Math.abs(x - pl.prevX) < 1, `prev/current pose stay adjacent (prevX=${pl.prevX}, x=${x})`);
    });
    assert.equal(wraps, 1, `crossed the seam once (vx=${vx})`);
  }
});

test('gravity on slopes carries the ball past the control cap', () => {
  const g = newGame();
  // Band 3 runway: top from (46, -27) to (66, -33).
  place(g, 48.3, -26.6, 0, 0);
  let maxSpeed = 0;
  run(g, secs(1.6), () => ({ right: true }), (gm) => {
    const v = gm.player.velocity;
    maxSpeed = Math.max(maxSpeed, Math.hypot(v.x, v.y));
  });
  assert.ok(maxSpeed > C.movement.CONTROL_SPEED_CAP + 1, `speed ${maxSpeed.toFixed(2)} exceeds the cap`);
});

test('determinism: same inputs give bit-identical results', () => {
  const script = (i) => ({
    right: i % 400 < 260,
    left: i % 400 > 300,
    jump: i % 97 < 20,
  });
  const snap = (g) => {
    const b = g.player.body;
    const p = b.getPosition();
    const v = b.getLinearVelocity();
    return [p.x, p.y, v.x, v.y, b.getAngle(), b.getAngularVelocity()];
  };
  const a = newGame();
  const b = newGame();
  run(a, 2400, script);
  run(b, 2400, script);
  assert.deepEqual(snap(a), snap(b));
});
