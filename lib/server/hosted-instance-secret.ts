/**
 * Keep the instance secret in PostgreSQL.
 *
 * OpenMAIC otherwise writes it to data/instance-secret.key. This host's disk
 * is empty after a restart, which would make any key saved in the model
 * settings unreadable. The deployment's DeepSeek key lives in the
 * environment, not in that file. The database copy still keeps one secret
 * for the life of the database.
 *
 * The value is never logged.
 */
import { randomBytes } from 'node:crypto';

import { Client } from 'pg';

import { directDatabaseUrl } from '@/lib/persistence/connection-string';

const SECRET_PATTERN = /^[A-Za-z0-9+/]{43}=$/;

export async function ensureHostedInstanceSecret(
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  if (env.OPENMAIC_SECRET_KEY?.trim()) return;
  const url = directDatabaseUrl(env.DATABASE_URL ?? '', env);
  if (!url) return;
  const client = new Client({ connectionString: url });
  try {
    await client.connect();
  } catch (error) {
    const message = error instanceof Error ? error.message : 'database error';
    throw new Error(
      `Could not store the instance secret: ${message.split(url).join('[redacted]')}`,
    );
  }
  try {
    await client.query(
      'create table if not exists hosted_instance_secret (id int primary key, secret text not null)',
    );
    const generated = randomBytes(32).toString('base64');
    await client.query(
      'insert into hosted_instance_secret (id, secret) values (1, $1) on conflict (id) do nothing',
      [generated],
    );
    const stored = await client.query<{ secret: string }>(
      'select secret from hosted_instance_secret where id = 1',
    );
    const secret = stored.rows[0]?.secret?.trim() ?? '';
    if (!SECRET_PATTERN.test(secret)) {
      throw new Error('The hosted instance secret in the database is not usable.');
    }
    env.OPENMAIC_SECRET_KEY = secret;
  } finally {
    await client.end();
  }
}
