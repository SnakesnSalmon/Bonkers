/**
 * The player: a heavy rolling ball driven by a Planck.js dynamic body.
 *
 * Per fixed tick the game calls:
 *   preStep(frame, dt)  - apply input (forces, jumps) BEFORE the physics step
 *   postStep(dt)        - read contacts (ground state) and wrap x AFTER the step
 *
 * Movement rules (see config.js for the values):
 *  - Input accelerates the ball, but only up to CONTROL_SPEED_CAP in the push
 *    direction. Input never clamps speed: gravity/slopes can exceed the cap
 *    and there is no overall maximum speed.
 *  - On the ground the push is along the surface tangent and is applied as a
 *    force at the center PLUS the matching torque (I * a / r), so the ball
 *    accelerates at exactly the configured rate and its spin stays consistent
 *    with rolling regardless of friction. In the air only a (weaker) force is
 *    applied; spin is purely physical/visual.
 *  - Pushing against the motion brakes at a reduced rate (COUNTER_STEER_STRENGTH).
 *  - Jumps go along a blend of the surface normal and straight up, with coyote
 *    time, jump buffering and a variable height (see the jump section in config).
 *
 * Death (impact rule): on every NEW contact (Planck's begin-contact, which
 * fires before the collision is resolved, also inside the continuous-collision
 * pass), the ball's velocity relative to the surface is projected onto the
 * contact normal. If that head-on speed exceeds DEATH_IMPACT_SPEED the ball
 * dies. The tangential part is ignored, so fast landings along a slope are
 * survivable, and ongoing rolling contact is never re-checked. On floors,
 * ramps and walls the impact is also capped at the fall speed, so they only
 * ever ease an impact; ceilings use the plain rule (see config, death section).
 */
import { Vec2, Circle } from '../../vendor/planck.mjs';
import { CONFIG as C } from '../config.js';
import { computePlayerStats } from '../modifiers/stats.js';
import { forEachTouchingContact } from '../physics/world.js';
import { wrapX } from '../core/wrap.js';

const DEG = Math.PI / 180;

export class Player {
  /**
   * @param {import('planck').World} world
   * @param {{x:number, y:number}} spawn
   */
  constructor(world, spawn) {
    this.world = world;
    /** Owned modifiers, Milestone 5: [{ def, stacks }] */
    this.modifiers = [];
    this.body = world.createBody({
      type: 'dynamic',
      position: new Vec2(spawn.x, spawn.y),
      bullet: true, // continuous collision: fast falls never tunnel
      allowSleep: false,
      linearDamping: 0,
      angularDamping: 0,
    });
    this.body.setUserData({ player: this });
    this.fixture = null;
    this.bodyKey = '';
    this.stats = computePlayerStats(this.modifiers);
    this.applyBodyStats(this.stats);
    this.respawnId = 0;
    this.jumpCount = 0;
    this.dead = false;
    /** Set during a physics step when a lethal impact happens; the game acts on it after the step. */
    this.pendingDeath = null;
    /** Details of the impact that killed the ball (for the death effect). */
    this.deathInfo = null;
    /** Head-on speed of the most recent new contact (HUD/tuning readout). */
    this.lastImpact = 0;
    this.onBeginContact = (contact) => this.checkImpact(contact);
    world.on('begin-contact', this.onBeginContact);
    this.resetState();
  }

  destroy() {
    this.world.off('begin-contact', this.onBeginContact);
    this.world.destroyBody(this.body);
  }

  // ------------------------------------------------------------------
  // Setup
  // ------------------------------------------------------------------

