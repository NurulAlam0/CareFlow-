# CareFlow — Hospital Appointment Management System

**Complete Project Architecture (A–Z)**  
**Project Type:** Web-based Hospital Appointment Management System  
**User Roles:** Admin, Doctor, Receptionist, Patient  
**Architecture Style:** Simple Modular Monolith  
**Primary Goal:** Complete the required hospital workflow without unnecessary complexity.

---

## 1. Project Overview

CareFlow is a web application that helps a hospital manage departments, doctors, doctor schedules, patient appointments, live serial queues, prescriptions, bills, and basic analytics.

The current repository also contains approved remediation-scope extensions:
Medical Intake and private documents, Zoom consultations, follow-ups and
consultation history, Sandbox-only SSLCommerz payments, Patient AI, and
production security controls. These extend the baseline described below; their
presence in source does not establish database, external-service, or deployment
verification. See `IMPLEMENTATION_STATUS.md` for current evidence and blockers.

The current repository also contains approved remediation-scope extensions:
Medical Intake and private documents, Zoom consultations, follow-ups and
consultation history, Sandbox-only SSLCommerz payments, Patient AI, and
production security controls. These extend the baseline described below; their
presence in source does not establish database, external-service, or deployment
verification. See `IMPLEMENTATION_STATUS.md` for current evidence and blockers.

The project is divided into two main parts:

### Part 1 — Core Appointment System

1. Login and role-based access.
2. Department management.
3. Doctor management.
4. Doctor schedule management.
5. Available time-slot generation and viewing.
6. Appointment booking.

**Checkpoint requirement:** A patient must be able to select a department and doctor, see genuinely available time slots, and book one successfully.

### Part 2 — Hospital Operations

1. Live serial / queue management.
2. Prescription management.
3. Bill generation and management.
4. Dashboard analytics.

### Critical Business Rule

**The same doctor and time slot must never be booked more than once.** The database and backend must enforce this rule. Hiding a booked slot in the UI is not sufficient.

---

## 2. Scope and Design Principles

CareFlow should be easy to build, test, explain, and maintain.

- Build one application with clear modules. Do not create microservices.
- Keep one database and one authentication system.
- Reuse the existing project structure and conventions where practical; CareFlow uses MongoDB as its database.
- Use normal backend code for permissions, booking, serial numbers, and bill calculations.
- Use AI only for bounded explanations and operational summaries. AI must not control critical medical or booking decisions.
- Complete Part 1 before starting Part 2.
- Add only the dependencies that are actually needed.

### Recommended Simple Technology Stack

| Layer | Recommended Technology | Purpose |
|---|---|---|
| Frontend and backend | Next.js App Router + TypeScript | One web application and server-side API routes |
| UI | Tailwind CSS + existing component library | Responsive dashboards and forms |
| Database | MongoDB | Document database for hospital records and workflows |
| ODM | Mongoose | TypeScript schemas, model validation, indexes, and queries |
| Authentication | Auth.js or the project's existing authentication | Login and sessions |
| Validation | Zod | Validate form and API input/output |
| Charts | Recharts (optional) | Admin analytics |
| AI integration | Server-side AI gateway; OpenRouter can be the first provider | Required bounded AI agents |
| Testing | Existing test setup; Vitest/Jest and Playwright if already configured | Unit, API, and workflow tests |

**Database decision:** CareFlow uses MongoDB as its database and Mongoose as its ODM. Store related data as references where records have independent lifecycles; use embedded arrays for data that is normally read and updated together (for example, prescription medicines and bill items). Do not add a second database.

---

## 3. User Roles and Permissions

Every protected page and API must check the user's role on the server. Hiding a button in the frontend is not security.

| Feature | Admin | Doctor | Receptionist | Patient |
|---|---:|---:|---:|---:|
| View own dashboard | Yes | Yes | Yes | Yes |
| Manage users and roles | Yes | No | No | No |
| Manage departments | Yes | No | No | No |
| Create/update doctor profiles | Yes | No | No | No |
| Manage doctor schedules and blocked times | Yes | Own schedule, if permitted | No | No |
| View available doctors and slots | Yes | Yes | Yes | Yes |
| Book an appointment | Yes, for support if permitted | No | Yes | Yes |
| View all appointments | Yes | Own appointments | Operational appointments | Own appointments only |
| Cancel/reschedule appointment | According to policy | Own schedule request, if enabled | Yes, according to policy | Own appointment, according to policy |
| Manage live queue | Yes | Own queue | Yes | View own serial/status only |
| Create prescription | No, unless separately authorized | Yes, for own patient consultation | No | No |
| View prescription | According to authorized access | Own patients | No by default | Own prescriptions |
| Create/manage bills | Yes | No | Yes | No |
| View bills | Yes | No | Yes | Own bills |
| View analytics | Yes | Limited own schedule/queue summary | Operational summary | No |

**Important access rules:**

- A patient can only access their own appointments, prescriptions, and bills.
- A doctor can only access appointments and prescriptions assigned to that doctor.
- A receptionist can manage operational bookings and queues but cannot create or edit prescriptions.
- Only an authorized admin can manage system users, departments, and doctor profiles.
- Check ownership and role on every server request.

---

## 4. Main Application Modules

### 4.1 Authentication and User Management

Features:

- Login and logout.
- Password hashing; never store plain-text passwords.
- Session-based authentication.
- Role assignment: ADMIN, DOCTOR, RECEPTIONIST, PATIENT.
- Admin can activate/deactivate accounts and manage roles.
- Optional password reset and profile update.

Basic user fields:

- Full name
- Email or username
- Phone (optional, access-controlled)
- Password hash
- Role
- Account status
- Created and updated timestamps

