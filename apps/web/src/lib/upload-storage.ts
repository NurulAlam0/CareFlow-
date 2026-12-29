import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { AppError } from '@/server/errors/app-error';
import { isSafePrivateMedicalStoragePath } from '@/server/config/private-storage';

export const SUPPORTED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'application/pdf',
]);

export const SUPPORTED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.pdf']);

export const MAGIC_BYTES: Record<string, Buffer> = {
  'image/jpeg': Buffer.from([0xff, 0xd8, 0xff]),
  'image/jpg': Buffer.from([0xff, 0xd8, 0xff]),
  'image/png': Buffer.from([0x89, 0x50, 0x4e, 0x47]),
  'application/pdf': Buffer.from([0x25, 0x50, 0x44, 0x46]),
};

export const DEFAULT_MAX_FILE_SIZE_MB = 10;
export const DEFAULT_MAX_UPLOADS_PER_APPOINTMENT = 10;
const MULTIPART_OVERHEAD_LIMIT_BYTES = 64 * 1024;

function oversizedRequestError(): AppError {
  const maxMB = getMaxFileSizeBytes() / (1024 * 1024);
  return new AppError(422, 'VALIDATION_ERROR', `File is too large. Maximum size is ${maxMB} MB.`);
}

function isMissingFileError(error: unknown): boolean {
  return typeof error === 'object'
    && error !== null
    && 'code' in error
    && error.code === 'ENOENT';
}

export type UploadedFileInfo = {
  originalName: string;
  storageName: string;
  mimeType: string;
  size: number;
  category: string;
  filePath: string;
  buffer: Buffer;
};

export function getUploadDir(): string {
  const configuredDir = process.env.MEDICAL_UPLOAD_DIR;
  const directory = configuredDir ?? join(process.cwd(), 'uploads', 'medical');
  if (!isSafePrivateMedicalStoragePath(directory)) {
    throw new AppError(503, 'MEDICAL_STORAGE_UNAVAILABLE', 'Private medical document storage is not configured.');
  }
  if (
    process.env.NODE_ENV === 'production'
    && (!configuredDir || !isAbsolute(configuredDir) || process.env.MEDICAL_UPLOAD_STORAGE_DURABLE !== 'true')
  ) {
    throw new AppError(503, 'MEDICAL_STORAGE_UNAVAILABLE', 'Private durable medical document storage is not configured.');
  }
  return resolve(/*turbopackIgnore: true*/ directory);
}

export function getMaxFileSizeBytes(): number {
  const mb = Number(process.env.MEDICAL_MAX_FILE_SIZE_MB ?? DEFAULT_MAX_FILE_SIZE_MB);
  return Math.max(1, mb) * 1024 * 1024;
}

export function getMaxMultipartBodyBytes(): number {
  return getMaxFileSizeBytes() + MULTIPART_OVERHEAD_LIMIT_BYTES;
}

export function assertMultipartContentLength(contentLength: string | null): void {
  if (contentLength === null || !/^\d+$/.test(contentLength)) return;
  if (Number(contentLength) > getMaxMultipartBodyBytes()) throw oversizedRequestError();
}

export async function readBoundedMultipartBody(
  stream: ReadableStream<Uint8Array> | null,
): Promise<Buffer> {
  if (!stream) throw new AppError(422, 'VALIDATION_ERROR', 'A file and category are required.');

  const reader = stream.getReader();
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  const maxBytes = getMaxMultipartBodyBytes();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // Keep the size-limit error as the response when stream cancellation fails.
        }
        throw oversizedRequestError();
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, totalBytes);
}

export function getMaxUploadsPerAppointment(): number {
  return Math.max(1, Number(process.env.MEDICAL_MAX_UPLOADS_PER_APPOINTMENT ?? DEFAULT_MAX_UPLOADS_PER_APPOINTMENT));
}

