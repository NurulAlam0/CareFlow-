import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  validateMagicBytes,
  validateUploadedFile,
  generateStorageName,
  ensureStorageNameSafe,
  resolveStoragePath,
  getSafeExtension,
  SUPPORTED_MIME_TYPES,
  SUPPORTED_EXTENSIONS,
  DEFAULT_MAX_FILE_SIZE_MB,
  DEFAULT_MAX_UPLOADS_PER_APPOINTMENT,
  assertMultipartContentLength,
  getMaxMultipartBodyBytes,
  getUploadDir,
  readBoundedMultipartBody,
} from '@/lib/upload-storage';
import { createMedicalIntakeSchema } from '@/server/modules/medical-intake/medical-intake.validation';

function makeFile(name: string, type: string, bytes: number[]): File {
  const buffer = Buffer.from(bytes);
  return new File([buffer], name, { type });
}

test('supported MIME types and extensions are defined', () => {
  assert.ok(SUPPORTED_MIME_TYPES.has('image/jpeg'));
  assert.ok(SUPPORTED_MIME_TYPES.has('image/png'));
  assert.ok(SUPPORTED_MIME_TYPES.has('application/pdf'));
  assert.ok(SUPPORTED_EXTENSIONS.has('.jpg'));
  assert.ok(SUPPORTED_EXTENSIONS.has('.jpeg'));
  assert.ok(SUPPORTED_EXTENSIONS.has('.png'));
  assert.ok(SUPPORTED_EXTENSIONS.has('.pdf'));
});

test('default limits are sane', () => {
  assert.equal(DEFAULT_MAX_FILE_SIZE_MB, 10);
  assert.equal(DEFAULT_MAX_UPLOADS_PER_APPOINTMENT, 10);
});

test('multipart content-length is rejected above the bounded request limit', () => {
  const previous = process.env.MEDICAL_MAX_FILE_SIZE_MB;
  process.env.MEDICAL_MAX_FILE_SIZE_MB = '1';
  try {
    assert.throws(() => assertMultipartContentLength(String(getMaxMultipartBodyBytes() + 1)), (error: any) => error.statusCode === 422);
    assert.doesNotThrow(() => assertMultipartContentLength(String(getMaxMultipartBodyBytes())));
  } finally {
    if (previous === undefined) delete process.env.MEDICAL_MAX_FILE_SIZE_MB;
    else process.env.MEDICAL_MAX_FILE_SIZE_MB = previous;
  }
});

test('multipart stream reading cancels when its byte limit is exceeded', async () => {
  const previous = process.env.MEDICAL_MAX_FILE_SIZE_MB;
  process.env.MEDICAL_MAX_FILE_SIZE_MB = '1';
  let chunksPulled = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      chunksPulled += 1;
      controller.enqueue(new Uint8Array(chunksPulled === 1 ? 700 * 1024 : 500 * 1024));
    },
  });

  try {
    await assert.rejects(() => readBoundedMultipartBody(stream), (error: any) => error.statusCode === 422);
    assert.equal(chunksPulled, 2, 'stream is stopped as soon as the configured cap is crossed');
  } finally {
    if (previous === undefined) delete process.env.MEDICAL_MAX_FILE_SIZE_MB;
    else process.env.MEDICAL_MAX_FILE_SIZE_MB = previous;
  }
});

test('manual Medical Intake create payload remains valid and strict', () => {
  const result = createMedicalIntakeSchema.safeParse({
    appointmentId: 'appointment-1',
    chiefComplaint: 'Headache',
    symptoms: 'Recurring headache',
    symptomDuration: 'Two days',
    currentMedications: '',
    allergies: '',
    medicalHistory: '',
    previousTreatment: '',
    additionalInformation: '',
  });
  assert.equal(result.success, true);
  assert.equal(createMedicalIntakeSchema.safeParse({
    appointmentId: 'appointment-1',
    chiefComplaint: 'Headache',
    symptoms: 'Recurring headache',
    symptomDuration: 'Two days',
    patientId: 'client-controlled-patient',
  }).success, false);
});

test('getSafeExtension maps MIME types correctly', () => {
  assert.equal(getSafeExtension('image/jpeg'), '.jpg');
  assert.equal(getSafeExtension('image/jpg'), '.jpg');
  assert.equal(getSafeExtension('image/png'), '.png');
  assert.equal(getSafeExtension('application/pdf'), '.pdf');
  assert.throws(() => getSafeExtension('application/x-executable'));
});

test('validateMagicBytes accepts valid JPEG signature', () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
  assert.doesNotThrow(() => validateMagicBytes(jpeg, 'image/jpeg'));
});

test('validateMagicBytes accepts valid PNG signature', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
  assert.doesNotThrow(() => validateMagicBytes(png, 'image/png'));
});

test('validateMagicBytes accepts valid PDF signature', () => {
  const pdf = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d]);
  assert.doesNotThrow(() => validateMagicBytes(pdf, 'application/pdf'));
});

