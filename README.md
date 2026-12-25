# CareFlow — Hospital Appointment Management System

This repository is the initial implementation workspace based on the CareFlow architecture. It is a **modular monolith** with a Next.js web app and an Express API backed by MongoDB/Mongoose.

## Implemented in this starter

- Next.js App Router application with CareFlow visual tokens.
- Public Patient registration and login screens.
- Patient-only public registration (the server assigns `role: patient`).
- JWT access token + rotating, HttpOnly refresh cookie session foundation.
- Server-side authentication, role checks, and account-status checks.
- MongoDB connection and core Mongoose models: User, PatientProfile, Session, Department, DoctorProfile, AuditLog.
- Admin-only Department CRUD API and a starter Admin Departments UI.
- Protected role portal shells for Admin, Doctor, Receptionist, and Patient.
- One-time Admin bootstrap script; no public Admin registration.

## Not implemented yet

Appointment scheduling/slot generation, atomic booking, queue/Socket.IO events, prescriptions, billing/payment ledger, analytics, notification delivery, and AI agents remain upcoming milestones. The Forgot Password page is present as a UI placeholder; reset-token delivery/email integration is not active yet. Do not use this starter with real patient information until security review, integration tests, and deployment hardening are complete.

## Requirements

- Node.js 22 LTS or later compatible with Next.js 16.
- MongoDB running as a **replica set** for transaction-backed registration/booking work, or MongoDB Atlas.
- npm 10+.

Next.js is pinned to the current 16.5 maintenance line in the generated package manifest; Mongoose 9 and Express 5 are used. See the architecture document for the full application decisions.

## Setup

1. Copy `apps/api/.env.example` to `apps/api/.env` and `apps/web/.env.local.example` to `apps/web/.env.local`.
2. Set `MONGODB_URI` to your MongoDB replica-set/Atlas connection string.
3. Set `JWT_ACCESS_SECRET` to a cryptographically random secret of at least 32 characters.
4. Install dependencies from the repository root:

   ```bash
   npm install
   ```

5. Start API and web in separate terminals:

   ```bash
   npm run dev:api
   npm run dev:web
   ```

   Or start both with `npm run dev`.

6. Open `http://localhost:3000/auth/login`. API health: `http://localhost:5000/health/ready`.
7. Run starter checks with `npm run check:syntax`, `npm run typecheck`, and `npm run test:api` after dependencies are installed.

## Environment files

- `apps/api/.env` — copy from root `.env.example`; keep secrets here only.
- `apps/web/.env.local` — contains only `NEXT_PUBLIC_API_BASE_URL` and optional public settings. Never place secrets in `NEXT_PUBLIC_*` variables.

## Create the first Admin

Set `SEED_ADMIN_NAME`, `SEED_ADMIN_EMAIL`, and `SEED_ADMIN_PASSWORD` in `apps/api/.env`, then run:

```bash
npm run seed:admin
```

The script fails when required credentials are missing, enforces a long password, and does not create a public Admin-registration endpoint. Remove the seed password from the environment after the one-time bootstrap.

## Starter endpoints

- `GET /health/live`
- `GET /health/ready`
- `POST /api/v1/auth/register` (Patient only)
- `POST /api/v1/auth/login`
- `POST /api/v1/auth/refresh`
- `POST /api/v1/auth/logout`
- `GET /api/v1/auth/me`
- `GET /api/v1/departments` (active public list; Admin can request inactive records)
- `POST /api/v1/departments` (Admin)
- `PATCH /api/v1/departments/:id` (Admin)

All API responses use `{ success, data, meta }` or `{ success, error, meta }` envelopes.

## Development checks

- `npm run check:syntax` — TypeScript/TSX syntax scan only; it is not a type-check.
- `npm run typecheck` — TypeScript compiler checks for both apps.
- `npm run test:api` — API unit tests.
- `npm run build:api` and `npm run build:web` — production builds.

## First milestone acceptance checks

- Patient registration creates a User and PatientProfile in one MongoDB transaction.
- Public registration cannot choose a staff role.
- Login rejects inactive/suspended accounts.
- Refresh token is stored only as a SHA-256 hash and rotated on refresh.
- Protected API routes load the current user from MongoDB and check role server-side.
- Only Admin can create/update departments.
- Duplicate email/phone and department slug conflicts return controlled conflict errors.

## Architecture and next build order

Follow `docs/IMPLEMENTATION_STATUS.md` and the supplied `CAREFLOW_ARCHITECTURE` document. Keep the prescribed order: auth/master data → schedules/slots → atomic booking → queue → prescriptions/billing → analytics → AI agents → final QA. Booking must use a MongoDB transaction and atomic conditional slot reservation; availability reads alone do not guarantee a reservation.

## Important

This code is a development foundation, not a production-ready hospital system. Before real deployment, add complete test coverage, CSRF hardening appropriate to the final cookie topology, email verification/password-reset delivery, audit coverage for all sensitive actions, secure upload storage, observability, backup/restore drills, and a penetration/security review. Never use real patient information in demo seed data.
