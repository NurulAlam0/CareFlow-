# CareFlow — Hospital Appointment Management System

CareFlow is a single Next.js App Router modular monolith (TypeScript) for managing hospital departments, doctors, schedules, appointments, queues, prescriptions, bills, analytics, medical intake, consultation workflows, and bounded AI assistance. UI and JSON API ship in one deployable app; API routes live under `apps/web/src/app/api` and server code under `apps/web/src/server`. There is no separate backend and no cross-origin traffic.

## Features
- Role-based auth (Admin, Doctor, Receptionist, Patient) with JWT access tokens + rotating HttpOnly refresh cookies.
- **Free booking policy**: reserving an appointment slot is free and does not require checkout. Payable consultation/follow-up fees use the separate configured payment workflow; SSLCommerz remains Sandbox-only.
- Admin-managed departments, doctor profiles, weekly schedules, blocked times, slot generation.
- Atomic appointment booking with MongoDB transactions and unique indexes to prevent double-booking; staff cancellation releases the slot transactionally and is audited.
- Live serial queue (check-in, call next, status transitions) plus the patient's own queue view (`/patient/queue`: serial, now serving, waiting ahead).
- Receptionist book-for-existing-patient flow with patient search and real slot availability.
- Prescriptions and bills with backend-calculated totals and formatted BDT money views.
- Medical Intake drafts, submission/review, and authenticated private document upload/download.
- Zoom consultation workflow, appointment follow-ups, and consultation history.
- SSLCommerz Sandbox payment integration for supported payment flows; Live processing is disabled.
- Role-scoped analytics dashboards.
- Staff patient directory (`GET /api/v1/patients`, Admin + Receptionist only) and doctor self-profile (`GET /api/v1/doctors/me`).
- EJP-14 Appointment Navigation and Reception Queue Brief agents, plus Patient AI (35A–35E) with ten scoped tools, slot selection and explicit-confirmation booking/payment handoff, and explicit-confirmation Medical Intake draft save.
- Patient AI does not forward the raw patient message or private medical records to the external provider; only strictly allowlisted public facts and intent/page labels are eligible.
- Synthetic demo seed for all four roles.

## Tech stack
Next.js 16.5, React 19, TypeScript 5.9, Tailwind CSS 4, MongoDB + Mongoose 9, Zod 4, bcryptjs, jsonwebtoken. Node 22 LTS, npm 10+.

## Roles and permissions
See `docs/PROJECT_ARCHITECTURE.md` §3 for the full matrix. In short: Admin manages users/departments/doctors/schedules/bills/analytics; Doctor manages own schedule and prescriptions; Receptionist manages operational bookings/queue/bills; Patient books and views own records.

## Architecture diagram
```mermaid
flowchart LR
  Browser -->|same-origin /api/v1| Next[Next.js App Router]
  Next --> Services[Server modules]
  Services --> Mongo[(MongoDB replica set)]
  Services --> AI[OpenRouter via AI Gateway]
```

## Database
MongoDB replica set. Collections include users, departments, doctors, patients, schedules, slots, appointments, queues, prescriptions, bills, payments, medical intakes/documents, consultation records, Zoom meetings, follow-ups, audit logs, AI runs/quotas, and sessions. See `docs/PROJECT_ARCHITECTURE.md` and `docs/CareFlow_Project_Architecture.md` §9.

## Setup
1. `npm install`
2. Copy `apps/web/.env.local.example` → `apps/web/.env.local`; set `MONGODB_URI` (replica set/Atlas), `JWT_ACCESS_SECRET` (≥32 chars).
3. MongoDB must run as a replica set for transactions.
4. `npm run dev` → http://localhost:3000
5. Health: `GET /api/health/ready`.

## Environment configuration
All server-side. Key vars: `MONGODB_URI`, `MONGODB_DB`, `JWT_ACCESS_SECRET`, `APP_ORIGIN`, `AI_AGENTS_ENABLED` (default false), `AI_PROVIDER`, `AI_MODEL`, `OPENROUTER_API_KEY`, `AI_PER_USER_DAILY_LIMIT`, `AI_GLOBAL_DAILY_LIMIT`, `SEED_ADMIN_*`, `DEMO_SEED_*`. See `.env.example` and [the deployment guide](docs/DEPLOYMENT_GUIDE.md) for production HTTPS, Secure cookies, trusted-proxy/rate-limit requirements, and durable private medical storage.

## Admin bootstrap
Set `SEED_ADMIN_NAME/EMAIL/PASSWORD`, run `npm run seed:admin`. No public admin registration endpoint.

