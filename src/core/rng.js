/**
 * Seeded pseudo-random numbers. ALL game randomness goes through this
 * (never Math.random()), so a seed always reproduces the same result.
 * Separate streams (level generation, perk rolls, effects) each get their
 * own Rng so they never affect each other.
 */

/** mulberry32: small, fast, good-quality 32-bit PRNG. Returns floats in [0, 1). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Hash any seed (number or text) to a uint32. Numeric strings hash like their number. */
export function hashSeed(seed) {
  const s = String(seed).trim();
  if (/^\d+$/.test(s) && Number(s) <= 0xffffffff) return Number(s) >>> 0;
  let h = 0x811c9dc5; // FNV-1a
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export class Rng {
  constructor(seed) {
    this.next = mulberry32(seed);
  }
  /** Float in [min, max). */
  range(min, max) {
    return min + (max - min) * this.next();
  }
  /** Float in [r[0], r[1]) for a [min, max] pair. */
  inRange(r) {
    return this.range(r[0], r[1]);
  }
  /** Integer in [min, max] (inclusive). */
  int(min, max) {
    return min + Math.floor(this.next() * (max - min + 1));
  }
  chance(p) {
    return this.next() < p;
  }
  sign() {
    return this.next() < 0.5 ? -1 : 1;
  }
  pick(list) {
    return list[Math.floor(this.next() * list.length)];
  }
  shuffle(list) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }
  /** Key of a {key: weight} map, chosen proportionally to weight. */
  weighted(weights) {
    let total = 0;
    for (const k in weights) total += Math.max(0, weights[k]);
    let r = this.next() * total;
    let last = null;
    for (const k in weights) {
      const w = Math.max(0, weights[k]);
      if (w <= 0) continue;
      last = k;
      if (r < w) return k;
      r -= w;
    }
    return last;
  }
  /** A child stream with its own sequence (deterministic from this one). */
  fork() {
    return new Rng(Math.floor(this.next() * 4294967296));
  }
}
