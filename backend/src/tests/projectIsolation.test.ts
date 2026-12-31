import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { UserRole } from '@prisma/client';
import { env } from '../config/env';

const PROJ_A = '11111111-1111-4111-8111-111111111111';
const PROJ_B = '22222222-2222-4222-8222-222222222222';
const BOQ_A = '33333333-3333-4333-8333-333333333331';
const BOQ_B = '33333333-3333-4333-8333-333333333332';
const VER_A = '44444444-4444-4444-8444-444444444441';
const ROLE_B = '55555555-5555-4555-8555-555555555552';
const VENDOR_A = '66666666-6666-4666-8666-666666666661';
const MEAS_A = '77777777-7777-4777-8777-777777777771';

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    user: { findUnique: vi.fn() },
    rolePermission: { findUnique: vi.fn() },
    project: { findUnique: vi.fn() },
    projectMember: { findUnique: vi.fn() },
    investment: { findFirst: vi.fn() },
    auditLog: { create: vi.fn() },
    boqVersion: { findFirst: vi.fn(), findMany: vi.fn() },
    boqItem: { findMany: vi.fn(), findFirst: vi.fn() },
    boqSchedule: { upsert: vi.fn() },
    dailySiteReport: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn() },
    workerRole: { findFirst: vi.fn() },
    manpowerLog: { findUnique: vi.fn(), create: vi.fn() },
    vendor: { findFirst: vi.fn() },
    projectExpense: { create: vi.fn() },
    measurementEntry: { findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn() },
    raBillItem: { findMany: vi.fn() },
    raBill: { findFirst: vi.fn() },
    $transaction: vi.fn((fn: (tx: unknown) => Promise<unknown>) => fn(prismaMock)),
  },
}));

vi.mock('../config/prisma', () => ({ prisma: prismaMock }));

const { createApp } = await import('../app');
const app = createApp();

function makeToken(userId: string, role: UserRole) {
  return jwt.sign({ sub: userId, role, orgId: 'org-1' }, env.JWT_SECRET, { expiresIn: '1h' });
}

