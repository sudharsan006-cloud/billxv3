import { Router } from 'express';
import { z } from 'zod';
import { Prisma, PurchaseOrderStatus, RequisitionStatus, StockMovementType, UserRole } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { HttpError, lockRowForUpdate, runLockedTransaction } from '../../config/dbLocks';
import { authenticate } from '../../middleware/authenticate';
import { authorize, authorizeAny, userHasProjectAccess } from '../../middleware/rbac';
import { validateBoqItemsInProject } from '../../middleware/projectScopeValidation';
import { recordAuditLog } from '../../middleware/audit';
import { validate } from '../../middleware/validate';
import { PERMISSIONS } from '../auth/permissions';
import {
  computeCompanyPoolSummary,
  computeProjectPoolMaterialSummary,
  computeStockSummary,
  computeTaxBreakdown,
  determineGrnQualityStatus,
  normalizeLedgerDelta,
} from '../inventory/inventoryLedger';
import { canViewInventoryValuation, isStorekeeperFinancialRedacted } from '../inventory/inventoryPermissions';
import { computeCompanyEquipmentSummary, isServiceDue } from '../fleet/fleetMetrics';
import poolEquipmentRoutes from './poolEquipment.routes';
import poolProcurementRoutes from './poolProcurement.routes';

const router = Router();

const companyMaterialSchema = z.object({
  code: z.string().min(1).max(50),
  name: z.string().min(2).max(200),
  nameTa: z.string().max(200).optional().nullable(),
  category: z.string().min(1).max(80),
  description: z.string().max(600).optional().nullable(),
  aliases: z.string().max(300).optional().nullable(),
  unit: z.string().min(1).max(20),
  standardRate: z.coerce.number().min(0).default(0),
  defaultGstRate: z.coerce.number().min(0).max(100).default(18),
  gstSlabId: z.string().uuid().optional().nullable(),
  hsnCode: z.string().max(20).optional().nullable(),
  defaultWarehouseId: z.string().uuid().optional().nullable(),
  reorderLevel: z.coerce.number().min(0).default(0),
  openingStock: z.coerce.number().min(0).default(0),
  locationId: z.string().uuid().optional().nullable(),
  batchNo: z.string().max(80).optional().nullable(),
});

const companyReceiptSchema = z.object({
  materialId: z.string().uuid(),
  quantity: z.coerce.number().positive(),
  unitRate: z.coerce.number().min(0).optional(),
  locationId: z.string().uuid().optional().nullable(),
  batchNo: z.string().max(80).optional().nullable(),
  remarks: z.string().max(300).optional().nullable(),
});

const allocateMaterialSchema = z.object({
  materialId: z.string().uuid(),
  projectId: z.string().uuid(),
  quantity: z.coerce.number().positive(),
  unitRate: z.coerce.number().min(0).optional(),
  locationId: z.string().uuid().optional().nullable(),
  batchNo: z.string().max(80).optional().nullable(),
  remarks: z.string().max(300).optional().nullable(),
});

const bulkAllocateMaterialSchema = z.union([
  z.object({
    allocations: z.array(allocateMaterialSchema).min(1).max(100),
  }),
  z.object({
    projectId: z.string().uuid(),
    sourceWarehouseId: z.string().uuid().optional().nullable(),
    destinationWarehouseId: z.string().uuid().optional().nullable(),
    voucherNumber: z.string().max(60).optional().nullable(),
    remarks: z.string().max(400).optional().nullable(),
    items: z
      .array(
        z.object({
          materialId: z.string().uuid(),
          quantity: z.coerce.number().positive(),
          unitRate: z.coerce.number().min(0).optional(),
          boqItemId: z.string().uuid().optional().nullable(),
          remarks: z.string().max(300).optional().nullable(),
        })
      )
      .min(1),
  }),
]);

const transferMaterialSchema = z.union([
  z.object({
    transferType: z.enum([
      'WAREHOUSE_TO_WAREHOUSE',
      'WAREHOUSE_TO_PROJECT',
      'PROJECT_TO_WAREHOUSE',
      'PROJECT_TO_PROJECT',
    ]),
    materialId: z.string().uuid(),
    quantity: z.coerce.number().positive(),
    fromProjectId: z.string().uuid().optional().nullable(),
    toProjectId: z.string().uuid().optional().nullable(),
    sourceWarehouseId: z.string().uuid().optional().nullable(),
    destinationWarehouseId: z.string().uuid().optional().nullable(),
    voucherNumber: z.string().max(60).optional().nullable(),
    remarks: z.string().max(400).optional().nullable(),
  }),
  z.object({
    materialId: z.string().uuid(),
    fromProjectId: z.string().uuid().nullable().optional(),
    toProjectId: z.string().uuid().nullable().optional(),
    locationId: z.string().uuid().optional().nullable(),
    quantity: z.coerce.number().positive(),
    batchNo: z.string().max(80).optional().nullable(),
    reason: z.string().max(300).optional().nullable(),
  }),
]);

const materialsInSchema = z.object({
  receiptType: z.enum(['CENTRAL_WAREHOUSE', 'PROJECT_DIRECT']).default('CENTRAL_WAREHOUSE'),
  projectId: z.string().uuid().optional().nullable(),
  warehouseId: z.string().uuid().optional().nullable(),
  poId: z.string().uuid().optional().nullable(),
  vendorId: z.string().uuid(),
  grnNumber: z.string().min(2).max(60),
  receivedDate: z.string(),
  invoiceNumber: z.string().max(80).optional().nullable(),
  invoiceDate: z.string().optional().nullable(),
  vehicleNo: z.string().max(40).optional().nullable(),
  challanNo: z.string().max(60).optional().nullable(),
  taxMode: z.enum(['INTRA_STATE', 'INTER_STATE']).default('INTRA_STATE'),
  status: z.enum(['DRAFT', 'POSTED']).default('POSTED'),
  notes: z.string().max(500).optional().nullable(),
  items: z
    .array(
      z.object({
        materialId: z.string().uuid(),
        orderedQty: z.coerce.number().min(0).default(0),
        deliveredQty: z.coerce.number().positive(),
        acceptedQty: z.coerce.number().min(0),
        rejectedQty: z.coerce.number().min(0).default(0),
        unitRate: z.coerce.number().min(0),
        gstRate: z.coerce.number().min(0).max(100).default(0),
        batchNo: z.string().max(80).optional().nullable(),
        remarks: z.string().max(300).optional().nullable(),
      })
    )
    .min(1),
});

const poolReconcileSchema = z.object({
  materialId: z.string().uuid(),
  warehouseId: z.string().uuid().optional().nullable(),
  physicalCount: z.coerce.number().min(0),
  remarks: z.string().max(300).optional().nullable(),
});

const reverseTxSchema = z
  .object({
    reason: z.string().max(400).optional().nullable(),
  })
  .optional();

const createWorkerSchema = z.object({
  employeeCode: z.string().min(2).max(50),
  name: z.string().min(2).max(150),
  nameTa: z.string().max(150).optional().nullable(),
  skill: z.string().min(2).max(100),
  dailyWageRate: z.coerce.number().min(0),
  phone: z.string().max(20).optional().nullable(),
  vendorId: z.string().uuid().optional().nullable(),
});

const allocateWorkerSchema = z.object({
  projectId: z.string().uuid(),
  fromDate: z.string(),
  toDate: z.string().optional().nullable(),
  assignedTask: z.string().max(200).optional().nullable(),
});

function datesOverlap(aStart: Date, aEnd: Date | null, bStart: Date, bEnd: Date | null): boolean {
  const effectiveAEnd = aEnd ? aEnd.getTime() : Number.MAX_SAFE_INTEGER;
  const effectiveBEnd = bEnd ? bEnd.getTime() : Number.MAX_SAFE_INTEGER;
  return aStart.getTime() <= effectiveBEnd && bStart.getTime() <= effectiveAEnd;
}

// ============================================================
// COMPANY INVENTORY OVERVIEW DASHBOARD
// ============================================================

