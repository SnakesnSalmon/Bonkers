/**
 * Milestone 10e: the level browser's client side (online/levels.js,
 * online/preview.js): the queries the browser sends, search cleaning, length /
 * difficulty labels, rule descriptions, the preview layout, and times kept on
 * the device while signed out. (The database side is in supabase.test.mjs.)
 * Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG as C } from '../src/config.js';
import { browseLevels, cleanSearch, difficultyOf, dropPendingTime, keepPendingTime, lengthOf, pendingTime, rulesText } from '../src/online/levels.js';
import { previewLayout } from '../src/online/preview.js';
import { parseLevel } from '../src/level/format.js';
import { newLevel } from '../src/editor/model.js';

/** A stand-in for the Supabase client that records the query builder calls. */
function fakeClient(rows = [], count = rows.length) {
  const calls = [];
  const builder = new Proxy(
    {},
    {
      get(_, name) {
        if (name === 'then') return (resolve) => resolve({ data: rows, error: null, count });
        return (...args) => {
          calls.push([name, ...args]);
          return builder;
        };
      },
    },
  );
  return { calls, from: (table) => (calls.push(['from', table]), builder) };
}
const find = (calls, name) => calls.filter((c) => c[0] === name);

test('browse: each tab asks for the right levels, in the right order, one page at a time', async () => {
  const size = C.online.LEVEL_BROWSER_PAGE_SIZE;
  let c = fakeClient();
  await browseLevels(c, { tab: 'popular' });
  assert.deepEqual(find(c.calls, 'eq'), [['eq', 'status', 'published']]);
  assert.deepEqual(find(c.calls, 'order')[0], ['order', 'plays', { ascending: false }]);
  assert.deepEqual(find(c.calls, 'range'), [['range', 0, size - 1]]);

  c = fakeClient();
  await browseLevels(c, { tab: 'top', page: 2 });
  assert.deepEqual(find(c.calls, 'order')[0], ['order', 'likes', { ascending: false }]);
  assert.deepEqual(find(c.calls, 'range'), [['range', 2 * size, 3 * size - 1]]);

  c = fakeClient();
  await browseLevels(c, { tab: 'new' });
  assert.deepEqual(find(c.calls, 'order')[0], ['order', 'created_at', { ascending: false }]);

  // My levels: all of mine (hidden ones too), by author.
  c = fakeClient();
  await browseLevels(c, { tab: 'mine', userId: 'u1' });
  assert.deepEqual(find(c.calls, 'eq'), [['eq', 'author_id', 'u1']]);

  // Liked: joined with my likes.
  c = fakeClient();
  await browseLevels(c, { tab: 'liked', userId: 'u1' });
  assert.match(find(c.calls, 'select')[0][1], /liked:likes!inner\(user_id\)/);
  assert.deepEqual(find(c.calls, 'eq'), [['eq', 'status', 'published'], ['eq', 'liked.user_id', 'u1']]);

  // Signed out: My levels / Liked ask nothing.
  c = fakeClient();
  assert.deepEqual(await browseLevels(c, { tab: 'liked' }), { rows: [], total: 0 });
  assert.equal(c.calls.length, 0);

  // Reports (admins): reported or hidden levels.
  c = fakeClient();
  await browseLevels(c, { tab: 'reports' });
  assert.deepEqual(find(c.calls, 'or'), [['or', 'reports.gt.0,status.eq.hidden']]);
});

test('browse: search and filters', async () => {
  const O = C.online;
  const c = fakeClient();
  await browseLevels(c, { tab: 'new', search: ' drop, (zone)* ', rules: 'yes', length: 'medium', difficulty: 'hard' });
  assert.deepEqual(find(c.calls, 'or'), [['or', 'name.ilike."*drop zone*",author_name.ilike."*drop zone*"']]);
  assert.deepEqual(find(c.calls, 'eq'), [['eq', 'status', 'published'], ['eq', 'rules_changed', true]]);
  assert.deepEqual(find(c.calls, 'gte'), [['gte', 'stage_height', O.LEVEL_LENGTH_SHORT_MAX], ['gte', 'plays', O.LEVEL_DIFFICULTY_MIN_PLAYS]]);
  assert.deepEqual(find(c.calls, 'lt'), [['lt', 'stage_height', O.LEVEL_LENGTH_LONG_MIN], ['lt', 'clear_rate', O.LEVEL_HARD_CLEAR_RATE]]);
  assert.equal(cleanSearch('a"b\\c,d.e:f'), 'a b c d e f', 'nothing that could change the filter');
  assert.equal(cleanSearch('x'.repeat(100)).length, O.LEVEL_SEARCH_MAX_LENGTH);
});

