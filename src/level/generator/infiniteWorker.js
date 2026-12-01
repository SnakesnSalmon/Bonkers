/**
 * Web Worker: runs the Infinite generator off the main thread, so producing
 * chunks (shape building, fairness checks, physics replays) never costs the
 * game a frame. Same code as in-thread generation, same seed => same chunks.
 *
 * Messages in:
 *   { type: 'init', seed, config, upTo }   start; produce chunks 0..upTo
 *   { type: 'want', upTo }                  keep producing up to this chunk
 *   { type: 'release', above }              forget chunks above `above`
 * Messages out:
 *   { type: 'spawn', spawn }
 *   { type: 'chunk', chunk, platforms: [{outline, parts, kind, shortcut, uid}],
 *     edges: [{kind, points, jump, fromUid, toUid}], guides: [{id, points}],
 *     withdrawn: [uid] }   (platforms of earlier chunks to take back out)
 */
import { CONFIG as C } from '../../config.js';
import { hashSeed } from '../../core/rng.js';
import { InfiniteGenerator } from './infiniteGenerator.js';

let gen = null;
let produced = -1;
let target = -1;

/** Copy plain config values (the main thread's live, possibly tuned config) onto ours. */
function assignConfig(dst, src) {
  for (const key of Object.keys(src)) {
    const v = src[key];
    if (v && typeof v === 'object' && !Array.isArray(v) && dst[key] && typeof dst[key] === 'object') assignConfig(dst[key], v);
    else dst[key] = v;
  }
}

function pump() {
  while (gen && produced < target) {
    const k = produced + 1;
    const { platforms, withdrawn } = gen.chunk(k);
    produced = k;
    self.postMessage({
      type: 'chunk',
      chunk: k,
      platforms: platforms.map((p) => ({ outline: p.outline, parts: p.parts, kind: p.kind, shortcut: p.shortcut, uid: p.uid })),
      edges: gen.debug.edges.filter((e) => e.chunk === k).map((e) => ({ kind: e.kind, points: e.points, jump: e.jump, fromUid: e.fromUid, toUid: e.toUid, assist: e.assist })),
      guides: gen.debug.guides,
      withdrawn,
    });
  }
}

self.onmessage = (e) => {
  const msg = e.data;
  if (msg.type === 'init') {
    assignConfig(C, msg.config);
    gen = new InfiniteGenerator(hashSeed(msg.seed));
    gen.start();
    self.postMessage({ type: 'spawn', spawn: gen.spawn });
    target = msg.upTo;
    pump();
  } else if (msg.type === 'want') {
    target = Math.max(target, msg.upTo);
    pump();
  } else if (msg.type === 'release') {
    gen?.releaseAbove(msg.above);
  }
};