router.get('/dashboard', authenticate, authorize(PERMISSIONS.POOL_READ), async (req, res) => {
  const canSeeValuation = await canViewInventoryValuation(req.auth!.role);
  const financialRedacted = isStorekeeperFinancialRedacted(req.auth!.role, canSeeValuation);
  const now = new Date();
  const [materials, equipment, pendingReqs, openPos] = await Promise.all([
    prisma.material.findMany({
      where: { projectId: null },
      include: { stockLedger: true },
    }),
    prisma.equipment.findMany({
      where: { projectId: null },
      include: { assignments: { where: { status: 'ACTIVE' } } },
    }),
    prisma.purchaseRequisition.count({
      where: { status: { in: [RequisitionStatus.PENDING, RequisitionStatus.APPROVED] } },
    }),
    prisma.purchaseOrder.findMany({
      where: { status: { in: [PurchaseOrderStatus.ISSUED, PurchaseOrderStatus.PARTIAL_RECEIVED] } },
      select: { id: true, poNumber: true, expectedDate: true, totalAmount: true, project: { select: { code: true } } },
    }),
  ]);

  const equipmentSummary = computeCompanyEquipmentSummary(equipment);
  const byTypeMap = new Map<string, { assetType: string; total: number; assigned: number; available: number; maintenance: number; broken: number }>();
  const maintenanceDueAlerts: Array<{ id: string; assetCode: string; name: string; hoursRemaining: number }> = [];

  for (const eq of equipment) {
    const t = eq.assetType || 'MACHINERY';
    const row = byTypeMap.get(t) || { assetType: t, total: 0, assigned: 0, available: 0, maintenance: 0, broken: 0 };
    if (eq.status !== 'RETIRED') {
      row.total++;
      if (eq.status === 'MAINTENANCE') row.maintenance++;
      else if (eq.status === 'BROKEN') row.broken++;
      else if (eq.assignments.length > 0) row.assigned++;
      else if (eq.status === 'ACTIVE') row.available++;
    }
    byTypeMap.set(t, row);

    const sd = isServiceDue(Number(eq.currentMeterHours), Number(eq.nextServiceHours));
    if (sd.serviceDue) {
      maintenanceDueAlerts.push({
        id: eq.id,
        assetCode: eq.assetCode,
        name: eq.name,
        hoursRemaining: sd.hoursRemaining,
      });
    }
  }

  let totalStockValuation = 0;
  let totalRemainingUnits = 0;
  let lowStockCount = 0;
  for (const m of materials) {
    const sum = computeCompanyPoolSummary(m.stockLedger);
    totalRemainingUnits += sum.companyRemainingQty;
    const rate = sum.avgUnitRate || Number(m.standardRate);
    totalStockValuation += sum.companyRemainingQty * rate;
    if (sum.companyRemainingQty <= Number(m.reorderLevel)) lowStockCount++;
  }

  const latePoAlertsRaw = openPos.filter((po) => po.expectedDate && new Date(po.expectedDate) < now);
  const latePoAlerts = financialRedacted
    ? latePoAlertsRaw.map((po) => ({
        ...po,
        totalAmount: null,
      }))
    : latePoAlertsRaw;

  res.json({
    success: true,
    financialRedacted,
    data: {
      equipmentSummary,
      equipmentByType: Array.from(byTypeMap.values()),
      materialsSummary: {
        totalSkus: materials.length,
        totalRemainingUnits: Math.round(totalRemainingUnits * 1000) / 1000,
        totalStockValuation: financialRedacted ? null : Math.round(totalStockValuation * 100) / 100,
        lowStockCount,
      },
      pendingAllocationsCount: pendingReqs,
      openPoCount: openPos.length,
      latePoAlerts,
      maintenanceDueAlerts,
    },
  });
});

// ============================================================
// COMPANY MATERIAL POOL & PROJECT ALLOCATIONS
// ============================================================

router.get(
  '/materials',
  authenticate,
  authorizeAny(PERMISSIONS.POOL_READ, PERMISSIONS.INVENTORY_REQ_PO),
  async (req, res) => {
    const canViewVal = await canViewInventoryValuation(req.auth!.role);
    const redacted = isStorekeeperFinancialRedacted(req.auth!.role, canViewVal);
    const activeOnly = req.query.activeOnly === 'true';

    const materials = await prisma.material.findMany({
      where: { projectId: null, ...(activeOnly ? { isActive: true } : {}) },
      orderBy: { code: 'asc' },
      include: {
        defaultWarehouse: { select: { id: true, code: true, name: true } },
        stockLedger: {
          orderBy: { occurredAt: 'desc' },
          include: { location: { select: { id: true, code: true, name: true } } },
        },
      },
    });

    const data = materials.map((m) => {
      const poolSummary = computeCompanyPoolSummary(m.stockLedger);
      const rate = poolSummary.avgUnitRate || Number(m.standardRate);
      return {
        id: m.id,
        code: m.code,
        name: m.name,
        nameTa: m.nameTa,
        category: m.category,
        unit: m.unit,
        hsnCode: m.hsnCode,
        defaultGstRate: Number(m.defaultGstRate ?? 18),
        defaultWarehouse: m.defaultWarehouse ?? null,
        isActive: m.isActive ?? true,
        standardRate: redacted ? null : Number(m.standardRate),
        reorderLevel: Number(m.reorderLevel),
        ...poolSummary,
        avgUnitRate: redacted ? 0 : poolSummary.avgUnitRate,
        stockValue: redacted ? null : Math.round(poolSummary.companyRemainingQty * rate * 100) / 100,
        lowStock: poolSummary.companyRemainingQty <= Number(m.reorderLevel),
      };
    });

    res.json({ success: true, valuationRedacted: redacted, data });
  }
);