test('browse: rows come back with their level checked (a broken one is null, not an error)', async () => {
  const good = { ...newLevel(), name: 'Good' };
  const { rows, total } = await browseLevels(fakeClient([{ id: 'a', level_json: good }, { id: 'b', level_json: { nope: 1 } }], 41), {});
  assert.equal(total, 41);
  assert.equal(rows[0].level.name, 'Good');
  assert.equal(rows[1].level, null);
});

test('length and difficulty labels', () => {
  const O = C.online;
  assert.equal(lengthOf({ stage_height: O.LEVEL_LENGTH_SHORT_MAX - 1 }), 'short');
  assert.equal(lengthOf({ stage_height: O.LEVEL_LENGTH_SHORT_MAX }), 'medium');
  assert.equal(lengthOf({ stage_height: O.LEVEL_LENGTH_LONG_MIN }), 'long');
  assert.equal(difficultyOf({ plays: O.LEVEL_DIFFICULTY_MIN_PLAYS - 1, clear_rate: 0 }), 'new', 'too few plays to say');
  assert.equal(difficultyOf({ plays: 100, clear_rate: O.LEVEL_EASY_CLEAR_RATE }), 'easy');
  assert.equal(difficultyOf({ plays: 100, clear_rate: O.LEVEL_HARD_CLEAR_RATE }), 'medium');
  assert.equal(difficultyOf({ plays: 100, clear_rate: O.LEVEL_HARD_CLEAR_RATE - 0.01 }), 'hard');
});

test('custom rules are described for the badge and the level page', () => {
  const { level } = parseLevel({
    ...newLevel(),
    stageWidth: 80,
    rules: { gravity: 20, wrapAround: false, timeLimit: 65, startingItem: { id: 'rope', level: 2 }, startingModifiers: [{ id: 'heavyweight', stacks: 2 }] },
  });
  const lines = rulesText(level);
  assert.ok(lines.includes('Stage width: 80'));
  assert.ok(lines.includes('Gravity: 20'));
  assert.ok(lines.includes('Wrap-around: off (walls)'));
  assert.ok(lines.some((l) => /^Time limit: 1:05/.test(l)), lines.join(' | '));
  assert.ok(lines.includes('Starting item: Rope (level 2)'));
  assert.ok(lines.includes('Starting modifiers: Heavyweight ×2'));
  assert.deepEqual(rulesText(parseLevel({ ...newLevel(), stageWidth: C.world.STAGE_WIDTH }).level), []);
});

test('preview layout: tall levels are cut into columns to fill the box', () => {
  const short = previewLayout(60, 80, 96, 132);
  assert.equal(short.columns, 1);
  const tall = previewLayout(60, 2000, 96, 132);
  assert.ok(tall.columns > 1, 'a long level uses several columns');
  // Whatever it picks fits in the box.
  for (const [w, h] of [[30, 3000], [150, 100], [60, 600]]) {
    const { columns: k, scale: s, gap } = previewLayout(w, h, 96, 132);
    assert.ok((k * w + (k - 1) * gap) * s <= 96 + 1e-9 && (h / k) * s <= 132 + 1e-9, `${w}x${h}`);
  }
});

test('times made while signed out are kept on the device (the best one per level)', () => {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  try {
    const t = (time, version = 1) => ({ id: 'lvl', version, time, run: 'r1.x', name: 'Ali', at: Date.now() });
    assert.equal(keepPendingTime(t(10)), true);
    assert.equal(keepPendingTime(t(12)), false, 'a slower time keeps the faster one');
    assert.equal(pendingTime('lvl', 1).time, 10);
    assert.equal(pendingTime('lvl', 2), null, 'only for the version it was made on');
    assert.equal(keepPendingTime(t(14, 2)), true, 'a new version replaces it');
    assert.equal(pendingTime('lvl', 2).time, 14);
    dropPendingTime('lvl');
    assert.equal(pendingTime('lvl', 2), null);
  } finally {
    delete globalThis.localStorage;
  }
});
