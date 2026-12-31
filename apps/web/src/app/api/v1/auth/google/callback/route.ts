import { cookies } from 'next/headers';
import { routeHandler } from '@/server/http/route-handler';
import { env } from '@/server/config/env';
import { connectDatabase } from '@/server/config/db';
import { AppError } from '@/server/errors/app-error';
import { setRefreshCookie } from '@/server/modules/auth/auth-cookies';
import { loginWithGoogle } from '@/server/modules/auth/auth.service';
import {
  exchangeGoogleCode,
  GOOGLE_STATE_COOKIE,
  GOOGLE_VERIFIER_COOKIE,
  isValidOAuthState,
  loadGoogleOAuthConfig,
} from '@/server/modules/auth/google-oauth';
import { clientKey, enforceRateLimit } from '@/server/security/rate-limit';

const OAUTH_CALLBACK_PATH = '/api/v1/auth/google/callback';

function expiredCookieOptions() {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'lax' as const,
    path: OAUTH_CALLBACK_PATH,
    maxAge: 0,
  };
}

function loginRedirect(error?: string): Response {
  const destination = new URL('/auth/login', env.APP_ORIGIN);
  if (error) destination.searchParams.set('error', error);
  return Response.redirect(destination, 303);
}

function publicErrorCode(error: unknown): string {
  if (!(error instanceof AppError)) return 'google_failed';
  switch (error.code) {
    case 'GOOGLE_OAUTH_CONFIGURATION_INVALID':
      return 'google_not_configured';
    case 'GOOGLE_ACCOUNT_EXISTS':
      return 'google_account_exists';
    case 'GOOGLE_EMAIL_UNVERIFIED':
      return 'google_email_unverified';
    case 'GOOGLE_OAUTH_STATE_INVALID':
      return 'google_state_invalid';
    default:
      return 'google_failed';
  }
}

export const GET = routeHandler(async ({ request }) => {
  enforceRateLimit(clientKey(request));
  const cookieStore = await cookies();
  const expectedState = cookieStore.get(GOOGLE_STATE_COOKIE)?.value;
  const verifier = cookieStore.get(GOOGLE_VERIFIER_COOKIE)?.value;
  cookieStore.set(GOOGLE_STATE_COOKIE, '', expiredCookieOptions());
  cookieStore.set(GOOGLE_VERIFIER_COOKIE, '', expiredCookieOptions());

  const params = new URL(request.url).searchParams;
  if (!isValidOAuthState(expectedState, params.get('state')) || !verifier) {
    return loginRedirect('google_state_invalid');
  }
  if (params.has('error')) {
    return loginRedirect('google_cancelled');
  }

  const code = params.get('code');
  if (!code || code.length > 2048) return loginRedirect('google_failed');

  try {
    const config = loadGoogleOAuthConfig();
    if (!config) return loginRedirect('google_not_configured');
    const identity = await exchangeGoogleCode(code, verifier, config);
    await connectDatabase();
    const result = await loginWithGoogle(identity, request.headers.get('user-agent') ?? undefined);
    await setRefreshCookie(result.refreshToken);
    return loginRedirectForPatient();
  } catch (error) {
    if (error instanceof AppError) return loginRedirect(publicErrorCode(error));
    throw error;
  }
}, { skipOriginCheck: true });

function loginRedirectForPatient(): Response {
  return Response.redirect(new URL('/patient/dashboard', env.APP_ORIGIN), 303);
}
