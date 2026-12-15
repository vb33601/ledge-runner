// Validation rules, loaded from the TypeScript source with Node's built-in type stripping.
// Run with `npm test`, which passes --experimental-strip-types.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseScore, parseProgress, parseLevelQuery, parsePlayerId } from '../lib/validate.ts';

test('parseScore accepts a valid run', () => {
  assert.deepEqual(parseScore({ name: ' Ana ', level: 1, timeMs: 18200, deaths: 2 }), {
    ok: true, value: { name: 'Ana', level: 1, timeMs: 18200, deaths: 2 },
  });
});

test('parseScore rejects each bad field with its own message', () => {
  const cases = [
    [{ name: '', level: 1, timeMs: 5000, deaths: 0 }, /name/],
    [{ name: 'x'.repeat(17), level: 1, timeMs: 5000, deaths: 0 }, /name/],
    [{ name: 'Ana', level: 0, timeMs: 5000, deaths: 0 }, /level/],
    [{ name: 'Ana', level: 101, timeMs: 5000, deaths: 0 }, /level/],
    [{ name: 'Ana', level: 1.5, timeMs: 5000, deaths: 0 }, /level/],
    [{ name: 'Ana', level: 1, timeMs: 999, deaths: 0 }, /timeMs/],
    [{ name: 'Ana', level: 1, timeMs: '5000', deaths: 0 }, /timeMs/],
    [{ name: 'Ana', level: 1, timeMs: 5000, deaths: -1 }, /deaths/],
    [null, /JSON object/],
  ];
  for (const [body, msg] of cases) {
    const r = parseScore(body);
    assert.equal(r.ok, false, JSON.stringify(body));
    assert.match(r.error, msg);
  }
});

test('parseProgress keeps a null best time and rejects a bad player id', () => {
  const id = '83753492-d83f-4786-a75b-046148816a6b';
  assert.deepEqual(parseProgress({ playerId: id, level: 2, bestTimeMs: null }), {
    ok: true, value: { playerId: id, level: 2, bestTimeMs: null },
  });
  assert.equal(parseProgress({ playerId: 'nope', level: 2, bestTimeMs: null }).ok, false);
  assert.equal(parseProgress({ playerId: id, level: 2, bestTimeMs: 0 }).ok, false);
  assert.equal(parsePlayerId(id), id);
  assert.equal(parsePlayerId(id.toUpperCase()), id, 'uppercase UUIDs normalise to one id');
});

test('parseLevelQuery defaults to 1 and rejects out-of-range values', () => {
  assert.equal(parseLevelQuery(null), 1);
  assert.equal(parseLevelQuery('3'), 3);
  assert.equal(parseLevelQuery('100'), 100, 'the last level is accepted');
  assert.equal(parseLevelQuery('101'), null);
  assert.equal(parseLevelQuery('0'), null);
  assert.equal(parseLevelQuery('abc'), null);
  assert.equal(parseLevelQuery('2.5'), null);
});
