/**
 * The database connection this process should keep open.
 *
 * The hosted database sets `DATABASE_URL` to a transaction pooler and
 * `DATABASE_URL_UNPOOLED` to a direct session. OpenMAIC takes session-level
 * advisory locks while it creates tables. Through a transaction pooler those
 * locks stick to an idle server connection and never release, so the next
 * request polls the lock until the host gives up (about a minute). Model
 * settings and PDF uploads both fail that way. A direct connection holds and
 * releases the lock on the same session.
 *
 * A caller that passes some other database (a test contract, a second
 * deployment) is left on that database.
 */
export function directDatabaseUrl(
  connectionString: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const given = connectionString.trim();
  const direct = env.DATABASE_URL_UNPOOLED?.trim();
  if (!direct) return given;
  const pooled = env.DATABASE_URL?.trim() ?? '';
  return given === pooled ? direct : given;
}
