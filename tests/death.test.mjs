/**
 * Headless checks of the Milestone 2 impact-based death rule and restart.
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
const KILL = C.death.DEATH_IMPACT_SPEED;

function newGame() {
  const g = new Game(new TestMode());
  for (let i = 0; i < secs(0.2); i++) g.tick(emptyFrame(), new Set()); // settle
  return g;
}

function run(game, n, input = () => ({}), onTick = () => {}) {
  for (let i = 0; i < n; i++) {
    game.tick({ ...emptyFrame(), ...input(i) }, new Set());
    onTick(game, i);
  }
}

function place(game, x, y, vx, vy, w = 0) {
  const b = game.player.body;
  b.setTransform(new Vec2(x, y), 0);
  b.setLinearVelocity(new Vec2(vx, vy));
  b.setAngularVelocity(w);
  game.player.resetState();
}

/** Run until the ball dies or n ticks pass; returns true if it died. */
function diesWithin(game, n) {
  for (let i = 0; i < n; i++) {
    game.tick(emptyFrame(), new Set());
    if (game.player.dead) return true;
  }
  return false;
}

test('flat landing: dies above DEATH_IMPACT_SPEED, survives below', () => {
  // Start block floor top is y = 0; ball center 0.3 above contact height.
  let g = newGame();
  place(g, 25, 1.3, 0, -(KILL + 4));
  assert.ok(diesWithin(g, secs(0.2)), 'lethal flat landing kills');
  assert.ok(g.player.deathInfo.impact > KILL);

  g = newGame();
  place(g, 25, 1.3, 0, -(KILL - 3));
  let maxImpact = 0;
  run(g, secs(0.3), () => ({}), (gm) => (maxImpact = Math.max(maxImpact, gm.player.lastImpact)));
  assert.ok(!g.player.dead, 'landing just under the limit is survivable');
  assert.ok(maxImpact > KILL - 4 && maxImpact < KILL, `impact ${maxImpact}`);
});

test('walls: capped at the fall speed; ceilings: plain head-on rule', () => {
  // End floor: right wall face at x = 54 (top y = -36), floor top at y = -42.
  let g = newGame();
  place(g, 52.5, -41, KILL + 5, 0, -(KILL + 5));
  assert.ok(!diesWithin(g, secs(0.2)), 'rolling fast into a wall survives (no fall speed)');

  // Hitting the wall fast while also falling faster than lethal still kills.
  g = newGame();
  place(g, 52.5, -37.6, KILL + 10, -(KILL + 5));
  assert.ok(diesWithin(g, secs(0.1)), 'fast + falling fast into a wall kills');
  assert.ok(g.player.deathInfo.nx < -0.9, 'it was the wall, not the floor');

  // Ceiling: underside of the start block at y = -1.5.
  g = newGame();
  place(g, 30, -3.2, 0, KILL + 5);
  assert.ok(diesWithin(g, secs(0.1)), 'flying up into a ceiling too fast kills');
});

test('a fast landing along a slope survives and keeps its speed', () => {
  let g;

  // Band 3 runway: top from (46, -27) to (66, -33). Land on it moving 40 u/s
  // along the slope, approaching it at only 5 u/s.
  const d = { x: 20, y: -6 };
  const len = Math.hypot(d.x, d.y);
  const t = { x: d.x / len, y: d.y / len };
  const n = { x: -t.y, y: t.x }; // upward normal of the runway
  const topY = -27 - 6 * (4 / 20); // at x = 50
  g = newGame();
  place(g, 50 + n.x * 1.3, topY + n.y * 1.3, t.x * 40 - n.x * 5, t.y * 40 - n.y * 5);
  assert.ok(!diesWithin(g, secs(0.3)), 'fast landing along a slope survives');
  const v = g.player.velocity;
  assert.ok(Math.hypot(v.x, v.y) > 30, 'and keeps its speed');
});

