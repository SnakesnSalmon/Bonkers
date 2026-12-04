/**
 * Level editor document (Milestone 10b): the level being edited (in the level
 * format, level/format.js), undo/redo, and the shape operations. No DOM, so
 * it's testable headless; editor.js is the view and the input.
 *
 * Every change goes through doc.change(fn): the level before it is kept for
 * undo (up to EDITOR_UNDO_LIMIT steps). A drag calls begin() once, edits the
 * level directly while moving, and end() once: one undo step per drag.
 */
import { CONFIG as C } from '../config.js';
import { Rng } from '../core/rng.js';
import { fillNotchesAndSpikes, isSimplePolygon, polygonArea, pointInPolygon, pointSegment, ensureCCW } from '../level/generator/geometry.js';
import { mergeOutlines, primitiveOutline } from '../platforms/compound.js';

const E = () => C.editor;
export const PRESETS = ['block', 'wedge', 'hump', 'roof', 'irregular', 'triangle'];

const clone = (v) => JSON.parse(JSON.stringify(v));

/** A fresh level: a start block under the start point, a goal 200 below. */
export function newLevel() {
  return {
    formatVersion: E().LEVEL_FORMAT_VERSION,
    name: 'New level',
    author: '',
    description: '',
    rules: {},
    stageWidth: E().EDITOR_NEW_LEVEL_STAGE_WIDTH,
    stageHeight: 200,
    start: { x: 30, y: C.ball.BALL_RADIUS + 0.05 },
    goal: { x: 0, y: -200, width: 60 },
    platforms: [{ points: [[22, -2], [38, -2], [38, 0], [22, 0]], surfaceType: 'normal' }],
  };
}

export function polyBounds(points) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return { minX, minY, maxX, maxY };
}

/** Center of a set of platforms (their bounding box). */
export function selectionCenter(level, indices) {
  const b = polyBounds(indices.flatMap((i) => level.platforms[i].points));
  return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2, bounds: b };
}

export const snapTo = (v, step) => Math.round(v / step) * step;

export class EditorDoc {
  constructor(level = newLevel()) {
    this.level = level;
    this.undoStack = [];
    this.redoStack = [];
    this.version = 0; // bumps on every change (views redraw / recheck)
    this.pending = null;
  }

  // --- History -----------------------------------------------------------

  /** Make a change as one undo step. */
  change(fn) {
    const before = JSON.stringify(this.level);
    fn(this.level);
    if (JSON.stringify(this.level) === before) return false;
    this.push(before);
    return true;
  }

  /** A drag: begin() once, edit this.level freely, end() once (one undo step). */
  begin() {
    this.pending = JSON.stringify(this.level);
  }

  end() {
    if (this.pending === null) return;
    if (JSON.stringify(this.level) !== this.pending) this.push(this.pending);
    else this.version++;
    this.pending = null;
  }

  /** Abandon a drag: back to how it was. */
  cancel() {
    if (this.pending === null) return;
    this.level = JSON.parse(this.pending);
    this.pending = null;
    this.version++;
  }

  push(before) {
    this.undoStack.push(before);
    if (this.undoStack.length > E().EDITOR_UNDO_LIMIT) this.undoStack.shift();
    this.redoStack = [];
    this.version++;
  }

  undo() {
    if (!this.undoStack.length) return false;
    this.redoStack.push(JSON.stringify(this.level));
    this.level = JSON.parse(this.undoStack.pop());
    this.version++;
    return true;
  }

  redo() {
    if (!this.redoStack.length) return false;
    this.undoStack.push(JSON.stringify(this.level));
    this.level = JSON.parse(this.redoStack.pop());
    this.version++;
    return true;
  }

  /** Replace the whole level (load / new): history starts over. */
  load(level) {
    this.level = clone(level);
    this.undoStack = [];
    this.redoStack = [];
    this.version++;
  }

  // --- Hit testing ------------------------------------------------------------

  /** Index of the topmost platform under (x, y) (wrapped copies count), or -1. */
  platformAt(x, y) {
    const W = this.level.stageWidth;
    for (let i = this.level.platforms.length - 1; i >= 0; i--) {
      const pts = this.level.platforms[i].points;
      for (const dx of [0, -W, W]) if (pointInPolygon(x + dx, y, pts)) return i;
    }
    return -1;
  }

  /** Corner of platform p within `tol` of (x, y), or -1. */
  vertexAt(p, x, y, tol) {
    const pts = this.level.platforms[p].points;
    let best = -1;
    let bd = tol;
    pts.forEach(([vx, vy], i) => {
      const d = Math.hypot(vx - x, vy - y);
      if (d <= bd) {
        bd = d;
        best = i;
      }
    });
    return best;
  }

