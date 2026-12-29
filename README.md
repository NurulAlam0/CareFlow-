# CareFlow — Hospital Appointment Management System

CareFlow is a single Next.js App Router modular monolith (TypeScript) for managing hospital departments, doctors, schedules, appointments, queues, prescriptions, bills, analytics, and two bounded AI agents. UI and JSON API ship in one deployable app; API routes live under `apps/web/src/app/api` and server code under `apps/web/src/server`. There is no separate backend and no cross-origin traffic.

## Features
- Role-based auth (Admin, Doctor, Receptionist, Patient) with JWT access tokens + rotating HttpOnly refresh cookies.
- **Free booking policy**: booking an appointment is always free — no payment step in the flow; consultation fees, if applicable, are paid at the hospital after the visit (exact copy shown on the home page and booking interfaces).
- Admin-managed departments, doctor profiles, weekly schedules, blocked times, slot generation.
- Atomic appointment booking with MongoDB transactions and unique indexes to prevent double-booking; staff cancellation releases the slot transactionally and is audited.
- Live serial queue (check-in, call next, status transitions) plus the patient's own queue view (`/patient/queue`: serial, now serving, waiting ahead).
- Receptionist book-for-existing-patient flow with patient search and real slot availability.
- Prescriptions and bills with backend-calculated totals and formatted BDT money views.
- Role-scoped analytics dashboards.
- Staff patient directory (`GET /api/v1/patients`, Admin + Receptionist only) and doctor self-profile (`GET /api/v1/doctors/me`).
- EJP-14 AI Gateway with Appointment Navigation and Reception Queue Brief agents (AI disabled by default, deterministic fallback, read-only agents).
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
Single MongoDB database `careflow`. Collections: users, departments, doctors, patients, doctorSchedules, scheduleExceptions, doctorSlots, appointments, queueCounters, prescriptions, bills, auditLogs, aiAgentRuns, sessions. See `docs/PROJECT_ARCHITECTURE.md` §9.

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
Base path `/api/v1`. Routes: auth, departments, users, doctors (+ `GET /doctors/me`), patients (staff directory `GET /patients`, self `GET/PATCH /patients/me`), schedules, blocked-times, slots, appointments (+ `PATCH /appointments/:id` staff cancellation, +prescription, +bill), queue (+ `GET /queue/me` patient view), prescriptions, bills (+payment), analytics (admin/doctor/reception), agents (appointment-navigation, reception-queue-brief). Health: `/api/health/live`, `/api/health/ready`. See `docs/API_DOCUMENTATION.md`.

## Appointment booking and double-booking prevention
Slot documents in `doctorSlots` with unique `{doctorId, startsAt}`. Appointments have unique partial index on `slotId` where `isActiveBooking:true`. Booking uses a MongoDB transaction with conditional `findOneAndUpdate` reserving an AVAILABLE slot; concurrent conflicts return 409. See `docs/PROJECT_ARCHITECTURE.md` §6.

## Workflows
Queue: check-in → WAITING → CALLED → IN_CONSULTATION → COMPLETED/NO_SHOW. Prescriptions created by assigned doctor only. Bills created by admin/receptionist with backend-calculated totals. Analytics from DB queries. AI agents are read-only explainers with evidence IDs and fallback.

## EJP-14 AI Gateway
Server-side only, OpenRouter, disabled by default (`AI_AGENTS_ENABLED=false`), Zod-validated JSON, evidence-ID allowlist, atomic per-user/global quota in MongoDB, bounded TTL cache, deterministic fallback, SHA-256 input hashing, run metadata without raw patient data. Agents: Appointment Navigation (patient booking page) and Reception Queue Brief (receptionist dashboard). No medical data sent to provider.

## Testing
- `npm run typecheck` — TypeScript.
- `npm test` — 64 unit tests (validation, rate limit, origin, hashing, envelopes, AI gateway/agents).
- `npm run test:integration` — 131 Mongo-backed integration tests (requires replica set; boots a real Next.js server against `careflow_integration`).
- `npm run build` — production build.
- Browser E2E — four-role logins, booking/queue/prescription/billing workflows, persistence + refresh, unauthorized-access and responsive checks (390/768/1280/1440px) run against a seeded disposable database (`careflow_e2e`), never the dev/prod data.
Verified: typecheck PASS, unit tests 64/64 PASS, integration 131/131 PASS, build PASS.

## Deployment
See `docs/DEPLOYMENT_GUIDE.md`. Requires MongoDB replica set/Atlas, env vars, HTTPS, index creation, synthetic seed only, AI disabled until configured.

## Known limitations
- AI optional; disabled by default.
- Forgot password returns 501 until delivery configured (honest error, never a fake email-sent success).
- No online payment gateway — booking is free; fees are collected at the hospital.
- Appointment cancellation is staff-operated (Admin/Receptionist); patients ask the front desk.
- No video consult/pharmacy/lab/insurance modules.
- Integration test environment requires local replica-set MongoDB.
- No screenshots/links fabricated; deployment not claimed without evidence.