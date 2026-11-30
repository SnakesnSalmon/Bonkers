/**
 * Thin wrapper around the Planck.js (Box2D) world: creation, fixed stepping,
 * and contact helpers. All physics runs at CONFIG.world.FIXED_TIMESTEP so a
 * given seed + input log always produces the same result.
 */
import { World, Vec2, Settings, WorldManifold } from '../../vendor/planck.mjs';
import { CONFIG as C } from '../config.js';

// Reused by forEachTouchingContact so ground checks allocate nothing per tick.
const sharedManifold = new WorldManifold();

export function createPhysicsWorld() {
  // Global engine limit on how far a body may move in one step. See config.
  Settings.maxTranslation = C.world.MAX_TRANSLATION_PER_STEP;
  return new World({ gravity: new Vec2(0, -C.world.GRAVITY) });
}

/** Advance the world by exactly one fixed step. */
export function stepPhysics(world, dt) {
  // Keep live-tuned values in sync (cheap; these are just field writes).
  Settings.maxTranslation = C.world.MAX_TRANSLATION_PER_STEP;
  const g = world.getGravity();
  if (g.y !== -C.world.GRAVITY) world.setGravity(new Vec2(0, -C.world.GRAVITY));
  world.step(dt, C.world.VELOCITY_ITERATIONS, C.world.POSITION_ITERATIONS);
}

/**
 * Visit every touching, enabled, non-sensor contact on `body`, passing the
 * contact normal oriented to point FROM the other surface TOWARD `body`, the
 * other body, and the contact itself.
 */
export function forEachTouchingContact(body, visit) {
  for (let ce = body.getContactList(); ce; ce = ce.next) {
    const contact = ce.contact;
    if (!contact.isTouching() || !contact.isEnabled()) continue;
    const fa = contact.getFixtureA();
    const fb = contact.getFixtureB();
    if (fa.isSensor() || fb.isSensor()) continue;
    sharedManifold.pointCount = 0; // Planck leaves it untouched when there are no points
    const wm = contact.getWorldManifold(sharedManifold);
    if (!wm || wm.pointCount === 0) continue;
    // Box2D's manifold normal points from fixture A to fixture B.
    const sign = fa.getBody() === body ? -1 : 1;
    visit({ x: wm.normal.x * sign, y: wm.normal.y * sign }, ce.other, contact);
  }
}
