# CareFlow Implementation Status

## Current delivery — Prompt 31: full application completion (every screen wired to the API)

All 38 pages are implemented; no `ModulePlaceholder`, "Implementation pending" or "Coming
soon" screens remain. Every list/detail/form writes through `/api/v1` to MongoDB and
survives refresh. Booking is completely free (no payment step anywhere in the flow).

| Area | Status | Notes |
|---|---|---|
| Workspace structure | Implemented | Single `apps/web` npm workspace — Next.js App Router modular monolith |
| API bootstrap | Implemented | Route Handlers + shared `src/server` layer: request IDs, `{ success, data, meta }` / `{ success, error, meta }` envelopes, safe error mapping, security headers |
| MongoDB connection | Implemented | Mongoose connection helper; replica-set URI required for transactions |
| Core identity models | Implemented | User, PatientProfile, Session |
| Master data models | Implemented | Department, DoctorProfile, DoctorSchedule, ScheduleException, DoctorSlot |
| Authentication | Implemented | Patient registration, login, rotating HttpOnly refresh cookies, logout revocation, RBAC `authorize()` per route |
| Password reset email | Honest stub | UI + endpoint return `501 PASSWORD_RESET_NOT_CONFIGURED` — never fakes an email-sent success; wire a real delivery provider to enable |
| Staff invitation | Implemented | Admin-only `POST /api/v1/users`, single-use 24h SHA-256-hashed token, `POST /api/v1/auth/accept-invitation` |
| User management | Implemented | `/admin/users` — search/role/status filters, suspend/reactivate with session revocation, last-admin protection |
| Department CRUD | Implemented | `/admin/departments` — admin create/update/list, audit in transaction, duplicate slug 409 |
| Doctor profile management | Implemented | `/admin/doctors` — profile CRUD linked to `doctor` users, `doctorCode` generation, availability rules |
| Doctor self-service | Implemented | `/doctor/profile` (own profile via `GET /api/v1/doctors/me`), `/doctor/schedule` (weekly schedules + blocked times), `/doctor/queue` (auto-resolves own profile — no pasted IDs), `/doctor/appointments` (real list + filters + detail + prescription deep-link), `/doctor/patients` (derived from appointment history), `/doctor/prescriptions` (appointment picker + create + history) |
| Patient self-service | Implemented | `/patient/profile`, `/patient/book-appointment` (department → doctor → date → slots → **real booking with serial confirmation**), `/patient/appointments`, `/patient/queue` (`GET /api/v1/queue/me` — serial, now-serving, waiting-ahead, 5s refresh), `/patient/prescriptions`, `/patient/invoices` (formatted money, payment history), `/patient/dashboard` (live stats — no hardcoded numbers) |
| Receptionist workflows | Implemented | `/receptionist/dashboard`, `/receptionist/appointments` (list + filters + detail + cancel + **book-for-existing-patient flow** with patient search → department → doctor → date → slot → POST `/appointments`), `/receptionist/patients` (search + detail + book link), `/receptionist/queue` (doctor dropdown, check-in/call/status, 5s refresh), `/receptionist/billing` (shared billing workspace) |
| Admin operations | Implemented | `/admin/dashboard`, `/admin/analytics` (KPIs, status/department/doctor distributions, monthly trend, date filter), `/admin/appointments` (filters + detail + cancel), `/admin/queue`, `/admin/patients`, `/admin/prescriptions`, `/admin/billing`, `/admin/departments`, `/admin/doctors`, `/admin/users`, `/admin/schedules` |
| Staff patient directory | Implemented (Prompt 31) | `GET /api/v1/patients` — Admin + Receptionist only (403 otherwise), search across name/email/phone/patient number, paginated, safe fields only (no auth material) |
| Doctor self-profile endpoint | Implemented (Prompt 31) | `GET /api/v1/doctors/me` — Doctor role only; static segment wins over `/doctors/[id]`; identity from session |
| Patient queue endpoint | Implemented (Prompt 31) | `GET /api/v1/queue/me` — patient's own hospital-day queue with `waitingAhead` / `nowServing` computed against the whole doctor roster; excludes `CANCELLED`; 403 for staff |
| Staff appointment cancellation | Implemented (Prompt 31) | `PATCH /api/v1/appointments/:id` — Admin/Receptionist only, strict body `{ status: 'CANCELLED' }` (422 otherwise), ONE transaction: status flip + `isActiveBooking:false` + release of the future owned slot back to `AVAILABLE` + audit `appointment.cancelled`; 409 `INVALID_TRANSITION` on already-finished appointments |
| Appointment list filters | Implemented (Prompt 31) | Staff-only `patientId` / `doctorId` query filters (403 for other roles), ObjectId validation → 400 |
| Prescription list shaping | Implemented (Prompt 31) | Additive `patient` / `doctor` name objects alongside the raw id fields |
| Billing | Implemented | Backend-calculated totals; staff bill creation after consultation; manual payment recording; patient invoice view with formatted BDT amounts; `GET /api/v1/bills` now adds a safe linked-patient name for staff |
| Booking policy (§8) | Implemented | Booking is 100% free — no payment gateway, no advance fee, no payment step during booking. Exact copy shown on the home hero, "How it works", the patient booking page and the receptionist booking modal: "Book your appointment for free. Consultation fees, if applicable, are paid at the hospital after your visit." |
| Queue workflow | Implemented | check-in → WAITING → CALLED → IN_CONSULTATION → COMPLETED/NO_SHOW; receptionist + admin queue boards with live refresh |
| Prescriptions | Implemented | Doctor creates per appointment; patient + admin read views |
| Analytics | Implemented | Role-scoped aggregates (admin/doctor/reception) computed in the backend |
| AI agents | Implemented | EJP-14 gateway preserved: Appointment Navigation + Reception Queue Brief, OpenRouter, quota, TTL cache, evidence validation, audit metadata, deterministic fallback; disabled by default; no real patient health data sent to the provider; agents are read-only (never mutate bookings/queue/prescriptions/payments) |
| Unit tests | Implemented and passing | 64 unit tests (`npm test`) |
| Integration tests | Implemented and passing | 131 tests (`npm run test:integration`): real Next.js server + MongoDB replica set — health, auth flows, refresh rotation/revocation, RBAC, department CRUD, audit logging, rate limiting, origin rejection, unique indexes, staff invitations, user management, doctor/patient profile management, schedules, exceptions, slot generation, slot browsing, concurrent booking race, analytics, plus Prompt 31 coverage of the new endpoints (patients directory RBAC + search + no-secret shaping, `doctors/me` doctor-only, `queue/me` patient scoping + roster math, appointment cancellation RBAC + strict schema + slot release + audit + idempotency) |
| UI | Implemented | 38 pages across public/auth/admin/doctor/receptionist/patient — all API-backed; shared `BillingWorkspace` for admin + receptionist billing; responsive tables (`table-wrap` scrolls horizontally on mobile instead of hiding); role-correct portal shells everywhere; session-bootstrap fix in `api.ts` (first tokenless page request now awaits session restore instead of firing a console 401); `/admin/users` list now returns safe public user shapes (stable `id`, patient-number join, no `lastLoginAt`/`emailVerifiedAt`/credential fields — fixes the UsersPage React key warning and makes Suspend/Reactivate target real user ids); responsive fixes: `.hf-hide-sm` now uses `!important` (Sign In/Register/Book Appointment hide correctly below 640px) and `.search-input` gets `min-width:0` (date filters no longer overflow the toolbar at 390px) |
| Visual design | Preserved | CareFlow design system (`globals.css` tokens, panels, pills, modals) and homepage kept; only additive policy copy and a responsive table fix |

