# CareFlow Demo Guide

## Synthetic demo accounts (password from DEMO_SEED_PASSWORD)
All accounts share the same password set via `DEMO_SEED_PASSWORD`.
- admin.demo@example.test
- doctor.demo@example.test
- doctor2.demo@example.test
- doctor3.demo@example.test
- doctor4.demo@example.test
- receptionist.demo@example.test
- patient.demo@example.test
- patient2.demo@example.test
- patient3.demo@example.test
- patient4.demo@example.test

## Forgot the demo password?
The seed scripts never overwrite an existing user's password. To reset every
demo account (`@example.test`) to a new shared password, set
`DEMO_SEED_ENABLED=true` and a new `DEMO_SEED_PASSWORD` (at least 12
characters) in `apps/web/.env.local` together with the database settings, then
run locally:

```powershell
npm run seed:demo-reset-passwords
```

Only `@example.test` accounts are changed; real accounts are never touched.
Remove `DEMO_SEED_PASSWORD` from the environment when finished.

## Rich demo data
Run `npm run seed:demo-rich --workspace @careflow/web` with `DEMO_SEED_ENABLED=true` and `DEMO_SEED_PASSWORD` set. It creates 5 departments, 4 doctors, 5 patients, weekly schedules (Mon–Sat), 14 days of slots, and ~35 appointments across past/today/future days with mixed queue statuses (NOT_CHECKED_IN, WAITING, CALLED, IN_CONSULTATION, COMPLETED, NO_SHOW), bills (PAID/PARTIALLY_PAID/UNPAID) and prescriptions. The script is idempotent: it resets and rebuilds the demo data on each run.

## Demo sequence
1. Login as admin, manage department/doctor/schedule.
2. Patient views available slots and books one; second booking for same slot rejected.
3. Receptionist checks in patient and manages queue.
4. Doctor creates prescription.
5. Receptionist creates bill.
6. Admin views analytics.
7. Show AI agents and fallback with AI disabled.