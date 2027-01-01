import { toHospitalWallTime } from '@/lib/hospital-timezone';
import { AppError } from '@/server/errors/app-error';
import type { AuthContext } from '@/server/auth/authenticate';
import { runAI } from '../ai.service';
import { AI_OUTPUT_CONTRACT } from '../output-contract';
import type { PatientAiPublicContext } from '../ai.service';
import { EvidenceSchema, type Evidence } from '../ai.validation';
import type { PatientAiChatInput } from './patient-ai.validation';
import {
  createMedicalIntakeSchema,
  updateMedicalIntakeSchema,
  type CreateMedicalIntakeInput,
  type UpdateMedicalIntakeInput,
} from '@/server/modules/medical-intake/medical-intake.validation';

const PAGE_TOOLS: Record<string, string[]> = {
  dashboard: ['appointments', 'payments', 'prescriptions'],
  'book-appointment': ['departments', 'doctors', 'availability'],
  appointments: ['appointments'],
  'appointment-detail': ['appointmentStatus', 'payments', 'prescriptions', 'followUps', 'zoom', 'medicalIntake'],
  queue: ['appointments'],
  prescriptions: ['prescriptions'],
  invoices: ['payments'],
  profile: [],
};

function classifyTools(message: string, page?: string): string[] {
  const tools = new Set<string>();
  const lower = message.toLowerCase();

  if (/(department|specialty|cardiology|neurology|pediatrics|orthopedic)/.test(lower)) tools.add('departments');
  if (/(doctor|dr\.|specialist|physician)/.test(lower)) tools.add('doctors');
  if (/(available|slot|time|book|opening|schedule|free)/.test(lower)) {
    tools.add('availability');
    tools.add('doctors');
  }
  if (/(my appointment|appointments|upcoming|next visit|scheduled|my visits)/.test(lower)) tools.add('appointments');
  if (/(status|state|progress|confirmed|cancelled|completed|booked)/.test(lower)) tools.add('appointmentStatus');
  if (/(payment|pay|bill|paid|invoice|balance|outstanding|fee)/.test(lower)) tools.add('payments');
  if (/(medical|intake|symptom|history|allergy|medication)/.test(lower)) tools.add('medicalIntake');
  if (/(zoom|video|consultation|meeting|online|virtual)/.test(lower)) tools.add('zoom');
  if (/(prescription|medicine|drug|prescribed|meds)/.test(lower)) tools.add('prescriptions');
  if (/(follow.up|followup|follow-up)/.test(lower)) tools.add('followUps');

  // Page context is only a fallback: adding private page tools to a public
  // directory question would force the offline fallback and the AI gateway
  // would never be called.
  if (tools.size === 0 && page && PAGE_TOOLS[page]) {
    for (const t of PAGE_TOOLS[page]) tools.add(t);
  }

  if (tools.size === 0) {
    if (page === 'dashboard') tools.add('appointments');
    else if (page === 'book-appointment') tools.add('departments');
    else tools.add('appointments');
  }

  return Array.from(tools);
}

function timeLabel(iso: string | null): string {
  if (!iso) return '—';
  return toHospitalWallTime(iso).slice(11, 16);
}

function money(minor: number | null, currency = 'BDT'): string {
  if (minor === null || minor === undefined) return '—';
  return `${(minor / 100).toFixed(2)} ${currency}`;
}

function minutesOfWallTime(isoString: string): number {
  const match = /T(\d{2}):(\d{2})/.exec(isoString);
  if (!match) return -1;
  return Number(match[1]) * 60 + Number(match[2]);
}

function buildEvidenceIds(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `E${i + 1}`);
}

function evidence(id: string, text: string): Evidence {
  return EvidenceSchema.parse({ id, text });
}