  resetState() {
    this.grounded = false;
    this.groundNormal = { x: 0, y: 1 };
    this.lastGroundNormal = { x: 0, y: 1 };
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.groundLockout = 0;
    this.jumpActive = false; // inside the variable-height window of a jump
    this.jumpTime = 0;
    this.jumpDir = { x: 0, y: 1 };
    this.jumpBase = 0; // velocity along jumpDir the ball already had at takeoff
    this.prevJumpInput = false;
    this.prevDownInput = false;
    this.prevBrakeInput = false;
    this.airJumpsLeft = 0; // Double Jump: refilled on landing
    this.cooldowns = { groundPound: 0, airBrake: 0 }; // seconds left
    this.contactCount = 0;
    const p = this.body.getPosition();
    this.prevX = p.x;
    this.prevY = p.y;
    this.prevAngle = this.body.getAngle();
  }

  /** Teleport to a point at rest (restart / respawn). */
  respawn(spawn) {
    if (this.flying) this.setFlying(false);
    this.body.setTransform(new Vec2(spawn.x, spawn.y), 0);
    this.body.setLinearVelocity(new Vec2(0, 0));
    this.body.setAngularVelocity(0);
    this.body.setActive(true);
    this.dead = false;
    this.pendingDeath = null;
    this.deathInfo = null;
    this.lastImpact = 0;
    this.resetState();
    this.respawnId++;
  }

  /**
   * Kill the ball: take it out of the simulation (no collisions, no motion)
   * until the next respawn. The death effect is drawn from deathInfo.
   */
  die() {
    this.dead = true;
    this.deathInfo = this.pendingDeath;
    this.pendingDeath = null;
    this.body.setActive(false);
  }

  // ------------------------------------------------------------------
  // Impact rule
  // ------------------------------------------------------------------

  /** begin-contact listener: runs inside the physics step, before the collision is resolved. */
  checkImpact(contact) {
    if (this.dead || this.pendingDeath) return;
    const fa = contact.getFixtureA();
    const fb = contact.getFixtureB();
    const ballIsA = fa === this.fixture;
    if (!ballIsA && fb !== this.fixture) return; // not our ball
    if (fa.isSensor() || fb.isSensor()) return;
    const wm = contact.getWorldManifold(null);
    if (!wm || wm.pointCount === 0) return;

    // Normal pointing from the surface toward the ball (manifold normal is A -> B).
    const sign = ballIsA ? -1 : 1;
    const nx = wm.normal.x * sign;
    const ny = wm.normal.y * sign;
    const point = wm.points[0];
    const other = (ballIsA ? fb : fa).getBody();
    // Velocity of the ball relative to the surface at the contact point
    // (the surface term is zero for static platforms; moving ones come later).
    // Use the ball's CENTER velocity: the contact point also carries the spin,
    // which is purely tangential for a circle (so it never changes the head-on
    // part) but would corrupt the fall speed, e.g. a ball rolling into a wall
    // has its contact point spinning straight down.
    const vb = this.body.getLinearVelocity();
    const vo = other.getLinearVelocityFromWorldPoint(point);
    const relX = vb.x - vo.x;
    const relY = vb.y - vo.y;
    let impact = Math.max(0, -(relX * nx + relY * ny)); // head-on (approach) speed only
    // Floors/ramps/walls can only ease an impact, never make it worse than
    // landing flat at the same fall speed (which the danger warning shows).
    // The small tolerance lets exactly vertical walls (ny = 0) count at 90°.
    if (ny >= Math.cos(C.death.IMPACT_FALL_CAP_MAX_SLOPE * DEG) - 1e-6) {
      impact = Math.min(impact, Math.max(0, -relY));
    }
    this.lastImpact = impact;

    if (impact > this.stats.deathImpactSpeed) {
      const p = this.body.getPosition();
      this.pendingDeath = {
        x: p.x,
        y: p.y,
        vx: relX,
        vy: relY,
        nx,
        ny,
        impact,
        angle: this.body.getAngle(),
      };
    }
  }

  /** Downward speed right now (what the danger meter compares with DEATH_IMPACT_SPEED). */
  get fallSpeed() {
    return Math.max(0, -this.body.getLinearVelocity().y);
  }

