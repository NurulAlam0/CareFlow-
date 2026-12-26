# CareFlow — Hospital Appointment Management System

This repository is the initial implementation workspace based on the CareFlow architecture. It is a **single Next.js App Router modular monolith** (TypeScript): the UI and the JSON API are one deployable application, with API endpoints implemented as Route Handlers under `apps/web/src/app/api` and shared server code in `apps/web/src/server`. There is no separate backend server and no cross-origin traffic — the browser calls same-origin `/api/v1/...` paths.

## Implemented in this starter

- Next.js App Router application with CareFlow visual tokens and Tailwind CSS.
- Public Patient registration and login screens.
- Patient-only public registration (the server assigns `role: patient`).
- JWT access token + rotating, HttpOnly refresh cookie session foundation (refresh cookie scoped to `/api/v1/auth`).
- Server-side authentication, role checks, account-status checks, origin/CSRF checks, and fixed-window rate limiting on auth endpoints.
- MongoDB/Mongoose connection and core models: User, PatientProfile, Session, Department, DoctorProfile, AuditLog.
- Admin-only Department CRUD with audit logging and duplicate-slug protection committed in one MongoDB transaction, plus a starter Admin Departments UI.
- Zod request validation with structured 422 error envelopes and safe, redacted error responses.
- Protected role portal shells for Admin, Doctor, Receptionist, and Patient.
- One-time Admin bootstrap script; no public Admin registration.
- Security headers (the former `helmet` set) applied to every response in `next.config.ts`.

## Not implemented yet

Appointment scheduling/slot generation, atomic booking, queue/Socket.IO events, prescriptions, billing/payment ledger, analytics, notification delivery, and AI agents remain upcoming milestones. The Forgot Password page is present as a UI placeholder; `POST /api/v1/auth/forgot-password` honestly answers `501 PASSWORD_RESET_NOT_CONFIGURED` until a delivery provider is configured. Do not use this starter with real patient information until security review, integration tests, and deployment hardening are complete.

## Requirements

- Node.js 22 LTS or later compatible with Next.js 16.
- MongoDB running as a **replica set** for transaction-backed registration/booking work, or MongoDB Atlas.
- npm 10+.

Next.js 16.5, React 19, Mongoose 9, Zod 4 and Tailwind CSS 4 are used. See the architecture document for the full application decisions.

## Setup

1. Copy `apps/web/.env.local.example` to `apps/web/.env.local`.
2. Set `MONGODB_URI` to your MongoDB replica-set/Atlas connection string.
3. Set `JWT_ACCESS_SECRET` to a cryptographically random secret of at least 32 characters.
4. Install dependencies from the repository root:

   ```bash
   npm install
   ```

5. Start the application:

   ```bash
   npm run dev
   ```

6. Open `http://localhost:3000/auth/login`. API health: `http://localhost:3000/api/health/ready` (the pre-migration `/health/ready` path is kept as an alias).
7. Run starter checks with `npm run check:syntax`, `npm run typecheck`, `npm test`, and `npm run test:integration` after dependencies are installed.

## Environment files

- `apps/web/.env.local` — copy from `apps/web/.env.local.example`. Every value is consumed by server-side Route Handlers only. Never place secrets in `NEXT_PUBLIC_*` variables; no server secret is exposed to the browser bundle.

## Create the first Admin

Set `SEED_ADMIN_NAME`, `SEED_ADMIN_EMAIL`, and `SEED_ADMIN_PASSWORD` in `apps/web/.env.local`, then run:

```bash
npm run seed:admin
```

The script fails when required credentials are missing, enforces a long password, and does not create a public Admin-registration endpoint. Remove the seed password from the environment after the one-time bootstrap.

## Endpoints