export type AgentDeps = {
  resolvePatientProfile?: (userId: string) => Promise<{ _id: unknown; patientNumber: string } | null>;
  listDepartments?: () => Promise<Array<{ _id: string; name: string; isActive: boolean }>>;
  listDoctors?: (input: {
    search?: string;
    departmentId?: string;
    specialty?: string;
    page?: number;
    limit?: number;
  }) => Promise<{ items: any[]; pagination: any }>;
  listAvailableSlots?: (doctorId: string, date: string) => Promise<{ items: Array<{ _id: string; startsAt: string; endsAt: string }> }>;
  listAppointments?: (auth: AuthContext) => Promise<{ items: any[]; pagination: any }>;
  getAppointmentById?: (auth: AuthContext, appointmentId: string) => Promise<any | null>;
  listAppointmentPayments?: (auth: AuthContext, appointmentId: string) => Promise<any[]>;
  getMedicalIntakeByAppointment?: (auth: AuthContext, appointmentId: string) => Promise<{ intake: any | null; documents: any[] }>;
  createMedicalIntake?: (auth: AuthContext, input: CreateMedicalIntakeInput) => Promise<any>;
  updateMedicalIntake?: (auth: AuthContext, appointmentId: string, input: UpdateMedicalIntakeInput) => Promise<any>;
  getConsultation?: (auth: AuthContext, appointmentId: string) => Promise<any>;
  listPrescriptions?: (auth: AuthContext) => Promise<{ items: any[]; pagination: any }>;
  listFollowUps?: (auth: AuthContext, appointmentId: string) => Promise<any>;
  bookAppointment?: (auth: AuthContext, input: { slotId: string; reason?: string }) => Promise<any>;
  initiatePaymentSession?: (auth: AuthContext, appointmentId: string) => Promise<PatientAiPaymentSession>;
  runAi?: (params: Parameters<typeof runAI>[0]) => Promise<Awaited<ReturnType<typeof runAI>>>;
};

export type PatientAiServicePorts = {
  listAppointments: (auth: AuthContext, options: { page: number; limit: number }) => Promise<{ items: any[]; pagination: any }>;
  getAppointmentById: (auth: AuthContext, appointmentId: string) => Promise<any | null>;
  listAppointmentPayments: (auth: AuthContext, appointmentId: string) => Promise<any[]>;
  getMedicalIntakeByAppointment: (auth: AuthContext, appointmentId: string) => Promise<{ intake: any | null; documents: any[] }>;
  createOrUpdateMedicalIntake: (auth: AuthContext, input: CreateMedicalIntakeInput) => Promise<any>;
  updateMedicalIntake: (auth: AuthContext, appointmentId: string, input: UpdateMedicalIntakeInput) => Promise<any>;
  getConsultation: (auth: AuthContext, appointmentId: string) => Promise<any>;
  listPrescriptions: (auth: AuthContext, page: number, limit: number) => Promise<{ items: any[]; pagination: any }>;
  listFollowUps: (auth: AuthContext, appointmentId: string) => Promise<any>;
  bookAppointment: (auth: AuthContext, input: { slotId: string; reason?: string }) => Promise<any>;
  initiatePaymentSession: (input: { auth: AuthContext; appointmentId: string }) => Promise<PatientAiPaymentServiceResult>;
};

type PatientAiPaymentSession = {
  transactionId: string;
  status: string;
  checkoutUrl: string;
};

type PatientAiPaymentServiceResult = {
  transaction: { _id: unknown; status: string };
  sessionKey: string;
  checkoutUrl: string;
};

const defaultPatientAiServicePorts: PatientAiServicePorts = {
  listAppointments: (auth, options) => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { listAppointments } = require('@/server/modules/appointments/appointment.service');
    return listAppointments(auth, options);
  },
  getAppointmentById: (auth, appointmentId) => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { getAppointmentById } = require('@/server/modules/appointments/appointment.service');
    return getAppointmentById(auth, appointmentId);
  },
  listAppointmentPayments: (auth, appointmentId) => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { listAppointmentPayments } = require('@/server/modules/payments/payment-status.service');
    return listAppointmentPayments(auth, appointmentId);
  },
  getMedicalIntakeByAppointment: (auth, appointmentId) => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { getMedicalIntakeByAppointment } = require('@/server/modules/medical-intake/medical-intake.service');
    return getMedicalIntakeByAppointment(auth, appointmentId);
  },
  createOrUpdateMedicalIntake: (auth, input) => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { createOrUpdateMedicalIntake } = require('@/server/modules/medical-intake/medical-intake.service');
    return createOrUpdateMedicalIntake(auth, input);
  },
  updateMedicalIntake: (auth, appointmentId, input) => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { updateMedicalIntake } = require('@/server/modules/medical-intake/medical-intake.service');
    return updateMedicalIntake(auth, appointmentId, input);
  },
  getConsultation: (auth, appointmentId) => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { getConsultation } = require('@/server/modules/zoom/zoom-consultation.service');
    return getConsultation(auth, appointmentId);
  },
  listPrescriptions: (auth, page, limit) => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { listPrescriptions } = require('@/server/modules/prescriptions/prescription.service');
    return listPrescriptions(auth, page, limit);
  },
  listFollowUps: (auth, appointmentId) => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { listFollowUps } = require('@/server/modules/follow-ups/follow-up.service');
    return listFollowUps(auth, appointmentId);
  },
  bookAppointment: (auth, input) => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { bookAppointment } = require('@/server/modules/appointments/appointment.service');
    return bookAppointment(auth, input, undefined);
  },
  initiatePaymentSession: (input) => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { initiatePaymentSession } = require('@/server/modules/payments/payment.service');
    return initiatePaymentSession(input);
  },
};

