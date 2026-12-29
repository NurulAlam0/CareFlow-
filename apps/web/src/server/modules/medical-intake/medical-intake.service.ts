import mongoose from 'mongoose';
import { connectDatabase } from '@/server/config/db';
import { AppError } from '@/server/errors/app-error';
import { AuditLog } from '@/server/modules/audit/audit-log.model';
import { DoctorProfile } from '@/server/modules/doctors/doctor-profile.model';
import { PatientProfile } from '@/server/modules/patients/patient-profile.model';
import { Appointment } from '@/server/modules/appointments/appointment.model';
import { MedicalIntake, MEDICAL_INTAKE_STATUSES } from '@/server/modules/medical-intake/medical-intake.model';
import { MedicalDocument, MEDICAL_DOCUMENT_CATEGORIES } from '@/server/modules/medical-intake/medical-document.model';
import type { AuthContext } from '@/server/auth/authenticate';
import {
  createMedicalIntakeSchema,
  updateMedicalIntakeSchema,
  reviewMedicalIntakeSchema,
  type CreateMedicalIntakeInput,
  type UpdateMedicalIntakeInput,
  type ReviewMedicalIntakeInput,
} from '@/server/modules/medical-intake/medical-intake.validation';
import {
  validateUploadedFile,
  generateStorageName,
  storeFile,
  removeStoredFile,
  readStoredFile,
  getMaxFileSizeBytes,
  getMaxUploadsPerAppointment,
} from '@/lib/upload-storage';

const CONSULTATION_COMPLETED_STATUSES = new Set(['COMPLETED', 'CANCELLED', 'NO_SHOW']);

function isObjectId(value: unknown): value is mongoose.Types.ObjectId {
  return value instanceof mongoose.Types.ObjectId || (typeof value === 'string' && mongoose.isValidObjectId(value));
}

async function resolvePatientProfile(auth: AuthContext): Promise<any> {
  if (auth.role === 'patient') {
    const profile = await PatientProfile.findOne({ userId: auth.userId }).lean();
    if (!profile) throw new AppError(404, 'NOT_FOUND', 'Your patient profile was not found.');
    return profile;
  }
  throw new AppError(403, 'FORBIDDEN', 'Only patients can submit medical information.');
}

async function resolveDoctorProfile(auth: AuthContext): Promise<any> {
  if (auth.role === 'doctor') {
    const profile = await DoctorProfile.findOne({ userId: auth.userId }).lean();
    if (!profile) throw new AppError(404, 'NOT_FOUND', 'Your doctor profile was not found.');
    return profile;
  }
  throw new AppError(403, 'FORBIDDEN', 'Only assigned doctors can review this information.');
}

async function fetchAppointmentAndCheckAccess(auth: AuthContext, appointmentId: string): Promise<any> {
  await connectDatabase();
  if (!mongoose.isValidObjectId(appointmentId)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'A resource identifier is invalid.');
  }

  const appointment = await Appointment.findById(appointmentId).lean();
  if (!appointment) throw new AppError(404, 'NOT_FOUND', 'The appointment was not found.');

  if (auth.role === 'patient') {
    const profile = await PatientProfile.findOne({ userId: auth.userId }).lean();
    if (!profile || String(appointment.patientId) !== String(profile._id)) {
      throw new AppError(404, 'NOT_FOUND', 'The appointment was not found.');
    }
  } else if (auth.role === 'doctor') {
    const profile = await DoctorProfile.findOne({ userId: auth.userId }).lean();
    if (!profile || String(appointment.doctorId) !== String(profile._id)) {
      throw new AppError(403, 'FORBIDDEN', 'You are not assigned to this appointment.');
    }
  } else if (auth.role === 'receptionist') {
    throw new AppError(403, 'FORBIDDEN', 'Private medical details are not available to receptionists.');
  } else if (auth.role === 'admin') {
    throw new AppError(403, 'FORBIDDEN', 'Private medical details require explicit patient or doctor authorization.');
  }

  return appointment;
}

function canModifyIntake(appointment: any, intake: any): boolean {
  if (CONSULTATION_COMPLETED_STATUSES.has(appointment.status)) return false;
  return intake.status === 'draft';
}

