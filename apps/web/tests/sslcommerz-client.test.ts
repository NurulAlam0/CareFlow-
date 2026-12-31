import { test, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  initiateSandboxSession,
  sandboxGatewayRejectionMessage,
  type SslCommerzConfig,
  type InitiateSessionRequest,
  SslCommerzGatewayError,
  formatAmountMinor,
  validateAmountConstraints,
  MIN_AMOUNT_MINOR,
  MAX_AMOUNT_MINOR,
  SANDBOX_ENDPOINT,
} from '../src/server/modules/payments/sslcommerz-client';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

const baseConfig: SslCommerzConfig = {
  sandbox: true,
  storeId: 'test_store',
  storePassword: 'test_password',
};

const baseParams: InitiateSessionRequest = {
  store_id: 'test_store',
  store_passwd: 'test_password',
  total_amount: '500.00',
  currency: 'BDT',
  tran_id: 'CF-123-test',
  success_url: 'http://localhost:3000/api/v1/payments/callback/success',
  fail_url: 'http://localhost:3000/api/v1/payments/callback/fail',
  cancel_url: 'http://localhost:3000/api/v1/payments/callback/cancel',
  ipn_url: 'http://localhost:3000/api/v1/payments/ipn',
  cus_name: 'John Doe',
  cus_email: 'john@example.com',
  cus_add1: '123 Main St',
  cus_city: 'Dhaka',
  cus_postcode: '1212',
  cus_country: 'Bangladesh',
  cus_phone: '+8801234567890',
  shipping_method: 'NO',
  product_name: 'Doctor Consultation Fee',
  product_category: 'healthcare',
  product_profile: 'non-physical-goods',
};

function mockFetch(response: Response): void {
  globalThis.fetch = mock.fn(() => Promise.resolve(response));
}

function mockFetchJson(payload: unknown): void {
  mockFetch(new Response(JSON.stringify(payload), {
    headers: { 'content-type': 'application/json' },
  }));
}

test('formats minor units as exact two-decimal BDT string without floating-point errors', () => {
  assert.equal(formatAmountMinor(50000), '500.00');
  assert.equal(formatAmountMinor(1000), '10.00');
  assert.equal(formatAmountMinor(105), '1.05');
  assert.equal(formatAmountMinor(1), '0.01');
  assert.equal(formatAmountMinor(50000000), '500000.00');
  assert.equal(formatAmountMinor(12345), '123.45');
});

test('validates gateway amount constraints: minimum BDT 10.00', () => {
  assert.throws(() => validateAmountConstraints(MIN_AMOUNT_MINOR - 1), {
    code: 'PAYMENT_AMOUNT_BELOW_MINIMUM',
  });
  assert.doesNotThrow(() => validateAmountConstraints(MIN_AMOUNT_MINOR));
  assert.doesNotThrow(() => validateAmountConstraints(MIN_AMOUNT_MINOR + 1));
});

test('validates gateway amount constraints: maximum BDT 500,000.00', () => {
  assert.throws(() => validateAmountConstraints(MAX_AMOUNT_MINOR + 1), {
    code: 'PAYMENT_AMOUNT_ABOVE_MAXIMUM',
  });
  assert.doesNotThrow(() => validateAmountConstraints(MAX_AMOUNT_MINOR));
  assert.doesNotThrow(() => validateAmountConstraints(MAX_AMOUNT_MINOR - 1));
});

