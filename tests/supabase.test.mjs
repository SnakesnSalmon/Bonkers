/**
 * Milestone 10d: the online levels database (supabase/schema.sql), run in
 * PGlite (Postgres compiled to WebAssembly) with a small stand-in for
 * Supabase's auth schema: auth.uid() reads the signed-in user like Supabase
 * does, and the anon / authenticated roles are the website's two roles.
 * Run: npm test
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { CONFIG as C } from '../src/config.js';
import { buildSchemaSql } from '../tools/supabase-sql.mjs';
import { parseLevel, stageToLevel } from '../src/level/format.js';
import { generateStage } from '../src/level/generator/stageGenerator.js';
import { newLevel } from '../src/editor/model.js';
import { uploadRow } from '../src/online/levels.js';

const ALICE = '00000000-0000-4000-8000-00000000000a';
const BOB = '00000000-0000-4000-8000-00000000000b';
const CAROL = '00000000-0000-4000-8000-00000000000c';
const DAVE = '00000000-0000-4000-8000-00000000000d';
let db;

before(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;
    grant usage on schema public to anon, authenticated;
    insert into auth.users values ('${ALICE}'), ('${BOB}'), ('${CAROL}'), ('${DAVE}');
  `);
  await db.exec(buildSchemaSql());
  await db.exec(buildSchemaSql()); // running it again is safe
});

/** Run queries as a signed-in user (or anonymously with null), like the website does. */
async function as(uid, fn) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false); set role ${uid ? 'authenticated' : 'anon'};`);
  try {
    return await fn();
  } finally {
    await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`);
  }
}
const q = async (sql, params) => (await db.query(sql, params)).rows;

/** A small valid level, as the editor would upload it. */
function level(extra = {}) {
  return parseLevel({
    ...newLevel(),
    name: 'Drop zone',
    description: 'Fall, then fall more.',
    stageWidth: 60,
    stageHeight: 40,
    start: { x: 30, y: 1.1 },
    goal: { x: 0, y: -40, width: 60 },
    platforms: [{ points: [[0, -2], [60, -2], [60, 0], [0, 0]], surfaceType: 'normal' }],
    ...extra,
  }).level;
}

/** Insert a level as uid through the same row the game sends. Returns the row. */
async function upload(uid, lv = level(), more = {}) {
  const row = { ...uploadRow(lv, { name: 'Ali', time: 3.25, run: 'r1.abc' }), ...more };
  const cols = Object.keys(row);
  return as(uid, async () => (await q(`insert into public.levels (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')}) returning *`, cols.map((k) => (row[k] !== null && typeof row[k] === 'object' ? JSON.stringify(row[k]) : row[k]))))[0]);
}

const rejects = (p, re) => assert.rejects(p, (err) => (re.test(err.message) ? true : assert.fail(`expected ${re}, got: ${err.message}`)));

test('the committed supabase/schema.sql is up to date with config.js', async () => {
  const file = await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
  assert.equal(file.replace(/\r\n/g, '\n'), buildSchemaSql(), 'run: npm run supabase-sql');
});

test('upload: signed in only; the server owns the author, counters, status and copies', async () => {
  await rejects(upload(null), /permission denied|row-level security|Sign in/);
  const row = await upload(ALICE, level({ rules: { gravity: 40 } }), { plays: 999, likes: 50, status: 'hidden', version: 7, author_id: BOB, name: 'Spoofed' });
  assert.equal(row.author_id, ALICE);
  assert.deepEqual([row.plays, row.likes, row.version, row.status], [0, 0, 1, 'published']);
  assert.equal(row.name, 'Drop zone', 'name comes from the level itself');
  assert.equal(row.description, 'Fall, then fall more.');
  assert.equal(row.rules_changed, true);
  assert.equal(row.level_json.author, 'Ali', 'author in the level = the uploader');
  assert.equal(row.level_json.id, undefined);
  // Anyone can read published levels, without an account.
  const seen = await as(null, () => q('select id, name from public.levels where id = $1', [row.id]));
  assert.equal(seen.length, 1);
  const plain = await upload(BOB, level({ stageWidth: C.world.STAGE_WIDTH }));
  assert.equal(plain.rules_changed, false, 'the default stage width and no rules: not custom');
  const fresh = await upload(BOB, level({ stageWidth: C.editor.EDITOR_NEW_LEVEL_STAGE_WIDTH }));
  assert.equal(fresh.rules_changed, false, "a new level's width is not custom either");
  const wide = await upload(BOB, level({ stageWidth: 80 }));
  assert.equal(wide.rules_changed, true, 'any other width is');
  // Running the schema again fixes the flag on levels saved under an older rule.
  await q('update public.levels set rules_changed = true where id = $1', [fresh.id]);
  await db.exec(buildSchemaSql());
  assert.equal((await q('select rules_changed from public.levels where id = $1', [fresh.id]))[0].rules_changed, false);
});

