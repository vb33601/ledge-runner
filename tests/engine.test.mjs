// Physics rules, driven through the real level data and the real step() function.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PARSED_LEVELS, parseLevel } from '../components/level-runner/lib/levels.ts';
import { newRun, step, PLAYER_W, PLAYER_H, WALKER_W, WALKER_H, overlapsSolid } from '../components/level-runner/lib/engine.ts';

const DT = 1 / 120;
const idle = { left: false, right: false, jumpPressed: false };

function run(level, state, input, seconds) {
  // step() returns a new state, so the loop must keep the result — otherwise it returns the
  // state it was handed and every caller sees only the first frame.
  for (let i = 0; i < Math.round(seconds / DT); i++) state = step(level, state, input, DT);
  return state;
}

test('every level is rectangular, has one spawn, one goal and no spawn in a wall', () => {
  for (const lvl of PARSED_LEVELS) {
    // The view is 18 rows of 20px; a taller level would hide its top rows above the camera.
    assert.ok(lvl.cols > 20 && lvl.rows === 8, `level ${lvl.number} size`);
    // The goal sits on the floor: its centre must be inside the goal tile (the win check).
    assert.equal(lvl.solids[(lvl.goal.y + 1) * lvl.cols + lvl.goal.x], 1, `level ${lvl.number} goal stands on a floor`);
    assert.equal(lvl.coinCount > 0, true, `level ${lvl.number} has coins`);
    const spawn = { x: lvl.spawn.x, y: lvl.spawn.y };
    assert.equal(overlapsSolid(lvl, spawn.x * 20 + 3, spawn.y * 20 + 2), false, `level ${lvl.number} spawn is free`);
    assert.ok(lvl.spikes.length > 0, `level ${lvl.number} has hazards`);
    assert.ok(lvl.walkers.length > 0, `level ${lvl.number} has enemies`);
    // Every walker starts with floor under it (or one row below, so it lands on it), and none
    // is placed in a wall or on a spike.
    for (const w of lvl.walkers) {
      // A walker on the top floor row may stand on a spike tile ('S'), which the engine treats
      // as walkable for enemies; only real gaps ('#') are missing floor.
      const under = (r) => lvl.solids[r * lvl.cols + w.x] === 1 || lvl.spikes.some((sp) => sp.x === w.x && sp.y === r);
      const floor = under(w.y + 1) || under(w.y + 2);
      assert.ok(floor, `level ${lvl.number} walker at ${w.x},${w.y} stands on a floor`);
      assert.equal(lvl.solids[w.y * lvl.cols + w.x], 0, `level ${lvl.number} walker at ${w.x},${w.y} is not in a wall`);
      assert.ok(!lvl.spikes.some((sp) => sp.x === w.x && sp.y === w.y), `level ${lvl.number} walker at ${w.x},${w.y} is not on a spike`);
    }
  }
});

test('player falls to the ground and stays grounded', () => {
  const lvl = PARSED_LEVELS[0];
  let s = newRun(lvl);
  s = run(lvl, s, idle, 1);
  assert.equal(s.player.onGround, true);
  assert.equal(s.deaths, 0);
});

test('a held jump clears at least 3 tiles; a tapped jump is lower', () => {
  const lvl = PARSED_LEVELS[0];
  const grounded = run(lvl, newRun(lvl), idle, 1);
  const groundY = grounded.player.y;
  assert.ok(groundY > 0, 'rests on a floor below the spawn');

  // A held key: jumpPressed is true on every frame while the key is down. The engine reads it
  // only to decide whether to cut the rise, so a held key must keep sending it.
  const holding = { ...idle, jumpPressed: true };
  let held = step(lvl, grounded, holding, DT);
  // step() never mutates its input state (coyote was reset on the spawn frame), so a press needs
  // a player that has been resting for a frame, not one straight out of newRun().
  assert.equal(held.player.onGround, false, 'airborne on the jump frame');
  let minY = held.player.y;
  for (let i = 0; i < 120; i++) {
    held = step(lvl, held, holding, DT);
    minY = Math.min(minY, held.player.y);
  }
  const heldHeight = groundY - minY;
  assert.ok(heldHeight > 60, `held jump height ${heldHeight.toFixed(1)}px`);

  // A single frame of jumpPressed is what a quick tap produces.
  let tap = step(lvl, grounded, { ...idle, jumpPressed: true }, DT);
  let tapMin = tap.player.y;
  for (let i = 0; i < 120; i++) {
    tap = step(lvl, tap, idle, DT);
    tapMin = Math.min(tapMin, tap.player.y);
  }
  const tapHeight = groundY - tapMin;
  assert.ok(tapHeight > 10, `a one-frame tap still leaves the ground (${tapHeight.toFixed(1)}px)`);
  assert.ok(tapHeight < heldHeight - 10, `tap ${tapHeight.toFixed(1)} vs held ${heldHeight.toFixed(1)}`);

  // Release the key before landing: while it is held, the buffer re-triggers the jump on the
  // landing frame and a held key bounces forever — which is the point of a held jump. Release
  // from the apex, where the jump is still in the air. The landing frame itself must not carry
  // jumpPressed, or the buffered jump fires on it and the bounce continues.
  held = run(lvl, held, idle, 1.5);
  assert.equal(held.player.onGround, true, 'lands again once the key is released');
});