export function createDefaultAgentDeps(services: PatientAiServicePorts = defaultPatientAiServicePorts): AgentDeps {
  return {
    resolvePatientProfile: defaultResolvePatientProfile,
    listDepartments: defaultListDepartments,
    listDoctors: defaultListDoctors,
    listAvailableSlots: defaultListAvailableSlots,
    listAppointments: (auth) => services.listAppointments(auth, { page: 1, limit: 50 }),
    getAppointmentById: (auth, appointmentId) => services.getAppointmentById(auth, appointmentId),
    listAppointmentPayments: (auth, appointmentId) => services.listAppointmentPayments(auth, appointmentId),
    getMedicalIntakeByAppointment: (auth, appointmentId) => services.getMedicalIntakeByAppointment(auth, appointmentId),
    createMedicalIntake: (auth, input) => services.createOrUpdateMedicalIntake(auth, input),
    updateMedicalIntake: (auth, appointmentId, input) => services.updateMedicalIntake(auth, appointmentId, input),
    getConsultation: (auth, appointmentId) => services.getConsultation(auth, appointmentId),
    listPrescriptions: (auth) => services.listPrescriptions(auth, 1, 50),
    listFollowUps: (auth, appointmentId) => services.listFollowUps(auth, appointmentId),
    bookAppointment: (auth, input) => services.bookAppointment(auth, input),
    initiatePaymentSession: async (auth, appointmentId) => {
      const result = await services.initiatePaymentSession({ auth, appointmentId });
      return {
        transactionId: String(result.transaction._id),
        status: result.transaction.status,
        checkoutUrl: result.checkoutUrl,
      };
    },
  };
}

function defaultResolvePatientProfile(userId: string) {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { PatientProfile } = require('@/server/modules/patients/patient-profile.model');
  return PatientProfile.findOne({ userId }).select('_id patientNumber').lean() as Promise<{ _id: unknown; patientNumber: string } | null>;
}

function defaultListDepartments() {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Department } = require('@/server/modules/departments/department.model');
  return Department.find({ isActive: true }).select('_id name isActive').sort({ name: 1 }).lean() as Promise<Array<{ _id: string; name: string; isActive: boolean }>>;
}

function defaultListDoctors(input: { search?: string; departmentId?: string; specialty?: string; page?: number; limit?: number }) {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { listDoctors } = require('@/server/modules/doctors/doctor.service');
  return listDoctors({
    search: input.search,
    departmentId: input.departmentId,
    isAdmin: false,
    includeInactive: false,
    page: input.page ?? 1,
    limit: input.limit ?? 10,
  });
}

function defaultListAvailableSlots(doctorId: string, date: string) {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { listAvailableSlots } = require('@/server/modules/schedules/slot-browsing.service');
  return listAvailableSlots(doctorId, date);
}

/* ------------------------------------------------------------------ */
/* Tool implementations                                               */
/* ------------------------------------------------------------------ */

async function toolDepartments(deps: AgentDeps): Promise<{ data: any; facts: Evidence[] }> {
  const listDepartments = deps.listDepartments ?? defaultListDepartments;
  const items = await listDepartments();
  const ids = buildEvidenceIds(items.length);
  const facts: Evidence[] = items.map((d: any, i: number) => evidence(ids[i], `${d.name} department is ${d.isActive ? 'active' : 'inactive'}.`));
  return {
    data: {
      departments: items.map((d: any) => ({ id: String(d._id), name: d.name, isActive: d.isActive })),
    },
    facts,
  };
}

