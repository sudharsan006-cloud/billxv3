import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import {
  EquipmentStatus,
  RequisitionStatus,
  StockMovementType,
  UserRole,
} from '@prisma/client';
import { env } from '../config/env';
import {
  computeCompanyPoolSummary,
  computeProjectPoolMaterialSummary,
  computeWarehouseStock,
} from '../modules/inventory/inventoryLedger';

const { prismaMock } = vi.hoisted(() => {
  const m: Record<string, any> = {
    user: { findUnique: vi.fn() },
    rolePermission: { findUnique: vi.fn() },
    project: { findUnique: vi.fn(), findMany: vi.fn() },
    projectMember: { findUnique: vi.fn(), findMany: vi.fn() },
    investment: { findFirst: vi.fn(), findMany: vi.fn() },
    auditLog: { create: vi.fn() },
    unitOfMeasurement: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    materialCategory: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    gstSlab: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    warehouseLocation: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    vendor: { findMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    material: { findMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    materialVendorMapping: { findMany: vi.fn(), upsert: vi.fn(), update: vi.fn(), delete: vi.fn() },
    materialRateHistory: { create: vi.fn() },
    purchaseRequisition: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    purchaseOrder: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    goodsReceiptNote: { findMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    materialStockLedger: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      count: vi.fn(),
    },
    equipment: { findMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    equipmentAssignment: { findMany: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    equipmentLog: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn() },
    equipmentMaintenance: { findMany: vi.fn(), create: vi.fn() },
    projectExpense: { findMany: vi.fn(), create: vi.fn() },
    boqItem: { findMany: vi.fn(), findFirst: vi.fn() },
    $transaction: vi.fn(async (cb: (tx: any) => Promise<any>) => cb(m)),
  };
  return { prismaMock: m };
});

vi.mock('../config/prisma', () => ({ prisma: prismaMock }));

import { createApp } from '../app';

const PROJ_A = '11111111-1111-1111-1111-111111111111';
const PROJ_B = '11111111-1111-1111-1111-111111111112';
const MAT_CEM = '22222222-2222-2222-2222-222222222222';
const MAT_STL = '22222222-2222-2222-2222-222222222223';
const VND_1 = '33333333-3333-3333-3333-333333333333';
const VND_MP = '33333333-3333-3333-3333-333333333334';
const WH_MAIN = '44444444-4444-4444-4444-444444444444';
const WH_BR = '44444444-4444-4444-4444-444444444445';
const EQ_1 = '55555555-5555-5555-5555-555555555555';
const REQ_1 = '77777777-7777-7777-7777-777777777777';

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

describe('BillX V3 Scenarios 1-10: Global Masters, Warehouse Pool, Machinery, Suppliers & RBAC', () => {
  const app = createApp();

  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.rolePermission.findUnique.mockResolvedValue(null);
    prismaMock.project.findUnique.mockResolvedValue({ id: PROJ_A, code: 'NH-45', name: 'NH-45 Bypass', plannedBudget: 500000 });
    prismaMock.projectMember.findUnique.mockResolvedValue({ id: 'pmem-1' });
    prismaMock.investment.findFirst.mockResolvedValue(null);
    prismaMock.auditLog.create.mockResolvedValue({});
  });

  it('Scenario 1 & 3: Global Material Master syncs across projects and orders Material-Supplier Mappings first', async () => {
    mockUser('adm-1', UserRole.ADMIN);
    const adminToken = tokenFor('adm-1', UserRole.ADMIN);

    prismaMock.material.findFirst.mockResolvedValueOnce(null);
    prismaMock.material.create.mockResolvedValueOnce({
      id: MAT_CEM,
      projectId: null,
      code: 'MAT-001',
      name: 'OPC Cement',
      category: 'Cement',
      unit: 'BAG',
      hsnCode: '2523',
      defaultGstRate: 18,
      standardRate: 400,
      isActive: true,
    });

    const createRes = await request(app)
      .post('/api/inventory/masters/materials')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: 'MAT-001',
        name: 'OPC Cement',
        category: 'Cement',
        unit: 'BAG',
        hsnCode: '2523',
        defaultGstRate: 18,
        standardRate: 400,
      });
    expect(createRes.status).toBe(201);
    expect(createRes.body.data.projectId).toBeNull();

    // Mapped cement should sort BEFORE unmapped steel when vendorId=VND_1 is passed
    prismaMock.material.findMany.mockResolvedValueOnce([
      {
        id: MAT_STL,
        projectId: null,
        code: 'MAT-002',
        name: 'TMT Steel',
        category: 'Steel',
        unit: 'KG',
        standardRate: 60,
        defaultGstRate: 18,
        reorderLevel: 50,
        isActive: true,
        defaultWarehouseId: WH_MAIN,
        vendorMappings: [],
        stockLedger: [],
      },
      {
        id: MAT_CEM,
        projectId: null,
        code: 'MAT-001',
        name: 'OPC Cement',
        category: 'Cement',
        unit: 'BAG',
        standardRate: 400,
        defaultGstRate: 18,
        reorderLevel: 50,
        isActive: true,
        defaultWarehouseId: WH_MAIN,
        vendorMappings: [
          {
            id: 'map-1',
            vendorId: VND_1,
            vendorMaterialCode: 'ABC-CEM',
            preferredRate: 395,
            leadTimeDays: 2,
            minOrderQty: 50,
            isPreferred: true,
            vendor: { id: VND_1, vendorCode: 'SUP-01', name: 'ABC Traders', gstNumber: '33AAACA1111A1Z5', isActive: true },
          },
        ],
        stockLedger: [],
      },
    ]);

    const projBRes = await request(app)
      .get(`/api/inventory/masters/materials?projectId=${PROJ_B}&vendorId=${VND_1}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(projBRes.status).toBe(200);
    expect(projBRes.body.data[0].code).toBe('MAT-001');
    expect(projBRes.body.data[0].suppliedBySelectedVendor).toBe(true);
    expect(projBRes.body.data[0].mappedVendors[0].preferredRate).toBe(395);
    expect(projBRes.body.data[1].suppliedBySelectedVendor).toBe(false);
  });

  it('Scenario 2 & 10: Global Supplier works in Expenses while Deactivated Supplier is blocked cleanly', async () => {
    mockUser('adm-1', UserRole.ADMIN);
    const adminToken = tokenFor('adm-1', UserRole.ADMIN);

    prismaMock.vendor.findFirst.mockResolvedValueOnce({
      id: VND_1,
      projectId: null,
      name: 'ABC Traders',
      isActive: true,
    });
    prismaMock.projectExpense.create.mockResolvedValueOnce({
      id: 'exp-1',
      projectId: PROJ_A,
      vendorId: VND_1,
      amount: 12000,
    });

    const expRes = await request(app)
      .post(`/api/expenses/projects/${PROJ_A}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        expenseType: 'MATERIAL',
        category: 'Cement Cash Purchase',
        vendorId: VND_1,
        amount: 12000,
        expenseDate: '2026-12-20',
      });
    expect(expRes.status).toBe(201);

    // Deactivated supplier returns 400 (not found in active scope)
    prismaMock.vendor.findFirst.mockResolvedValueOnce(null);
    const deactivatedExp = await request(app)
      .post(`/api/expenses/projects/${PROJ_A}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        expenseType: 'MATERIAL',
        category: 'Cement Cash Purchase',
        vendorId: VND_1,
        amount: 5000,
        expenseDate: '2026-12-20',
      });
    expect(deactivatedExp.status).toBe(400);
    expect(deactivatedExp.body.error).toMatch(/vendor does not belong/i);
  });

  it('Scenarios 4, 5, 6 & 7: Purchase 100 -> Allocate 30 (70 rem) -> Issue 20 -> Return 5 usable -> Per-Warehouse Stock', () => {
    const ledger: any[] = [
      // Received 100 into WH_MAIN (central pool, projectId: null)
      {
        projectId: null,
        warehouseId: WH_MAIN,
        movementType: StockMovementType.GRN_RECEIPT,
        quantityDelta: 100,
        unitRate: 400,
        totalCost: 40000,
        isReversed: false,
      },
      // Allocated 30 from WH_MAIN Pool -> Project A
      {
        projectId: PROJ_A,
        fromProjectId: null,
        toProjectId: PROJ_A,
        warehouseId: WH_MAIN,
        movementType: StockMovementType.ALLOCATE,
        quantityDelta: 30,
        unitRate: 400,
        totalCost: 12000,
        isReversed: false,
      },
      // Site confirms physical receipt of those 30 bags
      {
        projectId: PROJ_A,
        movementType: StockMovementType.SITE_RECEIPT,
        quantityDelta: 30,
        unitRate: 400,
        totalCost: 12000,
        isReversed: false,
      },
      // Issued / Consumed 20 on Project A
      {
        projectId: PROJ_A,
        movementType: StockMovementType.SITE_ISSUE,
        quantityDelta: -20,
        unitRate: 400,
        totalCost: 8000,
        isReversed: false,
      },
      // Returned 5 usable bags back to WH_MAIN Pool
      {
        projectId: PROJ_A,
        fromProjectId: PROJ_A,
        toProjectId: null,
        destinationWarehouseId: WH_MAIN,
        movementType: StockMovementType.RETURN,
        quantityDelta: 5,
        unitRate: 400,
        totalCost: 2000,
        condition: 'GOOD',
        isReversed: false,
      },
    ];

    const pool = computeCompanyPoolSummary(ledger);
    expect(pool.companyPurchasedQty).toBe(100);
    expect(pool.totalAllocatedOutQty).toBe(30);
    expect(pool.returnedToCompanyQty).toBe(5);
    expect(pool.companyRemainingQty).toBe(75);

    const projSummary = computeProjectPoolMaterialSummary(ledger, PROJ_A);
    expect(projSummary.allocatedQty).toBe(30);
    expect(projSummary.consumedQty).toBe(20);
    expect(projSummary.returnedQty).toBe(5);
    expect(projSummary.remainingQty).toBe(5);

    // Warehouse-specific balance isolates WH_MAIN (75) vs WH_BR (0)
    expect(computeWarehouseStock(ledger, WH_MAIN, WH_MAIN)).toBe(75);
    expect(computeWarehouseStock(ledger, WH_BR, WH_MAIN)).toBe(0);
  });

  it('Scenario 8: Machinery IN -> Assign to Project -> Block Double Allocation -> Return with Final Meter', async () => {
    mockUser('adm-1', UserRole.ADMIN);
    const adminToken = tokenFor('adm-1', UserRole.ADMIN);

    prismaMock.equipment.findUnique.mockResolvedValueOnce({
      id: EQ_1,
      assetCode: 'JCB-01',
      name: 'JCB 3DX Backhoe',
      projectId: null,
      status: EquipmentStatus.ACTIVE,
      currentMeterHours: 500,
      isActive: true,
      assignments: [],
    });
    prismaMock.equipmentAssignment.findMany.mockResolvedValueOnce([]);
    prismaMock.equipmentAssignment.create.mockResolvedValueOnce({ id: 'assign-1', projectId: PROJ_A, status: 'ACTIVE' });
    prismaMock.equipment.update.mockResolvedValueOnce({ id: EQ_1, status: EquipmentStatus.ALLOCATED });

    const allocRes = await request(app)
      .post(`/api/pool/equipment/${EQ_1}/allocate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        projectId: PROJ_A,
        assignedFrom: '2026-12-20',
        startMeterReading: 500,
        operatorName: 'Murugan',
      });
    expect(allocRes.status).toBe(201);

    // Double allocation blocked because asset is already ALLOCATED during overlapping dates
    prismaMock.equipment.findUnique.mockResolvedValueOnce({
      id: EQ_1,
      assetCode: 'JCB-01',
      projectId: null,
      status: EquipmentStatus.ALLOCATED,
      isActive: true,
      assignments: [{ assignedFrom: new Date('2026-12-20'), assignedTo: null, status: 'ACTIVE' }],
    });
    const doubleAlloc = await request(app)
      .post(`/api/pool/equipment/${EQ_1}/allocate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ projectId: PROJ_B, assignedFrom: '2026-12-21' });
    expect(doubleAlloc.status).toBe(409);

    // Clean Return updates status to ACTIVE and meter to 528
    prismaMock.equipment.findUnique.mockResolvedValueOnce({
      id: EQ_1,
      assetCode: 'JCB-01',
      projectId: null,
      hourlyRate: 1500,
      currentMeterHours: 500,
      serviceIntervalHours: 250,
      currentWarehouseId: WH_MAIN,
      assignments: [{ id: 'assign-1', projectId: PROJ_A, startMeterReading: 500, sourceWarehouseId: WH_MAIN, status: 'ACTIVE' }],
    });
    prismaMock.equipmentAssignment.update.mockResolvedValueOnce({ id: 'assign-1', status: 'RELEASED' });
    prismaMock.equipment.update.mockResolvedValueOnce({ id: EQ_1, status: EquipmentStatus.ACTIVE, currentMeterHours: 528 });
    prismaMock.equipmentLog.create.mockResolvedValueOnce({ id: 'el-1' });

    const returnRes = await request(app)
      .post(`/api/pool/equipment/${EQ_1}/return`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        returnDate: '2026-12-22',
        endMeterReading: 528,
        operatingHours: 28,
        returnCondition: 'GOOD',
        damaged: false,
      });
    expect(returnRes.status).toBe(200);
    expect(prismaMock.equipment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: EquipmentStatus.ACTIVE, currentMeterHours: 528 }),
      })
    );
  });

  it('Scenario 9: Manpower Supplier appears cleanly in Manpower module suppliers endpoint', async () => {
    mockUser('pm-1', UserRole.PROJECT_MANAGER);
    const pmToken = tokenFor('pm-1', UserRole.PROJECT_MANAGER);

    prismaMock.vendor.findMany.mockResolvedValueOnce([
      {
        id: VND_MP,
        vendorCode: 'SUP-MP-01',
        name: 'Kaveri Civil Gang Contractors',
        supplierType: 'MANPOWER_SUPPLIER',
        manpowerCategory: 'Masonry & Shuttering',
        workerSkillLevel: 'SKILLED',
        availableWorkforce: 25,
        dailyRate: 950,
        isActive: true,
      },
    ]);

    const mpRes = await request(app)
      .get(`/api/manpower/projects/${PROJ_A}/suppliers`)
      .set('Authorization', `Bearer ${pmToken}`);
    expect(mpRes.status).toBe(200);
    expect(mpRes.body.data).toHaveLength(1);
    expect(mpRes.body.data[0].name).toBe('Kaveri Civil Gang Contractors');
    expect(mpRes.body.data[0].dailyRate).toBe(950);
  });

  it('Scenario 11 (RBAC & Approval Workflow): Blocks SITE_ENGINEER from PR approval & enforces APPROVED PR before PO', async () => {
    mockUser('eng-1', UserRole.SITE_ENGINEER);
    const engToken = tokenFor('eng-1', UserRole.SITE_ENGINEER);

    // Site Engineer CAN raise PR
    prismaMock.material.findMany.mockResolvedValueOnce([{ id: MAT_CEM }]);
    prismaMock.purchaseRequisition.create.mockResolvedValueOnce({
      id: REQ_1,
      reqNumber: 'REQ-101',
      status: RequisitionStatus.PENDING,
      requestedById: 'eng-1',
    });
    const raiseRes = await request(app)
      .post(`/api/inventory/projects/${PROJ_A}/requisitions`)
      .set('Authorization', `Bearer ${engToken}`)
      .send({
        reqNumber: 'REQ-101',
        items: [{ materialId: MAT_CEM, quantity: 100 }],
      });
    expect(raiseRes.status).toBe(201);

    // Site Engineer CANNOT approve PR
    const approveDenied = await request(app)
      .patch(`/api/inventory/projects/${PROJ_A}/requisitions/${REQ_1}/status`)
      .set('Authorization', `Bearer ${engToken}`)
      .send({ status: 'APPROVED' });
    expect(approveDenied.status).toBe(403);

    // Manager CANNOT issue PO from a PENDING (unapproved) PR
    mockUser('pm-1', UserRole.PROJECT_MANAGER);
    const pmToken = tokenFor('pm-1', UserRole.PROJECT_MANAGER);
    prismaMock.vendor.findFirst.mockResolvedValueOnce({ id: VND_1 });
    prismaMock.material.findMany.mockResolvedValueOnce([{ id: MAT_CEM, code: 'MAT-001', name: 'OPC Cement', unit: 'BAG' }]);
    prismaMock.purchaseOrder.findFirst.mockResolvedValueOnce(null);
    prismaMock.purchaseRequisition.findFirst.mockResolvedValueOnce({
      id: REQ_1,
      reqNumber: 'REQ-101',
      status: RequisitionStatus.PENDING,
    });
    const unapprovedPo = await request(app)
      .post(`/api/inventory/projects/${PROJ_A}/purchase-orders`)
      .set('Authorization', `Bearer ${pmToken}`)
      .send({
        poNumber: 'PO-2026-099',
        vendorId: VND_1,
        requisitionId: REQ_1,
        orderDate: '2026-12-20',
        items: [{ materialId: MAT_CEM, orderedQty: 50, unitRate: 400 }],
      });
    expect(unapprovedPo.status).toBe(400);
    expect(unapprovedPo.body.error).toMatch(/APPROVED before generating a PO/i);
  });
});