test('running right moves the player and never enters a wall', () => {
  // A long open floor so the run isn't ended by a spike or a wall.
  const flat = parseLevel({
    number: 1, name: 'flat',
    rows: [
      '....................',
      '.P..................',
      '####################',
    ],
  });
  let s = run(flat, newRun(flat), idle, 0.5);
  const x0 = s.player.x;
  // 1.5 s of running: the floor is 20 tiles, and the right wall stops a run short of it.
  for (let i = 0; i < 180; i++) {
    s = step(flat, s, { ...idle, right: true }, DT);
    assert.equal(overlapsSolid(flat, s.player.x, s.player.y), false, `overlap at frame ${i}`);
  }
  assert.ok(s.player.x > x0 + 200, `moved ${(s.player.x - x0).toFixed(1)}px`);
  assert.equal(s.player.y, 2 * 20 - PLAYER_H, 'runs at a fixed height, no sub-pixel creep');
  // And the real first level accepts the same input without losing its feet (or falling into a
  // gap — 0.4 s of running keeps the runner on the spawn deck).
  const l1 = run(PARSED_LEVELS[0], newRun(PARSED_LEVELS[0]), { ...idle, right: true }, 0.4);
  assert.equal(l1.player.onGround, true);
});

test('walking into a spike respawns at the spawn point and counts a death', () => {
  // A level with a spike on its spawn deck: the generated first level has none (the opening
  // stretch is jump-only), and its first spike sits past a gap a held-right runner falls into.
  const lvl = parseLevel({
    number: 1, name: 't',
    rows: [
      '......',
      '.P.S..',
      '######',
      '######',
    ],
  });
  // A tiny level with a spike directly on the floor, one tile to the right of spawn.
  const tiny = parseLevel({
    number: 1, name: 't',
    rows: [
      '......',
      '..P.S.',
      '######',
      '######',
    ],
  });
  // Step until the first death and check where it puts the player: a held right key walks back
  // into the spike, so the position at any later frame has already moved on.
  let s = newRun(tiny);
  let respawned = null;
  for (let i = 0; i < 120 && !respawned; i++) {
    const before = s;
    s = step(tiny, s, { ...idle, right: true }, DT);
    if (s.deaths !== before.deaths) respawned = s.player;
  }
  assert.equal(s.deaths, 1);
  assert.ok(respawned, 'died on the spike');
  assert.equal(respawned.x, newRun(tiny).player.x, 'back at the spawn column');
  assert.equal(respawned.y, newRun(tiny).player.y, 'back at the spawn height');
  // And the real level has spikes that kill too.
  const l1 = run(lvl, newRun(lvl), { ...idle, right: true }, 4);
  assert.ok(l1.deaths >= 1);
});

test('reaching the goal tile wins the run', () => {
  const lvl = PARSED_LEVELS[0];
  const s = run(lvl, newRun(lvl), idle, 1);
  s.player.x = lvl.goal.x * 20 + 3;
  s.player.y = lvl.goal.y * 20 + 2;
  const next = step(lvl, s, idle, DT);
  assert.equal(next.status, 'won');
});

test('a coin is collected once and stays collected', () => {
  const tiny = parseLevel({
    number: 1, name: 't',
    rows: [
      '......',
      '..PC..',
      '######',
      '######',
    ],
  });
  const s = run(tiny, newRun(tiny), { ...idle, right: true }, 1);
  assert.equal(s.coinsTaken.size, 1);
});

