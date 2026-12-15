// The browser store the game falls back to when there is no API (the APK), and the API client's
// fallback into it. localStorage is a plain object here; the code under test only uses the
// methods below.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
};

const { localProgress, localSaveProgress, localScores, localSubmitScore } = await import('../components/level-runner/lib/offline.ts');

test('progress starts at level 1 and only moves forward', () => {
  const id = 'p-1';
  assert.equal(localProgress(id).level, 1);
  assert.equal(localSaveProgress(id, 5, 9000).level, 5);
  assert.equal(localSaveProgress(id, 3, 4000).level, 5, 'a lower level does not move progress back');
  const p = localSaveProgress(id, 6, 3000);
  assert.equal(p.level, 6);
  assert.equal(p.bestTimeMs, 3000);
  assert.equal(localSaveProgress(id, 6, null).bestTimeMs, 3000, 'a null best time keeps the old one');
  assert.equal(localProgress('another').level, 1, 'progress is per player id');
});

test('a local board keeps one row per player, their best, fastest first', () => {
  store.clear();
  localSubmitScore({ name: 'Ada', level: 2, timeMs: 8000, deaths: 1 });
  localSubmitScore({ name: 'Bo', level: 2, timeMs: 6000, deaths: 0 });
  localSubmitScore({ name: 'Ada', level: 2, timeMs: 7000, deaths: 0 });
  localSubmitScore({ name: 'Cy', level: 2, timeMs: 5000, deaths: 0 });
  localSubmitScore({ name: 'Ada', level: 3, timeMs: 1000, deaths: 0 });
  const board = localScores(2);
  assert.deepEqual(board.map((s) => s.name), ['Cy', 'Bo', 'Ada']);
  assert.deepEqual(board.map((s) => s.timeMs), [5000, 6000, 7000], 'Ada is ranked on her best run');
  assert.deepEqual(board.map((s) => s.rank), [1, 2, 3]);
  assert.equal(localScores(3).length, 1, 'levels have separate boards');
});

test('a local board holds ten players', () => {
  store.clear();
  for (let i = 0; i < 15; i++) localSubmitScore({ name: `P${i}`, level: 1, timeMs: 10000 - i * 100, deaths: 0 });
  const board = localScores(1);
  assert.equal(board.length, 10);
  assert.equal(board[0].name, 'P14');
  assert.equal(board[9].name, 'P5');
});

test('the submit answer is the player\'s rank on the board', () => {
  store.clear();
  assert.equal(localSubmitScore({ name: 'Ada', level: 1, timeMs: 9000, deaths: 0 }).rank, 1);
  const r = localSubmitScore({ name: 'Bo', level: 1, timeMs: 7000, deaths: 0 });
  assert.equal(r.rank, 1);
  assert.equal(r.score.name, 'Bo');
  const slow = localSubmitScore({ name: 'Cy', level: 1, timeMs: 9500, deaths: 0 });
  assert.equal(slow.rank, 3);
});

test('a corrupt store falls back to a fresh one instead of throwing', () => {
  store.set('ledge-runner.progress', '{not json');
  store.set('ledge-runner.scores', 'nope');
  assert.equal(localProgress('x').level, 1);
  assert.deepEqual(localScores(1), []);
});

test('the API client falls back to the local store when the server is unreachable', async () => {
  store.clear();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  try {
    const api = await import('../components/level-runner/lib/api.ts');
    const s = await api.submitScore({ name: 'Ada', level: 4, timeMs: 5000, deaths: 0 });
    assert.equal(s.rank, 1);
    assert.equal(api.serverReachable(), false);
    assert.deepEqual((await api.fetchScores(4)).scores.map((x) => x.name), ['Ada']);
    await api.saveProgress({ playerId: 'p', level: 4, bestTimeMs: 5000 });
    assert.equal((await api.fetchProgress('p')).progress.level, 4);
  } finally {
    globalThis.fetch = realFetch;
  }
});
