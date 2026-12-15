// What the game keeps in this browser when there is no server: progress, and a local
// leaderboard. The APK is a static export with no API routes at all, so every call in api.ts
// falls back here; on the web server it is the store behind the saved-progress panel when the
// database is down. It is the same shape the API answers with, so the caller cannot tell.
import type { Progress, Score } from './api';

const PROGRESS_KEY = 'ledge-runner.progress';
const SCORES_KEY = 'ledge-runner.scores';
const LOCAL_BOARD = 10;

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode / full */ }
}

// The API's rule, kept here so the two boards order the same way: a level only moves forward,
// a best time only improves.
export function localProgress(playerId: string): Progress {
  const p = read<Progress | null>(PROGRESS_KEY, null);
  if (p && p.playerId === playerId) return p;
  return { playerId, level: 1, bestTimeMs: null, updatedAt: null };
}

export function localSaveProgress(playerId: string, level: number, bestTimeMs: number | null): Progress {
  const prev = localProgress(playerId);
  const next: Progress = {
    playerId,
    level: Math.max(prev.level, level),
    bestTimeMs: bestTimeMs === null ? prev.bestTimeMs : prev.bestTimeMs === null ? bestTimeMs : Math.min(prev.bestTimeMs, bestTimeMs),
    updatedAt: new Date().toISOString(),
  };
  write(PROGRESS_KEY, next);
  return next;
}

type Entry = { name: string; level: number; timeMs: number; deaths: number; at: string };

export function localScores(level: number): Score[] {
  return read<Entry[]>(SCORES_KEY, [])
    .filter((e) => e.level === level)
    // One row per player, their best run; ties go to whoever got there first.
    // Sort by name first so a player's best run comes first, then keep that one.
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || a.timeMs - b.timeMs || (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
    .filter((e, i, all) => i === 0 || all[i - 1].name !== e.name)
    .sort((a, b) => a.timeMs - b.timeMs || (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
    .slice(0, LOCAL_BOARD)
    .map((e, i) => ({ rank: i + 1, name: e.name, level: e.level, timeMs: e.timeMs, deaths: e.deaths, createdAt: e.at }));
}

export function localSubmitScore(input: { name: string; level: number; timeMs: number; deaths: number }): { score: Score; rank: number } {
  const all = read<Entry[]>(SCORES_KEY, []);
  const entry: Entry = { ...input, at: new Date().toISOString() };
  all.push(entry);
  // Keep the store from growing without bound; the board only ever shows the top ten per level.
  write(SCORES_KEY, all.slice(-500));
  const board = localScores(input.level);
  const rank = board.findIndex((s) => s.name === input.name) + 1;
  return {
    score: { rank: rank || LOCAL_BOARD + 1, name: input.name, level: input.level, timeMs: input.timeMs, deaths: input.deaths, createdAt: entry.at },
    rank: rank || LOCAL_BOARD + 1,
  };
}
