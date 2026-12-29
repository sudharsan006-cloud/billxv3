import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { ContractType, ProjectStatus, ProjectType, UserRole } from '@prisma/client';
import { env } from '../config/env';

const PROJ_1 = '11111111-1111-4111-8111-111111111111';

const { prismaMock } = vi.hoisted(() => {
  const m: Record<string, any> = {
    user: { findUnique: vi.fn() },
    rolePermission: { findUnique: vi.fn() },
    project: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    projectMember: { findUnique: vi.fn() },
    investment: { findFirst: vi.fn() },
    projectContract: { create: vi.fn(), updateMany: vi.fn() },
    projectBillingConfig: { upsert: vi.fn() },
    workerRole: { createMany: vi.fn() },
    auditLog: { create: vi.fn() },
    $transaction: vi.fn(async (cb: (tx: any) => Promise<any>) => cb(m)),
  };
  return { prismaMock: m };
});

vi.mock('../config/prisma', () => ({ prisma: prismaMock }));

const { createApp } = await import('../app');
const app = createApp();

function makeAdminToken() {
  return jwt.sign({ sub: 'admin-1', role: UserRole.ADMIN, orgId: 'org-1' }, env.JWT_SECRET, {
    expiresIn: '1h',
  });
}

describe('Project Contract/Contact Fields & Editable Update Flow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.user.findUnique.mockResolvedValue({
      id: 'admin-1',
      email: 'admin@billxv3.com',
      name: 'System Admin',
      role: UserRole.ADMIN,
      organizationId: 'org-1',
      preferredLanguage: 'en',
      isActive: true,
    });
    prismaMock.rolePermission.findUnique.mockResolvedValue(null);
    prismaMock.auditLog.create.mockResolvedValue({});
  });

  it('creates a project with Contract Number, Project Lead, Mobile, Email and syncs MAIN contract', async () => {
    prismaMock.project.findUnique.mockResolvedValueOnce(null);
    prismaMock.project.create.mockResolvedValueOnce({
      id: PROJ_1,
      code: 'HLL-REN-01',
      name: 'HLL Lifecare ICU Renovation',
      projectType: ProjectType.BUILDINGS,
      location: 'Ranikhet',
      clientName: 'HLL Lifecare Limited',
      contractNumber: 'HLL/CON/2026/88',
      projectLead: 'Er. Rajesh Kumar',
      contactMobile: '+91 98765 43210',
      contactEmail: 'rajesh@hll.example.com',
      contractValue: 5000000,
      plannedProfit: 500000,
      plannedBudget: 4500000,
      status: ProjectStatus.ONGOING,
      billingConfig: { taxMode: 'INTRA_STATE' },
    });
    prismaMock.projectContract.create.mockResolvedValueOnce({ id: 'ctr-1' });
    prismaMock.workerRole.createMany.mockResolvedValueOnce({ count: 4 });

    const res = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${makeAdminToken()}`)
      .send({
        code: 'HLL-REN-01',
        name: 'HLL Lifecare ICU Renovation',
        projectType: ProjectType.BUILDINGS,
        location: 'Ranikhet',
        clientName: 'HLL Lifecare Limited',
        contractNumber: 'HLL/CON/2026/88',
        projectLead: 'Er. Rajesh Kumar',
        contactMobile: '+91 98765 43210',
        contactEmail: 'rajesh@hll.example.com',
        contractValue: 5000000,
        plannedProfit: 500000,
        status: ProjectStatus.ONGOING,
      });

    expect(res.status).toBe(201);
    expect(prismaMock.project.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          contractNumber: 'HLL/CON/2026/88',
          projectLead: 'Er. Rajesh Kumar',
          contactMobile: '+91 98765 43210',
          contactEmail: 'rajesh@hll.example.com',
        }),
      })
    );
    expect(prismaMock.projectContract.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          projectId: PROJ_1,
          contractType: ContractType.MAIN,
          contractNumber: 'HLL/CON/2026/88',
        }),
      })
    );
  });

  it('rejects invalid Email id and Contact Mobile Number on project save', async () => {
    const badEmail = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${makeAdminToken()}`)
      .send({
        code: 'BAD-EMAIL',
        name: 'Validation Check',
        contractValue: 100000,
        plannedProfit: 10000,
        contactEmail: 'not-an-email',
      });
    expect(badEmail.status).toBe(400);

    const badPhone = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${makeAdminToken()}`)
      .send({
        code: 'BAD-PHONE',
        name: 'Validation Check',
        contractValue: 100000,
        plannedProfit: 10000,
        contactMobile: 'abc',
      });
    expect(badPhone.status).toBe(400);
  });

  it('updates existing project fields, billingConfig, and MAIN contract via PUT /api/projects/:projectId', async () => {
    const existingProject = {
      id: PROJ_1,
      code: 'HLL-REN-01',
      contractValue: 5000000,
      plannedProfit: 500000,
    };
    prismaMock.project.findUnique
      .mockResolvedValueOnce(existingProject)
      .mockResolvedValueOnce(existingProject);
    prismaMock.project.findFirst.mockResolvedValueOnce(null);
    prismaMock.projectBillingConfig.upsert.mockResolvedValueOnce({ id: 'cfg-1' });
    prismaMock.project.update.mockResolvedValueOnce({
      id: PROJ_1,
      code: 'HLL-REN-01-R2',
      name: 'HLL ICU Renovation Updated',
      contractNumber: 'HLL/CON/2026/88-REV2',
      projectLead: 'Meenakshi Lead',
      contactMobile: '+91 91234 56789',
      contactEmail: 'meenakshi@hll.example.com',
      contractValue: 6000000,
      plannedProfit: 600000,
      plannedBudget: 5400000,
      billingConfig: { taxMode: 'INTER_STATE', igstPct: 18 },
    });
    prismaMock.projectContract.updateMany.mockResolvedValueOnce({ count: 1 });

    const res = await request(app)
      .put(`/api/projects/${PROJ_1}`)
      .set('Authorization', `Bearer ${makeAdminToken()}`)
      .send({
        code: 'HLL-REN-01-R2',
        name: 'HLL ICU Renovation Updated',
        contractNumber: 'HLL/CON/2026/88-REV2',
        projectLead: 'Meenakshi Lead',
        contactMobile: '+91 91234 56789',
        contactEmail: 'meenakshi@hll.example.com',
        contractValue: 6000000,
        plannedProfit: 600000,
        billingConfig: {
          taxMode: 'INTER_STATE',
          sgstPct: 9,
          cgstPct: 9,
          igstPct: 18,
          retentionPct: 5,
          retentionBase: 'GROSS',
          tdsPct: 2,
          labourCessPct: 1,
        },
      });

    expect(res.status).toBe(200);
    expect(prismaMock.projectBillingConfig.upsert).toHaveBeenCalledTimes(1);
    expect(prismaMock.projectContract.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { projectId: PROJ_1, contractType: ContractType.MAIN },
        data: expect.objectContaining({
          contractNumber: 'HLL/CON/2026/88-REV2',
          contractValue: 6000000,
        }),
      })
    );
  });

  it('exposes contractNumber, projectLead, contactMobile, contactEmail from GET /api/projects', async () => {
    prismaMock.project.findMany.mockResolvedValueOnce([
      {
        id: PROJ_1,
        code: 'NH-45',
        name: 'NH-45 Bypass',
        projectType: ProjectType.ROADS,
        location: 'Trichy',
        clientName: 'NHAI',
        contractNumber: 'CON-NH45-01',
        projectLead: 'Arun PM',
        contactMobile: '+91 98765 43210',
        contactEmail: 'arun@billxv3.com',
        workOrderNumber: 'WO-1',
        workOrderDate: null,
        description: null,
        contractValue: 25000000,
        plannedProfit: 3750000,
        plannedBudget: 21250000,
        startDate: null,
        endDate: null,
        status: ProjectStatus.ONGOING,
        billingConfig: null,
        contracts: [{ contractNumber: 'CON-NH45-01' }],
        _count: { boqItems: 4, raBills: 1, siteReports: 2 },
        raBills: [],
        expenses: [],
        createdAt: new Date(),
      },
    ]);

    const res = await request(app)
      .get('/api/projects')
      .set('Authorization', `Bearer ${makeAdminToken()}`);

    expect(res.status).toBe(200);
    expect(res.body.data[0]).toEqual(
      expect.objectContaining({
        contractNumber: 'CON-NH45-01',
        projectLead: 'Arun PM',
        contactMobile: '+91 98765 43210',
        contactEmail: 'arun@billxv3.com',
      })
    );
  });
});