router.post(
  '/materials',
  authenticate,
  authorize(PERMISSIONS.POOL_MANAGE),
  validate({ body: companyMaterialSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof companyMaterialSchema>;
    const existing = await prisma.material.findFirst({
      where: { projectId: null, code: body.code.toUpperCase() },
    });
    if (existing) {
      res.status(409).json({ success: false, error: `Company material ${body.code} already exists.` });
      return;
    }

    const created = await prisma.$transaction(async (tx) => {
      const mat = await tx.material.create({
        data: {
          projectId: null,
          code: body.code.toUpperCase(),
          name: body.name,
          nameTa: body.nameTa || null,
          category: body.category,
          description: body.description || null,
          aliases: body.aliases || null,
          unit: body.unit,
          standardRate: body.standardRate,
          defaultGstRate: body.defaultGstRate,
          gstSlabId: body.gstSlabId || null,
          hsnCode: body.hsnCode || null,
          defaultWarehouseId: body.defaultWarehouseId || null,
          reorderLevel: body.reorderLevel,
          createdById: req.auth!.userId,
        },
      });

      if (body.openingStock > 0) {
        await tx.materialStockLedger.create({
          data: {
            projectId: null,
            locationId: body.locationId || null,
            materialId: mat.id,
            movementType: StockMovementType.OPENING,
            quantityDelta: body.openingStock,
            unitRate: body.standardRate,
            totalCost: Math.round(body.openingStock * body.standardRate * 100) / 100,
            batchNo: body.batchNo || null,
            referenceType: 'COMPANY_OPENING',
            remarks: 'Initial company warehouse stock',
            recordedById: req.auth!.userId,
          },
        });
      }
      return mat;
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'COMPANY_MATERIAL_CREATE',
      resourceType: 'Material',
      resourceId: created.id,
      status: 'SUCCESS',
      afterState: created,
      req,
    });

    res.status(201).json({ success: true, data: created });
  }
);

router.post(
  '/materials/receipt',
  authenticate,
  authorizeAny(PERMISSIONS.POOL_MANAGE, PERMISSIONS.INVENTORY_MANAGE, PERMISSIONS.INVENTORY_REQ_PO),
  validate({ body: companyReceiptSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof companyReceiptSchema>;

    const result = await runLockedTransaction(async (tx) => {
      await lockRowForUpdate(tx, 'Material', body.materialId);
      const material = await tx.material.findFirst({
        where: { id: body.materialId, projectId: null },
      });
      if (!material) {
        throw new HttpError(404, 'Company material not found.');
      }

      const unitRate = body.unitRate ?? Number(material.standardRate);
      const txRow = await tx.materialStockLedger.create({
        data: {
          projectId: null,
          locationId: body.locationId || null,
          materialId: material.id,
          movementType: StockMovementType.GRN_RECEIPT,
          quantityDelta: normalizeLedgerDelta(StockMovementType.GRN_RECEIPT, body.quantity),
          unitRate,
          totalCost: Math.round(body.quantity * unitRate * 100) / 100,
          batchNo: body.batchNo || null,
          referenceType: 'COMPANY_PURCHASE',
          remarks: body.remarks || 'Company warehouse purchase receipt',
          recordedById: req.auth!.userId,
        },
      });

      if (unitRate > 0) {
        await tx.materialRateHistory.create({
          data: {
            projectId: null,
            materialId: material.id,
            unitRate,
            effectiveDate: new Date(),
            sourceRef: 'COMPANY_RECEIPT',
          },
        });
      }

      return { material, txRow };
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'COMPANY_MATERIAL_RECEIPT',
      resourceType: 'MaterialStockLedger',
      resourceId: result.txRow.id,
      status: 'SUCCESS',
      req,
      metadata: { materialCode: result.material.code, quantity: body.quantity },
    });

    res.status(201).json({ success: true, data: result.txRow });
  }
);

async function performMaterialAllocation(
  tx: Parameters<Parameters<typeof runLockedTransaction>[0]>[0],
  body: z.infer<typeof allocateMaterialSchema>,
  userId: string
) {
  await lockRowForUpdate(tx, 'Material', body.materialId);
  const material = await tx.material.findFirst({
    where: { id: body.materialId, projectId: null },
    include: { stockLedger: true },
  });
  if (!material) {
    throw new HttpError(404, 'Company material not found.');
  }

  const companySummary = computeCompanyPoolSummary(material.stockLedger);
  if (body.quantity > companySummary.companyRemainingQty + 0.0001) {
    throw new HttpError(
      400,
      `Cannot allocate ${body.quantity} ${material.unit}: only ${companySummary.companyRemainingQty} ${material.unit} remaining in company pool.`
    );
  }

  const rate = body.unitRate ?? (companySummary.avgUnitRate || Number(material.standardRate));
  const txRow = await tx.materialStockLedger.create({
    data: {
      projectId: body.projectId,
      fromProjectId: null,
      toProjectId: body.projectId,
      locationId: body.locationId || null,
      materialId: material.id,
      movementType: StockMovementType.ALLOCATE,
      quantityDelta: normalizeLedgerDelta(StockMovementType.ALLOCATE, body.quantity),
      unitRate: rate,
      totalCost: Math.round(body.quantity * rate * 100) / 100,
      batchNo: body.batchNo || null,
      referenceType: 'POOL_ALLOCATE',
      remarks: body.remarks || 'Allocated from company pool to project',
      recordedById: userId,
    },
  });

  await tx.projectMaterialAllocation.create({
    data: {
      materialId: material.id,
      projectId: body.projectId,
      locationId: body.locationId || null,
      ledgerEntryId: txRow.id,
      allocatedQty: body.quantity,
      remarks: body.remarks || null,
      allocatedById: userId,
    },
  });

  return { material, txRow };
}

router.post(
  '/materials/allocate',
  authenticate,
  authorizeAny(PERMISSIONS.POOL_ALLOCATE, PERMISSIONS.INVENTORY_REQ_PO),
  validate({ body: allocateMaterialSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof allocateMaterialSchema>;
    const hasAccess = await userHasProjectAccess(req.auth!.userId, req.auth!.role, body.projectId);
    if (!hasAccess) {
      res.status(403).json({ success: false, error: 'Forbidden for target project.' });
      return;
    }

    const { material, txRow } = await runLockedTransaction((tx) =>
      performMaterialAllocation(tx, body, req.auth!.userId)
    );

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId: body.projectId,
      action: 'MATERIAL_POOL_ALLOCATE',
      resourceType: 'MaterialStockLedger',
      resourceId: txRow.id,
      status: 'SUCCESS',
      afterState: txRow,
      req,
      metadata: { materialCode: material.code, quantity: body.quantity },
    });

    res.status(201).json({ success: true, data: txRow });
  }
);

router.post(
  '/materials/bulk-allocate',
  authenticate,
  authorizeAny(PERMISSIONS.POOL_ALLOCATE, PERMISSIONS.INVENTORY_REQ_PO),
  validate({ body: bulkAllocateMaterialSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof bulkAllocateMaterialSchema>;

    if ('allocations' in body) {
      for (const item of body.allocations) {
        const hasAccess = await userHasProjectAccess(req.auth!.userId, req.auth!.role, item.projectId);
        if (!hasAccess) {
          res.status(403).json({ success: false, error: `Forbidden for project ${item.projectId}.` });
          return;
        }
      }

      const createdRows = await runLockedTransaction(async (tx) => {
        const results = [];
        for (const item of body.allocations) {
          const { txRow } = await performMaterialAllocation(tx, item, req.auth!.userId);
          results.push(txRow);
        }
        return results;
      });

      await recordAuditLog({
        actorId: req.auth!.userId,
        actorRole: req.auth!.role,
        action: 'MATERIAL_BULK_ALLOCATE',
        resourceType: 'MaterialStockLedger',
        status: 'SUCCESS',
        req,
        metadata: { count: createdRows.length },
      });

      res.status(201).json({ success: true, count: createdRows.length, data: createdRows });
      return;
    }

    if (!(await userHasProjectAccess(req.auth!.userId, req.auth!.role, body.projectId))) {
      res.status(403).json({ success: false, error: 'Forbidden for target project.' });
      return;
    }

    const boqCheck = await validateBoqItemsInProject(
      body.projectId,
      body.items.map((i) => i.boqItemId)
    );
    if (!boqCheck.valid) {
      res.status(400).json({ success: false, error: boqCheck.error });
      return;
    }

    let result;
    try {
      result = await prisma.$transaction(async (tx) => {
        const matIds = Array.from(new Set(body.items.map((i) => i.materialId)));
        const materials = await tx.material.findMany({
          where: { id: { in: matIds }, projectId: null, isActive: true },
          include: { stockLedger: true },
        });
        const matMap = new Map(materials.map((m) => [m.id, m]));
        if (matMap.size !== matIds.length) {
          throw new Error('VALIDATION_400:One or more selected materials are not in the central pool.');
        }

        const requestedTotals = new Map<string, number>();
        for (const row of body.items) {
          requestedTotals.set(row.materialId, (requestedTotals.get(row.materialId) || 0) + row.quantity);
        }
        for (const [matId, totalReq] of requestedTotals.entries()) {
          const mat = matMap.get(matId)!;
          const summary = computeCompanyPoolSummary(mat.stockLedger);
          if (totalReq > summary.companyRemainingQty + 0.0001) {
            throw new Error(
              `VALIDATION_400:Insufficient central stock for ${mat.name}: requested ${totalReq} ${mat.unit}, available ${summary.companyRemainingQty} ${mat.unit}.`
            );
          }
        }

        const createdRows = [];
        for (const row of body.items) {
          const mat = matMap.get(row.materialId)!;
          const summary = computeCompanyPoolSummary(mat.stockLedger);
          const rate = row.unitRate ?? (summary.avgUnitRate || Number(mat.standardRate));
          const txRow = await tx.materialStockLedger.create({
            data: {
              projectId: body.projectId,
              fromProjectId: null,
              toProjectId: body.projectId,
              warehouseId: body.sourceWarehouseId || mat.defaultWarehouseId || null,
              destinationWarehouseId: body.destinationWarehouseId || null,
              materialId: mat.id,
              boqItemId: row.boqItemId || null,
              movementType: StockMovementType.ALLOCATE,
              voucherNumber: body.voucherNumber || null,
              quantityDelta: normalizeLedgerDelta(StockMovementType.ALLOCATE, row.quantity),
              unitRate: rate,
              totalCost: Math.round(row.quantity * rate * 100) / 100,
              materialCodeSnapshot: mat.code,
              materialNameSnapshot: mat.name,
              unitSnapshot: mat.unit,
              referenceType: 'BULK_POOL_ALLOCATE',
              remarks: row.remarks || body.remarks || 'Bulk allocated from central warehouse',
              recordedById: req.auth!.userId,
            },
          });
          createdRows.push(txRow);
        }
        return createdRows;
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Bulk allocation failed.';
      if (msg.startsWith('VALIDATION_400:')) {
        res.status(400).json({ success: false, error: msg.slice('VALIDATION_400:'.length) });
        return;
      }
      throw err;
    }

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId: body.projectId,
      action: 'MATERIAL_BULK_ALLOCATE',
      resourceType: 'MaterialStockLedger',
      status: 'SUCCESS',
      req,
      metadata: { count: result.length, voucherNumber: body.voucherNumber || null },
    });

    res.status(201).json({ success: true, count: result.length, data: result });
  }
);

// Bulk Materials IN (Central Warehouse OR Direct-to-Project multi-line GRN receipt)
router.post(
  '/materials-in',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_GRN_ISSUE),
  validate({ body: materialsInSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof materialsInSchema>;
    const targetProjectId = body.receiptType === 'PROJECT_DIRECT' ? body.projectId || null : null;

    if (body.receiptType === 'CENTRAL_WAREHOUSE' && req.auth!.role === UserRole.SITE_ENGINEER) {
      res.status(403).json({
        success: false,
        error: 'Forbidden: Site Engineers cannot record Central Warehouse receipts.',
      });
      return;
    }
    if (body.receiptType === 'PROJECT_DIRECT' && !targetProjectId) {
      res.status(400).json({ success: false, error: 'Project is required for direct-to-project receipts.' });
      return;
    }
    if (targetProjectId && !(await userHasProjectAccess(req.auth!.userId, req.auth!.role, targetProjectId))) {
      res.status(403).json({ success: false, error: 'Forbidden for target project.' });
      return;
    }

    for (const item of body.items) {
      if (item.acceptedQty + item.rejectedQty > item.deliveredQty + 0.0001) {
        res.status(400).json({ success: false, error: 'Accepted + rejected quantity cannot exceed delivered quantity.' });
        return;
      }
    }

    const vendor = await prisma.vendor.findFirst({
      where: {
        id: body.vendorId,
        isActive: true,
        ...(targetProjectId ? { OR: [{ projectId: null }, { projectId: targetProjectId }] } : {}),
      },
    });
    if (!vendor) {
      res.status(404).json({ success: false, error: 'Vendor not found in authorized scope.' });
      return;
    }

    if (body.invoiceNumber) {
      const dupInv = await prisma.goodsReceiptNote.findFirst({
        where: {
          vendorId: vendor.id,
          invoiceNumber: body.invoiceNumber.trim(),
          status: { not: 'REVERSED' },
        },
      });
      if (dupInv) {
        res.status(409).json({
          success: false,
          error: `Duplicate invoice '${body.invoiceNumber}' already posted for ${vendor.name} (GRN ${dupInv.grnNumber}).`,
        });
        return;
      }
    }

    const dupGrn = await prisma.goodsReceiptNote.findFirst({
      where: { grnNumber: body.grnNumber.trim(), projectId: targetProjectId },
    });
    if (dupGrn) {
      res.status(409).json({ success: false, error: `GRN '${body.grnNumber}' already exists.` });
      return;
    }

    const matIds = Array.from(new Set(body.items.map((i) => i.materialId)));
    const mats = await prisma.material.findMany({
      where: {
        id: { in: matIds },
        isActive: true,
        ...(targetProjectId ? { OR: [{ projectId: null }, { projectId: targetProjectId }] } : { projectId: null }),
      },
    });
    const matMap = new Map(mats.map((m) => [m.id, m]));
    if (matMap.size !== matIds.length) {
      res.status(400).json({ success: false, error: 'One or more materials do not belong to the selected scope.' });
      return;
    }

    let linkedPo: Awaited<ReturnType<typeof prisma.purchaseOrder.findFirst>> & {
      items?: Array<{ materialId: string; orderedQty: any }>;
      grns?: Array<{ status: string; items: Array<{ materialId: string; acceptedQty: any }> }>;
    } | null = null;
    if (body.poId) {
      linkedPo = await prisma.purchaseOrder.findFirst({
        where: { id: body.poId, ...(targetProjectId ? { projectId: targetProjectId } : { projectId: null }) },
        include: {
          items: true,
          grns: { where: { status: { not: 'REVERSED' } }, include: { items: true } },
        },
      });
      if (!linkedPo) {
        res.status(404).json({ success: false, error: 'Referenced Purchase Order not found in scope.' });
        return;
      }
      if (linkedPo.status === PurchaseOrderStatus.CANCELLED || linkedPo.status === PurchaseOrderStatus.COMPLETED) {
        res.status(400).json({ success: false, error: `PO ${linkedPo.poNumber} is already ${linkedPo.status}.` });
        return;
      }
      if (linkedPo.vendorId !== vendor.id) {
        res.status(400).json({ success: false, error: 'PO vendor does not match selected GRN vendor.' });
        return;
      }
      const priorAccepted = new Map<string, number>();
      for (const g of linkedPo.grns || []) {
        for (const gi of g.items) {
          priorAccepted.set(gi.materialId, (priorAccepted.get(gi.materialId) || 0) + Number(gi.acceptedQty));
        }
      }
      for (const line of body.items) {
        const poItem = linkedPo.items?.find((pi) => pi.materialId === line.materialId);
        if (!poItem) {
          res.status(400).json({ success: false, error: 'GRN contains a material not listed on the referenced PO.' });
          return;
        }
        const totalAcceptedAfter = (priorAccepted.get(line.materialId) || 0) + line.acceptedQty;
        if (totalAcceptedAfter > Number(poItem.orderedQty) + 0.001) {
          res.status(400).json({
            success: false,
            error: `Over-receipt blocked: accepted (${totalAcceptedAfter}) exceeds PO ordered quantity (${Number(poItem.orderedQty)}).`,
          });
          return;
        }
      }
    }

    const lineCalcs = body.items.map((item) => {
      const m = matMap.get(item.materialId)!;
      const gstRate = item.gstRate ?? Number(m.defaultGstRate || 0);
      const tax = computeTaxBreakdown(item.acceptedQty, item.unitRate, gstRate, body.taxMode);
      return { item, material: m, gstRate, ...tax };
    });

    const sumTaxable = Math.round(lineCalcs.reduce((s, c) => s + c.taxableAmount, 0) * 100) / 100;
    const sumGst = Math.round(lineCalcs.reduce((s, c) => s + c.gstAmount, 0) * 100) / 100;
    const sumTotal = Math.round((sumTaxable + sumGst) * 100) / 100;

    const created = await prisma.$transaction(async (tx) => {
      const grn = await tx.goodsReceiptNote.create({
        data: {
          projectId: targetProjectId,
          warehouseId: body.warehouseId || null,
          poId: body.poId || null,
          vendorId: vendor.id,
          grnNumber: body.grnNumber.trim(),
          receiptType: body.receiptType,
          receivedDate: new Date(body.receivedDate),
          invoiceNumber: body.invoiceNumber?.trim() || null,
          invoiceDate: body.invoiceDate ? new Date(body.invoiceDate) : null,
          vehicleNo: body.vehicleNo || null,
          challanNo: body.challanNo || null,
          taxMode: body.taxMode,
          taxableAmount: sumTaxable,
          gstAmount: sumGst,
          totalAmount: sumTotal,
          status: body.status,
          verifiedById: req.auth!.userId,
          notes: body.notes || null,
          items: {
            create: lineCalcs.map(({ item, material, gstRate, taxableAmount, gstAmount, totalAmount }) => ({
              materialId: material.id,
              itemCodeSnapshot: material.code,
              descriptionSnapshot: material.name,
              unitSnapshot: material.unit,
              orderedQty: item.orderedQty,
              deliveredQty: item.deliveredQty,
              acceptedQty: item.acceptedQty,
              rejectedQty: item.rejectedQty,
              qualityStatus: determineGrnQualityStatus(item.deliveredQty, item.acceptedQty, item.rejectedQty),
              unitRate: item.unitRate,
              gstRate,
              taxableAmount,
              gstAmount,
              totalAmount,
              batchNo: item.batchNo || null,
              remarks: item.remarks || null,
            })),
          },
        },
        include: { items: true, vendor: { select: { id: true, name: true, gstNumber: true } }, warehouse: true },
      });

      if (body.status === 'POSTED') {
        for (const calc of lineCalcs) {
          if (calc.item.acceptedQty <= 0) continue;
          const isPoolMat = calc.material.projectId === null;
          await tx.materialStockLedger.create({
            data: {
              projectId: isPoolMat && body.receiptType === 'CENTRAL_WAREHOUSE' ? null : targetProjectId,
              warehouseId: body.warehouseId || calc.material.defaultWarehouseId || null,
              materialId: calc.material.id,
              movementType: StockMovementType.GRN_RECEIPT,
              voucherNumber: grn.grnNumber,
              invoiceNumber: grn.invoiceNumber,
              quantityDelta: calc.item.acceptedQty,
              unitRate: calc.item.unitRate,
              gstRate: calc.gstRate,
              taxableAmount: calc.taxableAmount,
              gstAmount: calc.gstAmount,
              totalCost: calc.taxableAmount,
              vendorId: vendor.id,
              materialCodeSnapshot: calc.material.code,
              materialNameSnapshot: calc.material.name,
              unitSnapshot: calc.material.unit,
              referenceType: 'GRN',
              referenceId: grn.id,
              recordedById: req.auth!.userId,
              remarks: `Materials IN (${body.receiptType}) — GRN ${grn.grnNumber}${grn.invoiceNumber ? ` / Inv ${grn.invoiceNumber}` : ''}`,
            },
          });

          if (calc.item.unitRate > 0) {
            await tx.materialRateHistory.create({
              data: {
                projectId: targetProjectId,
                materialId: calc.material.id,
                vendorId: vendor.id,
                unitRate: calc.item.unitRate,
                effectiveDate: new Date(body.receivedDate),
                sourceRef: grn.grnNumber,
              },
            });
          }
        }

        if (linkedPo) {
          const allGrns = await tx.goodsReceiptNote.findMany({
            where: { poId: linkedPo.id, status: 'POSTED' },
            include: { items: true },
          });
          const accMap = new Map<string, number>();
          let anyAccepted = false;
          for (const g of allGrns) {
            for (const gi of g.items) {
              const qty = Number(gi.acceptedQty);
              if (qty > 0) anyAccepted = true;
              accMap.set(gi.materialId, (accMap.get(gi.materialId) || 0) + qty);
            }
          }
          const poItems = await tx.purchaseOrderItem.findMany({ where: { poId: linkedPo.id } });
          const allFulfilled = poItems.every((pi) => (accMap.get(pi.materialId) || 0) >= Number(pi.orderedQty) - 0.001);
          if (anyAccepted) {
            await tx.purchaseOrder.update({
              where: { id: linkedPo.id },
              data: {
                status: allFulfilled ? PurchaseOrderStatus.COMPLETED : PurchaseOrderStatus.PARTIAL_RECEIVED,
              },
            });
          }
        }
      }

      return grn;
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId: targetProjectId,
      action: body.status === 'DRAFT' ? 'MATERIALS_IN_DRAFT' : 'MATERIALS_IN_POSTED',
      resourceType: 'GoodsReceiptNote',
      resourceId: created.id,
      status: 'SUCCESS',
      req,
    });

    res.status(201).json({ success: true, data: created });
  }
);

router.get(
  '/materials-in',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_READ),
  async (req, res) => {
    let scopedProjectFilter: any = {};
    if (req.auth!.role !== UserRole.ADMIN && req.auth!.role !== UserRole.STOREKEEPER) {
      const memberships = await prisma.projectMember.findMany({
        where: { userId: req.auth!.userId },
        select: { projectId: true },
      });
      const pids = memberships.map((m) => m.projectId);
      scopedProjectFilter = { OR: [{ projectId: null }, { projectId: { in: pids } }] };
    }

    const grns = await prisma.goodsReceiptNote.findMany({
      where: scopedProjectFilter,
      orderBy: { createdAt: 'desc' },
      take: 60,
      include: {
        vendor: { select: { id: true, name: true, gstNumber: true } },
        project: { select: { id: true, code: true, name: true } },
        warehouse: { select: { id: true, code: true, name: true } },
        items: {
          include: { material: { select: { id: true, code: true, name: true, unit: true } } },
        },
      },
    });

    const redact = isStorekeeperFinancialRedacted(
      req.auth!.role,
      await canViewInventoryValuation(req.auth!.role)
    );
    const data = redact
      ? grns.map((g) => ({
          ...g,
          taxableAmount: null,
          gstAmount: null,
          totalAmount: null,
          items: g.items.map((it) => ({
            ...it,
            unitRate: null,
            taxableAmount: null,
            gstAmount: null,
            totalAmount: null,
          })),
        }))
      : grns;

    res.json({ success: true, financialRedacted: redact, data });
  }
);

router.post(
  '/materials-in/:grnId/post',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_GRN_ISSUE),
  async (req, res) => {
    const grnId = req.params.grnId;
    const grn = await prisma.goodsReceiptNote.findUnique({
      where: { id: grnId },
      include: {
        items: {
          include: { material: true },
        },
      },
    });
    if (!grn) {
      res.status(404).json({ success: false, error: 'Materials IN receipt not found.' });
      return;
    }
    if (grn.projectId && !(await userHasProjectAccess(req.auth!.userId, req.auth!.role, grn.projectId))) {
      res.status(403).json({ success: false, error: 'Forbidden for target project receipt.' });
      return;
    }
    if (grn.receiptType === 'CENTRAL_WAREHOUSE' && req.auth!.role === UserRole.SITE_ENGINEER) {
      res.status(403).json({
        success: false,
        error: 'Forbidden: Site Engineers cannot post Central Warehouse receipts.',
      });
      return;
    }
    if (grn.status !== 'DRAFT') {
      res.status(400).json({ success: false, error: `Receipt ${grn.grnNumber} is already ${grn.status}.` });
      return;
    }

    if (grn.poId && prisma.purchaseOrder?.findUnique) {
      const linkedPo = await prisma.purchaseOrder.findUnique({
        where: { id: grn.poId },
        include: {
          items: true,
          grns: { where: { status: 'POSTED' }, include: { items: true } },
        },
      });
      if (linkedPo) {
        const priorAccepted = new Map<string, number>();
        for (const g of linkedPo.grns || []) {
          for (const gi of g.items) {
            priorAccepted.set(gi.materialId, (priorAccepted.get(gi.materialId) || 0) + Number(gi.acceptedQty));
          }
        }
        for (const item of grn.items) {
          const pi = linkedPo.items?.find((p) => p.materialId === item.materialId);
          if (pi) {
            const nextTotal = (priorAccepted.get(item.materialId) || 0) + Number(item.acceptedQty);
            if (nextTotal > Number(pi.orderedQty) + 0.001) {
              res.status(400).json({
                success: false,
                error: `Over-receipt blocked on draft post: total accepted (${nextTotal}) exceeds PO ordered (${Number(pi.orderedQty)}).`,
              });
              return;
            }
          }
        }
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      const postedGrn = await tx.goodsReceiptNote.update({
        where: { id: grn.id },
        data: { status: 'POSTED', verifiedById: req.auth!.userId },
      });

      for (const item of grn.items) {
        const acc = Number(item.acceptedQty);
        if (acc <= 0) continue;
        const rate = Number(item.unitRate);
        const mat = item.material;
        const isPoolMat = !grn.projectId && grn.receiptType === 'CENTRAL_WAREHOUSE';

        await tx.materialStockLedger.create({
          data: {
            projectId: isPoolMat ? null : grn.projectId,
            warehouseId: grn.warehouseId || mat?.defaultWarehouseId || null,
            materialId: item.materialId,
            movementType: StockMovementType.GRN_RECEIPT,
            voucherNumber: grn.grnNumber,
            invoiceNumber: grn.invoiceNumber,
            quantityDelta: acc,
            unitRate: rate,
            gstRate: Number(item.gstRate),
            taxableAmount: Number(item.taxableAmount),
            gstAmount: Number(item.gstAmount),
            totalCost: Number(item.taxableAmount),
            vendorId: grn.vendorId,
            materialCodeSnapshot: item.itemCodeSnapshot || mat?.code || '',
            materialNameSnapshot: item.descriptionSnapshot || mat?.name || '',
            unitSnapshot: item.unitSnapshot || mat?.unit || '',
            referenceType: 'GRN',
            referenceId: grn.id,
            recordedById: req.auth!.userId,
            remarks: `Materials IN (${grn.receiptType}) — GRN ${grn.grnNumber}`,
          },
        });

        if (rate > 0) {
          await tx.materialRateHistory.create({
            data: {
              projectId: grn.projectId,
              materialId: item.materialId,
              vendorId: grn.vendorId,
              unitRate: rate,
              effectiveDate: grn.receivedDate,
              sourceRef: grn.grnNumber,
            },
          });
        }
      }

      if (grn.poId) {
        const allGrns = await tx.goodsReceiptNote.findMany({
          where: { poId: grn.poId, status: 'POSTED' },
          include: { items: true },
        });
        const accMap = new Map<string, number>();
        let anyAccepted = false;
        for (const g of allGrns) {
          for (const gi of g.items) {
            const qty = Number(gi.acceptedQty);
            if (qty > 0) anyAccepted = true;
            accMap.set(gi.materialId, (accMap.get(gi.materialId) || 0) + qty);
          }
        }
        const poItems = await tx.purchaseOrderItem.findMany({ where: { poId: grn.poId } });
        const allFulfilled = poItems.every((pi) => (accMap.get(pi.materialId) || 0) >= Number(pi.orderedQty) - 0.001);
        if (anyAccepted) {
          await tx.purchaseOrder.update({
            where: { id: grn.poId },
            data: { status: allFulfilled ? PurchaseOrderStatus.COMPLETED : PurchaseOrderStatus.PARTIAL_RECEIVED },
          });
        }
      }

      return postedGrn;
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId: grn.projectId,
      action: 'MATERIALS_IN_DRAFT_POSTED',
      resourceType: 'GoodsReceiptNote',
      resourceId: grn.id,
      status: 'SUCCESS',
      req,
    });

    res.json({ success: true, data: updated });
  }
);

