/**
 * Modifier definitions (data-driven; add new ones here).
 *
 * Each modifier: id, name, group (ball / movement / jump / death), icon,
 * rarity (from CONFIG.perks.MODIFIER_RARITY), a description for a given stack
 * count, and apply(stats, stacks), which changes the player's stats. Values
 * come from CONFIG.modifiers and stack per pick: multipliers compound
 * (mult ^ stacks), bonuses add (bonus * stacks). Picks are capped at
 * MODIFIER_MAX_STACK. No modifier has a downside (Heavyweight/Featherweight
 * are trade-offs).
 */
import { CONFIG as C } from '../config.js';

const M = () => C.modifiers;
const pct = (mult) => `${mult >= 1 ? '+' : '−'}${Math.round(Math.abs(mult - 1) * 100)}%`;
const num = (v) => (Math.round(v * 100) / 100).toString();

export const MODIFIERS = [
  // --- Ball -----------------------------------------------------------------
  {
    id: 'heavyweight',
    name: 'Heavyweight',
    group: 'ball',
    icon: '🏋',
    describe: (s) => `Mass ${pct(M().HEAVYWEIGHT_MASS_MULT ** s)}. Keeps momentum, slower to start.`,
    apply: (st, s) => (st.mass *= M().HEAVYWEIGHT_MASS_MULT ** s),
  },
  {
    id: 'featherweight',
    name: 'Featherweight',
    group: 'ball',
    icon: '🪶',
    describe: (s) => `Mass ${pct(M().FEATHERWEIGHT_MASS_MULT ** s)}. Quicker control, less momentum.`,
    apply: (st, s) => (st.mass *= M().FEATHERWEIGHT_MASS_MULT ** s),
  },
  {
    id: 'grippy',
    name: 'Grippy',
    group: 'ball',
    icon: '🧲',
    describe: (s) => `Friction +${num(M().GRIPPY_FRICTION_BONUS * s)}.`,
    apply: (st, s) => (st.friction += M().GRIPPY_FRICTION_BONUS * s),
  },
  {
    id: 'rubberShell',
    name: 'Rubber Shell',
    group: 'ball',
    icon: '🏀',
    describe: (s) => `Bounciness +${num(M().RUBBER_RESTITUTION_BONUS * s)}.`,
    apply: (st, s) => (st.restitution += M().RUBBER_RESTITUTION_BONUS * s),
  },
  {
    id: 'compact',
    name: 'Compact',
    group: 'ball',
    icon: '🔹',
    describe: (s) => `Size ${pct(M().COMPACT_RADIUS_MULT ** s)}.`,
    apply: (st, s) => (st.radius *= M().COMPACT_RADIUS_MULT ** s),
  },
  {
    id: 'momentumKeeper',
    name: 'Momentum Keeper',
    group: 'ball',
    icon: '♾',
    describe: (s) => `Rolling slowdown ${pct(M().MOMENTUM_KEEPER_DAMPING_MULT ** s)}.`,
    apply: (st, s) => (st.rollingDamping *= M().MOMENTUM_KEEPER_DAMPING_MULT ** s),
  },
  // --- Movement -------------------------------------------------------------
  {
    id: 'quickStart',
    name: 'Quick Start',
    group: 'movement',
    icon: '⚡',
    describe: (s) => `Ground acceleration ${pct(M().QUICK_START_ACCEL_MULT ** s)}.`,
    apply: (st, s) => (st.groundAccel *= M().QUICK_START_ACCEL_MULT ** s),
  },
  {
    id: 'overdrive',
    name: 'Overdrive',
    group: 'movement',
    icon: '🚀',
    describe: (s) => `Top controlled speed ${pct(M().OVERDRIVE_CAP_MULT ** s)}.`,
    apply: (st, s) => (st.speedCap *= M().OVERDRIVE_CAP_MULT ** s),
  },
  {
    id: 'airSteering',
    name: 'Air Steering',
    group: 'movement',
    icon: '🪁',
    describe: (s) => `Air control +${num(M().AIR_STEERING_BONUS * s)}.`,
    apply: (st, s) => (st.airControl += M().AIR_STEERING_BONUS * s),
  },
  {
    id: 'strongBrakes',
    name: 'Strong Brakes',
    group: 'movement',
    icon: '🛑',
    describe: (s) => `Braking ${pct(M().STRONG_BRAKES_MULT ** s)}.`,
    apply: (st, s) => (st.counterSteer *= M().STRONG_BRAKES_MULT ** s),
  },
  // --- Jump -----------------------------------------------------------------
  {
    id: 'springLegs',
    name: 'Spring Legs',
    group: 'jump',
    icon: '🦘',
    describe: (s) => `Jump power ${pct(M().SPRING_LEGS_MULT ** s)}.`,
    apply: (st, s) => (st.jumpMax *= M().SPRING_LEGS_MULT ** s),
  },
  {
    id: 'doubleJump',
    name: 'Double Jump',
    group: 'jump',
    icon: '⏫',
    describe: (s) => `${M().DOUBLE_JUMP_COUNT_PER_STACK * s} extra jump${M().DOUBLE_JUMP_COUNT_PER_STACK * s > 1 ? 's' : ''} in mid-air.`,
    apply: (st, s) => {
      st.airJumps += M().DOUBLE_JUMP_COUNT_PER_STACK * s;
      st.airJumpVelocity = M().DOUBLE_JUMP_VELOCITY;
    },
  },
  {
    id: 'longCoyote',
    name: 'Long Coyote',
    group: 'jump',
    icon: '🐺',
    describe: (s) => `Jump +${num(M().LONG_COYOTE_BONUS * s)} s after leaving an edge.`,
    apply: (st, s) => (st.coyoteTime += M().LONG_COYOTE_BONUS * s),
  },
  {
    id: 'rampLauncher',
    name: 'Ramp Launcher',
    group: 'jump',
    icon: '📐',
    describe: (s) => `Jumps follow slopes more; jumping off a slope ${pct(M().RAMP_LAUNCHER_POWER_MULT ** s)} power.`,
    apply: (st, s) => {
      st.jumpNormalBlend = Math.min(1, st.jumpNormalBlend + M().RAMP_LAUNCHER_BLEND_BONUS * s);
      st.slopeJumpMult *= M().RAMP_LAUNCHER_POWER_MULT ** s;
    },
  },
  {
    id: 'groundPound',
    name: 'Ground Pound',
    group: 'jump',
    icon: '🔨',
    active: 'down',
    describe: (s) => `Press down in mid-air to slam down (cooldown ${num(M().GROUND_POUND_COOLDOWN / s)} s). Impacts still count!`,
    apply: (st, s) => {
      st.groundPound = true;
      st.groundPoundVelocity = M().GROUND_POUND_VELOCITY;
      st.groundPoundCooldown = M().GROUND_POUND_COOLDOWN / s;
    },
  },
  // --- Death ----------------------------------------------------------------
  {
    id: 'reinforcedShell',
    name: 'Reinforced Shell',
    group: 'death',
    icon: '🛡',
    describe: (s) => `Survives impacts ${pct(M().REINFORCED_SHELL_MULT ** s)} harder.`,
    apply: (st, s) => (st.deathImpactSpeed *= M().REINFORCED_SHELL_MULT ** s),
  },
  {
    id: 'airBrake',
    name: 'Air Brake',
    group: 'death',
    icon: '🪂',
    active: 'brake',
    describe: (s) => `Press Q in mid-air: speed ×${num(M().AIR_BRAKE_VELOCITY_MULT ** s)} (cooldown ${num(M().AIR_BRAKE_COOLDOWN)} s).`,
    apply: (st, s) => {
      st.airBrake = true;
      st.airBrakeMult = M().AIR_BRAKE_VELOCITY_MULT ** s;
      st.airBrakeCooldown = M().AIR_BRAKE_COOLDOWN;
    },
  },
  {
    id: 'dangerSense',
    name: 'Danger Sense',
    group: 'death',
    icon: '👁',
    describe: (s) => `Shows how hard you'll land, up to ${num(M().DANGER_SENSE_RANGE * s)} units ahead.`,
    apply: (st, s) => {
      st.dangerSense = true;
      st.dangerSenseRange = M().DANGER_SENSE_RANGE * s;
    },
  },
];

export const MODIFIER_BY_ID = Object.fromEntries(MODIFIERS.map((m) => [m.id, m]));

/** Rarity tier of a modifier ('common' / 'rare' / 'ultraRare'). */
export function rarityOf(def) {
  return C.perks.MODIFIER_RARITY[def.id] ?? 'common';
}
