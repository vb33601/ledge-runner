// Level data shared by the canvas game and the API routes.
// Rows are equal-length strings: '.' empty, '#' solid, 'C' coin, 'S' spike, 'P' spawn,
// 'G' goal, 'E' enemy (a walker: patrols its ledge and turns at the edge).
// Levels are 8 rows tall: the view is 360px and a row is 20px, so a taller level would hide
// its top rows off-screen. The API uses LEVELS to check that a submitted level number exists.
// The 100-level campaign is generated from a seed (lib/generate.ts), so the rows live there.
import { generateCampaign } from './generate.ts';

export type Level = {
  number: number;
  name: string;
  rows: string[];
};

export const TILE = 20;

export const LEVELS: Level[] = generateCampaign();

export type ParsedLevel = {
  number: number;
  name: string;
  cols: number;
  rows: number;
  map: string[]; // the raw rows, for tools that print a level back out
  width: number;
  height: number;
  solids: Uint8Array;
  coins: { x: number; y: number }[];
  spikes: { x: number; y: number }[];
  walkers: { x: number; y: number }[];
  spawn: { x: number; y: number };
  goal: { x: number; y: number };
  coinCount: number;
};

export function getLevel(number: number): Level | undefined {
  return LEVELS.find((l) => l.number === number);
}

export function parseLevel(level: Level): ParsedLevel {
  const rows = level.rows;
  const cols = Math.max(...rows.map((r) => r.length));
  const solids = new Uint8Array(cols * rows.length);
  const coins: { x: number; y: number }[] = [];
  const spikes: { x: number; y: number }[] = [];
  const walkers: { x: number; y: number }[] = [];
  let spawn = { x: TILE * 2, y: TILE * 2 };
  let goal = { x: TILE * 2, y: TILE * 2 };

  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      if (ch === '#') solids[y * cols + x] = 1;
      else if (ch === 'C') coins.push({ x, y });
      else if (ch === 'S') spikes.push({ x, y });
      else if (ch === 'E') walkers.push({ x, y });
      else if (ch === 'P') spawn = { x, y };
      else if (ch === 'G') goal = { x, y };
    }
  });

  return {
    number: level.number,
    name: level.name,
    cols,
    rows: rows.length,
    map: rows,
    width: cols * TILE,
    height: rows.length * TILE,
    solids,
    coins,
    spikes,
    walkers,
    spawn,
    goal,
    coinCount: coins.length,
  };
}

// Every parsed level, computed once on the server for validation.
export const PARSED_LEVELS = LEVELS.map(parseLevel);

export function isValidLevel(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && PARSED_LEVELS.some((l) => l.number === n);
}

export function levelCoinCount(n: number): number {
  return PARSED_LEVELS.find((l) => l.number === n)?.coinCount ?? 0;
}

export const MAX_LEVEL_NUMBER = Math.max(...LEVELS.map((l) => l.number));