router.post(
  '/materials/transfer',
  authenticate,
  authorizeAny(PERMISSIONS.POOL_ALLOCATE, PERMISSIONS.INVENTORY_GRN_ISSUE),
  validate({ body: transferMaterialSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof transferMaterialSchema>;

    if ('transferType' in body) {
      if (
        (body.transferType === 'WAREHOUSE_TO_WAREHOUSE' || body.transferType === 'WAREHOUSE_TO_PROJECT') &&
        req.auth!.role === UserRole.SITE_ENGINEER
      ) {
        res.status(403).json({
          success: false,
          error: 'Forbidden: Site Engineers cannot initiate central warehouse stock transfers.',
        });
        return;
      }
      if (body.fromProjectId && !(await userHasProjectAccess(req.auth!.userId, req.auth!.role, body.fromProjectId))) {
        res.status(403).json({ success: false, error: 'Forbidden for source project.' });
        return;
      }
      if (body.toProjectId && !(await userHasProjectAccess(req.auth!.userId, req.auth!.role, body.toProjectId))) {
        res.status(403).json({ success: false, error: 'Forbidden for destination project.' });
        return;
      }

      const txRow = await runLockedTransaction(async (tx) => {
        await lockRowForUpdate(tx, 'Material', body.materialId);
        const material = await tx.material.findUnique({
          where: { id: body.materialId },
          include: { stockLedger: true },
        });
        if (!material) throw new HttpError(404, 'Material not found.');

        let sourceAvailable = 0;
        let rate = Number(material.standardRate);

        if (body.transferType === 'WAREHOUSE_TO_WAREHOUSE' || body.transferType === 'WAREHOUSE_TO_PROJECT') {
          if (material.projectId !== null) {
            throw new HttpError(400, 'Warehouse transfers require a company pool material.');
          }
          const poolSummary = computeCompanyPoolSummary(material.stockLedger);
          sourceAvailable = poolSummary.companyRemainingQty;
          rate = poolSummary.avgUnitRate || rate;
          if (body.transferType === 'WAREHOUSE_TO_PROJECT' && !body.toProjectId) {
            throw new HttpError(400, 'Destination project is required.');
          }
        } else {
          if (!body.fromProjectId) {
            throw new HttpError(400, 'Source project is required.');
          }
          const isPoolMat = material.projectId === null;
          const projEntries = material.stockLedger.filter(
            (e) => e.projectId === body.fromProjectId || e.toProjectId === body.fromProjectId || e.fromProjectId === body.fromProjectId
          );
          if (isPoolMat) {
            sourceAvailable = computeProjectPoolMaterialSummary(projEntries, body.fromProjectId).remainingQty;
            rate = computeCompanyPoolSummary(material.stockLedger).avgUnitRate || rate;
          } else {
            if (material.projectId !== body.fromProjectId) {
              throw new HttpError(400, 'Project-owned material does not belong to source project.');
            }
            const sum = computeStockSummary(projEntries);
            sourceAvailable = sum.currentStock;
            rate = sum.avgUnitRate || rate;
          }
          if (body.transferType === 'PROJECT_TO_PROJECT' && (!body.toProjectId || body.toProjectId === body.fromProjectId)) {
            throw new HttpError(400, 'Valid distinct destination project is required.');
          }
        }

        if (body.quantity > sourceAvailable + 0.0001) {
          throw new HttpError(
            400,
            `Insufficient stock to transfer: requested ${body.quantity} ${material.unit}, available ${sourceAvailable} ${material.unit}.`
          );
        }

        const totalCost = Math.round(body.quantity * rate * 100) / 100;
        if (body.transferType === 'WAREHOUSE_TO_PROJECT') {
          return tx.materialStockLedger.create({
            data: {
              projectId: body.toProjectId!,
              fromProjectId: null,
              toProjectId: body.toProjectId!,
              warehouseId: body.sourceWarehouseId || null,
              destinationWarehouseId: body.destinationWarehouseId || null,
              materialId: material.id,
              movementType: StockMovementType.ALLOCATE,
              voucherNumber: body.voucherNumber || null,
              quantityDelta: body.quantity,
              unitRate: rate,
              totalCost,
              materialCodeSnapshot: material.code,
              materialNameSnapshot: material.name,
              unitSnapshot: material.unit,
              referenceType: 'TRANSFER_WH_TO_PROJECT',
              remarks: body.remarks || 'Transferred from central warehouse to project',
              recordedById: req.auth!.userId,
            },
          });
        }
        if (body.transferType === 'PROJECT_TO_WAREHOUSE') {
          return tx.materialStockLedger.create({
            data: {
              projectId: body.fromProjectId!,
              fromProjectId: body.fromProjectId!,
              toProjectId: null,
              warehouseId: body.sourceWarehouseId || null,
              destinationWarehouseId: body.destinationWarehouseId || null,
              materialId: material.id,
              movementType: StockMovementType.RETURN,
              voucherNumber: body.voucherNumber || null,
              quantityDelta: body.quantity,
              unitRate: rate,
              totalCost,
              materialCodeSnapshot: material.code,
              materialNameSnapshot: material.name,
              unitSnapshot: material.unit,
              referenceType: 'TRANSFER_PROJECT_TO_WH',
              remarks: body.remarks || 'Returned/transferred from project to warehouse',
              recordedById: req.auth!.userId,
            },
          });
        }
        if (body.transferType === 'PROJECT_TO_PROJECT') {
          return tx.materialStockLedger.create({
            data: {
              projectId: body.toProjectId!,
              fromProjectId: body.fromProjectId!,
              toProjectId: body.toProjectId!,
              warehouseId: body.sourceWarehouseId || null,
              destinationWarehouseId: body.destinationWarehouseId || null,
              materialId: material.id,
              movementType: StockMovementType.TRANSFER,
              voucherNumber: body.voucherNumber || null,
              quantityDelta: body.quantity,
              unitRate: rate,
              totalCost,
              materialCodeSnapshot: material.code,
              materialNameSnapshot: material.name,
              unitSnapshot: material.unit,
              referenceType: 'TRANSFER_PROJECT_TO_PROJECT',
              remarks: body.remarks || 'Inter-project material transfer',
              recordedById: req.auth!.userId,
            },
          });
        }
        return tx.materialStockLedger.create({
          data: {
            projectId: null,
            warehouseId: body.sourceWarehouseId || null,
            destinationWarehouseId: body.destinationWarehouseId || null,
            materialId: material.id,
            movementType: StockMovementType.TRANSFER,
            voucherNumber: body.voucherNumber || null,
            quantityDelta: body.quantity,
            unitRate: rate,
            totalCost,
            materialCodeSnapshot: material.code,
            materialNameSnapshot: material.name,
            unitSnapshot: material.unit,
            referenceType: 'TRANSFER_WH_TO_WH',
            remarks: body.remarks || 'Inter-warehouse stock transfer',
            recordedById: req.auth!.userId,
          },
        });
      });

      await recordAuditLog({
        actorId: req.auth!.userId,
        actorRole: req.auth!.role,
        projectId: body.toProjectId || body.fromProjectId || null,
        action: `MATERIAL_${body.transferType}`,
        resourceType: 'MaterialStockLedger',
        resourceId: txRow.id,
        status: 'SUCCESS',
        req,
      });

      res.status(201).json({ success: true, data: txRow });
      return;
    }

    if (req.auth!.role === UserRole.SITE_ENGINEER && !body.fromProjectId) {
      res.status(403).json({
        success: false,
        error: 'Forbidden: Site Engineers cannot initiate central warehouse stock transfers.',
      });
      return;
    }

    if ((body.fromProjectId || null) === (body.toProjectId || null) && !body.locationId) {
      res.status(400).json({ success: false, error: 'Source and target project cannot be identical.' });
      return;
    }

    const txRow = await runLockedTransaction(async (tx) => {
      await lockRowForUpdate(tx, 'Material', body.materialId);
      const material = await tx.material.findFirst({
        where: { id: body.materialId, projectId: null },
        include: { stockLedger: true },
      });
      if (!material) throw new HttpError(404, 'Company material not found.');

      if (body.fromProjectId) {
        const srcSum = computeProjectPoolMaterialSummary(material.stockLedger, body.fromProjectId);
        if (body.quantity > srcSum.remainingQty + 0.0001) {
          throw new HttpError(
            400,
            `Insufficient stock in source project: available ${srcSum.remainingQty} ${material.unit}.`
          );
        }
      } else {
        const poolSum = computeCompanyPoolSummary(material.stockLedger);
        if (body.quantity > poolSum.companyRemainingQty + 0.0001) {
          throw new HttpError(
            400,
            `Insufficient stock in company pool: available ${poolSum.companyRemainingQty} ${material.unit}.`
          );
        }
      }

      const poolSum = computeCompanyPoolSummary(material.stockLedger);
      const rate = poolSum.avgUnitRate || Number(material.standardRate);

      return tx.materialStockLedger.create({
        data: {
          projectId: body.toProjectId ?? body.fromProjectId ?? null,
          fromProjectId: body.fromProjectId ?? null,
          toProjectId: body.toProjectId ?? null,
          locationId: body.locationId || null,
          materialId: material.id,
          movementType: StockMovementType.TRANSFER,
          quantityDelta: normalizeLedgerDelta(StockMovementType.TRANSFER, body.quantity),
          unitRate: rate,
          totalCost: Math.round(body.quantity * rate * 100) / 100,
          batchNo: body.batchNo || null,
          materialCodeSnapshot: material.code,
          materialNameSnapshot: material.name,
          unitSnapshot: material.unit,
          referenceType: 'POOL_TRANSFER',
          reason: body.reason || null,
          remarks: body.reason || 'Stock transfer',
          recordedById: req.auth!.userId,
        },
      });
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId: body.toProjectId || body.fromProjectId || null,
      action: 'MATERIAL_TRANSFER',
      resourceType: 'MaterialStockLedger',
      resourceId: txRow.id,
      status: 'SUCCESS',
      afterState: txRow,
      req,
    });

    res.status(201).json({ success: true, data: txRow });
  }
);

// Pool-level physical reconciliation (projectId: null)
router.post(
  '/materials/reconcile',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_GRN_ISSUE),
  validate({ body: poolReconcileSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof poolReconcileSchema>;
    if (req.auth!.role === UserRole.SITE_ENGINEER) {
      res.status(403).json({ success: false, error: 'Forbidden: Site Engineers cannot reconcile central stock.' });
      return;
    }
    const material = await prisma.material.findFirst({
      where: { id: body.materialId, projectId: null, isActive: true },
      include: { stockLedger: true },
    });
    if (!material) {
      res.status(404).json({ success: false, error: 'Company pool material not found.' });
      return;
    }

    const summary = computeCompanyPoolSummary(material.stockLedger);
    const variance = Math.round((body.physicalCount - summary.companyRemainingQty) * 1000) / 1000;
    const rate = summary.avgUnitRate || Number(material.standardRate);

    if (Math.abs(variance) < 0.001) {
      res.json({ success: true, message: 'Central book stock matches physical count.', variance: 0 });
      return;
    }

    const adj = await prisma.materialStockLedger.create({
      data: {
        projectId: null,
        warehouseId: body.warehouseId || material.defaultWarehouseId || null,
        materialId: material.id,
        movementType: StockMovementType.RECONCILIATION_ADJ,
        quantityDelta: variance,
        unitRate: rate,
        totalCost: Math.round(Math.abs(variance) * rate * 100) / 100,
        materialCodeSnapshot: material.code,
        materialNameSnapshot: material.name,
        unitSnapshot: material.unit,
        referenceType: 'POOL_RECONCILIATION',
        remarks:
          body.remarks ||
          `Central stock reconciled from ${summary.companyRemainingQty} to physical ${body.physicalCount}`,
        recordedById: req.auth!.userId,
      },
    });

    res.status(201).json({ success: true, variance, data: adj });
  }
);

router.get(
  '/materials/:materialId/history',
  authenticate,
  authorize(PERMISSIONS.POOL_READ),
  async (req, res) => {
    const material = await prisma.material.findFirst({
      where: { id: req.params.materialId, projectId: null },
      include: {
        stockLedger: {
          orderBy: { occurredAt: 'desc' },
          include: {
            project: { select: { id: true, code: true, name: true } },
            location: { select: { id: true, code: true, name: true } },
            warehouse: { select: { id: true, code: true, name: true } },
            boqItem: { select: { itemCode: true, description: true } },
          },
        },
        allocations: {
          orderBy: { allocatedAt: 'desc' },
          include: { project: { select: { id: true, code: true, name: true } } },
        },
      },
    });
    if (!material) {
      res.status(404).json({ success: false, error: 'Company material not found.' });
      return;
    }

    const canSeeValuation = await canViewInventoryValuation(req.auth!.role);
    const financialRedacted = isStorekeeperFinancialRedacted(req.auth!.role, canSeeValuation);
    const summary = computeCompanyPoolSummary(material.stockLedger);

    res.json({
      success: true,
      financialRedacted,
      data: {
        material: {
          id: material.id,
          code: material.code,
          name: material.name,
          nameTa: material.nameTa,
          category: material.category,
          unit: material.unit,
          standardRate: financialRedacted ? null : Number(material.standardRate),
          reorderLevel: Number(material.reorderLevel),
        },
        summary: financialRedacted ? { ...summary, avgUnitRate: null } : summary,
        allocations: material.allocations,
        ledger: financialRedacted
          ? material.stockLedger.map((r) => ({
              ...r,
              unitRate: null,
              taxableAmount: null,
              gstAmount: null,
              totalCost: null,
            }))
          : material.stockLedger,
      },
    });
  }
);

// Undo / Reverse an inventory ledger transaction immutably (Test I)
router.post(
  '/transactions/:txId/reverse',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_REVERSE),
  validate({ body: reverseTxSchema }),
  async (req, res) => {
    const txId = req.params.txId;
    const reason = (req.body as { reason?: string | null } | undefined)?.reason || null;

    const { orig, reversal } = await runLockedTransaction(async (tx) => {
      const found = await tx.materialStockLedger.findUnique({ where: { id: txId } });
      if (!found) throw new HttpError(404, 'Ledger transaction not found.');

      if (found.projectId) {
        const hasAccess = await userHasProjectAccess(req.auth!.userId, req.auth!.role, found.projectId);
        if (!hasAccess) {
          throw new HttpError(403, 'Forbidden for target project transaction.');
        }
      } else if (req.auth!.role === UserRole.SITE_ENGINEER) {
        throw new HttpError(403, 'Site Engineers cannot reverse central warehouse transactions.');
      }
      if (found.isReversed || found.movementType === StockMovementType.REVERSAL) {
        throw new HttpError(400, 'Transaction is already reversed.');
      }

      await lockRowForUpdate(tx, 'Material', found.materialId);

      const existingEntries = await tx.materialStockLedger.findMany({
        where: { materialId: found.materialId },
      });
      if (Array.isArray(existingEntries) && existingEntries.length > 0) {
        const simulated = existingEntries.map((e) =>
          e.id === found.id ? { ...e, isReversed: true } : e
        );
        const poolAfter = computeCompanyPoolSummary(simulated);
        if (poolAfter.companyRemainingQty < -0.001) {
          throw new HttpError(
            400,
            'Cannot reverse transaction: downstream allocations would leave company pool negative.'
          );
        }
        if (found.projectId) {
          const projAfter = computeProjectPoolMaterialSummary(simulated, found.projectId);
          if (projAfter.remainingQty < -0.001) {
            throw new HttpError(
              400,
              'Cannot reverse transaction: downstream consumption would leave project balance negative.'
            );
          }
        }
      }

      await tx.materialStockLedger.update({
        where: { id: found.id },
        data: { isReversed: true },
      });

      const rev = await tx.materialStockLedger.create({
        data: {
          projectId: found.projectId,
          fromProjectId: found.fromProjectId,
          toProjectId: found.toProjectId,
          locationId: found.locationId,
          warehouseId: found.warehouseId,
          destinationWarehouseId: found.destinationWarehouseId,
          materialId: found.materialId,
          boqItemId: found.boqItemId,
          movementType: StockMovementType.REVERSAL,
          quantityDelta: Math.round(-Number(found.quantityDelta) * 1000) / 1000,
          unitRate: Number(found.unitRate),
          totalCost: Math.round(-Number(found.totalCost) * 100) / 100,
          batchNo: found.batchNo,
          materialCodeSnapshot: found.materialCodeSnapshot,
          materialNameSnapshot: found.materialNameSnapshot,
          unitSnapshot: found.unitSnapshot,
          referenceType: found.movementType,
          reversedTransactionId: found.id,
          reason,
          remarks: reason
            ? `Reversal of ${found.movementType}: ${reason}`
            : `Undo / Reversal of ${found.movementType} (${found.id})`,
          recordedById: req.auth!.userId,
        },
      });

      if (
        (found.referenceType === 'GRN' || found.referenceType === 'COMPANY_GRN') &&
        found.referenceId &&
        tx.goodsReceiptNote
      ) {
        const grn = await tx.goodsReceiptNote.findUnique({ where: { id: found.referenceId } });
        if (grn) {
          const activeFromSameGrn = await tx.materialStockLedger.count({
            where: {
              referenceType: { in: ['GRN', 'COMPANY_GRN'] },
              referenceId: grn.id,
              isReversed: false,
              id: { not: found.id },
            },
          });
          if (activeFromSameGrn === 0) {
            await tx.goodsReceiptNote.update({
              where: { id: grn.id },
              data: { status: 'REVERSED' },
            });
          }
          if (grn.poId) {
            const activeGrns = await tx.goodsReceiptNote.findMany({
              where: { poId: grn.poId, status: 'POSTED' },
              include: { items: true },
            });
            const poItems = await tx.purchaseOrderItem.findMany({ where: { poId: grn.poId } });
            const accMap = new Map<string, number>();
            let totalAccepted = 0;
            for (const g of activeGrns) {
              for (const gi of g.items) {
                const q = Number(gi.acceptedQty);
                totalAccepted += q;
                accMap.set(gi.materialId, (accMap.get(gi.materialId) || 0) + q);
              }
            }
            const allDone =
              totalAccepted > 0 &&
              poItems.every((pi) => (accMap.get(pi.materialId) || 0) >= Number(pi.orderedQty) - 0.001);
            await tx.purchaseOrder.update({
              where: { id: grn.poId },
              data: {
                status:
                  totalAccepted <= 0
                    ? PurchaseOrderStatus.ISSUED
                    : allDone
                    ? PurchaseOrderStatus.COMPLETED
                    : PurchaseOrderStatus.PARTIAL_RECEIVED,
              },
            });
          }
        }
      }

      return { orig: found, reversal: rev };
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId: orig.projectId,
      action: 'STOCK_TRANSACTION_REVERSE',
      resourceType: 'MaterialStockLedger',
      resourceId: reversal.id,
      status: 'SUCCESS',
      req,
      beforeState: orig,
      afterState: reversal,
      metadata: { reason },
    });

    res.status(201).json({ success: true, data: reversal });
  }
);

