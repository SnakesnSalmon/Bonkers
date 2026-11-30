/**
 * Effective player stats = base values from CONFIG, then modified by the
 * run's modifiers (Milestone 5).
 *
 * The player reads ONLY these stats, never CONFIG directly, so modifiers
 * (Heavyweight, Overdrive, Spring Legs, ...) can change any of them in one
 * place. Stats are recomputed every tick, so the live tuning panel applies
 * immediately.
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
    // Death (Milestone 2)
    deathImpactSpeed: C.death.DEATH_IMPACT_SPEED,
  };
  // Milestone 5: data-driven modifier definitions apply their per-stack effect.
  for (const m of modifiers) m.def.apply(s, m.stacks);
  return s;
}