test('sends POST to sandbox endpoint with form-urlencoded body', async () => {
  let capturedUrl: string | null = null;
  let capturedMethod: string | null = null;
  let capturedBody: string | null = null;

  globalThis.fetch = mock.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    capturedUrl = url;
    capturedMethod = init?.method ?? null;
    const body = init?.body;
    capturedBody = body instanceof URLSearchParams ? body.toString() : body == null ? null : String(body);
    return Promise.resolve(new Response(JSON.stringify({
      status: 'SUCCESS',
      sessionkey: 'sess_123',
      GatewayPageURL: 'https://sandbox.sslcommerz.com/gwprocess/v4/gateway.php?sessionkey=sess_123',
    })));
  });

  const result = await initiateSandboxSession(baseParams, baseConfig);

  assert.equal(capturedUrl, SANDBOX_ENDPOINT);
  assert.equal(capturedMethod, 'POST');
  assert.ok(capturedBody!.includes('store_id=test_store'));
  assert.ok(capturedBody!.includes('store_passwd=test_password'));
  assert.ok(capturedBody!.includes('total_amount=500.00'));
  assert.ok(capturedBody!.includes('currency=BDT'));
  assert.ok(capturedBody!.includes('tran_id=CF-123-test'));
  assert.ok(capturedBody!.includes('product_profile=non-physical-goods'));
  assert.ok(capturedBody!.includes('shipping_method=NO'));
  assert.equal(result.sessionKey, 'sess_123');
  assert.equal(result.gatewayPageURL.hostname, 'sandbox.sslcommerz.com');
  assert.equal(result.gatewayPageURL.protocol, 'https:');
});

test('uses configured Sandbox credentials even when request parameters contain empty credentials', async () => {
  let capturedBody: string | null = null;
  globalThis.fetch = mock.fn((_input: RequestInfo | URL, init?: RequestInit) => {
    capturedBody = init?.body instanceof URLSearchParams ? init.body.toString() : String(init?.body ?? '');
    return Promise.resolve(new Response(JSON.stringify({
      status: 'SUCCESS',
      sessionkey: 'sess_configured_credentials',
      GatewayPageURL: 'https://sandbox.sslcommerz.com/gwprocess/v4/gateway.php?sessionkey=sess_configured_credentials',
    })));
  });

  await initiateSandboxSession({
    ...baseParams,
    store_id: '',
    store_passwd: '',
  }, baseConfig);

  const parsedBody = new URLSearchParams(capturedBody ?? '');
  assert.equal(parsedBody.get('store_id'), baseConfig.storeId);
  assert.equal(parsedBody.get('store_passwd'), baseConfig.storePassword);
});

test('explains Sandbox Store ID/password mismatch without exposing gateway diagnostics', () => {
  assert.equal(
    sandboxGatewayRejectionMessage({ status: 'FAILED', failedreason: 'Store Password credential mismatch.' }),
    'The configured SSLCommerz Sandbox Store ID and Store Password do not match.',
  );
  assert.equal(
    sandboxGatewayRejectionMessage({ status: 'FAILED', failedreason: 'Invalid amount.' }),
    'The payment gateway rejected the session request.',
  );
  assert.equal(sandboxGatewayRejectionMessage('untrusted provider response'), 'The payment gateway rejected the session request.');
});

test('requires Sandbox mode to be enabled', async () => {
  await assert.rejects(
    () => initiateSandboxSession(baseParams, { ...baseConfig, sandbox: false }),
    (error: any) => error.code === 'SANDBOX_DISABLED' && error.statusCode === 503,
  );
});

test('rejects missing Sandbox store credentials', async () => {
  await assert.rejects(
    () => initiateSandboxSession(baseParams, { ...baseConfig, storeId: '' }),
    (error: any) => error.code === 'SANDBOX_CREDENTIALS_MISSING' && error.statusCode === 503,
  );
  await assert.rejects(
    () => initiateSandboxSession(baseParams, { ...baseConfig, storePassword: '' }),
    (error: any) => error.code === 'SANDBOX_CREDENTIALS_MISSING' && error.statusCode === 503,
  );
});

test('gateway rejection produces sanitized diagnostic and SslCommerzGatewayError', async () => {
  mockFetchJson({
    status: 'FAILED',
    failedreason: 'Invalid amount',
    cardNumber: '5500000000000004',
    cvv: '999',
  });

  await assert.rejects(
    () => initiateSandboxSession(baseParams, baseConfig),
    (error: any) => error instanceof SslCommerzGatewayError
      && error.code === 'GATEWAY_REJECTED'
      && error.statusCode === 422
      && error.diagnostics !== undefined
      && !JSON.stringify(error.diagnostics).includes('5500000000000004')
      && !JSON.stringify(error.diagnostics).includes('999'),
  );
});