router.get(
  '/transactions',
  authenticate,
  authorize(PERMISSIONS.POOL_READ),
  async (req, res) => {
    const projectId = typeof req.query.projectId === 'string' && req.query.projectId ? req.query.projectId : undefined;
    const materialId = typeof req.query.materialId === 'string' && req.query.materialId ? req.query.materialId : undefined;
    const warehouseId = typeof req.query.warehouseId === 'string' && req.query.warehouseId ? req.query.warehouseId : undefined;
    const movementType = typeof req.query.movementType === 'string' && req.query.movementType ? req.query.movementType : undefined;
    const dateFrom = typeof req.query.dateFrom === 'string' && req.query.dateFrom ? new Date(`${req.query.dateFrom}T00:00:00.000Z`) : undefined;
    const dateTo = typeof req.query.dateTo === 'string' && req.query.dateTo ? new Date(`${req.query.dateTo}T23:59:59.999Z`) : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';

    if (projectId && !(await userHasProjectAccess(req.auth!.userId, req.auth!.role, projectId))) {
      res.status(403).json({ success: false, error: 'Forbidden' });
      return;
    }

    const canViewVal = await canViewInventoryValuation(req.auth!.role);
    const redacted = isStorekeeperFinancialRedacted(req.auth!.role, canViewVal);

    const andConditions: Prisma.MaterialStockLedgerWhereInput[] = [];
    if (projectId) {
      andConditions.push({
        OR: [{ projectId }, { toProjectId: projectId }, { fromProjectId: projectId }],
      });
    }
    if (warehouseId) {
      andConditions.push({
        OR: [{ warehouseId }, { destinationWarehouseId: warehouseId }],
      });
    }
    if (q) {
      andConditions.push({
        OR: [
          { remarks: { contains: q, mode: 'insensitive' } },
          { voucherNumber: { contains: q, mode: 'insensitive' } },
          { material: { name: { contains: q, mode: 'insensitive' } } },
          { material: { code: { contains: q, mode: 'insensitive' } } },
        ],
      });
    }

    const rows = await prisma.materialStockLedger.findMany({
      where: {
        ...(andConditions.length > 0 ? { AND: andConditions } : {}),
        ...(materialId ? { materialId } : {}),
        ...(movementType ? { movementType: movementType as StockMovementType } : {}),
        ...(dateFrom || dateTo
          ? { occurredAt: { ...(dateFrom ? { gte: dateFrom } : {}), ...(dateTo ? { lte: dateTo } : {}) } }
          : {}),
      },
      orderBy: { occurredAt: 'desc' },
      take: 250,
      include: {
        material: { select: { code: true, name: true, unit: true } },
        project: { select: { code: true, name: true } },
        location: { select: { code: true, name: true } },
        warehouse: { select: { code: true, name: true } },
        destinationWarehouse: { select: { code: true, name: true } },
      },
    });

    res.json({
      success: true,
      valuationRedacted: redacted,
      data: redacted
        ? rows.map((r) => ({ ...r, unitRate: null, totalCost: null, taxableAmount: null, gstAmount: null }))
        : rows,
    });
  }
);

