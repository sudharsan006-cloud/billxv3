import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BACKEND_ROOT = path.resolve(__dirname, '..');

const schemaPath = path.join(BACKEND_ROOT, 'prisma', 'schema.prisma');
const clientDir = path.join(BACKEND_ROOT, 'node_modules', '.prisma', 'client');
const clientTypesPath = path.join(clientDir, 'index.d.ts');
const hashFilePath = path.join(clientDir, '.billx-schema-hash');

const prismaBin = path.join(
  BACKEND_ROOT,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'prisma.cmd' : 'prisma'
);

if (!fs.existsSync(prismaBin)) {
  console.error('[BillX] Missing backend dependencies. Run "cd backend && npm install" first.');
  process.exit(1);
}

const currentHash = crypto
  .createHash('sha256')
  .update(fs.readFileSync(schemaPath, 'utf8'))
  .digest('hex');

const hasClient = fs.existsSync(clientTypesPath);
const savedHash = fs.existsSync(hashFilePath) ? fs.readFileSync(hashFilePath, 'utf8').trim() : '';

if (
  hasClient &&
  !savedHash &&
  fs.statSync(clientTypesPath).mtimeMs >= fs.statSync(schemaPath).mtimeMs
) {
  fs.writeFileSync(hashFilePath, currentHash, 'utf8');
  process.exit(0);
}

if (!hasClient || savedHash !== currentHash) {
  console.log('[BillX] Prisma schema updated — regenerating Prisma Client...');
  const res = spawnSync(prismaBin, ['generate'], {
    cwd: BACKEND_ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
  fs.mkdirSync(clientDir, { recursive: true });
  fs.writeFileSync(hashFilePath, currentHash, 'utf8');
}
