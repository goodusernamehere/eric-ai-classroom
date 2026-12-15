import { afterEach, describe, expect, it, vi } from 'vitest';

import { directDatabaseUrl } from '@/lib/persistence/connection-string';
import { getServerPersistenceProvider } from '@/lib/persistence/server-provider';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('directDatabaseUrl', () => {
  it('keeps a direct DATABASE_URL when no unpooled url is set', () => {
    expect(
      directDatabaseUrl('postgres://local/openmaic', {
        DATABASE_URL: 'postgres://local/openmaic',
      }),
    ).toBe('postgres://local/openmaic');
  });

  it('uses the direct url when the caller passed the pooled one', () => {
    expect(
      directDatabaseUrl('postgres://pooler/openmaic', {
        DATABASE_URL: 'postgres://pooler/openmaic',
        DATABASE_URL_UNPOOLED: 'postgres://direct/openmaic',
      }),
    ).toBe('postgres://direct/openmaic');
  });

  it('leaves a different database on the url it was given', () => {
    expect(
      directDatabaseUrl('postgres://contract/tests', {
        DATABASE_URL: 'postgres://pooler/openmaic',
        DATABASE_URL_UNPOOLED: 'postgres://direct/openmaic',
      }),
    ).toBe('postgres://contract/tests');
  });
});

describe('getServerPersistenceProvider connection', () => {
  it('opens the direct database when the host pools DATABASE_URL', async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://pooler/openmaic');
    vi.stubEnv('DATABASE_URL_UNPOOLED', 'postgres://direct/openmaic');
    const factory = vi.fn(() => {
      throw new Error('stop-before-schema');
    });

    await expect(
      getServerPersistenceProvider('postgres://pooler/openmaic', factory as never),
    ).rejects.toThrow('stop-before-schema');
    expect(factory).toHaveBeenCalledWith('postgres://direct/openmaic');
  });
});