async function toolDoctors(deps: AgentDeps, input: any): Promise<{ data: any; facts: Evidence[] }> {
  const listDoctors = deps.listDoctors ?? defaultListDoctors;
  const { search, departmentId, specialty, page = 1, limit = 10 } = input;
  const result = await listDoctors({ search, departmentId, specialty, page, limit });
  const items = result.items ?? [];
  const ids = buildEvidenceIds(items.length);
  const facts: Evidence[] = items.map((d: any, i: number) => {
    const dept = Array.isArray(d.departmentIds) && d.departmentIds.length ? String((d.departmentIds as any[])[0]?.name ?? 'Unknown department') : 'Unknown department';
    return evidence(ids[i], `Dr. ${d.doctorCode} (${dept}) ${d.isActive !== false ? 'is active' : 'is not active'}.`);
  });
  return {
    data: {
      doctors: items.map((d: any) => ({
        id: String(d._id),
        doctorCode: d.doctorCode,
        specialty: d.specialty,
        isActive: d.isActive,
        departmentIds: d.departmentIds,
      })),
      pagination: result.pagination,
    },
    facts,
  };
}

async function toolAvailability(deps: AgentDeps, input: any): Promise<{ data: any; facts: Evidence[] }> {
  const listAvailableSlots = deps.listAvailableSlots ?? defaultListAvailableSlots;
  const { doctorId, date, timePreference } = input;
  const result = await listAvailableSlots(doctorId, date);
  const items = result.items ?? [];
  let slots = items;
  if (timePreference) {
    const windows: Record<string, { start: number; end: number }> = {
      morning: { start: 6 * 60, end: 12 * 60 },
      afternoon: { start: 12 * 60, end: 18 * 60 },
      evening: { start: 18 * 60, end: 22 * 60 },
    };
    const w = windows[timePreference];
    if (w) {
      slots = items.filter((s: any) => {
        const m = minutesOfWallTime(s.startsAt);
        return m >= w.start && m < w.end;
      });
    }
  }
  slots = [...slots].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const ids = buildEvidenceIds(slots.length);
  const facts: Evidence[] = slots.map((s: any, i: number) => {
    const label = toHospitalWallTime(s.startsAt).slice(11, 16);
    return evidence(ids[i], `Available slot on ${s.startsAt.slice(0, 10)} at ${label}.`);
  });
  return {
    data: {
      slots: slots.map((s: any) => ({ id: String(s._id), startsAt: s.startsAt, endsAt: s.endsAt })),
      date,
    },
    facts,
  };
}

async function toolAppointments(deps: AgentDeps, auth: AuthContext): Promise<{ data: any; facts: Evidence[] }> {
  const listAppointments = deps.listAppointments!;
  const result = await listAppointments(auth);
  const items = result.items ?? [];
  const upcoming = items.filter((a: any) => ['BOOKED', 'CONFIRMED'].includes(a.status));
  const ids = buildEvidenceIds(Math.max(1, items.length));
  const facts: Evidence[] = [];
  if (items.length === 0) {
    facts.push(evidence(ids[0], 'You have no appointments on record.'));
  } else {
    facts.push(evidence(ids[0], `You have ${items.length} appointment(s) on record, ${upcoming.length} upcoming.`));
    for (let i = 1; i < items.length && i < ids.length; i += 1) {
      const a = items[i - 1];
      const doctor = a.doctor ? (a.doctor.fullName ?? `Dr. ${a.doctor.doctorCode ?? 'Doctor'}`) : 'Doctor';
      const dept = a.department ? a.department.name : '—';
      facts.push(evidence(ids[i], `Appointment #${a.serialNumber ?? '—'} on ${a.appointmentDate} ${timeLabel(a.startsAt)}–${timeLabel(a.endsAt)} with ${doctor} (${dept}), status ${a.status}.`));
    }
  }
  return {
    data: {
      appointments: items.map((a: any) => ({
        id: String(a.id),
        serialNumber: a.serialNumber,
        status: a.status,
        appointmentDate: a.appointmentDate,
        startsAt: a.startsAt,
        endsAt: a.endsAt,
        doctor: a.doctor,
        department: a.department,
        queueStatus: a.queueStatus,
      })),
      pagination: result.pagination,
    },
    facts,
  };
}

