import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { parsePlayerId, parseProgress } from '@/lib/validate';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Row = { player_id: string; level: number; best_time_ms: number | null; updated_at: Date };

// GET /api/progress?playerId=<uuid> — the saved level and best time for this browser.
export async function GET(req: NextRequest) {
  const playerId = parsePlayerId(req.nextUrl.searchParams.get('playerId'));
  if (!playerId) return NextResponse.json({ error: 'playerId must be a UUID' }, { status: 400 });
  try {
    const [row] = await query<Row>(`SELECT player_id, level, best_time_ms, updated_at FROM progress WHERE player_id = $1`, [playerId]);
    // A player that has never saved gets level 1 rather than a 404 — the client can just start.
    return NextResponse.json({
      progress: row
        ? { playerId: row.player_id, level: row.level, bestTimeMs: row.best_time_ms, updatedAt: row.updated_at }
        : { playerId, level: 1, bestTimeMs: null, updatedAt: null },
    });
  } catch (e) {
    return NextResponse.json({ error: 'database unavailable', detail: (e as Error).message }, { status: 503 });
  }
}

// PUT /api/progress — upsert. Level only moves forward, and a best time only improves,
// so a stale tab cannot roll progress back.
export async function PUT(req: NextRequest) {
  let body: unknown;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'body must be JSON' }, { status: 400 }); }
  const parsed = parseProgress(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const { playerId, level, bestTimeMs } = parsed.value;
  try {
    const [row] = await query<Row>(
      `INSERT INTO progress (player_id, level, best_time_ms) VALUES ($1, $2, $3)
       ON CONFLICT (player_id) DO UPDATE SET
         level = GREATEST(progress.level, EXCLUDED.level),
         best_time_ms = LEAST(COALESCE(progress.best_time_ms, EXCLUDED.best_time_ms), COALESCE(EXCLUDED.best_time_ms, progress.best_time_ms)),
         updated_at = now()
       RETURNING player_id, level, best_time_ms, updated_at`,
      [playerId, level, bestTimeMs],
    );
    return NextResponse.json({ progress: { playerId: row.player_id, level: row.level, bestTimeMs: row.best_time_ms, updatedAt: row.updated_at } });
  } catch (e) {
    return NextResponse.json({ error: 'database unavailable', detail: (e as Error).message }, { status: 503 });
  }
}
