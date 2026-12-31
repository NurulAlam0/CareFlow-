import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createCodeChallenge,
  exchangeGoogleCode,
  googleAuthorizationUrl,
  isValidOAuthState,
  type GoogleFetch,
  type GoogleOAuthConfig,
} from '../../src/server/modules/auth/google-oauth';

const config: GoogleOAuthConfig = {
  clientId: 'client-id',
  clientSecret: 'server-secret',
  callbackUrl: 'http://localhost:3000/api/v1/auth/google/callback',
};

test('Google authorization URL uses state, exact callback URL, and PKCE S256', () => {
  const url = new URL(googleAuthorizationUrl(config, 'random-state', 'challenge'));
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(url.searchParams.get('state'), 'random-state');
  assert.equal(url.searchParams.get('redirect_uri'), config.callbackUrl);
  assert.equal(url.searchParams.get('code_challenge'), 'challenge');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('scope'), 'openid email profile');
});

test('OAuth state is compared exactly and PKCE challenge is derived with SHA-256', () => {
  assert.equal(isValidOAuthState('a-state', 'a-state'), true);
  assert.equal(isValidOAuthState('a-state', 'other-state'), false);
  assert.equal(isValidOAuthState(undefined, 'a-state'), false);
  assert.equal(createCodeChallenge('verifier'), 'iMnq5o6zALKXGivsnlom_0F5_WYda32GHkxlV7mq7hQ');
});

test('code exchange returns only a verified Google identity', async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetcher: GoogleFetch = async (input, init) => {
    const url = String(input);
    calls.push({ url, init });
    if (url === 'https://oauth2.googleapis.com/token') {
      return Response.json({ access_token: 'temporary-access-token' });
    }
    return Response.json({
      sub: 'google-subject',
      email: 'Patient@Example.com',
      email_verified: true,
      name: 'Google Patient',
    });
  };

  const identity = await exchangeGoogleCode('authorization-code', 'pkce-verifier', config, fetcher);
  assert.deepEqual(identity, {
    sub: 'google-subject',
    email: 'Patient@Example.com',
    name: 'Google Patient',
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].init?.redirect, 'error');
  assert.equal(calls[1].url, 'https://openidconnect.googleapis.com/v1/userinfo');
  assert.equal(
    new Headers(calls[1].init?.headers).get('authorization'),
    'Bearer temporary-access-token',
  );
  const tokenBody = new URLSearchParams(String(calls[0].init?.body));
  assert.equal(tokenBody.get('redirect_uri'), config.callbackUrl);
  assert.equal(tokenBody.get('code_verifier'), 'pkce-verifier');
  assert.equal(tokenBody.get('client_secret'), config.clientSecret);
  assert.equal(JSON.stringify(identity).includes('temporary-access-token'), false);
});

test('code exchange rejects an unverified Google email', async () => {
  const fetcher: GoogleFetch = async (input) => {
    if (String(input) === 'https://oauth2.googleapis.com/token') {
      return Response.json({ access_token: 'temporary-access-token' });
    }
    return Response.json({
      sub: 'google-subject',
      email: 'patient@example.com',
      email_verified: false,
    });
  };

  await assert.rejects(
    () => exchangeGoogleCode('authorization-code', 'pkce-verifier', config, fetcher),
    (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === 'GOOGLE_EMAIL_UNVERIFIED',
  );
});
