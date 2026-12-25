# CareFlow Implementation Status

## Current delivery — Foundation / M0 + starter M1

| Area | Status | Notes |
|---|---|---|
| Workspace structure | Implemented | `apps/web` + `apps/api` npm workspaces |
| API bootstrap | Implemented | Express 5, health routes, request IDs, error envelope |
| MongoDB connection | Implemented | Mongoose connection; replica-set URI expected for transactions |
| Core identity models | Implemented | User, PatientProfile, Session |
| Master data models | Implemented | Department, DoctorProfile |
| Authentication | Starter implemented | Patient registration, login, access token, refresh rotation, logout, `/me`; password-reset delivery and refresh-token reuse-family detection remain pending |
| RBAC | Implemented for starter routes | Server-side auth + role middleware |
| Department CRUD | Implemented | Public active read; Admin create/update/list; department changes and audit events commit in one transaction |
| Admin seed | Implemented | One-time env-driven seed, no public Admin registration |
| Unit tests | Starter included | Pure utility and public-registration validation tests; not executed in this environment |
| Initial UI | Implemented | Login, Patient registration, Forgot Password placeholder, role portal shells, Admin Department page |
| Password reset email | Pending | UI only; delivery/token workflow not configured |
| Staff invitation | Pending | Admin-created/invited staff accounts not yet implemented |
| Doctor CRUD UI/API | Pending | Model foundation included only |
| Schedules / exceptions | Pending | Next milestone |
| Slot materialization | Pending | Next milestone |
| Booking transaction + race test | Pending | Critical checkpoint before feature completion |
| Queue + Socket.IO | Pending | After booking checkpoint |
| Prescriptions | Pending | After queue workflow |
| Invoices / payment ledger | Pending | Initial release: cash/manual payment; no gateway |
| Analytics | Pending | Backend aggregates must be authoritative |
| AI agents | Pending | Add only after deterministic workflows work |

## Next task (M1 continuation)

1. Implement Admin staff invitations and User management.
2. Implement Doctor Profile create/update/list and safe account linking.
3. Implement Patient profile update and verification workflow.
4. Complete forgot/reset password delivery using a configured email provider.
5. Add integration tests for registration/login/refresh/RBAC/department CRUD.

## Validation status

A syntax-only scan was run against 72 TypeScript/TSX source files and found no syntax diagnostics. Dependency installation timed out in this environment, so full TypeScript type-checking, automated test execution, MongoDB connection/integration tests, and Next.js production build have **not** been run. Do not interpret the presence of scripts or code as a passing test result.
