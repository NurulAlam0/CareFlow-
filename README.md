# CareFlow

CareFlow is a hospital appointment and operations web application. It brings
patient booking, staff workflows, and hospital administration together in one
role-based application.

> **Project status:** the production build and typecheck pass. The latest
> database-backed integration run passed 312 of 314 tests; two Medical Intake
> integration tests still need investigation. A Vercel deployment exists, but
> as of 2026-12-31 its `/api/health/ready` reported the database as
> disconnected and authentication was unavailable, so it is not verified as a
> working production deployment. See [current limitations](#known-limitations).

## What CareFlow does

- Manages departments, doctor profiles, weekly schedules, blocked times, and
  available appointment slots.
- Supports patient booking and receptionist-assisted booking. Slot reservation
  is atomic to prevent two patients booking the same slot.
- Provides live queue, check-in, and appointment status workflows.
- Manages prescriptions, consultation history, follow-ups, bills, and supported
  payment flows.
- Provides private Medical Intake records and authenticated document upload,
  review, download, and removal.
- Offers role-scoped dashboards and analytics.
- Includes optional AI assistance for appointment navigation, reception queue
  summaries, and patient questions. AI is advisory and can be disabled.

## AI agents

CareFlow has three AI features, each attached to an existing role workflow:

### Appointment Navigation — Patient

On the appointment-booking page, a patient selects a department, doctor, date,
and optional time preference, then asks CareFlow to find suitable appointments.
The app checks real available slots, filters and sorts them on the server, and
uses AI only to explain those verified options. The patient still selects a
slot and uses the normal booking flow; this agent does not book appointments or
infer a medical specialty from symptoms.

### Reception Queue Brief — Receptionist

The receptionist dashboard has a **Generate Queue Brief** action. It summarizes
server-calculated queue counts, longest wait, doctor/department workload, and a
30-minute long-wait threshold. It does not change queue order or assign
clinical priority. Patient names, IDs, contact details, symptoms, prescriptions,
diagnoses, and medical history are not sent to the AI provider.

### Patient AI Copilot — Patient

The patient portal's CareFlow AI panel can answer questions using authorized
CareFlow data about departments, doctors, availability, the signed-in patient's
appointments and status, payments, Medical Intake status, video consultations,
prescriptions, and follow-ups. Access to private records is resolved through
the patient's authenticated session and existing ownership checks. Private
record details and the patient's raw message are not sent to the external AI
provider; record-specific answers are built from verified CareFlow results.

The copilot can also help the patient choose an available slot. Booking happens
only after the patient selects a slot and explicitly confirms; the app then
uses its existing booking and payment-session workflows. Medical Intake drafts
are saved only after the patient reviews and confirms the form in the existing
Medical Intake workflow. The copilot does not diagnose or prescribe.

### Shared behavior and boundaries

- All three endpoints require authentication and enforce the relevant role.
- AI is opt-in (`AI_AGENTS_ENABLED=false` by default). Live responses use the
  server-side OpenRouter gateway; no provider key is exposed to the browser.
- Responses are schema- and evidence-checked. If AI is disabled, unavailable,
  or returns invalid output, CareFlow labels the result as fallback and shows
  verified records where available.
- Quotas, bounded requests, and short-lived caching limit provider use. AI text
  is explanatory only; existing server services continue to enforce
  authorization and business rules for any confirmed action.

## Role workspaces

| Role | Main workflows |
| --- | --- |
| **Admin** | Manage users, departments, doctors, schedules, appointments, queues, bills, prescriptions, and hospital analytics. |
| **Doctor** | Manage their own schedule, appointments, queue, consultations, prescriptions, follow-ups, and assigned patient workflows. |
| **Receptionist** | Find patients, book appointments for them, check patients in, manage the queue, and handle bills. |
| **Patient** | Create an account with email/password or Google, manage their profile, find and book appointments, check queue status, and view their own medical, prescription, and billing information. |

Authorization is enforced by server routes and services; hiding a page or menu
item is not the security boundary.

## Technology and architecture

- **Web:** Next.js App Router, React, TypeScript, Tailwind CSS
- **API:** Next.js Route Handlers under `/api/v1`
- **Data:** MongoDB and Mongoose; replica-set transactions are used by workflows
  that need atomic updates
- **Validation and auth:** Zod, JWT access tokens, rotating HttpOnly refresh
  cookies, and optional Google OAuth for patient accounts
- **Optional AI:** a server-side OpenRouter gateway with bounded requests,
  validated output, evidence checks, quotas, and fallback behavior

```mermaid
flowchart LR
  Browser --> Next[Next.js UI and Route Handlers]
  Next --> Auth[Authentication and role/ownership checks]
  Auth --> Services[Domain services]
  Services --> Mongo[(MongoDB replica set)]
  Services -. optional, server-side .-> AI[OpenRouter AI gateway]
```

The app is a same-origin modular monolith: the UI and API are part of the
`apps/web` Next.js application. The examples in `docs/ejp-agent-kit` are
reference material, not runtime dependencies.

## Run locally

### Prerequisites

- Node.js 22 LTS and npm 10+
- MongoDB running as a replica set (required for transaction-based workflows)

### 1. Install dependencies

From the repository root:

```powershell
npm install
```

### 2. Start MongoDB

For a local MongoDB installation, create a data directory and start a single-node
replica set in one terminal:

```powershell
$mongoData = Join-Path $env:LOCALAPPDATA 'CareFlow\mongodb-data'
New-Item -ItemType Directory -Force $mongoData | Out-Null
mongod --dbpath $mongoData --replSet rs0 --bind_ip 127.0.0.1 --port 27017
```

In another terminal, initialize the replica set once:

```powershell
mongosh --host 127.0.0.1:27017 --eval "rs.initiate()"
```

If you already have a MongoDB replica set or Atlas URI, use that instead.

### 3. Configure the app

```powershell
Copy-Item apps\web\.env.local.example apps\web\.env.local
```

Edit `apps/web/.env.local`. Set `MONGODB_URI`, `MONGODB_DB`, and a unique
`JWT_ACCESS_SECRET` of at least 32 characters. Keep secrets server-side and out
of Git; do not use a `NEXT_PUBLIC_` prefix for credentials.

### Optional: enable Google patient sign-in

Create a **Web application** OAuth client in Google Cloud Console, then add
`GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` to `apps/web/.env.local`. Register
this exact authorized redirect URI (use the same origin as `APP_ORIGIN`):

```text
http://localhost:3000/api/v1/auth/google/callback
```

Restart the web app after configuring credentials. The login page's Google
button creates patient accounts only. Existing accounts are never linked by
matching email; a patient or staff member with an existing account must use
their existing sign-in method. Leave both Google variables empty to keep Google
sign-in unavailable.

### 4. Start the web app

```powershell
npm run dev
```

Open <http://localhost:3000>. Health endpoints are
`/api/health/live` and `/api/health/ready`.

## Create accounts and demo data

To create the first administrator, set `SEED_ADMIN_NAME`, `SEED_ADMIN_EMAIL`,
and `SEED_ADMIN_PASSWORD` in the local environment file, then run:

```powershell
npm run seed:admin
```

For synthetic accounts and example workflows, set `DEMO_SEED_ENABLED=true` and
a `DEMO_SEED_PASSWORD` of at least 12 characters, then run one of:

```powershell
npm run seed:demo
npm run seed:demo-rich
```

The rich seed rebuilds demo appointments, slots, bills, and prescriptions for
its synthetic demo accounts. **Use an isolated development/demo database only;
never run demo seeding against production data.** Demo account names and login
details are in [the demo guide](docs/DEMO_GUIDE.md). Remove seed passwords from
the environment when finished.

## Useful commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the development server |
| `npm run build` | Create a production build |
| `npm run start` | Start the production server |
| `npm run typecheck` | Run the TypeScript check |
| `npm test` | Run unit and focused tests |
| `npm run test:integration` | Run MongoDB-backed integration tests |
| `npm run check:syntax` | Check source syntax |

Integration tests use dedicated test database names and call `dropDatabase()`.
Before running them, verify that their MongoDB connection points only to an
isolated, disposable test database—not your development or production database.

## Current verification

Local verification on 2026-12-31 (Node 24, `npm ci`):

- `npm run check:syntax` — 263 files checked, 0 diagnostics
- `npm run typecheck` — passed
- `npm test` — 160 passed, 0 failed
- `npm run build` — passed
- `npm run test:integration` — not run; no isolated local MongoDB replica set
  was available, and the suites call `dropDatabase()`. The latest prior
  database-backed run passed 312 of 314 tests; both failures were in
  `apps/web/tests/integration/medical-intake.test.ts`
  (submitted/reviewed intake test setup and audit-event selection).
- Live deployment check the same day: `/api/health/live` responded, but
  `/api/health/ready` reported `not_ready` / database disconnected and
  Google sign-in returned `RATE_LIMIT_UNAVAILABLE`, which points at missing
  production environment configuration (see the deployment guide's serverless
  section) rather than a build failure.

The Google OAuth unit tests pass, but its new account/session integration tests
still need to run against MongoDB. Passing build and unit checks do not replace
a production deployment check or a manual browser test for each role.

## API and project documentation

- [API reference](docs/API_DOCUMENTATION.md)
- [Project architecture](docs/PROJECT_ARCHITECTURE.md)
- [Implementation status and verification notes](docs/IMPLEMENTATION_STATUS.md)
- [Deployment and production security requirements](docs/DEPLOYMENT_GUIDE.md)
- [Synthetic demo workflow](docs/DEMO_GUIDE.md)

## Known limitations

- Password reset is not configured; the endpoint returns
  `501 PASSWORD_RESET_NOT_CONFIGURED` rather than claiming an email was sent.
- SSLCommerz is **Sandbox-only**. Live payment processing is disabled. Booking
  an appointment does not itself require checkout; supported fees use separate
  payment workflows.
- AI is opt-in and disabled by default (`AI_AGENTS_ENABLED=false`). A provider
  key is required for live AI responses; fallback behavior keeps core workflows
  available.
- Zoom and payment integrations have not been confirmed against live external
  services.
- Production requires HTTPS, a correctly configured trusted ingress/rate-limit
  mode, MongoDB replica-set support, and durable private storage for medical
  documents. See the [deployment guide](docs/DEPLOYMENT_GUIDE.md).
- The current integration suite has two failing Medical Intake tests, as noted
  above; production readiness has not been established.
