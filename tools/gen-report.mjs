/**
 * Dev tool: generate stages and print their reports.
 *   node tools/gen-report.mjs [seed ...]
 */
import { generateStage } from '../src/level/generator/stageGenerator.js';
const seeds = process.argv.slice(2).length ? process.argv.slice(2) : ['1', '2', '3', 'hello', '42'];
for (const s of seeds) {
  const t0 = performance.now();
  const r = generateStage(s);
  const rep = r.report;
  console.log(s, JSON.stringify({ ms: Math.round(performance.now() - t0), ok: rep.completable, regen: rep.regenerations, plat: rep.platforms, paths: rep.paths, br: rep.branches, mg: rep.merges, cr: rep.crosses, dead: rep.deadEnds, side: rep.sideSpots, mom: rep.momentumGaps, sc: rep.shortcuts, scC: rep.shortcutCandidates, emerg: rep.emergencyPlacements, bt: rep.backtracks, pruned: rep.pruned, phFix: rep.physicsFixed, phFail: rep.physicsFailed, failed: rep.failedEdges.length }));
}
