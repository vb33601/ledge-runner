// Input validation for every write route. Pure functions — no database, so tests can call them directly.
import { MAX_LEVEL_NUMBER } from '@/components/level-runner/lib/levels';

export type Validation<T> = { ok: true; value: T } | { ok: false; error: string };

// Taken from the level table itself: adding a level must not leave the API rejecting it.
export const MAX_LEVEL = MAX_LEVEL_NUMBER;
export const MAX_NAME = 16;

// Scores are compared as integers; anything that isn't a finite integer is refused rather than coerced.
function int(v: unknown, min: number, max: number): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null;
}

function str(v: unknown, maxLen: number): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s.length >= 1 && s.length <= maxLen ? s : null;
}

export function parseName(v: unknown): string | null {
  return str(v, MAX_NAME);
}

export function parsePlayerId(v: unknown): string | null {
  // A random UUID chosen by the client; the shape is checked, nothing is trusted beyond it.
  // Lowercased so one player can't hold two progress rows by changing case.
  if (typeof v !== 'string') return null;
  const s = v.toLowerCase();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s) ? s : null;
}

export type ScoreInput = { name: string; level: number; timeMs: number; deaths: number };

export function parseScore(body: unknown): Validation<ScoreInput> {
  if (!body || typeof body !== 'object') return { ok: false, error: 'body must be a JSON object' };
  const b = body as Record<string, unknown>;
  const name = parseName(b.name);
  if (!name) return { ok: false, error: `name must be 1–${MAX_NAME} characters` };
  const level = int(b.level, 1, MAX_LEVEL);
  if (level === null) return { ok: false, error: `level must be an integer 1–${MAX_LEVEL}` };
  const timeMs = int(b.timeMs, 1000, 3_600_000);
  if (timeMs === null) return { ok: false, error: 'timeMs must be an integer between 1000 and 3600000' };
  const deaths = int(b.deaths, 0, 9999);
  if (deaths === null) return { ok: false, error: 'deaths must be an integer 0–9999' };
  return { ok: true, value: { name, level, timeMs, deaths } };
}

export type ProgressInput = { playerId: string; level: number; bestTimeMs: number | null };

export function parseProgress(body: unknown): Validation<ProgressInput> {
  if (!body || typeof body !== 'object') return { ok: false, error: 'body must be a JSON object' };
  const b = body as Record<string, unknown>;
  const playerId = parsePlayerId(b.playerId);
  if (!playerId) return { ok: false, error: 'playerId must be a UUID' };
  const level = int(b.level, 1, MAX_LEVEL);
  if (level === null) return { ok: false, error: `level must be an integer 1–${MAX_LEVEL}` };
  const best = b.bestTimeMs;
  const bestTimeMs = best === null || best === undefined ? null : int(best, 1, 3_600_000);
  if (bestTimeMs === null && best !== null && best !== undefined) return { ok: false, error: 'bestTimeMs must be a positive integer or null' };
  return { ok: true, value: { playerId, level, bestTimeMs } };
}

// Level numbers accepted by the read endpoints (?level=2).
export function parseLevelQuery(v: string | null): number | null {
  if (v === null) return 1;
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= MAX_LEVEL ? n : null;
}
