# CareFlow API Documentation

Base URL: same-origin `/api/v1`. Health: `/api/health/live`, `/api/health/ready`. All responses use `{ success, data, meta }` or `{ success, error, meta }`.

## Auth
POST /api/v1/auth/register (patient only), /login, /refresh, /logout, /forgot-password (501), /accept-invitation. GET /api/v1/auth/me.

## Departments
GET/POST /api/v1/departments; PATCH /api/v1/departments/:id (admin).

## Users (admin)
GET/POST /api/v1/users; GET/PATCH /api/v1/users/:id.

## Doctors
GET/POST /api/v1/doctors; GET/PATCH /api/v1/doctors/:id. Schedules/blocked-times/slots generate under /api/v1/doctors/:id/*.

## Patients
GET/PATCH /api/v1/patients/me.

## Schedules
GET/POST /api/v1/doctors/:id/schedules; PATCH /api/v1/schedules/:id. Blocked times GET/POST/PATCH/DELETE. Slots GET /api/v1/slots, POST /api/v1/doctors/:id/slots/generate.

## Appointments
GET/POST /api/v1/appointments; GET/PATCH /api/v1/appointments/:id; POST prescription/bill sub-routes.

## Queue
GET /api/v1/queue; POST check-in/call; PATCH status; POST call-next.

## Prescriptions
GET/POST/PATCH /api/v1/prescriptions/:id.

## Bills
GET/POST /api/v1/bills; GET /api/v1/bills/:id; PATCH /api/v1/bills/:id/payment.

## Analytics
GET /api/v1/analytics/admin|doctor|reception.

## Agents
POST /api/v1/agents/appointment-navigation, /api/v1/agents/reception-queue-brief. Read-only.