  /**
   * Debug flight (F): the ball floats with no gravity, passes through
   * platforms (its fixture becomes a sensor, so there are no collisions,
   * impacts or ground contacts) and is steered in four directions at
   * FLIGHT_SPEED. Turning it off drops back into normal play, at rest.
   */
  setFlying(on) {
    if (this.dead || on === !!this.flying) return;
    this.flying = on;
    this.fixture.setSensor(on);
    this.body.setGravityScale(on ? 0 : 1);
    this.body.setLinearVelocity(new Vec2(0, 0));
    this.body.setAngularVelocity(0);
    this.resetState();
  }

  /** (Re)build the circle fixture when radius/mass/friction/restitution change. */
  applyBodyStats(s) {
    const key = `${s.radius}|${s.mass}|${s.friction}|${s.restitution}`;
    if (key === this.bodyKey) return;
    this.bodyKey = key;
    if (this.fixture) this.body.destroyFixture(this.fixture);
    const density = s.mass / (Math.PI * s.radius * s.radius);
    this.fixture = this.body.createFixture(new Circle(s.radius), {
      density,
      friction: s.friction,
      restitution: s.restitution,
    });
    if (this.flying) this.fixture.setSensor(true);
  }

  // ------------------------------------------------------------------
  // Fixed-tick update
  // ------------------------------------------------------------------

  /**
   * @param {import('../input/input.js').InputFrame} frame
   * @param {number} dt fixed timestep
   */
  preStep(frame, dt) {
    const s = (this.stats = computePlayerStats(this.modifiers));
    this.applyBodyStats(s);

    const p = this.body.getPosition();
    this.prevX = p.x;
    this.prevY = p.y;
    this.prevAngle = this.body.getAngle();

    if (this.flying) {
      // Debug flight: velocity straight from input, four directions.
      const sp = C.debug.FLIGHT_SPEED;
      const fx = (frame.right ? 1 : 0) - (frame.left ? 1 : 0);
      const fy = (frame.jump ? 1 : 0) - (frame.down ? 1 : 0);
      this.body.setLinearVelocity(new Vec2(fx * sp, fy * sp));
      this.prevJumpInput = frame.jump; // no jump fires when flight ends with jump held
      return;
    }

    // Jump press edge -> buffer.
    const jumpPressed = frame.jump && !this.prevJumpInput;
    this.prevJumpInput = frame.jump;
    if (jumpPressed) this.jumpBufferTimer = s.jumpBufferTime;

    // Left/right control.
    const dir = (frame.right ? 1 : 0) - (frame.left ? 1 : 0);
    if (dir !== 0) this.applyControl(dir, s, dt);

    // Rolling resistance (ground only).
    if (this.grounded && s.rollingDamping > 0) this.applyRollingDamping(s, dt);

    // Jump (grounded or within coyote time; buffered presses count).
    // Otherwise, in mid-air, a fresh press uses an air jump (Double Jump).
    const canJump = (this.grounded || this.coyoteTimer > 0) && this.groundLockout <= 0;
    if (this.jumpBufferTimer > 0 && canJump) this.startJump(s);
    else if (jumpPressed && !this.grounded && this.airJumpsLeft > 0) this.airJump(s);
    if (this.jumpActive) this.updateVariableJump(frame.jump, s, dt);

    this.updateAbilities(frame, s, dt);

    // Timers.
    this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
    this.groundLockout = Math.max(0, this.groundLockout - dt);
    if (!this.grounded) this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
  }

  /** Double Jump: a straight-up jump in mid-air at DOUBLE_JUMP_VELOCITY. */
  airJump(s) {
    const v = this.body.getLinearVelocity();
    this.body.setLinearVelocity(new Vec2(v.x, Math.max(v.y, s.airJumpVelocity)));
    this.airJumpsLeft--;
    this.jumpBufferTimer = 0;
    this.jumpActive = false;
    this.jumpCount++;
  }

