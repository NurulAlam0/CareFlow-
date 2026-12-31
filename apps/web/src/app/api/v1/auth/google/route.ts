import { randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { routeHandler } from '@/server/http/route-handler';
import { env } from '@/server/config/env';
import { clientKey, enforceRateLimit } from '@/server/security/rate-limit';
import {
  createCodeChallenge,
  googleAuthorizationUrl,
  GOOGLE_STATE_COOKIE,
  GOOGLE_VERIFIER_COOKIE,
  loadGoogleOAuthConfig,
} from '@/server/modules/auth/google-oauth';

const OAUTH_COOKIE_MAX_AGE_SECONDS = 10 * 60;
const OAUTH_CALLBACK_PATH = '/api/v1/auth/google/callback';

function loginRedirect(error: string): Response {
  const destination = new URL('/auth/login', env.APP_ORIGIN);
  destination.searchParams.set('error', error);
  return Response.redirect(destination, 302);
}

export const GET = routeHandler(async ({ request }) => {
  enforceRateLimit(clientKey(request));
  const config = loadGoogleOAuthConfig();
  if (!config) return loginRedirect('google_not_configured');

  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const cookieOptions = {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'lax' as const,
    path: OAUTH_CALLBACK_PATH,
    maxAge: OAUTH_COOKIE_MAX_AGE_SECONDS,
  };
  const cookieStore = await cookies();
  cookieStore.set(GOOGLE_STATE_COOKIE, state, cookieOptions);
  cookieStore.set(GOOGLE_VERIFIER_COOKIE, verifier, cookieOptions);

  return Response.redirect(
    googleAuthorizationUrl(config, state, createCodeChallenge(verifier)),
    302,
  );
});
