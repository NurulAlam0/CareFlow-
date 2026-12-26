# Team B — CareFlow
Team leader: Md. Sayed Mia
Users: Admin, Doctor, Receptionist, Patient.
Original checkpoint: patients book empty slots. Final: live serial, prescription, bills, analytics. Never double-book.

## Core 1 — Appointment Navigation Agent
- UI: patient booking page. Filter by explicitly selected department, date/time preference, location if supported; do not diagnose or infer medical department from symptoms. Tool: authored schedule/slots service returns currently free slots, no patient records.
- Code filters unavailable slots, sorts by requested date/time; LLM explains the top available slots and options via E IDs. Show actual date/time from server results. Patient chooses a slot using ordinary Book action; server checks availability atomically (unique slot reservation or guarded update). No separate AI approval. If slot changed, show conflict and refresh.
- Example: user chooses Dermatology and afternoon; 2:30 PM and 4 PM available. Cards show both from schedule; no promise outside booked confirmation.
- Test: simultaneous booking same slot -> only one success; no appointment using another user ID; empty schedule -> no invented time.

## Core 2 — Reception Queue Operations Agent
- UI: receptionist/admin operational dashboard, manual "Refresh brief" and optionally cached refresh after queue changes. Tool: scoped queue count, waits based on recorded timestamps and configured capacity, no names/symptoms/prescriptions/medical records sent.
- Code computes waiting minutes and appointments remaining/status; AI summarizes operational bottleneck ("7 scheduled, 2 waiting longer than configured operational threshold"), not clinical urgency or treatment. The existing queue action remains with authorized staff.
- Test: no patient personal data in API payload; queue labels and numbers computed server side; no AI-driven patient reprioritization.

## Stretch — Bill Explanation Agent
Use patient's authorized synthetic invoice categories/amounts, code calculates total; AI explains fee categories, never creates/change costs, payment or diagnosis. Empty/missing invoice -> no fabricated bill.
Demo: filter slots, book one, second booking rejected, receptionist queue brief. No real patient data or medical recommendations; synthetic operational demo only.
