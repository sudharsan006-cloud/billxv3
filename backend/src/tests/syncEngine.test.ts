import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    user: { findUnique: vi.fn() },
    rolePermission: { findUnique: vi.fn() },
    project: { findUnique: vi.fn() },
    projectMember: { findUnique: vi.fn() },
    investment: { findFirst: vi.fn() },
    auditLog: { create: vi.fn() },
    dailySiteReport: { findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    measurementEntry: { findUnique: vi.fn(), create: vi.fn() },
    materialStockLedger: { findUnique: vi.fn(), create: vi.fn() },
    manpowerLog: { findUnique: vi.fn(), create: vi.fn() },
    equipmentLog: { findUnique: vi.fn(), create: vi.fn() },
  },
}));

vi.mock('../config/prisma', () => ({ prisma: prismaMock }));

import { createApp } from '../app';

function makeToken(userId: string, role = 'SITE_ENGINEER') {
  return jwt.sign({ sub: userId, role, orgId: 'org-1' }, env.JWT_SECRET, { expiresIn: '1h' });
}

describe('Phase 3 Offline Sync Batch & Conflict Detection', () => {
  const projId = '11111111-1111-1111-1111-111111111111';

  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.user.findUnique.mockResolvedValue({
      id: 'eng-1',
      email: 'eng@billxv3.com',
      name: 'Site Eng',
      role: 'SITE_ENGINEER',
      organizationId: 'org-1',
      preferredLanguage: 'ta',
      isActive: true,
    });
    prismaMock.rolePermission.findUnique.mockResolvedValue(null);
    prismaMock.project.findUnique.mockResolvedValue({ id: projId });
    prismaMock.projectMember.findUnique.mockResolvedValue({ id: 'pm-1' });
    prismaMock.investment.findFirst.mockResolvedValue(null);
    prismaMock.auditLog.create.mockResolvedValue({});
  });

  it('applies new DSR, deduplicates existing clientSyncId, and surfaces timestamp conflict', async () => {
    const app = createApp();

    // 1st mutation: brand new DSR
    prismaMock.dailySiteReport.findUnique.mockResolvedValueOnce(null);
    prismaMock.dailySiteReport.create.mockResolvedValueOnce({ id: 'dsr-new-1' });

    // 2nd mutation: offline record older than server record -> CONFLICT
    prismaMock.dailySiteReport.findUnique.mockResolvedValueOnce({
      id: 'dsr-existing-2',
      weather: 'Rainy',
      updatedAt: new Date('2026-12-15T10:00:00Z'),
    });

    // 3rd mutation: client Measurement already synced -> deduplicated
    prismaMock.measurementEntry.findUnique.mockResolvedValueOnce({ id: 'meas-existing-3' });

    const res = await request(app)
      .post(`/api/sync/projects/${projId}/batch`)
      .set('Authorization', `Bearer ${makeToken('eng-1')}`)
      .send({
        mutations: [
          {
            clientSyncId: 'sync-dsr-1',
            entityType: 'DSR',
            clientUpdatedAt: '2026-12-15T09:00:00Z',
            payload: { reportDate: '2026-12-15', weather: 'Clear', summaryEn: 'Piling ok' },
          },
          {
            clientSyncId: 'sync-dsr-2',
            entityType: 'DSR',
            clientUpdatedAt: '2026-12-15T08:00:00Z',
            payload: { reportDate: '2026-12-15', weather: 'Sunny', summaryEn: 'Old note' },
          },
          {
            clientSyncId: 'sync-meas-3',
            entityType: 'MEASUREMENT',
            payload: { boqItemId: '22222222-2222-2222-2222-222222222222', quantity: 12 },
          },
        ],
      });

    expect(res.status).toBe(200);
    expect(res.body.applied).toEqual([{ clientSyncId: 'sync-dsr-1', id: 'dsr-new-1' }]);
    expect(res.body.conflicts).toHaveLength(1);
    expect(res.body.conflicts[0].clientSyncId).toBe('sync-dsr-2');
    expect(res.body.deduplicated).toEqual([{ clientSyncId: 'sync-meas-3', id: 'meas-existing-3' }]);
  });
});
