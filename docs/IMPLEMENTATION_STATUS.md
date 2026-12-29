# CareFlow Implementation Status

## Source inventory and final verification status

This file records implementation present in the repository; source presence is
not proof that database-backed, external-service, or deployment behavior has
been verified. R4 baseline verification and the final quality-gate follow-up
were performed on 2026-12-29; current test results and environment blockers
are listed below.

The route inventory contains 38 page files. R4 did not verify every page in a
browser; a source search found no generic placeholder pages, but that is not
proof that every workflow is connected. Slot reservation does not require
checkout; payable consultation and follow-up fees use separate payment flows.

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
| Admin operations | Implemented in source | `/admin/dashboard`, `/admin/analytics`, `/admin/appointments` (filters, detail, cancel, and safe payment-attempt status via the existing role-scoped endpoint), `/admin/queue`, `/admin/patients`, `/admin/prescriptions`, `/admin/billing`, `/admin/departments`, `/admin/doctors`, `/admin/users`, `/admin/schedules`; DB-backed behavior was not verified in the final gate |
| Staff patient directory | Implemented (Prompt 31) | `GET /api/v1/patients` — Admin + Receptionist only (403 otherwise), search across name/email/phone/patient number, paginated, safe fields only (no auth material) |
| Doctor self-profile endpoint | Implemented (Prompt 31) | `GET /api/v1/doctors/me` — Doctor role only; static segment wins over `/doctors/[id]`; identity from session |
| Patient queue endpoint | Implemented (Prompt 31) | `GET /api/v1/queue/me` — patient's own hospital-day queue with `waitingAhead` / `nowServing` computed against the whole doctor roster; excludes `CANCELLED`; 403 for staff |
| Staff appointment cancellation | Implemented (Prompt 31) | `PATCH /api/v1/appointments/:id` — Admin/Receptionist only, strict body `{ status: 'CANCELLED' }` (422 otherwise), ONE transaction: status flip + `isActiveBooking:false` + release of the future owned slot back to `AVAILABLE` + audit `appointment.cancelled`; 409 `INVALID_TRANSITION` on already-finished appointments |
| Appointment list filters | Implemented (Prompt 31) | Staff-only `patientId` / `doctorId` query filters (403 for other roles), ObjectId validation → 400 |
| Prescription list shaping | Implemented (Prompt 31) | Additive `patient` / `doctor` name objects alongside the raw id fields |
| Billing | Implemented | Backend-calculated totals; staff bill creation after consultation; manual payment recording; patient invoice view with formatted BDT amounts; `GET /api/v1/bills` now adds a safe linked-patient name for staff |
| Audit event viewer | Missing UI/API | AuditLog model and writes exist, but there is no audit-list API or admin viewer route. Architecture requires important-action history; no viewer-specific behavior is defined, so this remains an operational visibility gap pending scope confirmation |
| Booking policy (§8) | Implemented in code | Slot reservation does not require checkout; payable consultation/follow-up fees use separate payment flows. SSLCommerz remains Sandbox-only. |
| Queue workflow | Implemented | check-in → WAITING → CALLED → IN_CONSULTATION → COMPLETED/NO_SHOW; receptionist + admin queue boards with live refresh |
| Prescriptions | Implemented | Doctor creates per appointment; patient + admin read views; atomic draft/finalize protections are present, but DB race tests were blocked in R4 |
| Medical Intake | Implemented | Patient draft/submit, doctor review, private documents and authenticated download/delete; upload signature/stream limits have unit coverage, DB persistence and authorization tests were blocked in R4 |
| Zoom consultations | Implemented in code | Role/appointment access checks, OAuth meeting creation and controlled join/start responses; tests mock Zoom HTTP, no real provider smoke test was performed |
| Follow-ups and consultation history | Implemented in code | Follow-up recommendation/booking/payment linkage and finalized consultation records; DB recovery, concurrency and ownership regressions were blocked in R4 |
| SSLCommerz | Sandbox-only integration in code | Callback/IPN validation and mocked gateway tests exist; no Sandbox credentials were configured for an external smoke test; Live mode is rejected |
| Analytics | Implemented | Role-scoped aggregates (admin/doctor/reception) computed in the backend |
| AI agents | Implemented in source; runtime partly unverified | EJP-14 Appointment Navigation + Reception Queue Brief and Patient AI 35A–35E are implemented. The Patient AI panel now selects doctor/date/slot and submits `slotId` with `confirmBooking: true`; booking uses the existing atomic service and Sandbox payment flow. Payment-session errors preserve the booking response and provide a safe retry path. Patient identity and provider allowlist unit tests pass; DB adapters and external provider calls remain unverified |
| Unit tests | Current final-gate run: passing | `npm test`: 153 passed, 0 failed, including `tests/unit/medical-intake.test.ts`; tests do not connect to MongoDB or external providers |
| Integration tests | Blocked in final gate | Not executed: harness calls `dropDatabase()`, local MongoDB uses an existing populated data directory, and isolation was not positively established. Earlier integration totals are historical and not current results |
| UI | Implemented in source; not fully runtime-verified | Routes/components exist across public/auth/admin/doctor/receptionist/patient. No automated browser E2E command/configuration is present; prior manual browser notes were not re-run in the final gate |
| Visual design | Preserved | CareFlow design system (`globals.css` tokens, panels, pills, modals) and homepage kept; only additive policy copy and a responsive table fix |

