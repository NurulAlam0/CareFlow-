# CareFlow Implementation Status

## Current delivery — Foundation / M0 + starter M1 (Phase 0: single-app migration complete; Admin staff invitations, user management, doctor profiles, patient self-profile, weekly doctor schedules, schedule exceptions and automatic slot generation delivered)

| Area | Status | Notes |
|---|---|---|
| Workspace structure | Implemented | Single `apps/web` npm workspace — Next.js App Router modular monolith; the separate Express API (`apps/api`) was migrated into Route Handlers and removed |
| API bootstrap | Implemented | Next.js Route Handlers with a shared `src/server` layer: request IDs, `{ success, data, meta }` / `{ success, error, meta }` envelopes, safe error mapping, security headers in `next.config.ts` |
| MongoDB connection | Implemented | Mongoose connection helper; replica-set URI expected for transactions |
| Core identity models | Implemented | User, PatientProfile, Session |
| Master data models | Implemented | Department, DoctorProfile, DoctorSchedule, ScheduleException, DoctorSlot |
| Authentication | Starter implemented | Patient registration, login, access token, rotating HttpOnly refresh cookie (path `/api/v1/auth`, SHA-256-hashed storage, revocation), logout, `/me`; password-reset delivery and refresh-token reuse-family detection remain pending |
| RBAC | Implemented for starter routes | Server-side `authenticate` + `authorize` role checks; account-status checks on login/refresh |
| Request security | Implemented | Origin/CSRF check, Zod validation (422 envelope), fixed-window rate limiting (20/15 min on auth routes), log redaction, no secrets in `NEXT_PUBLIC_*` |
| Department CRUD | Implemented | Public active read; Admin create/update/list; department changes and audit events commit in one transaction; duplicate slug → 409 |
| Admin seed | Implemented | One-time env-driven seed in `apps/web/scripts`, no public Admin registration |
| Unit tests | Implemented and passing | 21 unit tests (`npm test`): validation, rate limiter, origin check, token hashing, response envelopes, references |
| Integration tests | Implemented and passing | 107 tests (`npm run test:integration`): real Next.js server + MongoDB replica set covering health, auth flows, refresh rotation/revocation, RBAC, department CRUD, audit logging, rate limiting, origin rejection, unique indexes, staff invitations (hashed/expiring/single-use tokens, concurrent acceptance), user management (status transitions, session revocation, last-admin protection), doctor profile management (RBAC, duplicate prevention, availability policy, audit), patient self-profile management (session-scoped identity, strict field validation, protected fields, audit), weekly schedule management (role/ownership rules, time and break validation, one-active-per-day rule, audit), schedule exceptions (ownership rules, full-day/custom ranges, hospital-timezone UTC storage, validation, audit) and slot generation (permissions, weekday/duration/break/exception rules, UTC conversion, idempotency, booked-slot preservation, stale reconciliation, range limits, unique index) |
| Initial UI | Implemented | Login, Patient registration, Forgot Password placeholder, role portal shells, Admin Department page, Admin Users page (`/admin/users`), Admin Doctors page (`/admin/doctors`), Patient Profile page (`/patient/profile`), Admin Schedules page (`/admin/schedules`), Doctor self-schedule page (`/doctor/schedule`) — both schedule pages manage weekly schedules and leave/blocked times |
| Tailwind CSS | Implemented | Tailwind v4 via `@tailwindcss/postcss`; existing visual tokens preserved |
| Password reset email | Pending | UI only; endpoint honestly returns `501 PASSWORD_RESET_NOT_CONFIGURED` |
| Staff invitation | Implemented | Admin-only `POST /api/v1/users` invites Doctor/Receptionist accounts (state `invited`, single-use 24h token stored only as SHA-256 hash, development-only raw-token preview), `POST /api/v1/auth/accept-invitation` activates the account; no public Admin/staff registration |
| User management | Implemented | `GET /api/v1/users` (search/role/status filters, pagination), `GET/PATCH /api/v1/users/:id` — suspend/reactivate only between `active` and `suspended`, session revocation on suspend (reactivation does not restore sessions), self-suspension and role escalation rejected, last active Admin protected; `/admin/users` UI |
| Doctor profile management | Implemented | `GET/POST /api/v1/doctors`, `GET/PATCH /api/v1/doctors/:id` — Admin create/update linked to a unique `doctor` user, department and consultation-fee validation, activate/deactivate, `doctorCode` generated via `createReference('DOC')`; patient-facing listing/detail show only available doctors (active profile + active linked user + active department); audit `doctor.created`/`doctor.updated`; `/admin/doctors` UI |
| Doctor CRUD UI/API | Implemented | Admin profile CRUD on top of the existing `DoctorProfile` model (link, department, specialization, qualifications, fee, bio, active status) and the `/admin/doctors` UI |
| Patient profile management | Implemented | `GET/PATCH /api/v1/patients/me` — the authenticated patient reads and updates their own `PatientProfile` fields (date of birth, gender, blood group, address, emergency contact); identity resolved from the access token only, strict Zod schema rejects `patientNumber`/`userId`/`role`/`status` and unknown keys, registration-created data preserved, audit `patient.profile.updated`; `/patient/profile` UI with account display + edit form |
| Weekly schedule management | Implemented | `GET/POST /api/v1/doctors/:id/schedules`, `PATCH /api/v1/schedules/:id` — Admin manages any doctor, a Doctor only their own profile (server-side ownership), Patients/Receptionists read-only; `weekday` 0-6, `HH:mm` times, 5-240 min slots, breaks validated inside working hours and non-overlapping; one ACTIVE schedule per doctor+weekday (partial unique index, duplicate → 409); inactive doctor profiles rejected; audit `schedule.created`/`schedule.updated`; `/admin/schedules` and `/doctor/schedule` UI |
| Schedule exceptions (blocked times) | Implemented | `GET/POST /api/v1/doctors/:id/blocked-times`, `PATCH/DELETE /api/v1/blocked-times/:id` — Admin manages any doctor, a Doctor only their own profile, Patients/Receptionists read availability only; `leave`/`unavailable` types, required reason, full hospital-local day or explicit range with `startsAt < endsAt`; timestamps stored as UTC BSON Dates and converted only via the hospital timezone configuration (`Asia/Dhaka`); inactive doctor profiles rejected; audit `scheduleException.created`/`.updated`/`.deleted`; leave/blocked-times UI (list, add, edit, confirm-remove) on both schedule pages. Availability data for slot generation — no booking claims yet |
| Slot generation | Implemented | `POST /api/v1/doctors/:id/slots/generate` — Admin any doctor, a Doctor only their own profile (server-side ownership), other roles 403; `{ fromDate, toDate }` hospital-local `YYYY-MM-DD`, ordered, ≤31 days; splits active weekly schedules into `slotMinutes` chunks inside working hours only (whole slots, no remainder past `endTime`), skips breaks and overlapping ScheduleExceptions, weekday/date logic in hospital timezone with UTC BSON storage; idempotent `$setOnInsert` upserts on unique `{ doctorId, startsAt }` (`uniq_doctor_slot_start`) — BOOKED slots and `appointmentId` never touched, stale AVAILABLE slots reconciled (deleted) when schedules/exceptions change, booked/appointment-linked slots never deleted; returns `generated`/`existing`/`blocked`/`removed`; audit `slots.generated` |
| Schedules / exceptions | Implemented | Weekly recurring schedules, schedule exceptions/blocked times and slot generation implemented (model, APIs, Admin + Doctor UI); available-slot browsing and booking remain |
| Slot materialization | Implemented | Automatic generation from schedules/breaks/exceptions with idempotent upserts; available-slot browsing API/UI and booking remain |
| Booking transaction + race test | Pending | Critical checkpoint before feature completion |
| Queue + Socket.IO | Pending | After booking checkpoint |
| Prescriptions | Pending | After queue workflow |
| Invoices / payment ledger | Pending | Initial release: cash/manual payment; no gateway |
| Analytics | Pending | Backend aggregates must be authoritative |
| AI agents | Pending | Add only after deterministic workflows work |

