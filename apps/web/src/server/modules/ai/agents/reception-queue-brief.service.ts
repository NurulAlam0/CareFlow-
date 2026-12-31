import { toHospitalWallTime } from '@/lib/hospital-timezone';
import { AppError } from '@/server/errors/app-error';
import type { AuthContext } from '@/server/auth/authenticate';
import { runAI } from '../ai.service';
import { AI_OUTPUT_CONTRACT } from '../output-contract';
import { EvidenceSchema, type Evidence } from '../ai.validation';
import type { ReceptionQueueBriefInput } from './reception-queue-brief.validation';

const WAITING_QUEUE_STATUSES = ['NOT_CHECKED_IN', 'WAITING'] as const;
const LONG_WAIT_THRESHOLD_MINUTES = 30;

function buildEvidenceIds(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `E${i + 1}`);
}

function minutesBetween(start: Date, end: Date): number {
  return Math.floor((end.getTime() - start.getTime()) / 60_000);
}

export type WaitingAppointment = {
  _id: unknown;
  appointmentDate: string;
  queueStatus: string;
  createdAt: Date | string;
  checkedInAt: Date | string | null;
  doctorId: { _id: unknown; doctorCode?: string | null; departmentIds?: unknown[] } | null;
};

export type DepartmentRow = { _id: unknown; name: string; isActive: boolean };

export type AgentDeps = {
  now?: () => Date;
  listWaitingAppointments?: (date: string) => Promise<WaitingAppointment[]>;
  findDepartments?: (ids: string[]) => Promise<DepartmentRow[]>;
  runAi?: (params: Parameters<typeof runAI>[0]) => Promise<Awaited<ReturnType<typeof runAI>>>;
};

function defaultListWaitingAppointments(date: string): Promise<WaitingAppointment[]> {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Appointment } = require('@/server/modules/appointments/appointment.model');
  return Appointment.find({
    appointmentDate: date,
    queueStatus: { $in: WAITING_QUEUE_STATUSES },
  })
    .populate('doctorId', 'doctorCode departmentIds isActive')
    .lean() as Promise<WaitingAppointment[]>;
}

function defaultFindDepartments(ids: string[]): Promise<DepartmentRow[]> {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Department } = require('@/server/modules/departments/department.model');
  return Department.find({
    _id: { $in: ids },
  }).select('_id name isActive').lean() as Promise<DepartmentRow[]>;
}

