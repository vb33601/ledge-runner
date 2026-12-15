// HTTP contract tests against a running dev server. The game's API is only real when it answers
// over HTTP, so these hit the routes, not the validation helpers.
//   npm run dev            (in another terminal)
//   npm run test:api       (BASE_URL=http://localhost:3000 by default)
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_LEVEL_NUMBER as MAX_LEVEL } from '../components/level-runner/lib/levels.ts';

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';

async function call(path, init) {
  const res = await fetch(BASE + path, init);
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body };
}

const json = (method, body) => ({ method, headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) });

before(async () => {
  const { status } = await call('/api/scores');
  assert.equal(status, 200, `expected ${BASE} to be serving; start it with \`npm run dev\``);
});

test('scores: validation rejects bad bodies with 400 and a specific message', async () => {
  const cases = [
    [{ ...validScore(), name: '' }, /name/],
    [{ ...validScore(), level: 101 }, /level/],
    [{ ...validScore(), timeMs: 10 }, /timeMs/],
    [{ ...validScore(), deaths: -1 }, /deaths/],
  ];
  for (const [body, msg] of cases) {
    const r = await call('/api/scores', json('POST', body));
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.match(r.body.error, msg);
  }
  const notJson = await call('/api/scores', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' });
  assert.equal(notJson.status, 400);
  assert.match(notJson.body.error, /JSON/);
  const badQuery = await call('/api/scores?level=0');
  assert.equal(badQuery.status, 400);
});

function validScore() {
  // Names are capped at 16 characters, so the board's many earlier runs share short prefixes —
  // a random suffix alone repeats now and then and would let this test read another run's row.
  return { name: `Api ${Math.random().toString(36).slice(2, 10)}`.slice(0, 16), level: 1, timeMs: 20000, deaths: 0 };
}

test('scores: a slower run ranks behind a faster one and the leaderboard keeps the best per name', async () => {
  const slow = validScore();
  const fast = { ...slow, timeMs: 9000 };
  const r1 = await call('/api/scores', json('POST', fast));
  assert.equal(r1.status, 201);

  const list = await call('/api/scores?level=1');
  assert.equal(list.status, 200);
  // The board is only the top 10 and may already hold faster runs, so locate the player's
  // position on it rather than comparing rank numbers, which count every player.
  const names = list.body.scores.map((s) => s.name);
  const pos = names.indexOf(slow.name);
  if (pos >= 0) {
    // Within the top 10 the board's position and the POST rank must agree.
    assert.equal(r1.body.rank, pos + 1, 'POST rank matches the board position');
  } else {
    // Past the top 10: every listed player is faster, so the rank is beyond the page.
    assert.ok(r1.body.rank > list.body.scores.length, 'POST rank is past the shown page');
  }

  // A slower run from the same player must not demote them on the board — nor be ranked ahead
  // of their own best in the POST response.
  const r2 = await call('/api/scores', json('POST', slow));
  assert.equal(r2.status, 201);
  assert.equal(r2.body.rank, r1.body.rank, 'the slower run ranks where the player already stands');

  // A player can fall off the top-10 page, so use level 3's quiet board to check the shape of
  // the listing, and level 1's to check the best-per-name rule among what is shown.
  // The board's top 10 is taken by a dozen earlier 12 s runs on level 3, so this player's run
  // must be faster than every one of them to be on the page the assertions read.
  const solo = { name: validScore().name, level: 3, timeMs: 6000, deaths: 1 };
  await call('/api/scores', json('POST', { ...solo, timeMs: 7000 }));
  await call('/api/scores', json('POST', solo));
  const after = await call('/api/scores?level=3');
  const mine = after.body.scores.filter((s) => s.name === solo.name);
  assert.equal(mine.length, 1, 'one row per player');
  assert.equal(mine[0].timeMs, 6000, 'the best time is shown');
  assert.equal(new Set(after.body.scores.map((s) => s.name)).size, after.body.scores.length, 'no duplicate names');
  const times = after.body.scores.map((s) => s.timeMs);
  assert.deepEqual(times, [...times].sort((a, b) => a - b), 'sorted fastest first');
  assert.deepEqual(after.body.scores.map((s) => s.rank), after.body.scores.map((_, i) => i + 1));
});

test('progress: a new player starts at level 1 and progress only moves forward', async () => {
  const id = crypto.randomUUID();
  const fresh = await call(`/api/progress?playerId=${id}`);
  assert.equal(fresh.status, 200);
  assert.deepEqual({ level: fresh.body.progress.level, best: fresh.body.progress.bestTimeMs }, { level: 1, best: null });

  const up = await call('/api/progress', json('PUT', { playerId: id, level: 2, bestTimeMs: 20000 }));
  assert.equal(up.status, 200);
  assert.equal(up.body.progress.level, 2);

  // A stale tab reporting level 1 and a slower time must not roll anything back.
  const stale = await call('/api/progress', json('PUT', { playerId: id, level: 1, bestTimeMs: 25000 }));
  assert.equal(stale.body.progress.level, 2);
  assert.equal(stale.body.progress.bestTimeMs, 20000);

  const better = await call('/api/progress', json('PUT', { playerId: id, level: 2, bestTimeMs: 15000 }));
  assert.equal(better.body.progress.bestTimeMs, 15000);

  const loaded = await call(`/api/progress?playerId=${id}`);
  assert.deepEqual({ level: loaded.body.progress.level, best: loaded.body.progress.bestTimeMs }, { level: 2, best: 15000 });
});

test('progress: validation rejects a bad id, level and time', async () => {
  assert.equal((await call('/api/progress?playerId=nope')).status, 400);
  assert.equal((await call('/api/progress', json('PUT', { playerId: 'nope', level: 1, bestTimeMs: null }))).status, 400);
  assert.equal((await call('/api/progress', json('PUT', { playerId: crypto.randomUUID(), level: MAX_LEVEL + 1, bestTimeMs: null }))).status, 400);
  assert.equal((await call('/api/progress', json('PUT', { playerId: crypto.randomUUID(), level: 1, bestTimeMs: 0 }))).status, 400);
  // Uppercase UUIDs address the same player.
  const id = crypto.randomUUID();
  await call('/api/progress', json('PUT', { playerId: id, level: 2, bestTimeMs: null }));
  const upper = await call(`/api/progress?playerId=${id.toUpperCase()}`);
  assert.equal(upper.body.progress.level, 2);
});
