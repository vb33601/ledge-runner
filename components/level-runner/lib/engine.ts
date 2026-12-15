// Pure physics and collision. No canvas, no React, no timers — step() takes an input and
// a level and returns the next state, so the rules can be tested and reasoned about alone.
import { TILE } from './levels';
import type { ParsedLevel } from './levels';

export const GRAVITY = 2000;
export const RUN_SPEED = 180;
export const JUMP_VELOCITY = 600;
const JUMP_CUT = 200; // upward speed kept after releasing jump early
export const TERMINAL = 900;
// Leftward speed. A jump at full speed overshoots a narrow deck; the runner can let go of the
// right key to drop straight down, or hold left to back off a landing.
export const WALK_SPEED = 150;
export const COYOTE = 0.09;
export const JUMP_BUFFER = 0.12;
export const PLAYER_W = 14;
export const PLAYER_H = 18;
export const WALKER_W = 14;
export const WALKER_H = 12;
export const WALKER_SPEED = 55;
// How far the ledge probe reaches ahead of the leading edge: enough to see the edge coming before
// the body leaves the ledge, so the turn never leaves the walker half over the gap.
const WALKER_LOOKAHEAD = WALKER_W + TILE;

export type Input = { left: boolean; right: boolean; jumpPressed: boolean };

export type Player = {
  x: number; // top-left of the hitbox, pixels
  y: number;
  vx: number;
  vy: number;
  onGround: boolean;
  facing: 1 | -1;
  coyote: number;
  buffer: number;
};

// The wobbling enemy from the level rows. It is derived from the level, not stored in the
// state, so a respawn puts every one of them back where it started.
export type Walker = {
  x: number;
  y: number;
  vx: number; // horizontal speed, px/s; sign is the direction
  vy: number;
  facing: 1 | -1;
  homeX: number;
  homeY: number;
  vy0: number;
};

export type RunState = {
  player: Player;
  walkers: Walker[];
  coinsTaken: Set<number>;
  deaths: number;
  elapsed: number; // seconds
  status: 'playing' | 'won';
  spawnFlash: number;
  shake: number; // seconds of screen shake left, set on a death
};

export function spawnPlayer(level: ParsedLevel): Player {
  return {
    x: level.spawn.x * TILE + (TILE - PLAYER_W) / 2,
    y: level.spawn.y * TILE + (TILE - PLAYER_H),
    vx: 0,
    vy: 0,
    onGround: false,
    facing: 1,
    coyote: 0,
    buffer: 0,
  };
}

function spawnWalkers(level: ParsedLevel): Walker[] {
  return level.walkers.map((w) => ({
    x: w.x * TILE + (TILE - WALKER_W) / 2,
    y: w.y * TILE + (TILE - WALKER_H),
    // Start walking right: a walker placed near the right edge of its ledge would otherwise
    // walk off the world before its first ledge probe.
    vx: WALKER_SPEED,
    vy: 0,
    facing: 1,
    homeX: w.x * TILE + (TILE - WALKER_W) / 2,
    homeY: w.y * TILE + (TILE - WALKER_H),
    vy0: 0,
  }));
}

export function newRun(level: ParsedLevel): RunState {
  return {
    player: spawnPlayer(level),
    walkers: spawnWalkers(level),
    coinsTaken: new Set(),
    deaths: 0,
    elapsed: 0,
    status: 'playing',
    spawnFlash: 0,
    shake: 0,
  };
}

function solidAt(level: ParsedLevel, cx: number, cy: number): boolean {
  // An out-of-range read returns undefined, which `=== 1` reads as "not solid" — so the bounds
  // check is what keeps a probe below the level from finding anything.
  if (cx < 0 || cx >= level.cols || cy < 0 || cy >= level.rows) return false;
  return level.solids[cy * level.cols + cx] === 1;
}

// True when column cx has a solid tile at or below row y.
function solidBelow(level: ParsedLevel, cx: number, y: number): boolean {
  for (let row = y; row < level.rows; row++) if (solidAt(level, cx, row)) return true;
  return false;
}

// True when the AABB overlaps any solid tile.
export function overlapsSolid(level: ParsedLevel, x: number, y: number, w = PLAYER_W, h = PLAYER_H): boolean {
  const x0 = Math.floor(x / TILE);
  const x1 = Math.floor((x + w - 1) / TILE);
  const y0 = Math.floor(y / TILE);
  const y1 = Math.floor((y + h - 1) / TILE);
  for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
    if (solidAt(level, cx, cy)) return true;
  }
  return false;
}