async function toolAppointmentStatus(deps: AgentDeps, auth: AuthContext, appointmentId: string): Promise<{ data: any; facts: Evidence[] }> {
  const getAppointmentById = deps.getAppointmentById!;
  const appointment = await getAppointmentById(auth, appointmentId);
  if (!appointment) throw new AppError(404, 'NOT_FOUND', 'The appointment was not found.');
  const ids = buildEvidenceIds(1);
  const doctor = appointment.doctor ? (appointment.doctor.fullName ?? `Dr. ${appointment.doctor.doctorCode ?? 'Doctor'}`) : 'Doctor';
  const dept = appointment.department ? appointment.department.name : '—';
  const facts: Evidence[] = [evidence(ids[0], `Appointment #${appointment.serialNumber ?? '—'} on ${appointment.appointmentDate} ${timeLabel(appointment.startsAt)}–${timeLabel(appointment.endsAt)} with ${doctor} (${dept}), status ${appointment.status}.`)];
  return {
    data: {
      appointment: {
        id: String(appointment.id),
        serialNumber: appointment.serialNumber,
        status: appointment.status,
        appointmentDate: appointment.appointmentDate,
        startsAt: appointment.startsAt,
        endsAt: appointment.endsAt,
        doctor: appointment.doctor,
        department: appointment.department,
        queueStatus: appointment.queueStatus,
        checkedInAt: appointment.checkedInAt,
      },
    },
    facts,
  };
}

async function toolPayments(deps: AgentDeps, auth: AuthContext, appointmentId: string): Promise<{ data: any; facts: Evidence[] }> {
  const listAppointmentPayments = deps.listAppointmentPayments!;
  const transactions = await listAppointmentPayments(auth, appointmentId);
  const ids = buildEvidenceIds(transactions.length);
  const facts: Evidence[] = transactions.map((t: any, i: number) => {
    const paid = t.status === 'paid';
    return evidence(ids[i], `Payment for your appointment is ${t.status} (${money(t.amountMinor, t.currency)}).${paid ? ' Paid.' : ' Not yet paid.'}`);
  });
  if (transactions.length === 0) {
    facts.push(evidence('E1', 'No payment transactions found for this appointment.'));
  }
  return {
    data: {
      payments: transactions.map((t: any) => ({
        id: String(t.id),
        status: t.status,
        amountMinor: t.amountMinor,
        currency: t.currency,
        paidAt: t.paidAt,
      })),
    },
    facts,
  };
}

async function toolMedicalIntake(deps: AgentDeps, auth: AuthContext, appointmentId: string): Promise<{ data: any; facts: Evidence[] }> {
  const getMedicalIntakeByAppointment = deps.getMedicalIntakeByAppointment!;
  const result = await getMedicalIntakeByAppointment(auth, appointmentId);
  const intake = result.intake;
  const ids = buildEvidenceIds(1);
  if (!intake) {
    return { data: { intake: null }, facts: [evidence(ids[0], 'No medical information has been recorded for this appointment.')] };
  }
  const status = intake.status ?? 'unknown';
  return {
    data: {
      intake: {
        id: String(intake._id),
        status,
        chiefComplaint: intake.chiefComplaint ?? null,
        submittedAt: intake.submittedAt ?? null,
        reviewedAt: intake.reviewedAt ?? null,
      },
    },
    facts: [evidence(ids[0], `Medical information for this appointment has status: ${status}.`)],
  };
}

async function toolZoom(deps: AgentDeps, auth: AuthContext, appointmentId: string): Promise<{ data: any; facts: Evidence[] }> {
  const getConsultation = deps.getConsultation!;
  const consultation = await getConsultation(auth, appointmentId);
  const ids = buildEvidenceIds(1);
  const meeting = consultation.meeting;
  const eligible = consultation.eligibility?.eligible ?? false;
  const reason = consultation.eligibility?.reason ?? null;
  if (!meeting) {
    return {
      data: { consultation: { state: consultation.state, eligible, reason } },
      facts: [evidence(ids[0], `Video consultation for this appointment: ${reason ?? 'not available'}.`)],
    };
  }
  return {
    data: {
      consultation: {
        state: consultation.state,
        meeting: {
          topic: meeting.topic,
          startsAt: meeting.startsAt,
          endsAt: meeting.endsAt,
          joinUrl: meeting.joinUrl,
          zoomStatus: meeting.zoomStatus,
        },
        eligible,
        reason,
      },
    },
    facts: [evidence(ids[0], `Video consultation is ${consultation.state}.${reason ? ` ${reason}` : ''}`)],
  };
}