  /** Edge of platform p within `tol` of (x, y): {i (edge from corner i), x, y} or null. */
  edgeAt(p, x, y, tol) {
    const pts = this.level.platforms[p].points;
    let best = null;
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i];
      const [bx, by] = pts[(i + 1) % pts.length];
      const s = pointSegment(x, y, ax, ay, bx, by);
      if (s.d <= tol && (!best || s.d < best.d)) best = { i, x: s.x, y: s.y, d: s.d };
    }
    return best;
  }

  /** Platforms whose bounds overlap the box. */
  platformsInBox(x0, y0, x1, y1) {
    const [minX, maxX] = [Math.min(x0, x1), Math.max(x0, x1)];
    const [minY, maxY] = [Math.min(y0, y1), Math.max(y0, y1)];
    const out = [];
    this.level.platforms.forEach((p, i) => {
      const b = polyBounds(p.points);
      if (b.maxX >= minX && b.minX <= maxX && b.maxY >= minY && b.minY <= maxY) out.push(i);
    });
    return out;
  }

  // --- Operations (call inside change() / a drag) --------------------------------

  /** Add a platform from corner points (made counter-clockwise); returns its index. */
  addPlatform(points, surfaceType = 'normal') {
    this.level.platforms.push({ points: ensureCCW(points.map(([x, y]) => [x, y])), surfaceType });
    return this.level.platforms.length - 1;
  }

  /** A preset primitive centered at (x, y): returns its index. */
  addPreset(type, x, y, seed, width = 8, thickness = 2) {
    const pts = primitiveOutline(type, new Rng(seed >>> 0), x - width / 2, x + width / 2, y + thickness / 2, thickness);
    return this.addPlatform(pts);
  }

  static moved(points, dx, dy) {
    return points.map(([x, y]) => [x + dx, y + dy]);
  }

  static rotated(points, cx, cy, angle) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return points.map(([x, y]) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c]);
  }

  static scaled(points, cx, cy, k) {
    return points.map(([x, y]) => [cx + (x - cx) * k, cy + (y - cy) * k]);
  }

  /** Remove platforms (indices). */
  removePlatforms(indices) {
    const drop = new Set(indices);
    this.level.platforms = this.level.platforms.filter((_, i) => !drop.has(i));
  }

  /** Insert a corner on edge i (after corner i). */
  insertVertex(p, i, x, y) {
    this.level.platforms[p].points.splice(i + 1, 0, [x, y]);
    return i + 1;
  }

  /** Remove a corner (platforms keep at least 3). */
  removeVertex(p, i) {
    const pts = this.level.platforms[p].points;
    if (pts.length <= 3) return false;
    pts.splice(i, 1);
    return true;
  }

  /** Copies of platforms, offset by (dx, dy); returns their new indices. */
  paste(platforms, dx, dy) {
    return platforms.map((p) => {
      this.level.platforms.push({ ...clone(p), points: EditorDoc.moved(p.points, dx, dy) });
      return this.level.platforms.length - 1;
    });
  }

  /**
   * Merge overlapping platforms into one (union + cleanup, like generated
   * platforms). Returns the new index, or -1 if they don't form one piece.
   */
  combine(indices) {
    if (indices.length < 2) return -1;
    const merged = mergeOutlines(indices.map((i) => this.level.platforms[i].points));
    if (!merged) return -1;
    const first = Math.min(...indices);
    const surfaceType = this.level.platforms[first].surfaceType;
    this.removePlatforms(indices);
    this.level.platforms.splice(first, 0, { points: merged, surfaceType });
    return first;
  }
}

/**
 * Live geometry warnings: [{platform (index, or -1 for the level), message, blocking}].
 * Blocking ones make the level unusable (and block publishing later).
 */
export function geometryWarnings(level) {
  const out = [];
  const W = level.stageWidth;
  const minWidth = C.ball.BALL_DIAMETER * C.platforms.NOTCH_MIN_FACTOR;
  if (level.platforms.length > E().EDITOR_MAX_PLATFORMS) out.push({ platform: -1, message: `Too many platforms (max ${E().EDITOR_MAX_PLATFORMS})`, blocking: true });
  level.platforms.forEach((p, i) => {
    const pts = p.points;
    const add = (message, blocking) => out.push({ platform: i, message, blocking });
    if (pts.length > E().EDITOR_MAX_VERTICES_PER_PLATFORM) add(`too many corners (${pts.length}, max ${E().EDITOR_MAX_VERTICES_PER_PLATFORM})`, true);
    if (!isSimplePolygon(pts)) add('crosses itself', true);
    else if (Math.abs(polygonArea(pts)) < 0.01) add('has no area', true);
    else {
      // The generator's cleanup would fill a notch / cut a spike here: the ball can't fit.
      const ccw = ensureCCW(pts.map((q) => q.slice()));
      const filled = fillNotchesAndSpikes(ccw.map((q) => q.slice()), minWidth);
      const changed = filled.length !== ccw.length || filled.some((q, k) => Math.hypot(q[0] - ccw[k][0], q[1] - ccw[k][1]) > 1e-6);
      if (changed) add('has a gap or spike narrower than the ball', false);
    }
    if (pts.some(([x, y]) => x < -W || x > 2 * W || y > 100 || y < -level.stageHeight - 100)) add('is outside the stage', true);
  });
  const s = level.start;
  if (s.y > 100 || s.y < -level.stageHeight || s.x < -W || s.x > 2 * W) out.push({ platform: -1, message: 'The start is outside the stage', blocking: true });
  const g = level.goal;
  if (g.y < -level.stageHeight - 100 || g.y > 100) out.push({ platform: -1, message: 'The goal is outside the stage', blocking: true });
  if (g.y >= s.y) out.push({ platform: -1, message: 'The goal is above the start', blocking: false });
  return out;
}
