/**
 * Danger level for presentation (screen desaturation, whoosh sound).
 *
 * ratio = current fall speed / DEATH_IMPACT_SPEED (a flat landing above 1.0
 * kills). The level is 0 up to DANGER_WARNING_RATIO and rises linearly to 1
 * at DANGER_FULL_RATIO.
 */
import { CONFIG as C } from '../config.js';

/** @returns {number} 0..1 */
export function dangerLevel(player) {
  if (player.dead || player.flying) return 0;
  const ratio = player.fallSpeed / player.stats.deathImpactSpeed;
  const start = C.death.DANGER_WARNING_RATIO;
  const full = C.death.DANGER_FULL_RATIO;
  if (!(full > start)) return ratio >= start ? 1 : 0;
  return Math.min(1, Math.max(0, (ratio - start) / (full - start)));
}

const colorCache = new Map();

/**
 * `color` with its saturation taken out by `level` (0 = unchanged, 1 = grey),
 * like CSS grayscale(level). Used to drain the scene's colors while falling
 * dangerously fast; computed per color (cached), so it costs the GPU nothing.
 * Accepts #rgb, #rrggbb, rgb() and rgba(); anything else is returned as is.
 */
export function desaturate(color, level) {
  if (!(level > 0)) return color;
  const key = `${color}|${level}`;
  let out = colorCache.get(key);
  if (out) return out;
  let r;
  let g;
  let b;
  let a = 1;
  let m;
  if ((m = /^#([0-9a-f]{3})$/i.exec(color))) {
    [r, g, b] = [...m[1]].map((h) => parseInt(h + h, 16));
  } else if ((m = /^#([0-9a-f]{6})$/i.exec(color))) {
    [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  } else if ((m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(color))) {
    [r, g, b] = [m[1], m[2], m[3]].map(Number);
    if (m[4] !== undefined) a = Number(m[4]);
  } else {
    return color;
  }
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b; // same weights as CSS grayscale()
  const mix = (c) => Math.round(c + (lum - c) * Math.min(1, level));
  out = `rgba(${mix(r)}, ${mix(g)}, ${mix(b)}, ${a})`;
  if (colorCache.size > 2000) colorCache.clear();
  colorCache.set(key, out);
  return out;
}
