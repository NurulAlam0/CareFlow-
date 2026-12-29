import { NextRequest, NextResponse } from 'next/server';
import { buildContentSecurityPolicy, parseCspExtraImageOrigins } from '@/server/security/content-security-policy';

export function proxy(request: NextRequest) {
  if (process.env.NODE_ENV !== 'production') return NextResponse.next();

  const nonce = btoa(crypto.randomUUID());
  const policy = buildContentSecurityPolicy(
    nonce,
    true,
    parseCspExtraImageOrigins(process.env.CSP_EXTRA_IMAGE_ORIGINS),
  );
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('Content-Security-Policy', policy);
  requestHeaders.set('x-nonce', nonce);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', policy);
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
