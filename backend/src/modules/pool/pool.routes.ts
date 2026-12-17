import { Router } from 'express';
import { z } from 'zod';
import { PurchaseOrderStatus, RequisitionStatus, StockMovementType } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { HttpError, lockRowForUpdate, runLockedTransaction } from '../../config/dbLocks';
import { authenticate } from '../../middleware/authenticate';
import { authorize, userHasProjectAccess } from '../../middleware/rbac';
import { recordAuditLog } from '../../middleware/audit';
import { validate } from '../../middleware/validate';
import { PERMISSIONS } from '../auth/permissions';
import {
  computeCompanyPoolSummary,
  computeProjectPoolMaterialSummary,
  normalizeLedgerDelta,
} from '../inventory/inventoryLedger';
import { computeCompanyEquipmentSummary, isServiceDue } from '../fleet/fleetMetrics';
import poolEquipmentRoutes from './poolEquipment.routes';
import poolProcurementRoutes from './poolProcurement.routes';

const router = Router();

const companyMaterialSchema = z.object({
  code: z.string().min(1).max(50),
  name: z.string().min(2).max(200),
  nameTa: z.string().max(200).optional().nullable(),
  category: z.string().min(1).max(80),
  unit: z.string().min(1).max(20),
  standardRate: z.coerce.number().min(0).default(0),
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

const bulkAllocateMaterialSchema = z.object({
  allocations: z.array(allocateMaterialSchema).min(1).max(100),
});

const transferMaterialSchema = z.object({
  materialId: z.string().uuid(),
  fromProjectId: z.string().uuid().nullable().optional(),
  toProjectId: z.string().uuid().nullable().optional(),
  locationId: z.string().uuid().optional().nullable(),
  quantity: z.coerce.number().positive(),
  batchNo: z.string().max(80).optional().nullable(),
  reason: z.string().max(300).optional().nullable(),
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

router.get('/dashboard', authenticate, authorize(PERMISSIONS.POOL_READ), async (_req, res) => {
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

  const latePoAlerts = openPos.filter((po) => po.expectedDate && new Date(po.expectedDate) < now);

  res.json({
    success: true,
    data: {
      equipmentSummary,
      equipmentByType: Array.from(byTypeMap.values()),
      materialsSummary: {
        totalSkus: materials.length,
        totalRemainingUnits: Math.round(totalRemainingUnits * 1000) / 1000,
        totalStockValuation: Math.round(totalStockValuation * 100) / 100,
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

router.get('/materials', authenticate, authorize(PERMISSIONS.POOL_READ), async (_req, res) => {
  const materials = await prisma.material.findMany({
    where: { projectId: null },
    orderBy: { code: 'asc' },
    include: {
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
      standardRate: Number(m.standardRate),
      reorderLevel: Number(m.reorderLevel),
      ...poolSummary,
      stockValue: Math.round(poolSummary.companyRemainingQty * rate * 100) / 100,
      lowStock: poolSummary.companyRemainingQty <= Number(m.reorderLevel),
    };
  });

  res.json({ success: true, data });
});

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
          unit: body.unit,
          standardRate: body.standardRate,
          reorderLevel: body.reorderLevel,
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
  authorize(PERMISSIONS.POOL_MANAGE),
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
  authorize(PERMISSIONS.POOL_ALLOCATE),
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
  authorize(PERMISSIONS.POOL_ALLOCATE),
  validate({ body: bulkAllocateMaterialSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof bulkAllocateMaterialSchema>;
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
  }
);

router.post(
  '/materials/transfer',
  authenticate,
  authorize(PERMISSIONS.POOL_ALLOCATE),
  validate({ body: transferMaterialSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof transferMaterialSchema>;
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

    res.json({
      success: true,
      data: {
        material: {
          id: material.id,
          code: material.code,
          name: material.name,
          nameTa: material.nameTa,
          category: material.category,
          unit: material.unit,
          standardRate: Number(material.standardRate),
          reorderLevel: Number(material.reorderLevel),
        },
        summary: computeCompanyPoolSummary(material.stockLedger),
        allocations: material.allocations,
        ledger: material.stockLedger,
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
      }
      if (found.isReversed || found.movementType === StockMovementType.REVERSAL) {
        throw new HttpError(400, 'Transaction is already reversed.');
      }

      await lockRowForUpdate(tx, 'Material', found.materialId);

      // Guard against reversals that drive company pool or project stock negative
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
          materialId: found.materialId,
          boqItemId: found.boqItemId,
          movementType: StockMovementType.REVERSAL,
          quantityDelta: Math.round(-Number(found.quantityDelta) * 1000) / 1000,
          unitRate: Number(found.unitRate),
          totalCost: Math.round(-Number(found.totalCost) * 100) / 100,
          batchNo: found.batchNo,
          referenceType: found.movementType,
          reversedTransactionId: found.id,
          reason,
          remarks: reason
            ? `Reversal of ${found.movementType}: ${reason}`
            : `Undo / Reversal of ${found.movementType} (${found.id})`,
          recordedById: req.auth!.userId,
        },
      });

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

router.get('/transactions', authenticate, authorize(PERMISSIONS.POOL_READ), async (_req, res) => {
  const rows = await prisma.materialStockLedger.findMany({
    orderBy: { occurredAt: 'desc' },
    take: 250,
    include: {
      material: { select: { code: true, name: true, unit: true } },
      project: { select: { code: true, name: true } },
      location: { select: { code: true, name: true } },
    },
  });
  res.json({ success: true, data: rows });
});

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

router.get('/workers', authenticate, authorize(PERMISSIONS.POOL_READ), async (_req, res) => {
  const workers = await prisma.worker.findMany({
    orderBy: { employeeCode: 'asc' },
    include: {
      allocations: {
        where: { status: 'ACTIVE' },
        include: { project: { select: { id: true, code: true, name: true } } },
      },
    },
  });
  res.json({ success: true, data: workers });
});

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

export default router;