## Prompt 31.5 — Fixes found during browser E2E

Browser E2E (in-app browser against a seeded disposable `careflow_e2e` database) surfaced these defects, all fixed:

- **Session-bootstrap race (`src/lib/api.ts`)**: page components mounted before `AuthProvider` finished restoring the session, so their first API request fired tokenless → console 401s and a redirect to login on every authenticated page load. `apiRequest` now awaits a shared first session restore before the first non-auth request.
- **`GET /api/v1/users` unsafe shaping**: list returned raw lean docs (no `id`, leaking `lastLoginAt`/`emailVerifiedAt`, `key={u.id}` undefined). It now maps through `publicUser()` with a patient-number join; no credential/metadata fields are serialized.
- **Home header overflow at 390px**: `.hf-hide-sm` (Sign In / Register) was overridden by `.hf-btn` (later declaration, same specificity). Now `!important`; "Book Appointment" also hides on small screens (it moved to the mobile nav).
- **Toolbar date-filter overflow at 390px**: `.search-input` gained `min-width:0` / `box-sizing:border-box` so the date inputs shrink instead of pushing past the viewport.

Previously recorded browser checks (not re-run in the final gate) covered home/admin appointment layout at 390/768/1280/1440; four-role login; patient and receptionist booking; admin cancellation and user management; queue call-next; bill payment recording; prescription creation; patient registration; session restore/logout; unauthorized redirects; password-reset 501; and AI Queue Brief fallback. These historical checks are not current DB/E2E verification.

## Current validation status

Run from the repository root after `npm install` (requires the local MongoDB replica set for the integration suite):

| Check | Command | Result |
|---|---|---|
| Type check | `npm run typecheck` | Pass (0 errors) |
| Unit tests | `npm test` | 153 passed, 0 failed |
| Focused R1/R3 regressions | From `apps/web`: `node --import tsx --test tests/ai-gateway.test.ts tests/patient-ai.test.ts tests/rate-limit.test.ts tests/security-hardening.test.ts tests/unit/medical-intake.test.ts` | 86 passed, 0 failed |
| DB-backed integration tests | `npm run test:integration` | Not run; unverified database is not confirmed disposable |
| Syntax scan | `npm run check:syntax` | 254 files checked, 0 diagnostics |
| Production build | `npm run build` | Passed; no Turbopack filesystem-tracing warnings after storage paths were marked external |
| Browser E2E | no configured automated command | Not run |
| External services | SSLCommerz Sandbox / Zoom / AI provider | No real external smoke tests performed |

## Known limitations

- Forgot-password returns an honest `501 PASSWORD_RESET_NOT_CONFIGURED` until a real
  email provider is configured (never a fake "email sent" success).
- SSLCommerz is Sandbox-only; no Live payment processing is enabled. Booking remains
  free, while supported payment flows use the existing Sandbox integration.
- Appointment cancellation is staff-operated (Admin/Receptionist); patients request
  cancellation through the front desk rather than self-cancelling.
- Audit events are persisted, but there is no admin audit-log viewer or list endpoint.
- AI agents are optional and disabled by default (`AI_AGENTS_ENABLED=false`).
- Zoom consultation workflow exists in code but has not been verified against Zoom.
- Pharmacy, laboratory, and insurance modules are not implemented.
- Production storage durability, encryption, backup/restore, and trusted ingress behavior
  require deployment infrastructure and operator verification.