### 4.2 Department Management

Admin features:

- Create department.
- Update department name and description.
- Activate/deactivate department.
- View doctors assigned to a department.

Example departments: Cardiology, Dermatology, Medicine, Pediatrics, Orthopedics.

### 4.3 Doctor Management

Admin features:

- Create a doctor profile linked to a user account.
- Assign department.
- Add specialization, qualification, consultation fee, and short profile.
- Activate/deactivate a doctor.

Patient-facing features:

- Browse doctors by department.
- View doctor profile, specialization, fee, and available schedule.

### 4.4 Doctor Schedule Management

Admin or an authorized doctor can:

- Set weekly working days.
- Set start time and end time.
- Set appointment duration (for example, 15 or 20 minutes).
- Add break periods.
- Block a date or specific time for leave or an unavailable period.
- Update future schedules.

The system generates individual appointment slots from the schedule. A blocked or already booked slot must not appear as available.

### 4.5 Appointment Booking

Patient or receptionist booking flow:

1. Select a department.
2. Select a doctor, or ask the system to show doctors in that department.
3. Select a date.
4. View currently available time slots.
5. Select one available slot.
6. Confirm booking.
7. Backend rechecks the slot and creates the appointment atomically.
8. Show the booking confirmation and appointment reference.

Appointment statuses:

- BOOKED
- CONFIRMED (optional, if the hospital requires confirmation)
- CANCELLED
- COMPLETED
- NO_SHOW

Do not add a separate approval step unless the hospital's actual workflow requires it.

---

## 5. Part 1 Checkpoint — Required Acceptance Criteria

Part 1 is complete only when all of the following work:

- [ ] User can log in and receives the correct role-based dashboard.
- [ ] Admin can create and update departments.
- [ ] Admin can create doctor profiles and assign departments.
- [ ] Admin/authorized doctor can set a doctor's schedule and block unavailable times.
- [ ] Patient can browse departments and doctors.
- [ ] Patient can select a date and see only real available slots.
- [ ] Patient can book an available slot.
- [ ] A booked slot is no longer shown as available.
- [ ] Two concurrent requests for the same slot cannot both succeed.
- [ ] Patient can see their booking confirmation and appointment history.
- [ ] Unauthorized users cannot access another user's protected data.

**Checkpoint demo:** Log in as a patient, select a department and doctor, choose a date, show the available slots, book one slot, refresh the page, and demonstrate that the slot is no longer available.

---

## 6. Double-Booking Prevention — Most Important Technical Requirement

### 6.1 MongoDB Slot Design

Use a `doctorSlots` collection. Each document represents one bookable time slot for one doctor.

Important fields:

- `_id`
- `doctorId` (ObjectId reference to `doctors`)
- `startsAt` and `endsAt` (UTC Date values)
- `status`: `AVAILABLE`, `BOOKED`, or `BLOCKED`
- `appointmentId` (ObjectId reference to the current appointment; null when not booked)

Create a unique compound index on `{ doctorId: 1, startsAt: 1 }` so the same doctor cannot receive duplicate slot documents for the same start time.

Create a second protection in `appointments`: a unique partial index on `slotId` where `isActiveBooking: true`. This allows a cancelled historical appointment to remain in the database while ensuring that only one active appointment can own a slot.

```javascript
db.doctorSlots.createIndex(
  { doctorId: 1, startsAt: 1 },
  { unique: true, name: "uniq_doctor_slot_start" }
);

db.appointments.createIndex(
  { slotId: 1 },
  {
    unique: true,
    partialFilterExpression: { isActiveBooking: true },
    name: "uniq_active_appointment_per_slot"
  }
);
```

### 6.2 Safe Booking Procedure

Use a MongoDB transaction so the slot reservation, appointment creation, and serial assignment succeed or fail together. MongoDB transactions require a replica set or sharded cluster; MongoDB Atlas is suitable, and local development MongoDB must also run as a single-node replica set.

Inside one transaction:

1. Verify the patient/receptionist session, role, and permissions.
2. Load the requested slot and confirm it belongs to the selected doctor and is within the permitted booking window.
3. Atomically reserve the slot using `findOneAndUpdate` with a filter that only matches an `AVAILABLE` slot.
4. If no slot document is returned, abort and return `409 SLOT_ALREADY_BOOKED` (or `SLOT_NOT_AVAILABLE` when it is blocked).
5. Get the next doctor/date serial number using an atomic `$inc` on the relevant `queueCounters` document.
6. Create the appointment with `slotId`, `doctorId`, `patientId`, `serialNumber`, and `isActiveBooking: true`.
7. Update the slot's `appointmentId` with the new appointment ID, then commit the transaction.

The core conditional reservation is:

```javascript
const reservedSlot = await DoctorSlot.findOneAndUpdate(
  { _id: slotId, doctorId, status: "AVAILABLE", appointmentId: null },
  { $set: { status: "BOOKED" } },
  { new: true, session }
);

if (!reservedSlot) {
  throw new SlotConflictError("SLOT_ALREADY_BOOKED");
}
```

Create the appointment and set `appointmentId` within the same transaction. If any step fails, abort the transaction so the slot does not remain incorrectly reserved. Treat MongoDB transient transaction/write-conflict errors safely: retry the transaction according to MongoDB's transaction guidance, then return a conflict if the slot is no longer available.

### 6.3 Cancellation and Slot Release

When a cancellation is allowed, use one transaction to:

1. Change the appointment status to `CANCELLED` and set `isActiveBooking: false`.
2. Change its slot from `BOOKED` to `AVAILABLE` and clear the slot's `appointmentId`, but only if that slot still points to this appointment.
3. Commit both updates together.