  /**
   * Ground Pound (down, mid-air): slam down at GROUND_POUND_VELOCITY; the
   * landing still goes through the impact rule. Air Brake (Q, mid-air):
   * velocity x AIR_BRAKE_VELOCITY_MULT. Each has its own cooldown.
   */
  updateAbilities(frame, s, dt) {
    const downPressed = frame.down && !this.prevDownInput;
    const brakePressed = frame.brake && !this.prevBrakeInput;
    this.prevDownInput = frame.down;
    this.prevBrakeInput = frame.brake;
    const cd = this.cooldowns;
    cd.groundPound = Math.max(0, cd.groundPound - dt);
    cd.airBrake = Math.max(0, cd.airBrake - dt);
    if (this.grounded) return;
    if (downPressed && s.groundPound && cd.groundPound <= 0) {
      const v = this.body.getLinearVelocity();
      this.body.setLinearVelocity(new Vec2(v.x, Math.min(v.y, -s.groundPoundVelocity)));
      this.jumpActive = false;
      cd.groundPound = s.groundPoundCooldown;
    }
    if (brakePressed && s.airBrake && cd.airBrake <= 0) {
      const v = this.body.getLinearVelocity();
      this.body.setLinearVelocity(new Vec2(v.x * s.airBrakeMult, v.y * s.airBrakeMult));
      cd.airBrake = s.airBrakeCooldown;
    }
  }

  postStep(_dt) {
    this.updateGround();
    this.applyWrap();
  }

  // ------------------------------------------------------------------
  // Movement
  // ------------------------------------------------------------------

  applyControl(dir, s, dt) {
    const v = this.body.getLinearVelocity();
    let px;
    let py;
    let accel;
    if (this.grounded) {
      // Along the surface tangent (t = normal rotated -90°), in the input direction.
      const n = this.groundNormal;
      px = n.y * dir;
      py = -n.x * dir;
      accel = s.groundAccel;
    } else {
      px = dir;
      py = 0;
      accel = s.groundAccel * s.airControl;
    }
    const along = v.x * px + v.y * py;
    // Push only up to the control cap; above it input adds nothing.
    const push = (speed) => Math.min(accel, Math.max(0, (s.speedCap - speed) / dt));
    let a;
    if (along < 0) {
      // Counter-steer: brake gradually. If the brake reaches zero partway
      // through this step, spend the rest of the step accelerating the new
      // way. (Stopping exactly at zero instead can leave a tiny negative
      // rounding residue that stalls the ball forever.)
      const brake = accel * s.counterSteer;
      const stopDv = -along;
      if (stopDv >= brake * dt) {
        a = brake;
      } else {
        const remaining = 1 - stopDv / (brake * dt); // fraction of the step left after stopping
        a = stopDv / dt + push(0) * remaining;
      }
    } else {
      a = push(along);
    }
    if (a > 0) this.applyAcceleration(px * a, py * a);
  }

  applyRollingDamping(s, dt) {
    const n = this.groundNormal;
    const tx = n.y;
    const ty = -n.x;
    const v = this.body.getLinearVelocity();
    const vt = v.x * tx + v.y * ty;
    // Exact exponential decay of the tangential speed over one step.
    const a = (vt * (1 - Math.exp(-s.rollingDamping * dt))) / dt;
    this.applyAcceleration(-tx * a, -ty * a);
  }

  /**
   * Accelerate the ball's center by (ax, ay). On the ground, add the torque
   * that keeps rolling without slip (alpha = -a_t / r), so no friction is
   * needed to spin the ball up and the net acceleration is exactly (ax, ay).
   */
  applyAcceleration(ax, ay) {
    const body = this.body;
    const m = body.getMass();
    body.applyForceToCenter(new Vec2(m * ax, m * ay), true);
    if (this.grounded) {
      const n = this.groundNormal;
      const at = ax * n.y - ay * n.x; // component along tangent (n.y, -n.x)
      body.applyTorque((-body.getInertia() * at) / this.stats.radius, true);
    }
  }

  // ------------------------------------------------------------------
  // Jump
  // ------------------------------------------------------------------