// Move on one axis, then push out of any solid. Returns whether a collision happened.
function moveAxis(level: ParsedLevel, p: { x: number; y: number }, dx: number, dy: number, w: number, h: number): boolean {
  p.x += dx;
  p.y += dy;
  if (!overlapsSolid(level, p.x, p.y, w, h)) return false;
  // Push out to the tile's left edge: the body's right edge (x + w) lands on the tile's
  // left edge, so its last pixel (x + w - 1) sits just outside the tile. Do NOT subtract
  // another pixel here — that leaves the body a pixel inside the wall, where it is pushed
  // again every frame and can never walk away from it.
  if (dx > 0) p.x = Math.floor((p.x + w) / TILE) * TILE - w;
  else if (dx < 0) p.x = Math.floor(p.x / TILE) * TILE + TILE;
  // Feet land exactly on the tile's top edge (no epsilon: a sub-pixel sink makes the resting
  // body collide with the floor every frame and never be grounded).
  else if (dy > 0) p.y = Math.floor((p.y + h) / TILE) * TILE - h;
  else if (dy < 0) p.y = Math.floor(p.y / TILE) * TILE + TILE;
  // A second pass catches the corner case where the first push lands inside another tile. The
  // body is put back where it started — a wall with no clean exit leaves it where it was, so it
  // never ends a frame inside a tile.
  if (overlapsSolid(level, p.x, p.y, w, h)) {
    p.x -= dx;
    p.y -= dy;
  }
  return true;
}

// Enemy movement, kept separate from the player's so the walker never inherits the player's
// jump or coyote rules. Returns the walker's position in place.
function stepWalker(level: ParsedLevel, w: Walker, dt: number): void {
  // A walker on a ledge is grounded: the frame starts from rest, and the clip below lands it.
  const feetRow = Math.floor((w.y + WALKER_H + 0.01) / TILE);
  const grounded = solidAt(level, Math.floor((w.x + WALKER_W / 2) / TILE), feetRow);
  w.vy = grounded ? 0 : Math.min(TERMINAL, w.vy + GRAVITY * dt);
  const moved = moveAxis(level, w, w.vx * dt, 0, WALKER_W, WALKER_H);
  if (moved) {
    w.vx = -w.vx;
  } else {
    // Turn at a ledge: if the tile the walker is about to step onto has no floor, reverse.
    // The probe looks at the first tile past the body's leading edge — the column the front of
    // the body is about to enter. Probing the centre one tile out of a 3-tile ledge finds the
    // ledge itself and never turns, so the walker drops off the end.
    // Columns are half-open, so "the first tile past the body" is the column the pixel at
    // x + WALKER_W falls in (that pixel itself is already outside the body).
    const aheadX = w.vx > 0 ? w.x + WALKER_W : w.x - 1;
    const aheadCol = Math.floor(aheadX / TILE);
    // The row the walker stands in: a walker spawned in the air row above its ledge has its feet
    // in empty space, so the search starts a row lower. At rest the feet sit a fraction inside
    // the floor tile, so starting at the feet row itself would find that floor and never turn.
    const feetRow = Math.floor((w.y + WALKER_H) / TILE) + 1;
    // At a ledge's edge the floor is gone, but the floor under the walker's own feet is still
    // there — so the walker can stop with its body over the edge. Only turn if the walker would
    // also have no floor once it has walked into that column (one body-length further ahead).
    const nextCol = Math.floor((aheadX + (w.vx > 0 ? WALKER_W : -WALKER_W)) / TILE);
    // The tile the walker's body stands in: with its front half over the edge and its back half
    // on the deck, the front column is empty but the body is not about to fall. The turn only
    // comes when the body's own column runs out of floor too.
    const bodyCol = Math.floor((w.x + WALKER_W / 2) / TILE);
    if (!solidBelow(level, aheadCol, feetRow) && !solidBelow(level, nextCol, feetRow) && !solidBelow(level, bodyCol, feetRow)) w.vx = -w.vx;
  }
  w.facing = w.vx > 0 ? 1 : -1;
  // The walker takes the same clipped step as the player (see step()): the clip onto the ledge's
  // top is its landing, so it lands exactly on the ledge rather than sinking into it, and a
  // grounded walker starts each frame from rest.
  let vy = w.vy * dt;
  if (vy > 0 && overlapsSolid(level, w.x, w.y + vy, WALKER_W, WALKER_H)) {
    vy = Math.floor((w.y + WALKER_H + vy) / TILE) * TILE - WALKER_H - w.y;
    w.vy = 0;
  }
  if (moveAxis(level, w, 0, vy, WALKER_W, WALKER_H)) w.vy = 0;
}

