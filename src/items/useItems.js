/**
 * Using items (E / Shift / the ITEM button), once per fixed tick, before the
 * player's own input (see Game.tick). Deterministic: everything here depends
 * only on the input frame and the game state.
 *
 *  - Checkpoint: plant it where the ball stands (not mid-air). Death then
 *    respawns the ball there at rest (respawnAtCheckpoint) until the respawns
 *    run out; then the item is gone. Pressing again on the ground moves it
 *    (CHECKPOINT_MOVABLE).
 *  - Placeable Platform: a flat platform right under the ball, even
 *    mid-fall. The landing goes through the normal impact rule. Lasts
 *    PLACED_PLATFORM_LIFETIME seconds (0 = for good). Gone when out of charges.
 *  - Rope: fires upward; attaches to the nearest platform surface inside the
 *    aim cone and within reach (wrapped: rays also hit the wrap ghost bodies).
 *    Pressing again while attached lets go. It can't be fired while the ball
 *    falls at a lethal speed (Player.tooFastToSave). The swinging itself is
 *    in player.js.
 */
import { Vec2 } from '../../vendor/planck.mjs';
import { CONFIG as C } from '../config.js';
import { Platform } from '../platforms/platform.js';
import { ropeLength, placedPlatformWidth } from './definitions.js';

const DEG = Math.PI / 180;

/** @param {import('../core/game.js').Game} game */
export function updateItems(game, frame, dt) {
  const player = game.player;
  const pressed = frame.item && !player.prevItemInput;
  player.prevItemInput = frame.item;
  player.cooldowns.rope = Math.max(0, (player.cooldowns.rope ?? 0) - dt);

  // Placed platforms with a lifetime.
  for (const pl of game.placed.slice()) {
    if (game.tickCount >= pl.expireTick) removePlaced(game, pl.platform);
  }
  // The rope's anchor went away (its chunk was released, or a placed platform expired).
  if (player.rope && !game.level.bodies.has(player.rope.platform)) player.detachRope();

  const item = player.item;
  if (!pressed || !item || player.dead || player.flying) return;
  if (item.def.id === 'checkpoint') {
    if (!player.grounded) return;
    if (item.checkpoint && !C.items.CHECKPOINT_MOVABLE) return;
    const p = player.position;
    item.checkpoint = { x: p.x, y: p.y + 0.05 };
    game.mode.onCheckpointPlaced?.(game, item.checkpoint);
  } else if (item.def.id === 'platform') {
    if (!(item.charges > 0)) return;
    placePlatform(game, placedPlatformWidth(item.level));
    item.charges--;
    if (item.charges <= 0) player.item = null;
  } else if (item.def.id === 'rope') {
    if (player.rope) {
      player.detachRope();
      return;
    }
    if (player.cooldowns.rope > 0) return;
    // Already falling at a lethal speed: the rope can't catch the ball.
    if (player.tooFastToSave) {
      player.ropeMissTick = game.tickCount;
      return;
    }
    const hit = aimRope(game, ropeLength(item.level));
    if (hit) {
      player.attachRope(hit, ropeLength(item.level));
      player.cooldowns.rope = C.items.ROPE_COOLDOWN;
    } else {
      player.cooldowns.rope = C.items.ROPE_MISS_COOLDOWN;
      player.ropeMissTick = game.tickCount; // presentation: a short "miss" flick
    }
  }
}

/** A flat platform directly under the ball (the ball is not moved). */
export function placePlatform(game, width) {
  const player = game.player;
  const p = player.position;
  const top = p.y - player.radius - C.items.PLACED_PLATFORM_GAP;
  const t = C.items.PLACED_PLATFORM_THICKNESS;
  const x0 = p.x - width / 2;
  const x1 = p.x + width / 2;
  const platform = new Platform({
    outline: [
      [x0, top - t],
      [x1, top - t],
      [x1, top],
      [x0, top],
    ],
    kind: 'placed',
  });
  game.level.addPlatform(platform);
  const life = C.items.PLACED_PLATFORM_LIFETIME;
  game.placed.push({ platform, expireTick: life > 0 ? game.tickCount + Math.round(life / C.world.FIXED_TIMESTEP) : Infinity });
  game.mode.onPlatformPlaced?.(game, platform);
  return platform;
}

export function removePlaced(game, platform) {
  game.level.removePlatform(platform);
  game.placed = game.placed.filter((pl) => pl.platform !== platform);
  game.mode.onPlatformRemoved?.(game, platform);
}

/**
 * Rope aim: ROPE_AIM_RAYS rays across the upward cone (ROPE_AIM_CONE_ANGLE
 * wide, centered on straight up), each up to `length` long. The nearest hit on
 * a platform wins. Returns {x, y, platform} or null.
 */
export function aimRope(game, length) {
  const player = game.player;
  const p = player.position;
  const from = new Vec2(p.x, p.y);
  const half = (C.items.ROPE_AIM_CONE_ANGLE / 2) * DEG;
  const n = Math.max(2, C.items.ROPE_AIM_RAYS);
  let best = null;
  for (let i = 0; i < n; i++) {
    const a = -half + (2 * half * i) / (n - 1);
    const to = new Vec2(p.x + Math.sin(a) * length, p.y + Math.cos(a) * length);
    game.world.rayCast(from, to, (fixture, point, _normal, fraction) => {
      const data = fixture.getBody().getUserData();
      if (!data?.platform || fixture.isSensor()) return -1; // the ball itself: ignore
      if (!best || fraction * length < best.d) best = { x: point.x, y: point.y, d: fraction * length, platform: data.platform };
      return fraction; // keep looking for something closer along this ray
    });
  }
  return best;
}

/**
 * Death with a planted Checkpoint that has respawns left: respawn there at
 * rest (instead of the mode's usual outcome). Returns true if it happened.
 */
export function respawnAtCheckpoint(game) {
  const player = game.player;
  const item = player.item;
  if (!item || item.def.id !== 'checkpoint' || !item.checkpoint || !(item.charges > 0)) return false;
  item.charges--;
  const cp = item.checkpoint;
  game.mode.beforeCheckpointRespawn?.(game, cp);
  player.respawn(cp);
  if (item.charges <= 0) player.item = null; // used up
  return true;
}

/** Full restart from the top (Stage / test level): placed platforms go, the checkpoint is picked up again. */
export function clearItemPlacements(game) {
  for (const pl of game.placed.slice()) removePlaced(game, pl.platform);
  if (game.player.item) game.player.item.checkpoint = null;
}