// Helper endpoint returning project-level view of pool allocations + direct stock (Test B)
router.get(
  '/projects/:projectId/materials-summary',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_READ),
  async (req, res) => {
    const projectId = req.params.projectId;
    const hasAccess = await userHasProjectAccess(req.auth!.userId, req.auth!.role, projectId);
    if (!hasAccess) {
      res.status(403).json({ success: false, error: 'Forbidden for target project.' });
      return;
    }

    const materials = await prisma.material.findMany({
      where: {
        OR: [
          { projectId },
          {
            projectId: null,
            stockLedger: {
              some: {
                OR: [{ projectId }, { toProjectId: projectId }, { fromProjectId: projectId }],
              },
            },
          },
        ],
      },
      include: { stockLedger: true },
      orderBy: { code: 'asc' },
    });

    const data = materials.map((m) => ({
      id: m.id,
      code: m.code,
      name: m.name,
      nameTa: m.nameTa,
      unit: m.unit,
      isCompanyPool: m.projectId === null,
      ...computeProjectPoolMaterialSummary(m.stockLedger, projectId),
    }));

    res.json({ success: true, data });
  }
);

// ============================================================
// COMPANY-WIDE FLEET / EQUIPMENT POOL & PROCUREMENT SUB-ROUTERS
// ============================================================
router.use('/', poolEquipmentRoutes);
router.use('/', poolProcurementRoutes);

