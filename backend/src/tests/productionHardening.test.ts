import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { v4 as uuidv4 } from 'uuid';
import { isAllowedCorsOrigin } from '../middleware/security';
import { deleteObject, getObjectStream, getStorageMode, putObject } from '../config/storage';

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    $queryRawUnsafe: vi.fn(),
  },
}));

vi.mock('../config/prisma', () => ({ prisma: prismaMock }));

const { createApp } = await import('../app');
const app = createApp();

async function readStreamToString(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

describe('Production Hardening — CORS, Storage, Health & Security', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.BLOB_READ_WRITE_TOKEN;
    delete process.env.BLOB_STORE_ID;
  });

  it('allows same-origin production/preview hosts and rejects third-party origins', () => {
    expect(isAllowedCorsOrigin(undefined, 'billx-v3.vercel.app')).toBe(true);
    expect(isAllowedCorsOrigin('https://billx-v3.vercel.app', 'billx-v3.vercel.app')).toBe(true);
    expect(
      isAllowedCorsOrigin(
        'https://billx-v3-git-feature-team.vercel.app',
        'billx-v3-git-feature-team.vercel.app'
      )
    ).toBe(true);
    expect(isAllowedCorsOrigin('http://localhost:5173', 'localhost:5000')).toBe(true);
    expect(isAllowedCorsOrigin('https://evil.example.com', 'billx-v3.vercel.app')).toBe(false);
    expect(isAllowedCorsOrigin('not-a-url', 'billx-v3.vercel.app')).toBe(false);
  });

  it('selects blob storage automatically when Vercel Blob credentials exist and blocks path traversal locally', async () => {
    expect(getStorageMode()).toBe('local');
    process.env.BLOB_STORE_ID = 'store_test_123';
    expect(getStorageMode()).toBe('blob');
    delete process.env.BLOB_STORE_ID;

    const key = `site-reports/test-${uuidv4()}.txt`;
    await putObject({ key, body: Buffer.from('billx-durable-ok'), contentType: 'text/plain' });
    const loaded = await getObjectStream(key, 'site-reports');
    expect(loaded).not.toBeNull();
    expect(await readStreamToString(loaded!.stream)).toBe('billx-durable-ok');
    await deleteObject(key, 'site-reports');
    expect(await getObjectStream(key, 'site-reports')).toBeNull();

    await expect(
      putObject({ key: '../escape.txt', body: Buffer.from('x'), contentType: 'text/plain' })
    ).rejects.toThrow('Invalid storage object key');
  });

  it('reports liveness and DB readiness without exposing secrets', async () => {
    const live = await request(app).get('/api/health');
    expect(live.status).toBe(200);
    expect(live.body.success).toBe(true);

    prismaMock.$queryRawUnsafe.mockResolvedValueOnce([{ '?column?': 1 }]);
    const readyOk = await request(app).get('/api/health/ready');
    expect(readyOk.status).toBe(200);
    expect(readyOk.body.db).toBe('ok');
    expect(readyOk.body.storageMode).toBe('local');
    expect(typeof readyOk.body.aiProviders.gemini).toBe('boolean');
    expect(JSON.stringify(readyOk.body)).not.toMatch(/sk-or-v1-|gsk_|AQ\.Ab8|AIza/);

    prismaMock.$queryRawUnsafe.mockRejectedValueOnce(new Error('db down'));
    const readyFail = await request(app).get('/api/health/ready');
    expect(readyFail.status).toBe(503);
    expect(readyFail.body.db).toBe('error');
  });
});
