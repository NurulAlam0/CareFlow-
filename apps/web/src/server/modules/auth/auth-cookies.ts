import { cookies } from 'next/headers';
import { env } from '../../config/env';

/**
 * Refresh-session cookie handling.
 *
 * The refresh token stays an HttpOnly, same-site cookie scoped to the auth routes,
 * exactly as in the Express app. Because the API now runs in the same origin as the
 * UI, no cross-site cookie attributes are ever required.
 */
function cookieOptions(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: env.COOKIE_SAME_SITE,
    path: '/api/v1/auth',
    maxAge: maxAgeSeconds,
    ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
  };
}

export async function setRefreshCookie(refreshToken: string): Promise<void> {
  const store = await cookies();
  store.set(env.COOKIE_NAME, refreshToken, cookieOptions(env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60));
}

export async function clearRefreshCookie(): Promise<void> {
  const store = await cookies();
  store.set(env.COOKIE_NAME, '', { ...cookieOptions(0), maxAge: 0 });
}

export async function readRefreshCookie(): Promise<string | undefined> {
  const store = await cookies();
  return store.get(env.COOKIE_NAME)?.value;
}
