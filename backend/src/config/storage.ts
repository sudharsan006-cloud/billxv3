import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { del, get, put } from '@vercel/blob';
import { env } from './env';

export type StorageMode = 'local' | 'blob';

export interface PutObjectInput {
  key: string;
  body: Buffer;
  contentType: string;
}

export interface StoredObject {
  stream: NodeJS.ReadableStream;
  contentType?: string;
}

export function getStorageMode(): StorageMode {
  if (env.STORAGE_DRIVER === 'blob') return 'blob';
  if (env.STORAGE_DRIVER === 'local') return 'local';
  return process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID ? 'blob' : 'local';
}

function getUploadRoot(): string {
  return path.resolve(env.UPLOAD_DIR);
}

function normalizeObjectKey(key: string): string {
  const cleaned = key.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('..') || cleaned.includes('\0')) {
    throw new Error('Invalid storage object key');
  }
  return cleaned;
}

function resolveLocalPath(key: string, legacySubdir?: 'site-reports' | 'thumbnails'): string {
  const root = getUploadRoot();
  const normalized = normalizeObjectKey(key);
  const candidate =
    normalized.includes('/') || !legacySubdir
      ? path.resolve(root, normalized)
      : legacySubdir === 'thumbnails'
        ? path.resolve(root, 'site-reports', 'thumbnails', path.basename(normalized))
        : path.resolve(root, 'site-reports', path.basename(normalized));
  if (!candidate.startsWith(root + path.sep)) {
    throw new Error('Storage path traversal blocked');
  }
  return candidate;
}

/**
 * Pluggable private object storage.
 * - Uses Vercel Blob (`access: 'private'`) automatically on Vercel deployments when connected.
 * - Uses local disk lazily inside `UPLOAD_DIR` for local development and tests (never writes at module import).
 * - Designed so swapping to S3/R2 later only requires adding a provider branch here.
 */
export async function putObject(input: PutObjectInput): Promise<string> {
  const key = normalizeObjectKey(input.key);
  if (getStorageMode() === 'blob') {
    await put(key, input.body, {
      access: 'private',
      contentType: input.contentType,
      addRandomSuffix: false,
      allowOverwrite: true,
    });
    return key;
  }

  const targetPath = resolveLocalPath(key);
  const dir = path.dirname(targetPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  await fs.promises.writeFile(targetPath, input.body);
  return key;
}

export async function getObjectStream(
  key: string,
  legacySubdir?: 'site-reports' | 'thumbnails'
): Promise<StoredObject | null> {
  const normalized = normalizeObjectKey(key);
  if (getStorageMode() === 'blob') {
    const result = await get(normalized, { access: 'private' });
    if (!result || result.statusCode !== 200 || !result.stream) {
      return null;
    }
    return {
      stream: Readable.fromWeb(result.stream as import('stream/web').ReadableStream),
      contentType: result.blob?.contentType || undefined,
    };
  }

  const targetPath = resolveLocalPath(normalized, legacySubdir);
  if (!fs.existsSync(targetPath)) {
    return null;
  }
  return {
    stream: fs.createReadStream(targetPath),
  };
}

export async function deleteObject(
  key: string | null | undefined,
  legacySubdir?: 'site-reports' | 'thumbnails'
): Promise<void> {
  if (!key) return;
  try {
    const normalized = normalizeObjectKey(key);
    if (getStorageMode() === 'blob') {
      await del(normalized);
      return;
    }
    const targetPath = resolveLocalPath(normalized, legacySubdir);
    if (fs.existsSync(targetPath)) {
      await fs.promises.unlink(targetPath);
    }
  } catch {
    // Non-fatal cleanup guard
  }
}
