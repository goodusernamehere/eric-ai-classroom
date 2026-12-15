import { NextRequest, NextResponse } from 'next/server';
import { requireIdentity } from './cursor/identity';

import {
  DEPRECATED_PROVIDER_HEADERS,
  PROVIDER_MIGRATION_URL,
} from '@/lib/config/provider-migration';
import { verifyAccessTokenEdge } from '@/lib/server/access-token-edge';
import {
  anonymousOwnerForNavigation,
  type NavigationIdentity,
} from '@/lib/server/identity/navigation';
import { isWorkbenchEntryEnabled } from '@/lib/workbench/entry-gate';

/**
 * Let the request through, carrying the anonymous owner a page request
 * establishes: the cookie is set on the page response, and the forwarded
 * request carries it too, so the page and every request it sends resolve one
 * owner (see `lib/server/identity/navigation.ts`).
 */
function next(request: NextRequest, identity: NavigationIdentity | undefined): NextResponse {
  if (!identity) return NextResponse.next();
  const headers = new Headers(request.headers);
  headers.set('cookie', identity.requestCookie);
  const response = NextResponse.next({ request: { headers } });
  response.headers.append('set-cookie', identity.setCookie);
  return response;
}

/**
 * Files under `public/` that the browser loads with `<img>`. They must not
 * enter this proxy: on the hosted build a matched path is handled by the
 * server function, which does not serve the file, so the logo and avatars
 * come back as a broken image. `logos/` was already excluded for that reason.
 * The host still requires a signed-in viewer before any of these paths.
 */
function isPublicAsset(pathname: string): boolean {
  return (
    pathname.startsWith('/avatars/') ||
    pathname.startsWith('/logos/') ||
    pathname.startsWith('/guide-course/') ||
    pathname === '/logo-horizontal.png' ||
    pathname === '/openmaic-mark.png' ||
    pathname === '/openmaic-share-logo.png' ||
    pathname === '/favicon.ico'
  );
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // This machine-only route verifies its own signed gateway request.
  // Public images are served as static files; see isPublicAsset.
  if (pathname === '/api/sandbox/preview/resolve' || isPublicAsset(pathname)) {
    return NextResponse.next();
  }

  // Every page and API requires the signed-in Grok Bot viewer. Health stays
  // open for probes and does not call a model or read a course. On a local
  // server with no app id, the helper supplies its simulated viewer, so the
  // access-code tests still see an open route. A published app has an app id
  // and rejects a request that carries no signed token.
  if (pathname !== '/api/health') {
    const identity = await requireIdentity(request);
    if (identity instanceof Response) return identity;
  }

  if (
    (pathname === '/workbench' || pathname.startsWith('/workbench/')) &&
    !isWorkbenchEntryEnabled()
  ) {
    return new NextResponse('Not found', { status: 404 });
  }

  // One anonymous owner per browser, established on the page response before
  // any API request can mint its own.
  const identity = anonymousOwnerForNavigation({
    method: request.method,
    headers: request.headers,
    pathname,
  });

  // Keep the existing access gate ahead of migration errors.
  const forward = () => {
    if (pathname.startsWith('/api/') && pathname !== '/api/health') {
      const deprecated = DEPRECATED_PROVIDER_HEADERS.filter((name) => request.headers.has(name));
      if (deprecated.length) {
        return NextResponse.json(
          {
            success: false,
            errorCode: 'INVALID_REQUEST',
            error: `Remove deprecated provider headers: ${deprecated.join(', ')}. Configure providers and slots in OpenMAIC instead. Migration: ${PROVIDER_MIGRATION_URL}`,
          },
          { status: 400 },
        );
      }
    }
    return next(request, identity);
  };

  const accessCode = process.env.ACCESS_CODE;
  if (!accessCode) {
    return forward();
  }

  // Whitelist: access-code endpoints, health check
  if (pathname.startsWith('/api/access-code/') || pathname === '/api/health') {
    return forward();
  }

  // Check cookie — validate HMAC signature, not just existence
  const cookie = request.cookies.get('openmaic_access');
  if (cookie?.value && (await verifyAccessTokenEdge(cookie.value, accessCode))) {
    return forward();
  }

  // API requests without valid cookie → 401
  if (pathname.startsWith('/api/')) {
    return NextResponse.json(
      { success: false, errorCode: 'INVALID_REQUEST', error: 'Access code required' },
      { status: 401 },
    );
  }

  // Page requests → let through, frontend shows modal
  return next(request, identity);
}

export const config = {
  // The duplex machine route authenticates its signed descriptor itself. Proxy
  // forwarding buffers POST bodies and would deadlock a bidirectional stream.
  // Material uploads are excluded for the same reason: the proxy copies the
  // body before the route reads it, and the hosted gateway then stops after a
  // small window, so a multi-megabyte PDF sits at a few percent. The upload
  // route still checks the viewer. Public images are listed too: a matched
  // path is not served from `public/` on the hosted build (see isPublicAsset).
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|logos/|avatars/|guide-course/|logo-horizontal\\.png|openmaic-mark\\.png|openmaic-share-logo\\.png|api/materials(?:/|$)|api/sandbox/preview/tunnel$).*)',
  ],
};
