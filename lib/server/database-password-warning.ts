/**
 * A one-time warning for a deployment that publishes the app beyond loopback
 * while PostgreSQL still uses a short password.
 *
 * The Compose file does not publish the PostgreSQL port and does not ship a
 * password. A deployment reachable from other machines should still not rely
 * on a short one. The published address is the one the deployment declares
 * (`OPENMAIC_PUBLISH_ADDRESS`, set by the Compose file); the request peer is
 * never consulted. A warning, never a boot failure.
 */

import { createLogger } from '@/lib/logger';
import { declaredPublishAddress, isLoopbackAddress } from '@/lib/server/publish-address';

const log = createLogger('Persistence');

/** Passwords shorter than this are treated as unsafe once the app is published off loopback. */
const MIN_PUBLISHED_PASSWORD_LENGTH = 16;

function databasePassword(connectionString: string): string | undefined {
  try {
    const password = new URL(connectionString).password;
    return password ? decodeURIComponent(password) : undefined;
  } catch {
    return undefined;
  }
}

let warned = false;

/** Warn once when the declared published address is not loopback and the database password is short. */
export function warnIfDefaultDatabasePasswordIsPublished(): void {
  if (warned) return;
  const publishAddress = declaredPublishAddress();
  if (publishAddress === undefined || isLoopbackAddress(publishAddress)) return;
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) return;
  const password = databasePassword(connectionString);
  if (!password || password.length >= MIN_PUBLISHED_PASSWORD_LENGTH) return;
  warned = true;
  log.warn(
    `The app is published on ${publishAddress} but PostgreSQL is using a short password. ` +
      'Set PERSISTENCE_POSTGRES_PASSWORD to a long random value of letters and digits ' +
      '(README "Server-backed persistence" explains how to change it for an existing volume).',
  );
}

/** Reset the once-per-process guard. Exists mainly for tests. */
export function resetDatabasePasswordWarningForTests(): void {
  warned = false;
}
