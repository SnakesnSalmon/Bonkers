/**
 * Real-physics verification of generator transitions.
 *
 * The fairness estimate (fairness.js) is fast but approximate. This replays a
 * planned transition in the REAL game (Planck physics + the player
 * controller): the ball leaves the planned launch point with the planned
 * speed (and jump), steers in the air with left/right like a player toward
 * the planned aim point, brakes once it touches the target, and must land on
 * the target without dying. Runs headless (no DOM).
 */
import { Vec2 } from '../../../vendor/planck.mjs';
import { CONFIG as C } from '../../config.js';
import { wrapX, wrapDelta } from '../../core/wrap.js';
import { emptyFrame } from '../../input/input.js';
import { Game } from '../../core/game.js';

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

/**
 * @param {Game} game
 * @param {{launch:{x:number,y:number,n:{x:number,y:number},side:number}, speed:number, jump:boolean, jumpV:number, aimX:number}} plan
 * @param {object} from  Platform the ball leaves
 * @param {object} to    Platform it must land on
 * @returns {{ok:boolean, reason?:string}}
 */
export function replayTransition(game, plan, from, to) {
  const pl = game.player;
  const b = pl.body;
  game.mode.restart(game);
  const r = C.ball.BALL_RADIUS;
  const { launch: L, speed, jump, jumpV, aimX } = plan;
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
  pl.resetState();
  game.world.findNewContacts();

  const g = C.world.GRAVITY;
  const isTarget = (pf) => pf === to || (to.kind === 'goal' && pf?.kind === 'goal');
  const targetTop = to.bounds.maxY + r;
  let ux = sx; // unwrapped x in the plan's frame
  let lastX = b.getPosition().x;
  let touched = false;
  let landed = false;
  let settled = 0;
  let offTicks = 0;
  for (let i = 0; i < 600; i++) {
    const p = b.getPosition();
    const v = b.getLinearVelocity();
    if (!touched) for (const pf of touching(b)) if (isTarget(pf)) touched = true;
    let frame;
    if (touched) {
      frame = { ...emptyFrame(), right: v.x < -0.3, left: v.x > 0.3 }; // brake
    } else {
      const disc = v.y * v.y + 2 * g * Math.max(0, p.y - targetTop);
      const tRem = Math.max(0.08, (v.y + Math.sqrt(disc)) / g);
      const diff = (aimX - ux) / tRem - v.x;
      frame = { ...emptyFrame(), right: diff > 0.4, left: diff < -0.4 };
    }
    game.tick(frame, new Set());
    const np = b.getPosition();
    ux += wrapDelta(np.x - lastX);
    lastX = np.x;
    if (pl.dead) return { ok: false, reason: 'died' };
    if (landed) {
      // After a safe landing the transition is done once the ball settles or
      // leaves the target (rolling on is the next transition's business).
      if (![...touching(b)].some(isTarget)) {
        if (++offTicks > 6) return { ok: true };
      } else {
        offTicks = 0;
        if (++settled > 24) return { ok: true };
      }
    } else if (pl.grounded && pl.groundPlatform && pl.groundPlatform !== from) {
      if (!isTarget(pl.groundPlatform)) return { ok: false, reason: 'landed elsewhere' };
      landed = true;
    }
    if (!landed && np.y < to.bounds.minY - 6) return { ok: false, reason: 'fell past' };
  }
  return { ok: false, reason: 'timeout' };
}