Keep the cancelled appointment as history. A later booking can create a new appointment for the released slot because the partial unique index only applies to active bookings. Do not release a slot for `COMPLETED` or `NO_SHOW` appointments.

### 6.4 Required Race-Condition Test

Send two booking requests at nearly the same time for the same slot.

Expected result:

- Exactly one request succeeds.
- The other request receives a conflict response.
- Only one active appointment exists for the slot.
- The slot is marked `BOOKED` and points to the successful appointment.
- No orphan appointment or incorrectly reserved slot remains after a failed transaction.

**Never depend only on frontend checks.** The conditional MongoDB update, transaction, and unique indexes are the final protection.
---

## 7. Part 2 — Hospital Operations

Start Part 2 after the Part 1 checkpoint passes.

### 7.1 Live Serial / Queue Management

Purpose: manage patients who have appointments and are waiting for consultation.

Receptionist actions:

- Check in a patient.
- View the current day's queue by doctor.
- Mark a patient as waiting.
- Call the next patient.
- Mark a patient as in consultation or completed.
- Mark a patient as no-show when appropriate.

Doctor actions:

- View own queue.
- See the current serial and next waiting serial.
- Update consultation status if permitted.

Patient actions:

- See their own appointment serial and current queue status.
- See a basic queue progress indicator if the hospital enables it.

Suggested queue statuses:

- NOT_CHECKED_IN
- WAITING
- CALLED
- IN_CONSULTATION
- COMPLETED
- NO_SHOW

Serial number rules:

- Serial numbers are assigned per doctor per appointment date.
- A serial number must not be duplicated for the same doctor and date.
- Queue order must be based on recorded serial/check-in rules, not AI guesses.
- The receptionist or doctor controls queue status through normal application actions.

### 7.2 Prescription Management

Doctor features:

- Open an assigned patient appointment.
- Create a prescription for that consultation.
- Add medicine name, dosage, frequency, duration, and instructions.
- Save and view the prescription.
- Update a prescription only according to the hospital's edit policy.

Patient features:

- View/download their own prescription.

Receptionist:

- No prescription creation or editing permission.

Prescription data is sensitive medical information. It must remain inside the authorized application workflow and must not be sent to a free AI provider.

### 7.3 Bill Management

Receptionist/admin features:

- Create a bill linked to an appointment.
- Add bill items such as consultation fee or other authorized service charges.
- Apply an authorized discount if the hospital supports it.
- Generate an invoice/reference number.
- Record payment status.
- View and print/download the bill.

Patient features:

- View their own bills and payment status.

Bill statuses:

- UNPAID
- PARTIALLY_PAID (only if partial payment is supported)
- PAID
- VOID

**Calculation rule:** The backend calculates quantity, unit price, discount, subtotal, paid amount, and total. AI must never calculate or invent a payable amount.

### 7.4 Analytics Dashboard

Admin dashboard examples:

- Total appointments today.
- Booked, cancelled, completed, and no-show counts.
- Appointments by department.
- Appointments by doctor.
- Revenue totals for a selected period, based on recorded bills/payments.
- Daily and monthly appointment trends.

Doctor dashboard examples:

- Today's appointments.
- Completed and waiting appointments.
- Upcoming schedule.

Receptionist dashboard examples:

- Today's bookings.
- Checked-in and waiting patients.
- Queue workload by doctor.
- Unpaid bill count, if authorized.

Analytics must use database queries and deterministic calculations. AI may explain a summary but must not invent counts or revenue.

---

## 8. AI Agent Integration — EJP-14 CareFlow Criteria

The AI features are bounded helpers within the existing CareFlow application. They are not a separate chatbot product and do not replace normal workflows.

Patient AI is an additional approved extension alongside the two EJP-14 agents.
Its external-provider boundary is stricter: free-form patient messages and
private clinical records stay within the authenticated CareFlow workflow.

Patient AI is an additional approved extension alongside the two EJP-14 agents.
Its external-provider boundary is stricter: free-form patient messages and
private clinical records stay within the authenticated CareFlow workflow.

### Shared AI Architecture

```text
Role-based Dashboard
       |
       v
Authentication + Role/Ownership Check
       |
       v
Scoped Server-side Data Tool
       |
       v
Deterministic Filtering / Calculation
       |
       v
Server-side AI Model Gateway
       |
       v
Output Validation + Evidence Check
       |
       v
Result Card in Existing Dashboard
       |
       v
Existing Application Action (only when user chooses)
```

### 8.1 Required Agent 1 — Appointment Navigation Agent

**Location:** Patient appointment booking page.

**Goal:** Help a patient understand which real available appointment slots match their explicitly selected department, date, and time preference.

Workflow:

1. Patient chooses department and date/time preference.
2. Server checks the patient's access and calls the existing schedule/slot service.
3. Backend filters and sorts actual AVAILABLE slots.
4. The AI receives only the minimum safe slot facts needed to explain the best options.
5. UI displays actual slot times separately from the AI explanation.
6. Patient clicks the normal Book button.
7. Existing booking API performs the atomic booking check described in Section 6.

Rules:

- Do not send symptoms, prescriptions, diagnosis, or patient medical history to the AI provider.
- Do not invent a doctor, date, or slot.
- AI does not reserve or approve a slot.
- If a slot is booked by another user while the patient is viewing it, show a conflict message and refresh available slots.

Example: The patient selects Dermatology and an afternoon preference. The existing slot service returns 2:30 PM and 4:00 PM as available. The AI may explain those options, but the times must come from the database.

### 8.2 Required Agent 2 — Reception Queue Operations