function shapeMedicalDocument(document: any) {
  return {
    id: String(document._id),
    appointmentId: String(document.appointmentId),
    originalName: document.originalName,
    mimeType: document.mimeType,
    size: document.size,
    category: document.category,
    createdAt: document.createdAt,
    updatedAt: document.updatedAt,
  };
}

export async function createOrUpdateMedicalIntake(
  auth: AuthContext,
  input: CreateMedicalIntakeInput,
  requestId?: string,
): Promise<{ intake: any; created: boolean }> {
  const appointment = await fetchAppointmentAndCheckAccess(auth, input.appointmentId);
  const profile = await resolvePatientProfile(auth);

  if (CONSULTATION_COMPLETED_STATUSES.has(appointment.status)) {
    throw new AppError(409, 'INVALID_TRANSITION', 'Medical information cannot be changed after the consultation is completed.');
  }

  const session = await mongoose.startSession();
  try {
    let result: { intake: any; created: boolean } | null = null;

    await session.withTransaction(async () => {
      const existing = await MedicalIntake.findOne({ appointmentId: input.appointmentId }).session(session).lean();

      if (existing) {
        if (!canModifyIntake(appointment, existing)) {
          throw new AppError(409, 'INVALID_TRANSITION', 'This medical information can no longer be modified.');
        }
        if (String(existing.patientId) !== String(profile._id)) {
          throw new AppError(403, 'FORBIDDEN', 'You can only modify your own medical information.');
        }

        const updated = await MedicalIntake.findOneAndUpdate(
          { _id: existing._id, status: 'draft' },
          {
            $set: {
              chiefComplaint: input.chiefComplaint,
              symptoms: input.symptoms,
              symptomDuration: input.symptomDuration,
              symptomSeverity: input.symptomSeverity ?? null,
              currentMedications: input.currentMedications,
              allergies: input.allergies,
              medicalHistory: input.medicalHistory,
              previousTreatment: input.previousTreatment,
              additionalInformation: input.additionalInformation,
              status: 'draft',
              submittedAt: null,
              reviewedAt: null,
              reviewedBy: null,
              reviewNotes: null,
              updatedAt: new Date(),
            },
          },
          { new: true, session },
        ).lean();
        if (!updated) {
          throw new AppError(409, 'INVALID_TRANSITION', 'The medical information changed while updating. Please retry.');
        }

        await AuditLog.create([{
          actorUserId: auth.userId,
          action: 'medical.intake.updated',
          resourceType: 'medical-intake',
          resourceId: String(updated._id),
          summary: { appointmentId: input.appointmentId, fields: Object.keys(input) },
          requestId,
        }], { session });

        result = { intake: updated, created: false };
      } else {
        const created = await MedicalIntake.create([{
          appointmentId: input.appointmentId,
          patientId: profile._id,
          chiefComplaint: input.chiefComplaint,
          symptoms: input.symptoms,
          symptomDuration: input.symptomDuration,
          symptomSeverity: input.symptomSeverity ?? null,
          currentMedications: input.currentMedications,
          allergies: input.allergies,
          medicalHistory: input.medicalHistory,
          previousTreatment: input.previousTreatment,
          additionalInformation: input.additionalInformation,
          status: 'draft',
        }], { session });

        const intake = created[0];
        await AuditLog.create([{
          actorUserId: auth.userId,
          action: 'medical.intake.created',
          resourceType: 'medical-intake',
          resourceId: String(intake._id),
          summary: { appointmentId: input.appointmentId, fields: Object.keys(input) },
          requestId,
        }], { session });

        result = { intake, created: true };
      }
    });

    if (!result) throw new AppError(500, 'INTERNAL_ERROR', 'The medical information could not be saved. Please try again.');
    return result;
  } finally {
    await session.endSession();
  }
}

