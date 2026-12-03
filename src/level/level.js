/**
 * Level: turns platform definitions into physics bodies.
 *
 * Wrap-around: the stage is a cylinder. A platform whose bounds come within
 * WRAP_GHOST_MARGIN of a stage edge (or that extends past one) gets extra
 * "ghost" bodies offset by ±STAGE_WIDTH, so the ball (whose x is always kept in
 * [0, STAGE_WIDTH)) collides seamlessly across the edge.
 */
import { Vec2, Polygon } from '../../vendor/planck.mjs';
import { CONFIG as C } from '../config.js';

export class Level {
  /**
   * @param {import('planck').World} world
   * @param {object} def
   * @param {import('../platforms/platform.js').Platform[]} def.platforms
   * @param {{x:number, y:number}} def.spawn  ball spawn point (center)
   * @param {{x:number, y:number, text:string}[]} [def.labels]  world-space text (test level)
   * @param {string} [def.name]
   */
  constructor(world, def) {
    this.world = world;
    this.name = def.name ?? 'level';
    this.platforms = [];
    /** platform -> its bodies in THIS world (a Platform can be in several worlds at once). */
    this.bodies = new Map();
    this.spawn = { ...def.spawn };
    this.labels = def.labels ?? [];
    /** Generator debug data (path guides, trajectories) and report, if generated. */
    this.debug = def.debug ?? null;
    this.report = def.report ?? null;
    this.bottomY = Infinity;
    this.topY = -Infinity;
    for (const p of def.platforms) this.addPlatform(p);
  }

  addPlatform(platform) {
    const W = C.world.STAGE_WIDTH;
    const margin = C.world.WRAP_GHOST_MARGIN;
    const { minX, maxX, minY, maxY } = platform.bounds;
    // Every copy (offset k * W) that reaches into the band the ball can
    // occupy, [-margin, W + margin], gets a physics body.
    const bodies = [];
    // No wrap-around (a level rule): just the platform itself.
    const ks = C.world.WRAP_AROUND ? [-2, -1, 0, 1, 2] : [0];
    for (const k of ks) {
      const lo = minX + k * W;
      const hi = maxX + k * W;
      if (hi < -margin || lo > W + margin) continue;
      bodies.push(this.createBody(platform, k * W));
    }
    this.bodies.set(platform, bodies);
    this.platforms.push(platform);
    this.bottomY = Math.min(this.bottomY, minY);
    this.topY = Math.max(this.topY, maxY);
  }

  createBody(platform, offsetX) {
    const body = this.world.createBody({ type: 'static', position: new Vec2(offsetX, 0) });
    body.setUserData({ platform, offsetX, ghost: offsetX !== 0 });
    const { friction, restitution } = platform.surface;
    for (const part of platform.parts) {
      const shape = new Polygon(part.map(([x, y]) => new Vec2(x, y)));
      body.createFixture(shape, { friction, restitution, density: 0 });
    }
    return body;
  }

  /** Per-tick platform logic (moving platforms later). */
  update(dt) {
    for (const p of this.platforms) p.update(dt);
  }

  /** Take a platform out of this level (Infinite mode drops chunks far above). */
  removePlatform(platform) {
    for (const b of this.bodies.get(platform) ?? []) this.world.destroyBody(b);
    this.bodies.delete(platform);
    const i = this.platforms.indexOf(platform);
    if (i >= 0) this.platforms.splice(i, 1);
  }

  destroy() {
    for (const bodies of this.bodies.values()) for (const b of bodies) this.world.destroyBody(b);
    this.bodies.clear();
    this.platforms = [];
  }
}
