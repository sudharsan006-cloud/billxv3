import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import fs from 'fs';
import path from 'path';
import { AttachmentType, PhotoCategory, ReportStatus, UserRole } from '@prisma/client';
import { env } from '../config/env';

const PROJ_A = '11111111-1111-4111-8111-111111111111';
const PROJ_B = '22222222-2222-4222-8222-222222222222';
const BOQ_1 = '33333333-3333-4333-8333-333333333333';
const REP_1 = '44444444-4444-4444-8444-444444444444';
const ATT_PHOTO = '55555555-5555-4555-8555-555555555555';
const MEAS_1 = '66666666-6666-4666-8666-666666666666';

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    user: { findUnique: vi.fn() },
    rolePermission: { findUnique: vi.fn() },
    project: { findUnique: vi.fn() },
    projectMember: { findUnique: vi.fn() },
    investment: { findFirst: vi.fn() },
    auditLog: { create: vi.fn() },
    boqItem: { findMany: vi.fn(), findFirst: vi.fn() },
    dailySiteReport: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
    dailyWorkEntry: { deleteMany: vi.fn() },
    mediaAttachment: { create: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), count: vi.fn(), update: vi.fn(), delete: vi.fn() },
    measurementEntry: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn() },
    measurementPhotoEvidence: { upsert: vi.fn(), findFirst: vi.fn(), delete: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock('../config/prisma', () => ({ prisma: prismaMock }));

const { createApp } = await import('../app');
const app = createApp();

function makeToken(userId: string, role: UserRole) {
  return jwt.sign({ sub: userId, role, orgId: 'org-1' }, env.JWT_SECRET, { expiresIn: '1h' });
}

describe('Daily Site Reports, Permanent Media Storage & Measurement Photo Evidence', () => {
  const uploadedDiskFiles: string[] = [];

  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.user.findUnique.mockResolvedValue({
      id: 'eng-1',
      email: 'eng@billxv3.com',
      name: 'Karthik Engineer',
      role: UserRole.SITE_ENGINEER,
      organizationId: 'org-1',
      preferredLanguage: 'en',
      isActive: true,
    });
    prismaMock.rolePermission.findUnique.mockResolvedValue(null);
    prismaMock.project.findUnique.mockResolvedValue({ id: PROJ_A });
    prismaMock.projectMember.findUnique.mockResolvedValue({ id: 'pm-1' });
    prismaMock.investment.findFirst.mockResolvedValue(null);
    prismaMock.auditLog.create.mockResolvedValue({});
    prismaMock.$transaction.mockImplementation(async (cb: (tx: typeof prismaMock) => unknown) => cb(prismaMock));
  });

  it('exposes stt-status capabilities honestly', async () => {
    const res = await request(app)
      .get('/api/site-reports/stt-status')
      .set('Authorization', `Bearer ${makeToken('eng-1', UserRole.SITE_ENGINEER)}`);
    expect(res.status).toBe(200);
    expect(res.body.data.engine).toBe('WEB_SPEECH_API');
    expect(res.body.data.supportedLanguages.map((l: any) => l.code)).toEqual(['en-IN', 'ta-IN']);
  });

  it('prevents duplicate submitted DSR on same date unless allowDuplicate is true and validates BOQ scope', async () => {
    const token = makeToken('eng-1', UserRole.SITE_ENGINEER);

    // Invalid date rejected
    const badDate = await request(app)
      .post(`/api/site-reports/projects/${PROJ_A}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reportDate: '2026-02-31', workEntries: [] });
    expect(badDate.status).toBe(400);

    // Foreign BOQ rejected
    prismaMock.dailySiteReport.findUnique.mockResolvedValueOnce(null);
    prismaMock.boqItem.findMany.mockResolvedValueOnce([]);
    const foreignBoq = await request(app)
      .post(`/api/site-reports/projects/${PROJ_A}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        reportDate: '2026-12-15',
        workEntries: [{ boqItemId: BOQ_1, quantityDone: 10 }],
      });
    expect(foreignBoq.status).toBe(400);

    // Duplicate date returns 409 DUPLICATE_REPORT
    prismaMock.dailySiteReport.findUnique.mockResolvedValueOnce(null);
    prismaMock.dailySiteReport.findFirst.mockResolvedValueOnce({
      id: REP_1,
      reportDate: new Date('2026-12-15'),
      summaryEn: 'Slab poured',
      summaryTa: null,
    });
    const dupRes = await request(app)
      .post(`/api/site-reports/projects/${PROJ_A}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        reportDate: '2026-12-15',
        summaryEn: 'Slab poured',
        workEntries: [],
      });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.code).toBe('DUPLICATE_REPORT');

    // Explicit allowDuplicate: true succeeds
    prismaMock.dailySiteReport.findUnique.mockResolvedValueOnce(null);
    prismaMock.dailySiteReport.create.mockResolvedValueOnce({
      id: 'rep-2',
      status: ReportStatus.SUBMITTED,
      workEntries: [],
      attachments: [],
    });
    const okRes = await request(app)
      .post(`/api/site-reports/projects/${PROJ_A}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        reportDate: '2026-12-15',
        summaryEn: 'Evening shift pour',
        allowDuplicate: true,
        workEntries: [],
      });
    expect(okRes.status).toBe(201);
  });

  it('supports reopening/editing a DRAFT DSR and blocks modifying an APPROVED DSR', async () => {
    const token = makeToken('eng-1', UserRole.SITE_ENGINEER);

    prismaMock.dailySiteReport.findFirst.mockResolvedValueOnce({
      id: REP_1,
      projectId: PROJ_A,
      status: ReportStatus.APPROVED,
    });
    const approvedEdit = await request(app)
      .patch(`/api/site-reports/projects/${PROJ_A}/${REP_1}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ summaryEn: 'Attempt overwrite' });
    expect(approvedEdit.status).toBe(400);

    prismaMock.dailySiteReport.findFirst.mockResolvedValueOnce({
      id: REP_1,
      projectId: PROJ_A,
      status: ReportStatus.DRAFT,
    });
    prismaMock.dailySiteReport.update.mockResolvedValueOnce({
      id: REP_1,
      projectId: PROJ_A,
      status: ReportStatus.SUBMITTED,
      summaryEn: 'Finalized after inspection',
    });
    const draftSubmit = await request(app)
      .patch(`/api/site-reports/projects/${PROJ_A}/${REP_1}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ summaryEn: 'Finalized after inspection', status: 'SUBMITTED' });
    expect(draftSubmit.status).toBe(200);
    expect(draftSubmit.body.data.status).toBe('SUBMITTED');
  });

  it('validates & persists site photo + thumbnail and audio/webm;codecs=opus voice notes permanently, enforcing deletion guards', async () => {
    const token = makeToken('eng-1', UserRole.SITE_ENGINEER);

    // Reject unsupported file type
    const badMime = await request(app)
      .post(`/api/site-reports/projects/${PROJ_A}/${REP_1}/attachments`)
      .set('Authorization', `Bearer ${token}`)
      .attach('file', Buffer.from('plain text'), { filename: 'note.txt', contentType: 'text/plain' });
    expect(badMime.status).toBe(400);

    // Upload valid PNG photo + JPEG thumbnail + metadata
    prismaMock.dailySiteReport.findFirst.mockResolvedValueOnce({ id: REP_1, projectId: PROJ_A });
    prismaMock.boqItem.findFirst.mockResolvedValueOnce({ id: BOQ_1 });
    prismaMock.mediaAttachment.create.mockImplementationOnce(async ({ data }: any) => {
      uploadedDiskFiles.push(path.resolve(env.UPLOAD_DIR, data.storagePath));
      if (data.thumbnailPath) {
        uploadedDiskFiles.push(path.resolve(env.UPLOAD_DIR, data.thumbnailPath));
      }
      return {
        id: ATT_PHOTO,
        ...data,
        createdAt: new Date(),
      };
    });

    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
    const photoRes = await request(app)
      .post(`/api/site-reports/projects/${PROJ_A}/${REP_1}/attachments`)
      .set('Authorization', `Bearer ${token}`)
      .field('caption', 'Pier cap rebar spacing verified')
      .field('category', 'REINFORCEMENT')
      .field('boqItemId', BOQ_1)
      .field('gpsLat', '10.7905')
      .field('gpsLng', '78.7047')
      .attach('file', pngHeader, { filename: 'pier_rebar.png', contentType: 'image/png' })
      .attach('thumbnail', Buffer.from([0xff, 0xd8, 0xff, 0xe0]), { filename: 'thumb.jpg', contentType: 'image/jpeg' });

    expect(photoRes.status).toBe(201);
    expect(photoRes.body.data.attachmentType).toBe('PHOTO');
    expect(photoRes.body.data.category).toBe(PhotoCategory.REINFORCEMENT);
    expect(photoRes.body.data.checksumSha256).toHaveLength(64);
    expect(photoRes.body.data.thumbnailPath).toBeTruthy();

    // Accept audio/webm;codecs=opus voice note
    prismaMock.dailySiteReport.findFirst.mockResolvedValueOnce({ id: REP_1, projectId: PROJ_A });
    prismaMock.mediaAttachment.create.mockImplementationOnce(async ({ data }: any) => {
      uploadedDiskFiles.push(path.resolve(env.UPLOAD_DIR, data.storagePath));
      return { id: 'aud-1', ...data, createdAt: new Date() };
    });
    const audioRes = await request(app)
      .post(`/api/site-reports/projects/${PROJ_A}/${REP_1}/attachments`)
      .set('Authorization', `Bearer ${token}`)
      .attach('file', Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), {
        filename: 'voice-note.webm',
        contentType: 'audio/webm;codecs=opus',
      });
    expect(audioRes.status).toBe(201);
    expect(audioRes.body.data.attachmentType).toBe('VOICE_NOTE');
    expect(audioRes.body.data.mimeType).toBe('audio/webm');

    // Block deleting attachment on SUBMITTED report
    prismaMock.mediaAttachment.findFirst.mockResolvedValueOnce({
      id: ATT_PHOTO,
      projectId: PROJ_A,
      storagePath: 'x.png',
      report: { status: ReportStatus.SUBMITTED },
    });
    const delSubmitted = await request(app)
      .delete(`/api/site-reports/projects/${PROJ_A}/attachments/${ATT_PHOTO}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delSubmitted.status).toBe(400);

    // Clean up test files created on disk
    for (const f of uploadedDiskFiles) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
  });

  it('retrieves historical photos with filters and links photo evidence to Measurement Book across project scope', async () => {
    const token = makeToken('eng-1', UserRole.SITE_ENGINEER);

    prismaMock.mediaAttachment.count.mockResolvedValueOnce(1);
    prismaMock.mediaAttachment.findMany.mockResolvedValueOnce([
      {
        id: ATT_PHOTO,
        attachmentType: AttachmentType.PHOTO,
        fileName: 'culvert.jpg',
        caption: 'Culvert slab concrete',
        category: PhotoCategory.CONCRETING,
        createdAt: new Date(),
      },
    ]);

    const galRes = await request(app)
      .get(`/api/site-reports/projects/${PROJ_A}/photos?category=CONCRETING&q=Culvert&page=1&limit=20`)
      .set('Authorization', `Bearer ${token}`);
    expect(galRes.status).toBe(200);
    expect(galRes.body.data).toHaveLength(1);
    expect(galRes.body.pagination.total).toBe(1);

    // Cross-project photo link must be rejected when photo belongs to PROJ_B or missing from PROJ_A
    prismaMock.boqItem.findFirst.mockResolvedValueOnce({ id: BOQ_1 });
    prismaMock.mediaAttachment.findMany.mockResolvedValueOnce([]); // not found in PROJ_A
    const badMeas = await request(app)
      .post(`/api/measurements/projects/${PROJ_A}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        boqItemId: BOQ_1,
        measurementDate: '2026-12-15',
        quantity: 25,
        evidenceAttachments: [{ attachmentId: ATT_PHOTO, annotation: 'Cross project attempt' }],
      });
    expect(badMeas.status).toBe(400);

    // Valid evidence link on existing Measurement Book entry
    prismaMock.measurementEntry.findFirst.mockResolvedValueOnce({ id: MEAS_1, projectId: PROJ_A });
    prismaMock.mediaAttachment.findFirst.mockResolvedValueOnce({
      id: ATT_PHOTO,
      projectId: PROJ_A,
      attachmentType: AttachmentType.PHOTO,
    });
    prismaMock.measurementPhotoEvidence.upsert.mockResolvedValueOnce({
      id: 'ev-1',
      measurementId: MEAS_1,
      attachmentId: ATT_PHOTO,
      annotation: 'Verified slab width 3.5m',
    });

    const linkRes = await request(app)
      .post(`/api/measurements/projects/${PROJ_A}/${MEAS_1}/evidence`)
      .set('Authorization', `Bearer ${token}`)
      .send({ attachmentId: ATT_PHOTO, annotation: 'Verified slab width 3.5m' });
    expect(linkRes.status).toBe(201);
    expect(linkRes.body.data.annotation).toBe('Verified slab width 3.5m');

    // Unassigned user cannot read PROJ_B photos
    prismaMock.project.findUnique.mockResolvedValueOnce({ id: PROJ_B });
    prismaMock.projectMember.findUnique.mockResolvedValueOnce(null);
    const crossTenant = await request(app)
      .get(`/api/site-reports/projects/${PROJ_B}/photos`)
      .set('Authorization', `Bearer ${token}`);
    expect(crossTenant.status).toBe(403);
  });
});