test('malformed JSON response is rejected', async () => {
  mockFetch(new Response('not json at all', { status: 200 }));

  await assert.rejects(
    () => initiateSandboxSession(baseParams, baseConfig),
    (error: any) => error.code === 'GATEWAY_INVALID_RESPONSE' && error.statusCode === 502,
  );
});

test('missing session key is rejected', async () => {
  mockFetchJson({
    status: 'SUCCESS',
    GatewayPageURL: 'https://sandbox.sslcommerz.com/gwprocess/v4/gateway.php?sessionkey=abc',
  });

  await assert.rejects(
    () => initiateSandboxSession(baseParams, baseConfig),
    (error: any) => error.code === 'GATEWAY_MISSING_SESSION_KEY' && error.statusCode === 502,
  );
});

test('missing GatewayPageURL is rejected', async () => {
  mockFetchJson({
    status: 'SUCCESS',
    sessionkey: 'sess_123',
  });

  await assert.rejects(
    () => initiateSandboxSession(baseParams, baseConfig),
    (error: any) => error.code === 'GATEWAY_MISSING_URL' && error.statusCode === 502,
  );
});

test('untrusted GatewayPageURL hostname is rejected', async () => {
  mockFetchJson({
    status: 'SUCCESS',
    sessionkey: 'sess_123',
    GatewayPageURL: 'https://evil.example.com/gateway.php?sessionkey=sess_123',
  });

  await assert.rejects(
    () => initiateSandboxSession(baseParams, baseConfig),
    (error: any) => error.code === 'GATEWAY_UNTRUSTED_HOST' && error.statusCode === 422,
  );
});

test('insecure GatewayPageURL protocol is rejected', async () => {
  mockFetchJson({
    status: 'SUCCESS',
    sessionkey: 'sess_123',
    GatewayPageURL: 'http://sandbox.sslcommerz.com/gwprocess/v4/gateway.php?sessionkey=sess_123',
  });

  await assert.rejects(
    () => initiateSandboxSession(baseParams, baseConfig),
    (error: any) => error.code === 'GATEWAY_UNTRUSTED_URL' && error.statusCode === 422,
  );
});

test('malformed GatewayPageURL is rejected', async () => {
  mockFetchJson({
    status: 'SUCCESS',
    sessionkey: 'sess_123',
    GatewayPageURL: 'not-a-valid-url',
  });

  await assert.rejects(
    () => initiateSandboxSession(baseParams, baseConfig),
    (error: any) => error.code === 'GATEWAY_INVALID_URL' && error.statusCode === 422,
  );
});

test('network timeout produces GATEWAY_TIMEOUT and does not assume failure', async () => {
  globalThis.fetch = mock.fn(() => new Promise<Response>((_resolve, reject) => {
    setTimeout(() => reject(new DOMException('The operation was aborted.', 'AbortError')), 100);
  }));

  await assert.rejects(
    () => initiateSandboxSession(baseParams, baseConfig),
    (error: any) => error.code === 'GATEWAY_TIMEOUT' && error.statusCode === 504,
  );
});

test('credentials are never included in the gateway response parsing path', async () => {
  mockFetchJson({
    status: 'SUCCESS',
    sessionkey: 'sess_123',
    GatewayPageURL: 'https://sandbox.sslcommerz.com/gwprocess/v4/gateway.php?sessionkey=sess_123',
    store_passwd: 'should_not_appear_in_result',
  });

  const result = await initiateSandboxSession(baseParams, baseConfig);
  assert.equal(result.sessionKey, 'sess_123');
  assert.equal(result.gatewayPageURL.toString(), 'https://sandbox.sslcommerz.com/gwprocess/v4/gateway.php?sessionkey=sess_123');
});
