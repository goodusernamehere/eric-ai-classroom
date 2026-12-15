import { afterEach, describe, expect, it } from 'vitest';

import { cursorIdentityMethod } from '@/lib/server/identity/host/cursor-identity';

describe('cursor identity owner', () => {
  const previousAppId = process.env.CURSOR_APP_ID;
  const previousVercel = process.env.VERCEL;

  afterEach(() => {
    if (previousAppId === undefined) delete process.env.CURSOR_APP_ID;
    else process.env.CURSOR_APP_ID = previousAppId;
    if (previousVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previousVercel;
  });

  it('maps the local simulated viewer to one owner', async () => {
    delete process.env.CURSOR_APP_ID;
    delete process.env.VERCEL;
    const result = await cursorIdentityMethod.authenticate({ headers: new Headers() });
    expect(result.status).toBe('authenticated');
    if (result.status !== 'authenticated') return;
    expect(result.principal.ownerId).toBe('cursor:production:user:dev');
    expect(result.principal.kind).toBe('user');
    expect(result.principal.assurance).toBe('unverified-legacy');
    expect(cursorIdentityMethod.describeStoredOwner?.(result.principal.ownerId)).toMatchObject({
      kind: 'user',
    });
  });

  it('does not invent an owner when the published app has no identity header', async () => {
    process.env.CURSOR_APP_ID = 'app-test';
    delete process.env.VERCEL;
    const result = await cursorIdentityMethod.authenticate({ headers: new Headers() });
    expect(result).toEqual({ status: 'not-applicable' });
  });
});
