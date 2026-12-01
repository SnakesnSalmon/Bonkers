/**
 * Ghosts: the other players' balls, from their position updates (about
 * PARTY_NETWORK_TICK_RATE per second). Each player's updates are buffered
 * with their arrival time and drawn PARTY_INTERPOLATION_DELAY seconds in the
 * past, interpolated between the two updates around that moment (positions
 * wrap-aware: across the stage edge the shorter way). No physics: ghosts never
 * collide with anything.
 */
import { CONFIG as C } from '../config.js';
import { wrapDelta, wrapX } from '../core/wrap.js';

const KEEP = 1.5; // seconds of updates kept per player

export class GhostBuffer {
  constructor() {
    /** id -> [{t, x, y, a, r, dead}] (t: arrival, seconds) */
    this.tracks = new Map();
  }

  /** A position update arrived (msg from the server's 'ghost' relay). */
  push(msg, now) {
    let track = this.tracks.get(msg.id);
    if (!track) this.tracks.set(msg.id, (track = []));
    track.push({ t: now, x: msg.x, y: msg.y, vx: msg.vx, vy: msg.vy, a: msg.a, r: msg.r, dead: !!msg.dead });
    while (track.length > 2 && now - track[0].t > KEEP) track.shift();
  }

  remove(id) {
    this.tracks.delete(id);
  }

  /**
   * Where player `id` is drawn at time `now` (seconds), or null.
   * @returns {{x:number, y:number, a:number, dead:boolean}|null}
   */
  at(id, now) {
    const track = this.tracks.get(id);
    if (!track?.length) return null;
    const t = now - C.party.PARTY_INTERPOLATION_DELAY;
    let i = track.length - 1;
    while (i > 0 && track[i - 1].t > t) i--;
    const b = track[i];
    const a = i > 0 ? track[i - 1] : null;
    if (!a || t >= b.t) {
      // Newest update is older than the render time: extrapolate a little (max 0.2 s).
      const dt = Math.min(0.2, Math.max(0, t - b.t));
      return { x: wrapX(b.x + b.vx * dt), y: b.y + b.vy * dt, a: b.a, dead: b.dead };
    }
    if (a.r !== b.r) return { x: b.x, y: b.y, a: b.a, dead: b.dead }; // a respawn: no sliding across the stage
    const k = (t - a.t) / Math.max(1e-6, b.t - a.t);
    return {
      x: wrapX(a.x + wrapDelta(b.x - a.x) * k),
      y: a.y + (b.y - a.y) * k,
      a: a.a + (b.a - a.a) * k,
      dead: k < 0.5 ? a.dead : b.dead,
    };
  }
}
