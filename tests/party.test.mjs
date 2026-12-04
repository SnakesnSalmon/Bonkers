/**
 * Milestone 8: the party server (Colyseus), with real SDK clients over
 * WebSockets: codes, lobby, host rules, countdown, ghost relay and its
 * sanity checks, results, rematch, chat, host hand-over and reconnects.
 * Run: npm test
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@colyseus/sdk';
import { CONFIG as C } from '../src/config.js';
import { startPartyServer } from '../server/index.mjs';
import { filterChat } from '../server/partyRoom.mjs';

const PORT = 3600 + Math.floor(Math.random() * 300);
const URL = `ws://localhost:${PORT}`;
let server;

before(async () => {
  C.party.PARTY_COUNTDOWN = 1; // quick tests
  server = await startPartyServer(PORT);
});
after(async () => {
  await server.gracefullyShutdown(false);
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Resolve when cond() is true (polling state updates), or fail after ms. */
async function until(cond, ms = 4000, what = 'condition') {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`);
    await wait(20);
  }
}
function collect(room, type) {
  const list = [];
  room.onMessage(type, (m) => list.push(m));
  return list;
}
const players = (room) => [...room.state.players.values()];

async function party(n) {
  const host = await new Client(URL).create('party', { name: 'Host', color: C.player.BALL_COLOR_OPTIONS[1] });
  const others = [];
  for (let i = 1; i < n; i++) others.push(await new Client(URL).joinById(host.roomId, { name: `P${i}`, color: 'not-a-color' }));
  const all = [host, ...others];
  for (const r of all) r.onMessage('*', () => {}); // (messages a test doesn't look at)
  await until(() => all.every((r) => r.state.players?.size === n), 4000, 'everyone in the room');
  return all;
}
async function startRace(rooms, mode = 'stage') {
  const [host] = rooms;
  host.send('settings', { mode, seed: 'party-test' });
  await until(() => host.state.mode === mode, 2000, 'settings');
  const starts = rooms.map((r) => collect(r, 'start'));
  for (const r of rooms) r.send('ready', { ready: true });
  await until(() => players(host).every((p) => p.ready), 2000, 'ready');
  host.send('start');
  await until(() => starts.every((s) => s.length === 1), 4000, 'start');
  return starts[0][0];
}
const leaveAll = (rooms) => Promise.all(rooms.map((r) => r.leave().catch(() => {})));

test('party: created with a short code; joined by it; the first player hosts; names/colors cleaned', async () => {
  const rooms = await party(2);
  const [host, guest] = rooms;
  assert.match(host.roomId, new RegExp(`^[A-Z2-9]{${C.party.PARTY_CODE_LENGTH}}$`));
  assert.equal(host.state.code, host.roomId);
  assert.equal(host.state.hostId, host.sessionId);
  const g = guest.state.players.get(guest.sessionId);
  assert.equal(g.color, C.player.BALL_COLOR_OPTIONS[0], 'unknown colors fall back');
  await assert.rejects(new Client(URL).joinById('ZZZZ', {}), 'no room with a made-up code');
  await leaveAll(rooms);
});

test('party: only the host changes settings and starts; start needs everyone ready; countdown then race', async () => {
  const rooms = await party(2);
  const [host, guest] = rooms;
  guest.send('settings', { mode: 'infinite', seed: 'hijack' });
  await wait(250);
  assert.equal(host.state.mode, 'stage', "a guest can't change settings");
  host.send('settings', { mode: 'daily', seed: 'daily-2026-12-01' });
  await until(() => host.state.mode === 'daily');
  host.send('ready', { ready: true });
  await wait(200);
  host.send('start');
  await wait(250);
  assert.equal(host.state.phase, 'lobby', 'not everyone is ready');
  const start = await startRace(rooms, 'stage');
  assert.deepEqual({ mode: start.mode, seed: start.seed }, { mode: 'stage', seed: 'party-test' });
  assert.equal(host.state.phase, 'race');
  await leaveAll(rooms);
});

test('party race: ghosts relayed to the others; implausible updates dropped; stage results by finish time; rematch', async () => {
  const rooms = await party(3);
  const [host, a, b] = rooms;
  await startRace(rooms, 'stage');
  const ghostsAtB = collect(b, 'ghost');
  const ghostsAtHost = collect(host, 'ghost');
  a.send('pos', { x: 10, y: -5, vx: 3, vy: -2, a: 0.5, r: 0 });
  await until(() => ghostsAtB.length === 1, 2000, 'ghost relay');
  assert.equal(ghostsAtB[0].id, a.sessionId);
  assert.equal(ghostsAtHost.length, 1);
  // Teleporting far away (same respawn id) is not plausible: dropped.
  a.send('pos', { x: 10, y: -900, vx: 0, vy: 0, a: 0, r: 0 });
  // A respawn (new id) may jump.
  a.send('pos', { x: 40, y: 1, vx: 0, vy: 0, a: 0, r: 1 });
  a.send('pos', { x: 'nope', y: 0, vx: 0, vy: 0 });
  await until(() => ghostsAtB.length >= 2, 2000, 'respawn relay');
  await wait(200);
  assert.deepEqual(ghostsAtB.map((g) => g.y), [-5, 1], 'only plausible updates relayed');
  // Finishing: a finish time longer than the race has run is rejected.
  host.send('finish', { time: 999 });
  await wait(1100);
  b.send('finish', { time: 1.3 });
  a.send('finish', { time: 1.05 });
  await until(() => players(host).filter((p) => p.finished).length === 2, 2000, 'finishes');
  assert.equal(host.state.phase, 'race', 'the host has not finished yet');
  host.send('end'); // the host may end the race early
  await until(() => host.state.phase === 'results', 2000, 'results');
  const place = (r) => host.state.players.get(r.sessionId).place;
  assert.deepEqual([place(a), place(b), place(host)], [1, 2, 3], 'fastest first, unfinished last');
  a.send('rematch'); // not the host
  await wait(200);
  assert.equal(host.state.phase, 'results');
  host.send('rematch');
  await until(() => host.state.phase === 'lobby', 2000, 'rematch');
  assert.ok(players(host).every((p) => !p.ready && !p.finished && p.place === 0));
  await leaveAll(rooms);
});

test('party infinite: the race ends when every run is over; deepest wins', async () => {
  const rooms = await party(2);
  const [host, guest] = rooms;
  await startRace(rooms, 'infinite');
  host.send('pos', { x: 5, y: -30, vx: 0, vy: -10, a: 0, r: 0, d: 30 });
  guest.send('pos', { x: 5, y: -12, vx: 0, vy: -10, a: 0, r: 0, d: 12 });
  await until(() => host.state.players.get(host.sessionId).depth > 0, 2000, 'depth');
  host.send('over', { depth: 31 });
  await wait(150);
  assert.equal(host.state.phase, 'race');
  guest.send('over', { depth: 12 });
  await until(() => host.state.phase === 'results', 2000, 'results');
  assert.equal(host.state.players.get(host.sessionId).place, 1);
  await leaveAll(rooms);
});

test('chat: filtered, length-capped, one message per second', async () => {
  assert.equal(filterChat('what the FUCKING hell'), 'what the ******* hell');
  assert.equal(filterChat('x'.repeat(500)).length, C.party.CHAT_MAX_LENGTH);
  assert.equal(filterChat('dickens is fine?'), 'dickens is fine?', 'whole words only');
  assert.equal(filterChat('you bastards'), 'you ********');
  const rooms = await party(2);
  const [host, guest] = rooms;
  const got = collect(guest, 'chat');
  const notices = collect(host, 'notice');
  host.send('chat', { text: 'hello' });
  host.send('chat', { text: 'spam' });
  await until(() => got.length === 1 && notices.some((n) => /slow down/i.test(n.text)), 2000, 'chat');
  assert.equal(got[0].text, 'hello');
  assert.equal(got[0].name, 'Host');
  await wait(1050);
  host.send('chat', { text: 'again' });
  await until(() => got.length === 2, 2000, 'second message');
  await leaveAll(rooms);
});

test('host leaves: the next player hosts; a dropped player can come back to the same seat', async () => {
  const rooms = await party(3);
  const [host, a, b] = rooms;
  await host.leave();
  await until(() => a.state.hostId === a.sessionId, 3000, 'host hand-over');
  // b drops (no consent) and reconnects with its token.
  const token = b.reconnectionToken;
  const id = b.sessionId;
  b.reconnection.enabled = false;
  await b.leave(false);
  await until(() => a.state.players.get(id)?.connected === false, 3000, 'drop noticed');
  const back = await new Client(URL).reconnect(token);
  back.onMessage('*', () => {});
  assert.equal(back.sessionId, id, 'same seat');
  await until(() => a.state.players.get(id)?.connected === true, 3000, 'back');
  await leaveAll([a, back]);
});

test('ghosts: drawn PARTY_INTERPOLATION_DELAY in the past, interpolated (the short way across the wrap)', async () => {
  const { GhostBuffer } = await import('../src/party/ghosts.js');
  const W = C.world.STAGE_WIDTH;
  const g = new GhostBuffer();
  g.push({ id: 'a', x: W - 1, y: -10, vx: 20, vy: 0, a: 0, r: 0 }, 10.0);
  g.push({ id: 'a', x: 1, y: -12, vx: 20, vy: 0, a: 1, r: 0 }, 10.1);
  const mid = g.at('a', 10.05 + C.party.PARTY_INTERPOLATION_DELAY);
  assert.ok(mid.x < 0.01 || mid.x > W - 0.01, `crossed the seam, not the stage (x=${mid.x})`);
  assert.ok(Math.abs(mid.y + 11) < 1e-9);
  // A respawn (new r) jumps instead of sliding.
  g.push({ id: 'a', x: 40, y: 1, vx: 0, vy: 0, a: 0, r: 1 }, 10.2);
  assert.equal(g.at('a', 10.15 + C.party.PARTY_INTERPOLATION_DELAY).x, 40);
});

test('perks: same seed, same cards at the same milestone, whatever was picked before (party fairness)', async () => {
  const { InfiniteMode } = await import('../src/modes/infiniteMode.js');
  const { Game } = await import('../src/core/game.js');
  const cards = (firstPick) => {
    const mode = new InfiniteMode('same-cards', { worker: false });
    new Game(mode);
    const player = { grounded: true, dead: false, flying: false, modifiers: [], item: null, detachRope() {} };
    mode.maxDepth = mode.nextPerkDepth + 1;
    mode.updatePerks(player);
    mode.choosePerk({ player }, firstPick);
    mode.maxDepth = mode.nextPerkDepth + 1;
    mode.updatePerks(player);
    return mode.pendingPerk.map((c) => c.category + (c.def ?? c.item).id);
  };
  const a = cards(0);
  const b = cards(2);
  // The second popup's own stream is the same; only options the earlier pick
  // made impossible (e.g. the item now held) can differ.
  assert.ok(a.filter((k) => b.includes(k)).length >= 2, `${a} vs ${b}`);
});

test('party depth: the client score (deepest platform touched), never deeper than the ball was seen', async () => {
  const rooms = await party(2);
  const [host, guest] = rooms;
  await startRace(rooms, 'stage');
  host.send('pos', { x: 5, y: -20, vx: 0, vy: -10, a: 0, r: 0, d: 14 });
  await until(() => guest.state.players.get(host.sessionId).depth === 14, 2000, 'score depth');
  await wait(150);
  host.send('pos', { x: 5, y: -24, vx: 0, vy: -10, a: 0, r: 0, d: 500 }); // claims more than it has been
  await until(() => guest.state.players.get(host.sessionId).depth > 14, 2000, 'capped depth');
  assert.equal(guest.state.players.get(host.sessionId).depth, 25, 'capped at the deepest seen (+1)');
  await leaveAll(rooms);
});

// --- Milestone 10f: custom levels --------------------------------------------------

const { newLevel } = await import('../src/editor/model.js');
const { parseLevel } = await import('../src/level/format.js');
const { levelHash } = await import('../src/level/share.js');
const { checkPartyLevel } = await import('../src/party/partyLevel.js');

/** A level 100 wide (wrapping), its highest point at y 30. */
function raceLevel(extra = {}) {
  return parseLevel({
    ...newLevel(),
    name: 'Race me',
    author: 'Tester',
    rules: { gravity: 40 },
    stageWidth: 100,
    stageHeight: 60,
    start: { x: 50, y: 30 },
    goal: { x: 0, y: -60, width: 100 },
    platforms: [{ points: [[40, 26], [60, 26], [60, 28], [40, 28]], surfaceType: 'normal' }],
    ...extra,
  }).level;
}

test('party custom level: the host sends it; checked, fingerprinted, downloaded; ready only with the right one', async () => {
  const rooms = await party(2);
  const [host, guest] = rooms;
  const lv = raceLevel();
  const hash = levelHash(lv);
  // Not the host: ignored. The level mode can't be picked before a level is in.
  guest.send('level', { json: JSON.stringify(lv) });
  host.send('settings', { mode: 'level' });
  await wait(250);
  assert.equal(host.state.levelHash, '');
  assert.equal(host.state.mode, 'stage');
  // Broken and oversized levels are refused, with a reason.
  const errors = collect(host, 'levelError');
  host.send('level', { json: '{"formatVersion":1}' });
  host.send('level', { json: 'x'.repeat(C.party.PARTY_MAX_LEVEL_BYTES + 1) });
  await until(() => errors.length === 2, 2000, 'level errors');
  assert.match(errors[1].message, /too big/);
  assert.equal(host.state.levelHash, '');
  // A good one: everyone sees it in the state.
  host.send('ready', { ready: true });
  await until(() => players(host)[0].ready, 2000, 'host ready');
  host.send('level', { json: JSON.stringify(lv), id: '00000000-0000-4000-8000-00000000000a' });
  await until(() => guest.state.levelHash === hash, 2000, 'level in the state');
  assert.equal(guest.state.mode, 'level');
  assert.deepEqual([guest.state.levelName, guest.state.levelAuthor, guest.state.levelWidth], ['Race me', 'Tester', 100]);
  assert.equal(guest.state.levelId, '00000000-0000-4000-8000-00000000000a');
  assert.ok(players(host).every((p) => !p.ready), 'a new level: everyone confirms again');
  // Ready only with the level's fingerprint.
  guest.send('ready', { ready: true });
  guest.send('ready', { ready: true, level: 'wrong' });
  await wait(250);
  assert.ok(!guest.state.players.get(guest.sessionId).ready, 'no level, no ready');
  // Download: the same level, which checks out.
  const data = collect(guest, 'levelData');
  guest.send('getLevel');
  guest.send('getLevel'); // too soon: ignored
  await until(() => data.length === 1, 2000, 'level data');
  await wait(200);
  assert.equal(data.length, 1, 'rate limited');
  assert.equal(data[0].hash, hash);
  assert.deepEqual(checkPartyLevel(data[0].json, hash), lv);
  assert.equal(checkPartyLevel(data[0].json.replace('"gravity":40', '"gravity":41'), hash), null, 'another version fails the check');
  // Start: the start message names the level.
  const starts = rooms.map((r) => collect(r, 'start'));
  for (const r of rooms) r.send('ready', { ready: true, level: hash });
  await until(() => players(host).every((p) => p.ready), 2000, 'ready');
  host.send('start');
  await until(() => starts.every((s) => s.length === 1), 4000, 'start');
  assert.equal(starts[0][0].mode, 'level');
  assert.equal(starts[0][0].level, hash);
  // The height check uses the level's top (its highest point + 50), not a stage's (50).
  const ghosts = collect(guest, 'ghost');
  host.send('pos', { x: 50, y: 70, vx: 0, vy: 0, a: 0, r: 0 });
  await until(() => ghosts.length === 1, 2000, 'ghost above a stage top');
  await wait(150);
  host.send('pos', { x: 50, y: 85, vx: 0, vy: 0, a: 0, r: 0 }); // above this level's top
  await wait(250);
  assert.equal(ghosts.length, 1, 'too high for this level');
  await leaveAll(rooms);
});

test('party custom level: a big level gets through; the wrap check uses the level width', async () => {
  const rooms = await party(2);
  const [host, guest] = rooms;
  const lv = raceLevel();
  // ~150 KB (the long description is cut by the loader): still well under the server's message limit.
  host.send('level', { json: JSON.stringify({ ...lv, description: 'x'.repeat(150000) }) });
  await until(() => guest.state.mode === 'level', 2000, 'level');
  assert.ok(host.connection.isOpen, 'the host is still connected');
  const hash = levelHash(lv);
  const starts = rooms.map((r) => collect(r, 'start'));
  for (const r of rooms) r.send('ready', { ready: true, level: hash });
  await until(() => players(host).every((p) => p.ready), 2000, 'ready');
  host.send('start');
  await until(() => starts.every((s) => s.length === 1), 4000, 'start');
  const ghosts = collect(guest, 'ghost');
  // Straight after each other: 99 units apart is a teleport, unless it's the
  // short way (1 unit) across this level's 100-wide wrap.
  host.send('pos', { x: 99.5, y: 20, vx: 0, vy: 0, a: 0, r: 0 });
  host.send('pos', { x: 0.5, y: 20, vx: 0, vy: 0, a: 0, r: 0 });
  host.send('pos', { x: 50.5, y: 20, vx: 0, vy: 0, a: 0, r: 0 }); // 50 across: a teleport
  await until(() => ghosts.length === 2, 2000, 'across the wrap');
  await wait(250);
  assert.deepEqual(ghosts.map((g) => g.x), [99.5, 0.5]);
  await leaveAll(rooms);
});
