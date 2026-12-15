/**
 * Material uploads stored in PostgreSQL.
 *
 * The default store writes the server's disk. A restart of this host drops
 * that disk, including a note uploaded for a lesson. The same database that
 * keeps courses keeps these bytes, so a phone and a laptop see the same files
 * after a restart.
 */
import { Readable } from 'node:stream';

import type { Pool } from 'pg';

import type { MaterialByteInput, MaterialByteStore } from './bytes';

async function pool(): Promise<Pool> {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error('DATABASE_URL is not set');
  const { getServerPersistenceProvider } = await import('@/lib/persistence/server-provider');
  return (await getServerPersistenceProvider(url)).pool;
}

let ready: Promise<void> | undefined;

async function ensureTable(db: Pool): Promise<void> {
  ready ??= db
    .query(
      `create table if not exists hosted_material_objects (
        key text primary key,
        mime text,
        body bytea not null,
        modified_at timestamptz not null default now()
      )`,
    )
    .then(() => undefined);
  await ready;
}

async function asBuffer(body: MaterialByteInput): Promise<Buffer> {
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body);
  const readable = body instanceof ReadableStream ? Readable.fromWeb(body as never) : body;
  const chunks: Buffer[] = [];
  for await (const chunk of readable) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/** LIKE pattern that matches `prefix` plus anything, with the prefix's wildcards escaped. */
function likePrefix(prefix: string): string {
  return `${prefix.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

export class PostgresMaterialByteStore implements MaterialByteStore {
  async put(key: string, body: MaterialByteInput, mime?: string): Promise<void> {
    const db = await pool();
    await ensureTable(db);
    const bytes = await asBuffer(body);
    await db.query(
      `insert into hosted_material_objects (key, mime, body, modified_at)
       values ($1, $2, $3, now())
       on conflict (key) do update set mime = excluded.mime, body = excluded.body, modified_at = now()`,
      [key, mime ?? null, bytes],
    );
  }

  async get(key: string): Promise<Buffer> {
    const db = await pool();
    await ensureTable(db);
    const result = await db.query<{ body: Buffer }>(
      'select body from hosted_material_objects where key = $1',
      [key],
    );
    const body = result.rows[0]?.body;
    if (!body)
      throw Object.assign(new Error(`material object not found: ${key}`), { code: 'ENOENT' });
    return body;
  }

  async delete(key: string): Promise<void> {
    const db = await pool();
    await ensureTable(db);
    await db.query('delete from hosted_material_objects where key = $1', [key]);
  }

  async deletePrefix(prefix: string): Promise<void> {
    if (!prefix.endsWith('/')) throw new Error(`invalid material object prefix: ${prefix}`);
    const db = await pool();
    await ensureTable(db);
    await db.query(`delete from hosted_material_objects where key like $1 escape '\\'`, [
      likePrefix(prefix),
    ]);
  }

  async list(prefix: string): Promise<Array<{ key: string; modifiedAt: number }>> {
    if (!prefix.endsWith('/')) throw new Error(`invalid material object prefix: ${prefix}`);
    const db = await pool();
    await ensureTable(db);
    const result = await db.query<{ key: string; modified_at: Date }>(
      `select key, modified_at from hosted_material_objects
       where key like $1 escape '\\'
         and strpos(substr(key, $2), '/') = 0
       order by key`,
      [likePrefix(prefix), prefix.length + 1],
    );
    return result.rows.map((row) => ({
      key: row.key,
      modifiedAt:
        row.modified_at instanceof Date
          ? row.modified_at.getTime()
          : Date.parse(String(row.modified_at)),
    }));
  }
}