test('validateMagicBytes rejects mismatched content', () => {
  // PDF bytes but claiming to be JPEG
  const fakeJpeg = Buffer.from([0x25, 0x50, 0x44, 0x46]);
  assert.throws(() => validateMagicBytes(fakeJpeg, 'image/jpeg'));
});

test('validateMagicBytes rejects too-short buffer', () => {
  const tooShort = Buffer.from([0xff]);
  assert.throws(() => validateMagicBytes(tooShort, 'image/jpeg'));
});

test('validateUploadedFile accepts valid JPG', () => {
  const file = makeFile('test.jpg', 'image/jpeg', [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  assert.doesNotThrow(() => validateUploadedFile(file, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])));
});

test('validateUploadedFile accepts valid PNG', () => {
  const file = makeFile('test.png', 'image/png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
  assert.doesNotThrow(() => validateUploadedFile(file, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])));
});

test('validateUploadedFile accepts valid PDF', () => {
  const file = makeFile('test.pdf', 'application/pdf', [0x25, 0x50, 0x44, 0x46, 0x2d]);
  assert.doesNotThrow(() => validateUploadedFile(file, Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d])));
});

test('validateUploadedFile rejects unsupported MIME type', () => {
  const file = makeFile('test.exe', 'application/x-executable', [0x4d, 0x5a]);
  assert.throws(() => validateUploadedFile(file, Buffer.from([0x4d, 0x5a])), /Unsupported file type/);
});

test('validateUploadedFile rejects mismatched extension', () => {
  const file = makeFile('test.txt', 'image/jpeg', [0xff, 0xd8, 0xff]);
  assert.throws(() => validateUploadedFile(file, Buffer.from([0xff, 0xd8, 0xff])), /Unsupported file extension/);
});

test('validateUploadedFile rejects mismatched MIME and signature', () => {
  const file = makeFile('test.jpg', 'image/jpeg', [0x25, 0x50, 0x44, 0x46]); // PDF bytes
  assert.throws(() => validateUploadedFile(file, Buffer.from([0x25, 0x50, 0x44, 0x46])), /does not match its declared type/);
});

test('generateStorageName produces safe name with UUID and extension', () => {
  const name = generateStorageName('report.pdf', 'application/pdf');
  assert.match(name, /^[a-f0-9]{12}-[0-9a-f-]{36}\.pdf$/);
});

test('generateStorageName uses jpg extension for JPEG', () => {
  const name = generateStorageName('photo.jpeg', 'image/jpeg');
  assert.match(name, /\.jpg$/);
});

test('ensureStorageNameSafe rejects path traversal', () => {
  assert.throws(() => ensureStorageNameSafe('../../../etc/passwd'));
  assert.throws(() => ensureStorageNameSafe('..\\..\\windows'));
  assert.throws(() => ensureStorageNameSafe('C:\\private\\document.pdf'));
  assert.throws(() => ensureStorageNameSafe('folder/document.pdf'));
  assert.throws(() => ensureStorageNameSafe('file:name.pdf'));
  assert.throws(() => ensureStorageNameSafe('/absolute/path'));
  assert.throws(() => ensureStorageNameSafe('file\x00name'));
});

test('ensureStorageNameSafe accepts safe names', () => {
  assert.doesNotThrow(() => ensureStorageNameSafe('abc123-def456.jpg'));
  assert.doesNotThrow(() => ensureStorageNameSafe('a-b-c-d-e-f-0123456789.pdf'));
});

test('resolveStoragePath joins upload dir with storage name', () => {
  const path = resolveStoragePath('abc123.jpg');
  assert.ok(path.endsWith('abc123.jpg'));
  assert.ok(path.includes('uploads') || path.includes('.careflow-uploads'));
});

test('production medical storage requires a durable absolute private directory', () => {
  const env = process.env as Record<string, string | undefined>;
  const previous = {
    nodeEnv: env.NODE_ENV,
    uploadDir: env.MEDICAL_UPLOAD_DIR,
    durable: env.MEDICAL_UPLOAD_STORAGE_DURABLE,
  };
  try {
    env.NODE_ENV = 'production';
    env.MEDICAL_UPLOAD_DIR = join(tmpdir(), 'careflow-private-volume');
    env.MEDICAL_UPLOAD_STORAGE_DURABLE = 'false';
    assert.throws(() => getUploadDir(), (error: any) => error.statusCode === 503);

    env.MEDICAL_UPLOAD_STORAGE_DURABLE = 'true';
    assert.equal(getUploadDir(), env.MEDICAL_UPLOAD_DIR);

    env.MEDICAL_UPLOAD_DIR = join(process.cwd(), 'public', 'medical');
    assert.throws(() => getUploadDir(), (error: any) => error.statusCode === 503);
  } finally {
    if (previous.nodeEnv === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = previous.nodeEnv;
    if (previous.uploadDir === undefined) delete env.MEDICAL_UPLOAD_DIR;
    else env.MEDICAL_UPLOAD_DIR = previous.uploadDir;
    if (previous.durable === undefined) delete env.MEDICAL_UPLOAD_STORAGE_DURABLE;
    else env.MEDICAL_UPLOAD_STORAGE_DURABLE = previous.durable;
  }
});