**Location:** Receptionist dashboard.

**Goal:** Produce a short operational brief about waiting time and queue workload.

Allowed input:

- Aggregate queue count.
- Recorded appointment/check-in timestamps.
- Calculated waiting duration.
- Hospital-configured operational waiting-time threshold.
- Doctor/department workload counts where authorized.

Workflow:

1. Receptionist clicks `Generate Queue Brief`.
2. Server checks receptionist role and permitted scope.
3. Backend calculates queue counts and waiting durations.
4. AI explains the supplied operational facts in a short brief.
5. UI displays the brief with evidence and generated time.
6. Staff continue using the existing queue controls.

Rules:

- Use aggregate operational facts where possible.
- Do not send patient names, phone numbers, prescriptions, symptoms, or medical history.
- Do not predict medical severity or clinical urgency.
- Do not recommend treatment or change the serial order automatically.
- AI must not call or mark a patient as completed.

### 8.3 Optional Agent 3 — Bill Explanation

**Location:** Bill details page.

**Goal:** Explain authorized invoice categories and existing bill line items in plain language.

Rules:

- Backend computes all amounts and totals.
- Use synthetic invoice data for public AI demonstrations, as required by the guide.
- Do not invent fees, taxes, discounts, or services.
- Do not send patient identifiers or medical details to the model.
- The AI explains an existing bill; it cannot create or modify a bill.

### 8.4 AI Gateway and Safe Output

Create one server-side gateway used by both required agents. Do not put API keys in browser code.

Suggested environment variables:

```env
AI_AGENTS_ENABLED=false
AI_PROVIDER=openrouter
OPENROUTER_API_KEY=replace_with_secret
AI_MODEL=replace_with_selected_free_model
```

Suggested gateway responsibilities:

- Check the feature flag.
- Call the configured provider from the server only.
- Use a fixed provider/model configuration; do not accept arbitrary model URLs from users.
- Apply a short timeout and output-token limit.
- Validate structured JSON responses.
- Verify every returned evidence ID against the server-provided allowlist.
- Record provider/model, status, and generated timestamp without logging personal data.
- Return a deterministic fallback when the provider is unavailable.

Suggested output shape:

```json
{
  "summary": "Two available afternoon slots match the selected preference.",
  "suggestions": [
    {
      "text": "The 2:30 PM slot is the earlier available option.",
      "evidenceIds": ["E1"]
    }
  ],
  "evidenceIds": ["E1", "E2"],
  "provider": "openrouter",
  "model": "configured-model",
  "generatedAt": "2026-01-01T10:00:00Z",
  "mode": "ai"
}
```

The example is illustrative. Real values must come from the current server response. Do not hardcode example dates, slots, or evidence in production.

### 8.5 AI Error and Fallback Behavior

- If AI is disabled, show the real database facts without AI explanation.
- If the provider times out or fails, show verified facts with `AI unavailable — verified data`.
- If the database returns no records, show an empty state and do not call the model.
- Do not bypass provider quota, billing, or rate limits with another key/account.
- Keep the main appointment, queue, prescription, and billing workflows usable when AI is unavailable.

---

## 9. MongoDB Database Architecture

CareFlow uses one MongoDB database named `careflow`. Use Mongoose schemas and models in the server-side application. Collection names below use plural camelCase (set the collection name explicitly in each Mongoose schema so model pluralization cannot rename it). MongoDB document IDs are ObjectIds; fields that reference another collection should be stored as ObjectId references.

### 9.1 Collections

| Collection | Important Fields | Purpose |
|---|---|---|
| `users` | `_id`, `name`, `emailNormalized`, `passwordHash`, `role`, `isActive`, timestamps | Login and role data |
| `departments` | `_id`, `name`, `slug`, `description`, `isActive`, timestamps | Hospital departments |
| `doctors` | `_id`, `userId`, `departmentId`, `specialization`, `qualification`, `consultationFee`, `isActive` | Doctor profile |
| `patients` | `_id`, `userId`, `dateOfBirth` (optional), approved profile fields | Patient profile |
| `doctorSchedules` | `_id`, `doctorId`, `weekday`, `startTime`, `endTime`, `slotMinutes`, `breaks[]`, `isActive` | Weekly doctor schedule |
| `scheduleExceptions` | `_id`, `doctorId`, `startsAt`, `endsAt`, `reason`, `type` | Leave or blocked period |
| `doctorSlots` | `_id`, `doctorId`, `startsAt`, `endsAt`, `status`, `appointmentId` | Actual bookable slots |
| `appointments` | `_id`, `slotId`, `patientId`, `doctorId`, `appointmentDate`, `serialNumber`, `status`, `isActiveBooking`, `reason` (optional), timestamps | Booking and appointment history |
| `queueCounters` | `_id`, `doctorId`, `dateKey`, `lastSerial` | Atomic serial generation per doctor/date |
| `prescriptions` | `_id`, `appointmentId`, `doctorId`, `patientId`, `notes`, `items[]`, timestamps | Prescription; medicine items embedded |
| `bills` | `_id`, `appointmentId`, `invoiceNumber`, `items[]`, `subtotal`, `discount`, `total`, `paidAmount`, `status`, timestamps | Invoice; bill items embedded |
| `auditLogs` | `_id`, `actorUserId`, `action`, `entityType`, `entityId`, `createdAt` | Important action history |
| `aiAgentRuns` | `_id`, `actorUserId`, `agentName`, `provider`, `model`, `status`, `generatedAt` | Minimal AI run metadata; no raw patient data |

