/**
 * Milestone 10b: the level editor's document model (headless).
 * Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG as C } from '../src/config.js';
import { EditorDoc, PRESETS, geometryWarnings, newLevel, polyBounds, selectionCenter } from '../src/editor/model.js';
import { parseLevel, loadLevel } from '../src/level/format.js';

test('a new level is valid and loads', () => {
  const { level, warnings } = parseLevel(newLevel());
  assert.deepEqual(warnings, []);
  assert.deepEqual(geometryWarnings(level), []);
  assert.equal(loadLevel(level).platforms.length, 2); // start block + goal
});

test('edits are undoable one step at a time; drags make one step; the limit holds', () => {
  const doc = new EditorDoc();
  doc.change(() => doc.addPlatform([[0, -10], [8, -10], [8, -8], [0, -8]]));
  assert.equal(doc.level.platforms.length, 2);
  // A drag: many edits, one step.
  doc.begin();
  for (let i = 1; i <= 20; i++) doc.level.platforms[1].points = EditorDoc.moved([[0, -10], [8, -10], [8, -8], [0, -8]], i, 0);
  doc.end();
  assert.equal(doc.undoStack.length, 2);
  doc.undo();
  assert.deepEqual(doc.level.platforms[1].points[0], [0, -10], 'the whole drag undone at once');
  doc.redo();
  assert.deepEqual(doc.level.platforms[1].points[0], [20, -10]);
  // No-op changes don't make steps.
  assert.equal(doc.change(() => {}), false);
  // The undo limit.
  for (let i = 0; i < C.editor.EDITOR_UNDO_LIMIT + 30; i++) doc.change((lv) => (lv.platforms[1].points[0][1] -= 0.1));
  assert.equal(doc.undoStack.length, C.editor.EDITOR_UNDO_LIMIT);
});

test('shapes: drawn polygons become counter-clockwise; rotate / scale keep the center; presets are valid', () => {
  const doc = new EditorDoc();
  let i = -1;
  doc.change(() => (i = doc.addPlatform([[0, -8], [0, -10], [8, -10], [8, -8]].reverse())));
  const pts = doc.level.platforms[i].points;
  let area = 0;
  for (let k = 0; k < pts.length; k++) area += pts[k][0] * pts[(k + 1) % pts.length][1] - pts[(k + 1) % pts.length][0] * pts[k][1];
  assert.ok(area > 0, 'counter-clockwise');
  const c = selectionCenter(doc.level, [i]);
  const rot = EditorDoc.rotated(pts, c.x, c.y, Math.PI / 2);
  const b = polyBounds(rot);
  assert.ok(Math.abs((b.minX + b.maxX) / 2 - c.x) < 1e-9 && Math.abs(b.maxX - b.minX - 2) < 1e-9, 'rotated in place');
  const big = polyBounds(EditorDoc.scaled(pts, c.x, c.y, 3));
  assert.ok(Math.abs(big.maxX - big.minX - 24) < 1e-9);
  for (const [k, type] of PRESETS.entries()) {
    let at = -1;
    doc.change(() => (at = doc.addPreset(type, 30, -20 - k * 6, k + 1)));
    assert.ok(doc.level.platforms[at].points.length >= 3, type);
  }
  assert.deepEqual(geometryWarnings(doc.level).filter((w) => w.blocking), [], 'presets make no blocking warnings');
  assert.ok(parseLevel(doc.level).level.platforms.length === doc.level.platforms.length, 'and the level validates');
});

test('corners: add on an edge, remove (keeping 3); hit tests', () => {
  const doc = new EditorDoc();
  const p = 0; // the start block: [22,-2] [38,-2] [38,0] [22,0]
  assert.equal(doc.platformAt(30, -1), p);
  assert.equal(doc.platformAt(30 + doc.level.stageWidth, -1), p, 'wrapped copies count');
  assert.equal(doc.platformAt(5, -50), -1);
  assert.equal(doc.vertexAt(p, 38.1, -2.1, 0.5), 1);
  const edge = doc.edgeAt(p, 30, -2.05, 0.2);
  assert.equal(edge.i, 0);
  doc.change(() => doc.insertVertex(p, edge.i, edge.x, edge.y));
  assert.equal(doc.level.platforms[p].points.length, 5);
  assert.ok(doc.change(() => doc.removeVertex(p, 1)));
  assert.ok(doc.change(() => doc.removeVertex(p, 0)));
  assert.equal(doc.change(() => doc.removeVertex(p, 0)), false, 'never below 3 corners');
});

test('combine merges overlapping platforms; separate ones are refused', () => {
  const doc = new EditorDoc();
  doc.change(() => {
    doc.addPlatform([[0, -20], [10, -20], [10, -18], [0, -18]]);
    doc.addPlatform([[8, -20], [16, -20], [16, -18], [8, -18]]);
    doc.addPlatform([[40, -40], [44, -40], [44, -38], [40, -38]]);
  });
  let at = -1;
  doc.change(() => (at = doc.combine([1, 2])));
  assert.equal(at, 1);
  assert.equal(doc.level.platforms.length, 3);
  const b = polyBounds(doc.level.platforms[1].points);
  assert.deepEqual([b.minX, b.maxX], [0, 16]);
  doc.change(() => (at = doc.combine([1, 2])));
  assert.equal(at, -1);
  assert.equal(doc.level.platforms.length, 3, 'nothing changed');
});

test('geometry warnings: crossing, too many corners, narrow notch, outside the stage', () => {
  const lv = newLevel();
  lv.platforms.push({ points: [[0, -40], [10, -30], [10, -40], [0, -34]], surfaceType: 'normal' });
  lv.platforms.push({ points: Array.from({ length: C.editor.EDITOR_MAX_VERTICES_PER_PLATFORM + 1 }, (_, i) => [30 + 5 * Math.cos((i / 25) * 2 * Math.PI), -60 + 5 * Math.sin((i / 25) * 2 * Math.PI)]), surfaceType: 'normal' });
  lv.platforms.push({ points: [[20, -80], [30, -80], [30, -78], [25.4, -78], [25.4, -79], [25, -79], [25, -78], [20, -78]], surfaceType: 'normal' });
  lv.platforms.push({ points: [[0, 500], [5, 500], [5, 502]], surfaceType: 'normal' });
  const w = geometryWarnings(lv);
  const msg = (i) => w.filter((x) => x.platform === i).map((x) => x.message).join('; ');
  assert.match(msg(1), /crosses itself/);
  assert.match(msg(2), /too many corners/);
  assert.match(msg(3), /narrower than the ball/);
  assert.match(msg(4), /outside the stage/);
  assert.ok(w.find((x) => x.platform === 3).blocking === false, 'a notch is a warning, not an error');
});