  startJump(s) {
    const n = this.grounded ? this.groundNormal : this.lastGroundNormal;
    const b = s.jumpNormalBlend;
    let dx = n.x * b;
    let dy = n.y * b + (1 - b);
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;

    const v = this.body.getLinearVelocity();
    const along = v.x * dx + v.y * dy;
    // Keep any velocity the ball already has along the jump direction
    // (e.g. rolling up a ramp), drop velocity INTO the surface, then add the jump.
    // Ramp Launcher adds power when jumping off a slope.
    const onSlope = n.y < Math.cos(C.modifiers.RAMP_LAUNCHER_MIN_SLOPE * DEG);
    const power = s.jumpMax * (onSlope ? s.slopeJumpMult : 1);
    const base = Math.max(along, 0);
    const dv = base + power - along;
    this.body.setLinearVelocity(new Vec2(v.x + dx * dv, v.y + dy * dv));

    this.jumpActive = true;
    this.jumpTime = 0;
    this.jumpDir = { x: dx, y: dy };
    this.jumpBase = base;
    this.jumpBufferTimer = 0;
    this.coyoteTimer = 0;
    this.groundLockout = s.jumpGroundLockout;
    this.grounded = false;
    this.jumpCount++;
  }

  /**
   * While jump is held (up to JUMP_HOLD_TIME) the full jump continues. An early
   * release while still rising cuts the jump's extra velocity by
   * JUMP_CUT_MULTIPLIER, but never below JUMP_MIN_VELOCITY.
   */
  updateVariableJump(held, s, dt) {
    if (!held) {
      const v = this.body.getLinearVelocity();
      const d = this.jumpDir;
      const excess = v.x * d.x + v.y * d.y - this.jumpBase;
      if (excess > 0) {
        const cut = Math.max(excess * s.jumpCut, Math.min(excess, s.jumpMin));
        const dv = cut - excess;
        this.body.setLinearVelocity(new Vec2(v.x + d.x * dv, v.y + d.y * dv));
      }
      this.jumpActive = false;
      return;
    }
    this.jumpTime += dt;
    if (this.jumpTime >= s.jumpHoldTime) this.jumpActive = false;
  }

  // ------------------------------------------------------------------
  // Contacts & wrap
  // ------------------------------------------------------------------

  updateGround() {
    const minNormalY = Math.cos(this.stats.groundMaxSlopeAngle * DEG);
    let best = null;
    let bestBody = null;
    let count = 0;
    forEachTouchingContact(this.body, (n, other) => {
      count++;
      if (n.y >= minNormalY && (!best || n.y > best.y)) {
        best = n;
        bestBody = other;
      }
    });
    this.contactCount = count;
    if (best && this.groundLockout <= 0) {
      this.grounded = true;
      this.groundNormal = best;
      this.lastGroundNormal = best;
      this.coyoteTimer = this.stats.coyoteTime;
      this.airJumpsLeft = this.stats.airJumps;
      /** The platform the ball is standing on (goal detection etc.). */
      this.groundPlatform = bestBody?.getUserData()?.platform ?? null;
    } else {
      this.grounded = false;
      this.groundPlatform = null;
    }
  }

  /** Keep x in [0, STAGE_WIDTH): leaving one side enters the other, velocity unchanged. */
  applyWrap() {
    // Copy the numbers: getPosition() returns Planck's live Vec2, which
    // setPosition() overwrites in place.
    const { x, y } = this.body.getPosition();
    const wx = wrapX(x);
    if (wx === x) return;
    this.body.setPosition(new Vec2(wx, y));
    this.prevX += wx - x; // shift the previous pose too, so render interpolation stays continuous
    // Register contacts with the ghost bodies now, not one step late.
    this.world.findNewContacts();
  }

  // ------------------------------------------------------------------
  // Read-only views
  // ------------------------------------------------------------------

  get position() {
    return this.body.getPosition();
  }
  get velocity() {
    return this.body.getLinearVelocity();
  }
  get angle() {
    return this.body.getAngle();
  }
  get radius() {
    return this.stats.radius;
  }
}