test('server-side checks match the loader: bad levels and text are refused', async () => {
  const bad = (patch) => {
    const lv = level();
    patch(lv);
    return upload(CAROL, lv);
  };
  await rejects(bad((lv) => (lv.platforms[0].points = [[0, 0], [10, 10], [10, 0], [0, 5]])), /crosses itself/);
  await rejects(bad((lv) => (lv.platforms[0].points = [[0, 0], [1, 1], [2, 2]])), /no area/);
  await rejects(bad((lv) => (lv.rules = { gravity: 999 })), /gravity is out of range/);
  await rejects(bad((lv) => (lv.rules = { flying: true })), /Unknown rule/);
  await rejects(bad((lv) => (lv.rules = { startingItem: { id: 'jetpack', level: 1 } })), /Unknown starting item/);
  await rejects(bad((lv) => (lv.platforms = Array.from({ length: C.editor.EDITOR_MAX_PLATFORMS + 1 }, () => lv.platforms[0]))), /Too many platforms/);
  await rejects(bad((lv) => (lv.platforms[0].points[0] = [0, 'x'])), /must be a number/);
  await rejects(bad((lv) => (lv.stageWidth = 1000)), /stage width/);
  await rejects(bad((lv) => (lv.goal.y = -5000)), /goal is outside/);
  await rejects(bad((lv) => (lv.name = 'shit level')), /isn't allowed/);
  await rejects(bad((lv) => (lv.name = 'x'.repeat(C.editor.LEVEL_NAME_MAX_LENGTH + 1))), /too long/);
  await rejects(upload(CAROL, level(), { author_name: 'Bitches' }), /isn't allowed/);
  await rejects(upload(CAROL, level(), { creator_time: null }), /Finish your level/);
  await rejects(upload(CAROL, level({ rules: { timeLimit: 2 } })), /slower than the level's time limit/);
  await rejects(upload(CAROL, level(), { creator_run: 'nope' }), /recording/);
  // Words that only contain a filtered word are fine ("Dickens").
  assert.ok(await upload(CAROL, level({ name: 'Dickens drop' })));
});

test('real generated platforms pass the server checks too (same crossing test)', async () => {
  const def = generateStage('4242');
  const { level: full } = stageToLevel(def, '4242');
  const lv = parseLevel({ ...full, name: 'Stage slice', platforms: full.platforms.slice(0, 60) }).level;
  assert.ok(await upload(DAVE, lv));
});

test('daily upload limit (deleting a level does not give the upload back)', async () => {
  const uid = '00000000-0000-4000-8000-0000000000ee';
  await db.exec(`insert into auth.users values ('${uid}')`);
  assert.equal((await as(uid, () => q('select public.uploads_left() as n')))[0].n, C.online.LEVEL_UPLOADS_PER_DAY);
  const rows = [];
  for (let i = 0; i < C.online.LEVEL_UPLOADS_PER_DAY; i++) rows.push(await upload(uid));
  assert.equal((await as(uid, () => q('select public.uploads_left() as n')))[0].n, 0);
  await as(uid, () => q('delete from public.levels where id = $1', [rows[0].id]));
  await rejects(upload(uid), /up to \d+ levels a day/);
  assert.equal((await as(null, () => q('select public.uploads_left() as n')))[0].n, 0, 'signed out: none');
});

test('only the author edits or deletes; an edit is a new version; counters stay the server’s', async () => {
  const row = await upload(ALICE);
  // Someone else: no rows change.
  await as(BOB, () => q(`update public.levels set author_name = 'Bob' where id = $1`, [row.id]));
  await as(BOB, () => q('delete from public.levels where id = $1', [row.id]));
  assert.equal((await q('select author_name from public.levels where id = $1', [row.id]))[0].author_name, 'Ali');
  // Owner functions set a best time; then the author edits the level.
  await q(`update public.levels set best_time = 5, plays = 3 where id = $1`, [row.id]);
  const edited = level({ name: 'Drop zone 2' });
  await as(ALICE, () => q(`update public.levels set level_json = $2, plays = 0, status = 'published', version = 1 where id = $1`, [row.id, JSON.stringify(edited)]));
  const after = (await q('select * from public.levels where id = $1', [row.id]))[0];
  assert.equal(after.version, 2, 'edited level: version up');
  assert.equal(after.best_time, null, 'its leaderboard starts over');
  assert.equal(after.plays, 3, 'players cannot touch counters');
  assert.equal(after.name, 'Drop zone 2');
  // Changing only the name text (no level change) doesn't bump the version... but it is the level_json: covered above.
  await as(ALICE, () => q('delete from public.levels where id = $1', [row.id]));
  assert.equal((await q('select count(*)::int as n from public.levels where id = $1', [row.id]))[0].n, 0);
});

test('likes: one per player, counted; reports: enough from different players hide a level', async () => {
  const row = await upload(ALICE);
  await rejects(as(null, () => q('insert into public.likes (level_id) values ($1)', [row.id])), /permission denied/);
  await as(BOB, () => q('insert into public.likes (level_id) values ($1)', [row.id]));
  await rejects(as(BOB, () => q('insert into public.likes (level_id) values ($1)', [row.id])), /duplicate key/);
  await as(CAROL, () => q('insert into public.likes (level_id) values ($1)', [row.id]));
  assert.equal((await q('select likes from public.levels where id = $1', [row.id]))[0].likes, 2);
  await as(CAROL, () => q('delete from public.likes where level_id = $1', [row.id]));
  assert.equal((await q('select likes from public.levels where id = $1', [row.id]))[0].likes, 1);
  // A player only sees their own likes.
  assert.equal((await as(CAROL, () => q('select * from public.likes where level_id = $1', [row.id]))).length, 0);

  const report = (uid) => as(uid, () => q(`insert into public.reports (level_id, reason) values ($1, 'broken')`, [row.id]));
  const users = [BOB, CAROL, DAVE].slice(0, C.online.LEVEL_REPORT_HIDE_THRESHOLD);
  for (const u of users.slice(0, -1)) await report(u);
  await rejects(report(BOB), /duplicate key/);
  assert.equal((await q('select status from public.levels where id = $1', [row.id]))[0].status, 'published');
  await report(users.at(-1));
  assert.equal((await q('select status, reports from public.levels where id = $1', [row.id]))[0].status, 'hidden');
  assert.equal((await as(null, () => q('select id from public.levels where id = $1', [row.id]))).length, 0, 'hidden from everyone...');
  assert.equal((await as(ALICE, () => q('select id from public.levels where id = $1', [row.id]))).length, 1, '...but its author');
  // The author can't unhide it; an admin can.
  await as(ALICE, () => q(`update public.levels set status = 'published' where id = $1`, [row.id]));
  assert.equal((await q('select status from public.levels where id = $1', [row.id]))[0].status, 'hidden');
  await q(`insert into private.admins values ($1)`, [DAVE]);
  assert.equal((await as(DAVE, () => q('select public.am_i_admin() as a')))[0].a, true);
  assert.equal((await as(DAVE, () => q('select * from public.reports where level_id = $1', [row.id]))).length, users.length, 'admins see all reports');
  await as(DAVE, () => q(`update public.reports set resolved = true where level_id = $1`, [row.id]));
  await as(DAVE, () => q(`update public.levels set status = 'published' where id = $1`, [row.id]));
  assert.deepEqual((await q('select status, reports from public.levels where id = $1', [row.id]))[0], { status: 'published', reports: 0 });
});

test('10e: browser columns (length, clear rate); admins delete times and the best time is worked out again', async () => {
  const row = await upload(ALICE, level({ stageHeight: 40 }));
  assert.equal(row.stage_height, 40);
  assert.equal(row.clear_rate, null, 'no plays yet');
  for (let i = 0; i < 4; i++) await as(null, () => q('select public.record_play($1)', [row.id]));
  await as(null, () => q('select public.record_clear($1)', [row.id]));
  assert.equal((await q('select clear_rate from public.levels where id = $1', [row.id]))[0].clear_rate, 0.25);
  // Filters work for anyone, like the browser sends them.
  assert.ok((await as(null, () => q('select id from public.levels where stage_height < 100 and clear_rate < 0.5'))).some((r) => r.id === row.id));
  // Players can't write the computed columns.
  await rejects(as(ALICE, () => q('update public.levels set clear_rate = 1 where id = $1', [row.id])), /generated|cannot|only be updated to DEFAULT/);

  const submit = (uid, t, name) => as(uid, () => q(`select public.submit_time($1, 1, $2, 'r1.x', $3)`, [row.id, t, name]));
  await submit(BOB, 5, 'Bob');
  await submit(CAROL, 4, 'Carol');
  assert.equal((await q('select best_time_player from public.levels where id = $1', [row.id]))[0].best_time_player, 'Carol');
  // Not an admin: nothing is deleted.
  await as(BOB, () => q('delete from public.level_times where level_id = $1 and user_id = $2', [row.id, CAROL]));
  assert.equal((await q('select count(*)::int as n from public.level_times where level_id = $1', [row.id]))[0].n, 2);
  // An admin (DAVE, made admin above) deletes Carol's time: Bob's is the best now.
  await q(`insert into private.admins values ($1) on conflict do nothing`, [DAVE]);
  await as(DAVE, () => q('delete from public.level_times where level_id = $1 and user_id = $2', [row.id, CAROL]));
  assert.deepEqual((await q('select best_time, best_time_player from public.levels where id = $1', [row.id]))[0], { best_time: 5, best_time_player: 'Bob' });
  await as(DAVE, () => q('delete from public.level_times where level_id = $1', [row.id]));
  assert.deepEqual((await q('select best_time, best_time_player from public.levels where id = $1', [row.id]))[0], { best_time: null, best_time_player: null });
  // An admin hides a level that nobody reported, and the browser's Reports tab finds it.
  await as(DAVE, () => q(`update public.levels set status = 'hidden' where id = $1`, [row.id]));
  assert.ok((await as(DAVE, () => q(`select id from public.levels where reports > 0 or status = 'hidden'`))).some((r) => r.id === row.id));
});

test('times: signed in only, best per player per version; plays count without an account', async () => {
  const row = await upload(ALICE);
  const submit = (uid, t, v = 1) => as(uid, () => q(`select public.submit_time($1, $2, $3, 'r1.x', 'Bob') as best`, [row.id, v, t]));
  await rejects(submit(null, 4), /permission denied|Sign in/);
  assert.equal((await submit(BOB, 4))[0].best, 4);
  assert.equal((await submit(BOB, 6))[0].best, 4, 'a slower time keeps the best');
  assert.equal((await submit(BOB, 3.5))[0].best, 3.5);
  await rejects(submit(BOB, 3, 2), /updated since you played/);
  await rejects(as(BOB, () => q(`select public.submit_time($1, 1, 2, 'r1.x', 'fuck')`, [row.id])), /isn't allowed/);
  const lv = (await q('select best_time, best_time_player from public.levels where id = $1', [row.id]))[0];
  assert.deepEqual(lv, { best_time: 3.5, best_time_player: 'Bob' });
  assert.equal((await as(null, () => q('select * from public.level_times where level_id = $1', [row.id]))).length, 1, 'boards are public');
  await rejects(as(BOB, () => q(`insert into public.level_times values ($1, 1, $2, 'Bob', 0.1, 'r1.x')`, [row.id, BOB])), /permission denied/);
  await as(null, () => q('select public.record_play($1)', [row.id]));
  await as(null, () => q('select public.record_clear($1)', [row.id]));
  assert.deepEqual((await q('select plays, clears from public.levels where id = $1', [row.id]))[0], { plays: 1, clears: 1 });
});

test('Daily / Infinite leaderboards: best per player per board, Dailies only around their day, admins delete', async () => {
  const day = (n) => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const daily = (n) => [`daily:daily-${day(n)}`, `daily-${day(n)}`];
  const post = (uid, [board, seed], score, name = 'Bob') =>
    as(uid, () => q(`select public.submit_score($1, $2, $3, 'r1.x', $4, '#ff4d4d') as best`, [board, seed, score, name]));
  const best = async (rows) => rows[0].best;

  await rejects(post(null, daily(0), 30), /permission denied|Sign in/);
  // Daily: lower times are better.
  assert.equal(await best(await post(BOB, daily(0), 30)), 30);
  assert.equal(await best(await post(BOB, daily(0), 40)), 30, 'a slower time keeps the best');
  assert.equal(await best(await post(BOB, daily(0), 25)), 25);
  // Infinite: deeper is better, on any seed.
  const inf = (seed) => ['infinite', seed];
  assert.equal(await best(await post(BOB, inf('123'), 500)), 500);
  assert.equal(await best(await post(BOB, inf('456'), 300)), 500, 'a shallower run keeps the best');
  assert.equal(await best(await post(BOB, inf('789'), 800)), 800);
  assert.equal((await q(`select seed from public.run_scores where board = 'infinite' and user_id = $1`, [BOB]))[0].seed, '789');
  // Days: yesterday's is still open (DAILY_POST_DAYS_LATE), older and future ones aren't.
  assert.ok(C.online.DAILY_POST_DAYS_LATE >= 1);
  await post(BOB, daily(-1), 50);
  await rejects(post(BOB, daily(-C.online.DAILY_POST_DAYS_LATE - 1), 50), /is over/);
  await rejects(post(BOB, daily(1), 50), /hasn't started/);
  // The board name and seed must agree; unknown boards and bad values are refused.
  await rejects(post(BOB, [`daily:daily-${day(0)}`, `daily-${day(-1)}`], 20), /Unknown leaderboard/);
  await rejects(post(BOB, ['stage:abc', 'abc'], 20), /Unknown leaderboard/);
  await rejects(post(BOB, ['daily:daily-2026-13-45', 'daily-2026-13-45'], 20), /Invalid day/);
  await rejects(post(BOB, daily(0), 0), /Invalid score/);
  await rejects(post(BOB, daily(0), 20, 'fuck'), /isn't allowed/);
  // Anyone reads the boards; nobody writes them directly.
  assert.equal((await as(null, () => q(`select * from public.run_scores where board = $1`, [daily(0)[0]]))).length, 1);
  await rejects(as(BOB, () => q(`insert into public.run_scores (board, user_id, player_name, seed, score, run) values ('infinite', $1, 'Bob', '1', 99999, 'r1.x')`, [BOB])), /permission denied/);
  // Only admins delete entries (DAVE was made an admin earlier).
  await as(CAROL, () => q(`delete from public.run_scores where user_id = $1`, [BOB]));
  assert.equal((await q(`select count(*)::int as n from public.run_scores where user_id = $1`, [BOB]))[0].n, 3);
  await q(`insert into private.admins values ($1) on conflict do nothing`, [DAVE]);
  await as(DAVE, () => q(`delete from public.run_scores where board = 'infinite' and user_id = $1`, [BOB]));
  assert.equal((await q(`select count(*)::int as n from public.run_scores where user_id = $1`, [BOB]))[0].n, 2);
});
