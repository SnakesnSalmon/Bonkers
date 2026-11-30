/**
 * Death feedback: the ball shatters into wedges and the screen flashes.
 * Presentation only. Piece motion is analytic (no physics bodies) and its
 * randomness comes from a seeded Rng, so it never touches gameplay state or
 * the level/perk random streams.
 */
import { CONFIG as C } from '../config.js';
import { Rng } from '../core/rng.js';

/**
 * Build the pieces for one death.
 * @param {{x:number, y:number, vx:number, vy:number, nx:number, ny:number, angle:number}} info
 * @param {number} radius
 * @param {number} seed  e.g. the death count, so every death looks a bit different
 */
export function buildShatter(info, radius, seed) {
  const d = C.death;
  const rng = new Rng(seed * 2654435761 + 1);
  const count = Math.max(2, Math.round(d.SHATTER_PIECES));
  const span = (Math.PI * 2) / count;
  // Keep the sliding (tangential) part of the ball's velocity; the head-on part was stopped.
  const vn = info.vx * info.nx + info.vy * info.ny;
  const tx = (info.vx - vn * info.nx) * d.SHATTER_INHERIT_VELOCITY;
  const ty = (info.vy - vn * info.ny) * d.SHATTER_INHERIT_VELOCITY;
  const pieces = [];
  for (let i = 0; i < count; i++) {
    const a0 = info.angle + i * span;
    const mid = a0 + span / 2;
    let dx = Math.cos(mid);
    let dy = Math.sin(mid);
    // Pieces flying into the surface bounce off it instead.
    const into = dx * info.nx + dy * info.ny;
    if (into < 0) {
      dx -= 2 * into * info.nx;
      dy -= 2 * into * info.ny;
    }
    const speed = d.SHATTER_SPEED * rng.range(1 - d.SHATTER_SPEED_VARIANCE, 1 + d.SHATTER_SPEED_VARIANCE);
    // Wedge outline relative to the ball center: center + arc.
    const shape = [[0, 0]];
    const steps = 3;
    for (let k = 0; k <= steps; k++) {
      const a = a0 + (span * k) / steps;
      shape.push([Math.cos(a) * radius, Math.sin(a) * radius]);
    }
    pieces.push({
      shape,
      vx: dx * speed + tx,
      vy: dy * speed + ty,
      spin: rng.range(-d.SHATTER_SPIN, d.SHATTER_SPIN),
    });
  }
  return { x: info.x, y: info.y, nx: info.nx, ny: info.ny, radius, pieces };
}

/** Draw the pieces t seconds after death (world-space transform already set). */
export function drawShatter(ctx, shatter, t, color, originX) {
  const duration = Math.max(0.001, C.death.DEATH_RESTART_DELAY);
  const fade = Math.max(0, 1 - t / duration);
  if (fade <= 0) return;
  const g = C.world.GRAVITY;
  ctx.save();
  ctx.globalAlpha = fade;
  ctx.fillStyle = color;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.lineJoin = 'round';
  const { nx, ny, radius } = shatter;
  for (const p of shatter.pieces) {
    let px = originX + p.vx * t;
    let py = shatter.y + p.vy * t - 0.5 * g * t * t;
    // Keep pieces above the surface the ball hit (a plane through the contact
    // point): anything that would sink into it slides along it instead.
    const depth = (px - originX) * nx + (py - shatter.y) * ny + radius * 0.8;
    if (depth < 0) {
      px -= depth * nx;
      py -= depth * ny;
    }
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(p.spin * t);
    ctx.beginPath();
    p.shape.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.closePath();
    ctx.fill();
    ctx.lineWidth = 0.08;
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

/** Full-screen flash right after death (screen-space transform already set). */
export function drawDeathFlash(ctx, t, width, height) {
  const dur = C.death.DEATH_FLASH_DURATION;
  if (!(dur > 0) || t >= dur) return;
  ctx.save();
  ctx.globalAlpha = 1 - t / dur;
  ctx.fillStyle = C.death.DEATH_FLASH_COLOR;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}
