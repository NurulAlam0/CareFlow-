# CareFlow Project Architecture

Authoritative architecture lives in `docs/CareFlow_Project_Architecture.md`. This file is the submission-facing summary.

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
users, departments, doctors, patients, doctorSchedules, scheduleExceptions, doctorSlots, appointments, queueCounters, prescriptions, bills, auditLogs, aiAgentRuns, sessions.

## AI
Shared server-side gateway. Agents: appointment-navigation (patient), reception-queue-brief (receptionist). Disabled by default; deterministic fallback.

## Known limitations
See README.