// ============================================================
// COMPANY MANPOWER WORKER POOL & ALLOCATIONS
// ============================================================

router.get(
  '/workers',
  authenticate,
  authorizeAny(PERMISSIONS.POOL_READ, PERMISSIONS.MANPOWER_READ),
  async (_req, res) => {
    const workers = await prisma.worker.findMany({
      orderBy: { employeeCode: 'asc' },
      include: {
        vendor: { select: { id: true, name: true, vendorType: true } },
        allocations: {
          where: { status: 'ACTIVE' },
          include: { project: { select: { id: true, code: true, name: true } } },
        },
      },
    });
    res.json({ success: true, data: workers });
  }
);

router.post(
  '/workers',
  authenticate,
  authorize(PERMISSIONS.POOL_MANAGE),
  validate({ body: createWorkerSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof createWorkerSchema>;
    const worker = await prisma.worker.create({
      data: {
        employeeCode: body.employeeCode.toUpperCase(),
        name: body.name,
        nameTa: body.nameTa || null,
        skill: body.skill,
        dailyWageRate: body.dailyWageRate,
        phone: body.phone || null,
        vendorId: body.vendorId || null,
        organizationId: req.auth!.organizationId,
      },
    });
    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'COMPANY_WORKER_CREATE',
      resourceType: 'Worker',
      resourceId: worker.id,
      status: 'SUCCESS',
      afterState: worker,
      req,
    });
    res.status(201).json({ success: true, data: worker });
  }
);

