# CareFlow API Documentation

Base URL: same-origin `/api/v1`. Health endpoints are `/api/health/live` and
`/api/health/ready`. API responses use `{ success, data, meta }` or
`{ success, error, meta }`. Protected routes enforce role and record ownership
on the server; request/response schemas and route-specific permissions are
defined beside each handler under `apps/web/src/app/api/v1`.

## Authentication

- `POST /auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout`
- `GET /auth/me`
- `POST /auth/accept-invitation`
- `POST /auth/forgot-password` returns `501 PASSWORD_RESET_NOT_CONFIGURED`

## Users, departments, doctors and patients

- `GET/POST /users`; `GET/PATCH /users/:id` (admin)
- `GET/POST /departments`; `PATCH /departments/:id` (admin)
- `GET/POST /doctors`; `GET/PATCH /doctors/:id`; `GET /doctors/me`
- `GET/POST /doctors/:id/schedules`; `PATCH /schedules/:id`
- `GET/POST /doctors/:id/blocked-times`; `PATCH/DELETE /blocked-times/:id`
- `POST /doctors/:id/slots/generate`; `GET /slots`
- `GET /patients` (staff directory); `GET/PATCH /patients/me`

## Appointments and queue

- `GET/POST /appointments`; `GET/PATCH /appointments/:id`
- `GET/POST /appointments/:id/prescription`
- `POST /appointments/:id/bill`
- `GET/POST /appointments/:id/follow-ups`; `POST /follow-ups/:id/book`
- `GET/POST/PATCH /appointments/:id/consultation` (consultation history)
- `GET /queue`; `GET /queue/me`; `POST /queue/:id/check-in`,
  `/queue/:id/call`, `/queue/call-next`; `PATCH /queue/:id`,
  `/queue/:id/status`

## Prescriptions, billing and payments

- `GET /prescriptions`; `GET/PATCH /prescriptions/:id`
- `GET /bills`; `GET /bills/:id`; `POST /bills/:id/payment`
- `GET /payments/appointment/:appointmentId`; `POST /payments/initiate`,
  `/payments/ipn`
- Payment callbacks accept `GET` and `POST` at
  `/payments/callback/success`, `/fail`, and `/cancel`.
- SSLCommerz is Sandbox-only; production configuration rejects Live mode.

## Medical Intake and documents

- `POST /medical-intake`; `GET /medical-intake/:appointmentId`;
  `PATCH /medical-intake/:appointmentId`
- `POST /medical-intake/:appointmentId/submit` and `/review`
- `POST /medical-intake/:appointmentId/documents`
- `GET/DELETE /medical-intake/documents/:documentId`

Uploads and downloads require authentication and ownership/role authorization;
responses do not expose filesystem paths or storage keys.

## Zoom consultations and analytics

- `GET/POST /zoom-consultation/:appointmentId`;
  `POST /zoom-consultation/:appointmentId/start`
- `GET /analytics/admin`, `/analytics/doctor`, `/analytics/reception`

## AI agents

- `POST /agents/appointment-navigation`
- `POST /agents/reception-queue-brief`
- `POST /agents/patient-ai`

Patient AI uses server-derived identity and a strict external-provider data
allowlist. Its free-form message and private medical records are not sent to the
provider. AI output is advisory and does not replace the ordinary booking,
payment, Medical Intake, prescription, or consultation workflows.

On the patient booking page, the Patient AI panel can list slots for a selected
doctor/date. Selecting a slot and pressing **Confirm booking** submits its
`slotId` with `confirmBooking: true` to this endpoint. The server uses the
authenticated patient identity and existing atomic booking service, then
initiates the configured payment flow. The UI offers the returned checkout
link; the appointment is not considered confirmed until payment verification.
If payment session creation fails after booking, the response preserves the
appointment result and gives a safe retry message linking to My Appointments.