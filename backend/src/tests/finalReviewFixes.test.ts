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
  LocationType,
  MeasurementStatus,
  OrgType,
  PrismaClient,
  ProjectType,
  UserRole,
} from '@prisma/client';
import { env } from '../config/env';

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

describe('Final Review Fixes — GRN discrepancyNotes, RA Measurement Linking & Site Receipt Valuation', () => {
  let db: PGlite;
  let socketServer: PGLiteSocketServer;
  let testPrisma: PrismaClient;
  let app: ReturnType<(typeof import('../app'))['createApp']>;

  const ORG_ID = '19000000-0000-4000-8000-000000000001';
  const ADMIN_ID = '29000000-0000-4000-8000-000000000001';
  const PM_ID = '29000000-0000-4000-8000-000000000002';
  const FIN_ID = '29000000-0000-4000-8000-000000000003';
  const STORE_ID = '29000000-0000-4000-8000-000000000004';
  const LINEAGE_1 = '39000000-0000-4000-8000-000000000001';
  const LINEAGE_2 = '39000000-0000-4000-8000-000000000002';

  let projectId = '';
  let vendorId = '';
  let centralWhId = '';
  let siteWhId = '';
  let boqItem1Id = '';
  let boqItem2Id = '';
  let directMatId = '';
  let poolFuelId = '';
  let poolAltMatId = '';

  let adminTok = '';
  let pmTok = '';
  let finTok = '';
  let storeTok = '';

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
      data: { id: ORG_ID, name: 'Final Fix Org', orgType: OrgType.MAIN_CONTRACTOR },
    });
    await testPrisma.user.createMany({
      data: [
        { id: ADMIN_ID, organizationId: ORG_ID, name: 'Admin', email: 'ff-admin@t.com', passwordHash: pwHash, role: UserRole.ADMIN },
        { id: PM_ID, organizationId: ORG_ID, name: 'PM', email: 'ff-pm@t.com', passwordHash: pwHash, role: UserRole.PROJECT_MANAGER },
        { id: FIN_ID, organizationId: ORG_ID, name: 'Fin', email: 'ff-fin@t.com', passwordHash: pwHash, role: UserRole.FINANCIER },
        { id: STORE_ID, organizationId: ORG_ID, name: 'Store', email: 'ff-store@t.com', passwordHash: pwHash, role: UserRole.STOREKEEPER },
      ],
    });

    adminTok = makeToken(ADMIN_ID, UserRole.ADMIN, ORG_ID);
    pmTok = makeToken(PM_ID, UserRole.PROJECT_MANAGER, ORG_ID);
    finTok = makeToken(FIN_ID, UserRole.FINANCIER, ORG_ID);
    storeTok = makeToken(STORE_ID, UserRole.STOREKEEPER, ORG_ID);

    const pRes = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${adminTok}`)
      .send({
        code: 'FF-PROJ-1',
        name: 'Final Review Project',
        projectType: ProjectType.ROADS,
        contractValue: 1000000,
        plannedProfit: 100000,
        startDate: '2026-01-01',
        endDate: '2026-12-31',
        status: 'ONGOING',
      });
    expect(pRes.status).toBe(201);
    projectId = pRes.body.data.id;

    const proj = await testPrisma.project.findUniqueOrThrow({
      where: { id: projectId },
      include: { contracts: true },
    });
    const contractId = proj.contracts[0].id;

    await testPrisma.projectMember.createMany({
      data: [
        { projectId, userId: PM_ID, roleInProject: UserRole.PROJECT_MANAGER },
        { projectId, userId: FIN_ID, roleInProject: UserRole.FINANCIER },
        { projectId, userId: STORE_ID, roleInProject: UserRole.STOREKEEPER },
      ],
    });

    const ver = await testPrisma.boqVersion.create({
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
    const item1 = await testPrisma.boqItem.create({
      data: {
        projectId,
        versionId: ver.id,
        contractId,
        lineageId: LINEAGE_1,
        itemNo: 1,
        itemCode: 'DSR-16.1',
        description: 'Subgrade preparation',
        unit: 'SQM',
        plannedQuantity: 100,
        unitRate: 45,
        plannedAmount: 4500,
      },
    });
    const item2 = await testPrisma.boqItem.create({
      data: {
        projectId,
        versionId: ver.id,
        contractId,
        lineageId: LINEAGE_2,
        itemNo: 2,
        itemCode: 'DSR-16.2',
        description: 'Concrete work',
        unit: 'CUM',
        plannedQuantity: 50,
        unitRate: 260,
        plannedAmount: 13000,
      },
    });
    boqItem1Id = item1.id;
    boqItem2Id = item2.id;

    const vendor = await testPrisma.vendor.create({ data: { name: 'FF Vendor' } });
    vendorId = vendor.id;

    const centralWh = await testPrisma.warehouseLocation.create({
      data: { code: 'FF-WH-C', name: 'Central WH', locationType: LocationType.CENTRAL, projectId: null },
    });
    centralWhId = centralWh.id;

    const siteWh = await testPrisma.warehouseLocation.create({
      data: { code: 'FF-WH-S', name: 'Site WH', locationType: LocationType.SITE, projectId },
    });
    siteWhId = siteWh.id;

    const directMat = await testPrisma.material.create({
      data: {
        projectId,
        code: 'FF-CEM',
        name: 'Site Cement',
        category: 'Cement',
        unit: 'BAG',
        standardRate: 400,
      },
    });
    directMatId = directMat.id;

    const poolFuel = await testPrisma.material.create({
      data: {
        projectId: null,
        code: 'DSL-HSD',
        name: 'High Speed Diesel',
        category: 'Fuel',
        unit: 'LITRE',
        standardRate: 0,
      },
    });
    poolFuelId = poolFuel.id;

    const poolAlt = await testPrisma.material.create({
      data: {
        projectId: null,
        code: 'BIT-VG30',
        name: 'Bitumen VG30',
        category: 'Bitumen',
        unit: 'KG',
        standardRate: 0,
      },
    });
    poolAltMatId = poolAlt.id;
  }, 30000);

  afterAll(async () => {
    await testPrisma?.$disconnect();
    await socketServer?.stop();
    await db?.close();
  });

  it('Step 1: Direct-to-Project GRN persists discrepancyNotes without Prisma error, records exact qty/rate/cost, and Central Pool GRN continues to work', async () => {
    const grnRes = await request(app)
      .post(`/api/inventory/projects/${projectId}/grns`)
      .set('Authorization', `Bearer ${storeTok}`)
      .send({
        vendorId,
        warehouseId: siteWhId,
        grnNumber: 'GRN-DIRECT-01',
        receivedDate: '2026-12-31',
        taxMode: 'INTRA_STATE',
        items: [
          {
            materialId: directMatId,
            orderedQty: 20,
            deliveredQty: 20,
            acceptedQty: 18,
            rejectedQty: 2,
            unitRate: 410,
            gstRate: 18,
            batchNo: 'B-DIR-1',
            discrepancyNotes: '2 bags torn in transit',
            remarks: 'Site gate check',
          },
        ],
      });

    expect(grnRes.status).toBe(201);
    expect(grnRes.body.data.discrepancyNotes).toContain('FF-CEM');
    expect(grnRes.body.data.discrepancyNotes).toContain('2 bags torn in transit');
    expect(Number(grnRes.body.data.taxableAmount)).toBe(7380); // 18 * 410
    expect(Number(grnRes.body.data.gstAmount)).toBe(1328.4); // 18% of 7380
    expect(Number(grnRes.body.data.totalAmount)).toBe(8708.4);

    const ledgerRow = await testPrisma.materialStockLedger.findFirst({
      where: { referenceId: grnRes.body.data.id, referenceType: 'GRN' },
    });
    expect(ledgerRow).not.toBeNull();
    expect(Number(ledgerRow?.quantityDelta)).toBe(18);
    expect(Number(ledgerRow?.unitRate)).toBe(410);
    expect(Number(ledgerRow?.totalCost)).toBe(7380);

    // Central Pool GRN continues to work cleanly
    const poolGrnRes = await request(app)
      .post('/api/pool/grns')
      .set('Authorization', `Bearer ${storeTok}`)
      .send({
        vendorId,
        warehouseId: centralWhId,
        grnNumber: 'GRN-POOL-01',
        receivedDate: '2026-12-31',
        items: [
          {
            materialId: poolFuelId,
            orderedQty: 100,
            deliveredQty: 100,
            acceptedQty: 100,
            rejectedQty: 0,
            unitRate: 95,
            gstRate: 0,
            batchNo: 'B-DSL-1',
          },
        ],
      });
    expect(poolGrnRes.status).toBe(201);
    const poolLedgerRow = await testPrisma.materialStockLedger.findFirst({
      where: { referenceId: poolGrnRes.body.data.id, referenceType: 'COMPANY_GRN' },
    });
    expect(poolLedgerRow).not.toBeNull();
    expect(Number(poolLedgerRow?.quantityDelta)).toBe(100);
    expect(Number(poolLedgerRow?.unitRate)).toBe(95);
    expect(Number(poolLedgerRow?.totalCost)).toBe(9500);
  });

  it('Step 2: Full measurement lifecycle links on bill create, stays billed after approval, rolls back on failed create, and releases on reject for re-billing', async () => {
    // Create & verify measurement 1 on DSR-16.1 (qty 10)
    const m1Res = await request(app)
      .post(`/api/measurements/projects/${projectId}`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({
        boqItemId: boqItem1Id,
        measurementDate: '2026-12-20',
        rfiNumber: 'RFI-FF-1',
        description: 'Chainage 0-10',
        locationFrom: 0,
        locationTo: 10,
        side: 'LHS',
        nos: 1,
        length: 10,
        breadth: 1,
        depth: 1,
      });
    expect(m1Res.status).toBe(201);
    const m1Id = m1Res.body.data.id;

    await request(app)
      .patch(`/api/measurements/projects/${projectId}/${m1Id}/verify`)
      .set('Authorization', `Bearer ${pmTok}`)
      .expect(200);

    // Create draft measurement (must fail linking and leave m1 untouched)
    const mDraftRes = await request(app)
      .post(`/api/measurements/projects/${projectId}`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({
        boqItemId: boqItem1Id,
        measurementDate: '2026-12-21',
        quantity: 4,
      });
    expect(mDraftRes.status).toBe(201);
    const mDraftId = mDraftRes.body.data.id;

    const failBill = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({
        billPeriodFrom: '2026-12-01',
        billPeriodTo: '2026-12-25',
        items: [{ boqItemId: boqItem1Id, qtyThisBill: 14, measurementIds: [m1Id, mDraftId] }],
      });
    expect(failBill.status).toBe(400);

    const m1AfterFail = await testPrisma.measurementEntry.findUnique({ where: { id: m1Id } });
    expect(m1AfterFail?.status).toBe(MeasurementStatus.VERIFIED);
    expect(m1AfterFail?.raBillId).toBeNull();

    // Create RA-01 linking m1 -> Submit -> PM Approve -> Finance Approve
    const bill1Res = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({
        billPeriodFrom: '2026-12-01',
        billPeriodTo: '2026-12-25',
        items: [{ boqItemId: boqItem1Id, qtyThisBill: 10, measurementIds: [m1Id] }],
      });
    expect(bill1Res.status).toBe(201);
    const bill1Id = bill1Res.body.data.id;

    await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${bill1Id}/submit`)
      .set('Authorization', `Bearer ${pmTok}`)
      .expect(200);
    await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${bill1Id}/approve`)
      .set('Authorization', `Bearer ${pmTok}`)
      .expect(200);
    await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${bill1Id}/approve`)
      .set('Authorization', `Bearer ${finTok}`)
      .expect(200);

    const m1Billed = await testPrisma.measurementEntry.findUnique({ where: { id: m1Id } });
    expect(m1Billed?.status).toBe(MeasurementStatus.BILLED);
    expect(m1Billed?.raBillId).toBe(bill1Id);

    // BOQ items must now show qtyUptoPrev = 10 and Verified Unbilled (qtyThisPeriod) = 0
    const boqAfter = await request(app)
      .get(`/api/boq/projects/${projectId}/items`)
      .set('Authorization', `Bearer ${pmTok}`);
    expect(boqAfter.status).toBe(200);
    const dsr16_1 = boqAfter.body.data.find((b: { id: string }) => b.id === boqItem1Id);
    expect(dsr16_1.qtyUptoPrev).toBe(10);
    expect(dsr16_1.qtyThisPeriod).toBe(0);

    // GET measurements includes boqItem.lineageId
    const measListRes = await request(app)
      .get(`/api/measurements/projects/${projectId}?status=VERIFIED`)
      .set('Authorization', `Bearer ${pmTok}`);
    expect(measListRes.status).toBe(200);
    expect(measListRes.body.data.every((m: { id: string }) => m.id !== m1Id)).toBe(true);

    // Verify mDraft -> Bill 2 -> Reject -> measurement released -> Bill 3 succeeds
    await request(app)
      .patch(`/api/measurements/projects/${projectId}/${mDraftId}/verify`)
      .set('Authorization', `Bearer ${pmTok}`)
      .expect(200);

    const measWithLineage = await request(app)
      .get(`/api/measurements/projects/${projectId}?status=VERIFIED`)
      .set('Authorization', `Bearer ${pmTok}`);
    const verifiedDraft = measWithLineage.body.data.find((m: { id: string }) => m.id === mDraftId);
    expect(verifiedDraft?.boqItem?.lineageId).toBe(LINEAGE_1);

    const bill2Res = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({
        billPeriodFrom: '2026-12-26',
        billPeriodTo: '2026-12-30',
        items: [{ boqItemId: boqItem1Id, qtyThisBill: 4, measurementIds: [mDraftId] }],
      });
    expect(bill2Res.status).toBe(201);
    const bill2Id = bill2Res.body.data.id;

    // Duplicate billing attempt on already-billed measurement -> 400
    const dupBill = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({
        billPeriodFrom: '2026-12-26',
        billPeriodTo: '2026-12-30',
        items: [{ boqItemId: boqItem1Id, qtyThisBill: 4, measurementIds: [mDraftId] }],
      });
    expect(dupBill.status).toBe(400);

    await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${bill2Id}/submit`)
      .set('Authorization', `Bearer ${pmTok}`)
      .expect(200);
    await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills/${bill2Id}/reject`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({ comment: 'Re-measure' })
      .expect(200);

    const released = await testPrisma.measurementEntry.findUnique({ where: { id: mDraftId } });
    expect(released?.status).toBe(MeasurementStatus.VERIFIED);
    expect(released?.raBillId).toBeNull();

    const bill3Res = await request(app)
      .post(`/api/billing/projects/${projectId}/ra-bills`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({
        billPeriodFrom: '2026-12-26',
        billPeriodTo: '2026-12-31',
        items: [{ boqItemId: boqItem1Id, qtyThisBill: 4, measurementIds: [mDraftId] }],
      });
    expect(bill3Res.status).toBe(201);

    const reBilled = await testPrisma.measurementEntry.findUnique({ where: { id: mDraftId } });
    expect(reBilled?.status).toBe(MeasurementStatus.BILLED);
    expect(reBilled?.raBillId).toBe(bill3Res.body.data.id);
    expect(boqItem2Id).toBeTruthy();
  });

  it('Step 3: Preserves weighted allocation rate across Company GRN -> Allocation -> Site Receipt -> Site Inventory and SITE_ISSUE (no hardcoding)', async () => {
    // Pool receipt of BIT-VG30 at ₹120/KG (tests non-hardcoded dynamic rate)
    const altGrn = await request(app)
      .post('/api/pool/materials/receipt')
      .set('Authorization', `Bearer ${storeTok}`)
      .send({
        materialId: poolAltMatId,
        quantity: 200,
        unitRate: 120,
        batchNo: 'B-BIT-1',
      });
    expect(altGrn.status).toBe(201);

    // Allocate 50 L of DSL-HSD (already in pool from Step 1 at ₹95) and 60 KG of BIT-VG30 (at ₹120)
    const allocFuel = await request(app)
      .post('/api/pool/materials/allocate')
      .set('Authorization', `Bearer ${storeTok}`)
      .send({ materialId: poolFuelId, projectId, quantity: 50, remarks: 'Fuel allocation' });
    expect(allocFuel.status).toBe(201);
    expect(Number(allocFuel.body.data.unitRate)).toBe(95);
    expect(Number(allocFuel.body.data.totalCost)).toBe(4750);

    const allocBit = await request(app)
      .post('/api/pool/materials/allocate')
      .set('Authorization', `Bearer ${storeTok}`)
      .send({ materialId: poolAltMatId, projectId, quantity: 60, remarks: 'Bitumen allocation' });
    expect(allocBit.status).toBe(201);
    expect(Number(allocBit.body.data.unitRate)).toBe(120);
    expect(Number(allocBit.body.data.totalCost)).toBe(7200);

    // Single stock-movement SITE_RECEIPT for DSL-HSD (unitRate omitted) -> must inherit ₹95 & ₹4,750
    const siteRecFuel = await request(app)
      .post(`/api/inventory/projects/${projectId}/stock-movement`)
      .set('Authorization', `Bearer ${storeTok}`)
      .send({
        materialId: poolFuelId,
        movementType: 'SITE_RECEIPT',
        quantity: 50,
        remarks: 'Confirm DSL receipt',
      });
    expect(siteRecFuel.status).toBe(201);
    expect(Number(siteRecFuel.body.data.unitRate)).toBe(95);
    expect(Number(siteRecFuel.body.data.totalCost)).toBe(4750);

    // Bulk stock-movement SITE_RECEIPT for BIT-VG30 (unitRate omitted) -> must inherit ₹120 & ₹7,200
    const batchRecBit = await request(app)
      .post(`/api/inventory/projects/${projectId}/stock-movements/bulk`)
      .set('Authorization', `Bearer ${storeTok}`)
      .send({
        items: [
          {
            materialId: poolAltMatId,
            movementType: 'SITE_RECEIPT',
            quantity: 60,
            remarks: 'Confirm BIT receipt',
          },
        ],
      });
    expect(batchRecBit.status).toBe(201);
    expect(Number(batchRecBit.body.data[0].unitRate)).toBe(120);
    expect(Number(batchRecBit.body.data[0].totalCost)).toBe(7200);

    // Admin reads project materials -> avgUnitRate matches 95 and 120
    const projMats = await request(app)
      .get(`/api/inventory/projects/${projectId}/materials`)
      .set('Authorization', `Bearer ${adminTok}`);
    expect(projMats.status).toBe(200);
    const fuelRow = projMats.body.data.find((m: { id: string }) => m.id === poolFuelId);
    const bitRow = projMats.body.data.find((m: { id: string }) => m.id === poolAltMatId);
    expect(fuelRow.avgUnitRate).toBe(95);
    expect(bitRow.avgUnitRate).toBe(120);

    // Subsequent SITE_ISSUE inherits ₹95
    const issueFuel = await request(app)
      .post(`/api/inventory/projects/${projectId}/stock-movement`)
      .set('Authorization', `Bearer ${storeTok}`)
      .send({
        materialId: poolFuelId,
        movementType: 'SITE_ISSUE',
        quantity: 10,
        remarks: 'Issue fuel to loader',
      });
    expect(issueFuel.status).toBe(201);
    expect(Number(issueFuel.body.data.unitRate)).toBe(95);
    expect(Number(issueFuel.body.data.totalCost)).toBe(950);

    // Offline sync SITE_RECEIPT preserves allocated rate on remaining allocation
    const allocFuel2 = await request(app)
      .post('/api/pool/materials/allocate')
      .set('Authorization', `Bearer ${storeTok}`)
      .send({ materialId: poolFuelId, projectId, quantity: 20, remarks: 'Second fuel allocation' });
    expect(allocFuel2.status).toBe(201);

    const syncRes = await request(app)
      .post(`/api/sync/projects/${projectId}/batch`)
      .set('Authorization', `Bearer ${adminTok}`)
      .send({
        mutations: [
          {
            clientSyncId: 'ff-sync-site-receipt-1',
            entityType: 'STOCK_MOVEMENT',
            operation: 'CREATE',
            payload: {
              materialId: poolFuelId,
              movementType: 'SITE_RECEIPT',
              quantity: 20,
            },
          },
        ],
      });
    expect(syncRes.status).toBe(200);
    expect(
      syncRes.body.applied.some(
        (a: { clientSyncId: string }) => a.clientSyncId === 'ff-sync-site-receipt-1'
      )
    ).toBe(true);
    const syncedRow = await testPrisma.materialStockLedger.findUnique({
      where: { clientSyncId: 'ff-sync-site-receipt-1' },
    });
    expect(Number(syncedRow?.unitRate)).toBe(95);
    expect(Number(syncedRow?.totalCost)).toBe(1900);
  });
});
