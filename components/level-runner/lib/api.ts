// Browser-side calls to the API routes. Every request has a deadline and reports the
// server's JSON error text instead of a parse failure. The APK is a static export with no API
// routes, so when a call fails the same answer comes from the browser's own store
// (lib/offline.ts) and the game stays playable offline.
import { localProgress, localSaveProgress, localScores, localSubmitScore } from './offline';

export type Score = { rank: number; name: string; level: number; timeMs: number; deaths: number; createdAt: string };
export type Progress = { playerId: string; level: number; bestTimeMs: number | null; updatedAt: string | null };

async function call<T>(url: string, init: RequestInit = {}, timeoutMs = 6000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal, headers: { 'content-type': 'application/json', ...init.headers } });
    const text = await res.text();
    let body: unknown = null;
    try { body = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (!res.ok) {
      const msg = body && typeof body === 'object' && 'error' in body ? String((body as { error: unknown }).error) : `HTTP ${res.status}`;
      throw new Error(msg);
    }
    return body as T;
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new Error('server did not answer in time');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// Whether the last call went through to a server. The fallbacks below set it, so the UI can
// say "on this device" instead of presenting a local board as the shared one.
let reachable = true;
export function serverReachable() {
  return reachable;
}

export async function fetchScores(level: number) {
  try {
    const r = await call<{ level: number; scores: Score[] }>(`/api/scores?level=${level}`, { cache: 'no-store' });
    reachable = true;
    return r;
  } catch {
    reachable = false;
    return { level, scores: localScores(level) };
  }
}

export async function submitScore(input: { name: string; level: number; timeMs: number; deaths: number }) {
  try {
    const r = await call<{ score: Score; rank: number }>('/api/scores', { method: 'POST', body: JSON.stringify(input) });
    reachable = true;
    return r;
  } catch {
    reachable = false;
    return localSubmitScore(input);
  }
}

export async function fetchProgress(playerId: string) {
  try {
    const r = await call<{ progress: Progress }>(`/api/progress?playerId=${playerId}`, { cache: 'no-store' });
    reachable = true;
    return r;
  } catch {
    reachable = false;
    return { progress: localProgress(playerId) };
  }
}

export async function saveProgress(input: { playerId: string; level: number; bestTimeMs: number | null }) {
  try {
    const r = await call<{ progress: Progress }>('/api/progress', { method: 'PUT', body: JSON.stringify(input) });
    reachable = true;
    return r;
  } catch {
    reachable = false;
    return { progress: localSaveProgress(input.playerId, input.level, input.bestTimeMs) };
  }
}