export async function runReceptionQueueBriefAgent({
  auth,
  input,
  requestId,
  deps = {},
}: {
  auth: AuthContext;
  input: ReceptionQueueBriefInput;
  requestId: string;
  deps?: AgentDeps;
}) {
  const now = deps.now ?? (() => new Date());
  const listWaitingAppointments = deps.listWaitingAppointments ?? defaultListWaitingAppointments;
  const findDepartments = deps.findDepartments ?? defaultFindDepartments;
  const runAi = deps.runAi ?? runAI;

  const targetDate = input.date ?? toHospitalWallTime(now()).slice(0, 10);

  // 1. Fetch waiting appointments for the hospital-local date.
  const appointments = await listWaitingAppointments(targetDate);

  // 2. No waiting data → no provider call, deterministic fallback.
  if (!appointments.length) {
    return {
      waitingCount: 0,
      longestWaitMinutes: 0,
      doctorWorkload: [],
      departmentWorkload: [],
      evidence: [],
      output: { summary: 'No matching records.', suggestions: [] },
      mode: 'fallback',
      generatedAt: new Date().toISOString(),
    };
  }

  // 3. Calculate queue counts and waiting durations deterministically.
  const referenceTime = now();
  let longestWaitMinutes = 0;
  const doctorCounts = new Map<string, { code: string; count: number; deptId: string | null }>();

  for (const appt of appointments) {
    const doctor = appt.doctorId;
    const doctorId = doctor ? String(doctor._id) : 'unknown';
    const doctorCode = doctor && doctor.doctorCode ? String(doctor.doctorCode) : 'Unknown doctor';
    const deptId = doctor && doctor.departmentIds && doctor.departmentIds.length
      ? String(doctor.departmentIds[0])
      : null;

    // Waiting duration: checked-in patients wait from check-in; not-checked-in from booking time.
    const startedWaiting = appt.checkedInAt ? new Date(appt.checkedInAt) : new Date(appt.createdAt);
    const waitMinutes = minutesBetween(startedWaiting, referenceTime);
    if (waitMinutes > longestWaitMinutes) longestWaitMinutes = waitMinutes;

    const entry = doctorCounts.get(doctorId) ?? { code: doctorCode, count: 0, deptId };
    entry.count += 1;
    doctorCounts.set(doctorId, entry);
  }

  // 4. Load department names for workload aggregates.
  const deptIds = new Set<string>();
  for (const entry of doctorCounts.values()) {
    if (entry.deptId) deptIds.add(entry.deptId);
  }
  const departments = await findDepartments(Array.from(deptIds));
  const departmentMap = new Map(departments.map((d) => [String(d._id), d.name]));

  // 5. Build workload aggregates (doctor → primary department).
  const doctorWorkload = Array.from(doctorCounts.values()).map(({ code, count }) => ({
    doctorCode: code,
    waitingCount: count,
  }));
  const departmentCounts = new Map<string, number>();
  for (const entry of doctorCounts.values()) {
    if (!entry.deptId) continue;
    departmentCounts.set(entry.deptId, (departmentCounts.get(entry.deptId) ?? 0) + entry.count);
  }
  const departmentWorkload = Array.from(departmentCounts.entries()).map(([deptId, count]) => ({
    departmentName: departmentMap.get(deptId) ?? 'Unknown department',
    waitingCount: count,
  }));

  // 6. Generate server-owned evidence IDs and minimum-necessary facts (no patient data).
  const thresholdWarning = longestWaitMinutes >= LONG_WAIT_THRESHOLD_MINUTES;
  const factCount = 2 + doctorWorkload.length + departmentWorkload.length + (thresholdWarning ? 1 : 0);
  const evidenceIds = buildEvidenceIds(factCount);
  const facts: Evidence[] = [];

  facts.push(EvidenceSchema.parse({
    id: evidenceIds[0],
    text: `Waiting queue: ${appointments.length} patients waiting to be seen on ${targetDate}.`,
  }));

  facts.push(EvidenceSchema.parse({
    id: evidenceIds[1],
    text: `Longest waiting duration: ${longestWaitMinutes} minutes.`,
  }));

  let factIndex = 2;
  for (const workload of doctorWorkload) {
    facts.push(EvidenceSchema.parse({
      id: evidenceIds[factIndex],
      text: `Dr. ${workload.doctorCode}: ${workload.waitingCount} patients waiting.`,
    }));
    factIndex += 1;
  }
  for (const workload of departmentWorkload) {
    facts.push(EvidenceSchema.parse({
      id: evidenceIds[factIndex],
      text: `Department ${workload.departmentName}: ${workload.waitingCount} patients waiting.`,
    }));
    factIndex += 1;
  }

  // 7. Operational threshold warning (server-configured).
  if (thresholdWarning) {
    facts.push(EvidenceSchema.parse({
      id: evidenceIds[factIndex],
      text: `Operational warning: longest wait (${longestWaitMinutes} minutes) exceeds threshold (${LONG_WAIT_THRESHOLD_MINUTES} minutes).`,
    }));
  }

  // 8. Call the shared AI gateway.
  let aiResult: Awaited<ReturnType<typeof runAI>>;
  try {
    aiResult = await runAi({
      agent: 'reception-queue-brief',
      task: 'Generate a short operational queue brief for the receptionist, covering the waiting queue, longest wait, doctor/department workload, and threshold warnings.',
      system: 'You are a hospital operations assistant. Only describe real queue facts from the supplied evidence. Do not invent patient names, IDs, wait times, or queue counts. Do not give diagnosis, clinical urgency, or treatment recommendations. Reference evidence IDs exactly as provided. ' + AI_OUTPUT_CONTRACT,
      facts,
      evidenceIds,
      userId: auth.userId,
      requestId,
    });
  } catch {
    return {
      waitingCount: appointments.length,
      longestWaitMinutes,
      doctorWorkload,
      departmentWorkload,
      evidence: facts,
      output: { summary: 'AI unavailable — showing verified records.', suggestions: [] },
      mode: 'fallback',
      generatedAt: new Date().toISOString(),
    };
  }

  // 9. Validate every returned evidence ID against the server-issued allowlist.
  const allowed = new Set(evidenceIds);
  const invalidEvidence = aiResult.output.suggestions.some((suggestion) =>
    suggestion.evidenceIds.some((id) => !allowed.has(id)),
  );
  if (invalidEvidence) {
    return {
      waitingCount: appointments.length,
      longestWaitMinutes,
      doctorWorkload,
      departmentWorkload,
      evidence: facts,
      output: { summary: 'AI unavailable — showing verified records.', suggestions: [] },
      mode: 'fallback',
      generatedAt: new Date().toISOString(),
    };
  }

  return {
    waitingCount: appointments.length,
    longestWaitMinutes,
    doctorWorkload,
    departmentWorkload,
    evidence: aiResult.evidence,
    output: aiResult.output,
    mode: aiResult.mode,
    provider: aiResult.provider,
    model: aiResult.model,
    generatedAt: aiResult.generatedAt,
  };
}
