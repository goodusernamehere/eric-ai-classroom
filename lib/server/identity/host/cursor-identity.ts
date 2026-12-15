/**
 * Owner identity for this hosted copy.
 *
 * Grok Bot signs every request. This method checks that signature with the
 * generated helper and uses the viewer's id as the course owner, so each
 * signed-in person (and each API key) has a separate library. There is no
 * password of this app's own. Preview traffic is a different owner from
 * production traffic.
 */
import { headers } from 'next/headers';

import {
  OWNER_ROLES,
  type OwnerAuthMethod,
  type OwnerAuthMethodResult,
  type SubjectKind,
} from '@/lib/server/identity';
import { getIdentity, type VerifiedIdentity } from '../../../../cursor/identity';

const OWNER_ID = /^[\x21-\x7e]{1,256}$/;
const ROLES = new Set<string>([OWNER_ROLES.coursePublish]);

function fromVerified(identity: VerifiedIdentity): OwnerAuthMethodResult {
  const ownerId = `cursor:${identity.stage}:${identity.sub}`;
  if (!OWNER_ID.test(ownerId)) return { status: 'invalid', reason: 'unusable sub' };
  const kind: SubjectKind = identity.kind === 'key' ? 'service' : 'user';
  return {
    status: 'authenticated',
    principal: {
      ownerId,
      kind,
      roles: ROLES,
      assurance: identity.simulated ? 'unverified-legacy' : 'verified',
      channel: identity.kind === 'key' ? 'api-key' : 'web',
    },
  };
}

async function authenticateFromHeaders(requestHeaders: {
  get(name: string): string | null | undefined;
}): Promise<OwnerAuthMethodResult> {
  const identity = await getIdentity(requestHeaders);
  if (!identity.verified) {
    // The issuer being down is not a bad token. Fail the request as a server
    // error instead of treating every viewer as signed out.
    if (identity.reason === 'issuer_unreachable') {
      throw new Error('Cursor identity issuer is unreachable');
    }
    if (identity.reason === 'missing_header' || identity.reason === 'app_id_unset') {
      return { status: 'not-applicable' };
    }
    return { status: 'invalid', reason: identity.reason };
  }
  return fromVerified(identity);
}

export const cursorIdentityMethod: OwnerAuthMethod = {
  name: 'cursorIdentity',
  authenticate(req) {
    return authenticateFromHeaders(req.headers);
  },
  async authenticateFromContext() {
    return authenticateFromHeaders(await headers());
  },
  describeStoredOwner(ownerId) {
    if (!ownerId.startsWith('cursor:')) return undefined;
    return { kind: 'user', roles: ROLES };
  },
};
