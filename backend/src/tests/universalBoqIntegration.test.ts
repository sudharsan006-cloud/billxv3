import fs from 'fs';
import net from 'net';
import path from 'path';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import * as XLSX from 'xlsx';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { OrgType, PrismaClient, ProjectType, UserRole } from '@prisma/client';
import { env } from '../config/env';

const V2_LEGACY_DIR = path.resolve(__dirname, '../../../migration/v2_legacy');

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

function makeWorkbookBuffer(sheets: Array<{ name: string; rows: unknown[][] }>): Buffer {
  const wb = XLSX.utils.book_new();
  for (const s of sheets) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(s.rows), s.name);
  }
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

describe('Universal BOQ Intelligence Engine — Real-DB Integration (Phases 6 & 8)', () => {
  let db: PGlite;
  let socketServer: PGLiteSocketServer;
  let testPrisma: PrismaClient;
  let app: ReturnType<(typeof import('../app'))['createApp']>;

  const ORG_ID = '11000000-0000-4000-8000-000000000001';
  const ADMIN_ID = '21000000-0000-4000-8000-000000000001';
  const PM_ID = '21000000-0000-4000-8000-000000000002';
  const ENG_ID = '21000000-0000-4000-8000-000000000003';

  let PROJ_A_ID = '';
  let PROJ_B_ID = '';
  let CONTRACT_B_ID = '';
  let BATCH_V1_ID = '';
  let V1_ITEM_1001_ID = '';
  let V1_ITEM_1001_LINEAGE = '';
  let V1_PV_BEFORE = 0;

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
      data: { id: ORG_ID, name: 'Test Infra Org', orgType: OrgType.MAIN_CONTRACTOR },
    });
    await testPrisma.user.createMany({
      data: [
        { id: ADMIN_ID, organizationId: ORG_ID, name: 'Admin', email: 'a@t.com', passwordHash: pwHash, role: UserRole.ADMIN },
        { id: PM_ID, organizationId: ORG_ID, name: 'PM', email: 'pm@t.com', passwordHash: pwHash, role: UserRole.PROJECT_MANAGER },
        { id: ENG_ID, organizationId: ORG_ID, name: 'Eng', email: 'eng@t.com', passwordHash: pwHash, role: UserRole.SITE_ENGINEER },
      ],
    });

    const adminTok = makeToken(ADMIN_ID, UserRole.ADMIN, ORG_ID);
    const pA = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${adminTok}`)
      .send({
        code: 'UBOQ-A',
        name: 'Universal BOQ Project A',
        projectType: ProjectType.ROADS,
        contractValue: 5000000,
        plannedProfit: 500000,
        startDate: '2026-01-01',
        endDate: '2026-06-30',
        status: 'ONGOING',
      });
    expect(pA.status).toBe(201);
    PROJ_A_ID = pA.body.data.id;

    const pB = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${adminTok}`)
      .send({
        code: 'UBOQ-B',
        name: 'Universal BOQ Project B',
        projectType: ProjectType.BUILDINGS,
        contractValue: 2000000,
        plannedProfit: 200000,
        startDate: '2026-01-01',
        endDate: '2026-06-30',
        status: 'ONGOING',
      });
    expect(pB.status).toBe(201);
    PROJ_B_ID = pB.body.data.id;
    const projBDetail = await testPrisma.project.findUnique({
      where: { id: PROJ_B_ID },
      include: { contracts: true },
    });
    CONTRACT_B_ID = projBDetail!.contracts[0].id;

    await testPrisma.projectMember.createMany({
      data: [
        { projectId: PROJ_A_ID, userId: PM_ID, roleInProject: UserRole.PROJECT_MANAGER },
        { projectId: PROJ_A_ID, userId: ENG_ID, roleInProject: UserRole.SITE_ENGINEER },
      ],
    });
  }, 30000);

  afterAll(async () => {
    await testPrisma?.$disconnect();
    await socketServer?.stop();
    await db?.close();
  });

  it('scans, stages, commits Standard_RA_Bill_Template.xlsx as locked Baseline v1 with idempotency & no double counting', async () => {
    const pmTok = makeToken(PM_ID, UserRole.PROJECT_MANAGER, ORG_ID);
    const v2Buf = fs.readFileSync(path.join(V2_LEGACY_DIR, 'Standard_RA_Bill_Template.xlsx'));

    const scanRes = await request(app)
      .post(`/api/boq/projects/${PROJ_A_ID}/imports/scan`)
      .set('Authorization', `Bearer ${pmTok}`)
      .attach('file', v2Buf, 'Standard_RA_Bill_Template.xlsx');

    expect(scanRes.status).toBe(201);
    BATCH_V1_ID = scanRes.body.data.batch.id;
    expect(scanRes.body.data.validation.summary.totalContractPlannedAmount).toBe(100000);
    expect(scanRes.body.data.validation.summary.totalNonBoqAmount).toBe(7500);
    // Staging scan MUST write zero permanent BoqItem rows!
    const preCommitCount = await testPrisma.boqItem.count({ where: { projectId: PROJ_A_ID } });
    expect(preCommitCount).toBe(0);

    const commitRes = await request(app)
      .post(`/api/boq/projects/${PROJ_A_ID}/imports/${BATCH_V1_ID}/commit`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({
        label: 'Baseline v1',
        makeBaseline: true,
        idempotencyKey: 'idem-v1-proj-a',
      });
    expect(commitRes.status).toBe(201);
    expect(commitRes.body.version.isBaseline).toBe(true);
    expect(commitRes.body.version.status).toBe('BASELINE_LOCKED');
    expect(commitRes.body.report.itemsCreated).toBe(3); // 2 BOQ + 1 Non-BOQ

    // Retry with same idempotencyKey -> 200 deduplicated (no duplicate version!)
    const retryRes = await request(app)
      .post(`/api/boq/projects/${PROJ_A_ID}/imports/${BATCH_V1_ID}/commit`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({
        label: 'Baseline v1',
        makeBaseline: true,
        idempotencyKey: 'idem-v1-proj-a',
      });
    expect(retryRes.status).toBe(200);
    expect(retryRes.body.deduplicated).toBe(true);
    expect(await testPrisma.boqVersion.count({ where: { projectId: PROJ_A_ID } })).toBe(1);

    const itemsRes = await request(app)
      .get(`/api/boq/projects/${PROJ_A_ID}/items`)
      .set('Authorization', `Bearer ${pmTok}`);
    expect(itemsRes.status).toBe(200);
    const item1001 = itemsRes.body.data.find((i: any) => i.externalItemCode === '1001');
    expect(item1001).toBeTruthy();
    V1_ITEM_1001_ID = item1001.id;
    V1_ITEM_1001_LINEAGE = item1001.lineageId;

    // Duplicate upload detection warning on re-scan of exact same file
    const dupScan = await request(app)
      .post(`/api/boq/projects/${PROJ_A_ID}/imports/scan`)
      .set('Authorization', `Bearer ${pmTok}`)
      .attach('file', v2Buf, 'Standard_RA_Bill_Template.xlsx');
    expect(dupScan.status).toBe(201);
    expect(dupScan.body.data.duplicateUploadWarning).toBeTruthy();
  });

  it('preserves lineageId across BOQ revisions, keeps baseline locked, defaults revision to DRAFT, preserves RA qtyUptoPrev, and prevents PV double-counting', async () => {
    const pmTok = makeToken(PM_ID, UserRole.PROJECT_MANAGER, ORG_ID);

    // 1. Record & verify MB on v1 item 1001 (20 cum), bill RA-01 (basic = 20 * 500 = 10,000)
    const mbRes = await request(app)
      .post(`/api/measurements/projects/${PROJ_A_ID}`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({
        boqItemId: V1_ITEM_1001_ID,
        measurementDate: '2026-02-15',
        nos: 1,
        length: 10,
        breadth: 4,
        depth: 0.5,
      });
    expect(mbRes.status).toBe(201);
    const verRes = await request(app)
      .patch(`/api/measurements/projects/${PROJ_A_ID}/${mbRes.body.data.id}/verify`)
      .set('Authorization', `Bearer ${pmTok}`);
    expect(verRes.status).toBe(200);

    const ra1 = await request(app)
      .post(`/api/billing/projects/${PROJ_A_ID}/ra-bills`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({
        billPeriodFrom: '2026-02-01',
        billPeriodTo: '2026-02-28',
        items: [{ boqItemId: V1_ITEM_1001_ID, qtyThisBill: 20, measurementIds: [mbRes.body.data.id] }],
      });
    expect(ra1.status).toBe(201);
    expect(Number(ra1.body.data.basicThisBill)).toBe(10000);

    // Snapshot EVM PV before revision
    const evmBefore = await request(app)
      .get(`/api/analytics/projects/${PROJ_A_ID}/evm`)
      .set('Authorization', `Bearer ${pmTok}`);
    expect(evmBefore.status).toBe(200);
    V1_PV_BEFORE = evmBefore.body.data.evm.pv;
    expect(V1_PV_BEFORE).toBeGreaterThan(0);

    // 2. Upload revised workbook v2 (1001 qty 100 -> 150, adds 1003, adds custom field "Pier Number" & "Concrete Grade")
    const revBuf = makeWorkbookBuffer([
      {
        name: 'BOQ',
        rows: [
          ['Item Code', 'Description', 'Unit', 'Planned Qty', 'Rate', 'Amount', 'Pier Number', 'Concrete Grade'],
          ['1001', 'Sample BOQ Item 1 Revised', 'CUM', 150, 500, 75000, 'P-01', 'M25'],
          ['1002', 'Sample BOQ Item 2', 'SQM', 50, 1000, 50000, 'P-02', 'M30'],
          ['1003', 'New Culvert Wing Wall', 'CUM', 20, 4000, 80000, 'P-03', 'M35'],
        ],
      },
    ]);

    const scanDraft = await request(app)
      .post(`/api/boq/projects/${PROJ_A_ID}/imports/scan`)
      .set('Authorization', `Bearer ${pmTok}`)
      .attach('file', revBuf, 'Revised_BOQ_v2.xlsx');
    expect(scanDraft.status).toBe(201);
    const draftBatchId = scanDraft.body.data.batch.id;

    // Diff check before commit
    const diffRes = await request(app)
      .get(`/api/boq/projects/${PROJ_A_ID}/imports/${draftBatchId}/diff`)
      .set('Authorization', `Bearer ${pmTok}`);
    expect(diffRes.status).toBe(200);
    expect(diffRes.body.data.addedCount).toBeGreaterThanOrEqual(1);
    expect(diffRes.body.data.changedCount).toBeGreaterThanOrEqual(1);

    // Commit WITHOUT activateImmediately -> MUST default to DRAFT (protects locked baseline!)
    const draftCommit = await request(app)
      .post(`/api/boq/projects/${PROJ_A_ID}/imports/${draftBatchId}/commit`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({ label: 'Revision Draft v2', makeBaseline: false });
    expect(draftCommit.status).toBe(201);
    expect(draftCommit.body.version.status).toBe('DRAFT');
    expect(draftCommit.body.version.isActive).toBe(false);

    // Custom fields persisted
    const cfRes = await request(app)
      .get(`/api/boq/projects/${PROJ_A_ID}/custom-fields`)
      .set('Authorization', `Bearer ${pmTok}`);
    expect(cfRes.status).toBe(200);
    expect(cfRes.body.data.map((f: any) => f.fieldKey)).toEqual(
      expect.arrayContaining(['pier_number', 'concrete_grade'])
    );

    // Commit activated v3 with activateImmediately: true
    const scanV3 = await request(app)
      .post(`/api/boq/projects/${PROJ_A_ID}/imports/scan`)
      .set('Authorization', `Bearer ${pmTok}`)
      .attach('file', revBuf, 'Revised_BOQ_v3_Active.xlsx');
    const actCommit = await request(app)
      .post(`/api/boq/projects/${PROJ_A_ID}/imports/${scanV3.body.data.batch.id}/commit`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({
        label: 'Approved Revision v3',
        makeBaseline: false,
        activateImmediately: true,
        saveMappingProfile: true,
        profileName: 'Highway Contractor Format',
      });
    expect(actCommit.status).toBe(201);
    expect(actCommit.body.version.status).toBe('ACTIVE');
    expect(actCommit.body.version.isActive).toBe(true);

    // Confirm v1 baseline stays BASELINE_LOCKED!
    const v1Db = await testPrisma.boqVersion.findFirst({ where: { projectId: PROJ_A_ID, versionNumber: 1 } });
    expect(v1Db?.status).toBe('BASELINE_LOCKED');
    expect(v1Db?.isBaseline).toBe(true);

    // Confirm v3 item 1001 inherited lineageId AND preserved qtyUptoPrev = 20!
    const v3Items = await request(app)
      .get(`/api/boq/projects/${PROJ_A_ID}/items`)
      .set('Authorization', `Bearer ${pmTok}`);
    const v3Item1001 = v3Items.body.data.find((i: any) => i.itemCode === '1001');
    expect(v3Item1001.lineageId).toBe(V1_ITEM_1001_LINEAGE);
    expect(v3Item1001.qtyUptoPrev).toBe(20);
    expect(v3Item1001.customAttributes.pier_number.raw).toBe('P-01');

    // Create RA-02 against v3 item 1001 (30 cum) -> MUST see qtyUptoPrev = 20, qtyUptoDate = 50, balance = 100!
    const ra2 = await request(app)
      .post(`/api/billing/projects/${PROJ_A_ID}/ra-bills`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({
        billPeriodFrom: '2026-03-01',
        billPeriodTo: '2026-03-31',
        items: [{ boqItemId: v3Item1001.id, qtyThisBill: 30 }],
      });
    expect(ra2.status).toBe(201);
    const ra2Line = ra2.body.data.items[0];
    expect(Number(ra2Line.qtyUptoPrev)).toBe(20);
    expect(Number(ra2Line.qtyUptoDate)).toBe(50);
    expect(Number(ra2Line.qtyBalance)).toBe(100);

    // Verify EVM PV did NOT double-count v1 + v2 + v3 schedules!
    const evmAfter = await request(app)
      .get(`/api/analytics/projects/${PROJ_A_ID}/evm`)
      .set('Authorization', `Bearer ${pmTok}`);
    expect(evmAfter.status).toBe(200);
    // v3 BAC is 205,000 vs v1 BAC 100,000; if schedules had NOT been filtered by active version, PV would be >400k!
    expect(evmAfter.body.data.evm.bac).toBe(205000);
    expect(evmAfter.body.data.evm.pv).toBeLessThanOrEqual(205000.5);

    // Verify executive report preserves executedBasic across v1 + v3
    const repRes = await request(app)
      .get(`/api/reports/projects/${PROJ_A_ID}/summary`)
      .set('Authorization', `Bearer ${pmTok}`);
    expect(repRes.status).toBe(200);
    expect(repRes.body.data.kpis.executedBasic).toBe(25000); // 10,000 (RA-01) + 15,000 (RA-02)

    // Verify offline bootstrap exposes activeBoqVersion & lineageId
    const bootRes = await request(app)
      .get(`/api/sync/projects/${PROJ_A_ID}/bootstrap`)
      .set('Authorization', `Bearer ${pmTok}`);
    expect(bootRes.status).toBe(200);
    expect(bootRes.body.data.activeBoqVersion.versionNumber).toBe(3);
    expect(bootRes.body.data.boqItems[0].lineageId).toBeTruthy();

    // Version compare API
    const cmpRes = await request(app)
      .get(`/api/boq/projects/${PROJ_A_ID}/versions/compare?from=${v1Db!.id}&to=${actCommit.body.version.id}`)
      .set('Authorization', `Bearer ${pmTok}`);
    expect(cmpRes.status).toBe(200);
    expect(cmpRes.body.data.changedCount).toBeGreaterThanOrEqual(1);
    expect(cmpRes.body.data.addedCount).toBeGreaterThanOrEqual(1);
  });

  it('enforces RBAC, project/contract isolation, macro rejection, and concurrent import safety', async () => {
    const engTok = makeToken(ENG_ID, UserRole.SITE_ENGINEER, ORG_ID);
    const pmTok = makeToken(PM_ID, UserRole.PROJECT_MANAGER, ORG_ID);
    const adminTok = makeToken(ADMIN_ID, UserRole.ADMIN, ORG_ID);
    const validBuf = makeWorkbookBuffer([
      {
        name: 'BOQ',
        rows: [
          ['Item Code', 'Description', 'Unit', 'Qty', 'Rate'],
          ['S-1', 'Test item', 'cum', 10, 500],
        ],
      },
    ]);

    // 1. Site engineer denied scan (403)
    const engScan = await request(app)
      .post(`/api/boq/projects/${PROJ_A_ID}/imports/scan`)
      .set('Authorization', `Bearer ${engTok}`)
      .attach('file', validBuf, 'test.xlsx');
    expect(engScan.status).toBe(403);

    // 2. Macro-enabled .xlsm rejected (400)
    const macroRes = await request(app)
      .post(`/api/boq/projects/${PROJ_A_ID}/imports/scan`)
      .set('Authorization', `Bearer ${pmTok}`)
      .attach('file', validBuf, 'evil.xlsm');
    expect(macroRes.status).toBe(400);

    // 3. Cross-project batch access blocked (404 even for Admin scoped to B)
    const crossBatch = await request(app)
      .get(`/api/boq/projects/${PROJ_B_ID}/imports/${BATCH_V1_ID}`)
      .set('Authorization', `Bearer ${adminTok}`);
    expect(crossBatch.status).toBe(404);

    // 4. Cross-project contractId rejected (400)
    const crossContract = await request(app)
      .post(`/api/boq/projects/${PROJ_A_ID}/imports/scan`)
      .set('Authorization', `Bearer ${pmTok}`)
      .field('contractId', CONTRACT_B_ID)
      .attach('file', validBuf, 'test.xlsx');
    expect(crossContract.status).toBe(400);

    // 5. Concurrent commits serialize cleanly without duplicate versionNumber
    const [s1, s2] = await Promise.all([
      request(app)
        .post(`/api/boq/projects/${PROJ_B_ID}/imports/scan`)
        .set('Authorization', `Bearer ${adminTok}`)
        .attach('file', validBuf, 'conc1.xlsx'),
      request(app)
        .post(`/api/boq/projects/${PROJ_B_ID}/imports/scan`)
        .set('Authorization', `Bearer ${adminTok}`)
        .attach('file', validBuf, 'conc2.xlsx'),
    ]);
    const [c1, c2] = await Promise.all([
      request(app)
        .post(`/api/boq/projects/${PROJ_B_ID}/imports/${s1.body.data.batch.id}/commit`)
        .set('Authorization', `Bearer ${adminTok}`)
        .send({ label: 'Concurrent A', makeBaseline: true }),
      request(app)
        .post(`/api/boq/projects/${PROJ_B_ID}/imports/${s2.body.data.batch.id}/commit`)
        .set('Authorization', `Bearer ${adminTok}`)
        .send({ label: 'Concurrent B', makeBaseline: true }),
    ]);
    const statuses = [c1.status, c2.status].sort();
    expect(statuses === undefined ? false : statuses[0] === 201 && (statuses[1] === 201 || statuses[1] === 409)).toBe(true);
    const versionsB = await testPrisma.boqVersion.findMany({ where: { projectId: PROJ_B_ID } });
    const vNums = new Set(versionsB.map((v) => v.versionNumber));
    expect(vNums.size).toBe(versionsB.length);
  });
});