## Prompt 31.5 — Fixes found during browser E2E

Browser E2E (in-app browser against a seeded disposable `careflow_e2e` database) surfaced these defects, all fixed:

- **Session-bootstrap race (`src/lib/api.ts`)**: page components mounted before `AuthProvider` finished restoring the session, so their first API request fired tokenless → console 401s and a redirect to login on every authenticated page load. `apiRequest` now awaits a shared first session restore before the first non-auth request.
- **`GET /api/v1/users` unsafe shaping**: list returned raw lean docs (no `id`, leaking `lastLoginAt`/`emailVerifiedAt`, `key={u.id}` undefined). It now maps through `publicUser()` with a patient-number join; no credential/metadata fields are serialized.
- **Home header overflow at 390px**: `.hf-hide-sm` (Sign In / Register) was overridden by `.hf-btn` (later declaration, same specificity). Now `!important`; "Book Appointment" also hides on small screens (it moved to the mobile nav).
- **Toolbar date-filter overflow at 390px**: `.search-input` gained `min-width:0` / `box-sizing:border-box` so the date inputs shrink instead of pushing past the viewport.

Verified in the browser: home + admin/appointments have zero horizontal overflow at 390/768/1280/1440; admin pages show real Mongo data; four-role logins, free booking (patient, with serial confirmation), receptionist booking for an existing patient, admin cancel (transactional: status flip + slot release + audit), admin user suspend/reactivate/invite, queue call-next, bill payment recording (400 of 950 → PARTIALLY_PAID), doctor prescription create, patient registration, session restore, logout, unauthorized redirects (403 + role redirect), forgot-password honest 501, AI Queue Brief fallback — all with no console errors (except expected pre-auth probes).

## Validation status

Run from the repository root after `npm install` (requires the local MongoDB replica set for the integration suite):

| Check | Command | Result |
|---|---|---|
| Type check | `npm run typecheck` | Pass (0 errors) |
| Unit tests | `npm test` | 64/64 pass |
| Integration tests | `npm run test:integration` | 131/131 pass (real Next.js server + MongoDB replica set) |
| Production build | `npm run build` | Pass |
| Browser E2E | manual (in-app browser against a seeded disposable DB) | see final report |

## Known limitations

- Forgot-password returns an honest `501 PASSWORD_RESET_NOT_CONFIGURED` until a real
  email provider is configured (never a fake "email sent" success).
- No online payment gateway: booking is free and consultation fees are collected at the
  hospital (manual payment recording only).
- Appointment cancellation is staff-operated (Admin/Receptionist); patients request
  cancellation through the front desk rather than self-cancelling.
- AI agents are optional and disabled by default (`AI_AGENTS_ENABLED=false`).
- No video consult / pharmacy / lab / insurance modules.