**Embedding vs referencing:** Keep users, doctors, patients, appointments, slots, prescriptions, and bills in separate collections because they have their own access rules and lifecycles. Embed `prescriptions.items[]` and `bills.items[]` because those child rows are normally read and updated with their parent document. Do not create separate `prescription_items` or `bill_items` collections for this simple version.

### 9.2 Important Relationships

- One department has many doctors (`doctors.departmentId`).
- One user account can be linked to one doctor profile or one patient profile (`doctors.userId` / `patients.userId`).
- One doctor has many schedules, schedule exceptions, and slots.
- One slot can have many historical appointments over time if earlier bookings were cancelled, but only one active appointment at a time.
- One patient can have many appointments.
- One appointment can have one prescription and one bill, according to the hospital policy.
- Prescription medicine items and bill line items are embedded arrays inside their parent documents.
- One doctor/date queue counter tracks the next serial number.

### 9.3 Recommended Indexes

Create these indexes during setup/deployment using an idempotent index-creation script. Do not rely on frontend validation for uniqueness.

| Collection | Index | Purpose |
|---|---|---|
| `users` | `{ emailNormalized: 1 }` unique | Prevent duplicate login emails |
| `departments` | `{ slug: 1 }` unique | Prevent duplicate department slugs |
| `doctors` | `{ userId: 1 }` unique; `{ departmentId: 1, isActive: 1 }` | One doctor profile per user and department filtering |
| `patients` | `{ userId: 1 }` unique | One patient profile per user |
| `doctorSchedules` | `{ doctorId: 1, weekday: 1, isActive: 1 }` | Find active weekly schedules |
| `scheduleExceptions` | `{ doctorId: 1, startsAt: 1, endsAt: 1 }` | Find blocked periods |
| `doctorSlots` | `{ doctorId: 1, startsAt: 1 }` unique; `{ doctorId: 1, startsAt: 1, status: 1 }` | Prevent duplicate slots and find available slots |
| `appointments` | `{ slotId: 1 }` unique partial where `isActiveBooking: true` | Prevent two active bookings for one slot |
| `appointments` | `{ doctorId: 1, appointmentDate: 1, serialNumber: 1 }` unique | Prevent duplicate serials per doctor/date |
| `appointments` | `{ patientId: 1, createdAt: -1 }`; `{ doctorId: 1, appointmentDate: 1, status: 1 }` | Patient history and doctor queue |
| `queueCounters` | `{ doctorId: 1, dateKey: 1 }` unique | One counter per doctor/date |
| `prescriptions` | `{ appointmentId: 1 }` unique; `{ patientId: 1, createdAt: -1 }` | One prescription per appointment and patient history |
| `bills` | `{ appointmentId: 1 }` unique; `{ invoiceNumber: 1 }` unique | One bill per appointment and unique invoice |
| `auditLogs` | `{ actorUserId: 1, createdAt: -1 }`; `{ entityType: 1, entityId: 1 }` | Audit history lookup |
| `aiAgentRuns` | `{ actorUserId: 1, generatedAt: -1 }` | User's agent run history |

The active-booking index should be created as:

```javascript
db.appointments.createIndex(
  { slotId: 1 },
  {
    unique: true,
    partialFilterExpression: { isActiveBooking: true },
    name: "uniq_active_appointment_per_slot"
  }
);
```

### 9.4 Example MongoDB Documents

**doctorSlots**

```javascript
{
  _id: ObjectId("675000000000000000000001"),
  doctorId: ObjectId("675000000000000000000010"),
  startsAt: ISODate("2026-12-28T08:30:00.000Z"),
  endsAt: ISODate("2026-12-28T08:45:00.000Z"),
  status: "AVAILABLE",
  appointmentId: null
}
```

**appointments**

```javascript
{
  _id: ObjectId("675000000000000000000101"),
  slotId: ObjectId("675000000000000000000001"),
  patientId: ObjectId("675000000000000000000020"),
  doctorId: ObjectId("675000000000000000000010"),
  appointmentDate: "2026-12-28",
  serialNumber: 4,
  status: "BOOKED",
  isActiveBooking: true,
  createdAt: ISODate("2026-12-25T10:00:00.000Z")
}
```

**prescriptions** (medicine items embedded)

```javascript
{
  appointmentId: ObjectId("675000000000000000000101"),
  doctorId: ObjectId("675000000000000000000010"),
  patientId: ObjectId("675000000000000000000020"),
  notes: "Doctor's consultation notes",
  items: [
    {
      medicineName: "Example medicine",
      dosage: "1 tablet",
      frequency: "Twice daily",
      duration: "5 days",
      instructions: "After food"
    }
  ]
}
```

**bills** (bill items embedded)

```javascript
{
  appointmentId: ObjectId("675000000000000000000101"),
  invoiceNumber: "CF-2026-000001",
  items: [
    { description: "Consultation fee", quantity: 1, unitPrice: 500, lineTotal: 500 }
  ],
  subtotal: 500,
  discount: 0,
  total: 500,
  paidAmount: 0,
  status: "UNPAID"
}
```

Examples are MongoDB shell-style document examples; generate real ObjectIds, dates, invoice numbers, and amounts in backend code.

### 9.5 Data and Consistency Rules

- Store timestamps as BSON Date values in UTC; format them using the hospital's configured timezone in the UI.
- Validate all ObjectId values and document fields on the server (for example with Zod plus Mongoose schema validation).
- Generate slots from valid schedules and exceptions; use `upsert` with the unique doctor/start-time index so repeated generation does not create duplicates.
- Use MongoDB transactions for booking/cancellation and other multi-document operations that must succeed together.
- Use atomic `$inc` for serial counters; never calculate the next serial by reading the largest current serial in application code.
- Calculate bill totals in backend code before saving the bill document.
- Keep medical and financial records access-controlled; do not expose full documents to unauthorized roles.
---