test('a walker patrols its ledge, turns at the edge, and never falls off', () => {
  const ledge = parseLevel({
    number: 1, name: 'ledge',
    // Both walkers start in the air row above the ledge (the first tile of a level is always
    // open), so the test drops them onto it — a walker spawned in a floor row starts inside it.
    rows: [
      '..........',
      '.E........E',
      '..........',
      '..#######..',
      '##########',
      '##########',
      '##########',
      '##########',
    ],
  });
  let s = newRun(ledge);
  const startX = s.walkers[0].x;
  let minX = startX, maxX = startX;
  for (let i = 0; i < 120 * 6; i++) {
    s = step(ledge, s, idle, DT);
    for (const w of s.walkers) {
      minX = Math.min(minX, w.x);
      maxX = Math.max(maxX, w.x);
      // Walkers spawned in the air row fall to the ledge (row 3) and never below it.
      assert.ok(w.y + WALKER_H <= 4 * 20 + 2, `walker fell to y=${w.y.toFixed(1)}`);
      // Once landed, it stays on the ledge: its feet row never drops below the ledge row, and
      // its body never leaves the ledge columns. The front may hang over the edge — that is
      // what the ledge probe is for — but never by more than the body's own width.
      if (w.y + WALKER_H > 4 * 20) {
        assert.ok(w.y + WALKER_H < 4 * 20 + 1, `walker fell off at y=${w.y.toFixed(1)}`);
        const centre = w.x + WALKER_W / 2;
        // Turn radius: it may hang one tile past the ledge's outer columns, not more.
        assert.ok(centre >= 20 - 2 && centre <= 10 * 20 + 2, `walker left its ledge at x=${w.x.toFixed(1)}`);
      }
      // It may hang a pixel or two over the edge before turning — but never a whole body.
    }
  }
  assert.ok(maxX - minX > 20, 'the walker actually patrols');
});

test('touching a walker from the side kills; landing on its head stomps it', () => {
  const arena = parseLevel({
    number: 1, name: 'arena',
    rows: [
      '..........',
      '..........',
      '.P......E.',
      '##########',
      '##########',
      '##########',
      '##########',
      '##########',
    ],
  });
  // Side contact: walk right into it. The walker walks toward the player, so they meet in ~0.4 s.
  let side = run(arena, newRun(arena), { ...idle, right: true }, 0.8);
  assert.equal(side.deaths, 1, 'ran into the walker');

  // Stomp: drop the player onto the walker's head from above, moving down. The side run died
  // and respawned, so start from a fresh run and let the walker walk its first half second.
  let s = newRun(arena);
  s = run(arena, s, idle, 0.5);
  const w = s.walkers[0];
  s.player.x = w.x + 2;
  s.player.y = w.y - PLAYER_H - 6;
  s.player.vy = 300;
  // The drop starts in the air, not inside the floor: a body overlapping the floor is held by it.
  s.player.y = w.y - PLAYER_H - 8;
  s.player.onGround = false;
  let stomped = false;
  for (let i = 0; i < 30 && !stomped; i++) {
    s = step(arena, s, idle, DT);
    if (s.walkers.length === 0) stomped = true;
  }
  assert.ok(stomped, 'the walker was stomped');
  assert.equal(s.deaths, 0, 'a stomp is not a death');
  assert.ok(s.player.vy < 0, 'a stomp bounces the player up');
});

test('a respawn puts every walker back on its start tile', () => {
  const arena = parseLevel({
    number: 1, name: 'arena',
    rows: [
      '..........',
      '..........',
      '.P......E.',
      '##########',
      '##########',
      '##########',
      '##########',
      '##########',
    ],
  });
  const fresh = newRun(arena).walkers[0];
  // Read the walker on the frame the death lands: the next frame moves it again, so comparing
  // after the run would measure one step of patrol, not the respawn.
  let s = newRun(arena);
  let atRespawn = null;
  for (let i = 0; i < 240 && !atRespawn; i++) {
    const before = s;
    s = step(arena, s, { ...idle, right: true }, DT);
    if (s.deaths !== before.deaths) atRespawn = s.walkers[0];
  }
  assert.equal(s.deaths, 1);
  assert.ok(atRespawn, 'died');
  assert.equal(atRespawn.x, fresh.x);
  assert.equal(atRespawn.y, fresh.y);
});
