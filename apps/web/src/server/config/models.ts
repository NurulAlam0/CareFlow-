// Register every Mongoose model up front. Serverless routes are bundled
// separately, so a route that populates a ref whose model file was never
// imported in that bundle fails with MissingSchemaError on cold starts.
import '../modules/appointments/appointment.model';
import '../modules/appointments/queue-counter.model';
import '../modules/audit/audit-log.model';
import '../modules/auth/session.model';
import '../modules/billing/bill.model';
import '../modules/consultation-records/consultation-record.model';
import '../modules/departments/department.model';
import '../modules/doctors/doctor-profile.model';
import '../modules/follow-ups/follow-up.model';
import '../modules/medical-intake/medical-document.model';
import '../modules/medical-intake/medical-intake.model';
import '../modules/patients/patient-profile.model';
import '../modules/payments/payment-transaction.model';
import '../modules/prescriptions/prescription.model';
import '../modules/schedules/doctor-schedule.model';
import '../modules/schedules/doctor-slot.model';
import '../modules/schedules/schedule-exception.model';
import '../modules/users/invitation.model';
import '../modules/users/user.model';
import '../modules/zoom/zoom-meeting.model';
