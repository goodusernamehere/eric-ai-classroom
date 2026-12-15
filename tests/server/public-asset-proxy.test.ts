import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

import { config, proxy } from '@/proxy';
import { getMiddlewareMatchers } from 'next/dist/build/analysis/get-page-static-info';
import { getMiddlewareRouteMatcher } from 'next/dist/shared/lib/router/utils/middleware-route-matcher';

const matchesProxy = getMiddlewareRouteMatcher(
  getMiddlewareMatchers(config.matcher, { basePath: '', i18n: null }),
);

afterEach(() => vi.unstubAllEnvs());

describe('public images skip the proxy', () => {
  it.each([
    '/logo-horizontal.png',
    '/openmaic-mark.png',
    '/avatars/teacher.png',
    '/logos/deepseek.svg',
    '/guide-course/img/cover.webp',
    '/favicon.ico',
  ])('does not route %s through the proxy', (pathname) => {
    expect(matchesProxy(pathname, new NextRequest(`http://localhost${pathname}`), {})).toBe(false);
  });

  it('still routes pages and APIs through the proxy', () => {
    expect(matchesProxy('/', new NextRequest('http://localhost/'), {})).toBe(true);
    expect(matchesProxy('/api/health', new NextRequest('http://localhost/api/health'), {})).toBe(
      true,
    );
  });

  it('does not buffer material uploads in the proxy', () => {
    expect(
      matchesProxy('/api/materials', new NextRequest('http://localhost/api/materials'), {}),
    ).toBe(false);
    expect(
      matchesProxy(
        '/api/materials/mat_1',
        new NextRequest('http://localhost/api/materials/mat_1'),
        {},
      ),
    ).toBe(false);
  });

  it('serves the logo without a signed-in viewer header', async () => {
    vi.stubEnv('CURSOR_APP_ID', 'app_test');

    const logo = await proxy(new NextRequest('http://localhost/logo-horizontal.png'));
    const avatar = await proxy(new NextRequest('http://localhost/avatars/teacher.png'));
    const api = await proxy(new NextRequest('http://localhost/api/generation-runs'));

    expect(logo.status).toBe(200);
    expect(avatar.status).toBe(200);
    expect(api.status).toBe(401);
  });
});
