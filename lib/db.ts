import { Pool } from 'pg';

// One pool for the whole server process. Reused across hot reloads in dev via globalThis,
// so `next dev` does not open a new pool on every recompile.
const g = globalThis as unknown as { __ledgePool?: Pool; __ledgeSchema?: Promise<void> };

export function pool(): Pool {
  if (!g.__ledgePool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is not set — copy .env.example to .env.local and fill it in.');
    g.__ledgePool = new Pool({ connectionString: url, max: 5 });
  }
  return g.__ledgePool;
}

// Tables are created on the first query of the process, so a fresh database just works.
function ensureSchema(): Promise<void> {
  if (!g.__ledgeSchema) {
    const ddl = `
      CREATE TABLE IF NOT EXISTS scores (
        id BIGSERIAL PRIMARY KEY,
        name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 16),
        level SMALLINT NOT NULL CHECK (level BETWEEN 1 AND 100),
        time_ms INTEGER NOT NULL CHECK (time_ms BETWEEN 1000 AND 3600000),
        deaths SMALLINT NOT NULL CHECK (deaths BETWEEN 0 AND 9999),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS progress (
        player_id TEXT PRIMARY KEY,
        level SMALLINT NOT NULL CHECK (level BETWEEN 1 AND 100),
        best_time_ms INTEGER CHECK (best_time_ms IS NULL OR best_time_ms > 0),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS scores_level_time ON scores (level, time_ms);
      -- A campaign that grew from 20 levels to 100: the CHECKs were created with the table, so an
      -- existing database keeps the old ceiling until they are re-pointed.
      ALTER TABLE scores DROP CONSTRAINT IF EXISTS scores_level_check;
      ALTER TABLE scores ADD CONSTRAINT scores_level_check CHECK (level BETWEEN 1 AND 100);
      ALTER TABLE progress DROP CONSTRAINT IF EXISTS progress_level_check;
      ALTER TABLE progress ADD CONSTRAINT progress_level_check CHECK (level BETWEEN 1 AND 100);
    `;
    g.__ledgeSchema = pool().query(ddl).then(() => undefined);
    // A failed setup must be retried on the next request, not cached as failed forever.
    g.__ledgeSchema.catch(() => { g.__ledgeSchema = undefined; });
  }
  return g.__ledgeSchema;
}

export async function query<T extends object>(text: string, values: unknown[] = []): Promise<T[]> {
  await ensureSchema();
  const res = await pool().query(text, values);
  return res.rows as T[];
}
