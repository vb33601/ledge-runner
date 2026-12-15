// The 100-level campaign, generated from a seed so the rows live in one readable place instead of
// 800 hand-typed strings. Every level is a left-to-right chain of decks at one of four heights,
// with a mandatory hazard in every gap (a spike strip, a walker, or both), coins on the route,
// and a clearability budget the generator respects while it builds.
//
// The generator is deterministic: the same seed gives the same rows, so the API, the tests and
// the game all agree on what level 73 is. tests/generate.test.mjs re-proves every level.
import type { Level } from './levels';

export const CAMPAIGN_SIZE = 100;

const COLS = 90;
const ROWS = 8;
const FLOOR = 7; // the row a deck's surface tile is in; the runner stands in the row above
const BODY = FLOOR - 1; // the row a runner or walker stands in, on top of a surface at FLOOR

// A jump's height is v²/2g = 600²/4000 = 90px = 4.5 tiles, and stepping up onto a deck costs a
// full tile of that, so a rise of 3 rows (60px) is the cap. Pits are 2 wide: a 20px step at
// 180px/s is crossed in 0.11s, far inside a 0.6s hang time.
export const JUMP_HEIGHT_PX = 90;
const MAX_RISE = 3;
const MAX_PIT = 2;

// 20 adjectives and 25 nouns: one of each per level. The adjective cycles one per level and
// the noun steps by 7, which is coprime with 25, so a 100-level run reads 100 distinct
// combinations (each name recurs only after 100 levels).
export const ADJ = ['First', 'Last', 'High', 'Hollow', 'Rust', 'Glimmer', 'Frost', 'Storm', 'Ember', 'Quiet', 'Broken', 'Silver', 'Amber', 'Iron', 'Pale', 'Velvet', 'Grim', 'Sunken', 'Cinder', 'Misty'];
export const NOUN = ['Steps', 'Ledge', 'Spire', 'Run', 'Gap', 'Climb', 'Bridge', 'Ridge', 'Drop', 'Reach', 'Crossing', 'Gate', 'Chasm', 'Vault', 'Path', 'Verge', 'Ascent', 'Maw', 'Crest', 'Shelf', 'Scar', 'Summit', 'Rift', 'Cairn', 'Watch'];

export function levelName(n: number): string {
  return `${ADJ[(n - 1) % ADJ.length]} ${NOUN[((n - 1) * 7) % NOUN.length]}`;
}

export function difficultyOf(n: number): number {
  // 1..100 over the campaign; the first level stays gentle so the controls can be learned.
  return n === 1 ? 1 : Math.max(1, Math.round((n / CAMPAIGN_SIZE) * 100));
}

