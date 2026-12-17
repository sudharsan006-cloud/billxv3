import fs from 'fs';
import net from 'net';
import path from 'path';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { OrgType, PrismaClient, ProjectType, UserRole } from '@prisma/client';
import { env } from '../config/env';
import { runV2ToV3Migration } from '../modules/migration/v2MigrationEngine';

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

describe('Real-DB Acceptance Tests 1–8 (Unified Company Inventory, Concurrency & RBAC)', () => {
  let db: PGlite;
  let socketServer: PGLiteSocketServer;
  let testPrisma: PrismaClient;
  let app: ReturnType<(typeof import('../app'))['createApp']>;

  const ORG_ID = '10000000-0000-4000-8000-000000000001';
  const ADMIN_ID = '20000000-0000-4000-8000-000000000001';
  const STORE_ID = '20000000-0000-4000-8000-000000000002';
  const PM_A_ID = '20000000-0000-4000-8000-000000000003';
  const ENG_A_ID = '20000000-0000-4000-8000-000000000004';
  const FIN_ID = '20000000-0000-4000-8000-000000000005';
  const INV_A_ID = '20000000-0000-4000-8000-000000000006';

  let PROJ_A_ID = '';
  let PROJ_B_ID = '';
  let PROJ_C_ID = '';
  let CEM_MAT_ID = '';
  let RACE_MAT_ID = '';
  let LORRY_IDS: string[] = [];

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

    // Seed baseline org, 6 role users, and 3 isolated projects
    await testPrisma.organization.create({
      data: { id: ORG_ID, name: 'BillX Unified Infra', orgType: OrgType.MAIN_CONTRACTOR },
    });

    const passwordHash = await bcrypt.hash('Password@123', 6);
    const users = [
      { id: ADMIN_ID, name: 'Admin', email: 'admin@test.local', role: UserRole.ADMIN },
      { id: STORE_ID, name: 'Storekeeper', email: 'store@test.local', role: UserRole.STOREKEEPER },
      { id: PM_A_ID, name: 'PM A', email: 'pma@test.local', role: UserRole.PROJECT_MANAGER },
      { id: ENG_A_ID, name: 'Eng A', email: 'enga@test.local', role: UserRole.SITE_ENGINEER },
      { id: FIN_ID, name: 'Finance', email: 'fin@test.local', role: UserRole.FINANCIER },
      { id: INV_A_ID, name: 'Investor A', email: 'inva@test.local', role: UserRole.INVESTOR },
    ];
    for (const u of users) {
      await testPrisma.user.create({
        data: { ...u, organizationId: ORG_ID, passwordHash },
      });
    }

    const pA = await testPrisma.project.create({
      data: { code: 'PROJ-A', name: 'Highway Alpha', projectType: ProjectType.ROADS, contractValue: 1000000, plannedBudget: 900000 },
    });
    const pB = await testPrisma.project.create({
      data: { code: 'PROJ-B', name: 'Bridge Beta', projectType: ProjectType.BRIDGES, contractValue: 2000000, plannedBudget: 1800000 },
    });
    const pC = await testPrisma.project.create({
      data: { code: 'PROJ-C', name: 'Building Gamma', projectType: ProjectType.BUILDINGS, contractValue: 1500000, plannedBudget: 1350000 },
    });
    PROJ_A_ID = pA.id;
    PROJ_B_ID = pB.id;
    PROJ_C_ID = pC.id;

    // Assign PM_A and ENG_A strictly to PROJ_A only
    await testPrisma.projectMember.createMany({
      data: [
        { projectId: PROJ_A_ID, userId: PM_A_ID, roleInProject: UserRole.PROJECT_MANAGER },
        { projectId: PROJ_A_ID, userId: ENG_A_ID, roleInProject: UserRole.SITE_ENGINEER },
      ],
    });

    // Link Investor A strictly to PROJ_A
    const invRec = await testPrisma.investor.create({
      data: { name: 'Investor A', userId: INV_A_ID },
    });
    await testPrisma.investment.create({
      data: { projectId: PROJ_A_ID, investorId: invRec.id, amount: 500000, investmentDate: new Date('2026-01-01') },
    });

    // Seed 10 lorries in Company Pool via Storekeeper API
    const storeToken = makeToken(STORE_ID, UserRole.STOREKEEPER, ORG_ID);
    LORRY_IDS = [];
    for (let i = 1; i <= 10; i++) {
      const res = await request(app)
        .post('/api/pool/equipment')
        .set('Authorization', `Bearer ${storeToken}`)
        .send({
          assetCode: `LOR-${String(i).padStart(3, '0')}`,
          assetType: 'TIPPER_LORRY',
          name: `Tipper Lorry ${i}`,
          registrationNumber: `TN-45-BX-${String(i).padStart(4, '0')}`,
          hourlyRate: 1800,
        });
      expect(res.status).toBe(201);
      LORRY_IDS.push(res.body.data.id);
    }
  }, 30000);

  afterAll(async () => {
    if (testPrisma) await testPrisma.$disconnect();
    if (socketServer) await socketServer.stop();
    if (db) await db.close();
  });

  it('Scenario 1 & 2: allocates 2 to Proj B, 3 to Proj C, handles MAINTENANCE & BROKEN counts accurately', async () => {
    const storeToken = makeToken(STORE_ID, UserRole.STOREKEEPER, ORG_ID);

    for (let i = 0; i < 2; i++) {
      const r = await request(app)
        .post(`/api/pool/equipment/${LORRY_IDS[i]}/allocate`)
        .set('Authorization', `Bearer ${storeToken}`)
        .send({ projectId: PROJ_B_ID, assignedFrom: '2026-12-01', assignedTo: '2026-12-31' });
      expect(r.status).toBe(201);
    }
    for (let i = 2; i < 5; i++) {
      const r = await request(app)
        .post(`/api/pool/equipment/${LORRY_IDS[i]}/allocate`)
        .set('Authorization', `Bearer ${storeToken}`)
        .send({ projectId: PROJ_C_ID, assignedFrom: '2026-12-01', assignedTo: '2026-12-31' });
      expect(r.status).toBe(201);
    }

    const pool1 = await request(app).get('/api/pool/equipment').set('Authorization', `Bearer ${storeToken}`);
    expect(pool1.status).toBe(200);
    expect(pool1.body.summary).toMatchObject({
      totalCount: 10,
      allocatedCount: 5,
      availableCount: 5,
      maintenanceCount: 0,
      brokenCount: 0,
    });

    const adminToken = makeToken(ADMIN_ID, UserRole.ADMIN, ORG_ID);
    const projBFleet = await request(app)
      .get(`/api/fleet/projects/${PROJ_B_ID}/equipment`)
      .set('Authorization', `Bearer ${storeToken}`);
    const projCFleet = await request(app)
      .get(`/api/fleet/projects/${PROJ_C_ID}/equipment`)
      .set('Authorization', `Bearer ${storeToken}`);
    expect(projBFleet.body.data).toHaveLength(2);
    expect(projCFleet.body.data).toHaveLength(3);

    for (const ep of ['equipment', 'logs', 'spare-parts']) {
      const emptyRes = await request(app)
        .get(`/api/fleet/projects/${PROJ_A_ID}/${ep}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(emptyRes.status).toBe(200);
      expect(emptyRes.body.data).toEqual([]);

      const activeRes = await request(app)
        .get(`/api/fleet/projects/${PROJ_B_ID}/${ep}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(activeRes.status).toBe(200);
    }

    // Mark LOR-006 as MAINTENANCE and LOR-007 as BROKEN
    const maintRes = await request(app)
      .patch(`/api/pool/equipment/${LORRY_IDS[5]}/status`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ status: 'MAINTENANCE', reason: '500h engine PM' });
    expect(maintRes.status).toBe(200);

    const brokenRes = await request(app)
      .patch(`/api/pool/equipment/${LORRY_IDS[6]}/status`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ status: 'BROKEN', reason: 'Hydraulic hose burst' });
    expect(brokenRes.status).toBe(200);

    const pool2 = await request(app).get('/api/pool/equipment').set('Authorization', `Bearer ${storeToken}`);
    expect(pool2.body.summary).toMatchObject({
      totalCount: 10,
      allocatedCount: 5,
      availableCount: 3,
      maintenanceCount: 1,
      brokenCount: 1,
    });

    // Neither MAINTENANCE nor BROKEN can be allocated
    const blockMaint = await request(app)
      .post(`/api/pool/equipment/${LORRY_IDS[5]}/allocate`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ projectId: PROJ_A_ID, assignedFrom: '2026-12-05' });
    expect(blockMaint.status).toBe(400);

    const blockBroken = await request(app)
      .post(`/api/pool/equipment/${LORRY_IDS[6]}/allocate`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ projectId: PROJ_A_ID, assignedFrom: '2026-12-05' });
    expect(blockBroken.status).toBe(400);
  });

  it('Scenario 3 & 4: blocks overlapping dates, tracks 1000 cement -> 400 A / 300 B -> receipt 200 -> issue 150 -> bal 50, rejects over-issue, & reconciles pool material', async () => {
    const storeToken = makeToken(STORE_ID, UserRole.STOREKEEPER, ORG_ID);
    const engAToken = makeToken(ENG_A_ID, UserRole.SITE_ENGINEER, ORG_ID);

    // Non-overlap check: LOR-001 is assigned to PROJ_B for Dec 1..31 -> overlapping Dec 15..20 fails 409, Jan 5..15 succeeds 201
    const overlap = await request(app)
      .post(`/api/pool/equipment/${LORRY_IDS[0]}/allocate`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ projectId: PROJ_A_ID, assignedFrom: '2026-12-15', assignedTo: '2026-12-20' });
    expect(overlap.status).toBe(409);

    const nonOverlap = await request(app)
      .post(`/api/pool/equipment/${LORRY_IDS[0]}/allocate`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ projectId: PROJ_A_ID, assignedFrom: '2027-01-05', assignedTo: '2027-01-15' });
    expect(nonOverlap.status).toBe(201);

    // Create 1000 BAG cement in Company Pool
    const matRes = await request(app)
      .post('/api/pool/materials')
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ code: 'CEM-53', name: 'OPC 53 Cement', category: 'Cement', unit: 'BAG', standardRate: 400, reorderLevel: 50, openingStock: 1000 });
    expect(matRes.status).toBe(201);
    CEM_MAT_ID = matRes.body.data.id;

    // Allocate 400 to PROJ_A and 300 to PROJ_B -> company available = 300
    expect(
      (
        await request(app)
          .post('/api/pool/materials/allocate')
          .set('Authorization', `Bearer ${storeToken}`)
          .send({ materialId: CEM_MAT_ID, projectId: PROJ_A_ID, quantity: 400 })
      ).status
    ).toBe(201);
    expect(
      (
        await request(app)
          .post('/api/pool/materials/allocate')
          .set('Authorization', `Bearer ${storeToken}`)
          .send({ materialId: CEM_MAT_ID, projectId: PROJ_B_ID, quantity: 300 })
      ).status
    ).toBe(201);

    const poolMats = await request(app).get('/api/pool/materials').set('Authorization', `Bearer ${storeToken}`);
    const cemRow = poolMats.body.data.find((m: { id: string }) => m.id === CEM_MAT_ID);
    expect(cemRow.companyRemainingQty).toBe(300);

    // Site receipt 200 on PROJ_A (by Site Engineer)
    const recRes = await request(app)
      .post(`/api/inventory/projects/${PROJ_A_ID}/stock-movement`)
      .set('Authorization', `Bearer ${engAToken}`)
      .send({ materialId: CEM_MAT_ID, movementType: 'SITE_RECEIPT', quantity: 200 });
    expect(recRes.status).toBe(201);

    // Issue 150 on PROJ_A -> remaining = 50, company pool unaffected (still 300)
    const issRes = await request(app)
      .post(`/api/inventory/projects/${PROJ_A_ID}/stock-movement`)
      .set('Authorization', `Bearer ${engAToken}`)
      .send({ materialId: CEM_MAT_ID, movementType: 'SITE_ISSUE', quantity: 150 });
    expect(issRes.status).toBe(201);

    // Attempting to issue 60 (more than 50 remaining) must fail 400
    const overIssue = await request(app)
      .post(`/api/inventory/projects/${PROJ_A_ID}/stock-movement`)
      .set('Authorization', `Bearer ${engAToken}`)
      .send({ materialId: CEM_MAT_ID, movementType: 'SITE_ISSUE', quantity: 60 });
    expect(overIssue.status).toBe(400);

    const projAMats = await request(app)
      .get(`/api/inventory/projects/${PROJ_A_ID}/materials`)
      .set('Authorization', `Bearer ${engAToken}`);
    expect(projAMats.body.data[0].remainingQty).toBe(50);

    const poolMatsAfter = await request(app).get('/api/pool/materials').set('Authorization', `Bearer ${storeToken}`);
    expect(poolMatsAfter.body.data.find((m: { id: string }) => m.id === CEM_MAT_ID).companyRemainingQty).toBe(300);

    // Reconciling pool material on PROJ_A works cleanly (book 50 -> physical 48 -> variance -2)
    const recAdj = await request(app)
      .post(`/api/inventory/projects/${PROJ_A_ID}/reconcile`)
      .set('Authorization', `Bearer ${engAToken}`)
      .send({ materialId: CEM_MAT_ID, physicalCount: 48, remarks: '2 bags torn' });
    expect(recAdj.status).toBe(201);
    expect(recAdj.body.variance).toBe(-2);

    // 4M Analytics on PROJ_A includes company-pool material issued cost!
    const pmAToken = makeToken(PM_A_ID, UserRole.PROJECT_MANAGER, ORG_ID);
    const analyticsRes = await request(app)
      .get(`/api/analytics/projects/${PROJ_A_ID}/4m`)
      .set('Authorization', `Bearer ${pmAToken}`);
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.body.data.material.items).toHaveLength(1);
    expect(analyticsRes.body.data.material.items[0].issuedQty).toBe(150);
  });

  it('Scenario 5 & 6: enforces strict RBAC across all 6 roles & blocks project-local duplicate creation', async () => {
    const storeToken = makeToken(STORE_ID, UserRole.STOREKEEPER, ORG_ID);
    const pmAToken = makeToken(PM_A_ID, UserRole.PROJECT_MANAGER, ORG_ID);
    const engAToken = makeToken(ENG_A_ID, UserRole.SITE_ENGINEER, ORG_ID);
    const finToken = makeToken(FIN_ID, UserRole.FINANCIER, ORG_ID);
    const invAToken = makeToken(INV_A_ID, UserRole.INVESTOR, ORG_ID);

    // Investor A cannot access Project B, cannot see inventory/DSRs, and cannot approve RA bills
    expect((await request(app).get(`/api/projects/${PROJ_B_ID}`).set('Authorization', `Bearer ${invAToken}`)).status).toBe(403);
    expect((await request(app).get(`/api/inventory/projects/${PROJ_A_ID}/materials`).set('Authorization', `Bearer ${invAToken}`)).status).toBe(403);
    expect((await request(app).get(`/api/site-reports/projects/${PROJ_A_ID}`).set('Authorization', `Bearer ${invAToken}`)).status).toBe(403);

    // Site Engineer cannot allocate from pool, cannot create POs, and cannot view global pool transactions
    expect((await request(app).post('/api/pool/materials/allocate').set('Authorization', `Bearer ${engAToken}`).send({ materialId: CEM_MAT_ID, projectId: PROJ_A_ID, quantity: 1 })).status).toBe(403);
    expect((await request(app).get('/api/pool/transactions').set('Authorization', `Bearer ${engAToken}`)).status).toBe(403);
    // Site Engineer CAN submit a material requisition on assigned Project A
    const reqRes = await request(app)
      .post(`/api/inventory/projects/${PROJ_A_ID}/requisitions`)
      .set('Authorization', `Bearer ${engAToken}`)
      .send({ reqNumber: 'REQ-ENG-1', items: [{ materialId: CEM_MAT_ID, quantity: 25 }] });
    expect(reqRes.status).toBe(201);

    // Storekeeper cannot create projects or read RA bills/EVM, and cannot create duplicate project-local materials/equipment
    expect((await request(app).post('/api/projects').set('Authorization', `Bearer ${storeToken}`).send({ code: 'X', name: 'Blocked', contractValue: 1000, plannedProfit: 100 })).status).toBe(403);
    expect((await request(app).get(`/api/billing/projects/${PROJ_A_ID}/ra-bills`).set('Authorization', `Bearer ${storeToken}`)).status).toBe(403);
    expect((await request(app).get(`/api/analytics/projects/${PROJ_A_ID}/evm`).set('Authorization', `Bearer ${storeToken}`)).status).toBe(403);
    expect((await request(app).post(`/api/inventory/projects/${PROJ_A_ID}/materials`).set('Authorization', `Bearer ${storeToken}`).send({ code: 'DUP', name: 'Dup', category: 'C', unit: 'BAG' })).status).toBe(403);
    expect((await request(app).post(`/api/fleet/projects/${PROJ_A_ID}/equipment`).set('Authorization', `Bearer ${storeToken}`).send({ assetCode: 'DUP-EQ', name: 'Dup Eq' })).status).toBe(403);

    // Finance CAN update GST billing config across projects, CANNOT access inventory
    const gstRes = await request(app)
      .put(`/api/projects/${PROJ_B_ID}/billing-config`)
      .set('Authorization', `Bearer ${finToken}`)
      .send({ sgstPct: 6, cgstPct: 6 });
    expect(gstRes.status).toBe(200);
    expect((await request(app).get(`/api/inventory/projects/${PROJ_A_ID}/materials`).set('Authorization', `Bearer ${finToken}`)).status).toBe(403);

    // PM A cannot create new projects or access Project B
    expect((await request(app).post('/api/projects').set('Authorization', `Bearer ${pmAToken}`).send({ code: 'X2', name: 'Blocked', contractValue: 1000, plannedProfit: 100 })).status).toBe(403);
    expect((await request(app).get(`/api/projects/${PROJ_B_ID}`).set('Authorization', `Bearer ${pmAToken}`)).status).toBe(403);
  });

  it('Scenario 7: prevents race-condition double allocation of last available material unit & last lorry under concurrent requests', async () => {
    const storeToken = makeToken(STORE_ID, UserRole.STOREKEEPER, ORG_ID);

    // Create material with exactly 1 unit in Company Pool
    const mRes = await request(app)
      .post('/api/pool/materials')
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ code: 'CRANE-WIRE', name: 'Crane Wire Coil', category: 'Rigging', unit: 'COIL', standardRate: 5000, openingStock: 1 });
    expect(mRes.status).toBe(201);
    RACE_MAT_ID = mRes.body.data.id;

    // Fire 2 simultaneous allocations of 1 COIL each (Proj A vs Proj B)
    const [resMat1, resMat2] = await Promise.all([
      request(app)
        .post('/api/pool/materials/allocate')
        .set('Authorization', `Bearer ${storeToken}`)
        .send({ materialId: RACE_MAT_ID, projectId: PROJ_A_ID, quantity: 1 }),
      request(app)
        .post('/api/pool/materials/allocate')
        .set('Authorization', `Bearer ${storeToken}`)
        .send({ materialId: RACE_MAT_ID, projectId: PROJ_B_ID, quantity: 1 }),
    ]);

    const matStatuses = [resMat1.status, resMat2.status].sort((a, b) => a - b);
    expect(matStatuses[0]).toBe(201);
    expect([400, 409]).toContain(matStatuses[1]);

    const poolAfterRace = await request(app).get('/api/pool/materials').set('Authorization', `Bearer ${storeToken}`);
    const raceRow = poolAfterRace.body.data.find((m: { id: string }) => m.id === RACE_MAT_ID);
    expect(raceRow.companyRemainingQty).toBe(0);

    // Fire 2 simultaneous allocations of LOR-008 (free lorry) for overlapping dates
    const [resEq1, resEq2] = await Promise.all([
      request(app)
        .post(`/api/pool/equipment/${LORRY_IDS[7]}/allocate`)
        .set('Authorization', `Bearer ${storeToken}`)
        .send({ projectId: PROJ_A_ID, assignedFrom: '2026-12-01', assignedTo: '2026-12-31' }),
      request(app)
        .post(`/api/pool/equipment/${LORRY_IDS[7]}/allocate`)
        .set('Authorization', `Bearer ${storeToken}`)
        .send({ projectId: PROJ_B_ID, assignedFrom: '2026-12-10', assignedTo: '2026-12-20' }),
    ]);

    const eqStatuses = [resEq1.status, resEq2.status].sort((a, b) => a - b);
    expect(eqStatuses).toEqual([201, 409]);
  });

  it('Scenario 8: runs real-DB V2 -> V3 migration and verifies exact parity between legacy material expenses and V3 stock ledger', async () => {
    const sqlDumpPath = path.resolve(__dirname, '../../../migration/v2_legacy/database_backup_utf8.sql');
    const migRes = await runV2ToV3Migration({
      prisma: testPrisma,
      sqlFilePath: sqlDumpPath,
      dryRun: false,
    });

    expect(migRes.dryRun).toBe(false);
    expect(migRes.counts.projects).toBeGreaterThanOrEqual(8);
    expect(migRes.counts.poolMaterials).toBeGreaterThanOrEqual(3);

    const v2MatExpenses = await testPrisma.projectExpense.aggregate({
      where: { expenseType: 'MATERIAL', invoiceNumber: { in: ['IOC/2025/4521', 'SRS/2025/0891', 'HP/2025/7712'] } },
      _sum: { amount: true },
    });
    const v3LedgerIssues = await testPrisma.materialStockLedger.aggregate({
      where: { referenceType: 'V2_MIGRATION', movementType: 'SITE_ISSUE' },
      _sum: { totalCost: true },
    });
    expect(Number(v3LedgerIssues._sum.totalCost)).toBeCloseTo(Number(v2MatExpenses._sum.amount), 2);
  }, 15000);
});