export async function submitMedicalIntake(
  auth: AuthContext,
  appointmentId: string,
  requestId?: string,
): Promise<any> {
  const appointment = await fetchAppointmentAndCheckAccess(auth, appointmentId);
  const profile = await resolvePatientProfile(auth);

  const intake = await MedicalIntake.findOne({ appointmentId }).lean();
  if (!intake) throw new AppError(404, 'NOT_FOUND', 'No medical information was found for this appointment.');
  if (String(intake.patientId) !== String(profile._id)) {
    throw new AppError(403, 'FORBIDDEN', 'You can only submit your own medical information.');
  }
  if (intake.status === 'submitted') {
    throw new AppError(409, 'INVALID_TRANSITION', 'This medical information has already been submitted.');
  }
  if (!canModifyIntake(appointment, intake)) {
    throw new AppError(409, 'INVALID_TRANSITION', 'This medical information can no longer be submitted.');
  }

  const session = await mongoose.startSession();
  try {
    let updated: any = null;

    await session.withTransaction(async () => {
      updated = await MedicalIntake.findOneAndUpdate(
        { _id: intake._id, status: 'draft' },
        { $set: { status: 'submitted', submittedAt: new Date(), updatedAt: new Date() } },
        { new: true, session },
      ).lean();
      if (!updated) {
        throw new AppError(409, 'INVALID_TRANSITION', 'The medical information changed while submitting. Please retry.');
      }

      await AuditLog.create([{
        actorUserId: auth.userId,
        action: 'medical.intake.submitted',
        resourceType: 'medical-intake',
        resourceId: String(updated._id),
        summary: { appointmentId },
        requestId,
      }], { session });
    });

    return updated!;
  } finally {
    await session.endSession();
  }
}

export async function updateMedicalIntake(
  auth: AuthContext,
  appointmentId: string,
  input: UpdateMedicalIntakeInput,
  requestId?: string,
): Promise<any> {
  const appointment = await fetchAppointmentAndCheckAccess(auth, appointmentId);
  const profile = await resolvePatientProfile(auth);

  const intake = await MedicalIntake.findOne({ appointmentId }).lean();
  if (!intake) throw new AppError(404, 'NOT_FOUND', 'No medical information was found for this appointment.');
  if (String(intake.patientId) !== String(profile._id)) {
    throw new AppError(403, 'FORBIDDEN', 'You can only modify your own medical information.');
  }
  if (!canModifyIntake(appointment, intake)) {
    throw new AppError(409, 'INVALID_TRANSITION', 'This medical information can no longer be modified.');
  }

  const updateFields: Record<string, unknown> = { updatedAt: new Date() };
  if (input.chiefComplaint !== undefined) updateFields.chiefComplaint = input.chiefComplaint;
  if (input.symptoms !== undefined) updateFields.symptoms = input.symptoms;
  if (input.symptomDuration !== undefined) updateFields.symptomDuration = input.symptomDuration;
  if (input.symptomSeverity !== undefined) updateFields.symptomSeverity = input.symptomSeverity;
  if (input.currentMedications !== undefined) updateFields.currentMedications = input.currentMedications;
  if (input.allergies !== undefined) updateFields.allergies = input.allergies;
  if (input.medicalHistory !== undefined) updateFields.medicalHistory = input.medicalHistory;
  if (input.previousTreatment !== undefined) updateFields.previousTreatment = input.previousTreatment;
  if (input.additionalInformation !== undefined) updateFields.additionalInformation = input.additionalInformation;
  if (input.status !== undefined) updateFields.status = input.status;

  const session = await mongoose.startSession();
  try {
    let updated: any = null;

    await session.withTransaction(async () => {
      updated = await MedicalIntake.findOneAndUpdate(
        { _id: intake._id, status: 'draft' },
        { $set: updateFields },
        { new: true, session },
      ).lean();
      if (!updated) {
        throw new AppError(409, 'INVALID_TRANSITION', 'The medical information changed while updating. Please retry.');
      }

      await AuditLog.create([{
        actorUserId: auth.userId,
        action: 'medical.intake.updated',
        resourceType: 'medical-intake',
        resourceId: String(updated._id),
        summary: { appointmentId, fields: Object.keys(input) },
        requestId,
      }], { session });
    });

    return updated!;
  } finally {
    await session.endSession();
  }
}

