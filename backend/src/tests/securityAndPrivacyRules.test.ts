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

describe('Security, Docker Secrets & Storekeeper Financial Redaction Rules', () => {
  let db: PGlite;
  let socketServer: PGLiteSocketServer;
  let testPrisma: PrismaClient;
  let app: ReturnType<(typeof import('../app'))['createApp']>;

  const ORG_ID = '15000000-0000-4000-8000-000000000001';
  const ADMIN_ID = '25000000-0000-4000-8000-000000000001';
  const STORE_ID = '25000000-0000-4000-8000-000000000002';

  let projectId = '';
  let poolMatId = '';
  let projMatId = '';

  let adminTok = '';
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
      data: { id: ORG_ID, name: 'Security Org', orgType: OrgType.MAIN_CONTRACTOR },
    });
    await testPrisma.user.createMany({
      data: [
        { id: ADMIN_ID, organizationId: ORG_ID, name: 'Admin', email: 'sec-admin@t.com', passwordHash: pwHash, role: UserRole.ADMIN },
        { id: STORE_ID, organizationId: ORG_ID, name: 'Storekeeper', email: 'sec-store@t.com', passwordHash: pwHash, role: UserRole.STOREKEEPER },
      ],
    });
    adminTok = makeToken(ADMIN_ID, UserRole.ADMIN, ORG_ID);
    storeTok = makeToken(STORE_ID, UserRole.STOREKEEPER, ORG_ID);

    const proj = await testPrisma.project.create({
      data: {
        code: 'SEC-P1',
        name: 'Security Project',
        projectType: ProjectType.ROADS,
        contractValue: 500000,
        plannedProfit: 50000,
      },
    });
    projectId = proj.id;

    // Pool material + opening stock
    const pMat = await testPrisma.material.create({
      data: {
        projectId: null,
        code: 'CEM-SEC',
        name: 'Pool Cement Sec',
        category: 'Cement',
        unit: 'BAG',
        standardRate: 400,
      },
    });
    poolMatId = pMat.id;
    await testPrisma.materialStockLedger.create({
      data: {
        projectId: null,
        materialId: poolMatId,
        movementType: StockMovementType.OPENING,
        quantityDelta: 100,
        unitRate: 400,
        taxableAmount: 40000,
        gstAmount: 0,
        totalCost: 40000,
      },
    });

    // Pool late PO
    const vendor = await testPrisma.vendor.create({ data: { name: 'Sec Vendor' } });
    await testPrisma.purchaseOrder.create({
      data: {
        projectId: null,
        poNumber: 'PO-SEC-LATE',
        vendorId: vendor.id,
        orderDate: new Date('2025-01-01'),
        expectedDate: new Date('2025-01-10'),
        status: PurchaseOrderStatus.ISSUED,
        taxableAmount: 50000,
        gstAmount: 9000,
        totalAmount: 59000,
        items: {
          create: [
            {
              materialId: poolMatId,
              orderedQty: 100,
              unitRate: 500,
              gstRate: 18,
              taxableAmount: 50000,
              gstAmount: 9000,
              totalAmount: 59000,
            },
          ],
        },
      },
    });

    // Pool spare part
    await testPrisma.sparePart.create({
      data: {
        projectId: null,
        partCode: 'SP-SEC-01',
        name: 'Hydraulic Filter',
        unit: 'NOS',
        stockQty: 5,
        unitCost: 1250,
        reorderLevel: 2,
      },
    });

    // Project-owned material + ledger rows
    const projMat = await testPrisma.material.create({
      data: {
        projectId,
        code: 'AGG-SEC',
        name: 'Crushed Aggregate',
        category: 'Aggregate',
        unit: 'CUM',
        standardRate: 800,
      },
    });
    projMatId = projMat.id;
    await testPrisma.materialStockLedger.createMany({
      data: [
        {
          projectId,
          materialId: projMatId,
          movementType: StockMovementType.OPENING,
          quantityDelta: 50,
          unitRate: 800,
          taxableAmount: 40000,
          gstAmount: 2000,
          totalCost: 42000,
        },
        {
          projectId,
          materialId: projMatId,
          movementType: StockMovementType.SITE_ISSUE,
          quantityDelta: -10,
          unitRate: 800,
          taxableAmount: 8000,
          gstAmount: 0,
          totalCost: 8000,
        },
        {
          projectId,
          materialId: projMatId,
          movementType: StockMovementType.WASTE,
          quantityDelta: -2,
          unitRate: 800,
          taxableAmount: 1600,
          gstAmount: 0,
          totalCost: 1600,
        },
      ],
    });
  }, 30000);

  afterAll(async () => {
    await testPrisma?.$disconnect();
    await socketServer?.stop();
    await db?.close();
  });

  it('Step 1: docker-compose.yml requires JWT_SECRET and JWT_REFRESH_SECRET without default fallbacks and README documents them', () => {
    const composePath = path.resolve(__dirname, '../../../docker-compose.yml');
    const readmePath = path.resolve(__dirname, '../../../README.md');
    const compose = fs.readFileSync(composePath, 'utf8');
    const readme = fs.readFileSync(readmePath, 'utf8');

    expect(compose).toContain('${JWT_SECRET:?JWT_SECRET is required}');
    expect(compose).toContain('${JWT_REFRESH_SECRET:?JWT_REFRESH_SECRET is required}');
    expect(compose).not.toContain('replace_in_production');
    expect(readme).toMatch(/JWT_SECRET/);
    expect(readme).toMatch(/JWT_REFRESH_SECRET/);
  });

  it('Step 2: returns null financial values to Storekeeper without valuation permission across all 5 endpoints, and real values to Admin and Storekeeper WITH permission', async () => {
    // 1. Default Storekeeper (no inventory:valuation:read) -> ALL sensitive fields must be null
    const dashSk = await request(app).get('/api/pool/dashboard').set('Authorization', `Bearer ${storeTok}`);
    expect(dashSk.status).toBe(200);
    expect(dashSk.body.financialRedacted).toBe(true);
    expect(dashSk.body.data.materialsSummary.totalStockValuation).toBeNull();
    expect(dashSk.body.data.latePoAlerts.length).toBeGreaterThan(0);
    expect(dashSk.body.data.latePoAlerts[0].totalAmount).toBeNull();

    const poolHistSk = await request(app)
      .get(`/api/pool/materials/${poolMatId}/history`)
      .set('Authorization', `Bearer ${storeTok}`);
    expect(poolHistSk.status).toBe(200);
    expect(poolHistSk.body.financialRedacted).toBe(true);
    expect(poolHistSk.body.data.material.standardRate).toBeNull();
    expect(poolHistSk.body.data.summary.avgUnitRate).toBeNull();
    expect(poolHistSk.body.data.ledger.length).toBeGreaterThan(0);
    expect(poolHistSk.body.data.ledger[0].unitRate).toBeNull();
    expect(poolHistSk.body.data.ledger[0].taxableAmount).toBeNull();
    expect(poolHistSk.body.data.ledger[0].gstAmount).toBeNull();
    expect(poolHistSk.body.data.ledger[0].totalCost).toBeNull();

    const spSk = await request(app).get('/api/pool/spare-parts').set('Authorization', `Bearer ${storeTok}`);
    expect(spSk.status).toBe(200);
    expect(spSk.body.financialRedacted).toBe(true);
    expect(spSk.body.data[0].unitCost).toBeNull();

    const poSk = await request(app).get('/api/pool/purchase-orders').set('Authorization', `Bearer ${storeTok}`);
    expect(poSk.status).toBe(200);
    expect(poSk.body.financialRedacted).toBe(true);
    expect(poSk.body.data[0].taxableAmount).toBeNull();
    expect(poSk.body.data[0].gstAmount).toBeNull();
    expect(poSk.body.data[0].totalAmount).toBeNull();
    expect(poSk.body.data[0].items[0].unitRate).toBeNull();
    expect(poSk.body.data[0].items[0].taxableAmount).toBeNull();
    expect(poSk.body.data[0].items[0].gstAmount).toBeNull();
    expect(poSk.body.data[0].items[0].totalAmount).toBeNull();

    const projHistSk = await request(app)
      .get(`/api/inventory/projects/${projectId}/materials/${projMatId}/history`)
      .set('Authorization', `Bearer ${storeTok}`);
    expect(projHistSk.status).toBe(200);
    expect(projHistSk.body.financialRedacted).toBe(true);
    expect(projHistSk.body.data.summary.avgUnitRate).toBeNull();
    expect(projHistSk.body.data.summary.totalIssuedCost).toBeNull();
    expect(projHistSk.body.data.summary.totalWastedCost).toBeNull();
    expect(projHistSk.body.data.ledger[0].unitRate).toBeNull();
    expect(projHistSk.body.data.ledger[0].taxableAmount).toBeNull();
    expect(projHistSk.body.data.ledger[0].gstAmount).toBeNull();
    expect(projHistSk.body.data.ledger[0].totalCost).toBeNull();

    // 2. ADMIN -> sees full real values
    const dashAdm = await request(app).get('/api/pool/dashboard').set('Authorization', `Bearer ${adminTok}`);
    expect(dashAdm.status).toBe(200);
    expect(dashAdm.body.financialRedacted).toBe(false);
    expect(dashAdm.body.data.materialsSummary.totalStockValuation).toBe(40000);
    expect(Number(dashAdm.body.data.latePoAlerts[0].totalAmount)).toBe(59000);

    const spAdm = await request(app).get('/api/pool/spare-parts').set('Authorization', `Bearer ${adminTok}`);
    expect(spAdm.body.financialRedacted).toBe(false);
    expect(spAdm.body.data[0].unitCost).toBe(1250);

    // 3. Grant Storekeeper INVENTORY_VALUATION_READ -> Storekeeper MUST now see real values
    await testPrisma.rolePermission.upsert({
      where: {
        role_permission: {
          role: UserRole.STOREKEEPER,
          permission: PERMISSIONS.INVENTORY_VALUATION_READ,
        },
      },
      update: { allowed: true },
      create: {
        role: UserRole.STOREKEEPER,
        permission: PERMISSIONS.INVENTORY_VALUATION_READ,
        allowed: true,
      },
    });

    const [dashSkVal, poolHistSkVal, spSkVal, poSkVal, projHistSkVal] = await Promise.all([
      request(app).get('/api/pool/dashboard').set('Authorization', `Bearer ${storeTok}`),
      request(app).get(`/api/pool/materials/${poolMatId}/history`).set('Authorization', `Bearer ${storeTok}`),
      request(app).get('/api/pool/spare-parts').set('Authorization', `Bearer ${storeTok}`),
      request(app).get('/api/pool/purchase-orders').set('Authorization', `Bearer ${storeTok}`),
      request(app)
        .get(`/api/inventory/projects/${projectId}/materials/${projMatId}/history`)
        .set('Authorization', `Bearer ${storeTok}`),
    ]);

    expect(dashSkVal.body.financialRedacted).toBe(false);
    expect(dashSkVal.body.data.materialsSummary.totalStockValuation).toBe(40000);
    expect(Number(dashSkVal.body.data.latePoAlerts[0].totalAmount)).toBe(59000);

    expect(poolHistSkVal.body.financialRedacted).toBe(false);
    expect(poolHistSkVal.body.data.material.standardRate).toBe(400);
    expect(poolHistSkVal.body.data.summary.avgUnitRate).toBe(400);
    expect(Number(poolHistSkVal.body.data.ledger[0].unitRate)).toBe(400);
    expect(Number(poolHistSkVal.body.data.ledger[0].totalCost)).toBe(40000);

    expect(spSkVal.body.financialRedacted).toBe(false);
    expect(spSkVal.body.data[0].unitCost).toBe(1250);

    expect(poSkVal.body.financialRedacted).toBe(false);
    expect(Number(poSkVal.body.data[0].totalAmount)).toBe(59000);
    expect(Number(poSkVal.body.data[0].items[0].unitRate)).toBe(500);
    expect(Number(poSkVal.body.data[0].items[0].totalAmount)).toBe(59000);

    expect(projHistSkVal.body.financialRedacted).toBe(false);
    expect(projHistSkVal.body.data.summary.avgUnitRate).toBe(840);
    expect(projHistSkVal.body.data.summary.totalIssuedCost).toBe(8000);
    expect(projHistSkVal.body.data.summary.totalWastedCost).toBe(1600);
    expect(Number(projHistSkVal.body.data.ledger[0].totalCost)).toBeGreaterThan(0);
  });
});
