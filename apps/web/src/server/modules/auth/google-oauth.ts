import { createHash, timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env';
import { AppError } from '../../errors/app-error';
import { z } from 'zod';

const GOOGLE_AUTHORIZATION_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
const GOOGLE_CALLBACK_PATH = '/api/v1/auth/google/callback';

export const GOOGLE_STATE_COOKIE = 'careflow_google_state';
export const GOOGLE_VERIFIER_COOKIE = 'careflow_google_verifier';

export type GoogleOAuthConfig = {
  clientId: string;
  clientSecret: string;
  callbackUrl: string;
};

export type GoogleIdentity = {
  sub: string;
  email: string;
  name?: string;
};

export type GoogleFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
});

const userInfoSchema = z.object({
  sub: z.string().trim().min(1).max(255),
  email: z.string().trim().email().max(254),
  email_verified: z.boolean(),
  name: z.string().trim().max(120).optional(),
});

export function loadGoogleOAuthConfig(): GoogleOAuthConfig | null {
  const clientId = env.GOOGLE_CLIENT_ID.trim();
  const clientSecret = env.GOOGLE_CLIENT_SECRET.trim();
  if (!clientId && !clientSecret) return null;
  if (!clientId || !clientSecret) {
    throw new AppError(
      503,
      'GOOGLE_OAUTH_CONFIGURATION_INVALID',
      'Configure both Google OAuth credentials on the server.',
    );
  }

  return {
    clientId,
    clientSecret,
    callbackUrl: new URL(GOOGLE_CALLBACK_PATH, env.APP_ORIGIN).toString(),
  };
}

export function createCodeChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

export function isValidOAuthState(expected: string | undefined, actual: string | null): boolean {
  if (!expected || !actual) return false;
  const expectedBytes = Buffer.from(expected);
  const actualBytes = Buffer.from(actual);
  return expectedBytes.length === actualBytes.length && timingSafeEqual(expectedBytes, actualBytes);
}

export function googleAuthorizationUrl(
  config: GoogleOAuthConfig,
  state: string,
  codeChallenge: string,
): string {
  const url = new URL(GOOGLE_AUTHORIZATION_URL);
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('redirect_uri', config.callbackUrl);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new AppError(502, 'GOOGLE_RESPONSE_INVALID', 'Google returned an invalid response. Please try again.');
  }
}

async function fetchGoogle(
  fetcher: GoogleFetch,
  url: string,
  init: RequestInit,
): Promise<Response> {
  try {
    return await fetcher(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new AppError(502, 'GOOGLE_UNAVAILABLE', 'Google sign-in is temporarily unavailable. Please try again.');
  }
}

export async function exchangeGoogleCode(
  code: string,
  verifier: string,
  config: GoogleOAuthConfig,
  fetcher: GoogleFetch = fetch,
): Promise<GoogleIdentity> {
  const tokenResponse = await fetchGoogle(fetcher, GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: config.callbackUrl,
      grant_type: 'authorization_code',
      code_verifier: verifier,
    }),
  });

  if (!tokenResponse.ok) {
    throw new AppError(502, 'GOOGLE_TOKEN_EXCHANGE_FAILED', 'Google could not verify this sign-in. Please try again.');
  }
  const token = tokenResponseSchema.safeParse(await readJson(tokenResponse));
  if (!token.success) {
    throw new AppError(502, 'GOOGLE_RESPONSE_INVALID', 'Google returned an invalid sign-in response.');
  }

  const profileResponse = await fetchGoogle(fetcher, GOOGLE_USERINFO_URL, {
    method: 'GET',
    headers: { authorization: `Bearer ${token.data.access_token}`, accept: 'application/json' },
  });
  if (!profileResponse.ok) {
    throw new AppError(502, 'GOOGLE_PROFILE_UNAVAILABLE', 'Google could not verify this account profile.');
  }

  const profile = userInfoSchema.safeParse(await readJson(profileResponse));
  if (!profile.success) {
    throw new AppError(502, 'GOOGLE_PROFILE_INVALID', 'Google did not provide a valid account profile.');
  }
  if (!profile.data.email_verified) {
    throw new AppError(403, 'GOOGLE_EMAIL_UNVERIFIED', 'Use a Google account with a verified email address.');
  }

  return {
    sub: profile.data.sub,
    email: profile.data.email,
    ...(profile.data.name ? { name: profile.data.name } : {}),
  };
}
