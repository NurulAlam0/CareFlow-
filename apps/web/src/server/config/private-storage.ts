import { isAbsolute, relative, resolve, sep } from 'node:path';

function isWithin(parent: string, candidate: string): boolean {
  const rel = relative(parent, candidate);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

export function isSafePrivateMedicalStoragePath(
  candidate: string,
  applicationRoot = process.cwd(),
): boolean {
  const root = resolve(applicationRoot);
  const target = isAbsolute(candidate) ? resolve(candidate) : resolve(root, candidate);
  const blockedPaths = ['public', '.next', 'static', 'out'].map((path) => resolve(root, path));

  return target !== root && blockedPaths.every((path) => !isWithin(path, target));
}
