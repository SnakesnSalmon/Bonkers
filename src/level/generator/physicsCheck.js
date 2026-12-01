/**
 * Real-physics verification of generator transitions.
 *
 * The fairness estimate (fairness.js) is fast but approximate. This replays a
 * planned transition in the REAL game (Planck physics + the player
 * controller): the ball leaves the planned launch point with the planned
 * speed (and jump), steers in the air with left/right like a player toward
 * the planned aim point, brakes once it touches the target, and must land on
 * the target without dying. Runs headless (no DOM).
 *
 * Assist plans (Infinite assist gaps) also give the ball the assist (a
 * modifier at 1 stack, or the item at level 1) and press its key at the
 * planned moment: jump (Double Jump), Q (Air Brake) or the item key
 * (Placeable Platform, Rope). On the rope the ball pumps toward the target
 * and lets go with a jump at the planned moment (or slides off). After
 * landing on a placed platform it goes on from there with the plan's second
 * leg.
 */
import { Vec2 } from '../../../vendor/planck.mjs';
import { CONFIG as C } from '../../config.js';
import { wrapX, wrapDelta } from '../../core/wrap.js';
import { emptyFrame } from '../../input/input.js';
import { Game } from '../../core/game.js';
import { MODIFIER_BY_ID } from '../../modifiers/definitions.js';
import { computePlayerStats } from '../../modifiers/stats.js';
import { ITEM_BY_ID, newItem } from '../../items/definitions.js';
import { removePlaced } from '../../items/useItems.js';

/** A bare Game holding a level definition, for replays. */
export function replayGame(levelDef) {
  return new Game({
    setup(game) {
      game.loadLevel(levelDef);
      game.spawnPlayer();
    },
    tick() {},
    restart(game) {
      game.player.respawn(game.level.spawn);
    },
    afterDeath() {},
  });
}

function* touching(body) {
  for (let ce = body.getContactList(); ce; ce = ce.next) {
    if (ce.contact.isTouching()) yield ce.other.getUserData()?.platform;
  }
}

/** Put the ball at a launch point, moving as planned (rolling, or jumping). Returns the start x. */
function launchBall(game, L, speed, jump, jumpV) {
  const pl = game.player;
  const b = pl.body;
  const r = C.ball.BALL_RADIUS;
  const n = L.n;
  const side = L.side;
  let vx = (side > 0 ? n.y : -n.y) * speed;
  let vy = (side > 0 ? -n.x : n.x) * speed;
  if (jump) {
    const blend = C.jump.JUMP_NORMAL_BLEND;
    let dx = n.x * blend;
    let dy = n.y * blend + (1 - blend);
    const len = Math.hypot(dx, dy);
    dx /= len;
    dy /= len;
    const along = vx * dx + vy * dy;
    const dv = Math.max(along, 0) + jumpV - along;
    vx += dx * dv;
    vy += dy * dv;
  }
  const sx = L.x + n.x * r;
  const sy = L.y + n.y * r;
  b.setTransform(new Vec2(wrapX(sx), sy), 0);
  // Fresh collision state: drop every contact (and its cached solver data)
  // left from the previous replay, so the outcome doesn't depend on history.
  b.setActive(false);
  b.setActive(true);
  b.setLinearVelocity(new Vec2(vx, vy));
  b.setAngularVelocity(jump ? 0 : -(side > 0 ? speed : -speed) / r);
  game.world.findNewContacts();
  return sx;
}

/**
 * @param {Game} game
 * @param {{launch:{x:number,y:number,n:{x:number,y:number},side:number}, speed:number, jump:boolean, jumpV:number, aimX:number,
 *          act?:{kind:string, t:number}, release?:number|null, second?:object}} plan
 * @param {object} from  Platform the ball leaves
 * @param {object} to    Platform it must land on
 * @param {{id:string, kind:string}|null} [assist]  the assist to use (see assists.js)
 * @returns {{ok:boolean, reason?:string}}
 */