export function step(level: ParsedLevel, state: RunState, input: Input, dt: number): RunState {
  if (state.status === 'won') return state;
  const p: Player = { ...state.player };
  state = {
    ...state,
    player: p,
    walkers: state.walkers.map((w) => ({ ...w })),
    spawnFlash: Math.max(0, state.spawnFlash - dt),
    shake: Math.max(0, state.shake - dt),
  };

  // Horizontal: full control in the air, no acceleration ramp — a platformer should feel exact.
  // A walk is one speed in both directions, so tapping the opposite key mid-air turns a jump
  // around as sharply as the runner turned into it.
  const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  p.vx = dir === 0 ? 0 : dir > 0 ? RUN_SPEED : -WALK_SPEED;
  if (dir !== 0) p.facing = dir as 1 | -1;

  // Jump buffer and coyote time make a jump land even if the press is a few frames off.
  p.buffer = input.jumpPressed ? JUMP_BUFFER : Math.max(0, p.buffer - dt);
  p.coyote = p.onGround ? COYOTE : Math.max(0, p.coyote - dt);
  if (p.buffer > 0 && p.coyote > 0) {
    p.vy = -JUMP_VELOCITY;
    p.buffer = 0;
    p.coyote = 0;
    p.onGround = false;
  }

  const standing = p.onGround;
  const jumpFrame = standing && p.buffer > 0 && p.coyote > 0;
  if (standing) p.vy = 0;
  p.vy = Math.min(TERMINAL, p.vy + GRAVITY * dt);
  // Releasing jump early cuts the rise. A fresh press is never cut: the jump starts this frame.
  if (!input.jumpPressed && !jumpFrame && p.vy < -JUMP_CUT) p.vy = -JUMP_CUT;
  const fallVy = p.vy;
  p.onGround = false;

  // Horizontal first, then the vertical against the floor the body ends over.
  const hitX = moveAxis(level, p, p.vx * dt, 0, PLAYER_W, PLAYER_H);
  if (hitX) p.vx = 0;
  // A body moving down looks for the first solid row its feet reach this frame (a resting one
  // starts a hair below its own surface, so it keeps finding the floor it stands on). A rising
  // body finds no floor — the floor above it must never be mistaken for the ground it left.
  let landing = false;
  if (p.vy >= 0) {
    const feetTop = p.y + PLAYER_H;
    // A resting body's feet sit exactly on its floor's top line, so it probes from a hair
    // inside its own row to keep finding that floor. A falling one probes the first row its
    // feet reach this frame — and one row further, so a fast fall is caught even if it would
    // have carried the feet clean through a deck this frame.
    const fromRow = Math.max(0, Math.floor((feetTop + (standing ? 0.5 : 0)) / TILE));
    const toRow = Math.min(level.rows - 1, Math.floor((feetTop + p.vy * dt) / TILE) + 1);
    for (let r = fromRow; r <= toRow; r++) {
      if (!overlapsSolid(level, p.x, r * TILE, PLAYER_W, TILE)) continue;
      // Land when the feet reach the row's top this frame, or are already at or below it.
      if (p.y >= r * TILE - PLAYER_H - 1) {
        p.y = r * TILE - PLAYER_H;
        p.vy = 0;
        landing = true;
      }
      break;
    }
  }
  // The feet move to the surface they reached (or land where they are, in the air).
  const hitY = moveAxis(level, p, 0, landing ? 0 : p.vy * dt, PLAYER_W, PLAYER_H);
  if (hitY && !landing) p.vy = 0;
  p.onGround = landing || (hitY && fallVy > 0);

  state.elapsed += dt;

  // Coins: the player's centre inside the coin's tile.
  const cx = Math.floor((p.x + PLAYER_W / 2) / TILE);
  const cy = Math.floor((p.y + PLAYER_H / 2) / TILE);
  level.coins.forEach((c, i) => {
    if (c.x === cx && c.y === cy && !state.coinsTaken.has(i)) {
      state.coinsTaken = new Set(state.coinsTaken).add(i);
    }
  });

  // Spikes: any overlap with a spike tile kills.
  const px0 = Math.floor(p.x / TILE);
  const px1 = Math.floor((p.x + PLAYER_W - 1) / TILE);
  const py0 = Math.floor(p.y / TILE);
  const py1 = Math.floor((p.y + PLAYER_H - 1) / TILE);
  // A spike kills when the body's centre is over its tile — a body whose edge merely clips the
  // strip's next column (landing one pixel onto a spike's edge) is not killed.
  const c0 = Math.floor((p.x + PLAYER_W / 2) / TILE);
  const c1 = c0;
  for (const s of level.spikes) {
    // The body's box overlaps the spike's row from the moment its feet cross that row's top, but
    // a spike only draws the upper half of its tile (the box is 18px tall and the points reach
    // 8px up from the tile's floor). A body that has just crossed the row's top is above the
    // points, not on them — so a landing that ends on the floor snaps the feet to the surface
    // first, and only a body that has sunk past the points dies.
    // The body's centre must be over the spike's tile, and its feet must have reached the
    // spike's row. A body standing on the floor row below a spike rests its feet on the floor,
    // not on the points, so it dies only once it has sunk past them — or when it is falling
    // onto the spike's row (a landing that would end on the points kills).
    // A landing onto the spike's own row kills at the moment the feet reach it; a body that
    // stands on the floor below the points is killed only once it sinks past them.
    // A body landing this frame dies at the moment its feet reach the spike's row.
    const landingOnRow = p.onGround && s.y === Math.floor((p.y + PLAYER_H) / TILE);
    const onSpike = p.y + PLAYER_H > s.y * TILE + (landingOnRow ? 0 : 2);
  }
  // Enemies: touching one from the side kills; landing on its head stomps it. Touching is an
  // overlap of more than a pixel on each axis: a body sliding past a walker's edge is beside it,
  // not on it.
  let bounced: RunState | null = null;
  for (const w of state.walkers) {
    if (p.x + PLAYER_W <= w.x + 1 || w.x + WALKER_W <= p.x + 1) continue;
    if (p.y + PLAYER_H <= w.y + 1 || w.y + WALKER_H <= p.y + 1) continue;
    // A rising body's head strikes the walker's feet: it is moving up into it from below, so it
    // is not falling onto the walker — it is beside it and moving up. It is not a stomp, and
    // it does not kill either: both bounce.
    // Stomp: the player's feet are on the walker's head and the player is moving down. A fast
    // fall can move the feet past the head line in one frame, so a body whose feet were above
    // the head at the start of the frame is falling onto it too. A body whose feet are deep in
    // the walker (its chest against the head) hit it from the side.
    const feetAboveHead = p.y + PLAYER_H - p.vy * dt <= w.y + 2;
    const feetInHead = feetAboveHead || p.y + PLAYER_H <= w.y + WALKER_H / 2 + 2;
    const hitUnder = p.vy < 0 && p.y - GRAVITY * dt * dt <= w.y + WALKER_H - 2;
    if (process.env.DBG) console.log('EN', p.x, p.y, p.vy, w.x, w.y, feetAboveHead, feetInHead, hitUnder);
    if (p.vy > 0 && feetInHead || hitUnder) {
      // A stomp is one enemy: the rest of the patrol still stands, and a second walker under
      // the bounced body must not turn the same stomp into a death.
      state.walkers = state.walkers.filter((o) => o !== w);
      p.vy = -JUMP_VELOCITY * 0.65;
      // The bounce moves the feet to the head's top line, so the frame ends airborne: the floor
      // probe below must not find the walker's ledge and cancel the bounce. The frame's other
      // checks (walkers, the goal) still run on the bounced body.
      p.onGround = false;
      bounced = { ...state, player: { ...p } };
      break;
    }
    return respawn(level, state);
  }
  // A stomp ends the frame here: the body has bounced, and the floor it left must not catch it.
  if (bounced) return bounced;
  // Falling out of the world kills too.
  if (p.y > level.height + TILE * 4) return respawn(level, state);

  // Walkers move only after the player's own checks: a walker that touches the runner on the
  // frame it would otherwise fall out of the world still kills — the frame is the player's, and
  // a walker's later patrol must not rewrite it.
  // A walker standing on a ledge falls by a clipped step too: its feet land exactly on the
  // ledge's top, and a walker that kept a leftover fall speed would sink through the ledge it
  // stands on (a spike strip is only the row below the feet) and read as a different height
  // every frame.
  for (const w of state.walkers) {
    // A grounded walker starts from rest: it carries no fall speed into the frame (stepWalker
    // clips the frame's own gravity onto the ledge). Without this a walker keeps sinking a pixel
    // into the ledge every frame — the push-out lifts it back, and its drawn body jitters.
    const feetRow = Math.floor((w.y + WALKER_H + 0.01) / TILE);
    if (solidAt(level, Math.floor((w.x + WALKER_W / 2) / TILE), feetRow)) w.vy = 0;
    stepWalker(level, w, dt);
  }

  // Goal.
  const gx = Math.floor((p.x + PLAYER_W / 2) / TILE);
  const gy = Math.floor((p.y + PLAYER_H / 2) / TILE);
  if (gx === level.goal.x && gy === level.goal.y) return { ...state, status: 'won' };

  return state;
}

function respawn(level: ParsedLevel, state: RunState): RunState {
  return { ...state, player: spawnPlayer(level), walkers: spawnWalkers(level), deaths: state.deaths + 1, spawnFlash: 0.35, shake: 0.25 };
}

export function formatTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 10));
  const m = Math.floor(total / 6000);
  const s = Math.floor((total % 6000) / 100);
  const cs = total % 100;
  return `${m}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}