- `GET /api/health/live` (alias: `/health/live`)
- `GET /api/health/ready` (alias: `/health/ready`)
- `POST /api/v1/auth/register` (Patient only)
- `POST /api/v1/auth/login`
- `POST /api/v1/auth/refresh`
- `POST /api/v1/auth/logout`
- `GET /api/v1/auth/me`
- `POST /api/v1/auth/forgot-password` (explicit `501 PASSWORD_RESET_NOT_CONFIGURED` until delivery is configured)
- `GET /api/v1/departments` (active public list; Admin can request inactive records)
- `POST /api/v1/departments` (Admin)
- `PATCH /api/v1/departments/:id` (Admin)
- `GET /api/v1/users` (Admin; paginated staff list with search, role and status filters)
- `POST /api/v1/users` (Admin; invites a Doctor or Receptionist — account starts `invited`, single-use SHA-256-hashed expiring token, development-only token preview)
- `GET /api/v1/users/:id` (Admin; safe user details)
- `PATCH /api/v1/users/:id` (Admin; suspend/reactivate — `active` ↔ `suspended` only, revokes sessions on suspend, protects the last active admin)
- `POST /api/v1/auth/accept-invitation` (redeems a single-use invitation token and sets the password)
- `GET /api/v1/doctors` (listing by policy: non-admin/anonymous callers see only available doctors — active profile, active linked user, active department; Admin can pass `includeInactive=true`; search, `departmentId` and pagination filters)
- `POST /api/v1/doctors` (Admin; links a doctor profile to an existing `doctor` user — unique profile per user, validated department and consultation fee)
- `GET /api/v1/doctors/:id` (same visibility policy as the listing; `404` for profiles not available to the caller)
- `PATCH /api/v1/doctors/:id` (Admin; profile fields and activate/deactivate — the user link and `doctorCode` cannot be rewritten)
- `GET /api/v1/patients/me` (authenticated patient views their own account and profile — identity resolved from the server session, never from client input)
- `PATCH /api/v1/patients/me` (authenticated patient updates their own permitted profile fields — strict schema, `patientNumber`/`userId`/`role`/`status` are never writable)
- `GET /api/v1/doctors/:id/schedules` (weekly schedule read by the doctor-profile visibility policy — Admin sees every row, others only active schedules of available doctors)
- `POST /api/v1/doctors/:id/schedules` (Admin may schedule any doctor, a Doctor only their own profile; weekday/`HH:mm` times/slot duration/breaks validated, one ACTIVE schedule per doctor+weekday → 409; Patients/Receptionists → 403)
- `PATCH /api/v1/schedules/:id` (same writers; partial strict update — `doctorId` is never writable, activating checks profile availability and the one-active-per-day rule; audit `schedule.created`/`schedule.updated`)
- `GET /api/v1/doctors/:id/blocked-times` (schedule exceptions read by the doctor-profile visibility policy — Admin sees every period, others only those of available doctors)
- `POST /api/v1/doctors/:id/blocked-times` (Admin any doctor, a Doctor only their own profile; `leave`/`unavailable` type, required reason, full hospital-local day or explicit range, `startsAt < endsAt`; Patients/Receptionists → 403; audit `scheduleException.created`)
- `PATCH /api/v1/blocked-times/:id` (same writers; partial strict update — `doctorId` is never writable, time fields must form a complete range or full-day block; audit `scheduleException.updated` with `changedFields`)
- `DELETE /api/v1/blocked-times/:id` (same writers; audited with a copy of the removed period; audit `scheduleException.deleted`)
- `POST /api/v1/doctors/:id/slots/generate` (Admin any doctor, a Doctor only their own profile, other roles → 403; body `{ fromDate, toDate }` as hospital-local `YYYY-MM-DD`, ≤31 days, ordered; materializes `doctorSlots` from active weekly schedules — `slotMinutes` chunks inside working hours only, minus breaks and overlapping ScheduleExceptions; idempotent via `$setOnInsert` upserts on the unique `{ doctorId, startsAt }` index (BOOKED slots never reset or touched), stale unbooked slots reconciled away; returns `{ generation: { generated, existing, blocked, removed } }`; audit `slots.generated`)
- `GET /api/v1/slots?doctorId=<id>&date=YYYY-MM-DD` (any authenticated caller — 401 anonymous; strict `doctorId`/hospital-date query → 400, unknown doctor → 404; read-only: returns chronological `{ date, doctor, items }` with only `AVAILABLE` + unreserved slots inside the hospital-local day (Asia/Dhaka boundaries, UTC BSON queries), excludes past slots, requires an active profile/linked account/department (otherwise `items: []`), and re-filters against the CURRENT schedules, breaks and ScheduleExceptions so stale AVAILABLE rows are hidden; never generates or mutates anything; safe doctor details only — no email/role/status/appointment data)