async function toolPrescriptions(deps: AgentDeps, auth: AuthContext): Promise<{ data: any; facts: Evidence[] }> {
  const listPrescriptions = deps.listPrescriptions!;
  const result = await listPrescriptions(auth);
  const items = result.items ?? [];
  const ids = buildEvidenceIds(items.length);
  const facts: Evidence[] = [];
  if (items.length === 0) {
    facts.push(evidence(ids[0], 'You have no finalized prescriptions on record.'));
  } else {
    facts.push(evidence(ids[0], `You have ${items.length} finalized prescription(s).`));
    for (let i = 1; i < items.length && i < ids.length; i += 1) {
      const p = items[i - 1];
      facts.push(evidence(ids[i], `Finalized prescription from your visit on ${p.createdAt ? new Date(p.createdAt).toISOString().slice(0, 10) : 'an earlier date'}.`));
    }
  }
  return {
    data: {
      prescriptions: items.map((p: any) => ({
        id: String(p._id),
        status: p.status,
        notes: p.notes,
        items: p.items,
        createdAt: p.createdAt,
        doctor: p.doctor,
      })),
      pagination: result.pagination,
    },
    facts,
  };
}

async function toolFollowUps(deps: AgentDeps, auth: AuthContext, appointmentId: string): Promise<{ data: any; facts: Evidence[] }> {
  const listFollowUps = deps.listFollowUps!;
  const result = await listFollowUps(auth, appointmentId);
  const items = result.items ?? [];
  const ids = buildEvidenceIds(items.length);
  const facts: Evidence[] = [];
  if (items.length === 0) {
    facts.push(evidence(ids[0], 'No follow-up recommendations for this appointment.'));
  } else {
    facts.push(evidence(ids[0], `You have ${items.length} follow-up recommendation(s) for this appointment.`));
    for (let i = 1; i < items.length && i < ids.length; i += 1) {
      const f = items[i - 1];
      facts.push(evidence(ids[i], `Follow-up suggested for ${new Date(f.suggestedAt).toISOString().slice(0, 10)}: ${f.reason}. Status: ${f.status}.`));
    }
  }
  return {
    data: {
      followUps: items.map((f: any) => ({
        id: String(f._id),
        status: f.status,
        reason: f.reason,
        suggestedAt: f.suggestedAt,
        instructions: f.instructions,
        bookedAppointmentId: f.bookedAppointmentId,
      })),
      bookedAppointment: result.bookedAppointment,
    },
    facts,
  };
}

/* ------------------------------------------------------------------ */
/* Orchestrator                                                       */
/* ------------------------------------------------------------------ */

export type PatientAiResult = {
  output: { summary: string; suggestions: Array<{ text: string; evidenceIds: string[] }> };
  evidence: Evidence[];
  mode: 'live' | 'fallback';
  provider?: string;
  model?: string;
  generatedAt: string;
  toolData: Record<string, any>;
  toolsCalled: string[];
};

const PUBLIC_PATIENT_AI_TOOLS = new Set(['departments', 'doctors', 'availability']);

function buildPublicContext(
  input: PatientAiChatInput,
  toolsCalled: string[],
  toolData: Record<string, any>,
): PatientAiPublicContext {
  const context: PatientAiPublicContext = {
    intents: toolsCalled.filter((tool) => PUBLIC_PATIENT_AI_TOOLS.has(tool)) as PatientAiPublicContext['intents'],
  };
  if (input.page === 'book-appointment') context.page = input.page;
  if (toolData.departments) {
    context.activeDepartmentCount = Math.min(toolData.departments.departments.length, 100);
  }
  if (toolData.doctors) {
    context.activeDoctorCount = Math.min(toolData.doctors.doctors.length, 1000);
  }
  if (toolData.availability) {
    const slots = Array.isArray(toolData.availability.slots) ? toolData.availability.slots : [];
    context.availableSlots = slots.slice(0, 50).map((slot: { startsAt: string }) => {
      const localTime = toHospitalWallTime(slot.startsAt);
      return { date: localTime.slice(0, 10), time: localTime.slice(11, 16) };
    });
  }
  return context;
}

