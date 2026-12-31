import fs from 'fs';
import net from 'net';
import path from 'path';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import {
  BoqVersionStatus,
  MeasurementStatus,
  OrgType,
  PrismaClient,
  ProjectType,
  UserRole,
} from '@prisma/client';
import { env } from '../config/env';
import { PERMISSIONS } from '../modules/auth/permissions';

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
    srv.on('error', reject);
  });
}

function makeToken(userId: string, role: UserRole, orgId: string) {
  return jwt.sign({ sub: userId, role, orgId }, env.JWT_SECRET, { expiresIn: '1h' });
}

describe('RA Billing Stage Rules & Bill Creation Integrity', () => {
  let db: PGlite;
  let socketServer: PGLiteSocketServer;
  let testPrisma: PrismaClient;
  let app: ReturnType<(typeof import('../app'))['createApp']>;

  const ORG_ID = '12000000-0000-4000-8000-000000000001';
  const ADMIN_ID = '22000000-0000-4000-8000-000000000001';
  const PM_ID = '22000000-0000-4000-8000-000000000002';
  const FIN_ID = '22000000-0000-4000-8000-000000000003';
  const INV_ID = '22000000-0000-4000-8000-000000000004';
  const LINEAGE_A = '32000000-0000-4000-8000-000000000001';
  const LINEAGE_B = '32000000-0000-4000-8000-000000000002';

  let projectId = '';
  let contractId = '';
  let boqV1ItemAId = '';
  let boqV1ItemBId = '';

  let adminTok = '';
  let pmTok = '';
  let finTok = '';
  let invTok = '';

  beforeAll(async () => {
    const port = await getFreePort();
    db = new PGlite();
    await db.waitReady;

    const migrationsDir = path.resolve(__dirname, '../../prisma/migrations');
    const dirs = fs
      .readdirSync(migrationsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();

    for (const dir of dirs) {
      const sqlPath = path.join(migrationsDir, dir, 'migration.sql');
      if (fs.existsSync(sqlPath)) {
        await db.exec(fs.readFileSync(sqlPath, 'utf8'));
      }
    }

    socketServer = new PGLiteSocketServer({
      db,
      host: '127.0.0.1',
      port,
      connectionQueueTimeout: 5000,
    });
    await socketServer.start();

    const dbUrl = `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?schema=public&pgbouncer=true&connection_limit=1&pool_timeout=15`;
    process.env.DATABASE_URL = dbUrl;
    testPrisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
    await testPrisma.$connect();

    (globalThis as unknown as { prisma?: PrismaClient }).prisma = testPrisma;
    const appMod = await import('../app');
    app = appMod.createApp();

    const pwHash = await bcrypt.hash('Password@123', 4);
    await testPrisma.organization.create({
      data: { id: ORG_ID, name: 'RA Rules Org', orgType: OrgType.MAIN_CONTRACTOR },
    });
    await testPrisma.user.createMany({
      data: [
        { id: ADMIN_ID, organizationId: ORG_ID, name: 'Admin', email: 'ra-admin@t.com', passwordHash: pwHash, role: UserRole.ADMIN },
        { id: PM_ID, organizationId: ORG_ID, name: 'PM', email: 'ra-pm@t.com', passwordHash: pwHash, role: UserRole.PROJECT_MANAGER },
        { id: FIN_ID, organizationId: ORG_ID, name: 'Financier', email: 'ra-fin@t.com', passwordHash: pwHash, role: UserRole.FINANCIER },
        { id: INV_ID, organizationId: ORG_ID, name: 'Investor', email: 'ra-inv@t.com', passwordHash: pwHash, role: UserRole.INVESTOR },
      ],
    });

    adminTok = makeToken(ADMIN_ID, UserRole.ADMIN, ORG_ID);
    pmTok = makeToken(PM_ID, UserRole.PROJECT_MANAGER, ORG_ID);
    finTok = makeToken(FIN_ID, UserRole.FINANCIER, ORG_ID);
    invTok = makeToken(INV_ID, UserRole.INVESTOR, ORG_ID);

    const pRes = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${adminTok}`)
      .send({
        code: 'RA-RULES-1',
        name: 'RA Rules Verification Project',
        projectType: ProjectType.ROADS,
        contractValue: 1000000,
        plannedProfit: 100000,
        startDate: '2026-01-01',
        endDate: '2026-12-31',
        status: 'ONGOING',
      });
    expect(pRes.status).toBe(201);
    projectId = pRes.body.data.id;

    const proj = await testPrisma.project.findUnique({
      where: { id: projectId },
      include: { contracts: true },
    });
    contractId = proj!.contracts[0].id;

    await testPrisma.projectMember.createMany({
      data: [
        { projectId, userId: PM_ID, roleInProject: UserRole.PROJECT_MANAGER },
        { projectId, userId: INV_ID, roleInProject: UserRole.INVESTOR },
      ],
    });

    const ver1 = await testPrisma.boqVersion.create({
      data: {
        projectId,
        contractId,
        versionNumber: 1,
        label: 'Baseline v1',
        status: BoqVersionStatus.BASELINE_LOCKED,
        isBaseline: true,
        isActive: true,
        createdById: ADMIN_ID,
      },
    });

    const itemA = await testPrisma.boqItem.create({
      data: {
        projectId,
        versionId: ver1.id,
        contractId,
        lineageId: LINEAGE_A,
        itemNo: 1,
        itemCode: 'RA-EW-01',
        description: 'Earthwork Excavation',
        unit: 'CUM',
        plannedQuantity: 100,
        unitRate: 500,
        plannedAmount: 50000,
      },
    });
    const itemB = await testPrisma.boqItem.create({
      data: {
        projectId,
        versionId: ver1.id,
        contractId,
        lineageId: LINEAGE_B,
        itemNo: 2,
        itemCode: 'RA-CON-01',
        description: 'Concrete Work',
        unit: 'CUM',
        plannedQuantity: 50,
        unitRate: 1000,
        plannedAmount: 50000,
      },
    });
    boqV1ItemAId = itemA.id;
    boqV1ItemBId = itemB.id;
  }, 30000);

  afterAll(async () => {
    await testPrisma?.$disconnect();
    await socketServer?.stop();
    await db?.close();
  });

  it('Step 1: enforces two-step PM -> Finance approval, locks invalid transitions, blocks investor reject & overpayment, and releases measurements on reject', async () => {
    const measVerified = await testPrisma.measurementEntry.create({
      data: {
        projectId,
        boqItemId: boqV1ItemAId,
        measurementDate: new Date('2026-02-05'),
        quantity: 10,
        status: MeasurementStatus.VERIFIED,
        createdById: PM_ID,
        verifiedById: PM_ID,
      },
    });

    // Create Bill 1 with verified measurement
    const createRes = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({
        billPeriodFrom: '2026-02-01',
        billPeriodTo: '2026-02-15',
        items: [{ boqItemId: boqV1ItemAId, qtyThisBill: 10, measurementIds: [measVerified.id] }],
      });
    expect(createRes.status).toBe(201);
    const bill1Id = createRes.body.data.id;

    // Cannot pay unsubmitted (BILLABLE) bill -> 400
    const payBillable = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${bill1Id}/payment`)
      .set('Authorization', `Bearer ${finTok}`)
      .send({ paymentAmount: 100 });
    expect(payBillable.status).toBe(400);

    // Reject before SUBMIT (BILLABLE) -> 400
    const rejectBillable = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${bill1Id}/reject`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({ comment: 'Too early' });
    expect(rejectBillable.status).toBe(400);

    // Submit Bill 1
    const submitRes = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${bill1Id}/submit`)
      .set('Authorization', `Bearer ${pmTok}`);
    expect(submitRes.status).toBe(200);
    expect(submitRes.body.data.stage).toBe('SUBMITTED');

    // Investor reject -> 403; Investor comment -> 201
    const invReject = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${bill1Id}/reject`)
      .set('Authorization', `Bearer ${invTok}`)
      .send({ comment: 'Investor reject attempt' });
    expect(invReject.status).toBe(403);

    const invComment = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${bill1Id}/comment`)
      .set('Authorization', `Bearer ${invTok}`)
      .send({ comment: 'Looks reasonable' });
    expect(invComment.status).toBe(201);

    // Reject Bill 1 as PM -> REJECTED + releases measurement to VERIFIED / raBillId=null
    const pmReject = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${bill1Id}/reject`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({ comment: 'Needs new bill' });
    expect(pmReject.status).toBe(200);
    expect(pmReject.body.data.stage).toBe('REJECTED');

    const releasedMeas = await testPrisma.measurementEntry.findUnique({ where: { id: measVerified.id } });
    expect(releasedMeas?.status).toBe(MeasurementStatus.VERIFIED);
    expect(releasedMeas?.raBillId).toBeNull();

    // Resubmit rejected bill -> 400
    const resubmitRejected = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${bill1Id}/submit`)
      .set('Authorization', `Bearer ${pmTok}`);
    expect(resubmitRejected.status).toBe(400);

    // Create Bill 2 reusing released measurement
    const bill2Res = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({
        billPeriodFrom: '2026-02-01',
        billPeriodTo: '2026-02-15',
        items: [{ boqItemId: boqV1ItemAId, qtyThisBill: 10, measurementIds: [measVerified.id] }],
      });
    expect(bill2Res.status).toBe(201);
    const bill2Id = bill2Res.body.data.id;
    const netPayable = Number(bill2Res.body.data.netPayable);

    const submit2 = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${bill2Id}/submit`)
      .set('Authorization', `Bearer ${pmTok}`);
    expect(submit2.status).toBe(200);

    // Pay SUBMITTED bill -> 400
    const paySubmitted = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${bill2Id}/payment`)
      .set('Authorization', `Bearer ${finTok}`)
      .send({ paymentAmount: 100 });
    expect(paySubmitted.status).toBe(400);

    // Finance before PM -> 400
    const finBeforePm = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${bill2Id}/approve`)
      .set('Authorization', `Bearer ${finTok}`)
      .send({ comment: 'Early finance' });
    expect(finBeforePm.status).toBe(400);

    // PM approve -> 200, stage stays SUBMITTED, no certifiedAmount / approvedAt, RA_BILL_PM_APPROVED audited
    const pmApprove = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${bill2Id}/approve`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({ comment: 'PM verified' });
    expect(pmApprove.status).toBe(200);
    expect(pmApprove.body.data.stage).toBe('SUBMITTED');
    expect(Number(pmApprove.body.data.certifiedAmount)).toBe(0);
    expect(pmApprove.body.data.approvedAt).toBeNull();

    const pmAudit = await testPrisma.auditLog.findFirst({
      where: { resourceId: bill2Id, action: 'RA_BILL_PM_APPROVED' },
    });
    expect(pmAudit).not.toBeNull();

    // Duplicate PM approval -> 400
    const pmDup = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${bill2Id}/approve`)
      .set('Authorization', `Bearer ${pmTok}`);
    expect(pmDup.status).toBe(400);

    // List endpoint includes approvals for UI state
    const listRes = await request(app)
      .get(`/api/billing/projects/${projectId}/ra-bills`)
      .set('Authorization', `Bearer ${finTok}`);
    expect(listRes.status).toBe(200);
    const listedBill2 = listRes.body.data.find((b: { id: string }) => b.id === bill2Id);
    expect(listedBill2.approvals.some((a: { action: string }) => a.action === 'PM_APPROVE')).toBe(true);

    // Certified amount exceeding netPayable -> 400
    const overCert = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${bill2Id}/approve`)
      .set('Authorization', `Bearer ${finTok}`)
      .send({ certifiedAmount: netPayable + 10 });
    expect(overCert.status).toBe(400);

    // Finance approve after PM -> 200 APPROVED
    const finApprove = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${bill2Id}/approve`)
      .set('Authorization', `Bearer ${finTok}`)
      .send({ certifiedAmount: netPayable, comment: 'Finance approved' });
    expect(finApprove.status).toBe(200);
    expect(finApprove.body.data.stage).toBe('APPROVED');
    expect(Number(finApprove.body.data.certifiedAmount)).toBe(netPayable);
    expect(finApprove.body.data.approvedAt).not.toBeNull();

    // Overpayment beyond netPayable + 0.01 -> 400
    const overPay = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${bill2Id}/payment`)
      .set('Authorization', `Bearer ${finTok}`)
      .send({ paymentAmount: netPayable + 5 });
    expect(overPay.status).toBe(400);

    // Partial + final payment -> PARTIALLY_PAID then PAID
    const partPay = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${bill2Id}/payment`)
      .set('Authorization', `Bearer ${finTok}`)
      .send({ paymentAmount: 1000 });
    expect(partPay.status).toBe(200);
    expect(partPay.body.data.stage).toBe('PARTIALLY_PAID');

    const overRemPay = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${bill2Id}/payment`)
      .set('Authorization', `Bearer ${finTok}`)
      .send({ paymentAmount: netPayable });
    expect(overRemPay.status).toBe(400);

    const finalPay = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${bill2Id}/payment`)
      .set('Authorization', `Bearer ${finTok}`)
      .send({ paymentAmount: Math.round((netPayable - 1000) * 100) / 100 });
    expect(finalPay.status).toBe(200);
    expect(finalPay.body.data.stage).toBe('PAID');

    // Reject PAID bill -> 400
    const rejectPaid = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${bill2Id}/reject`)
      .set('Authorization', `Bearer ${adminTok}`)
      .send({ comment: 'Too late' });
    expect(rejectPaid.status).toBe(400);
  });

  it('Step 1 ADMIN two-step approval executes PM_APPROVE first then FINANCE_APPROVE', async () => {
    const createRes = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills`)
      .set('Authorization', `Bearer ${adminTok}`)
      .send({
        billPeriodFrom: '2026-03-01',
        billPeriodTo: '2026-03-10',
        items: [{ boqItemId: boqV1ItemBId, qtyThisBill: 5 }],
      });
    expect(createRes.status).toBe(201);
    const billId = createRes.body.data.id;

    await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${billId}/submit`)
      .set('Authorization', `Bearer ${adminTok}`)
      .expect(200);

    const step1 = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${billId}/approve`)
      .set('Authorization', `Bearer ${adminTok}`)
      .send({ comment: 'Admin PM step' });
    expect(step1.status).toBe(200);
    expect(step1.body.data.stage).toBe('SUBMITTED');
    expect(step1.body.data.approvedAt).toBeNull();

    const step2 = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${billId}/approve`)
      .set('Authorization', `Bearer ${adminTok}`)
      .send({ comment: 'Admin Finance step' });
    expect(step2.status).toBe(200);
    expect(step2.body.data.stage).toBe('APPROVED');
    expect(step2.body.data.approvedAt).not.toBeNull();
  });

  it('Follow-up 2: refuses certifiedAmount of 0 (400) and requires rabill:finance:approve on Finance step (403)', async () => {
    const createRes = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills`)
      .set('Authorization', `Bearer ${adminTok}`)
      .send({
        billPeriodFrom: '2026-06-01',
        billPeriodTo: '2026-06-15',
        items: [{ boqItemId: boqV1ItemAId, qtyThisBill: 2 }],
      });
    expect(createRes.status).toBe(201);
    const billId = createRes.body.data.id;
    const netPayable = Number(createRes.body.data.netPayable);

    await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${billId}/submit`)
      .set('Authorization', `Bearer ${pmTok}`)
      .expect(200);

    await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${billId}/approve`)
      .set('Authorization', `Bearer ${pmTok}`)
      .expect(200);

    // certifiedAmount of 0 must be refused with 400
    const zeroCertRes = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${billId}/approve`)
      .set('Authorization', `Bearer ${finTok}`)
      .send({ certifiedAmount: 0 });
    expect(zeroCertRes.status).toBe(400);

    // Finance step requires rabill:finance:approve -> 403 when revoked for FINANCIER or ADMIN
    try {
      await testPrisma.rolePermission.upsert({
        where: {
          role_permission: {
            role: UserRole.FINANCIER,
            permission: PERMISSIONS.RA_BILL_FINANCE_APPROVE,
          },
        },
        update: { allowed: false },
        create: {
          role: UserRole.FINANCIER,
          permission: PERMISSIONS.RA_BILL_FINANCE_APPROVE,
          allowed: false,
        },
      });
      await testPrisma.rolePermission.upsert({
        where: {
          role_permission: {
            role: UserRole.ADMIN,
            permission: PERMISSIONS.RA_BILL_FINANCE_APPROVE,
          },
        },
        update: { allowed: false },
        create: {
          role: UserRole.ADMIN,
          permission: PERMISSIONS.RA_BILL_FINANCE_APPROVE,
          allowed: false,
        },
      });

      const finDenied = await request(app)
        .post(`/api/billing/projects/${projectId}/ra-bills/${billId}/approve`)
        .set('Authorization', `Bearer ${finTok}`)
        .send({ comment: 'Revoked finance' });
      expect(finDenied.status).toBe(403);

      const adminDenied = await request(app)
        .post(`/api/billing/projects/${projectId}/ra-bills/${billId}/approve`)
        .set('Authorization', `Bearer ${adminTok}`)
        .send({ comment: 'Revoked admin finance' });
      expect(adminDenied.status).toBe(403);
    } finally {
      await testPrisma.rolePermission.deleteMany({
        where: {
          role: { in: [UserRole.FINANCIER, UserRole.ADMIN] },
          permission: PERMISSIONS.RA_BILL_FINANCE_APPROVE,
        },
      });
    }

    // With permission restored and certifiedAmount omitted, defaults to netPayable and approves
    const okRes = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${billId}/approve`)
      .set('Authorization', `Bearer ${finTok}`)
      .send({ comment: 'Approved with default netPayable' });
    expect(okRes.status).toBe(200);
    expect(okRes.body.data.stage).toBe('APPROVED');
    expect(Number(okRes.body.data.certifiedAmount)).toBe(netPayable);
  });

  it('Step 2: ignores request unitRate, rejects duplicate lineage & invalid measurements, and preserves prior billed amounts across BOQ rate revisions', async () => {
    const draftMeas = await testPrisma.measurementEntry.create({
      data: {
        projectId,
        boqItemId: boqV1ItemBId,
        measurementDate: new Date('2026-04-01'),
        quantity: 2,
        status: MeasurementStatus.DRAFT,
        createdById: PM_ID,
      },
    });
    const billedMeas = await testPrisma.measurementEntry.create({
      data: {
        projectId,
        boqItemId: boqV1ItemBId,
        measurementDate: new Date('2026-04-01'),
        quantity: 2,
        status: MeasurementStatus.VERIFIED,
        createdById: PM_ID,
        verifiedById: PM_ID,
      },
    });
    const otherLineageMeas = await testPrisma.measurementEntry.create({
      data: {
        projectId,
        boqItemId: boqV1ItemAId,
        measurementDate: new Date('2026-04-01'),
        quantity: 3,
        status: MeasurementStatus.VERIFIED,
        createdById: PM_ID,
        verifiedById: PM_ID,
      },
    });

    // Draft measurement refused (400)
    const draftRes = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({
        billPeriodFrom: '2026-04-01',
        billPeriodTo: '2026-04-15',
        items: [{ boqItemId: boqV1ItemBId, qtyThisBill: 2, measurementIds: [draftMeas.id] }],
      });
    expect(draftRes.status).toBe(400);

    // Wrong BOQ lineage measurement refused (400)
    const wrongLineageRes = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({
        billPeriodFrom: '2026-04-01',
        billPeriodTo: '2026-04-15',
        items: [{ boqItemId: boqV1ItemBId, qtyThisBill: 2, measurementIds: [otherLineageMeas.id] }],
      });
    expect(wrongLineageRes.status).toBe(400);

    // Request unitRate ignored & valid verified measurement billed
    const ignoredRateRes = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({
        billPeriodFrom: '2026-04-01',
        billPeriodTo: '2026-04-15',
        items: [
          {
            boqItemId: boqV1ItemBId,
            qtyThisBill: 5,
            unitRate: 99999,
            measurementIds: [billedMeas.id],
          },
        ],
      });
    expect(ignoredRateRes.status).toBe(201);
    expect(Number(ignoredRateRes.body.data.items[0].unitRate)).toBe(1000); // BOQ rate, NOT 99999
    expect(Number(ignoredRateRes.body.data.basicThisBill)).toBe(5000);

    // Already-billed measurement refused (400)
    const alreadyBilledRes = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({
        billPeriodFrom: '2026-04-16',
        billPeriodTo: '2026-04-30',
        items: [{ boqItemId: boqV1ItemBId, qtyThisBill: 2, measurementIds: [billedMeas.id] }],
      });
    expect(alreadyBilledRes.status).toBe(400);

    // Duplicate same BOQ item lineage refused (400)
    const dupLineRes = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({
        billPeriodFrom: '2026-04-16',
        billPeriodTo: '2026-04-30',
        items: [
          { boqItemId: boqV1ItemBId, qtyThisBill: 1 },
          { boqItemId: boqV1ItemBId, qtyThisBill: 2 },
        ],
      });
    expect(dupLineRes.status).toBe(400);

    // Revise BOQ to v2 with new rate on LINEAGE_B (1000 -> 1500)
    const ver2 = await testPrisma.boqVersion.create({
      data: {
        projectId,
        contractId,
        versionNumber: 2,
        label: 'Revised v2',
        status: BoqVersionStatus.ACTIVE,
        isBaseline: false,
        isActive: true,
        createdById: ADMIN_ID,
      },
    });
    const boqV2ItemB = await testPrisma.boqItem.create({
      data: {
        projectId,
        versionId: ver2.id,
        contractId,
        lineageId: LINEAGE_B,
        itemNo: 2,
        itemCode: 'RA-CON-01',
        description: 'Concrete Work Revised',
        unit: 'CUM',
        plannedQuantity: 60,
        unitRate: 1500,
        plannedAmount: 90000,
      },
    });

    // Duplicate lineage across v1 and v2 items on same bill refused (400)
    const crossVerDup = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({
        billPeriodFrom: '2026-05-01',
        billPeriodTo: '2026-05-15',
        items: [
          { boqItemId: boqV1ItemBId, qtyThisBill: 1 },
          { boqItemId: boqV2ItemB.id, qtyThisBill: 1 },
        ],
      });
    expect(crossVerDup.status).toBe(400);

    // Bill on v2 after rate revision (prior on LINEAGE_B: qty 5 from Step 1 Admin bill + qty 5 from ignoredRateRes = qty 10 @ 1000 = 10000)
    const postRevBill = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({
        billPeriodFrom: '2026-05-01',
        billPeriodTo: '2026-05-15',
        items: [{ boqItemId: boqV2ItemB.id, qtyThisBill: 4 }],
      });
    expect(postRevBill.status).toBe(201);
    const line = postRevBill.body.data.items[0];
    expect(Number(line.qtyUptoPrev)).toBe(10);
    expect(Number(line.amtUptoPrev)).toBe(10000); // preserved old rate 10*1000, NOT 10*1500=15000
    expect(Number(line.amtThisBill)).toBe(6000); // 4 * 1500
    expect(Number(line.amtUptoDate)).toBe(16000); // 10000 + 6000
    expect(Number(line.amtBalance)).toBe(74000); // (60 * 1500 = 90000) - 16000
    expect(Number(postRevBill.body.data.basicUptoPrev)).toBe(10000);
    expect(Number(postRevBill.body.data.basicThisBill)).toBe(6000);
    expect(Number(postRevBill.body.data.basicUptoDate)).toBe(16000);
  });
});