All API responses use `{ success, data, meta }` or `{ success, error, meta }` envelopes.

## Project structure

```
apps/web/
  src/app/          Pages (29 screens) + API Route Handlers (app/api/**)
  src/server/       Server-only modules: config, http, security, auth, validation, modules/**
  src/lib/          Browser-side API client (same-origin /api/v1)
  scripts/          One-time admin seed
  tests/            node:test unit suites + Mongo-backed integration suite
```

## Development checks

- `npm run check:syntax` — TypeScript/TSX syntax scan only; it is not a type-check.
- `npm run typecheck` — TypeScript compiler check.
- `npm test` — unit tests (validation schemas, rate limiter, origin check, token hashing, response envelopes).
- `npm run test:integration` — boots the real Next.js server against a local replica-set MongoDB and exercises health, registration/login/refresh/logout, session rotation and revocation, RBAC, department CRUD, audit logging, rate limiting, origin rejection, index integrity, Admin staff invitations/user management, doctor profile management, patient self-profile management, weekly doctor schedule management, schedule exceptions/blocked times, automatic slot generation, and available slot browsing (117 tests).
- `npm run build` — production build.

## First milestone acceptance checks

- Patient registration creates a User and PatientProfile in one MongoDB transaction.
- Public registration cannot choose a staff role.
- Login rejects inactive/suspended accounts.
- Refresh token is stored only as a SHA-256 hash and rotated on refresh.
- Protected API routes load the current user from MongoDB and check role server-side.
- Only Admin can create/update departments.
- Only Admin can list users and invite Doctor/Receptionist accounts; invited accounts start `invited` and become `active` only through single-use invitation acceptance.
- Suspend/reactivate only moves accounts between `active` and `suspended`, revokes sessions on suspend, and protects the last active admin.
- Doctor profiles are Admin-only, linked to exactly one `doctor` user (unique profile), and disappear from patient-facing listings when the profile is inactive, the linked user is not active, or no referenced department is active.
- Patients read and edit only their own profile through `/api/v1/patients/me`; identity comes from the access token, the strict schema rejects protected fields (`patientNumber`, `userId`, `role`, `status`), and no endpoint exists for editing another patient's profile.
- Weekly schedules are Admin-managed for any doctor and self-managed by a doctor for their own profile only (`HH:mm` recurring times, positive slot duration, breaks inside working hours); at most one ACTIVE schedule exists per doctor+weekday (partial unique index + 409), and inactive doctor profiles cannot receive schedules.
- Schedule exceptions (leave/blocked times) follow the same ownership rules; timestamps are stored as UTC BSON Dates and interpreted/displayed only through the hospital timezone configuration (`Asia/Dhaka`, `src/lib/hospital-timezone.ts`) — never the server's or browser's local zone. Exceptions are availability data for later slot generation; no endpoint yet claims a blocked period is unbookable.
- Slot generation materializes `doctorSlots` from schedules/exceptions only — it never touches an existing slot's status or `appointmentId`, so a BOOKED slot cannot be reset and stale reconciliation only removes AVAILABLE slots with no appointment.
- Available-slot browsing (`GET /api/v1/slots` + `/patient/book-appointment`) is read-only: it filters existing generated slots (AVAILABLE, unreserved, not past, clear of the current schedules/breaks/exceptions) and never generates or reserves anything. The page lets a patient pick a department → doctor → date → slot and review it, but performs no booking: generated AVAILABLE data must not be presented as a booking guarantee until the atomic booking flow exists.
- Duplicate email/phone and department slug conflicts return controlled conflict errors.

## Architecture and next build order

Follow `docs/IMPLEMENTATION_STATUS.md` and the supplied `CAREFLOW_ARCHITECTURE` document. Keep the prescribed order: auth/master data → schedules/slots → atomic booking → queue → prescriptions/billing → analytics → AI agents → final QA. Booking must use a MongoDB transaction and atomic conditional slot reservation; availability reads alone do not guarantee a reservation.

## Important

This code is a development foundation, not a production-ready hospital system. Before real deployment, add complete test coverage, CSRF hardening appropriate to the final cookie topology, email verification/password-reset delivery, audit coverage for all sensitive actions, secure upload storage, observability, backup/restore drills, and a penetration/security review. Never use real patient information in demo seed data.
