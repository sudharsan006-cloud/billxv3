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
  OrgType,
  PrismaClient,
  ProjectType,
  ReportStatus,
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

describe('Offline Sync Integrity Rules (DSR, Measurement, Equipment Fuel)', () => {
  let db: PGlite;
  let socketServer: PGLiteSocketServer;
  let testPrisma: PrismaClient;
  let app: ReturnType<(typeof import('../app'))['createApp']>;

  const ORG_ID = '13000000-0000-4000-8000-000000000001';
  const OTHER_ORG_ID = '13000000-0000-4000-8000-000000000002';
  const PM_ID = '23000000-0000-4000-8000-000000000001';
  const ENG_ID = '23000000-0000-4000-8000-000000000002';

  let projectId = '';
  let otherProjectId = '';
  let boqItemAId = '';
  let boqItemBId = '';
  let foreignBoqId = '';
  let photoAttachmentId = '';
  let equipmentId = '';
  let fuelMaterialId = '';

  let pmTok = '';
  let engTok = '';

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
    await testPrisma.organization.createMany({
      data: [
        { id: ORG_ID, name: 'Sync Rules Org', orgType: OrgType.MAIN_CONTRACTOR },
        { id: OTHER_ORG_ID, name: 'Foreign Org', orgType: OrgType.MAIN_CONTRACTOR },
      ],
    });
    await testPrisma.user.createMany({
      data: [
        { id: PM_ID, organizationId: ORG_ID, name: 'PM', email: 'sync-pm@t.com', passwordHash: pwHash, role: UserRole.PROJECT_MANAGER },
        { id: ENG_ID, organizationId: ORG_ID, name: 'Site Eng', email: 'sync-eng@t.com', passwordHash: pwHash, role: UserRole.SITE_ENGINEER },
      ],
    });

    pmTok = makeToken(PM_ID, UserRole.PROJECT_MANAGER, ORG_ID);
    engTok = makeToken(ENG_ID, UserRole.SITE_ENGINEER, ORG_ID);

    const proj = await testPrisma.project.create({
      data: {
        code: 'SYNC-P1',
        name: 'Sync Test Project',
        projectType: ProjectType.ROADS,
        contractValue: 500000,
        plannedProfit: 50000,
        startDate: new Date('2026-01-01'),
        endDate: new Date('2026-12-31'),
      },
    });
    projectId = proj.id;

    const otherProj = await testPrisma.project.create({
      data: {
        code: 'SYNC-P2',
        name: 'Other Sync Project',
        projectType: ProjectType.ROADS,
        contractValue: 100000,
        plannedProfit: 10000,
        startDate: new Date('2026-01-01'),
        endDate: new Date('2026-12-31'),
      },
    });
    otherProjectId = otherProj.id;

    await testPrisma.projectMember.createMany({
      data: [
        { projectId, userId: PM_ID, roleInProject: UserRole.PROJECT_MANAGER },
        { projectId, userId: ENG_ID, roleInProject: UserRole.SITE_ENGINEER },
      ],
    });

    const ver1 = await testPrisma.boqVersion.create({
      data: {
        projectId,
        versionNumber: 1,
        label: 'v1',
        status: BoqVersionStatus.ACTIVE,
        isActive: true,
        createdById: PM_ID,
      },
    });
    const boqA = await testPrisma.boqItem.create({
      data: {
        projectId,
        versionId: ver1.id,
        itemNo: 1,
        itemCode: 'SY-01',
        description: 'Excavation',
        unit: 'CUM',
        plannedQuantity: 100,
        unitRate: 400,
        plannedAmount: 40000,
      },
    });
    const boqB = await testPrisma.boqItem.create({
      data: {
        projectId,
        versionId: ver1.id,
        itemNo: 2,
        itemCode: 'SY-02',
        description: 'Concrete',
        unit: 'CUM',
        plannedQuantity: 50,
        unitRate: 1000,
        plannedAmount: 50000,
      },
    });
    boqItemAId = boqA.id;
    boqItemBId = boqB.id;

    const otherVer = await testPrisma.boqVersion.create({
      data: {
        projectId: otherProjectId,
        versionNumber: 1,
        label: 'other-v1',
        status: BoqVersionStatus.ACTIVE,
        isActive: true,
      },
    });
    const foreignBoq = await testPrisma.boqItem.create({
      data: {
        projectId: otherProjectId,
        versionId: otherVer.id,
        itemNo: 1,
        itemCode: 'FOR-01',
        description: 'Foreign item',
        unit: 'CUM',
        plannedQuantity: 10,
        unitRate: 100,
        plannedAmount: 1000,
      },
    });
    foreignBoqId = foreignBoq.id;

    const photo = await testPrisma.mediaAttachment.create({
      data: {
        projectId,
        attachmentType: 'PHOTO',
        fileName: 'site.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 1024,
        storagePath: 'site-reports/site.jpg',
      },
    });
    photoAttachmentId = photo.id;

    const eq = await testPrisma.equipment.create({
      data: {
        projectId,
        assetCode: 'EX-SY-01',
        name: 'Sync Excavator',
        hourlyRate: 1500,
        currentMeterHours: 100,
      },
    });
    equipmentId = eq.id;

    const fuel = await testPrisma.material.create({
      data: {
        projectId,
        code: 'HSD-01',
        name: 'High Speed Diesel',
        category: 'Fuel',
        unit: 'L',
        standardRate: 95,
      },
    });
    fuelMaterialId = fuel.id;
    await testPrisma.materialStockLedger.create({
      data: {
        projectId,
        materialId: fuelMaterialId,
        movementType: StockMovementType.OPENING,
        quantityDelta: 50,
        unitRate: 95,
        totalCost: 4750,
        materialCodeSnapshot: fuel.code,
        materialNameSnapshot: fuel.name,
        unitSnapshot: fuel.unit,
      },
    });
  }, 30000);

  afterAll(async () => {
    await testPrisma?.$disconnect();
    await socketServer?.stop();
    await db?.close();
  });

  it('Steps 1-3 (DSR): respects DRAFT/SUBMITTED status, same-date conflicts, CLIENT_WINS role/stage blocks, and replaces workEntries & predefinedTags in one tx', async () => {
    // Step 3a: payload.status = 'DRAFT' creates DRAFT report (and does not block SUBMITTED on same date)
    const draftRes = await request(app)
      .post(`/api/sync/projects/${projectId}/batch`)
      .set('Authorization', `Bearer ${engTok}`)
      .send({
        mutations: [
          {
            clientSyncId: 'dsr-draft-1',
            entityType: 'DSR',
            payload: {
              reportDate: '2026-06-01',
              status: 'DRAFT',
              weather: 'Cloudy',
              summaryEn: 'Draft morning notes',
            },
          },
        ],
      });
    expect(draftRes.status).toBe(200);
    expect(draftRes.body.applied).toHaveLength(1);
    const createdDraft = await testPrisma.dailySiteReport.findUnique({
      where: { clientSyncId: 'dsr-draft-1' },
    });
    expect(createdDraft?.status).toBe(ReportStatus.DRAFT);

    // Step 3b: default status is SUBMITTED; succeeds because only a DRAFT exists on 2026-06-01
    const subRes = await request(app)
      .post(`/api/sync/projects/${projectId}/batch`)
      .set('Authorization', `Bearer ${engTok}`)
      .send({
        mutations: [
          {
            clientSyncId: 'dsr-sub-1',
            entityType: 'DSR',
            clientUpdatedAt: '2026-06-01T10:00:00.000Z',
            payload: {
              reportDate: '2026-06-01',
              weather: 'Clear',
              summaryEn: 'Initial work',
              predefinedTags: ['excavation_progress'],
              workEntries: [{ boqItemId: boqItemAId, quantityDone: 10 }],
            },
          },
        ],
      });
    expect(subRes.status).toBe(200);
    expect(subRes.body.applied).toHaveLength(1);
    const subReport = await testPrisma.dailySiteReport.findUnique({
      where: { clientSyncId: 'dsr-sub-1' },
      include: { workEntries: true },
    });
    expect(subReport?.status).toBe(ReportStatus.SUBMITTED);

    // Step 3c: another SUBMITTED offline DSR for same date 2026-06-01 without allowDuplicate or CLIENT_WINS -> conflict
    const dupRes = await request(app)
      .post(`/api/sync/projects/${projectId}/batch`)
      .set('Authorization', `Bearer ${engTok}`)
      .send({
        mutations: [
          {
            clientSyncId: 'dsr-sub-dup',
            entityType: 'DSR',
            payload: {
              reportDate: '2026-06-01',
              weather: 'Windy',
              summaryEn: 'Second crew report',
            },
          },
        ],
      });
    expect(dupRes.status).toBe(200);
    expect(dupRes.body.applied).toHaveLength(0);
    expect(dupRes.body.conflicts).toHaveLength(1);
    expect(dupRes.body.conflicts[0].clientSyncId).toBe('dsr-sub-dup');

    // Step 3d: allowDuplicate: true allows creating same-date SUBMITTED DSR
    const allowDupRes = await request(app)
      .post(`/api/sync/projects/${projectId}/batch`)
      .set('Authorization', `Bearer ${engTok}`)
      .send({
        mutations: [
          {
            clientSyncId: 'dsr-sub-dup',
            entityType: 'DSR',
            payload: {
              reportDate: '2026-06-01',
              allowDuplicate: true,
              weather: 'Windy',
              summaryEn: 'Second crew report',
            },
          },
        ],
      });
    expect(allowDupRes.status).toBe(200);
    expect(allowDupRes.body.applied).toHaveLength(1);

    // Also CLIENT_WINS bypasses same-date new DSR conflict
    const clientWinsNewRes = await request(app)
      .post(`/api/sync/projects/${projectId}/batch`)
      .set('Authorization', `Bearer ${engTok}`)
      .send({
        mutations: [
          {
            clientSyncId: 'dsr-sub-cw-new',
            entityType: 'DSR',
            conflictResolution: 'CLIENT_WINS',
            payload: {
              reportDate: '2026-06-01',
              weather: 'Sunny',
              summaryEn: 'Force kept local DSR',
            },
          },
        ],
      });
    expect(clientWinsNewRes.status).toBe(200);
    expect(clientWinsNewRes.body.applied).toHaveLength(1);

    // Step 1a: SITE_ENGINEER sending CLIENT_WINS on a SUBMITTED report -> error (same as online)
    const engEditSub = await request(app)
      .post(`/api/sync/projects/${projectId}/batch`)
      .set('Authorization', `Bearer ${engTok}`)
      .send({
        mutations: [
          {
            clientSyncId: 'dsr-sub-1',
            entityType: 'DSR',
            conflictResolution: 'CLIENT_WINS',
            payload: {
              reportDate: '2026-06-01',
              summaryEn: 'Engineer illegal overwrite',
            },
          },
        ],
      });
    expect(engEditSub.status).toBe(200);
    expect(engEditSub.body.applied).toHaveLength(0);
    expect(engEditSub.body.errors).toHaveLength(1);
    expect(engEditSub.body.errors[0].error).toMatch(/PM or Admin/i);

    // Step 2a: PM sending CLIENT_WINS with invalid foreign BOQ item -> fails validateBoqItemsInProject BEFORE mutating
    const invalidBoqCw = await request(app)
      .post(`/api/sync/projects/${projectId}/batch`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({
        mutations: [
          {
            clientSyncId: 'dsr-sub-1',
            entityType: 'DSR',
            conflictResolution: 'CLIENT_WINS',
            payload: {
              summaryEn: 'Should rollback / abort',
              predefinedTags: ['rain_delay'],
              workEntries: [{ boqItemId: foreignBoqId, quantityDone: 99 }],
            },
          },
        ],
      });
    expect(invalidBoqCw.status).toBe(200);
    expect(invalidBoqCw.body.applied).toHaveLength(0);
    expect(invalidBoqCw.body.errors).toHaveLength(1);

    const untouchedBeforePm = await testPrisma.dailySiteReport.findUnique({
      where: { clientSyncId: 'dsr-sub-1' },
      include: { workEntries: true },
    });
    expect(untouchedBeforePm?.summaryEn).toBe('Initial work');
    expect(untouchedBeforePm?.predefinedTags).toEqual(['excavation_progress']);
    expect(untouchedBeforePm?.workEntries).toHaveLength(1);
    expect(untouchedBeforePm?.workEntries[0].boqItemId).toBe(boqItemAId);

    // Step 2b: PM sending CLIENT_WINS with valid workEntries and predefinedTags replaces both atomically
    const pmEditSub = await request(app)
      .post(`/api/sync/projects/${projectId}/batch`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({
        mutations: [
          {
            clientSyncId: 'dsr-sub-1',
            entityType: 'DSR',
            conflictResolution: 'CLIENT_WINS',
            payload: {
              weather: 'Rainy',
              summaryEn: 'PM updated notes',
              predefinedTags: ['rain_delay', 'quality_ok'],
              workEntries: [{ boqItemId: boqItemBId, quantityDone: 22.5, notes: 'Revised footing' }],
            },
          },
        ],
      });
    expect(pmEditSub.status).toBe(200);
    expect(pmEditSub.body.errors).toHaveLength(0);
    expect(pmEditSub.body.applied).toHaveLength(1);

    const afterPmUpdate = await testPrisma.dailySiteReport.findUnique({
      where: { clientSyncId: 'dsr-sub-1' },
      include: { workEntries: true },
    });
    expect(afterPmUpdate?.summaryEn).toBe('PM updated notes');
    expect(afterPmUpdate?.predefinedTags).toEqual(['rain_delay', 'quality_ok']);
    expect(afterPmUpdate?.workEntries).toHaveLength(1);
    expect(afterPmUpdate?.workEntries[0].boqItemId).toBe(boqItemBId);
    expect(Number(afterPmUpdate?.workEntries[0].quantityDone)).toBe(22.5);

    // Step 1b: Approve report, then PM sending CLIENT_WINS on APPROVED report -> error
    await testPrisma.dailySiteReport.update({
      where: { id: subReport!.id },
      data: { status: ReportStatus.APPROVED, approvedById: PM_ID, approvedAt: new Date() },
    });
    const editApproved = await request(app)
      .post(`/api/sync/projects/${projectId}/batch`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({
        mutations: [
          {
            clientSyncId: 'dsr-sub-1',
            entityType: 'DSR',
            conflictResolution: 'CLIENT_WINS',
            payload: {
              summaryEn: 'Attempt overwrite approved',
            },
          },
        ],
      });
    expect(editApproved.status).toBe(200);
    expect(editApproved.body.applied).toHaveLength(0);
    expect(editApproved.body.errors).toHaveLength(1);
    expect(editApproved.body.errors[0].error).toMatch(/approved/i);
  });

  it('Step 4 (Measurement): validates online field rules, persists location/side/description/remarks, computes dimension quantity, and requires qty > 0', async () => {
    // Rejects zero quantity and missing dimensions
    const zeroQty = await request(app)
      .post(`/api/sync/projects/${projectId}/batch`)
      .set('Authorization', `Bearer ${engTok}`)
      .send({
        mutations: [
          {
            clientSyncId: 'meas-zero-1',
            entityType: 'MEASUREMENT',
            payload: {
              boqItemId: boqItemAId,
              measurementDate: '2026-06-05',
              quantity: 0,
            },
          },
          {
            clientSyncId: 'meas-missing-dims-1',
            entityType: 'MEASUREMENT',
            payload: {
              boqItemId: boqItemAId,
              measurementDate: '2026-06-05',
              nos: null,
              length: null,
              breadth: null,
              depth: null,
            },
          },
          {
            clientSyncId: 'meas-invalid-rfi-len',
            entityType: 'MEASUREMENT',
            payload: {
              boqItemId: boqItemAId,
              measurementDate: '2026-06-05',
              rfiNumber: 'X'.repeat(101),
              quantity: 5,
            },
          },
        ],
      });
    expect(zeroQty.status).toBe(200);
    expect(zeroQty.body.applied).toHaveLength(0);
    expect(zeroQty.body.errors).toHaveLength(3);

    // Valid measurement omitting explicit quantity, with dimensions + locationFrom/To/side/description/remarks + photoEvidence
    const validRes = await request(app)
      .post(`/api/sync/projects/${projectId}/batch`)
      .set('Authorization', `Bearer ${engTok}`)
      .send({
        mutations: [
          {
            clientSyncId: 'meas-full-1',
            entityType: 'MEASUREMENT',
            payload: {
              boqItemId: boqItemAId,
              measurementDate: '2026-06-05',
              serialNo: 7,
              rfiNumber: 'RFI-77',
              description: 'Subgrade cutting KM 1+200',
              locationFrom: 1200.5,
              locationTo: 1250.25,
              side: 'RHS',
              nos: 2,
              length: 5,
              breadth: 3,
              depth: 0.5,
              remarks: 'Tape verified by QC',
              evidenceAttachments: [{ attachmentId: photoAttachmentId, annotation: 'Trench photo' }],
            },
          },
        ],
      });
    expect(validRes.status).toBe(200);
    expect(validRes.body.errors).toHaveLength(0);
    expect(validRes.body.applied).toHaveLength(1);

    const savedMeas = await testPrisma.measurementEntry.findUnique({
      where: { clientSyncId: 'meas-full-1' },
      include: { photoEvidence: true },
    });
    expect(savedMeas?.serialNo).toBe(7);
    expect(savedMeas?.description).toBe('Subgrade cutting KM 1+200');
    expect(Number(savedMeas?.locationFrom)).toBe(1200.5);
    expect(Number(savedMeas?.locationTo)).toBe(1250.25);
    expect(savedMeas?.side).toBe('RHS');
    expect(savedMeas?.remarks).toBe('Tape verified by QC');
    expect(Number(savedMeas?.quantity)).toBe(15); // 2 * 5 * 3 * 0.5
    expect(savedMeas?.photoEvidence).toHaveLength(1);
    expect(savedMeas?.photoEvidence[0].annotation).toBe('Trench photo');
  });

  it('Step 5 (Equipment Log + Fuel): rejects insufficient fuel stock atomically and creates SITE_ISSUE / EQUIPMENT_FUEL ledger entry inside locked tx', async () => {
    // 60L exceeds available 50L -> must fail and NOT insert EquipmentLog or update meter
    const overFuelRes = await request(app)
      .post(`/api/sync/projects/${projectId}/batch`)
      .set('Authorization', `Bearer ${engTok}`)
      .send({
        mutations: [
          {
            clientSyncId: 'eq-fuel-over',
            entityType: 'EQUIPMENT_LOG',
            payload: {
              equipmentId,
              boqItemId: boqItemAId,
              logDate: '2026-06-10',
              productiveHours: 6,
              idleHours: 1,
              downtimeHours: 0,
              fuelMaterialId,
              fuelLitres: 60,
              fuelCost: 0,
            },
          },
        ],
      });
    expect(overFuelRes.status).toBe(200);
    expect(overFuelRes.body.applied).toHaveLength(0);
    expect(overFuelRes.body.errors).toHaveLength(1);
    expect(overFuelRes.body.errors[0].error).toMatch(/insufficient fuel stock/i);

    const noLog = await testPrisma.equipmentLog.findUnique({ where: { clientSyncId: 'eq-fuel-over' } });
    expect(noLog).toBeNull();
    const eqBefore = await testPrisma.equipment.findUnique({ where: { id: equipmentId } });
    expect(Number(eqBefore?.currentMeterHours)).toBe(100);

    // Valid 25L fuel deduction -> creates EquipmentLog + SITE_ISSUE / EQUIPMENT_FUEL ledger row + increments meter
    const validFuelRes = await request(app)
      .post(`/api/sync/projects/${projectId}/batch`)
      .set('Authorization', `Bearer ${engTok}`)
      .send({
        mutations: [
          {
            clientSyncId: 'eq-fuel-ok',
            entityType: 'EQUIPMENT_LOG',
            payload: {
              equipmentId,
              boqItemId: boqItemAId,
              logDate: '2026-06-10',
              productiveHours: 6,
              idleHours: 1,
              downtimeHours: 0,
              fuelMaterialId,
              fuelLitres: 25,
              fuelCost: 0,
            },
          },
        ],
      });
    expect(validFuelRes.status).toBe(200);
    expect(validFuelRes.body.errors).toHaveLength(0);
    expect(validFuelRes.body.applied).toHaveLength(1);
    const logId = validFuelRes.body.applied[0].id;

    const eqAfter = await testPrisma.equipment.findUnique({ where: { id: equipmentId } });
    expect(Number(eqAfter?.currentMeterHours)).toBe(107);

    const fuelLedger = await testPrisma.materialStockLedger.findFirst({
      where: {
        projectId,
        materialId: fuelMaterialId,
        movementType: StockMovementType.SITE_ISSUE,
        referenceType: 'EQUIPMENT_FUEL',
        referenceId: logId,
      },
    });
    expect(fuelLedger).not.toBeNull();
    expect(Number(fuelLedger?.quantityDelta)).toBe(-25);
    expect(Number(fuelLedger?.unitRate)).toBe(95);
    expect(Number(fuelLedger?.totalCost)).toBe(2375);
    expect(fuelLedger?.remarks).toContain('EX-SY-01');
  });

  it('FIRST: syncing the same offline equipment log (same clientSyncId) twice leaves only one log, one fuel ledger row, and one meter increase', async () => {
    const eqBefore = await testPrisma.equipment.findUnique({ where: { id: equipmentId } });
    const startMeter = Number(eqBefore!.currentMeterHours);

    const payload = {
      equipmentId,
      boqItemId: boqItemAId,
      logDate: '2026-06-11',
      productiveHours: 4,
      idleHours: 1,
      downtimeHours: 0,
      fuelMaterialId,
      fuelLitres: 10,
      fuelCost: 0,
    };

    const firstRes = await request(app)
      .post(`/api/sync/projects/${projectId}/batch`)
      .set('Authorization', `Bearer ${engTok}`)
      .send({
        mutations: [{ clientSyncId: 'eq-dup-once', entityType: 'EQUIPMENT_LOG', payload }],
      });
    expect(firstRes.status).toBe(200);
    expect(firstRes.body.errors).toHaveLength(0);
    expect(firstRes.body.applied).toHaveLength(1);
    const createdLogId = firstRes.body.applied[0].id;

    const secondRes = await request(app)
      .post(`/api/sync/projects/${projectId}/batch`)
      .set('Authorization', `Bearer ${engTok}`)
      .send({
        mutations: [{ clientSyncId: 'eq-dup-once', entityType: 'EQUIPMENT_LOG', payload }],
      });
    expect(secondRes.status).toBe(200);
    expect(secondRes.body.errors).toHaveLength(0);
    expect(secondRes.body.applied).toHaveLength(0);
    expect(secondRes.body.deduplicated).toEqual([
      { clientSyncId: 'eq-dup-once', id: createdLogId },
    ]);

    const logsCount = await testPrisma.equipmentLog.count({
      where: { clientSyncId: 'eq-dup-once' },
    });
    expect(logsCount).toBe(1);

    const fuelRowsCount = await testPrisma.materialStockLedger.count({
      where: { referenceType: 'EQUIPMENT_FUEL', referenceId: createdLogId },
    });
    expect(fuelRowsCount).toBe(1);

    const eqAfter = await testPrisma.equipment.findUnique({ where: { id: equipmentId } });
    expect(Number(eqAfter!.currentMeterHours)).toBe(startMeter + 5);
  });
});
