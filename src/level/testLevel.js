/**
 * Hand-made test level (replaced by the seeded generator in
 * Milestone 3). It exercises rolling, acceleration up to the control cap,
 * jump heights, a jump gap, a bowl to pump out of, a momentum gap, and two
 * platforms that cross the wrap seam at x = 0 / STAGE_WIDTH (= 60).
 *
 * Layout is in bands roughly 9 units apart so every fall onto a flat surface
 * stays below DEATH_IMPACT_SPEED. Two labeled spots are lethal on purpose:
 * a full jump off the start edge, and jumping into the momentum gap and missing.
 * Coordinates are absolute world units for the default STAGE_WIDTH of 60;
 * this is level *data*, not tuning.
 *
 *   y   0  start block, wall + steps (jump height test)  → exit right
 *   y  -9  ramp → flat that crosses the wrap seam → gap 6 → target block
 *   y -18  bowl (wall on the left, exit over the right lip)
 *   y -27  downhill runway across the seam → momentum gap 20 → pad
 *   y -42  walled floor with a hump and a roof
 */
import { Platform } from '../platforms/platform.js';
import { block, roof, hump, humpArc } from '../platforms/shapes.js';

export function buildTestLevel() {
  const platforms = [];

  // --- Band 0: start block with a wall and steps of height 3, 2, 1 --------
  platforms.push(
    new Platform({
      outline: [
        [7, -1.5], [40, -1.5], [40, 0], [19, 0], [19, 1], [16, 1], [16, 2],
        [13, 2], [13, 3], [10, 3], [10, 8], [7, 8],
      ],
      parts: [
        block(7, 10, -1.5, 8), // wall
        block(10, 40, -1.5, 0), // base / runway
        block(10, 13, 0, 3),
        block(13, 16, 0, 2),
        block(16, 19, 0, 1),
      ],
    }),
  );

  // --- Band 1: ramp + flat that crosses the wrap seam, then a jump gap ----
  platforms.push(
    new Platform({
      outline: [[41, -9.5], [56, -14.5], [72, -14.5], [72, -13], [56, -13], [41, -8]],
      parts: [
        [[41, -9.5], [56, -14.5], [56, -13], [41, -8]], // ramp
        block(56, 72, -14.5, -13), // flat, crosses x = 60 (wraps to 0..12)
      ],
    }),
  );
  platforms.push(new Platform({ outline: block(18, 30, -14.5, -13) })); // gap of 6 from x = 12

  // --- Band 2: bowl, closed on the left by a wall --------------------------
  platforms.push(
    new Platform({
      outline: [
        [8, -23.5], [46, -23.5], [46, -18], [42, -22], [14, -22], [10, -18], [10, -14.5], [8, -14.5],
      ],
      parts: [
        block(8, 10, -23.5, -14.5), // wall
        [[10, -23.5], [14, -23.5], [14, -22], [10, -18]], // left slope (45°)
        block(14, 42, -23.5, -22), // floor
        [[42, -23.5], [46, -23.5], [46, -18], [42, -22]], // right slope (45°)
      ],
    }),
  );

  // --- Band 3: downhill runway across the seam, momentum gap, pad ----------
  platforms.push(
    new Platform({
      outline: [[46, -28.5], [66, -34.5], [72, -34.5], [72, -33], [66, -33], [46, -27]],
      parts: [
        [[46, -28.5], [66, -34.5], [66, -33], [46, -27]], // runway (~17°)
        block(66, 72, -34.5, -33), // lip, wraps to 6..12
      ],
    }),
  );
  platforms.push(new Platform({ outline: block(32, 45, -38.5, -37) })); // gap of 20 from x = 12

  // --- Band 4: walled floor with a hump and a peaked roof ------------------
  const humpPts = humpArc(14, 22, -42, 1.5).reverse(); // right → left for CCW outline
  platforms.push(
    new Platform({
      outline: [
        [4, -45], [56, -45], [56, -36], [54, -36], [54, -42], [50, -42], [47, -39.5], [44, -42],
        [22, -42], ...humpPts, [14, -42], [6, -42], [6, -38], [4, -38],
      ],
      parts: [
        block(4, 6, -45, -38), // left wall
        block(6, 54, -45, -42), // floor
        block(54, 56, -45, -36), // right wall
        roof(44, 50, -42, 47, -39.5),
        hump(14, 22, -42, 1.5),
      ],
    }),
  );

  const labels = [
    { x: 25, y: 6, text: 'Bonkers — test level' },
    { x: 31, y: -4.5, text: 'full jump off this edge = lethal landing' },
    { x: 21, y: -35.5, text: 'jump and miss = lethal' },
    { x: 11.5, y: 3.9, text: '3' },
    { x: 14.5, y: 2.9, text: '2' },
    { x: 17.5, y: 1.9, text: '1' },
    { x: 14.5, y: 5.5, text: 'jump height' },
    { x: 33, y: 2.6, text: 'roll right →' },
    { x: 59, y: -10.5, text: '⇢ wrap seam' },
    { x: 15, y: -10.5, text: 'gap 6: jump' },
    { x: 28, y: -19.5, text: 'bowl: pump, jump out →' },
    { x: 21, y: -30.5, text: 'momentum gap 20: build speed, then jump' },
    { x: 30, y: -39.8, text: 'end: press R to restart' },
  ];

  return {
    name: 'test',
    platforms,
    spawn: { x: 25, y: 1.05 },
    labels,
  };
}
