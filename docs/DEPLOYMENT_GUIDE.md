# CareFlow Deployment Guide

## Requirements

- Node 22 LTS and npm 10+.
- MongoDB replica set or Atlas; transactions are required.
- Production HTTPS with a trusted ingress proxy.
- A persistent, private filesystem volume for medical documents.

## Production environment

Start from `apps/web/.env.example`. Production configuration is validated when the
server first reads it; invalid security settings fail closed.

- Set `NODE_ENV=production`, `APP_ORIGIN=https://<public-host>`, and a random
  `JWT_ACCESS_SECRET` of at least 32 characters. Do not print or commit secret
  values.
- Production refresh cookies are always `Secure`; an explicit
  `COOKIE_SECURE=false` is rejected. Cookies remain `HttpOnly`, default to
  `SameSite=Lax`, use `Path=/api/v1/auth`, and expire by the configured refresh
  token TTL. Logout clears the cookie with the same scope and a zero max-age.
- CareFlow payment integration is restricted to SSLCommerz Sandbox. Keep
  `SSLCOMMERZ_SANDBOX=true`; production configuration rejects `false`. Live
  payment processing is not enabled.
- Keep AI provider credentials server-only; never use a `NEXT_PUBLIC_` prefix.

### Serverless platforms (for example Vercel)

The production environment schema fails closed: if any production requirement
is unmet, every route that reads server configuration returns a generic
`500 INTERNAL_ERROR`, and `/api/health/ready` reports the database as
disconnected even when MongoDB itself is reachable. The example files contain
development values, so copying them unchanged into a production deployment
breaks the app. In production all of the following must hold at once:

- `APP_ORIGIN` is the public `https://` origin.
- `COOKIE_SECURE` is not `false`.
- Exactly one of `RATE_LIMIT_SINGLE_INSTANCE` / `RATE_LIMIT_EXTERNAL_SHARED`
  is `true` (see the rate-limit section below for which declaration is honest).
- `MEDICAL_UPLOAD_DIR` is an absolute private path and
  `MEDICAL_UPLOAD_STORAGE_DURABLE=true`.

Serverless filesystems are ephemeral and there is no persistent private
volume, so the medical-storage declaration cannot be made honestly on such a
platform today: uploads written to a temporary directory can disappear.
Medical document storage needs a durable private volume or an object-storage
implementation before real uploads are accepted. Likewise, the in-memory
rate limiter is per process, so on a multi-instance platform it is only a
best-effort local limit unless a shared ingress/store limit is configured;
declaring `RATE_LIMIT_EXTERNAL_SHARED=true` is honest only after that shared
limit actually exists. With `TRUSTED_PROXY_HOPS=0`, all authentication
requests share one global bucket (20 requests per 15 minutes), so verify the
platform's forwarded-for chain before raising the hop count.

## Proxy and authentication rate limits

The application rate limiter uses an in-memory fixed-window store. It is
process-local, not distributed, and CareFlow does not include Redis or another
shared rate-limit store.

- Production must declare exactly one of `RATE_LIMIT_SINGLE_INSTANCE=true` or
  `RATE_LIMIT_EXTERNAL_SHARED=true`.
- Use `RATE_LIMIT_SINGLE_INSTANCE=true` only when the app has one instance.
- For multiple app instances, the trusted ingress must enforce a shared
  authentication rate limit before forwarding requests; set
  `RATE_LIMIT_EXTERNAL_SHARED=true` only after verifying that ingress control.
  The application still applies its local per-process limiter. If neither mode
  is declared, authentication rate-limit checks fail closed with HTTP 503.
- Set `TRUSTED_PROXY_HOPS` to the exact number of forwarding proxies. The
  `X-Forwarded-For` header must contain exactly one valid client IP followed by
  that many valid proxy IPs. The edge must strip caller-supplied forwarding
  headers and rebuild the chain, and the application origin must not be
  directly reachable around that edge. Invalid chains are rejected. With
  `TRUSTED_PROXY_HOPS=0`, forwarded headers are ignored and requests share one
  process-local bucket; do not treat that as per-client or distributed
  protection.

## Private medical document storage

CareFlow supports private filesystem storage; no object-storage provider is
configured. In production:

1. Mount a dedicated persistent volume outside the application’s `public`,
   `.next`, `static`, and `out` directories.
2. Set `MEDICAL_UPLOAD_DIR` to that absolute mount path and
   `MEDICAL_UPLOAD_STORAGE_DURABLE=true`. The application validates that the path
   is absolute/private and refuses storage operations without the durability
   declaration. The declaration is an operator assertion; the application
   cannot prove that a deployment platform will preserve the mount.
3. Restrict volume access to the application service account. Configure
   encryption at rest at the volume/filesystem layer; CareFlow does not encrypt
   file contents itself.
4. Back up the volume and MongoDB document metadata under the organization’s
   retention policy. Encrypt backups, protect backup keys separately, and
   regularly test restoring both metadata and files together.

Uploads use generated storage names and remain behind authenticated,
role/ownership-checked upload, download, and deletion routes. API responses do
not return filesystem paths or storage keys. Existing files are not moved or
deleted automatically when changing storage configuration.

`CSP_EXTRA_IMAGE_ORIGINS` is an optional comma-separated list of exact HTTPS
origins for approved externally hosted profile/department images. Do not enter
paths, wildcards, credentials, or non-HTTPS origins.

## Security headers and CSP

The app applies baseline security headers to responses and HSTS only in
production. Production pages receive a request-scoped nonce-based CSP through
the Next.js proxy so Next can nonce its scripts. The root layout forces dynamic
rendering so generated scripts receive that request’s nonce; do not remove this
without replacing the nonce strategy. The policy does not allow
`unsafe-inline` or `unsafe-eval` for scripts. It allows the current Google Fonts,
Unsplash hero image, local assets, Zoom hosts, and the SSLCommerz Sandbox
checkout origin; inline style attributes are separately permitted because the
current UI uses React style attributes.

Add any new externally hosted image origin explicitly to
`CSP_EXTRA_IMAGE_ORIGINS`. Do not broaden script sources to `*`, `https:`, or
`unsafe-inline`. Confirm CSP and the other response headers against the
production server before release.

## Deploy and health checks

1. Install dependencies, run `npm run typecheck`, `npm test`, and `npm run build`.
2. Start the production server with `npm run start`.
3. Check `GET /api/health/live` and `GET /api/health/ready`, then verify
   authentication, role restrictions, and payment Sandbox behavior.
4. Confirm the persistent volume is mounted at the configured path and that a
   backup/restore test succeeds before accepting real medical uploads.

## Database-backed regression verification

The integration suites call `dropDatabase()` on their configured test database.
Run `npm run test:integration` only after positively confirming that every
configured MongoDB URI and database name point to an isolated disposable
replica-set database. Never point those suites at development or production
data.

The final security regression gate includes the R1 submitted/reviewed Medical
Intake overwrite regression and the R2 follow-up retry/concurrency, prescription
race, upload limit, and audit-minimization regressions. Keep these blocked until
the disposable database is confirmed; do not report them as passing beforehand.
