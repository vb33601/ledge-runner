import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { MAX_LEVEL, parseLevelQuery, parseScore } from '@/lib/validate';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Row = { id: string; name: string; level: number; time_ms: number; deaths: number; created_at: Date };

// GET /api/scores?level=1 — best run per player on a level, fastest first.
export async function GET(req: NextRequest) {
  const level = parseLevelQuery(req.nextUrl.searchParams.get('level'));
  if (level === null) return NextResponse.json({ error: `level must be an integer 1–${MAX_LEVEL}` }, { status: 400 });
  try {
    const rows = await query<Row>(
      // The best run per player. DISTINCT ON must be ordered by its own key first, so a LIMIT
      // here would cut alphabetically, not by time — the board would drop fast players whose
      // names sort late. The per-name reduction is small enough to rank in the route.
      `SELECT DISTINCT ON (name) id, name, level, time_ms, deaths, created_at
         FROM scores WHERE level = $1
        ORDER BY name, time_ms ASC, created_at ASC`,
      [level],
    );
    const best = rows
      .sort((a, b) => a.time_ms - b.time_ms || a.created_at.getTime() - b.created_at.getTime())
      .slice(0, 10)
      .map((r, i) => ({ rank: i + 1, name: r.name, level: r.level, timeMs: r.time_ms, deaths: r.deaths, createdAt: r.created_at }));
    return NextResponse.json({ level, scores: best });
  } catch (e) {
    return NextResponse.json({ error: 'database unavailable', detail: (e as Error).message }, { status: 503 });
  }
}

// POST /api/scores — submit a finished run.
export async function POST(req: NextRequest) {
  let body: unknown;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'body must be JSON' }, { status: 400 }); }
  const parsed = parseScore(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const { name, level, timeMs, deaths } = parsed.value;
  try {
    const [row] = await query<Row>(
      `INSERT INTO scores (name, level, time_ms, deaths) VALUES ($1, $2, $3, $4)
       RETURNING id, name, level, time_ms, deaths, created_at`,
      [name, level, timeMs, deaths],
    );
    // Rank is read back from the board after the insert, using the board's own order (time, then
    // who got there first): the best time per name counts, so a slower run from a player who
    // already has a faster one must not leap ahead of it.
    const [rank] = await query<{ rank: string }>(
      `WITH best AS (
         SELECT DISTINCT ON (name) name, time_ms, created_at FROM scores WHERE level = $1 ORDER BY name, time_ms, created_at
       ), me AS (
         SELECT time_ms, created_at FROM best WHERE name = $2
       )
       SELECT (count(*) + 1)::text AS rank FROM best
        WHERE time_ms < (SELECT time_ms FROM me)
           OR (time_ms = (SELECT time_ms FROM me) AND created_at < (SELECT created_at FROM me))`,
      [level, name],
    );
    return NextResponse.json(
      { score: { id: row.id, name: row.name, level: row.level, timeMs: row.time_ms, deaths: row.deaths, createdAt: row.created_at }, rank: Number(rank.rank) + 1 },
      { status: 201 },
    );
  } catch (e) {
    return NextResponse.json({ error: 'database unavailable', detail: (e as Error).message }, { status: 503 });
  }
}