export async function getMedicalIntakeByAppointment(
  auth: AuthContext,
  appointmentId: string,
): Promise<{ intake: any | null; documents: any[] }> {
  const appointment = await fetchAppointmentAndCheckAccess(auth, appointmentId);

  const intake = await MedicalIntake.findOne({ appointmentId }).lean();
  if (!intake) return { intake: null, documents: [] };

  const isAssignedDoctor = auth.role === 'doctor' && String(intake.appointmentId) === String(appointment._id);

  const documents = await MedicalDocument.find({ appointmentId })
    .sort({ createdAt: -1 })
    .lean();

  return {
    intake: {
      ...intake,
      id: String(intake._id),
      _id: undefined,
      // Doctor-only review notes are stripped for patients; only the
      // assigned doctor may see them (admin/receptionist are already denied
      // by fetchAppointmentAndCheckAccess).
      reviewNotes: isAssignedDoctor ? intake.reviewNotes : undefined,
      reviewedBy: isAssignedDoctor ? intake.reviewedBy : undefined,
      reviewedAt: isAssignedDoctor ? intake.reviewedAt : undefined,
    },
    documents: documents.map(shapeMedicalDocument),
  };
}

export async function reviewMedicalIntake(
  auth: AuthContext,
  appointmentId: string,
  input: ReviewMedicalIntakeInput,
  requestId?: string,
): Promise<any> {
  await fetchAppointmentAndCheckAccess(auth, appointmentId);
  const doctorProfile = await resolveDoctorProfile(auth);

  const intake = await MedicalIntake.findOne({ appointmentId }).lean();
  if (!intake) throw new AppError(404, 'NOT_FOUND', 'No medical information was found for this appointment.');
  if (intake.status !== 'submitted') {
    throw new AppError(409, 'INVALID_TRANSITION', 'Only submitted medical information can be reviewed.');
  }

  const session = await mongoose.startSession();
  try {
    let updated: any = null;

    await session.withTransaction(async () => {
      updated = await MedicalIntake.findOneAndUpdate(
        { _id: intake._id, status: 'submitted' },
        {
          $set: {
            status: 'reviewed',
            reviewedAt: new Date(),
            reviewedBy: doctorProfile._id,
            reviewNotes: input.reviewNotes,
            updatedAt: new Date(),
          },
        },
        { new: true, session },
      ).lean();
      if (!updated) {
        throw new AppError(409, 'INVALID_TRANSITION', 'The medical information changed while reviewing. Please retry.');
      }

      await AuditLog.create([{
        actorUserId: auth.userId,
        action: 'medical.intake.reviewed',
        resourceType: 'medical-intake',
        resourceId: String(updated._id),
        summary: { appointmentId },
        requestId,
      }], { session });
    });

    return updated!;
  } finally {
    await session.endSession();
  }
}