export function getSafeExtension(mimeType: string): string {
  const lower = mimeType.toLowerCase().trim();
  switch (lower) {
    case 'image/jpeg':
    case 'image/jpg':
      return '.jpg';
    case 'image/png':
      return '.png';
    case 'application/pdf':
      return '.pdf';
    default:
      throw new AppError(422, 'VALIDATION_ERROR', `Unsupported file type: ${mimeType}.`);
  }
}

export function validateMagicBytes(buffer: Buffer, mimeType: string): void {
  const expected = MAGIC_BYTES[mimeType.toLowerCase().trim()];
  if (!expected) {
    throw new AppError(422, 'VALIDATION_ERROR', `Unsupported file type: ${mimeType}.`);
  }
  if (buffer.length < expected.length) {
    throw new AppError(422, 'VALIDATION_ERROR', 'File is too small to verify its type.');
  }
  for (let i = 0; i < expected.length; i += 1) {
    if (buffer[i] !== expected[i]) {
      throw new AppError(422, 'VALIDATION_ERROR', 'The file content does not match its declared type.');
    }
  }
}

export function validateUploadedFile(file: File, buffer: Buffer): void {
  const mimeType = file.type.toLowerCase().trim();
  if (!SUPPORTED_MIME_TYPES.has(mimeType)) {
    throw new AppError(422, 'VALIDATION_ERROR', `Unsupported file type: ${file.type}. Use JPG, PNG or PDF.`);
  }

  const extension = '.' + file.name.toLowerCase().trim().split('.').pop()!;
  if (!SUPPORTED_EXTENSIONS.has(extension)) {
    throw new AppError(422, 'VALIDATION_ERROR', `Unsupported file extension: ${extension}. Use .jpg, .jpeg, .png or .pdf.`);
  }

  if (file.size > getMaxFileSizeBytes() || buffer.length > getMaxFileSizeBytes()) throw oversizedRequestError();

  validateMagicBytes(buffer, mimeType);
}

export function generateStorageName(originalName: string, mimeType: string): string {
  const extension = getSafeExtension(mimeType);
  const safeName = `${randomUUID()}${extension}`;
  const hash = createHash('sha256').update(`${originalName}:${Date.now()}:${randomUUID()}`).digest('hex').slice(0, 12);
  return `${hash}-${safeName}`;
}

export function ensureStorageNameSafe(storageName: string): void {
  const normalized = storageName.replace(/\\/g, '/');
  if (
    normalized.includes('..')
    || normalized.includes('/')
    || normalized.includes(':')
    || /[\u0000-\u001f\u007f]/.test(normalized)
    || normalized === ''
  ) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid storage name.');
  }
  if (normalized === '.' || normalized === '..') throw new AppError(400, 'VALIDATION_ERROR', 'Invalid storage name.');
}

export function resolveStoragePath(storageName: string): string {
  ensureStorageNameSafe(storageName);
  return join(/*turbopackIgnore: true*/ getUploadDir(), storageName);
}

export async function ensureUploadDir(): Promise<void> {
  const dir = getUploadDir();
  await mkdir(dir, { recursive: true });
}

export async function storeFile(buffer: Buffer, storageName: string): Promise<void> {
  await ensureUploadDir();
  const filePath = resolveStoragePath(storageName);
  await writeFile(filePath, buffer);
}

export async function removeStoredFile(storageName: string): Promise<void> {
  try {
    await unlink(resolveStoragePath(storageName));
  } catch (error) {
    if (!isMissingFileError(error)) throw error;
  }
}

export async function readStoredFile(storageName: string): Promise<Buffer> {
  return readFile(/*turbopackIgnore: true*/ resolveStoragePath(storageName));
}

export async function storedFileExists(storageName: string): Promise<boolean> {
  try {
    await stat(/*turbopackIgnore: true*/ resolveStoragePath(storageName));
    return true;
  } catch (error) {
    if (isMissingFileError(error)) return false;
    throw error;
  }
}

export async function listStoredFiles(prefix: string): Promise<string[]> {
  await ensureUploadDir();
  const files = await readdir(/*turbopackIgnore: true*/ getUploadDir());
  return files.filter((name) => name.startsWith(prefix));
}
