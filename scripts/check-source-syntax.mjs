/**
 * Syntax-only TypeScript/TSX scan. This is not a type-check or framework build.
 * Run after installing workspace dependencies: npm run check:syntax
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import ts from 'typescript';

const root = path.resolve(import.meta.dirname, '..');
const sourceRoots = [path.join(root, 'apps', 'api'), path.join(root, 'apps', 'web')];
const files = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!['node_modules', '.next', 'dist'].includes(entry.name)) walk(fullPath);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      files.push(fullPath);
    }
  }
}

for (const sourceRoot of sourceRoots) {
  if (fs.existsSync(sourceRoot)) walk(sourceRoot);
}

const diagnostics = [];
for (const fileName of files) {
  const source = fs.readFileSync(fileName, 'utf8');
  const result = ts.transpileModule(source, {
    fileName,
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      jsx: ts.JsxEmit.ReactJSX,
    },
  });
  for (const diagnostic of result.diagnostics ?? []) {
    diagnostics.push({
      file: path.relative(root, fileName),
      message: ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '),
    });
  }
}

console.log(JSON.stringify({ filesChecked: files.length, syntaxDiagnostics: diagnostics }, null, 2));
if (diagnostics.length > 0) process.exitCode = 1;