export async function uploadMedicalDocument(
  auth: AuthContext,
  appointmentId: string,
  file: File,
  buffer: Buffer,
  category: string,
  requestId?: string,
): Promise<any> {
  const appointment = await fetchAppointmentAndCheckAccess(auth, appointmentId);
  const profile = await resolvePatientProfile(auth);

  if (CONSULTATION_COMPLETED_STATUSES.has(appointment.status)) {
    throw new AppError(409, 'INVALID_TRANSITION', 'Documents cannot be uploaded after the consultation is completed.');
  }

  const intake = await MedicalIntake.findOne({ appointmentId }).lean();
  if (!intake) throw new AppError(404, 'NOT_FOUND', 'No medical information was found for this appointment.');
  if (String(intake.patientId) !== String(profile._id)) {
    throw new AppError(403, 'FORBIDDEN', 'You can only upload documents to your own medical information.');
  }

  if (file.size > getMaxFileSizeBytes()) {
    throw new AppError(422, 'VALIDATION_ERROR', `File is too large. Maximum size is ${getMaxFileSizeBytes() / (1024 * 1024)} MB.`);
  }
  validateUploadedFile(file, buffer);

  const maxUploads = getMaxUploadsPerAppointment();
  if (!MEDICAL_DOCUMENT_CATEGORIES.includes(category as any)) {
    throw new AppError(422, 'VALIDATION_ERROR', `Invalid document category: ${category}.`);
  }

  const storageName = generateStorageName(file.name, file.type);
  await storeFile(buffer, storageName);

  const session = await mongoose.startSession();
  try {
    let document: any = null;

    await session.withTransaction(async () => {
      const uploadLock = await MedicalIntake.findOneAndUpdate(
        { _id: intake._id, patientId: profile._id },
        { $inc: { documentUploadRevision: 1 } },
        { new: true, session },
      ).select('_id').lean();
      if (!uploadLock) {
        throw new AppError(409, 'INVALID_TRANSITION', 'The medical information changed while uploading. Please retry.');
      }

      const existingCount = await MedicalDocument.countDocuments({ appointmentId }).session(session);
      if (existingCount >= maxUploads) {
        throw new AppError(422, 'VALIDATION_ERROR', `Maximum ${maxUploads} documents per appointment.`);
      }

      document = (await MedicalDocument.create([{
        intakeId: intake._id,
        appointmentId,
        patientId: profile._id,
        originalName: file.name,
        storageName,
        mimeType: file.type,
        size: buffer.length,
        category: category as any,
        filePath: storageName,
      }], { session }))[0];

      await AuditLog.create([{
        actorUserId: auth.userId,
        action: 'medical.document.uploaded',
        resourceType: 'medical-document',
        resourceId: String(document._id),
        summary: {
          appointmentId,
          mimeType: file.type,
          size: buffer.length,
          category,
        },
        requestId,
      }], { session });
    });

    return shapeMedicalDocument(document!.toObject());
  } catch (error) {
    await removeStoredFile(storageName);
    throw error;
  } finally {
    await session.endSession();
  }
}

export async function downloadMedicalDocument(
  auth: AuthContext,
  documentId: string,
): Promise<{ buffer: Buffer; document: any }> {
  if (!mongoose.isValidObjectId(documentId)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'A resource identifier is invalid.');
  }

  const document = await MedicalDocument.findById(documentId).lean();
  if (!document) throw new AppError(404, 'NOT_FOUND', 'The document was not found.');

  const appointment = await fetchAppointmentAndCheckAccess(auth, String(document.appointmentId));

  const buffer = await readStoredFile(document.storageName);

  return {
    buffer,
    document: shapeMedicalDocument(document),
  };
}

export async function removeMedicalDocument(
  auth: AuthContext,
  documentId: string,
  requestId?: string,
): Promise<void> {
  if (!mongoose.isValidObjectId(documentId)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'A resource identifier is invalid.');
  }

  const document = await MedicalDocument.findById(documentId).lean();
  if (!document) throw new AppError(404, 'NOT_FOUND', 'The document was not found.');

  const appointment = await fetchAppointmentAndCheckAccess(auth, String(document.appointmentId));
  const profile = await resolvePatientProfile(auth);

  if (String(document.patientId) !== String(profile._id)) {
    throw new AppError(403, 'FORBIDDEN', 'You can only remove your own documents.');
  }
  if (CONSULTATION_COMPLETED_STATUSES.has(appointment.status)) {
    throw new AppError(409, 'INVALID_TRANSITION', 'Documents cannot be removed after the consultation is completed.');
  }

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const deleted = await MedicalDocument.findOneAndDelete(
        { _id: documentId, patientId: profile._id },
        { session },
      ).lean();
      if (!deleted) {
        throw new AppError(409, 'INVALID_TRANSITION', 'The document changed while removing. Please retry.');
      }

      await AuditLog.create([{
        actorUserId: auth.userId,
        action: 'medical.document.removed',
        resourceType: 'medical-document',
        resourceId: documentId,
        summary: {
          appointmentId: String(document.appointmentId),
          category: document.category,
        },
        requestId,
      }], { session });
    });

    await removeStoredFile(document.storageName);
  } finally {
    await session.endSession();
  }
}

export type MedicalIntakeInput = CreateMedicalIntakeInput;
export type MedicalIntakeUpdateInput = UpdateMedicalIntakeInput;
export type MedicalIntakeReviewInput = ReviewMedicalIntakeInput;