## 10. Backend API Architecture

Use consistent JSON responses and validate all input on the server. The route names below are suggested REST-style endpoints; adapt them to the existing application.

### Authentication

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| POST | `/api/auth/login` | Public | Sign in |
| POST | `/api/auth/logout` | Authenticated | Sign out |
| GET | `/api/auth/me` | Authenticated | Current user/session |

### Departments and Doctors

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| GET | `/api/departments` | Authenticated/public listing by policy | List active departments |
| POST | `/api/departments` | Admin | Create department |
| PATCH | `/api/departments/:id` | Admin | Update department |
| GET | `/api/doctors` | Authenticated/public listing by policy | Filter doctors by department |
| POST | `/api/doctors` | Admin | Create doctor |
| PATCH | `/api/doctors/:id` | Admin | Update doctor profile |
| GET | `/api/doctors/:id` | Authenticated/public listing by policy | Doctor details |

### Schedules and Slots

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| GET | `/api/doctors/:id/schedules` | Authorized | View schedule |
| POST | `/api/doctors/:id/schedules` | Admin/authorized doctor | Create schedule |
| PATCH | `/api/schedules/:id` | Admin/authorized doctor | Update schedule |
| POST | `/api/doctors/:id/blocked-times` | Admin/authorized doctor | Block unavailable time |
| GET | `/api/slots?doctorId=&date=` | Authenticated | View available slots |

### Appointments

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| POST | `/api/appointments` | Patient/Receptionist | Book a slot atomically |
| GET | `/api/appointments` | Role-scoped | List permitted appointments |
| GET | `/api/appointments/:id` | Owner/assigned doctor/authorized staff | Appointment details |
| PATCH | `/api/appointments/:id/cancel` | Authorized | Cancel appointment and release slot according to policy |
| PATCH | `/api/appointments/:id/status` | Authorized staff | Update appointment status |

### Queue / Live Serial

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| GET | `/api/queue?doctorId=&date=` | Receptionist/assigned doctor | View queue |
| POST | `/api/queue/:appointmentId/check-in` | Receptionist | Check in patient |
| POST | `/api/queue/:appointmentId/call` | Receptionist/assigned doctor | Call patient |
| PATCH | `/api/queue/:appointmentId/status` | Receptionist/assigned doctor | Update queue status |

### Prescriptions

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| POST | `/api/appointments/:id/prescription` | Assigned doctor | Create prescription |
| GET | `/api/prescriptions/:id` | Patient owner/assigned doctor/authorized admin | View prescription |
| PATCH | `/api/prescriptions/:id` | Assigned doctor, according to edit policy | Update prescription |

### Bills and Analytics

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| POST | `/api/appointments/:id/bill` | Admin/Receptionist | Create bill |
| GET | `/api/bills` | Role-scoped | List bills |
| GET | `/api/bills/:id` | Owner/authorized staff | Bill details |
| PATCH | `/api/bills/:id/payment` | Admin/Receptionist | Record payment |
| GET | `/api/analytics/admin` | Admin | Admin analytics |
| GET | `/api/analytics/doctor` | Doctor | Own work summary |
| GET | `/api/analytics/reception` | Receptionist | Queue/booking summary |

### AI Agents

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| POST | `/api/agents/appointment-navigation` | Patient | Explain real available slot options |
| POST | `/api/agents/reception-queue-brief` | Receptionist | Generate operational queue brief |
| POST | `/api/agents/bill-explanation` | Patient/authorized receptionist | Optional bill explanation using approved safe data |

AI endpoints are read-only. A normal application endpoint must perform every booking, queue update, prescription save, or bill/payment action.

---

## 11. Frontend Pages and Navigation

### Public / Authentication

- `/login`
- `/forgot-password` (optional)

### Admin

- `/admin/dashboard`
- `/admin/users`
- `/admin/departments`
- `/admin/doctors`
- `/admin/schedules`
- `/admin/appointments`
- `/admin/bills`
- `/admin/analytics`

### Doctor

- `/doctor/dashboard`
- `/doctor/schedule`
- `/doctor/appointments`
- `/doctor/queue`
- `/doctor/prescriptions`

### Receptionist

- `/reception/dashboard`
- `/reception/appointments`
- `/reception/book-appointment`
- `/reception/queue`
- `/reception/bills`

### Patient

- `/patient/dashboard`
- `/patient/departments`
- `/patient/doctors`
- `/patient/book-appointment`
- `/patient/appointments`
- `/patient/prescriptions`
- `/patient/bills`
- `/patient/profile`

### UI Requirements

- Responsive layout for desktop, tablet, and mobile.
- Reuse one consistent sidebar/header and form style per role.
- Show loading, empty, validation-error, success, and server-error states.
- Show clear appointment date, time, doctor, department, and booking status.
- Disable or hide actions the current role cannot use, while still enforcing permission on the server.
- Use confirmation before cancellation or other destructive actions.
- Display AI explanation separately from verified database facts.

---

## 12. Suggested Folder Structure

This is a suggested structure for a Next.js App Router + TypeScript + MongoDB/Mongoose project. Keep the actual repository's existing conventions if it already has a structure.

