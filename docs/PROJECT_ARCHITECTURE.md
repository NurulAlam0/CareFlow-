# CareFlow Project Architecture

Authoritative architecture lives in `docs/CareFlow_Project_Architecture.md`. This file is the submission-facing summary.

The current implementation also contains approved remediation-scope workflows:
Medical Intake/private documents, Zoom consultations, follow-ups and
consultation history, Sandbox-only SSLCommerz payments, Patient AI, and
production security controls. Source presence does not establish database,
external-service, or deployment verification; see `IMPLEMENTATION_STATUS.md`.

## System architecture
```mermaid
flowchart TD
  A[Browser] --> B[Next.js App Router]
  B --> C[Route Handlers /api/v1]
  C --> D[Server modules]
  D --> E[(MongoDB replica set)]
  D --> F[OpenRouter AI Gateway]
```

## Four user roles
Admin, Doctor, Receptionist, Patient. Server-side role checks on every protected request.

## Database collections
Users, departments, doctors, patients, schedules, exceptions, slots,
appointments, queues, prescriptions, bills, payment transactions, medical
intakes/documents, consultation records, Zoom meetings, follow-ups, audit logs,
AI runs/quotas, and sessions.

## AI
Shared server-side gateway. EJP agents: appointment-navigation (patient) and
reception-queue-brief (receptionist). Patient AI is an additional bounded
assistant with a strict external-provider data allowlist. Disabled by default;
deterministic fallback.

## Known limitations
See README.