test('ramps only ease impacts: never worse than a flat landing at the same fall speed', () => {
  // Band 3 runway: top from (46, -27) down to (66, -33), i.e. it rises to the LEFT.
  const len = Math.hypot(20, 6);
  const n = { x: 6 / len, y: 20 / len }; // upward normal
  const topY = (x) => -27 - 6 * ((x - 46) / 20);
  const onRunway = (g, x, vx, vy) => place(g, x + n.x * 1.3, topY(x) + n.y * 1.3, vx, vy);

  // Falling faster than lethal but moving downhill: the ramp eases it below the limit.
  let g = newGame();
  onRunway(g, 52, 10, -(KILL + 3));
  assert.ok(!diesWithin(g, secs(0.2)), 'eased landing survives (a flat landing would kill)');

  // Fall speed below lethal, but moving uphill into the ramp: the head-on speed is
  // higher than the fall speed, and that extra is not counted.
  g = newGame();
  onRunway(g, 56, -20, -(KILL - 3));
  assert.ok(!diesWithin(g, secs(0.2)), 'a ramp facing the ball never adds to the impact');
  assert.ok(g.player.lastImpact <= KILL - 3 + 0.5, `impact capped at the fall speed (${g.player.lastImpact.toFixed(1)})`);

  // Horizontal flight straight into a ramp: no fall speed, no death.
  // Bowl right slope (45°) from (42, -22) up to (46, -18); floor top at -22.
  g = newGame();
  place(g, 40, -19.5, KILL + 15, 0);
  assert.ok(!diesWithin(g, secs(0.2)), 'flying horizontally into a ramp survives');

  // Still lethal when both the fall speed and the head-on speed are too high.
  g = newGame();
  onRunway(g, 52, 0, -(KILL + 8));
  assert.ok(diesWithin(g, secs(0.2)), 'a hard enough ramp landing still kills');
});

test('fast free fall and fast rolling never kill by themselves', () => {
  let g = newGame();
  place(g, 50, 200, 0, -80);
  assert.ok(!diesWithin(g, secs(1)), 'falling at 80+ u/s in open air is fine');

  g = newGame();
  place(g, 20, 1.0, 35, 0, -35); // rolling far above the death speed on the start runway
  let maxSpeed = 0;
  run(g, secs(0.4), () => ({}), (gm) => (maxSpeed = Math.max(maxSpeed, Math.abs(gm.player.velocity.x))));
  assert.ok(!g.player.dead && maxSpeed > KILL, 'rolling contact is never re-checked');
});

test('very fast impacts are caught by continuous collision', () => {
  const g = newGame();
  place(g, 25, 6, 0, -150); // would cross the floor in ~4 steps without CCD
  assert.ok(diesWithin(g, secs(0.1)), 'dies instead of tunnelling');
  assert.ok(g.player.position.y > -1.5, 'ball did not pass through the floor');
});

test('death: input ignored, full restart after DEATH_RESTART_DELAY', () => {
  const g = newGame();
  const spawn = g.level.spawn;
  place(g, 30, 1.3, 0, -(KILL + 10));
  assert.ok(diesWithin(g, secs(0.2)));
  assert.equal(g.deaths, 1);
  const deadAt = { ...g.player.position };

  run(g, secs(C.death.DEATH_RESTART_DELAY) - 2, () => ({ right: true, jump: true }));
  assert.ok(g.player.dead, 'still dead during the delay');
  assert.equal(g.player.position.x, deadAt.x, 'ball frozen while dead');

  run(g, 3);
  assert.ok(!g.player.dead, 'respawned');
  assert.ok(Math.abs(g.player.position.x - spawn.x) < 0.05 && Math.abs(g.player.position.y - spawn.y) < 0.1, 'back at the start');
  assert.equal(g.deaths, 1);
});

test('R during the death delay restarts immediately', () => {
  const g = newGame();
  place(g, 30, 1.3, 0, -(KILL + 10));
  assert.ok(diesWithin(g, secs(0.2)));
  g.tick(emptyFrame(), new Set(['restart']));
  assert.ok(!g.player.dead);
});

test('determinism holds across deaths and restarts', () => {
  const script = (i) => ({ right: i % 300 < 200, jump: i % 150 < 40 });
  const play = () => {
    const g = new Game(new TestMode());
    run(g, 3600, script);
    const b = g.player.body;
    return [g.deaths, b.getPosition().x, b.getPosition().y, b.getLinearVelocity().x, b.getAngle()];
  };
  assert.deepEqual(play(), play());
});
