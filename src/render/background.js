/**
 * Morphing background colors (presentation only): every
 * BACKGROUND_COLOR_INTERVAL depth units there is a new random color, and
 * the background blends smoothly from one to the next on the way down.
 *
 * Colors come from a seeded Rng (same seed = same colors; never
 * Math.random()). Each new hue is at least BACKGROUND_HUE_STEP[0] degrees
 * from the previous one, so neighbors are clearly different. Saturation
 * and lightness stay within ranges dark enough for the platforms to stand
 * out. The gradient's bottom is the same color, darker.
 */
import { CONFIG as C } from '../config.js';
import { Rng, hashSeed } from '../core/rng.js';

const STEPS = 64; // blend steps per interval (the gradient is rebuilt only when the step changes)

/** HSL (h in degrees, s/l 0..1) -> "rgb(r, g, b)" (a format desaturate() understands). */
function rgb(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const [r, g, b] = hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x] : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x];
  const m = l - c / 2;
  const to = (v) => Math.round((v + m) * 255);
  return `rgb(${to(r)}, ${to(g)}, ${to(b)})`;
}

const smooth = (t) => t * t * (3 - 2 * t);

export class BackgroundColors {
  constructor() {
    this.seed = null;
    this.colors = [];
  }

  /** Color number i of the sequence for `seed` (generated in order, cached). */
  color(seed, i) {
    if (seed !== this.seed) {
      this.seed = seed;
      this.rng = new Rng((hashSeed(String(seed)) ^ 0xbac6) >>> 0);
      this.colors = [];
    }
    const R = C.render;
    while (this.colors.length <= i) {
      const prev = this.colors[this.colors.length - 1];
      const h = prev ? prev.h + this.rng.range(R.BACKGROUND_HUE_STEP[0], R.BACKGROUND_HUE_STEP[1]) : this.rng.range(0, 360);
      this.colors.push({
        h: h % 360,
        s: this.rng.range(R.BACKGROUND_SATURATION_RANGE[0], R.BACKGROUND_SATURATION_RANGE[1]),
        l: this.rng.range(R.BACKGROUND_LIGHTNESS_RANGE[0], R.BACKGROUND_LIGHTNESS_RANGE[1]),
      });
    }
    return this.colors[i];
  }

  /**
   * The background at `depth` (units below the top): {top, bottom, key}.
   * key changes only when the colors visibly change.
   */
  at(seed, depth) {
    const R = C.render;
    const k = Math.max(0, depth) / Math.max(1, R.BACKGROUND_COLOR_INTERVAL);
    const i = Math.floor(k);
    const step = Math.round((k - i) * STEPS);
    const t = smooth(step / STEPS);
    const a = this.color(seed, i);
    const b = this.color(seed, i + 1);
    let dh = (((b.h - a.h) % 360) + 540) % 360 - 180; // shortest way around the color wheel
    const h = a.h + dh * t;
    const s = a.s + (b.s - a.s) * t;
    const l = a.l + (b.l - a.l) * t;
    return {
      key: `${seed}|${i}|${step}`,
      top: rgb(h, s, l),
      bottom: rgb(h, s, l * R.BACKGROUND_BOTTOM_DARKEN),
    };
  }
}
