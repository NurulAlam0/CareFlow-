import { toHospitalWallTime } from '@/lib/hospital-timezone';
import { AppError } from '@/server/errors/app-error';
import type { AuthContext } from '@/server/auth/authenticate';
import { runAI } from '../ai.service';
import { EvidenceSchema, type Evidence } from '../ai.validation';
import type { AppointmentNavigationInput } from './appointment-navigation.validation';

const TIME_PREFERENCE_WINDOWS: Record<string, { start: number; end: number }> = {
  morning: { start: 6 * 60, end: 12 * 60 },
  afternoon: { start: 12 * 60, end: 18 * 60 },
  evening: { start: 18 * 60, end: 22 * 60 },
};

function minutesOfWallTime(isoString: string): number {
  const wall = toHospitalWallTime(isoString);
  const match = /T(\d{2}):(\d{2})/.exec(wall);
  if (!match) return -1;
  return Number(match[1]) * 60 + Number(match[2]);
}

function filterByTimePreference(
  slots: Array<{ _id: string; startsAt: string; endsAt: string }>,
  preference?: string,
) {
  if (!preference || !TIME_PREFERENCE_WINDOWS[preference]) return slots;
  const { start, end } = TIME_PREFERENCE_WINDOWS[preference];
  return slots.filter((slot) => {
    const m = minutesOfWallTime(slot.startsAt);
    return m >= start && m < end;
  });
}

function sortSlotsByTime(slots: Array<{ _id: string; startsAt: string; endsAt: string }>) {
  return [...slots].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

function buildEvidenceIds(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `E${i + 1}`);
}

function buildFacts(
  slots: Array<{ _id: string; startsAt: string; endsAt: string }>,
  evidenceIds: string[],
  departmentName: string,
  doctorName?: string,
): Evidence[] {
  return slots.map((slot, index) => {
    const timeLabel = toHospitalWallTime(slot.startsAt).slice(11, 16);
    const doctorPart = doctorName ? ` with Dr. ${doctorName}` : '';
    return EvidenceSchema.parse({
      id: evidenceIds[index],
      text: `${departmentName}: available slot on ${slot.startsAt.slice(0, 10)} at ${timeLabel}${doctorPart}.`,
    });
  });
}

export type AgentDeps = {
  findDepartment?: (id: string) => Promise<{ _id: string; name: string; isActive: boolean } | null>;
  findDoctor?: (id: string) => Promise<{
    _id: string;
    doctorCode: string;
    departmentIds: unknown[];
    isActive: boolean;
  } | null>;
  findDoctorsInDepartment?: (departmentId: string) => Promise<
    Array<{ _id: string; doctorCode: string; userId: unknown; isActive: boolean }>
  >;
  listAvailableSlots?: (doctorId: string, date: string) => Promise<{
    items: Array<{ _id: string; startsAt: string; endsAt: string }>;
  }>;
  runAi?: (params: Parameters<typeof runAI>[0]) => Promise<Awaited<ReturnType<typeof runAI>>>;
};

function defaultFindDepartment(id: string) {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Department } = require('@/server/modules/departments/department.model');
  return Department.findById(id).select('_id name isActive').lean() as Promise<{ _id: string; name: string; isActive: boolean } | null>;
}

function defaultFindDoctor(id: string) {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { DoctorProfile } = require('@/server/modules/doctors/doctor-profile.model');
  return DoctorProfile.findById(id).select('_id doctorCode departmentIds isActive').lean() as Promise<{
    _id: string;
    doctorCode: string;
    departmentIds: unknown[];
    isActive: boolean;
  } | null>;
}

function defaultFindDoctorsInDepartment(departmentId: string) {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { DoctorProfile } = require('@/server/modules/doctors/doctor-profile.model');
  return DoctorProfile.find({ departmentIds: departmentId, isActive: true })
    .populate('userId', 'fullName role status')
    .lean() as Promise<Array<{ _id: string; doctorCode: string; userId: unknown; isActive: boolean }>>;
}

function defaultListAvailableSlots(doctorId: string, date: string) {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { listAvailableSlots } = require('@/server/modules/schedules/slot-browsing.service');
  return listAvailableSlots(doctorId, date);
}