router.post(
  '/workers/:workerId/allocate',
  authenticate,
  authorize(PERMISSIONS.POOL_ALLOCATE),
  validate({ body: allocateWorkerSchema }),
  async (req, res) => {
    const workerId = req.params.workerId;
    const body = req.body as z.infer<typeof allocateWorkerSchema>;
    const hasAccess = await userHasProjectAccess(req.auth!.userId, req.auth!.role, body.projectId);
    if (!hasAccess) {
      res.status(403).json({ success: false, error: 'Forbidden for target project.' });
      return;
    }

    const reqFrom = new Date(body.fromDate);
    const reqTo = body.toDate ? new Date(body.toDate) : null;
    if (Number.isNaN(reqFrom.getTime()) || (reqTo && (Number.isNaN(reqTo.getTime()) || reqTo < reqFrom))) {
      res.status(400).json({ success: false, error: 'Invalid worker allocation date range.' });
      return;
    }

    const alloc = await runLockedTransaction(async (tx) => {
      await lockRowForUpdate(tx, 'Worker', workerId);
      const worker = await tx.worker.findUnique({
        where: { id: workerId },
        include: { allocations: { where: { status: 'ACTIVE' } } },
      });
      if (!worker) throw new HttpError(404, 'Worker not found.');

      const overlap = worker.allocations.find((a) =>
        datesOverlap(new Date(a.fromDate), a.toDate ? new Date(a.toDate) : null, reqFrom, reqTo)
      );
      if (overlap) {
        throw new HttpError(
          409,
          `Worker ${worker.employeeCode} is already allocated during overlapping dates.`
        );
      }

      await tx.worker.update({ where: { id: workerId }, data: { status: 'ASSIGNED' } });
      return tx.manpowerAllocation.create({
        data: {
          projectId: body.projectId,
          workerId,
          fromDate: reqFrom,
          toDate: reqTo,
          assignedTask: body.assignedTask || null,
          status: 'ACTIVE',
        },
      });
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId: body.projectId,
      action: 'WORKER_ALLOCATE',
      resourceType: 'ManpowerAllocation',
      resourceId: alloc.id,
      status: 'SUCCESS',
      afterState: alloc,
      req,
    });

    res.status(201).json({ success: true, data: alloc });
  }
);

router.post(
  '/workers/:workerId/release',
  authenticate,
  authorize(PERMISSIONS.MANPOWER_LOG),
  async (req, res) => {
    const workerId = req.params.workerId;
    const worker = await prisma.worker.findUnique({
      where: { id: workerId },
      include: { allocations: { where: { status: 'ACTIVE' } } },
    });
    if (!worker) {
      res.status(404).json({ success: false, error: 'Worker not found.' });
      return;
    }

    for (const a of worker.allocations) {
      const hasAccess = await userHasProjectAccess(req.auth!.userId, req.auth!.role, a.projectId);
      if (!hasAccess) {
        res.status(403).json({ success: false, error: 'Forbidden for allocated worker project.' });
        return;
      }
    }

    await prisma.$transaction(async (tx) => {
      await tx.manpowerAllocation.updateMany({
        where: { workerId, status: 'ACTIVE' },
        data: { status: 'COMPLETED', toDate: new Date() },
      });
      await tx.worker.update({
        where: { id: workerId },
        data: { status: 'AVAILABLE' },
      });
    });

    res.json({ success: true, message: `Worker ${worker.employeeCode} released to pool.` });
  }
);

export default router;