function mulberry(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Deck = { col: number; width: number; h: number }; // h = rows above the base height

// The last column of the solid run through `col` on `row` (the far end of the walker's deck).
function deckLastCol(grid: string[][], row: number, col: number): number {
  let b = col;
  while (b + 1 < COLS && grid[row][b + 1] === '#') b++;
  return b;
}

// How many solid tiles the surface row `row` has in the run of columns through `col`.
function deckWidth(grid: string[][], row: number, col: number): number {
  let a = col;
  while (a > 0 && grid[row][a - 1] === '#') a--;
  let b = col;
  while (b + 1 < COLS && grid[row][b + 1] === '#') b++;
  return b - a + 1;
}

// Decks sit on one of four heights. Neighbouring decks are always connected by a plain jump
// (rise ≤ MAX_RISE, gap ≤ MAX_PIT, a floor under the gap), so a level can always be crossed
// left to right. Every fifth gap in the second half of the campaign is a pit (a 2-wide hole
// with no floor), placed between two decks of equal height; the goal gap is never a pit.
export function generateLevel(n: number): Level {
  if (!Number.isInteger(n) || n < 1 || n > CAMPAIGN_SIZE) throw new Error(`level ${n} is outside 1–${CAMPAIGN_SIZE}`);
  const rnd = mulberry(n * 2654435761 + 11);
  const e = Math.min(1, (n - 1) / (CAMPAIGN_SIZE - 1)); // 0 at level 1, 1 at level 100
  const width = Math.round(64 + e * 24);
  const maxRise = e < 0.15 ? 1 : e < 0.5 ? 2 : MAX_RISE;
  const maxGap = e < 0.2 ? 1 : e < 0.6 ? 2 : MAX_PIT;

  // The first deck is long: the runner starts on it and needs room to reach full speed before
  // the first hazard. (A body is 14px wide and the first gap starts a few tiles along.)
  const decks: Deck[] = [{ col: 3, width: 9, h: 0 }];
  const gaps: { pit: boolean }[] = [];
  let cur = decks[0];
  let i = 0;
  while (cur.col + cur.width + 1 + MAX_PIT + 4 <= width - 7) {
    i++;
    // The first gap after the spawn deck is always 2 wide (spike, then spike): the runner
    // walks from the spawn into it and must jump — a 1-wide gap is crossed by the falling
    // body alone.
    const gap = i === 1 ? 2 : 1 + Math.floor(rnd() * maxGap);
    const len = 4 + Math.floor(rnd() * 4) + (e > 0.6 && rnd() < 0.35 ? 2 : 0);
    const r = rnd();
    let h = r < 0.4 ? cur.h + 1 : r < 0.72 ? Math.max(0, cur.h - 1) : cur.h;
    h = Math.max(0, Math.min(3, h, cur.h + maxRise));
    // Pits: deep in the campaign, every fifth gap between equal-height decks becomes a pit. A
    // pit is a fall to the next floor, not a jump over spikes, so a pit between a deck and a
    // higher one is pointless — the landing deck is in the way — and it is left out.
    const pit = e > 0.4 && i % 5 === 0 && h === cur.h;
    gaps.push({ pit });
    decks.push({ col: cur.col + cur.width + gap, width: len, h });
    cur = decks[decks.length - 1];
  }
  // Every deck is wide enough to hold a spike strip a couple of tiles in from its edge, with
  // a tile left clear for a runner to land on.
  // The spawn deck and the goal landing hold the start and the goal; their extra length is
  // added after the chain is laid out, so the chain's own geometry (and its hazards) is
  // unchanged and the last deck always ends inside the level.
  for (const d of decks) d.width = Math.max(d.width, 7);
  decks[0].width = Math.max(decks[0].width, 14);
  decks[decks.length - 1].width = Math.max(decks[decks.length - 1].width, 12);
  // The landing: same height or one step down, and wide — the runner approaches at full speed
  // with a jump, and a narrow landing can be overshot into the gap behind it. It also has to
  // end inside the level.
  let goalCol = cur.col + cur.width + 1;
  const minGoal = 9;
  if (goalCol + minGoal > width - 1) {
    const over = goalCol + minGoal - (width - 1);
    cur.width = Math.max(4, cur.width - over);
    goalCol = cur.col + cur.width + 1;
  }
  const goalWidth = Math.max(minGoal, width - 1 - goalCol);
  const goalH = Math.max(0, cur.h - (rnd() < 0.5 ? 1 : 0));
  const goalDeck: Deck = { col: goalCol, width: goalWidth, h: goalH };
  gaps.push({ pit: false }); // the goal gap always has a floor
  decks.push(goalDeck);

  // The body row is clear of spikes until the hazard pass: every deck surface is a row below
  // the row a runner stands in, so a gap's body row can only be the row a deck one lower stands
  // in — and a walker placed there would read the spike as its own row.
  const grid: string[][] = Array.from({ length: ROWS }, () => Array<string>(COLS).fill('.'));
  const gapStart = (k: number) => decks[k].col + decks[k].width;
  // Gaps start as a pit: the row under them is carved. Gaps with a floor get it back below.
  for (let k = 0; k < gaps.length; k++) {
    const to = decks[k + 1].col;
    for (let c = gapStart(k); c < to; c++) {
      for (let rr = FLOOR; rr < ROWS; rr++) grid[rr][c] = gaps[k].pit ? '.' : '#';
    }
  }
  // Deck surfaces and their solid bodies down to the floor. A deck's whole width is solid:
  // a runner resting on the surface occupies the row above it, and a gap starts at the deck's
  // right edge. (An earlier version dropped the last column, which left the runner's row level
  // with the surface tiles and made every deck a wall.)
  for (const d of decks) {
    for (let c = d.col; c < d.col + d.width; c++) {
      grid[FLOOR - d.h][c] = '#';
      for (let rr = FLOOR - d.h + 1; rr < ROWS; rr++) grid[rr][c] = '#';
    }
  }

  // Spawn and goal stand on a deck's surface, in the row above it.
  grid[FLOOR - decks[0].h - 1][decks[0].col] = 'P';
  grid[FLOOR - goalDeck.h - 1][goalDeck.col + goalDeck.width - 2] = 'G';

  // Coins: an arc over every gap, plus a line over wide decks.
  for (let k = 0; k < decks.length - 1; k++) {
    const a = decks[k];
    const b = decks[k + 1];
    const from = gapStart(k);
    const span = b.col - from + 1;
    const hi = Math.max(FLOOR - a.h, FLOOR - b.h) - 3;
    for (let j = 0; j < span; j++) {
      const t = span === 1 ? 0.5 : j / (span - 1);
      const row = Math.max(1, Math.round(hi - Math.sin(t * Math.PI) * 1.2));
      const col = from + j;
      if (grid[row][col] === '.') grid[row][col] = 'C';
    }
  }
  for (const d of decks) {
    if (d.width >= 6) {
      const row = FLOOR - d.h - 3;
      for (let c = d.col + 1; c < d.col + 4; c++) if (grid[row][c] === '.') grid[row][c] = 'C';
    }
  }

  // Hazards. Every floored gap gets a spike strip of two tiles — the gap itself, or (for a
  // one-wide gap) the gap plus one tile in from the next deck's landing edge, where the body
  // row has a floor under it. Deep in the campaign a walker on the destination deck is added
  // too; a pit is its own hazard. Walkers are placed after every spike strip is known, so a
  // walker can see the row it stands in.
  let walkersPlaced = 0;
  for (let k = 0; k < decks.length - 1; k++) {
    const a = decks[k];
    const b = decks[k + 1];
    const from = gapStart(k);
    const to = b.col;
    if (!gaps[k].pit) {
      // The body row in a gap is the row a runner stands in (one above the floor), so it must
      // be empty — and it is: a deck's surface only covers its own columns. Spikes fill the gap.
      for (let c = from; c < to; c++) if (grid[FLOOR][c] === '#' && grid[BODY][c] === '.') grid[BODY][c] = 'S';
      let count = 0;
      for (let c = from; c < to; c++) if (grid[BODY][c] === 'S') count++;

      // A one-wide gap takes its second spike two tiles in from the next deck's landing edge
      // (a spike at the edge itself would be landed on by a runner that clears the gap). The
      // tile must be a clear body row: a deck one row lower than its neighbour shares its body
      // row with the gap spikes of the gap behind it. It must also be a tile the runner can
      // jump: a short deck leaves the jump that clears this spike to land on the next gap's
      // first tile, which is the gap's own spike — so a tile one before that spike is as far
      // in as the runner can reach.
      const c2 = b.col + 2;
      const last = gapStart(k + 1) - 1;
      if (count < 2 && c2 <= last - 1 && grid[FLOOR][c2] === '#' && grid[BODY][c2] === '.') { grid[BODY][c2] = 'S'; count++; }
    }
  }
  for (let k = 0; k < decks.length - 1; k++) {
    // The first stretch of the campaign has no walkers: the player learns to jump the spikes
    // first, and a runner holding right meets a walker head-on and must stomp or stop. A
    // walker is only placed where its deck's landing tile is open floor: landing on a spike
    // is a death the walker would otherwise hide.
    if (e < 0.2 || rnd() >= 0.5 + e * 0.4) continue;
    // No walker on the goal's deck: the runner reaches it with the level already won, and a
    // walker there only sits between the last jump and the goal line.
    const landing = decks[k + 1];
    if (landing === goalDeck) continue;
    // The landing tile must be open floor: landing on a spike is a death a walker would hide.
    const landingRow = FLOOR - landing.h - 2;
    if ([landing.col, landing.col + 1, landing.col + 2].some((c) => grid[landingRow][c] === 'S')) continue;
    const b = decks[k + 1];
    // A walker patrols its deck: a little in from the landing edge, clear of the goal and
    // of the next gap's spike strip (a deck's body is its own first width-1 columns).
    for (const off of [1, 2, 3]) {
      // Deep into the deck: a walker at the landing edge turns inside the width of its own
      // body and jitters on the spot, so it starts far enough in to patrol back and forth.
      // A little in from the landing edge — far enough that the body does not turn inside
      // itself on the first frame (a walker at the edge jitters on the spot), and close
      // enough that the landing is clear of it.
      const col = b.col + off + 1;
      const row = FLOOR - b.h - 2;
      const ch = off < b.width - 1 ? grid[row][col] : null;
      // A walker never stands over a spike tile: a deck one row lower shares this row over the
      // gap behind it, and the gap's spike strip sits in this same row — so the walker's feet
      // and the spikes would be on one row.
      const overSpike = row + 1 < ROWS && grid[row + 1][col] === 'S';
      // A pit's deck has no floor behind it for a row or two, so the first solid run below
      // can be the next deck over; the walker's own surface is the row the deck's body is.
      // A deck one row lower than its neighbour shares its surface row with the gap's spike
      // strip, which does not break the run (it is the deck's own landing spike).
      const own = FLOOR - b.h;
      // A gap's second spike can land on the deck's surface row, so a solid run is counted
      // in '#' and 'S' alike.
      const run = (r: number) => {
        let a = col;
        while (a > 0 && (grid[r][a - 1] === '#' || grid[r][a - 1] === 'S')) a--;
        let c2 = col;
        while (c2 + 1 < COLS && (grid[r][c2 + 1] === '#' || grid[r][c2 + 1] === 'S')) c2++;
        return { a, b: c2 };
      };
      const ownRun = own > row && run(own).b - run(own).a + 1 >= 3;
      const surface = ownRun ? own : [row + 1, row + 2, row + 3].find((r) => r < ROWS && run(r).b - run(r).a + 1 >= 3) ?? -1;
      // The walker's own deck's surface row: the deck's body, not the run the search found
      // (which can be a deck one row lower, over a gap).
      const feetRow = (ownRun ? own : surface) - 1;
      const span = run(ownRun ? own : surface);
      const goalCol = grid.flat().lastIndexOf('G') % COLS;
      if ((ch === '.' || ch === 'C' || ch === 'S') && !overSpike && surface > 0) {
        // A walker starts at the far end of its deck and walks in: a runner landing near the
        // deck's edge meets it head-on, and stomps it or is stomped, rather than coming down on
        // it from above after it has patrolled back to the edge.
        let end = span.b - 2;
        // One tile clear of the goal, on the goal's own deck: a runner landing past the walker
        // can still finish.
        if (goalCol > 0 && goalCol > end) end = goalCol - 3;
        while (end > span.a && grid[surface][end] !== '#') end--;
        // A pit's deck ends over a gap; the walker never stands over one.
        if (grid[surface][end] === '#' && end - span.a >= 2 && grid[feetRow][end] === '.') grid[feetRow][end] = 'E';
        else { continue; }
        walkersPlaced++;
        break;
      }
    }
  }
  // Every level has an enemy, as the level rules require. The widest deck (never the spawn
  // deck, and never the goal's own deck) takes one, a little in from its far end.
  if (!walkersPlaced) {
    const d = decks.slice(1, -1).sort((x, y) => y.width - x.width)[0];
    const row = FLOOR - d.h - 2;
    for (let c = d.col + d.width - 3; c > d.col; c--) {
      if (grid[row][c] === '.' || grid[row][c] === 'C' || grid[row][c] === 'S') { grid[row][c] = 'E'; walkersPlaced++; break; }
    }
  }
  const rows = grid.map((r) => r.join(''));
  return { number: n, name: levelName(n), rows };
}

export function generateCampaign(): Level[] {
  return Array.from({ length: CAMPAIGN_SIZE }, (_, i) => generateLevel(i + 1));
}