export async function runAppointmentNavigationAgent({
  auth,
  input,
  requestId,
  deps = {},
}: {
  auth: AuthContext;
  input: AppointmentNavigationInput;
  requestId: string;
  deps?: AgentDeps;
}) {
  const findDepartment = deps.findDepartment ?? defaultFindDepartment;
  const findDoctor = deps.findDoctor ?? defaultFindDoctor;
  const findDoctorsInDepartment = deps.findDoctorsInDepartment ?? defaultFindDoctorsInDepartment;
  const listAvailableSlots = deps.listAvailableSlots ?? defaultListAvailableSlots;
  const runAi = deps.runAi ?? runAI;

  // 1. Verify department exists and is active.
  const department = await findDepartment(input.departmentId);
  if (!department || !department.isActive) {
    throw new AppError(404, 'NOT_FOUND', 'The selected department was not found or is not active.');
  }

  // 2. Determine the target doctor.
  let doctorName: string | undefined;
  let targetDoctorId: string | undefined;

  if (input.doctorId) {
    const doctor = await findDoctor(input.doctorId);
    if (!doctor || !doctor.isActive) {
      throw new AppError(404, 'NOT_FOUND', 'The selected doctor was not found or is not active.');
    }
    const belongsToDepartment = (doctor.departmentIds ?? []).some(
      (id) => String(id) === input.departmentId,
    );
    if (!belongsToDepartment) {
      throw new AppError(403, 'FORBIDDEN', 'The selected doctor is not in the chosen department.');
    }
    doctorName = doctor.doctorCode;
    targetDoctorId = String(doctor._id);
  } else {
    const doctors = await findDoctorsInDepartment(input.departmentId);
    const activeDoctor = doctors.find(
      (d) => d.userId && typeof d.userId === 'object' && (d.userId as any).role === 'doctor' && (d.userId as any).status === 'active',
    );
    if (!activeDoctor) {
      return {
        slots: [],
        evidence: [],
        output: { summary: 'No doctors are available in this department.', suggestions: [] },
        mode: 'fallback',
        generatedAt: new Date().toISOString(),
      };
    }
    doctorName = activeDoctor.doctorCode;
    targetDoctorId = String(activeDoctor._id);
  }

  // 3. Retrieve real available slots using existing slot-browsing rules.
  const doctorSlots = await listAvailableSlots(targetDoctorId!, input.date);
  let slots = doctorSlots.items;

  // 4. Filter and sort by time preference.
  slots = filterByTimePreference(slots, input.timePreference);
  slots = sortSlotsByTime(slots);

  // 5. No slots → no AI call, deterministic fallback.
  if (!slots.length) {
    return {
      slots: [],
      evidence: [],
      output: { summary: 'No matching records.', suggestions: [] },
      mode: 'fallback',
      generatedAt: new Date().toISOString(),
    };
  }

  // 6. Generate server-owned evidence IDs and minimum-necessary facts.
  const evidenceIds = buildEvidenceIds(slots.length);
  const facts = buildFacts(slots, evidenceIds, department.name, doctorName);

  // 7. Call the shared AI gateway.
  let aiResult: Awaited<ReturnType<typeof runAI>>;
  try {
    aiResult = await runAi({
      agent: 'appointment-navigation',
      task: 'Explain available appointment options matching the patient\u2019s department, date and time preference.',
      system: 'You are a helpful hospital appointment assistant. Only describe real available slots from the supplied facts. Do not invent doctors, dates, or slots. Reference evidence IDs exactly as provided.',
      facts,
      evidenceIds,
      userId: auth.userId,
      requestId,
    });
  } catch {
    return {
      slots,
      evidence: [],
      output: { summary: 'AI unavailable — showing verified records.', suggestions: [] },
      mode: 'fallback',
      generatedAt: new Date().toISOString(),
    };
  }

  // 8. Validate every returned evidence ID against the server-issued allowlist.
  const allowed = new Set(evidenceIds);
  const invalidEvidence = aiResult.output.suggestions.some((suggestion) =>
    suggestion.evidenceIds.some((id) => !allowed.has(id)),
  );
  if (invalidEvidence) {
    return {
      slots,
      evidence: [],
      output: { summary: 'AI unavailable — showing verified records.', suggestions: [] },
      mode: 'fallback',
      generatedAt: new Date().toISOString(),
    };
  }

  // 9. Map AI suggestions back to real slot objects by evidence ID position (E1 -> slots[0], etc.).
  const suggestionsWithSlots = aiResult.output.suggestions.map((suggestion) => ({
    ...suggestion,
    slots: suggestion.evidenceIds
      .map((id) => {
        const index = evidenceIds.indexOf(id);
        return index >= 0 ? slots[index] : undefined;
      })
      .filter(Boolean),
  }));

  return {
    slots,
    evidence: aiResult.evidence,
    output: { ...aiResult.output, suggestions: suggestionsWithSlots },
    mode: aiResult.mode,
    provider: aiResult.provider,
    model: aiResult.model,
    generatedAt: aiResult.generatedAt,
  };
}