## Validation status

Run from the repository root after `npm install` (requires the local MongoDB replica set for the integration suite):

| Check | Command | Result |
|---|---|---|
| Syntax scan | `npm run check:syntax` | 116 files, 0 diagnostics |
| Type check | `npm run typecheck` | Pass (0 errors) |
| Unit tests | `npm test` | 21/21 pass |
| Integration tests | `npm run test:integration` | 107/107 pass (real Next.js server + MongoDB) |
| Production build | `npm run build` | Pass |

Baseline notes, recorded before the migration (commits `12bbc53`, `9bb7fbd`): the pre-migration Express workspace installed cleanly and its 4 API unit tests passed, but its `typecheck`/`build:api` failed with **24 pre-existing errors** (Mongoose 9 model union types, zod `flatten` typing, `pino-http` import). Those errors were not carried into the migrated app; the current web workspace type-checks clean. All failures encountered during the migration were test-harness defects and were fixed — no test is skipped or ignored.

## Next task (M1 continuation)

1. ~~Implement Admin staff invitations and User management.~~ Done (this delivery).
2. ~~Implement Doctor Profile create/update/list and safe account linking.~~ Done (this delivery).
3. ~~Implement Patient profile update.~~ Done (this delivery); patient verification workflow still to come.
4. ~~Implement weekly doctor schedule management.~~ Done; ~~schedule exceptions and blocked times.~~ Done; ~~automatic slot generation.~~ Done (this delivery); available-slot browsing and atomic booking still to come.
5. Complete forgot/reset password delivery using a configured email provider.
6. Add refresh-token reuse-family detection (currently rotation + revocation only).