## Synthetic demo seed
Set `DEMO_SEED_ENABLED=true` and `DEMO_SEED_PASSWORD` (≥12 chars), run `npm run seed:demo` for the minimal seed or `npm run seed:demo-rich` for the full demo (5 departments, 4 doctors, 5 patients, ~35 appointments across queue statuses, bills and prescriptions). Both create accounts (shared password from env):
- admin.demo@example.test
- doctor.demo@example.test
- doctor2.demo@example.test
- doctor3.demo@example.test
- doctor4.demo@example.test
- receptionist.demo@example.test
- patient.demo@example.test
- patient2.demo@example.test
- patient3.demo@example.test
- patient4.demo@example.test
Never commit the password. Remove it after seeding. The rich seeder is idempotent (resets and rebuilds demo data).

## npm scripts
Root: `dev`, `build`, `typecheck`, `test`, `test:integration`, `seed:admin`, `check:syntax`. Web: also `start`, `seed:demo`.

## API endpoint summary
Base path `/api/v1`. Routes cover authentication, users, departments, doctors, patients, schedules/blocked times/slots, appointments, queues, prescriptions, bills, payment callbacks/IPN, Medical Intake documents/review, Zoom consultations, follow-ups, consultation history, analytics, and all three agent endpoints. Health: `/api/health/live`, `/api/health/ready`. See `docs/API_DOCUMENTATION.md`.

## Appointment booking and double-booking prevention
Slot documents in `doctorSlots` with unique `{doctorId, startsAt}`. Appointments have unique partial index on `slotId` where `isActiveBooking:true`. Booking uses a MongoDB transaction with conditional `findOneAndUpdate` reserving an AVAILABLE slot; concurrent conflicts return 409. See `docs/PROJECT_ARCHITECTURE.md` §6.

## Workflows
Queue: check-in → WAITING → CALLED → IN_CONSULTATION → COMPLETED/NO_SHOW. Prescriptions are doctor-owned and finalized records are protected. Bills use backend-calculated totals. Analytics use database queries. EJP agents are read-only explainers; Patient AI Medical Intake saves require explicit confirmation and remain in the authenticated CareFlow workflow.

## EJP-14 AI Gateway
Server-side only, OpenRouter integration disabled by default (`AI_AGENTS_ENABLED=false`), Zod-validated JSON, evidence-ID allowlist, atomic per-user/global quota in MongoDB, bounded TTL cache, deterministic fallback, and hashed run metadata. EJP agents are Appointment Navigation and Reception Queue Brief. Patient AI (35A–35E) has a separate strict provider boundary: no raw patient message, symptoms, health history, prescriptions, uploaded contents, PII, or appointment identifiers are sent externally. The R4 synthetic provider smoke request returned the configured fallback after a provider error; no successful live response was confirmed. No real patient information was sent.

## Testing
- `npm run typecheck` — TypeScript.
- `npm test` — **153 passed, 0 failed** in the final quality-gate run; includes `tests/unit`.
- `npm run test:integration` — DB-backed suite; **not run in R4** because the available MongoDB instance and its existing data are not positively confirmed disposable. The suite calls `dropDatabase()`.
- `npm run check:syntax` — **254 files checked, 0 syntax diagnostics** in R4.
- `npm run build` — production build.
- `npm run typecheck` — passed in R4.
- Browser E2E — no automated E2E command/configuration is present; prior manual browser notes are not a current R4 run.
- R4 production build passed with no Turbopack filesystem-tracing warnings after marking private runtime storage paths as intentionally external to the deployment bundle.

## Deployment
See `docs/DEPLOYMENT_GUIDE.md`. Requires MongoDB replica set/Atlas, env vars, HTTPS, index creation, synthetic seed only, AI disabled until configured.

## Known limitations
- AI optional; disabled by default.
- Forgot password returns 501 until delivery configured (honest error, never a fake email-sent success).
- No Live payment processing. SSLCommerz integration remains Sandbox-only; no Sandbox credentials were present for a real smoke test in R4.
- Appointment cancellation is staff-operated (Admin/Receptionist); patients ask the front desk.
- Zoom integration is implemented but no external Zoom smoke test was performed; available credentials were not confirmed as test credentials.
- Pharmacy, laboratory, and insurance modules are not implemented in the current scope.
- DB-backed regression workflows and deployment storage durability remain unverified; see `docs/DEPLOYMENT_GUIDE.md`.
- No screenshots/links fabricated; deployment not claimed without evidence.