export function replayTransition(game, plan, from, to, assist = null) {
  game.mode.restart(game); // (may build a new world and ball: take the player after it)
  const pl = game.player;
  const b = pl.body;
  for (const p of game.placed.slice()) removePlaced(game, p.platform);
  // The assist (or none).
  pl.modifiers = assist && MODIFIER_BY_ID[assist.id] ? [{ def: MODIFIER_BY_ID[assist.id], stacks: 1 }] : [];
  pl.item = assist && ITEM_BY_ID[assist.id] ? newItem(ITEM_BY_ID[assist.id], 1) : null;
  const dt = C.world.FIXED_TIMESTEP;
  const r = C.ball.BALL_RADIUS;
  let leg = plan;
  let sx = launchBall(game, leg.launch, leg.speed, leg.jump, leg.jumpV);
  pl.resetState();
  pl.airJumpsLeft = computePlayerStats(pl.modifiers).airJumps; // left a platform: air jumps are full

  const act = plan.act ?? null;
  const actTick = act ? Math.max(1, Math.round(act.t / dt)) : -1;
  const releaseTick = act?.kind === 'rope' && plan.release !== null && plan.release !== undefined ? actTick + Math.round(plan.release / dt) : -1;
  const g = C.world.GRAVITY;
  const isTarget = (pf) => pf === to || (to.kind === 'goal' && pf?.kind === 'goal');
  const targetTop = to.bounds.maxY + r;
  let ux = sx; // unwrapped x in the plan's frame
  let lastX = b.getPosition().x;
  let touched = false;
  let landed = false;
  let settled = 0;
  let offTicks = 0;
  let onPlaced = 0; // ticks standing on a placed platform (Placeable Platform assist)
  let leaving = from; // the platform the current leg leaves
  const maxTicks = assist ? 900 : 600; // assist plans take longer (rope swings, a second leg)
  for (let i = 0; i < maxTicks; i++) {
    const p = b.getPosition();
    const v = b.getLinearVelocity();
    if (!touched) for (const pf of touching(b)) if (isTarget(pf)) touched = true;
    let frame;
    if (touched) {
      frame = { ...emptyFrame(), right: v.x < -0.3, left: v.x > 0.3 }; // brake
    } else if (pl.rope) {
      // On the rope: pump toward the target.
      frame = { ...emptyFrame(), right: leg.aimX > ux, left: leg.aimX < ux };
    } else {
      const disc = v.y * v.y + 2 * g * Math.max(0, p.y - targetTop);
      const tRem = Math.max(0.08, (v.y + Math.sqrt(disc)) / g);
      const diff = (leg.aimX - ux) / tRem - v.x;
      frame = { ...emptyFrame(), right: diff > 0.4, left: diff < -0.4 };
    }
    if (i === actTick) {
      if (act.kind === 'airJump') frame.jump = true;
      else if (act.kind === 'brake') frame.brake = true;
      else if (act.kind === 'platform' || act.kind === 'rope') frame.item = true;
    }
    if (i === releaseTick && pl.rope) frame.jump = true;
    game.tick(frame, new Set());
    const np = b.getPosition();
    ux += wrapDelta(np.x - lastX);
    lastX = np.x;
    if (pl.dead) return { ok: false, reason: 'died' };
    if (act?.kind === 'rope' && i === actTick && !pl.rope) return { ok: false, reason: 'rope missed' };
    // Placeable Platform: landed on it; after a moment, the second leg starts from it.
    if (plan.second && leg === plan && pl.grounded && pl.groundPlatform?.kind === 'placed') {
      if (++onPlaced > 8) {
        leaving = pl.groundPlatform;
        leg = plan.second;
        sx = launchBall(game, leg.launch, leg.speed, leg.jump, leg.jumpV);
        pl.resetState();
        ux = sx;
        lastX = b.getPosition().x;
      }
      continue;
    }
    if (landed) {
      // After a safe landing the transition is done once the ball settles or
      // leaves the target (rolling on is the next transition's business).
      if (![...touching(b)].some(isTarget)) {
        if (++offTicks > 6) return { ok: true };
      } else {
        offTicks = 0;
        if (++settled > 24) return { ok: true };
      }
    } else if (pl.grounded && pl.groundPlatform && pl.groundPlatform !== leaving && pl.groundPlatform !== from) {
      if (!isTarget(pl.groundPlatform)) return { ok: false, reason: 'landed elsewhere' };
      landed = true;
    }
    if (!landed && np.y < to.bounds.minY - 6) return { ok: false, reason: 'fell past' };
  }
  return { ok: false, reason: 'timeout' };
}