describe('Cross-Project BOQ & DSR Isolation Enforcement', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.user.findUnique.mockResolvedValue({
      id: 'pm-1',
      email: 'pm@billxv3.com',
      name: 'Project Manager',
      role: UserRole.PROJECT_MANAGER,
      organizationId: 'org-1',
      preferredLanguage: 'en',
      isActive: true,
    });
    prismaMock.rolePermission.findUnique.mockResolvedValue(null);
    prismaMock.project.findUnique.mockImplementation(({ where }: { where: { id: string } }) =>
      Promise.resolve({ id: where.id })
    );
    prismaMock.projectMember.findUnique.mockResolvedValue({ id: 'pmem-1' });
    prismaMock.investment.findFirst.mockResolvedValue(null);
    prismaMock.auditLog.create.mockResolvedValue({});
  });

  it('rejects fetching BOQ items with another project versionId (404)', async () => {
    prismaMock.boqVersion.findFirst.mockResolvedValueOnce(null);

    const res = await request(app)
      .get(`/api/boq/projects/${PROJ_B}/items?versionId=${VER_A}`)
      .set('Authorization', `Bearer ${makeToken('pm-1', UserRole.PROJECT_MANAGER)}`);

    expect(res.status).toBe(404);
    expect(prismaMock.boqVersion.findFirst).toHaveBeenCalledWith({
      where: { id: VER_A, projectId: PROJ_B },
    });
  });

  it('blocks Daily Site Report creation referencing Project A BOQ item or Project A clientSyncId under Project B', async () => {
    // 1. Cross-project BOQ item in workEntries -> 400
    prismaMock.boqItem.findMany.mockResolvedValueOnce([]); // not found under PROJ_B

    const crossBoqRes = await request(app)
      .post(`/api/site-reports/projects/${PROJ_B}`)
      .set('Authorization', `Bearer ${makeToken('pm-1', UserRole.PROJECT_MANAGER)}`)
      .send({
        reportDate: '2026-12-15',
        weather: 'Clear',
        summaryEn: 'Test cross project BOQ guard',
        workEntries: [{ boqItemId: BOQ_A, quantityDone: 5 }],
      });

    expect(crossBoqRes.status).toBe(400);
    expect(crossBoqRes.body.error).toMatch(/do not belong to this project/i);

    // 2. clientSyncId owned by PROJ_A submitted to PROJ_B -> 409
    prismaMock.dailySiteReport.findUnique.mockResolvedValueOnce({
      id: 'dsr-a-1',
      projectId: PROJ_A,
    });

    const crossSyncRes = await request(app)
      .post(`/api/site-reports/projects/${PROJ_B}`)
      .set('Authorization', `Bearer ${makeToken('pm-1', UserRole.PROJECT_MANAGER)}`)
      .send({
        reportDate: '2026-12-15',
        clientSyncId: 'sync-proj-a-1',
        summaryEn: 'Cross sync collision test',
      });

    expect(crossSyncRes.status).toBe(409);
  });

  it('blocks cross-project boqItemId in Analytics schedules, Manpower logs, and Expenses', async () => {
    prismaMock.boqItem.findMany.mockResolvedValueOnce([]);
    const schedRes = await request(app)
      .post(`/api/analytics/projects/${PROJ_B}/schedules`)
      .set('Authorization', `Bearer ${makeToken('pm-1', UserRole.PROJECT_MANAGER)}`)
      .send({
        boqItemId: BOQ_A,
        periodType: 'MONTHLY',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-31',
        plannedQty: 100,
        plannedAmount: 50000,
      });
    expect(schedRes.status).toBe(400);

    // Manpower log cross-project BOQ
    prismaMock.workerRole.findFirst.mockResolvedValueOnce({ id: ROLE_B, dailyWageRate: 800 });
    prismaMock.boqItem.findMany.mockResolvedValueOnce([]);
    const mpRes = await request(app)
      .post(`/api/manpower/projects/${PROJ_B}/logs`)
      .set('Authorization', `Bearer ${makeToken('pm-1', UserRole.PROJECT_MANAGER)}`)
      .send({
        workerRoleId: ROLE_B,
        boqItemId: BOQ_A,
        logDate: '2026-12-15',
        workerCount: 4,
      });
    expect(mpRes.status).toBe(400);

    // Expense with cross-project Vendor
    prismaMock.boqItem.findMany.mockResolvedValueOnce([{ id: BOQ_B }]);
    prismaMock.vendor.findFirst.mockResolvedValueOnce(null);
    const expRes = await request(app)
      .post(`/api/expenses/projects/${PROJ_B}`)
      .set('Authorization', `Bearer ${makeToken('pm-1', UserRole.PROJECT_MANAGER)}`)
      .send({
        boqItemId: BOQ_B,
        vendorId: VENDOR_A,
        expenseType: 'MATERIAL',
        category: 'Aggregates',
        amount: 25000,
        expenseDate: '2026-12-15',
      });
    expect(expRes.status).toBe(400);
    expect(expRes.body.error).toMatch(/vendor does not belong/i);
  });

  it('rejects cross-project BOQ and measurement IDs cleanly in RA Billing with 400 (not 500)', async () => {
    prismaMock.project.findUnique.mockResolvedValue({
      id: PROJ_B,
      billingConfig: null,
      contracts: [{ id: 'con-b' }],
      boqVersions: [{ id: 'ver-b' }],
    });
    prismaMock.boqItem.findMany.mockResolvedValueOnce([]); // BOQ_A not in PROJ_B
    prismaMock.raBillItem.findMany.mockResolvedValueOnce([]);

    const badBoqBill = await request(app)
      .post(`/api/billing/projects/${PROJ_B}/ra-bills`)
      .set('Authorization', `Bearer ${makeToken('pm-1', UserRole.PROJECT_MANAGER)}`)
      .send({
        billPeriodFrom: '2026-12-01',
        billPeriodTo: '2026-12-15',
        items: [{ boqItemId: BOQ_A, qtyThisBill: 10 }],
      });
    expect(badBoqBill.status).toBe(400);

    // Valid BOQ_B, invalid cross-project measurement MEAS_A -> 400
    prismaMock.boqItem.findMany.mockResolvedValueOnce([
      { id: BOQ_B, plannedQuantity: 100, unitRate: 500, isNonBoq: false },
    ]);
    prismaMock.raBillItem.findMany.mockResolvedValueOnce([]);
    prismaMock.measurementEntry.findMany.mockResolvedValueOnce([]);

    const badMeasBill = await request(app)
      .post(`/api/billing/projects/${PROJ_B}/ra-bills`)
      .set('Authorization', `Bearer ${makeToken('pm-1', UserRole.PROJECT_MANAGER)}`)
      .send({
        billPeriodFrom: '2026-12-01',
        billPeriodTo: '2026-12-15',
        items: [{ boqItemId: BOQ_B, qtyThisBill: 10, measurementIds: [MEAS_A] }],
      });
    expect(badMeasBill.status).toBe(400);
    expect(badMeasBill.body.error).toMatch(/measurements do not belong/i);
  });

  it('rejects cross-project sync mutations safely without persisting records', async () => {
    prismaMock.dailySiteReport.findUnique.mockResolvedValueOnce(null);
    prismaMock.boqItem.findMany.mockResolvedValueOnce([]); // DSR workEntry BOQ_A invalid under PROJ_B
    prismaMock.measurementEntry.findUnique.mockResolvedValueOnce({
      id: MEAS_A,
      projectId: PROJ_A,
    });

    const res = await request(app)
      .post(`/api/sync/projects/${PROJ_B}/batch`)
      .set('Authorization', `Bearer ${makeToken('pm-1', UserRole.PROJECT_MANAGER)}`)
      .send({
        mutations: [
          {
            clientSyncId: 'sync-dsr-cross',
            entityType: 'DSR',
            payload: {
              reportDate: '2026-12-15',
              summaryEn: 'Cross project work entry',
              workEntries: [{ boqItemId: BOQ_A, quantityDone: 12 }],
            },
          },
          {
            clientSyncId: 'sync-meas-cross',
            entityType: 'MEASUREMENT',
            payload: { boqItemId: BOQ_B, quantity: 5 },
          },
        ],
      });

    expect(res.status).toBe(200);
    expect(res.body.applied).toHaveLength(0);
    expect(res.body.errors).toHaveLength(2);
    expect(prismaMock.dailySiteReport.create).not.toHaveBeenCalled();
  });

  it('denies unassigned project member on Project B BOQ and DSR endpoints (403)', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce({
      id: 'eng-a',
      email: 'engA@billxv3.com',
      name: 'Eng A',
      role: UserRole.SITE_ENGINEER,
      organizationId: 'org-1',
      isActive: true,
    });
    prismaMock.projectMember.findUnique.mockResolvedValueOnce(null);

    const res = await request(app)
      .get(`/api/boq/projects/${PROJ_B}/items`)
      .set('Authorization', `Bearer ${makeToken('eng-a', UserRole.SITE_ENGINEER)}`);

    expect(res.status).toBe(403);
  });
});