```text
careflow/
├── scripts/
│   └── create-indexes.ts
├── public/
├── src/
│   ├── app/
│   │   ├── (auth)/
│   │   │   └── login/
│   │   ├── admin/
│   │   ├── doctor/
│   │   ├── reception/
│   │   ├── patient/
│   │   └── api/
│   │       ├── auth/
│   │       ├── departments/
│   │       ├── doctors/
│   │       ├── slots/
│   │       ├── appointments/
│   │       ├── queue/
│   │       ├── prescriptions/
│   │       ├── bills/
│   │       ├── analytics/
│   │       └── agents/
│   ├── components/
│   │   ├── layout/
│   │   ├── forms/
│   │   ├── tables/
│   │   └── ui/
│   ├── lib/
│   │   ├── auth/
│   │   ├── db/
│   │   │   └── mongodb.ts
│   │   ├── permissions/
│   │   ├── validation/
│   │   ├── services/
│   │   │   ├── department.service.ts
│   │   │   ├── doctor.service.ts
│   │   │   ├── schedule.service.ts
│   │   │   ├── appointment.service.ts
│   │   │   ├── queue.service.ts
│   │   │   ├── prescription.service.ts
│   │   │   ├── bill.service.ts
│   │   │   └── analytics.service.ts
│   │   └── ai/
│   │       ├── gateway.ts
│   │       ├── schemas.ts
│   │       ├── evidence.ts
│   │       └── agents/
│   │           ├── appointment-navigation.ts
│   │           └── reception-queue-brief.ts
│   ├── models/
│   │   ├── User.ts
│   │   ├── Department.ts
│   │   ├── Doctor.ts
│   │   ├── Patient.ts
│   │   ├── DoctorSchedule.ts
│   │   ├── DoctorSlot.ts
│   │   ├── Appointment.ts
│   │   ├── QueueCounter.ts
│   │   ├── Prescription.ts
│   │   └── Bill.ts
│   └── types/
├── tests/
├── .env.example
├── README.md
└── package.json
```

Keep database access in server-side services. `mongodb.ts` should cache the Mongoose connection during development to avoid opening a new connection on every hot reload. Create indexes through the idempotent `scripts/create-indexes.ts` script. Client components must not connect directly to MongoDB or access provider secrets.

---

## 13. Core Business Rules

1. Only active users can sign in.
2. Every protected API checks authentication, role, and record ownership.
3. A doctor can only manage their own schedule unless an admin is acting.
4. Only slots generated from valid schedules and not blocked can be booked.
5. A slot can have only one active appointment.
6. Booking must be atomic and safe against concurrent requests.
7. Cancelling a booking releases the slot only when the cancellation is valid and policy allows it.
8. Serial numbers cannot duplicate for the same doctor and date.
9. A prescription belongs to a specific appointment, patient, and doctor.
10. A receptionist cannot create or edit a prescription.
11. A bill belongs to an appointment and its amounts are calculated by backend code.
12. A patient can only see their own private records.
13. AI output cannot change database records or bypass any business rule.
14. The application must continue working when AI is disabled or unavailable.

---

## 14. Security and Privacy

- Hash passwords using a suitable password-hashing library.
- Use secure, HTTP-only session cookies.
- Validate all request bodies and query parameters.
- Enforce role and ownership checks on the server.
- Use database constraints for critical uniqueness rules.
- Keep secrets in server environment variables; never use `NEXT_PUBLIC_` for API keys.
- Use HTTPS in deployment.
- Add rate limits to login and AI endpoints.
- Avoid exposing internal database IDs unnecessarily.
- Keep audit records for important administrative and clinical workflow actions.
- Do not send real patient names, phone numbers, addresses, prescriptions, symptoms, diagnoses, or health records to free AI providers.
- Use synthetic seeded data for public demos and AI testing.
- Do not log passwords, access tokens, API keys, or raw sensitive prompts.

---

## 15. Testing Strategy

### Unit Tests

- Schedule-to-slot generation.
- Slot filtering and blocked-time handling.
- Bill subtotal, discount, and total calculations.
- Serial number generation.
- Role/permission helper functions.
- AI output schema and evidence-ID validation.

### API / Integration Tests

- Patient can view only their own appointments.
- Patient cannot view another patient's prescription or bill.
- Doctor cannot access another doctor's private appointments.
- Receptionist cannot create a prescription.
- Admin can create departments and doctor profiles.
- Booking succeeds for an available slot.
- Booking fails for a booked or blocked slot.
- Concurrent booking requests allow only one success.
- Cancellation releases a slot only under the configured policy.
- Bill totals are calculated on the server.
- AI failure still returns verified application data.

### End-to-End Tests

1. Admin logs in and creates a department.
2. Admin creates a doctor and assigns the department.
3. Admin sets the doctor's schedule.
4. Patient logs in and views available slots.
5. Patient books one slot.
6. A second attempt for the same slot is rejected.
7. Receptionist checks in the patient and manages the queue.
8. Doctor opens the assigned appointment and creates a prescription.
9. Receptionist creates a bill and records payment.
10. Admin views analytics.

### AI Acceptance Tests

- Appointment agent only describes slots returned by the slot service.
- Appointment agent does not use symptoms or medical history.
- Reception queue agent reports only supplied queue counts and timestamps.
- Queue agent does not provide diagnosis, triage, or treatment advice.
- Unknown evidence IDs are rejected.
- Empty database results do not trigger an AI call.
- Provider outage shows `AI unavailable — verified data`.
- AI cannot book a slot, change a queue, save a prescription, or alter a bill.

---

## 16. Development Roadmap

### Phase 0 — Repository and Setup

- Inspect the existing repository, package files, database, authentication, and current UI.
- Confirm the stack and keep existing conventions.
- Create a feature branch and `.env.example`.
- Set up the MongoDB connection, Mongoose models/indexes, and role-based access.

### Phase 1 — First Part: Authentication and Master Data

- Login/logout.
- Role-based dashboards.
- Department CRUD.
- Doctor profile CRUD.
- Patient profile.

