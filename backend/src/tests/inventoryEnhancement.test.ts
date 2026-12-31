import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { EquipmentStatus, PurchaseOrderStatus, StockMovementType, UserRole } from '@prisma/client';
import { env } from '../config/env';
import {
  computeCompanyPoolSummary,
  computeTaxBreakdown,
  normalizeLedgerDelta,
} from '../modules/inventory/inventoryLedger';

const { prismaMock } = vi.hoisted(() => {
  const m: Record<string, any> = {
    user: { findUnique: vi.fn() },
    rolePermission: { findUnique: vi.fn() },
    project: { findUnique: vi.fn(), findMany: vi.fn() },
    projectMember: { findUnique: vi.fn(), findMany: vi.fn() },
    investment: { findFirst: vi.fn(), findMany: vi.fn() },
    auditLog: { create: vi.fn() },
    unitOfMeasurement: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn() },
    materialCategory: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn() },
    gstSlab: { findMany: vi.fn(), create: vi.fn() },
    warehouseLocation: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn() },
    vendor: { findMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), delete: vi.fn() },
    material: { findMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
    materialVendorMapping: { findMany: vi.fn(), upsert: vi.fn(), delete: vi.fn() },
    materialRateHistory: { create: vi.fn() },
    purchaseRequisition: { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    purchaseOrder: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    goodsReceiptNote: { findMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    materialStockLedger: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      count: vi.fn(),
    },
    equipment: { findMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
    equipmentAssignment: { findMany: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    equipmentLog: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn() },
    equipmentMaintenance: { findMany: vi.fn(), create: vi.fn() },
    sparePart: { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
    sparePartUsage: { create: vi.fn() },
    boqItem: { findMany: vi.fn() },
    dailySiteReport: { findFirst: vi.fn() },
    $transaction: vi.fn(async (cb: (tx: any) => Promise<any>) => cb(m)),
  };
  return { prismaMock: m };
});

vi.mock('../config/prisma', () => ({ prisma: prismaMock }));

import { createApp } from '../app';

const PROJ_A = '11111111-1111-1111-1111-111111111111';
const MAT_CEM = '22222222-2222-2222-2222-222222222222';
const VND_1 = '33333333-3333-3333-3333-333333333333';
const WH_1 = '44444444-4444-4444-4444-444444444444';
const EQ_1 = '55555555-5555-5555-5555-555555555555';
const PO_1 = '66666666-6666-6666-6666-666666666666';

function tokenFor(userId: string, role: UserRole) {
  return jwt.sign({ sub: userId, role, orgId: 'org-1' }, env.JWT_SECRET, { expiresIn: '1h' });
}

function mockUser(id: string, role: UserRole) {
  prismaMock.user.findUnique.mockResolvedValue({
    id,
    email: `${id}@billxv3.com`,
    name: id,
    role,
    organizationId: 'org-1',
    isActive: true,
  });
}

describe('BillX V3 Inventory Management Enhancement Integration Tests', () => {
  const app = createApp();

  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.rolePermission.findUnique.mockResolvedValue(null);
    prismaMock.project.findUnique.mockResolvedValue({ id: PROJ_A, code: 'NH-45', name: 'NH-45 Bypass' });
    prismaMock.projectMember.findUnique.mockResolvedValue({ id: 'pmem-1' });
    prismaMock.investment.findFirst.mockResolvedValue(null);
    prismaMock.auditLog.create.mockResolvedValue({});
  });

  it('computes Intra-State CGST+SGST, Inter-State IGST, and excludes DAMAGED returns from usable central stock', () => {
    const intra = computeTaxBreakdown(100, 400, 28, 'INTRA_STATE');
    expect(intra).toEqual({
      taxableAmount: 40000,
      gstAmount: 11200,
      cgstAmount: 5600,
      sgstAmount: 5600,
      igstAmount: 0,
      totalAmount: 51200,
    });

    const inter = computeTaxBreakdown(500, 60, 18, 'INTER_STATE');
    expect(inter).toEqual({
      taxableAmount: 30000,
      gstAmount: 5400,
      cgstAmount: 0,
      sgstAmount: 0,
      igstAmount: 5400,
      totalAmount: 35400,
    });

    const pool = computeCompanyPoolSummary([
      { projectId: null, movementType: 'OPENING', quantityDelta: 1000, unitRate: 400, totalCost: 400000 },
      { projectId: PROJ_A, fromProjectId: null, toProjectId: PROJ_A, movementType: 'ALLOCATE', quantityDelta: 300, unitRate: 400, totalCost: 120000 },
      { projectId: PROJ_A, fromProjectId: PROJ_A, toProjectId: null, movementType: 'RETURN', quantityDelta: 40, unitRate: 400, condition: 'GOOD' },
      { projectId: PROJ_A, fromProjectId: PROJ_A, toProjectId: null, movementType: 'RETURN', quantityDelta: 20, unitRate: 400, condition: 'DAMAGED' },
    ]);
    // Only 40 GOOD returned to central pool, 20 DAMAGED excluded -> 1000 - 300 + 40 = 740
    expect(pool.returnedToCompanyQty).toBe(40);
    expect(pool.companyRemainingQty).toBe(740);
  });

  it('redacts financial valuation fields for STOREKEEPER while exposing full metrics to ADMIN', async () => {
    prismaMock.material.findMany.mockResolvedValue([
      {
        id: MAT_CEM,
        projectId: null,
        code: 'CEM-OPC53',
        name: 'OPC 53 Cement',
        nameTa: null,
        category: 'Cement',
        description: null,
        aliases: 'cement',
        unit: 'BAG',
        standardRate: 410,
        defaultGstRate: 28,
        hsnCode: '2523',
        reorderLevel: 50,
        defaultWarehouseId: WH_1,
        defaultWarehouse: { id: WH_1, code: 'WH-MAIN', name: 'Main Warehouse', locationType: 'CENTRAL' },
        project: null,
        boqItemId: null,
        isActive: true,
        vendorMappings: [
          {
            id: 'map-1',
            vendorId: VND_1,
            preferredRate: 395,
            leadTimeDays: 2,
            isPreferred: true,
            vendor: { id: VND_1, vendorCode: 'VND-001', name: 'ABC Cement', gstNumber: '33AAACA1234F1Z5', phone: '9876543210', state: 'Tamil Nadu', isActive: true },
          },
        ],
        stockLedger: [
          { projectId: null, movementType: 'OPENING', quantityDelta: 500, unitRate: 410, totalCost: 205000, isReversed: false },
        ],
      },
    ]);

    mockUser('sk-1', UserRole.STOREKEEPER);
    const skRes = await request(app)
      .get('/api/inventory/masters/materials?q=cem')
      .set('Authorization', `Bearer ${tokenFor('sk-1', UserRole.STOREKEEPER)}`);
    expect(skRes.status).toBe(200);
    expect(skRes.body.valuationRedacted).toBe(true);
    expect(skRes.body.data[0].standardRate).toBeNull();
    expect(skRes.body.data[0].suggestedRate).toBeNull();
    expect(skRes.body.data[0].mappedVendors[0].preferredRate).toBeNull();

    mockUser('adm-1', UserRole.ADMIN);
    const admRes = await request(app)
      .get('/api/inventory/masters/materials?q=cem')
      .set('Authorization', `Bearer ${tokenFor('adm-1', UserRole.ADMIN)}`);
    expect(admRes.status).toBe(200);
    expect(admRes.body.valuationRedacted).toBe(false);
    expect(admRes.body.data[0].standardRate).toBe(410);
    expect(admRes.body.data[0].suggestedRate).toBe(410);
  });

  it('prevents duplicate material codes and blocks unauthorized SITE_ENGINEER from creating masters', async () => {
    mockUser('eng-1', UserRole.SITE_ENGINEER);
    const engRes = await request(app)
      .post('/api/inventory/masters/materials')
      .set('Authorization', `Bearer ${tokenFor('eng-1', UserRole.SITE_ENGINEER)}`)
      .send({ code: 'STL-12', name: 'Steel 12mm', category: 'Steel', unit: 'KG' });
    expect(engRes.status).toBe(403);

    mockUser('sk-1', UserRole.STOREKEEPER);
    prismaMock.material.findFirst.mockResolvedValueOnce({ id: MAT_CEM, code: 'CEM-OPC53' });
    const dupRes = await request(app)
      .post('/api/inventory/masters/materials')
      .set('Authorization', `Bearer ${tokenFor('sk-1', UserRole.STOREKEEPER)}`)
      .send({ code: 'CEM-OPC53', name: 'Dup Cement', category: 'Cement', unit: 'BAG' });
    expect(dupRes.status).toBe(409);
  });

  it('supports DRAFT -> POST Materials IN into Central Warehouse and enforces PO over-receipt guard', async () => {
    mockUser('sk-1', UserRole.STOREKEEPER);
    const token = tokenFor('sk-1', UserRole.STOREKEEPER);

    prismaMock.vendor.findFirst.mockResolvedValueOnce({ id: VND_1, name: 'ABC Cement' });
    prismaMock.goodsReceiptNote.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    prismaMock.material.findMany.mockResolvedValueOnce([
      { id: MAT_CEM, code: 'CEM-OPC53', name: 'OPC 53 Cement', unit: 'BAG', projectId: null },
    ]);
    prismaMock.goodsReceiptNote.create.mockResolvedValueOnce({
      id: 'grn-draft-1',
      grnNumber: 'GRN-POOL-01',
      status: 'DRAFT',
      items: [
        { id: 'gi-1', materialId: MAT_CEM, acceptedQty: 100, unitRate: 400, gstRate: 28, taxableAmount: 40000, gstAmount: 11200, totalAmount: 51200 },
      ],
    });

    const draftRes = await request(app)
      .post('/api/pool/materials-in')
      .set('Authorization', `Bearer ${token}`)
      .send({
        receiptType: 'CENTRAL_WAREHOUSE',
        warehouseId: WH_1,
        vendorId: VND_1,
        grnNumber: 'GRN-POOL-01',
        receivedDate: '2026-12-19',
        invoiceNumber: 'INV-100',
        taxMode: 'INTRA_STATE',
        status: 'DRAFT',
        items: [
          { materialId: MAT_CEM, deliveredQty: 100, acceptedQty: 100, rejectedQty: 0, unitRate: 400, gstRate: 28 },
        ],
      });
    expect(draftRes.status).toBe(201);
    expect(prismaMock.materialStockLedger.create).not.toHaveBeenCalled();

    // Post Draft
    prismaMock.goodsReceiptNote.findUnique.mockResolvedValueOnce({
      id: 'grn-draft-1',
      grnNumber: 'GRN-POOL-01',
      projectId: null,
      warehouseId: WH_1,
      vendorId: VND_1,
      invoiceNumber: 'INV-100',
      receivedDate: new Date('2026-12-19'),
      status: 'DRAFT',
      items: [
        {
          id: 'gi-1',
          materialId: MAT_CEM,
          acceptedQty: 100,
          unitRate: 400,
          gstRate: 28,
          taxableAmount: 40000,
          gstAmount: 11200,
          itemCodeSnapshot: 'CEM-OPC53',
          descriptionSnapshot: 'OPC 53 Cement',
          unitSnapshot: 'BAG',
          material: { code: 'CEM-OPC53', name: 'OPC 53 Cement', unit: 'BAG' },
        },
      ],
    });
    prismaMock.goodsReceiptNote.update.mockResolvedValueOnce({ id: 'grn-draft-1', status: 'POSTED' });
    prismaMock.materialStockLedger.create.mockResolvedValueOnce({ id: 'led-1' });
    prismaMock.materialRateHistory.create.mockResolvedValueOnce({ id: 'rh-1' });

    const postRes = await request(app)
      .post('/api/pool/materials-in/grn-draft-1/post')
      .set('Authorization', `Bearer ${token}`);
    expect(postRes.status).toBe(200);
    expect(prismaMock.materialStockLedger.create).toHaveBeenCalledTimes(1);

    // Block PO Over-Receipt
    prismaMock.vendor.findFirst.mockResolvedValueOnce({ id: VND_1 });
    prismaMock.goodsReceiptNote.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    prismaMock.material.findMany.mockResolvedValueOnce([
      { id: MAT_CEM, code: 'CEM-OPC53', name: 'OPC 53 Cement', unit: 'BAG', defaultGstRate: 28 },
    ]);
    prismaMock.purchaseOrder.findFirst.mockResolvedValueOnce({
      id: PO_1,
      poNumber: 'PO-01',
      vendorId: VND_1,
      status: PurchaseOrderStatus.ISSUED,
      items: [{ materialId: MAT_CEM, orderedQty: 100 }],
      grns: [],
    });

    const overGrn = await request(app)
      .post(`/api/inventory/projects/${PROJ_A}/grns`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        poId: PO_1,
        vendorId: VND_1,
        grnNumber: 'GRN-OVER-1',
        receivedDate: '2026-12-19',
        items: [{ materialId: MAT_CEM, deliveredQty: 120, acceptedQty: 120, unitRate: 400 }],
      });
    expect(overGrn.status).toBe(400);
    expect(overGrn.body.error).toMatch(/Over-receipt blocked/i);
  });

  it('prevents over-allocation, cross-role central reversal, and validates machinery return & maintenance lifecycle', async () => {
    mockUser('sk-1', UserRole.STOREKEEPER);
    const token = tokenFor('sk-1', UserRole.STOREKEEPER);

    // Negative stock / over-allocation check
    prismaMock.material.findMany.mockResolvedValueOnce([
      {
        id: MAT_CEM,
        code: 'CEM-OPC53',
        name: 'OPC 53 Cement',
        unit: 'BAG',
        standardRate: 400,
        defaultWarehouseId: WH_1,
        stockLedger: [
          { projectId: null, movementType: StockMovementType.OPENING, quantityDelta: 100, unitRate: 400, totalCost: 40000, isReversed: false },
        ],
      },
    ]);
    const bulkOver = await request(app)
      .post('/api/pool/materials/bulk-allocate')
      .set('Authorization', `Bearer ${token}`)
      .send({
        projectId: PROJ_A,
        items: [
          { materialId: MAT_CEM, quantity: 60 },
          { materialId: MAT_CEM, quantity: 60 },
        ],
      });
    expect(bulkOver.status).toBe(400);
    expect(bulkOver.body.error).toMatch(/Insufficient central stock/i);

    // Site Engineer blocked from reversing pool tx
    mockUser('eng-1', UserRole.SITE_ENGINEER);
    prismaMock.materialStockLedger.findUnique.mockResolvedValueOnce({
      id: 'tx-pool-1',
      projectId: null,
      materialId: MAT_CEM,
      movementType: StockMovementType.OPENING,
      quantityDelta: 100,
      isReversed: false,
    });
    const revEngRes = await request(app)
      .post('/api/pool/transactions/tx-pool-1/reverse')
      .set('Authorization', `Bearer ${tokenFor('eng-1', UserRole.SITE_ENGINEER)}`);
    expect(revEngRes.status).toBe(403);

    // Machinery return with damaged: true -> MAINTENANCE + breakdown ticket
    mockUser('sk-1', UserRole.STOREKEEPER);
    prismaMock.equipment.findUnique.mockResolvedValueOnce({
      id: EQ_1,
      assetCode: 'EXC-01',
      projectId: null,
      hourlyRate: 2000,
      currentMeterHours: 100,
      serviceIntervalHours: 250,
      currentWarehouseId: WH_1,
      assignments: [
        { id: 'alloc-1', projectId: PROJ_A, startMeterReading: 100, sourceWarehouseId: WH_1, status: 'ACTIVE' },
      ],
    });
    prismaMock.equipmentAssignment.update.mockResolvedValueOnce({ id: 'alloc-1', status: 'RELEASED_MAINTENANCE' });
    prismaMock.equipment.update.mockResolvedValueOnce({ id: EQ_1, status: EquipmentStatus.MAINTENANCE, currentMeterHours: 145 });
    prismaMock.equipmentLog.create.mockResolvedValueOnce({ id: 'log-ret-1' });
    prismaMock.equipmentMaintenance.create.mockResolvedValueOnce({ id: 'maint-dmg-1' });

    const retRes = await request(app)
      .post(`/api/pool/equipment/${EQ_1}/return`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        returnDate: '2026-12-19',
        endMeterReading: 145,
        operatingHours: 8,
        returnCondition: 'DAMAGED',
        damaged: true,
        remarks: 'Hydraulic hose leak',
      });
    expect(retRes.status).toBe(200);
    expect(prismaMock.equipment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: EQ_1 },
        data: expect.objectContaining({ status: EquipmentStatus.MAINTENANCE, currentMeterHours: 145 }),
      })
    );
    expect(prismaMock.equipmentMaintenance.create).toHaveBeenCalledTimes(1);

    // Block logging hours on MAINTENANCE machine
    prismaMock.equipment.findFirst.mockResolvedValueOnce({
      id: EQ_1,
      assetCode: 'EXC-01',
      status: EquipmentStatus.MAINTENANCE,
      hourlyRate: 2000,
    });
    const logBlocked = await request(app)
      .post(`/api/fleet/projects/${PROJ_A}/logs`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        equipmentId: EQ_1,
        logDate: '2026-12-19',
        productiveHours: 6,
      });
    expect(logBlocked.status).toBe(400);
    expect(logBlocked.body.error).toMatch(/MAINTENANCE/);
  });

  it('validates offline normalization direction consistently', () => {
    expect(normalizeLedgerDelta(StockMovementType.SITE_ISSUE, 25)).toBe(-25);
    expect(normalizeLedgerDelta(StockMovementType.RETURN, 15)).toBe(15);
  });

  it('scopes project dashboard KPIs & low-stock alerts to project-active materials and uses human-readable report titles', async () => {
    const token = tokenFor('admin-1', UserRole.ADMIN);
    mockUser('admin-1', UserRole.ADMIN);

    const sampleMaterials = [
      {
        id: 'mat-pool-unallocated',
        code: 'STL-POOL',
        name: 'Pool Only Steel',
        category: 'Steel',
        unit: 'KG',
        reorderLevel: 50,
        standardRate: 60,
        isCompanyPool: true,
        projectId: null,
        project: null,
        stockLedger: [
          {
            projectId: null,
            movementType: StockMovementType.OPENING,
            quantityDelta: 100,
            unitRate: 60,
            totalCost: 6000,
            condition: 'GOOD',
            isReversed: false,
          },
        ],
      },
      {
        id: MAT_CEM,
        code: 'CEM-OPC53',
        name: 'OPC 53 Cement',
        category: 'Cement',
        unit: 'BAG',
        reorderLevel: 50,
        standardRate: 400,
        isCompanyPool: true,
        projectId: null,
        project: null,
        stockLedger: [
          {
            projectId: PROJ_A,
            movementType: StockMovementType.ALLOCATION_IN,
            quantityDelta: 10,
            unitRate: 400,
            totalCost: 4000,
            condition: 'GOOD',
            isReversed: false,
          },
        ],
      },
      {
        id: 'mat-proj-local',
        code: 'SAND-MS',
        name: 'M-Sand Local',
        category: 'Sand',
        unit: 'CFT',
        reorderLevel: 100,
        standardRate: 50,
        isCompanyPool: false,
        projectId: PROJ_A,
        project: { code: 'NH-45' },
        stockLedger: [],
      },
    ];

    prismaMock.project.findMany.mockResolvedValueOnce([{ id: PROJ_A }]);
    prismaMock.material.findMany.mockResolvedValueOnce(sampleMaterials);
    prismaMock.equipment.findMany.mockResolvedValueOnce([]);
    prismaMock.purchaseRequisition.findMany.mockResolvedValueOnce([]);
    prismaMock.materialStockLedger.findMany.mockResolvedValueOnce([]);

    const dashRes = await request(app)
      .get(`/api/inventory/reports/dashboard?projectId=${PROJ_A}`)
      .set('Authorization', `Bearer ${token}`);

    expect(dashRes.status).toBe(200);
    expect(dashRes.body.data.kpis.totalMaterialItems).toBe(2);
    expect(dashRes.body.data.kpis.lowStockAlertsCount).toBe(2);

    prismaMock.project.findMany.mockResolvedValueOnce([{ id: PROJ_A }]);
    prismaMock.material.findMany.mockResolvedValueOnce(sampleMaterials);

    const repRes = await request(app)
      .get(`/api/inventory/reports/materials?reportType=current-stock&projectId=${PROJ_A}`)
      .set('Authorization', `Bearer ${token}`);

    expect(repRes.status).toBe(200);
    expect(repRes.body.title).toBe('Current Stock Summary');
    expect(repRes.body.data).toHaveLength(2);
  });

  it('supports standalone DELETE for unreferenced Materials/Suppliers/Machinery and blocks referenced deletion with 409', async () => {
    mockUser('admin-1', UserRole.ADMIN);
    const token = tokenFor('admin-1', UserRole.ADMIN);

    prismaMock.material.findUnique.mockResolvedValueOnce({
      id: MAT_CEM,
      projectId: null,
      code: 'CEM-OPC53',
      name: 'OPC 53 Cement',
      _count: { reqItems: 0, poItems: 1, grnItems: 0, stockLedger: 0, allocations: 0, expenses: 0 },
    });
    const blockedRes = await request(app)
      .delete(`/api/inventory/masters/materials/${MAT_CEM}`)
      .set('Authorization', `Bearer ${token}`);
    expect(blockedRes.status).toBe(409);

    prismaMock.material.findUnique.mockResolvedValueOnce({
      id: 'mat-free',
      projectId: null,
      code: 'TMP-01',
      name: 'Temp Item',
      _count: { reqItems: 0, poItems: 0, grnItems: 0, stockLedger: 0, allocations: 0, expenses: 0 },
    });
    prismaMock.material.delete.mockResolvedValueOnce({ id: 'mat-free' });
    const delMatRes = await request(app)
      .delete('/api/inventory/masters/materials/mat-free')
      .set('Authorization', `Bearer ${token}`);
    expect(delMatRes.status).toBe(200);

    prismaMock.vendor.findUnique.mockResolvedValueOnce({
      id: VND_1,
      projectId: null,
      vendorCode: 'SUP-01',
      name: 'Free Supplier',
      _count: { purchaseOrders: 0, grns: 0, expenses: 0, suppliedEquipment: 0, workers: 0, manpowerLogs: 0, stockLedger: 0 },
    });
    prismaMock.vendor.delete.mockResolvedValueOnce({ id: VND_1 });
    const delVenRes = await request(app)
      .delete(`/api/inventory/masters/vendors/${VND_1}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delVenRes.status).toBe(200);

    prismaMock.equipment.findUnique.mockResolvedValueOnce({
      id: EQ_1,
      projectId: null,
      assetCode: 'EXC-01',
      name: 'Excavator',
      _count: { assignments: 0, logs: 0, maintenances: 0 },
    });
    prismaMock.equipment.delete.mockResolvedValueOnce({ id: EQ_1 });
    const delEqRes = await request(app)
      .delete(`/api/inventory/masters/equipment/${EQ_1}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delEqRes.status).toBe(200);
  });
});