export async function runPatientAiAgent({
  auth,
  input,
  requestId,
  deps = {},
}: {
  auth: AuthContext;
  input: PatientAiChatInput;
  requestId: string;
  deps?: AgentDeps;
}): Promise<PatientAiResult> {
  if (auth.role !== 'patient') {
    throw new AppError(403, 'FORBIDDEN', 'Only patients can use the Patient AI copilot.');
  }

  deps = { ...createDefaultAgentDeps(), ...deps };

  const resolvePatientProfile = deps.resolvePatientProfile ?? defaultResolvePatientProfile;
  const profile = await resolvePatientProfile(auth.userId);
  if (!profile) {
    return {
      output: { summary: 'Your patient profile was not found.', suggestions: [] },
      evidence: [],
      mode: 'fallback',
      generatedAt: new Date().toISOString(),
      toolData: {},
      toolsCalled: [],
    };
  }
  // Booking action (Prompt 35B). Only executes when explicitly confirmed.
  let bookingResult: any = null;
  let paymentSession: PatientAiPaymentSession | null = null;
  let paymentError: { code: string; message: string } | null = null;
  if (input.slotId && input.confirmBooking === true) {
    const bookAppointment = deps.bookAppointment!;
    try {
      bookingResult = await bookAppointment(auth, { slotId: input.slotId, reason: input.reason });
      // Revalidate: appointment created as BOOKED (unconfirmed). Hand off to payment.
      const apptId = bookingResult?.appointment?.id;
      if (apptId) {
        const initiate = deps.initiatePaymentSession!;
        try {
          paymentSession = await initiate(auth, apptId);
        } catch (error) {
          paymentError = error instanceof AppError
            ? { code: error.code, message: error.message }
            : {
                code: 'PAYMENT_SESSION_UNAVAILABLE',
                message: 'Your appointment was booked, but a payment session could not be started. Open My Appointments to retry payment.',
              };
        }
      }
    } catch (error: any) {
      bookingResult = { error: error?.message ?? 'Booking failed', code: error?.code };
    }
  } else if (input.slotId) {
    // This is only an acknowledgement; booking is revalidated atomically on confirmation.
    bookingResult = { preview: true, slotId: input.slotId };
  }

  // Medical Intake is saved locally through the authenticated CareFlow service.
  if (input.confirmMedicalIntake === true) {
    let medicalIntakeResult: any;
    try {
      if (!input.appointmentId || !input.medicalIntakeData) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Appointment and medical information are required to save a draft.');
      }

      const getMI = deps.getMedicalIntakeByAppointment!;
      const existing = await getMI(auth, input.appointmentId);
      if (existing.intake) {
        if (existing.intake.status !== 'draft') {
          throw new AppError(409, 'INVALID_TRANSITION', 'Only a draft medical intake can be updated.');
        }
        const updateInput = updateMedicalIntakeSchema.parse(input.medicalIntakeData);
        const updateMI = deps.updateMedicalIntake!;
        medicalIntakeResult = await updateMI(auth, input.appointmentId, updateInput);
      } else {
        const createInput = createMedicalIntakeSchema.parse({
          appointmentId: input.appointmentId,
          ...input.medicalIntakeData,
        });
        const createMI = deps.createMedicalIntake!;
        medicalIntakeResult = await createMI(auth, createInput);
      }
    } catch (error: any) {
      medicalIntakeResult = { error: error?.message ?? 'Save failed', code: error?.code };
    }

    return {
      output: {
        summary: medicalIntakeResult?.error
          ? 'The draft could not be saved. Review the form and try again.'
          : 'Your medical information draft was saved securely in CareFlow.',
        suggestions: [],
      },
      evidence: [],
      mode: 'fallback',
      generatedAt: new Date().toISOString(),
      toolData: { medicalIntakeSave: medicalIntakeResult },
      toolsCalled: ['medicalIntake'],
    };
  }

  // 1. Classify intent -> select tools.
  const toolsCalled = classifyTools(input.message, input.page);

  // 2. Resolve appointment context if provided.
  let appointmentContext: any = null;
  if (input.appointmentId) {
    const getAppointmentById = deps.getAppointmentById!;
    try {
      appointmentContext = await getAppointmentById(auth, input.appointmentId);
    } catch {
      appointmentContext = null;
    }
  }

  // 3. Execute selected read-only tools.
  const toolData: Record<string, any> = {};
  const allFacts: Evidence[] = [];
  let factIndex = 0;

  for (const toolName of toolsCalled) {
    let data: any = null;
    let facts: Evidence[] = [];

    try {
      switch (toolName) {
        case 'departments': {
          const r = await toolDepartments(deps);
          data = r.data; facts = r.facts; break;
        }
        case 'doctors': {
          const r = await toolDoctors(deps, {});
          data = r.data; facts = r.facts; break;
        }
        case 'availability': {
          const doctorId = input.doctorId || (appointmentContext ? String(appointmentContext.doctorId) : '');
          const date = input.date || (appointmentContext ? appointmentContext.appointmentDate : new Date().toISOString().slice(0, 10));
          const r = doctorId ? await toolAvailability(deps, { doctorId, date }) : { data: {}, facts: [] };
          data = r.data; facts = r.facts; break;
        }
        case 'appointments': {
          const r = await toolAppointments(deps, auth);
          data = r.data; facts = r.facts; break;
        }
        case 'appointmentStatus': {
          const id = input.appointmentId;
          if (!id) break;
          const r = await toolAppointmentStatus(deps, auth, id);
          data = r.data; facts = r.facts; break;
        }
        case 'payments': {
          const id = input.appointmentId;
          if (!id) break;
          const r = await toolPayments(deps, auth, id);
          data = r.data; facts = r.facts; break;
        }
        case 'medicalIntake': {
          const id = input.appointmentId;
          if (!id) break;
          const r = await toolMedicalIntake(deps, auth, id);
          data = r.data; facts = r.facts; break;
        }
        case 'zoom': {
          const id = input.appointmentId;
          if (!id) break;
          const r = await toolZoom(deps, auth, id);
          data = r.data; facts = r.facts; break;
        }
        case 'prescriptions': {
          const r = await toolPrescriptions(deps, auth);
          data = r.data; facts = r.facts; break;
        }
        case 'followUps': {
          const id = input.appointmentId;
          if (!id) break;
          const r = await toolFollowUps(deps, auth, id);
          data = r.data; facts = r.facts; break;
        }
      }
    } catch {
      // Tool failures are not fatal: skip the tool and continue with others.
    }

    if (data) toolData[toolName] = data;
    for (let i = 0; i < facts.length; i += 1) {
      facts[i] = evidence(`E${factIndex + i + 1}`, facts[i].text);
    }
    factIndex += facts.length;
    allFacts.push(...facts);
  }

  if (bookingResult) toolData.booking = bookingResult;
  if (paymentSession) toolData.paymentSession = paymentSession;
  if (paymentError) toolData.paymentError = paymentError;

  // Private records and user-authored text remain inside CareFlow. The gateway
  // receives only a typed context of public directory/availability aggregates.
  const hasPrivateTool = toolsCalled.some((tool) => !PUBLIC_PATIENT_AI_TOOLS.has(tool));
  const patientAiPublicContext = buildPublicContext(input, toolsCalled, toolData);
  const hasPublicContext = patientAiPublicContext.activeDepartmentCount !== undefined
    || patientAiPublicContext.activeDoctorCount !== undefined
    || (patientAiPublicContext.availableSlots?.length ?? 0) > 0;

  if (!allFacts.length || hasPrivateTool || !hasPublicContext) {
    return {
      output: {
        summary: allFacts.length
          ? 'Your verified CareFlow records are shown below. Medical questions should be discussed with your doctor.'
          : 'No matching records.',
        suggestions: [],
      },
      evidence: allFacts,
      mode: 'fallback',
      generatedAt: new Date().toISOString(),
      toolData,
      toolsCalled,
    };
  }

  // 5. Call the shared AI gateway.
  const runAi = deps.runAi ?? runAI;
  let aiResult: Awaited<ReturnType<typeof runAI>>;
  try {
    aiResult = await runAi({
      agent: 'patient-ai',
      task: 'Summarize the supplied public directory and availability information.',
      system: 'Describe only the supplied public directory and availability information. Do not diagnose or provide treatment advice. ' + AI_OUTPUT_CONTRACT,
      facts: [],
      evidenceIds: [],
      userId: auth.userId,
      requestId,
      patientAiPublicContext,
    });
  } catch {
    return {
      output: { summary: 'AI unavailable — showing verified records.', suggestions: [] },
      evidence: allFacts,
      mode: 'fallback',
      generatedAt: new Date().toISOString(),
      toolData,
      toolsCalled,
    };
  }

  // 6. Validate evidence IDs against server-issued allowlist.
  const safeEvidence = aiResult.evidence;
  const allowed = new Set(safeEvidence.map((f) => f.id));
  const invalidEvidence = aiResult.output.suggestions.some((suggestion) =>
    suggestion.evidenceIds.some((id) => !allowed.has(id)),
  );
  if (invalidEvidence) {
    return {
      output: { summary: 'AI unavailable — showing verified records.', suggestions: [] },
      evidence: allFacts,
      mode: 'fallback',
      generatedAt: new Date().toISOString(),
      toolData,
      toolsCalled,
    };
  }

  return {
    output: aiResult.output,
    evidence: safeEvidence,
    mode: aiResult.mode,
    provider: aiResult.provider,
    model: aiResult.model,
    generatedAt: aiResult.generatedAt,
    toolData,
    toolsCalled,
  };
}
