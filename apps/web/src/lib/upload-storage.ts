import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from '@/server/errors/app-error';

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
  return process.env.MEDICAL_UPLOAD_DIR ?? join(process.cwd(), 'uploads', 'medical');
}

export function getMaxFileSizeBytes(): number {
  const mb = Number(process.env.MEDICAL_MAX_FILE_SIZE_MB ?? DEFAULT_MAX_FILE_SIZE_MB);
  return Math.max(1, mb) * 1024 * 1024;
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

  if (buffer.length > getMaxFileSizeBytes()) {
    const maxMB = getMaxFileSizeBytes() / (1024 * 1024);
    throw new AppError(422, 'VALIDATION_ERROR', `File is too large. Maximum size is ${maxMB} MB.`);
  }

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
  if (normalized.includes('..') || normalized.startsWith('/') || normalized.includes('\0')) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid storage name.');
  }
  const parts = normalized.split('/');
  for (const part of parts) {
    if (part === '..' || part === '.' || part === '') {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid storage name.');
    }
  }
}

export function resolveStoragePath(storageName: string): string {
  ensureStorageNameSafe(storageName);
  return join(getUploadDir(), storageName);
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
  } catch {
    // File may already be absent; that is not an error.
  }
}

export async function readStoredFile(storageName: string): Promise<Buffer> {
  return readFile(resolveStoragePath(storageName));
}

export async function storedFileExists(storageName: string): Promise<boolean> {
  try {
    await stat(resolveStoragePath(storageName));
    return true;
  } catch {
    return false;
  }
}

export async function listStoredFiles(prefix: string): Promise<string[]> {
  await ensureUploadDir();
  const files = await readdir(getUploadDir());
  return files.filter((name) => name.startsWith(prefix));
}
