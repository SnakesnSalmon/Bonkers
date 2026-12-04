/**
 * Small level pictures for the level browser (Milestone 10e), drawn from the
 * level data itself (no uploaded images). Levels are tall and narrow, so a
 * long one is cut into side-by-side columns, read top to bottom and then left
 * to right, picked so the level fills the box as well as possible.
 */
import { CONFIG as C } from '../config.js';

const MAX_COLUMNS = 6;

/** The level's top and bottom (world y; y is up, the goal is the lowest point). */
export function levelBounds(level) {
  const ys = [level.start.y, ...level.platforms.flatMap((p) => p.points.map((q) => q[1]))];
  return { top: Math.max(...ys) + 2, bottom: level.goal.y - C.generation.GOAL_THICKNESS };
}

/**
 * How to fit a stage of width w and height h into a box: the number of
 * columns, the scale (box px per world unit) and the gap between columns.
 */
export function previewLayout(w, h, boxW, boxH) {
  let best = null;
  for (let k = 1; k <= MAX_COLUMNS; k++) {
    const gap = w * 0.12;
    const scale = Math.min(boxW / (k * w + (k - 1) * gap), boxH / (h / k));
    if (!best || scale > best.scale * 1.05) best = { columns: k, scale, gap };
  }
  return best;
}

/** Draw a level into a canvas of css size boxW x boxH. */
export function drawLevelPreview(canvas, level, boxW, boxH) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(boxW * dpr);
  canvas.height = Math.round(boxH * dpr);
  canvas.style.width = `${boxW}px`;
  canvas.style.height = `${boxH}px`;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#0b0d18';
  ctx.fillRect(0, 0, boxW, boxH);
  if (!level) return;
  const w = level.stageWidth;
  const { top, bottom } = levelBounds(level);
  const h = top - bottom;
  const { columns, scale: s, gap } = previewLayout(w, h, boxW, boxH);
  const seg = h / columns;
  const usedW = (columns * w + (columns - 1) * gap) * s;
  const usedH = seg * s;
  const ox = (boxW - usedW) / 2;
  const oy = (boxH - usedH) / 2;
  const wrap = level.rules?.wrapAround !== false;
  for (let c = 0; c < columns; c++) {
    const x0 = ox + c * (w + gap) * s;
    const yTop = top - c * seg; // world y at this column's top edge
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, oy, w * s, usedH);
    ctx.clip();
    ctx.fillStyle = '#151a2e';
    ctx.fillRect(x0, oy, w * s, usedH);
    // Screen position of a world point in this column.
    const sx = (x) => x0 + x * s;
    const sy = (y) => oy + (yTop - y) * s;
    ctx.fillStyle = C.render.PLATFORM_FILL;
    for (const p of level.platforms) {
      for (const dx of wrap ? [-w, 0, w] : [0]) {
        ctx.beginPath();
        p.points.forEach(([x, y], i) => (i ? ctx.lineTo(sx(x + dx), sy(y)) : ctx.moveTo(sx(x + dx), sy(y))));
        ctx.closePath();
        ctx.fill();
      }
    }
    // Goal (green bar) and start (red dot).
    ctx.fillStyle = '#7dffb0';
    const g = level.goal;
    ctx.fillRect(sx(g.x), sy(g.y), Math.max(1, g.width * s), Math.max(2, C.generation.GOAL_THICKNESS * s));
    ctx.fillStyle = '#ff4d4d';
    ctx.beginPath();
    ctx.arc(sx(level.start.x), sy(level.start.y), Math.max(2, 1.2 * s), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}
