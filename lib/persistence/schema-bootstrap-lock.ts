import type { Queryable } from '@openmaic/storage/document/pg';
import {
  SCHEMA_MIGRATION_LOCK_KEY,
  withSessionAdvisoryLock,
} from '@openmaic/storage/pg-migrations';
import type { ConnectableQueryable } from '@openmaic/storage/server/reference';

/**
 * PostgreSQL advisory-lock key serializing schema bootstrap across processes.
 * Any fixed value works; it only has to be the same in every instance of this
 * application and distinct from the keys the storage package's test suites
 * take.
 *
 * The previous key (71_310_523) was taken through the hosted transaction
 * pooler. Those locks stayed on idle pooled sessions. This key is new so a
 * start does not wait out the host's request limit for a lock nothing will
 * release. `releaseIdleAdvisoryLocks` also drops idle holders of the old key
 * and of the migration lock, when the database role is allowed to.
 */
export const SCHEMA_BOOTSTRAP_LOCK_KEY = 71_310_527;
const PREVIOUS_SCHEMA_BOOTSTRAP_LOCK_KEY = 71_310_523;

/**
 * Run a schema bootstrap with every other instance's bootstrap held off.
 *
 * `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS` and
 * `CREATE OR REPLACE FUNCTION` are not atomic across sessions: two instances
 * starting together against the same database can both decide an object is
 * missing and one fails on the catalog's unique index (or with "tuple
 * concurrently updated"), which answers its first request with a 500. The
 * statements are idempotent one at a time, so running the bootstraps one
 * after another is all it takes.
 *
 * The lock is session-level and taken on one dedicated connection, which runs
 * every statement of `body` and is released in `finally`: the lock cannot be
 * held by a connection that went back to the pool, and a connection that dies
 * mid-bootstrap releases it with the session. Each store's versioned
 * migrations (`applySchemaMigrations` in `@openmaic/storage/pg-migrations`)
 * are serialized on their own as well; this lock, at the application's
 * bootstrap, serializes the whole sequence -- package tables and this
 * application's own (`stage_meta`, owner materials) alike, where one store's
 * migrations depend on another's tables -- and every caller that provisions
 * schema goes through this one helper.
 *
 * Session-level advisory locks need a direct or session-pooled connection; a
 * pooler in transaction mode (PgBouncer `pool_mode = transaction`) is not
 * supported.
 */
export async function withSchemaBootstrapLock<T>(
  pool: ConnectableQueryable,
  body: (queryable: Queryable) => Promise<T>,
  options: { lockTimeoutMs?: number } = {},
): Promise<T> {
  const client = await pool.connect();
  try {
    await releaseIdleAdvisoryLocks(client);
    // Bounded: a holder that never finishes fails this start with an error
    // naming the lock (SchemaLockTimeoutError) instead of hanging it. A failed
    // unlock after a failed body is logged; the body's error is the one thrown.
    return await withSessionAdvisoryLock(
      client,
      SCHEMA_BOOTSTRAP_LOCK_KEY,
      {
        name: 'schema bootstrap lock',
        ...(options.lockTimeoutMs === undefined ? {} : { timeoutMs: options.lockTimeoutMs }),
      },
      () => body(client),
    );
  } finally {
    client.release();
  }
}

type LockSession = Parameters<typeof withSessionAdvisoryLock>[0];

/** Keys a pooled session may still be holding from before the direct connection. */
const STUCK_ADVISORY_KEYS = [
  SCHEMA_BOOTSTRAP_LOCK_KEY,
  PREVIOUS_SCHEMA_BOOTSTRAP_LOCK_KEY,
  SCHEMA_MIGRATION_LOCK_KEY,
];

/**
 * End idle sessions that still hold one of these advisory locks. A transaction
 * pooler keeps the session after the query that took the lock, so the next
 * start would wait until the host killed the request. Runs only when the host
 * publishes a direct connection (`DATABASE_URL_UNPOOLED`); a local database
 * and the contract tests are left alone. A role that cannot signal backends
 * is ignored and the lock wait proceeds as before.
 *
 * Only sessions idle for a while are ended. A live bootstrap holds the same
 * lock and is briefly `idle` between statements; those gaps are far shorter
 * than this, so a second instance starting beside it does not kill it.
 */
async function releaseIdleAdvisoryLocks(session: LockSession): Promise<void> {
  if (!process.env.DATABASE_URL_UNPOOLED?.trim()) return;
  for (const key of STUCK_ADVISORY_KEYS) {
    const high = Math.trunc(key / 0x1_0000_0000);
    const low = key - high * 0x1_0000_0000;
    try {
      await session.query(
        `SELECT pg_terminate_backend(a.pid)
         FROM pg_locks l
         JOIN pg_stat_activity a ON a.pid = l.pid
         WHERE l.locktype = 'advisory'
           AND l.classid = $1::int
           AND l.objid = $2::int
           AND l.granted
           AND a.pid <> pg_backend_pid()
           AND a.state = 'idle'
           AND a.state_change < now() - interval '15 seconds'`,
        [high, low],
      );
    } catch (error) {
      console.error('[persistence] could not clear a stuck schema lock', error);
    }
  }
}
