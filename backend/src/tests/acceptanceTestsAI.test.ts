import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import * as XLSX from 'xlsx';
import { EquipmentStatus, ProjectType, StockMovementType, UserRole } from '@prisma/client';
import { env } from '../config/env';
import {
  computeCompanyPoolSummary,
  computeProjectPoolMaterialSummary,
  normalizeLedgerDelta,
} from '../modules/inventory/inventoryLedger';

const PROJ_X = '11111111-1111-4111-8111-111111111111';
const PROJ_Y = '22222222-2222-4222-8222-222222222222';
const MAT_CEM = '33333333-3333-4333-8333-333333333333';
const EQ_1 = '44444444-4444-4444-8444-444444444444';
const TX_ISSUE = '55555555-5555-4555-8555-555555555555';

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    user: { findUnique: vi.fn() },
    rolePermission: { findUnique: vi.fn() },
    project: { findUnique: vi.fn(), findMany: vi.fn() },
    projectMember: { findUnique: vi.fn(), findMany: vi.fn() },
    investment: { findFirst: vi.fn() },
    auditLog: { create: vi.fn() },
    material: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn() },
    materialStockLedger: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    projectMaterialAllocation: { create: vi.fn() },
    materialRateHistory: { create: vi.fn() },
    equipment: { findMany: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    equipmentAssignment: { findMany: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
    boqVersion: { updateMany: vi.fn(), create: vi.fn() },
    boqSection: { create: vi.fn() },
    boqItem: { findMany: vi.fn(), create: vi.fn() },
    boqSchedule: { findMany: vi.fn(), create: vi.fn() },
    raBill: { findMany: vi.fn() },
    measurementEntry: { findMany: vi.fn() },
    projectExpense: { findMany: vi.fn() },
    manpowerLog: { findMany: vi.fn() },
    equipmentLog: { findMany: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock('../config/prisma', () => ({ prisma: prismaMock }));

const { createApp } = await import('../app');
const app = createApp();

function makeToken(userId: string, role: UserRole) {
  return jwt.sign({ sub: userId, role, orgId: 'org-1' }, env.JWT_SECRET, { expiresIn: '1h' });
}

function mockAuthUser(id: string, role: UserRole) {
  prismaMock.user.findUnique.mockResolvedValue({
    id,
    email: `${role.toLowerCase()}@billxv3.com`,
    name: role,
    role,
    organizationId: 'org-1',
    preferredLanguage: 'en',
    isActive: true,
  });
}

describe('BillX V3.1 Acceptance Tests A-I', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.rolePermission.findUnique.mockResolvedValue(null);
    prismaMock.project.findUnique.mockResolvedValue({ id: PROJ_X });
    prismaMock.investment.findFirst.mockResolvedValue(null);
    prismaMock.auditLog.create.mockResolvedValue({});
    prismaMock.$transaction.mockImplementation(async (cb: (tx: typeof prismaMock) => unknown) => cb(prismaMock));
  });

  it('Test A: manages 10-lorry company pool, blocks double-booking, releases & blocks MAINTENANCE lorries, and isolates project dashboards', async () => {
    mockAuthUser('admin-1', UserRole.ADMIN);
    const token = makeToken('admin-1', UserRole.ADMIN);

    const lorries = Array.from({ length: 10 }, (_, idx) => {
      const code = `LOR-${String(idx + 1).padStart(3, '0')}`;
      const activeProjectId = idx < 5 ? PROJ_X : idx < 9 ? PROJ_Y : null;
      return {
        id: idx === 0 ? EQ_1 : `eq-${idx + 1}`,
        assetCode: code,
        name: `Tipper Lorry ${idx + 1}`,
        make: 'Tata',
        model: 'Prima 2830',
        capacity: '16 Cum',
        ownership: 'OWNED',
        hourlyRate: 1800,
        status: EquipmentStatus.ACTIVE,
        assignments: activeProjectId
          ? [
              {
                id: `assign-${idx + 1}`,
                projectId: activeProjectId,
                assignedFrom: new Date('2026-12-01'),
                assignedTo: new Date('2026-12-31'),
                status: 'ACTIVE',
                project: { id: activeProjectId, code: activeProjectId === PROJ_X ? 'NH-45' : 'SH-12', name: 'Site' },
              },
            ]
          : [],
        logs: [],
      };
    });

    prismaMock.equipment.findMany.mockResolvedValueOnce(lorries);
    const poolRes = await request(app).get('/api/pool/equipment').set('Authorization', `Bearer ${token}`);
    expect(poolRes.status).toBe(200);
    expect(poolRes.body.summary).toEqual({
      totalCount: 10,
      allocatedCount: 9,
      maintenanceCount: 0,
      brokenCount: 0,
      idleCount: 0,
      retiredCount: 0,
      unallocatedCount: 1,
      availableCount: 1,
    });

    // Double-booking LOR-001 during overlapping December dates must return 409
    prismaMock.equipment.findUnique.mockResolvedValueOnce({
      id: EQ_1,
      assetCode: 'LOR-001',
      status: EquipmentStatus.ACTIVE,
      assignments: [{ assignedFrom: new Date('2026-12-01'), assignedTo: new Date('2026-12-31'), status: 'ACTIVE' }],
    });
    const dupRes = await request(app)
      .post(`/api/pool/equipment/${EQ_1}/allocate`)
      .set('Authorization', `Bearer ${token}`)
      .send({ projectId: PROJ_Y, assignedFrom: '2026-12-10', assignedTo: '2026-12-20' });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error).toMatch(/Double-booking prevented/i);

    // Put LOR-001 into MAINTENANCE -> must release active allocation automatically
    prismaMock.equipment.findUnique.mockResolvedValueOnce({ id: EQ_1, assetCode: 'LOR-001', status: EquipmentStatus.ACTIVE });
    prismaMock.equipmentAssignment.updateMany.mockResolvedValueOnce({ count: 1 });
    prismaMock.equipment.update.mockResolvedValueOnce({ id: EQ_1, assetCode: 'LOR-001', status: EquipmentStatus.MAINTENANCE });

    const maintRes = await request(app)
      .patch(`/api/pool/equipment/${EQ_1}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'MAINTENANCE' });
    expect(maintRes.status).toBe(200);
    expect(prismaMock.equipmentAssignment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { equipmentId: EQ_1, status: 'ACTIVE' },
        data: expect.objectContaining({ status: 'RELEASED_MAINTENANCE' }),
      })
    );

    // Trying to allocate a MAINTENANCE lorry must fail with 400
    prismaMock.equipment.findUnique.mockResolvedValueOnce({
      id: EQ_1,
      assetCode: 'LOR-001',
      status: EquipmentStatus.MAINTENANCE,
      assignments: [],
    });
    const blockedMaint = await request(app)
      .post(`/api/pool/equipment/${EQ_1}/allocate`)
      .set('Authorization', `Bearer ${token}`)
      .send({ projectId: PROJ_X, assignedFrom: '2026-12-10' });
    expect(blockedMaint.status).toBe(400);
    expect(blockedMaint.body.error).toMatch(/MAINTENANCE/);

    // Verify Project X Fleet dashboard sees remaining 4 assigned lorries (after LOR-001 released)
    const remainingProjXLorries = lorries
      .slice(1, 5)
      .map((l) => ({ ...l, projectId: null, logs: [], maintenance: [] }));
    prismaMock.equipment.findMany.mockResolvedValueOnce(remainingProjXLorries);
    const projXRes = await request(app).get(`/api/fleet/projects/${PROJ_X}/equipment`).set('Authorization', `Bearer ${token}`);
    expect(projXRes.status).toBe(200);
    expect(projXRes.body.data).toHaveLength(4);
    expect(projXRes.body.data.every((e: any) => e.isCompanyPool === true)).toBe(true);
  });

  it('Test B: tracks 1000 cement company pool -> 400 X / 300 Y -> 350 received, 200 consumed, 50 returned, 10 wasted = 90 remaining & 50 discrepancy', async () => {
    const ledgerEntries = [
      { projectId: null, movementType: StockMovementType.OPENING, quantityDelta: 1000, unitRate: 400, totalCost: 400000 },
      { projectId: PROJ_X, fromProjectId: null, toProjectId: PROJ_X, movementType: StockMovementType.ALLOCATE, quantityDelta: 400, unitRate: 400, totalCost: 160000 },
      { projectId: PROJ_Y, fromProjectId: null, toProjectId: PROJ_Y, movementType: StockMovementType.ALLOCATE, quantityDelta: 300, unitRate: 400, totalCost: 120000 },
    ];

    const poolBeforeReturn = computeCompanyPoolSummary(ledgerEntries);
    expect(poolBeforeReturn.companyPurchasedQty).toBe(1000);
    expect(poolBeforeReturn.totalAllocatedOutQty).toBe(700);
    expect(poolBeforeReturn.companyRemainingQty).toBe(300);

    // Over-allocation (e.g. 400 when 300 left) must be rejected by /api/pool/materials/allocate
    mockAuthUser('pm-1', UserRole.ADMIN);
    const token = makeToken('pm-1', UserRole.ADMIN);
    prismaMock.material.findFirst.mockResolvedValueOnce({
      id: MAT_CEM,
      code: 'CEM-OPC',
      unit: 'BAG',
      standardRate: 400,
      stockLedger: ledgerEntries,
    });
    const overAlloc = await request(app)
      .post('/api/pool/materials/allocate')
      .set('Authorization', `Bearer ${token}`)
      .send({ materialId: MAT_CEM, projectId: PROJ_X, quantity: 400 });
    expect(overAlloc.status).toBe(400);
    expect(overAlloc.body.error).toMatch(/only 300 BAG remaining/i);

    // Record site receipt 350, consumed 200, returned 50 to pool, wasted 10 on Project X
    const fullEntries = [
      ...ledgerEntries,
      { projectId: PROJ_X, movementType: StockMovementType.SITE_RECEIPT, quantityDelta: normalizeLedgerDelta(StockMovementType.SITE_RECEIPT, 350), unitRate: 400, totalCost: 140000 },
      { projectId: PROJ_X, movementType: StockMovementType.SITE_ISSUE, quantityDelta: normalizeLedgerDelta(StockMovementType.SITE_ISSUE, 200), unitRate: 400, totalCost: 80000 },
      { projectId: PROJ_X, fromProjectId: PROJ_X, toProjectId: null, movementType: StockMovementType.RETURN, quantityDelta: normalizeLedgerDelta(StockMovementType.RETURN, 50), unitRate: 400, totalCost: 20000 },
      { projectId: PROJ_X, movementType: StockMovementType.WASTE, quantityDelta: normalizeLedgerDelta(StockMovementType.WASTE, 10), unitRate: 400, totalCost: 4000 },
    ];

    const projXSummary = computeProjectPoolMaterialSummary(fullEntries, PROJ_X);
    expect(projXSummary).toEqual({
      allocatedQty: 400,
      receivedQty: 350,
      consumedQty: 200,
      returnedQty: 50,
      wastedQty: 10,
      reconciledDelta: 0,
      remainingQty: 90,
      deliveryDiscrepancyQty: 50,
      hasDiscrepancyAlert: true,
    });

    const poolAfterReturn = computeCompanyPoolSummary(fullEntries);
    expect(poolAfterReturn.returnedToCompanyQty).toBe(50);
    expect(poolAfterReturn.companyRemainingQty).toBe(350);
  });

  it('Tests C & G: isolates Project Manager & Site Engineer strictly to assigned projects while enforcing RBAC mutations', async () => {
    // PM assigned to PROJ_X only
    mockAuthUser('pm-x', UserRole.PROJECT_MANAGER);
    const pmToken = makeToken('pm-x', UserRole.PROJECT_MANAGER);
    prismaMock.project.findUnique.mockResolvedValue({ id: PROJ_X });
    prismaMock.projectMember.findUnique
      .mockResolvedValueOnce({ userId: 'pm-x', projectId: PROJ_X })
      .mockResolvedValueOnce(null);

    prismaMock.material.findMany.mockResolvedValueOnce([]);
    const allowedRes = await request(app)
      .get(`/api/inventory/projects/${PROJ_X}/materials`)
      .set('Authorization', `Bearer ${pmToken}`);
    expect(allowedRes.status).toBe(200);

    const forbiddenRes = await request(app)
      .get(`/api/inventory/projects/${PROJ_Y}/materials`)
      .set('Authorization', `Bearer ${pmToken}`);
    expect(forbiddenRes.status).toBe(403);
    expect(prismaMock.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'DENIED' }) })
    );

    // SITE_ENGINEER blocked from company pool allocation & equipment status changes
    mockAuthUser('eng-1', UserRole.SITE_ENGINEER);
    const engToken = makeToken('eng-1', UserRole.SITE_ENGINEER);
    const engAlloc = await request(app)
      .post('/api/pool/materials/allocate')
      .set('Authorization', `Bearer ${engToken}`)
      .send({ materialId: MAT_CEM, projectId: PROJ_X, quantity: 10 });
    expect(engAlloc.status).toBe(403);

    // INVESTOR blocked from Manual BOQ creation
    mockAuthUser('inv-1', UserRole.INVESTOR);
    const invToken = makeToken('inv-1', UserRole.INVESTOR);
    const invBoq = await request(app)
      .post(`/api/boq/projects/${PROJ_X}/manual-save`)
      .set('Authorization', `Bearer ${invToken}`)
      .send({ label: 'Test', sections: [{ title: 'Sec', items: [{ itemCode: '1', description: 'Work', unit: 'cum', plannedQuantity: 10, unitRate: 100 }] }] });
    expect(invBoq.status).toBe(403);
  });

  it('Test D: returns distinct domain-specific default BOQ sections for ROADS vs BUILDINGS without Excel upload', async () => {
    mockAuthUser('pm-1', UserRole.PROJECT_MANAGER);
    const token = makeToken('pm-1', UserRole.PROJECT_MANAGER);

    const roadsRes = await request(app).get('/api/boq/default-sections/ROADS').set('Authorization', `Bearer ${token}`);
    const bldgRes = await request(app).get('/api/boq/default-sections/BUILDINGS').set('Authorization', `Bearer ${token}`);

    expect(roadsRes.status).toBe(200);
    expect(bldgRes.status).toBe(200);
    const roadTitles = roadsRes.body.data.map((s: any) => s.title);
    const bldgTitles = bldgRes.body.data.map((s: any) => s.title);
    expect(roadTitles.some((t: string) => t.includes('Bituminous'))).toBe(true);
    expect(bldgTitles.some((t: string) => t.includes('RCC Frame'))).toBe(true);
    expect(roadTitles).not.toEqual(bldgTitles);
  });

  it('Test E: saves manually entered sections and BOQ items directly without Excel upload and sets baseline', async () => {
    mockAuthUser('admin-1', UserRole.ADMIN);
    const token = makeToken('admin-1', UserRole.ADMIN);

    prismaMock.project.findUnique.mockResolvedValue({
      id: PROJ_X,
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-02-28'),
      boqVersions: [],
      contracts: [],
    });
    prismaMock.boqVersion.updateMany.mockResolvedValue({ count: 0 });
    prismaMock.boqVersion.create.mockResolvedValue({ id: 'ver-1', versionNumber: 1, label: 'Manual Baseline', isBaseline: true });
    prismaMock.boqSection.create.mockResolvedValue({ id: 'sec-1', title: '1. Earthwork' });
    prismaMock.boqItem.create.mockResolvedValue({
      id: 'item-1',
      plannedStartDate: new Date('2026-01-01'),
      plannedEndDate: new Date('2026-02-28'),
    });
    prismaMock.boqSchedule.create.mockResolvedValue({});

    const res = await request(app)
      .post(`/api/boq/projects/${PROJ_X}/manual-save`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        label: 'Manual Baseline',
        makeBaseline: true,
        sections: [
          {
            title: '1. Earthwork',
            items: [
              {
                itemCode: 'EW-01',
                description: 'Roadway excavation in ordinary soil',
                unit: 'cum',
                plannedQuantity: 1000,
                unitRate: 250,
              },
            ],
          },
        ],
      });

    expect(res.status).toBe(201);
    expect(res.body.data.itemCount).toBe(1);
    expect(res.body.data.version.isBaseline).toBe(true);
    expect(prismaMock.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ action: 'BOQ_MANUAL_SAVED' }) })
    );
  });

  it('Test F: inspects and parses an Excel BOQ with mismatched column order and non-standard custom headers via interactive mapping', async () => {
    mockAuthUser('admin-1', UserRole.ADMIN);
    const token = makeToken('admin-1', UserRole.ADMIN);
    prismaMock.project.findUnique.mockResolvedValue({ id: PROJ_X, projectType: ProjectType.ROADS });

    // Custom header names in shuffled column order:
    // [Tariff, UoM, Work Particular, Scope Group, Est Qty, Cost]
    const aoa = [
      ['Tariff', 'UoM', 'Work Particular', 'Scope Group', 'Est Qty', 'Cost'],
      [1850, 'cum', 'Providing wet mix macadam (WMM) layer compacted', '2. Sub-base', 500, 925000],
      [250, 'cum', 'Earthwork excavation in ordinary soil', '1. Earthwork', 200, 50000],
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'CustomSheet');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    const inspectRes = await request(app)
      .post(`/api/boq/projects/${PROJ_X}/inspect-columns`)
      .set('Authorization', `Bearer ${token}`)
      .attach('file', buf, 'shuffled_boq.xlsx');

    expect(inspectRes.status).toBe(200);
    expect(inspectRes.body.data.headers).toEqual(['Tariff', 'UoM', 'Work Particular', 'Scope Group', 'Est Qty', 'Cost']);
    expect(inspectRes.body.data.sampleRows).toHaveLength(2);

    const mapping = {
      sheetName: 'CustomSheet',
      headerRowIdx: 0,
      rateCol: 0,
      unitCol: 1,
      descriptionCol: 2,
      sectionCol: 3,
      quantityCol: 4,
      amountCol: 5,
    };

    const parseRes = await request(app)
      .post(`/api/boq/projects/${PROJ_X}/parse`)
      .set('Authorization', `Bearer ${token}`)
      .field('columnMapping', JSON.stringify(mapping))
      .attach('file', buf, 'shuffled_boq.xlsx');

    expect(parseRes.status).toBe(200);
    expect(parseRes.body.data.items).toHaveLength(2);
    expect(parseRes.body.data.items[0].unitRate).toBe(1850);
    expect(parseRes.body.data.items[0].plannedQuantity).toBe(500);
    expect(parseRes.body.data.items[0].sectionName).toBe('2. Sub-base');
    expect(parseRes.body.data.totalPlannedAmount).toBe(975000);
  });

  it('Test H: computes exact EVM metrics from 100 BOQ items totaling 1,000,000 at 50% physical verified completion', async () => {
    mockAuthUser('admin-1', UserRole.ADMIN);
    const token = makeToken('admin-1', UserRole.ADMIN);

    prismaMock.project.findUnique.mockResolvedValue({
      id: PROJ_X,
      code: 'NH-45',
      name: 'NH-45 Upgrade',
      contractValue: 1000000,
      plannedBudget: 1000000,
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-12-31'),
    });

    const hundredItems = Array.from({ length: 100 }, (_, i) => ({
      id: `boq-${i + 1}`,
      plannedAmount: 10000,
      unitRate: 100,
      raBillItems: [],
    }));
    prismaMock.boqItem.findMany.mockResolvedValueOnce(hundredItems);
    prismaMock.boqSchedule.findMany.mockResolvedValueOnce([
      { periodStart: new Date('2026-01-01'), periodEnd: new Date('2026-06-30'), plannedAmount: 500000 },
    ]);
    prismaMock.raBill.findMany.mockResolvedValueOnce([]);
    prismaMock.measurementEntry.findMany.mockResolvedValueOnce(
      Array.from({ length: 50 }, (_, i) => ({
        id: `meas-${i + 1}`,
        quantity: 100,
        boqItem: { unitRate: 100 },
      }))
    );
    prismaMock.projectExpense.findMany.mockResolvedValueOnce([{ amount: 150000, expenseDate: new Date('2026-03-01') }]);
    prismaMock.materialStockLedger.findMany.mockResolvedValueOnce([{ totalCost: 200000, occurredAt: new Date('2026-03-05') }]);
    prismaMock.manpowerLog.findMany.mockResolvedValueOnce([{ wageCost: 100000, logDate: new Date('2026-03-10') }]);
    prismaMock.equipmentLog.findMany.mockResolvedValueOnce([]);

    const res = await request(app).get(`/api/analytics/projects/${PROJ_X}/evm`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.data.evm).toMatchObject({
      bac: 1000000,
      pv: 500000,
      ev: 500000,
      ac: 450000,
      percentComplete: 50,
      spi: 1,
      cpi: 1.111,
      sv: 0,
      cv: 50000,
      statusFlag: 'ON_TRACK',
    });
  });

  it('Test I: atomically reverses an accidental stock transaction, restores exact inventory balance, and blocks double-reversal', async () => {
    mockAuthUser('admin-1', UserRole.ADMIN);
    const token = makeToken('admin-1', UserRole.ADMIN);

    const originalTx = {
      id: TX_ISSUE,
      projectId: PROJ_X,
      fromProjectId: null,
      toProjectId: null,
      materialId: MAT_CEM,
      boqItemId: null,
      movementType: StockMovementType.SITE_ISSUE,
      quantityDelta: -200,
      unitRate: 400,
      totalCost: 80000,
      isReversed: false,
    };

    prismaMock.materialStockLedger.findMany.mockResolvedValueOnce([]);
    prismaMock.materialStockLedger.findUnique.mockResolvedValueOnce(originalTx);
    prismaMock.materialStockLedger.update.mockResolvedValueOnce({ ...originalTx, isReversed: true });
    prismaMock.materialStockLedger.create.mockResolvedValueOnce({
      id: 'rev-1',
      projectId: PROJ_X,
      materialId: MAT_CEM,
      movementType: StockMovementType.REVERSAL,
      quantityDelta: 200,
      unitRate: 400,
      totalCost: -80000,
      reversedTransactionId: TX_ISSUE,
    });

    const revRes = await request(app)
      .post(`/api/pool/transactions/${TX_ISSUE}/reverse`)
      .set('Authorization', `Bearer ${token}`);
    expect(revRes.status).toBe(201);
    expect(revRes.body.data.movementType).toBe('REVERSAL');
    expect(revRes.body.data.quantityDelta).toBe(200);
    expect(prismaMock.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ action: 'STOCK_TRANSACTION_REVERSE' }) })
    );

    // Ledger math confirms exact balance restored from 90 back to 290 when issue tx is marked isReversed: true
    const restoredSummary = computeProjectPoolMaterialSummary(
      [
        { projectId: PROJ_X, toProjectId: PROJ_X, movementType: StockMovementType.ALLOCATE, quantityDelta: 400, isReversed: false },
        { projectId: PROJ_X, movementType: StockMovementType.SITE_RECEIPT, quantityDelta: 350, isReversed: false },
        { projectId: PROJ_X, movementType: StockMovementType.SITE_ISSUE, quantityDelta: -200, isReversed: true },
        { projectId: PROJ_X, movementType: StockMovementType.REVERSAL, quantityDelta: 200, isReversed: false },
        { projectId: PROJ_X, fromProjectId: PROJ_X, toProjectId: null, movementType: StockMovementType.RETURN, quantityDelta: 50, isReversed: false },
        { projectId: PROJ_X, movementType: StockMovementType.WASTE, quantityDelta: -10, isReversed: false },
      ],
      PROJ_X
    );
    expect(restoredSummary.consumedQty).toBe(0);
    expect(restoredSummary.remainingQty).toBe(290);

    // Reversing an already-reversed transaction must fail cleanly
    prismaMock.materialStockLedger.findUnique.mockResolvedValueOnce({ ...originalTx, isReversed: true });
    const doubleRev = await request(app)
      .post(`/api/pool/transactions/${TX_ISSUE}/reverse`)
      .set('Authorization', `Bearer ${token}`);
    expect(doubleRev.status).toBe(400);
  });
});
