import { z } from 'zod';
import { createMedicalIntakeSchema } from '@/server/modules/medical-intake/medical-intake.validation';

const patientAiMedicalIntakeDataSchema = createMedicalIntakeSchema.omit({ appointmentId: true });

export const patientAiChatSchema = z.object({
  message: z.string().min(1, 'Message is required.').max(1000),
  page: z
    .enum([
      'dashboard',
      'book-appointment',
      'appointments',
      'appointment-detail',
      'queue',
      'prescriptions',
      'invoices',
      'profile',
    ])
    .optional(),
  appointmentId: z.string().optional(),
  doctorId: z.string().optional(),
  date: z.string().optional(),
  slotId: z.string().optional(),
  confirmBooking: z.boolean().optional(),
  reason: z.string().trim().max(500).optional(),
  idempotencyKey: z.string().trim().max(200).optional(),
  confirmMedicalIntake: z.boolean().optional(),
  medicalIntakeData: patientAiMedicalIntakeDataSchema.optional(),
}).strict().superRefine((input, context) => {
  if (input.confirmBooking && !input.slotId) {
    context.addIssue({ code: 'custom', path: ['slotId'], message: 'A selected appointment slot is required to confirm booking.' });
  }
  if (input.confirmMedicalIntake && !input.appointmentId) {
    context.addIssue({ code: 'custom', path: ['appointmentId'], message: 'An appointment is required to save medical information.' });
  }
  if (input.confirmMedicalIntake && !input.medicalIntakeData) {
    context.addIssue({ code: 'custom', path: ['medicalIntakeData'], message: 'Medical information is required to save a draft.' });
  }
});

export type PatientAiChatInput = z.infer<typeof patientAiChatSchema>;

export const patientAiToolSchema = z.object({
  name: z.enum([
    'departments',
    'doctors',
    'availability',
    'appointments',
    'appointmentStatus',
    'payments',
    'medicalIntake',
    'zoom',
    'prescriptions',
    'followUps',
    'bookingPreview',
    'bookAppointment',
  ]),
  input: z.record(z.string(), z.unknown()).default({}),
});

export type PatientAiToolCall = z.infer<typeof patientAiToolSchema>;

export const patientAiIntentSchema = z.object({
  tools: z.array(patientAiToolSchema).min(1),
  summary: z.string().min(1).max(700),
});

export type PatientAiIntent = z.infer<typeof patientAiIntentSchema>;

export const patientAiSearchDoctorsInputSchema = z.object({
  search: z.string().min(1).max(100).optional(),
  departmentId: z.string().optional(),
  specialty: z.string().min(1).max(100).optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(50).default(10),
});

export type PatientAiSearchDoctorsInput = z.infer<typeof patientAiSearchDoctorsInputSchema>;

export const patientAiAvailabilityInputSchema = z.object({
  doctorId: z.string().min(1, 'Doctor is required.'),
  date: z.string().min(1, 'Date is required.'),
  timePreference: z.enum(['morning', 'afternoon', 'evening']).optional(),
});

export type PatientAiAvailabilityInput = z.infer<typeof patientAiAvailabilityInputSchema>;

export const patientAiAppointmentStatusInputSchema = z.object({
  appointmentId: z.string().min(1, 'Appointment is required.'),
});

export type PatientAiAppointmentStatusInput = z.infer<typeof patientAiAppointmentStatusInputSchema>;

export const patientAiPrescriptionInputSchema = z.object({
  appointmentId: z.string().optional(),
});

export type PatientAiPrescriptionInput = z.infer<typeof patientAiPrescriptionInputSchema>;

export const patientAiFollowUpInputSchema = z.object({
  appointmentId: z.string().optional(),
});

export type PatientAiFollowUpInput = z.infer<typeof patientAiFollowUpInputSchema>;
