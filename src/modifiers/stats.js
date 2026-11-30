/**
 * Effective player stats = base values from CONFIG, then modified by the
 * run's modifiers (see definitions.js).
 *
 * The player reads ONLY these stats, never CONFIG directly, so modifiers
 * change any of them in one place. Stats are recomputed every tick, so the
 * live tuning panel applies immediately.
 */
import { CONFIG as C } from '../config.js';

/**
 * @param {{def: {apply: (stats: object, stacks: number) => void}, stacks: number}[]} [modifiers]
 */
export function computePlayerStats(modifiers = []) {
  const s = {
    // Ball
    radius: C.ball.BALL_RADIUS,
    mass: C.ball.BALL_MASS,
    friction: C.ball.BALL_FRICTION,
    restitution: C.ball.BALL_RESTITUTION,
    rollingDamping: C.ball.BALL_ROLLING_DAMPING,
    // Movement
    groundAccel: C.movement.GROUND_ACCELERATION,
    speedCap: C.movement.CONTROL_SPEED_CAP,
    counterSteer: C.movement.COUNTER_STEER_STRENGTH,
    airControl: C.movement.AIR_CONTROL_MULTIPLIER,
    groundMaxSlopeAngle: C.movement.GROUND_MAX_SLOPE_ANGLE,
    // Jump
    jumpMin: C.jump.JUMP_MIN_VELOCITY,
    jumpMax: C.jump.JUMP_MAX_VELOCITY,
    jumpHoldTime: C.jump.JUMP_HOLD_TIME,
    jumpCut: C.jump.JUMP_CUT_MULTIPLIER,
    jumpNormalBlend: C.jump.JUMP_NORMAL_BLEND,
    coyoteTime: C.jump.COYOTE_TIME,
    jumpBufferTime: C.jump.JUMP_BUFFER_TIME,
    jumpGroundLockout: C.jump.JUMP_GROUND_LOCKOUT,
    slopeJumpMult: 1, // Ramp Launcher: jump power when jumping off a slope
    airJumps: 0, // Double Jump
    airJumpVelocity: 0,
    // Abilities (Ground Pound, Air Brake) and info (Danger Sense)
    groundPound: false,
    groundPoundVelocity: 0,
    groundPoundCooldown: 0,
    airBrake: false,
    airBrakeMult: 1,
    airBrakeCooldown: 0,
    dangerSense: false,
    dangerSenseRange: 0,
    // Death
    deathImpactSpeed: C.death.DEATH_IMPACT_SPEED,
  };
  for (const m of modifiers) m.def.apply(s, m.stacks);
  return s;
}
