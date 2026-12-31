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
  OrgType,
  PrismaClient,
  ProjectType,
  PurchaseOrderStatus,
  StockMovementType,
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

describe('Actual Cost (EVM) & Pool Stock Integrity Rules', () => {
  let db: PGlite;
  let socketServer: PGLiteSocketServer;
  let testPrisma: PrismaClient;
  let app: ReturnType<(typeof import('../app'))['createApp']>;

  const ORG_ID = '14000000-0000-4000-8000-000000000001';
  const ADMIN_ID = '24000000-0000-4000-8000-000000000001';

  let adminTok = '';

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
      data: { id: ORG_ID, name: 'Cost Stock Org', orgType: OrgType.MAIN_CONTRACTOR },
    });
    await testPrisma.user.create({
      data: {
        id: ADMIN_ID,
        organizationId: ORG_ID,
        name: 'Admin User',
        email: 'cs-admin@t.com',
        passwordHash: pwHash,
        role: UserRole.ADMIN,
      },
    });
    adminTok = makeToken(ADMIN_ID, UserRole.ADMIN, ORG_ID);
  }, 30000);

  afterAll(async () => {
    await testPrisma?.$disconnect();
    await socketServer?.stop();
    await db?.close();
  });

  it('Steps 1-3 (/evm): includes CONSUMPTION in AC and drops EQUIPMENT_FUEL ledger rows when log fuelCost > 0 across total and S-curve', async () => {
    const proj = await testPrisma.project.create({
      data: {
        code: 'EVM-AC-1',
        name: 'EVM Actual Cost Test',
        projectType: ProjectType.ROADS,
        contractValue: 100000,
        plannedBudget: 90000,
        startDate: new Date('2026-01-01'),
        endDate: new Date('2026-12-31'),
      },
    });

    await testPrisma.projectExpense.create({
      data: {
        projectId: proj.id,
        category: 'Site Misc',
        amount: 5000,
        expenseDate: new Date('2026-03-10'),
      },
    });

    const cement = await testPrisma.material.create({
      data: {
        projectId: proj.id,
        code: 'CEM-AC',
        name: 'Cement AC',
        category: 'Cement',
        unit: 'BAG',
        standardRate: 400,
      },
    });
    const diesel = await testPrisma.material.create({
      data: {
        projectId: proj.id,
        code: 'HSD-AC',
        name: 'Diesel AC',
        category: 'Fuel',
        unit: 'L',
        standardRate: 95,
      },
    });

    await testPrisma.materialStockLedger.createMany({
      data: [
        {
          projectId: proj.id,
          materialId: cement.id,
          movementType: StockMovementType.SITE_ISSUE,
          quantityDelta: -10,
          unitRate: 300,
          totalCost: 3000,
          occurredAt: new Date('2026-03-11T10:00:00Z'),
        },
        {
          projectId: proj.id,
          materialId: cement.id,
          movementType: StockMovementType.CONSUMPTION,
          quantityDelta: -10,
          unitRate: 400,
          totalCost: 4000,
          occurredAt: new Date('2026-03-12T10:00:00Z'),
        },
        {
          projectId: proj.id,
          materialId: cement.id,
          movementType: StockMovementType.WASTE,
          quantityDelta: -2,
          unitRate: 500,
          totalCost: 1000,
          occurredAt: new Date('2026-03-13T10:00:00Z'),
        },
      ],
    });

    const eq = await testPrisma.equipment.create({
      data: {
        projectId: proj.id,
        assetCode: 'EX-EVM-1',
        name: 'EVM Excavator',
        hourlyRate: 1000,
      },
    });

    // Log 1: explicit fuelCost > 0 (1900) + EQUIPMENT_FUEL ledger row (1900) -> ledger row MUST be dropped to avoid double counting
    const logWithFuelCost = await testPrisma.equipmentLog.create({
      data: {
        projectId: proj.id,
        equipmentId: eq.id,
        logDate: new Date('2026-03-14'),
        productiveHours: 3,
        rentalOrOpCost: 3000,
        fuelLitres: 20,
        fuelCost: 1900,
      },
    });
    await testPrisma.materialStockLedger.create({
      data: {
        projectId: proj.id,
        materialId: diesel.id,
        movementType: StockMovementType.SITE_ISSUE,
        quantityDelta: -20,
        unitRate: 95,
        totalCost: 1900,
        referenceType: 'EQUIPMENT_FUEL',
        referenceId: logWithFuelCost.id,
        occurredAt: new Date('2026-03-14T10:00:00Z'),
      },
    });

    // Log 2: fuelCost = 0 + EQUIPMENT_FUEL ledger row (950) -> ledger row MUST be kept!
    const logZeroFuelCost = await testPrisma.equipmentLog.create({
      data: {
        projectId: proj.id,
        equipmentId: eq.id,
        logDate: new Date('2026-03-15'),
        productiveHours: 1.5,
        rentalOrOpCost: 1500,
        fuelLitres: 10,
        fuelCost: 0,
      },
    });
    await testPrisma.materialStockLedger.create({
      data: {
        projectId: proj.id,
        materialId: diesel.id,
        movementType: StockMovementType.SITE_ISSUE,
        quantityDelta: -10,
        unitRate: 95,
        totalCost: 950,
        referenceType: 'EQUIPMENT_FUEL',
        referenceId: logZeroFuelCost.id,
        occurredAt: new Date('2026-03-15T10:00:00Z'),
      },
    });

    const evmRes = await request(app)
      .get(`/api/analytics/projects/${proj.id}/evm`)
      .set('Authorization', `Bearer ${adminTok}`);
    expect(evmRes.status).toBe(200);

    // materialIssuesAndWaste = 3000 (SITE_ISSUE) + 4000 (CONSUMPTION) + 1000 (WASTE) + 950 (log2 EQUIPMENT_FUEL) = 8950
    // (1900 from log1 EQUIPMENT_FUEL is dropped because log1.fuelCost = 1900 > 0)
    expect(evmRes.body.data.costBreakdown.directExpenses).toBe(5000);
    expect(evmRes.body.data.costBreakdown.materialIssuesAndWaste).toBe(8950);
    expect(evmRes.body.data.costBreakdown.equipmentAndFuel).toBe(6400); // 3000 + 1900 + 1500 + 0
    expect(evmRes.body.data.evm.ac).toBe(20350);

    const sCurveLast = evmRes.body.data.sCurve[evmRes.body.data.sCurve.length - 1];
    expect(sCurveLast.acCumulative).toBe(20350);
  });

  it('Steps 4 & 5 (Pool GRN + Reversal): checks vendor, PO status, combined material lines, excludes REVERSED GRNs, and marks COMPANY_GRN reversed', async () => {
    const v1 = await testPrisma.vendor.create({ data: { name: 'Vendor Alpha' } });
    const v2 = await testPrisma.vendor.create({ data: { name: 'Vendor Beta' } });
    const steel = await testPrisma.material.create({
      data: {
        projectId: null,
        code: 'STL-POOL-1',
        name: 'Pool TMT Steel',
        category: 'Steel',
        unit: 'MT',
        standardRate: 60000,
      },
    });

    const poRes = await request(app)
      .post('/api/pool/purchase-orders')
      .set('Authorization', `Bearer ${adminTok}`)
      .send({
        poNumber: 'CPO-101',
        vendorId: v1.id,
        orderDate: '2026-04-01',
        items: [{ materialId: steel.id, orderedQty: 100, unitRate: 60000 }],
      });
    expect(poRes.status).toBe(201);
    const poId = poRes.body.data.id;

    // 1. Refuse different vendor
    const badVendor = await request(app)
      .post('/api/pool/grns')
      .set('Authorization', `Bearer ${adminTok}`)
      .send({
        poId,
        vendorId: v2.id,
        grnNumber: 'CGRN-BAD-VEN',
        receivedDate: '2026-04-02',
        items: [{ materialId: steel.id, deliveredQty: 10, acceptedQty: 10, unitRate: 60000 }],
      });
    expect(badVendor.status).toBe(400);

    // 2. Total lines of the same material before limit check (60 + 60 = 120 > 100 -> 400)
    const splitOver = await request(app)
      .post('/api/pool/grns')
      .set('Authorization', `Bearer ${adminTok}`)
      .send({
        poId,
        vendorId: v1.id,
        grnNumber: 'CGRN-SPLIT-OVER',
        receivedDate: '2026-04-02',
        items: [
          { materialId: steel.id, deliveredQty: 60, acceptedQty: 60, unitRate: 60000, batchNo: 'B1' },
          { materialId: steel.id, deliveredQty: 60, acceptedQty: 60, unitRate: 60000, batchNo: 'B2' },
        ],
      });
    expect(splitOver.status).toBe(400);

    // 3. Post valid partial GRN (60) -> PO becomes PARTIAL_RECEIVED
    const grn1Res = await request(app)
      .post('/api/pool/grns')
      .set('Authorization', `Bearer ${adminTok}`)
      .send({
        poId,
        vendorId: v1.id,
        grnNumber: 'CGRN-001',
        receivedDate: '2026-04-02',
        items: [{ materialId: steel.id, deliveredQty: 60, acceptedQty: 60, unitRate: 60000 }],
      });
    expect(grn1Res.status).toBe(201);
    const grn1Id = grn1Res.body.data.id;

    // 4. Reverse COMPANY_GRN ledger entry -> marks GRN status = REVERSED & PO returns to ISSUED
    const ledgerRow = await testPrisma.materialStockLedger.findFirst({
      where: { referenceType: 'COMPANY_GRN', referenceId: grn1Id },
    });
    expect(ledgerRow).not.toBeNull();

    const revRes = await request(app)
      .post(`/api/pool/transactions/${ledgerRow!.id}/reverse`)
      .set('Authorization', `Bearer ${adminTok}`)
      .send({ reason: 'Wrong batch entry' });
    expect(revRes.status).toBe(201);

    const grn1AfterRev = await testPrisma.goodsReceiptNote.findUnique({ where: { id: grn1Id } });
    expect(grn1AfterRev?.status).toBe('REVERSED');
    const poAfterRev = await testPrisma.purchaseOrder.findUnique({ where: { id: poId } });
    expect(poAfterRev?.status).toBe(PurchaseOrderStatus.ISSUED);

    // 5. Post full 100 against the PO (excluded REVERSED GRN of 60 would otherwise block 60 + 100 > 100!) -> 201 & COMPLETED
    const grn2Res = await request(app)
      .post('/api/pool/grns')
      .set('Authorization', `Bearer ${adminTok}`)
      .send({
        poId,
        vendorId: v1.id,
        grnNumber: 'CGRN-002',
        receivedDate: '2026-04-03',
        items: [
          { materialId: steel.id, deliveredQty: 50, acceptedQty: 50, unitRate: 60000, batchNo: 'B3' },
          { materialId: steel.id, deliveredQty: 50, acceptedQty: 50, unitRate: 60000, batchNo: 'B4' },
        ],
      });
    expect(grn2Res.status).toBe(201);

    const poCompleted = await testPrisma.purchaseOrder.findUnique({ where: { id: poId } });
    expect(poCompleted?.status).toBe(PurchaseOrderStatus.COMPLETED);

    // 6. Refuse GRN against COMPLETED PO
    const onCompleted = await request(app)
      .post('/api/pool/grns')
      .set('Authorization', `Bearer ${adminTok}`)
      .send({
        poId,
        vendorId: v1.id,
        grnNumber: 'CGRN-AFTER-COMP',
        receivedDate: '2026-04-04',
        items: [{ materialId: steel.id, deliveredQty: 5, acceptedQty: 5, unitRate: 60000 }],
      });
    expect(onCompleted.status).toBe(400);

    // 7. Refuse GRN against CANCELLED PO
    const cancelledPo = await testPrisma.purchaseOrder.create({
      data: {
        projectId: null,
        poNumber: 'CPO-CANCELLED',
        vendorId: v1.id,
        orderDate: new Date('2026-04-01'),
        status: PurchaseOrderStatus.CANCELLED,
        totalAmount: 1000,
        items: { create: [{ materialId: steel.id, orderedQty: 10, unitRate: 60000, totalAmount: 600000 }] },
      },
    });
    const onCancelled = await request(app)
      .post('/api/pool/grns')
      .set('Authorization', `Bearer ${adminTok}`)
      .send({
        poId: cancelledPo.id,
        vendorId: v1.id,
        grnNumber: 'CGRN-AFTER-CANC',
        receivedDate: '2026-04-04',
        items: [{ materialId: steel.id, deliveredQty: 5, acceptedQty: 5, unitRate: 60000 }],
      });
    expect(onCancelled.status).toBe(400);
  });

  it('Step 6 (/api/pool/transactions): combines projectId, warehouseId, and q inside AND so filters do not overwrite each other', async () => {
    const p1 = await testPrisma.project.create({
      data: { code: 'TX-P1', name: 'Tx Proj 1', projectType: ProjectType.ROADS, contractValue: 1000, plannedProfit: 100 },
    });
    const p2 = await testPrisma.project.create({
      data: { code: 'TX-P2', name: 'Tx Proj 2', projectType: ProjectType.ROADS, contractValue: 1000, plannedProfit: 100 },
    });
    const wh1 = await testPrisma.warehouseLocation.create({
      data: { code: 'WH-TX-1', name: 'North Yard', locationType: 'CENTRAL' },
    });
    const wh2 = await testPrisma.warehouseLocation.create({
      data: { code: 'WH-TX-2', name: 'South Yard', locationType: 'CENTRAL' },
    });
    const matCem = await testPrisma.material.create({
      data: { projectId: null, code: 'CEM-TX', name: 'OPC Cement Tx', category: 'Cement', unit: 'BAG', standardRate: 400 },
    });
    const matStl = await testPrisma.material.create({
      data: { projectId: null, code: 'STL-TX', name: 'TMT Steel Tx', category: 'Steel', unit: 'MT', standardRate: 60000 },
    });

    const txMatch = await testPrisma.materialStockLedger.create({
      data: {
        projectId: p1.id,
        warehouseId: wh1.id,
        materialId: matCem.id,
        movementType: StockMovementType.ALLOCATE,
        quantityDelta: 50,
        remarks: 'CEM match all 3',
      },
    });
    await testPrisma.materialStockLedger.createMany({
      data: [
        {
          projectId: p1.id,
          warehouseId: wh2.id, // wrong warehouse
          materialId: matCem.id,
          movementType: StockMovementType.ALLOCATE,
          quantityDelta: 20,
          remarks: 'CEM wrong warehouse',
        },
        {
          projectId: p2.id, // wrong project
          warehouseId: wh1.id,
          materialId: matCem.id,
          movementType: StockMovementType.ALLOCATE,
          quantityDelta: 30,
          remarks: 'CEM wrong project',
        },
        {
          projectId: p1.id,
          warehouseId: wh1.id,
          materialId: matStl.id, // wrong search q
          movementType: StockMovementType.ALLOCATE,
          quantityDelta: 5,
          remarks: 'Steel bar unrelated',
        },
      ],
    });

    const res = await request(app)
      .get(`/api/pool/transactions?projectId=${p1.id}&warehouseId=${wh1.id}&q=CEM`)
      .set('Authorization', `Bearer ${adminTok}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].id).toBe(txMatch.id);
  });
});