**Completion gate:** Admin can manage departments and doctors; users reach the correct dashboard.

### Phase 2 — First Part: Schedule and Booking

- Doctor weekly schedule.
- Schedule exceptions and blocked times.
- Slot generation.
- Available-slot API and UI.
- Atomic appointment booking.
- Appointment history and booking confirmation.
- Double-booking concurrency test.

**Checkpoint gate:** Patient can select a date, view genuinely free slots, book one, and cannot book the same slot twice.

### Phase 3 — Second Part: Queue and Live Serial

- Check-in.
- Serial assignment.
- Reception queue screen.
- Call next and update status.
- Doctor queue screen.
- Patient's own queue status.

### Phase 4 — Second Part: Prescriptions and Bills

- Doctor prescription form and history.
- Patient prescription view.
- Bill creation and line items.
- Backend bill calculation.
- Payment status and invoice view.

### Phase 5 — Analytics

- Admin appointment analytics.
- Doctor daily summary.
- Reception workload summary.
- Charts based on database calculations.

### Phase 6 — Required AI Agents

- Implement one server-side AI gateway.
- Add Appointment Navigation Agent.
- Test real slot evidence and booking conflict handling.
- Add Reception Queue Operations Agent.
- Test aggregate data, privacy, and fallback.
- Add optional Bill Explanation only after required work passes.

### Phase 7 — Final Quality and Delivery

- Run lint, type-check, build, and tests.
- Test role permissions and booking race conditions.
- Test AI-disabled and AI-provider-failure modes.
- Seed synthetic demo data.
- Deploy and verify the live application.
- Complete README and demo video.

---

## 17. Deployment and Environment Configuration

Required environment variables will depend on the actual stack. Example:

```env
MONGODB_URI=mongodb+srv://<username>:<password>@<cluster>/<database>?retryWrites=true&w=majority
MONGODB_DB=careflow
AUTH_SECRET=replace_with_long_random_secret
APP_URL=http://localhost:3000

AI_AGENTS_ENABLED=false
AI_PROVIDER=openrouter
OPENROUTER_API_KEY=replace_with_secret
AI_MODEL=replace_with_selected_model
```

Deployment checklist:

- Use MongoDB Atlas or another MongoDB replica-set deployment. Transactions used for safe booking require a replica set or sharded cluster; a standalone MongoDB server is not sufficient.
- Configure `MONGODB_URI` and `MONGODB_DB` in the hosting provider's server settings.
- Run the idempotent MongoDB index-creation script and synthetic seed script through the deployment/setup process; there are no SQL migrations.
- Create the first admin securely; do not expose a public admin-registration route.
- Seed only synthetic demo records.
- Enable HTTPS.
- Verify login, booking, role restrictions, and database constraints in the deployed environment.
- Keep AI disabled until provider configuration and fallback tests pass.

---

## 18. README and Final Submission Checklist

The final repository should include:

- [ ] Project overview and feature list.
- [ ] User roles and permissions.
- [ ] Architecture diagram.
- [ ] Technology stack and versions.
- [ ] Database design and relationships.
- [ ] Setup and installation instructions.
- [ ] `.env.example` with placeholder values only.
- [ ] MongoDB index creation and synthetic seed instructions.
- [ ] Demo login credentials for all roles (synthetic accounts only).
- [ ] API endpoint summary.
- [ ] Booking concurrency rule and test result.
- [ ] AI agent goals, tools, data scope, provider/model, evidence, and fallback behavior.
- [ ] Actual test commands and results.
- [ ] Known limitations.
- [ ] GitHub repository link and live application link.
- [ ] 60–90 second demo video.

Suggested demo sequence:

1. Show the project and role-based login.
2. Admin creates/views a department, doctor, and schedule.
3. Patient views real available slots and books one.
4. Demonstrate that a second booking for the same slot is rejected.
5. Receptionist checks in the patient and views the live queue.
6. Doctor creates a prescription.
7. Receptionist creates a bill.
8. Admin views analytics.
9. Show the two AI agents and their evidence/fallback behavior.

---

## 19. What Not to Build in the First Version

To keep the project simple and finish the required criteria, do not add these unless they are explicitly required later:

- Microservices or a separate AI server.
- Multiple databases.
- Redis, Kafka, or message queues.
- LangGraph, MCP, or a complex autonomous-agent framework.
- AI diagnosis, medical triage, or treatment recommendation.
- AI-controlled appointment booking or queue changes.
- Online payment gateway integration unless specifically required.
- Video consultation, pharmacy inventory, laboratory management, or insurance modules.
- Large analytics/BI infrastructure.

These features can be future improvements. They are not necessary to satisfy the stated CareFlow scope.

---

## 20. Final Definition of Done

CareFlow is ready for submission when:

1. All four roles can log in and access only their permitted features.
2. Admin can manage departments, doctors, and schedules.
3. Patient can view available appointment slots and successfully book one.
4. The same doctor/time slot cannot be booked twice, including concurrent requests.
5. Receptionist can manage the live serial queue.
6. Doctor can create prescriptions for assigned appointments.
7. Receptionist/admin can create bills with backend-calculated totals.
8. Admin can view analytics based on actual database records.
9. Appointment Navigation and Reception Queue Operations agents work with authorized evidence and safe fallbacks.
10. No real patient health information is sent to a free AI provider.
11. The application works when AI is disabled or unavailable.
12. Tests, README, GitHub repository, live link, demo credentials, and demo video are ready.

**Core priority:** Finish the normal hospital appointment workflow first. The AI agents enhance CareFlow; they must never become a dependency for booking, queue management, prescriptions, billing, or analytics.
