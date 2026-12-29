import { Router } from 'express';
import { z } from 'zod';
import { EquipmentStatus, MaintenanceType, OwnershipType, PurchaseOrderStatus, StockMovementType, UserRole } from '@prisma/client';
import { prisma } from '../../config/prisma';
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
});

const companyReceiptSchema = z.object({
  materialId: z.string().uuid(),
  quantity: z.coerce.number().positive(),
  unitRate: z.coerce.number().min(0).optional(),
  remarks: z.string().max(300).optional().nullable(),
});

const allocateMaterialSchema = z.object({
  materialId: z.string().uuid(),
  projectId: z.string().uuid(),
  quantity: z.coerce.number().positive(),
  unitRate: z.coerce.number().min(0).optional(),
  remarks: z.string().max(300).optional().nullable(),
});

const companyEquipmentSchema = z.object({
  assetCode: z.string().min(2).max(50),
  name: z.string().min(2).max(150),
  category: z.string().max(80).optional().nullable(),
  brand: z.string().max(100).optional().nullable(),
  make: z.string().max(100).optional().nullable(),
  model: z.string().max(100).optional().nullable(),
  registrationNumber: z.string().max(60).optional().nullable(),
  serialNumber: z.string().max(100).optional().nullable(),
  capacity: z.string().max(80).optional().nullable(),
  ownership: z.enum(['OWNED', 'RENTED']).default('OWNED'),
  hourlyRate: z.coerce.number().min(0).default(0),
  purchaseDate: z.string().optional().nullable(),
  purchaseValue: z.coerce.number().min(0).optional().nullable(),
  vendorId: z.string().uuid().optional().nullable(),
  gstRate: z.coerce.number().min(0).max(100).optional().nullable(),
  currentWarehouseId: z.string().uuid().optional().nullable(),
  warrantyExpiry: z.string().optional().nullable(),
  insuranceExpiry: z.string().optional().nullable(),
  meterType: z.enum(['HOURS', 'KM']).default('HOURS'),
  currentMeterHours: z.coerce.number().min(0).default(0),
  serviceIntervalHours: z.coerce.number().positive().default(250),
  remarks: z.string().max(500).optional().nullable(),
});

const allocateEquipmentSchema = z.object({
  projectId: z.string().uuid(),
  boqItemId: z.string().uuid().optional().nullable(),
  sourceWarehouseId: z.string().uuid().optional().nullable(),
  allocationNumber: z.string().max(60).optional().nullable(),
  assignedFrom: z.string(),
  assignedTo: z.string().optional().nullable(),
  expectedReturnDate: z.string().optional().nullable(),
  startMeterReading: z.coerce.number().min(0).optional().nullable(),
  operatorName: z.string().max(120).optional().nullable(),
  receivedByName: z.string().max(150).optional().nullable(),
  remarks: z.string().max(400).optional().nullable(),
});

const returnEquipmentSchema = z.object({
  returnDate: z.string(),
  returningWarehouseId: z.string().uuid().optional().nullable(),
  endMeterReading: z.coerce.number().min(0).optional().nullable(),
  operatingHours: z.coerce.number().min(0).default(0),
  idleHours: z.coerce.number().min(0).default(0),
  fuelLitres: z.coerce.number().min(0).default(0),
  fuelCost: z.coerce.number().min(0).default(0),
  returnCondition: z.string().max(60).default('GOOD'),
  damaged: z.boolean().default(false),
  receivedByName: z.string().max(150).optional().nullable(),
  remarks: z.string().max(400).optional().nullable(),
});

const poolMaintenanceSchema = z.object({
  maintenanceType: z.enum(['PREVENTIVE', 'BREAKDOWN', 'REPAIR']),
  serviceDate: z.string(),
  meterHoursAtService: z.coerce.number().min(0),
  nextDueHours: z.coerce.number().min(0).optional().nullable(),
  downtimeHours: z.coerce.number().min(0).default(0),
  description: z.string().min(3).max(500),
  cost: z.coerce.number().min(0).default(0),
  performedBy: z.string().max(150).optional().nullable(),
  partsUsedNotes: z.string().max(300).optional().nullable(),
});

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

const bulkAllocateSchema = z.object({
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
});

const transferSchema = z.object({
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
});

const poolReconcileSchema = z.object({
  materialId: z.string().uuid(),
  warehouseId: z.string().uuid().optional().nullable(),
  physicalCount: z.coerce.number().min(0),
  remarks: z.string().max(300).optional().nullable(),
});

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
// COMPANY MATERIAL POOL & PROJECT ALLOCATIONS
// ============================================================

router.get(
  '/materials',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_READ),
  async (req, res) => {
    const canViewVal = await canViewInventoryValuation(req.auth!.role);
    const redacted = isStorekeeperFinancialRedacted(req.auth!.role, canViewVal);
    const activeOnly = req.query.activeOnly !== 'false';

    const materials = await prisma.material.findMany({
      where: { projectId: null, ...(activeOnly ? { isActive: true } : {}) },
      orderBy: { code: 'asc' },
      include: {
        defaultWarehouse: { select: { id: true, code: true, name: true } },
        stockLedger: {
          orderBy: { occurredAt: 'desc' },
        },
      },
    });

    const data = materials.map((m) => {
      const poolSummary = computeCompanyPoolSummary(m.stockLedger);
      return {
        id: m.id,
        code: m.code,
        name: m.name,
        nameTa: m.nameTa,
        category: m.category,
        unit: m.unit,
        hsnCode: m.hsnCode,
        defaultGstRate: Number(m.defaultGstRate),
        defaultWarehouse: m.defaultWarehouse,
        isActive: m.isActive,
        standardRate: redacted ? null : Number(m.standardRate),
        reorderLevel: Number(m.reorderLevel),
        ...poolSummary,
        avgUnitRate: redacted ? 0 : poolSummary.avgUnitRate,
        lowStock: poolSummary.companyRemainingQty <= Number(m.reorderLevel),
      };
    });

    res.json({ success: true, valuationRedacted: redacted, data });
  }
);

router.post(
  '/materials',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_REQ_PO),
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
            materialId: mat.id,
            movementType: StockMovementType.OPENING,
            quantityDelta: body.openingStock,
            unitRate: body.standardRate,
            totalCost: Math.round(body.openingStock * body.standardRate * 100) / 100,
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
      req,
    });

    res.status(201).json({ success: true, data: created });
  }
);

router.post(
  '/materials/receipt',
  authenticate,
  authorizeAny(PERMISSIONS.INVENTORY_MANAGE, PERMISSIONS.INVENTORY_REQ_PO),
  validate({ body: companyReceiptSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof companyReceiptSchema>;
    const material = await prisma.material.findFirst({
      where: { id: body.materialId, projectId: null, isActive: true },
    });
    if (!material) {
      res.status(404).json({ success: false, error: 'Company material not found.' });
      return;
    }

    const unitRate = body.unitRate ?? Number(material.standardRate);
    const txRow = await prisma.materialStockLedger.create({
      data: {
        projectId: null,
        materialId: material.id,
        movementType: StockMovementType.GRN_RECEIPT,
        quantityDelta: normalizeLedgerDelta(StockMovementType.GRN_RECEIPT, body.quantity),
        unitRate,
        totalCost: Math.round(body.quantity * unitRate * 100) / 100,
        referenceType: 'COMPANY_PURCHASE',
        remarks: body.remarks || 'Company warehouse purchase receipt',
        recordedById: req.auth!.userId,
      },
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'COMPANY_MATERIAL_RECEIPT',
      resourceType: 'MaterialStockLedger',
      resourceId: txRow.id,
      status: 'SUCCESS',
      req,
      metadata: { materialCode: material.code, quantity: body.quantity },
    });

    res.status(201).json({ success: true, data: txRow });
  }
);

router.post(
  '/materials/allocate',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_REQ_PO),
  validate({ body: allocateMaterialSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof allocateMaterialSchema>;
    const hasAccess = await userHasProjectAccess(req.auth!.userId, req.auth!.role, body.projectId);
    if (!hasAccess) {
      res.status(403).json({ success: false, error: 'Forbidden for target project.' });
      return;
    }

    const material = await prisma.material.findFirst({
      where: { id: body.materialId, projectId: null, isActive: true },
      include: { stockLedger: true },
    });
    if (!material) {
      res.status(404).json({ success: false, error: 'Company material not found.' });
      return;
    }

    const companySummary = computeCompanyPoolSummary(material.stockLedger);
    if (body.quantity > companySummary.companyRemainingQty + 0.0001) {
      res.status(400).json({
        success: false,
        error: `Cannot allocate ${body.quantity} ${material.unit}: only ${companySummary.companyRemainingQty} ${material.unit} remaining in company pool.`,
      });
      return;
    }

    const rate = body.unitRate ?? (companySummary.avgUnitRate || Number(material.standardRate));
    const txRow = await prisma.materialStockLedger.create({
      data: {
        projectId: body.projectId,
        fromProjectId: null,
        toProjectId: body.projectId,
        materialId: material.id,
        movementType: StockMovementType.ALLOCATE,
        quantityDelta: normalizeLedgerDelta(StockMovementType.ALLOCATE, body.quantity),
        unitRate: rate,
        totalCost: Math.round(body.quantity * rate * 100) / 100,
        materialCodeSnapshot: material.code,
        materialNameSnapshot: material.name,
        unitSnapshot: material.unit,
        referenceType: 'POOL_ALLOCATE',
        remarks: body.remarks || 'Allocated from company pool to project',
        recordedById: req.auth!.userId,
      },
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId: body.projectId,
      action: 'MATERIAL_POOL_ALLOCATE',
      resourceType: 'MaterialStockLedger',
      resourceId: txRow.id,
      status: 'SUCCESS',
      req,
      metadata: { materialCode: material.code, quantity: body.quantity },
    });

    res.status(201).json({ success: true, data: txRow });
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
    if (req.auth!.role !== UserRole.ADMIN) {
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

// Bulk Allocate from Central Pool to Project (atomic multi-row issue voucher)
router.post(
  '/materials/bulk-allocate',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_REQ_PO),
  validate({ body: bulkAllocateSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof bulkAllocateSchema>;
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

        // Check cumulative requested quantity per material against central pool remaining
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

    res.status(201).json({ success: true, data: result });
  }
);

// Material Transfer across Warehouses and Projects
router.post(
  '/materials/transfer',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_GRN_ISSUE),
  validate({ body: transferSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof transferSchema>;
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

    const material = await prisma.material.findUnique({
      where: { id: body.materialId },
      include: { stockLedger: true },
    });
    if (!material) {
      res.status(404).json({ success: false, error: 'Material not found.' });
      return;
    }

    let sourceAvailable = 0;
    let rate = Number(material.standardRate);

    if (body.transferType === 'WAREHOUSE_TO_WAREHOUSE' || body.transferType === 'WAREHOUSE_TO_PROJECT') {
      if (material.projectId !== null) {
        res.status(400).json({ success: false, error: 'Warehouse transfers require a company pool material.' });
        return;
      }
      const poolSummary = computeCompanyPoolSummary(material.stockLedger);
      sourceAvailable = poolSummary.companyRemainingQty;
      rate = poolSummary.avgUnitRate || rate;
      if (body.transferType === 'WAREHOUSE_TO_PROJECT' && !body.toProjectId) {
        res.status(400).json({ success: false, error: 'Destination project is required.' });
        return;
      }
    } else {
      if (!body.fromProjectId) {
        res.status(400).json({ success: false, error: 'Source project is required.' });
        return;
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
          res.status(400).json({ success: false, error: 'Project-owned material does not belong to source project.' });
          return;
        }
        const sum = computeStockSummary(projEntries);
        sourceAvailable = sum.currentStock;
        rate = sum.avgUnitRate || rate;
      }
      if (body.transferType === 'PROJECT_TO_PROJECT' && (!body.toProjectId || body.toProjectId === body.fromProjectId)) {
        res.status(400).json({ success: false, error: 'Valid distinct destination project is required.' });
        return;
      }
    }

    if (body.quantity > sourceAvailable + 0.0001) {
      res.status(400).json({
        success: false,
        error: `Insufficient stock to transfer: requested ${body.quantity} ${material.unit}, available ${sourceAvailable} ${material.unit}.`,
      });
      return;
    }

    const totalCost = Math.round(body.quantity * rate * 100) / 100;
    const txRow = await prisma.$transaction(async (tx) => {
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

// Undo / Reverse an inventory ledger transaction immutably (Test I)
router.post(
  '/transactions/:txId/reverse',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_GRN_ISSUE),
  async (req, res) => {
    const txId = req.params.txId;
    const orig = await prisma.materialStockLedger.findUnique({ where: { id: txId } });
    if (!orig) {
      res.status(404).json({ success: false, error: 'Ledger transaction not found.' });
      return;
    }
    if (orig.projectId) {
      const hasAccess = await userHasProjectAccess(req.auth!.userId, req.auth!.role, orig.projectId);
      if (!hasAccess) {
        res.status(403).json({ success: false, error: 'Forbidden for target project transaction.' });
        return;
      }
    } else if (req.auth!.role === UserRole.SITE_ENGINEER) {
      res.status(403).json({ success: false, error: 'Site Engineers cannot reverse central warehouse transactions.' });
      return;
    }
    if (orig.isReversed || orig.movementType === StockMovementType.REVERSAL) {
      res.status(400).json({ success: false, error: 'Transaction is already reversed.' });
      return;
    }

    const inboundMovementTypes = new Set<string>([
      StockMovementType.OPENING,
      StockMovementType.GRN_RECEIPT,
      StockMovementType.SITE_RECEIPT,
      StockMovementType.ALLOCATE,
    ]);
    if (inboundMovementTypes.has(orig.movementType)) {
      const matLedger = await prisma.materialStockLedger.findMany({
        where: { materialId: orig.materialId },
      });
      if (matLedger.length > 0) {
        const revDelta = -Number(orig.quantityDelta);
        if (orig.projectId === null) {
          const cur = computeCompanyPoolSummary(matLedger).companyRemainingQty;
          if (cur + revDelta < -0.001) {
            res.status(400).json({
              success: false,
              error: `Cannot reverse ${orig.movementType}: downstream allocations have already consumed part of this stock.`,
            });
            return;
          }
        } else if (orig.movementType === StockMovementType.SITE_RECEIPT || orig.movementType === StockMovementType.GRN_RECEIPT || orig.movementType === StockMovementType.OPENING) {
          const projMat = await prisma.material.findUnique({ where: { id: orig.materialId }, select: { projectId: true } });
          const projEntries = matLedger.filter(
            (e) => e.projectId === orig.projectId || e.toProjectId === orig.projectId || e.fromProjectId === orig.projectId
          );
          const rem = projMat?.projectId === null
            ? computeProjectPoolMaterialSummary(projEntries, orig.projectId).remainingQty
            : computeStockSummary(projEntries).currentStock;
          if (rem + revDelta < -0.001) {
            res.status(400).json({
              success: false,
              error: `Cannot reverse ${orig.movementType}: project stock has already been issued/consumed.`,
            });
            return;
          }
        }
      }
    }

    const reversal = await prisma.$transaction(async (tx) => {
      await tx.materialStockLedger.update({
        where: { id: orig.id },
        data: { isReversed: true },
      });

      const createdRev = await tx.materialStockLedger.create({
        data: {
          projectId: orig.projectId,
          fromProjectId: orig.fromProjectId,
          toProjectId: orig.toProjectId,
          warehouseId: orig.warehouseId,
          destinationWarehouseId: orig.destinationWarehouseId,
          materialId: orig.materialId,
          boqItemId: orig.boqItemId,
          movementType: StockMovementType.REVERSAL,
          quantityDelta: Math.round(-Number(orig.quantityDelta) * 1000) / 1000,
          unitRate: Number(orig.unitRate),
          totalCost: Math.round(-Number(orig.totalCost) * 100) / 100,
          materialCodeSnapshot: orig.materialCodeSnapshot,
          materialNameSnapshot: orig.materialNameSnapshot,
          unitSnapshot: orig.unitSnapshot,
          referenceType: orig.movementType,
          reversedTransactionId: orig.id,
          remarks: `Undo / Reversal of ${orig.movementType} (${orig.id})`,
          recordedById: req.auth!.userId,
        },
      });

      if (orig.referenceType === 'GRN' && orig.referenceId && prisma.goodsReceiptNote) {
        const grn = await tx.goodsReceiptNote.findUnique({ where: { id: orig.referenceId } });
        if (grn) {
          const activeFromSameGrn = await tx.materialStockLedger.count({
            where: {
              referenceType: 'GRN',
              referenceId: grn.id,
              isReversed: false,
              id: { not: orig.id },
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

      return createdRev;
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
    });

    res.status(201).json({ success: true, data: reversal });
  }
);

router.get(
  '/transactions',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_READ),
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

    let scopedWhere: Record<string, unknown> = {};
    if (projectId) {
      scopedWhere = { OR: [{ projectId }, { toProjectId: projectId }, { fromProjectId: projectId }] };
    } else if (req.auth!.role !== UserRole.ADMIN && req.auth!.role !== UserRole.STOREKEEPER) {
      const memberships = await prisma.projectMember.findMany({
        where: { userId: req.auth!.userId },
        select: { projectId: true },
      });
      const allowedIds = memberships.map((m) => m.projectId);
      scopedWhere = { OR: [{ projectId: null }, { projectId: { in: allowedIds } }] };
    }

    const canViewVal = await canViewInventoryValuation(req.auth!.role);
    const redacted = isStorekeeperFinancialRedacted(req.auth!.role, canViewVal);

    const rows = await prisma.materialStockLedger.findMany({
      where: {
        ...scopedWhere,
        ...(materialId ? { materialId } : {}),
        ...(warehouseId ? { OR: [{ warehouseId }, { destinationWarehouseId: warehouseId }] } : {}),
        ...(movementType ? { movementType: movementType as StockMovementType } : {}),
        ...(dateFrom || dateTo
          ? { occurredAt: { ...(dateFrom ? { gte: dateFrom } : {}), ...(dateTo ? { lte: dateTo } : {}) } }
          : {}),
        ...(q
          ? {
              OR: [
                { remarks: { contains: q, mode: 'insensitive' } },
                { voucherNumber: { contains: q, mode: 'insensitive' } },
                { material: { name: { contains: q, mode: 'insensitive' } } },
                { material: { code: { contains: q, mode: 'insensitive' } } },
              ],
            }
          : {}),
      },
      orderBy: { occurredAt: 'desc' },
      take: 250,
      include: {
        material: { select: { code: true, name: true, unit: true } },
        project: { select: { code: true, name: true } },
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
// COMPANY-WIDE FLEET / EQUIPMENT POOL & ALLOCATIONS (Test A)
// ============================================================

router.get(
  '/equipment',
  authenticate,
  authorize(PERMISSIONS.FLEET_READ),
  async (req, res) => {
    const activeOnly = req.query.activeOnly !== 'false';
    const items = await prisma.equipment.findMany({
      where: { projectId: null, ...(activeOnly ? { isActive: true } : {}) },
      orderBy: { assetCode: 'asc' },
      include: {
        assignments: {
          where: { status: 'ACTIVE' },
          include: { project: { select: { id: true, code: true, name: true } } },
        },
        logs: { select: { productiveHours: true, fuelLitres: true, rentalOrOpCost: true } },
      },
    });

    const totalCount = items.length;
    let allocatedCount = 0;
    let maintenanceCount = 0;

    const data = items.map((eq) => {
      const activeAlloc = eq.assignments[0] || null;
      if (eq.status === EquipmentStatus.MAINTENANCE) maintenanceCount++;
      else if (activeAlloc) allocatedCount++;

      return {
        id: eq.id,
        assetCode: eq.assetCode,
        name: eq.name,
        category: eq.category,
        brand: eq.brand,
        make: eq.make,
        model: eq.model,
        registrationNumber: eq.registrationNumber,
        serialNumber: eq.serialNumber,
        capacity: eq.capacity,
        ownership: eq.ownership,
        hourlyRate: Number(eq.hourlyRate),
        purchaseValue: eq.purchaseValue !== null ? Number(eq.purchaseValue) : null,
        purchaseDate: eq.purchaseDate,
        vendorId: eq.vendorId,
        currentWarehouseId: eq.currentWarehouseId,
        warrantyExpiry: eq.warrantyExpiry,
        insuranceExpiry: eq.insuranceExpiry,
        remarks: eq.remarks,
        meterType: eq.meterType,
        currentMeterHours: Number(eq.currentMeterHours),
        nextServiceHours: Number(eq.nextServiceHours),
        serviceIntervalHours: Number(eq.serviceIntervalHours),
        status: eq.status,
        activeAllocation: activeAlloc,
        totalLoggedHours: eq.logs.reduce((s, l) => s + Number(l.productiveHours), 0),
      };
    });

    const redact = isStorekeeperFinancialRedacted(
      req.auth!.role,
      await canViewInventoryValuation(req.auth!.role)
    );
    const unallocatedCount = totalCount - allocatedCount;
    const inactiveCount = items.filter(
      (eq) => eq.status === EquipmentStatus.MAINTENANCE || eq.status === EquipmentStatus.RETIRED || eq.status === EquipmentStatus.IDLE
    ).length;
    const availableCount = Math.max(0, totalCount - allocatedCount - inactiveCount);

    res.json({
      success: true,
      financialRedacted: redact,
      summary: {
        totalCount,
        allocatedCount,
        maintenanceCount,
        unallocatedCount,
        availableCount,
      },
      data: data.map((row) => ({
        ...row,
        hourlyRate: redact ? null : row.hourlyRate,
        purchaseValue: redact ? null : row.purchaseValue,
      })),
    });
  }
);

router.post(
  '/equipment',
  authenticate,
  authorize(PERMISSIONS.FLEET_MANAGE),
  validate({ body: companyEquipmentSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof companyEquipmentSchema>;
    const dup = await prisma.equipment.findFirst({
      where: { projectId: null, assetCode: body.assetCode.toUpperCase() },
    });
    if (dup) {
      res.status(409).json({ success: false, error: `Asset ${body.assetCode} already exists in pool.` });
      return;
    }

    const eq = await prisma.equipment.create({
      data: {
        projectId: null,
        assetCode: body.assetCode.toUpperCase(),
        name: body.name,
        category: body.category || 'GENERAL',
        brand: body.brand || body.make || null,
        make: body.make || body.brand || null,
        model: body.model || null,
        registrationNumber: body.registrationNumber ? body.registrationNumber.toUpperCase() : null,
        serialNumber: body.serialNumber || null,
        capacity: body.capacity || null,
        ownership: body.ownership as OwnershipType,
        hourlyRate: body.hourlyRate,
        purchaseDate: body.purchaseDate ? new Date(body.purchaseDate) : null,
        purchaseValue: body.purchaseValue ?? 0,
        vendorId: body.vendorId || null,
        gstRate: body.gstRate ?? 18,
        currentWarehouseId: body.currentWarehouseId || null,
        warrantyExpiry: body.warrantyExpiry ? new Date(body.warrantyExpiry) : null,
        insuranceExpiry: body.insuranceExpiry ? new Date(body.insuranceExpiry) : null,
        meterType: body.meterType,
        currentMeterHours: body.currentMeterHours,
        serviceIntervalHours: body.serviceIntervalHours,
        nextServiceHours: Number(body.currentMeterHours || 0) + Number(body.serviceIntervalHours || 250),
        remarks: body.remarks || null,
        status: EquipmentStatus.ACTIVE,
      },
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'COMPANY_EQUIPMENT_CREATE',
      resourceType: 'Equipment',
      resourceId: eq.id,
      status: 'SUCCESS',
      req,
    });

    res.status(201).json({ success: true, data: eq });
  }
);

router.post(
  '/equipment/:equipmentId/allocate',
  authenticate,
  authorize(PERMISSIONS.FLEET_MANAGE),
  validate({ body: allocateEquipmentSchema }),
  async (req, res) => {
    const equipmentId = req.params.equipmentId;
    const body = req.body as z.infer<typeof allocateEquipmentSchema>;
    const hasAccess = await userHasProjectAccess(req.auth!.userId, req.auth!.role, body.projectId);
    if (!hasAccess) {
      res.status(403).json({ success: false, error: 'Forbidden for target project.' });
      return;
    }

    const eq = await prisma.equipment.findUnique({
      where: { id: equipmentId },
      include: { assignments: { where: { status: 'ACTIVE' } } },
    });
    if (!eq) {
      res.status(404).json({ success: false, error: 'Equipment not found.' });
      return;
    }
    if (eq.isActive === false) {
      res.status(400).json({ success: false, error: `Asset ${eq.assetCode} is deactivated and cannot be allocated.` });
      return;
    }
    if (eq.projectId !== null && eq.projectId !== undefined) {
      res.status(400).json({ success: false, error: 'This equipment is owned by a specific project, not the central pool.' });
      return;
    }
    if (
      eq.status === EquipmentStatus.MAINTENANCE ||
      eq.status === EquipmentStatus.RETIRED ||
      eq.status === EquipmentStatus.IDLE
    ) {
      res.status(400).json({
        success: false,
        error: `Asset ${eq.assetCode} is currently ${eq.status} and cannot be allocated.`,
      });
      return;
    }

    const reqFrom = new Date(body.assignedFrom);
    const reqTo = body.assignedTo ? new Date(body.assignedTo) : null;
    if (Number.isNaN(reqFrom.getTime()) || (reqTo && (Number.isNaN(reqTo.getTime()) || reqTo < reqFrom))) {
      res.status(400).json({ success: false, error: 'Invalid allocation date range.' });
      return;
    }

    const conflict = eq.assignments.find((a) =>
      datesOverlap(new Date(a.assignedFrom), a.assignedTo ? new Date(a.assignedTo) : null, reqFrom, reqTo)
    );
    if (conflict) {
      res.status(409).json({
        success: false,
        error: `Double-booking prevented: ${eq.assetCode} is already allocated to another project during overlapping dates.`,
      });
      return;
    }

    const boqCheck = await validateBoqItemsInProject(body.projectId, [body.boqItemId]);
    if (!boqCheck.valid) {
      res.status(400).json({ success: false, error: boqCheck.error });
      return;
    }

    let alloc;
    try {
      alloc = await prisma.$transaction(async (tx) => {
        if (tx.equipmentAssignment.findMany) {
          const currentActives = await tx.equipmentAssignment.findMany({
            where: { equipmentId: eq.id, status: 'ACTIVE' },
          });
          const raceConflict = currentActives.find((a) =>
            datesOverlap(new Date(a.assignedFrom), a.assignedTo ? new Date(a.assignedTo) : null, reqFrom, reqTo)
          );
          if (raceConflict) {
            throw new Error(`Double-booking prevented: ${eq.assetCode} was concurrently allocated.`);
          }
        }

        return tx.equipmentAssignment.create({
          data: {
            projectId: body.projectId,
            equipmentId: eq.id,
            boqItemId: body.boqItemId || null,
            sourceWarehouseId: body.sourceWarehouseId || eq.currentWarehouseId || null,
            allocationNumber: body.allocationNumber || null,
            assignedFrom: reqFrom,
            assignedTo: reqTo,
            expectedReturnDate: body.expectedReturnDate ? new Date(body.expectedReturnDate) : reqTo,
            startMeterReading: body.startMeterReading ?? eq.currentMeterHours ?? 0,
            operatorName: body.operatorName || null,
            issuedById: req.auth!.userId,
            receivedByName: body.receivedByName || null,
            remarks: body.remarks || null,
            status: 'ACTIVE',
          },
          include: { project: { select: { code: true, name: true } }, equipment: true },
        });
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to allocate equipment.';
      if (msg.startsWith('Double-booking prevented')) {
        res.status(409).json({ success: false, error: msg });
        return;
      }
      throw err;
    }

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId: body.projectId,
      action: 'EQUIPMENT_ALLOCATE',
      resourceType: 'EquipmentAssignment',
      resourceId: alloc.id,
      status: 'SUCCESS',
      req,
    });

    res.status(201).json({ success: true, data: alloc });
  }
);

router.post(
  '/equipment/:equipmentId/return',
  authenticate,
  authorize(PERMISSIONS.FLEET_MANAGE),
  validate({ body: returnEquipmentSchema }),
  async (req, res) => {
    const equipmentId = req.params.equipmentId;
    const body = req.body as z.infer<typeof returnEquipmentSchema>;
    const returnDt = new Date(body.returnDate);
    if (Number.isNaN(returnDt.getTime())) {
      res.status(400).json({ success: false, error: 'Invalid return date.' });
      return;
    }

    const eq = await prisma.equipment.findUnique({
      where: { id: equipmentId },
      include: {
        assignments: {
          where: { status: 'ACTIVE' },
          orderBy: { assignedFrom: 'desc' },
          take: 1,
        },
      },
    });
    if (!eq) {
      res.status(404).json({ success: false, error: 'Equipment not found.' });
      return;
    }

    const activeAlloc = eq.assignments[0];
    if (!activeAlloc) {
      res.status(400).json({ success: false, error: `Asset ${eq.assetCode} has no active project allocation to return.` });
      return;
    }

    const hasAccess = await userHasProjectAccess(req.auth!.userId, req.auth!.role, activeAlloc.projectId);
    if (!hasAccess) {
      res.status(403).json({ success: false, error: 'Forbidden for allocated project.' });
      return;
    }

    const baselineMeter = Number(activeAlloc.startMeterReading ?? eq.currentMeterHours ?? 0);
    if (body.endMeterReading !== null && body.endMeterReading !== undefined && body.endMeterReading < baselineMeter) {
      res.status(400).json({
        success: false,
        error: `Final meter reading (${body.endMeterReading}) cannot be less than starting meter (${baselineMeter}).`,
      });
      return;
    }

    const finalMeter =
      body.endMeterReading !== null && body.endMeterReading !== undefined
        ? body.endMeterReading
        : Math.max(Number(eq.currentMeterHours), baselineMeter + body.operatingHours);
    const isDamaged =
      body.damaged || body.returnCondition.toUpperCase() === 'DAMAGED' || body.returnCondition.toUpperCase() === 'BREAKDOWN';
    const nextEqStatus = isDamaged ? EquipmentStatus.MAINTENANCE : EquipmentStatus.ACTIVE;

    const result = await prisma.$transaction(async (tx) => {
      const returnedAlloc = await tx.equipmentAssignment.update({
        where: { id: activeAlloc.id },
        data: {
          status: isDamaged ? 'RELEASED_MAINTENANCE' : 'COMPLETED',
          assignedTo: returnDt,
          returnDate: returnDt,
          endMeterReading: finalMeter,
          returnCondition: body.returnCondition,
          damaged: isDamaged,
          receivedByName: body.receivedByName || activeAlloc.receivedByName || null,
          remarks: body.remarks || activeAlloc.remarks,
        },
        include: { project: { select: { id: true, code: true, name: true } } },
      });

      const updatedEquipment = await tx.equipment.update({
        where: { id: eq.id },
        data: {
          currentMeterHours: finalMeter,
          currentWarehouseId: body.returningWarehouseId || activeAlloc.sourceWarehouseId || eq.currentWarehouseId || null,
          status: nextEqStatus,
        },
      });

      if (body.operatingHours > 0 || body.idleHours > 0 || body.fuelLitres > 0) {
        const rentalCost = Math.round(body.operatingHours * Number(eq.hourlyRate) * 100) / 100;
        await tx.equipmentLog.create({
          data: {
            projectId: activeAlloc.projectId,
            equipmentId: eq.id,
            logDate: returnDt,
            productiveHours: body.operatingHours,
            idleHours: body.idleHours,
            downtimeHours: 0,
            fuelLitres: body.fuelLitres,
            fuelCost: body.fuelCost,
            rentalOrOpCost: rentalCost,
            tripPurpose: body.remarks || `Return usage log (${body.returnCondition})`,
            recordedById: req.auth!.userId,
          },
        });
      }

      if (isDamaged) {
        await tx.equipmentMaintenance.create({
          data: {
            projectId: activeAlloc.projectId,
            equipmentId: eq.id,
            maintenanceType: MaintenanceType.BREAKDOWN,
            serviceDate: returnDt,
            meterHoursAtService: finalMeter,
            nextDueHours: Number(finalMeter) + Number(eq.serviceIntervalHours || 250),
            downtimeHours: 0,
            description: body.remarks || `Returned with condition ${body.returnCondition}; queued for maintenance inspection.`,
            cost: 0,
            performedBy: body.receivedByName || 'Yard Inspection',
            status: 'SCHEDULED',
          },
        });
      }

      return { returnedAlloc, updatedEquipment };
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId: activeAlloc.projectId,
      action: 'EQUIPMENT_RETURN',
      resourceType: 'EquipmentAssignment',
      resourceId: activeAlloc.id,
      status: 'SUCCESS',
      req,
      metadata: { damaged: isDamaged, finalMeter, returnCondition: body.returnCondition },
    });

    res.json({ success: true, data: result });
  }
);

router.get(
  '/equipment/:equipmentId/maintenance',
  authenticate,
  authorize(PERMISSIONS.FLEET_READ),
  async (req, res) => {
    const eq = await prisma.equipment.findUnique({
      where: { id: req.params.equipmentId },
      include: {
        maintenances: {
          orderBy: { serviceDate: 'desc' },
          include: { project: { select: { id: true, code: true, name: true } } },
        },
        assignments: {
          orderBy: { assignedFrom: 'desc' },
          take: 25,
          include: { project: { select: { id: true, code: true, name: true } } },
        },
      },
    });
    if (!eq) {
      res.status(404).json({ success: false, error: 'Equipment not found.' });
      return;
    }

    const redact = isStorekeeperFinancialRedacted(
      req.auth!.role,
      await canViewInventoryValuation(req.auth!.role)
    );

    res.json({
      success: true,
      financialRedacted: redact,
      data: {
        ...eq,
        hourlyRate: redact ? null : Number(eq.hourlyRate),
        purchaseValue: redact ? null : eq.purchaseValue !== null ? Number(eq.purchaseValue) : null,
        maintenanceLogs: eq.maintenances.map((m) => ({
          ...m,
          cost: redact ? null : Number(m.cost),
        })),
      },
    });
  }
);

router.post(
  '/equipment/:equipmentId/maintenance',
  authenticate,
  authorize(PERMISSIONS.FLEET_MANAGE),
  validate({ body: poolMaintenanceSchema }),
  async (req, res) => {
    const equipmentId = req.params.equipmentId;
    const body = req.body as z.infer<typeof poolMaintenanceSchema>;
    const eq = await prisma.equipment.findUnique({
      where: { id: equipmentId },
      include: { assignments: { where: { status: 'ACTIVE' }, take: 1 } },
    });
    if (!eq) {
      res.status(404).json({ success: false, error: 'Equipment not found.' });
      return;
    }
    if (eq.projectId) {
      const hasAccess = await userHasProjectAccess(req.auth!.userId, req.auth!.role, eq.projectId);
      if (!hasAccess) {
        res.status(403).json({ success: false, error: 'Forbidden for target project equipment.' });
        return;
      }
    }

    const serviceDt = new Date(body.serviceDate);
    if (Number.isNaN(serviceDt.getTime())) {
      res.status(400).json({ success: false, error: 'Invalid service date.' });
      return;
    }

    const linkedProjectId = eq.projectId || eq.assignments[0]?.projectId || null;
    const nextDue = body.nextDueHours ?? Number(body.meterHoursAtService) + Number(eq.serviceIntervalHours || 250);
    const nextStatus =
      body.maintenanceType === 'BREAKDOWN' ? EquipmentStatus.MAINTENANCE : EquipmentStatus.ACTIVE;

    const record = await prisma.$transaction(async (tx) => {
      if (nextStatus === EquipmentStatus.MAINTENANCE) {
        await tx.equipmentAssignment.updateMany({
          where: { equipmentId: eq.id, status: 'ACTIVE' },
          data: { status: 'RELEASED_MAINTENANCE', assignedTo: serviceDt },
        });
      }

      const maint = await tx.equipmentMaintenance.create({
        data: {
          projectId: linkedProjectId,
          equipmentId: eq.id,
          maintenanceType: body.maintenanceType as MaintenanceType,
          serviceDate: serviceDt,
          meterHoursAtService: body.meterHoursAtService,
          nextDueHours: nextDue,
          downtimeHours: body.downtimeHours,
          description: body.description,
          cost: body.cost,
          performedBy: body.performedBy || null,
          partsUsedNotes: body.partsUsedNotes || null,
        },
      });

      await tx.equipment.update({
        where: { id: eq.id },
        data: {
          status: nextStatus,
          currentMeterHours: Math.max(Number(eq.currentMeterHours), body.meterHoursAtService),
          nextServiceHours: nextDue,
        },
      });

      return maint;
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId: linkedProjectId,
      action: 'POOL_EQUIPMENT_MAINTENANCE',
      resourceType: 'EquipmentMaintenance',
      resourceId: record.id,
      status: 'SUCCESS',
      req,
      metadata: { maintenanceType: body.maintenanceType, nextStatus },
    });

    res.status(201).json({ success: true, data: record });
  }
);

router.patch(
  '/equipment/:equipmentId/status',
  authenticate,
  authorize(PERMISSIONS.FLEET_MANAGE),
  validate({ body: z.object({ status: z.enum(['ACTIVE', 'MAINTENANCE', 'IDLE', 'RETIRED']) }) }),
  async (req, res) => {
    const equipmentId = req.params.equipmentId;
    const nextStatus = req.body.status as EquipmentStatus;
    const eq = await prisma.equipment.findUnique({
      where: { id: equipmentId },
      include: { assignments: { where: { status: 'ACTIVE' } } },
    });
    if (!eq) {
      res.status(404).json({ success: false, error: 'Equipment not found.' });
      return;
    }
    if (eq.projectId) {
      const hasAccess = await userHasProjectAccess(req.auth!.userId, req.auth!.role, eq.projectId);
      if (!hasAccess) {
        res.status(403).json({ success: false, error: 'Forbidden for target project equipment.' });
        return;
      }
    } else if (eq.assignments?.length) {
      for (const a of eq.assignments) {
        if (!(await userHasProjectAccess(req.auth!.userId, req.auth!.role, a.projectId))) {
          res.status(403).json({ success: false, error: 'Forbidden: asset is actively allocated to another project.' });
          return;
        }
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (nextStatus === EquipmentStatus.MAINTENANCE || nextStatus === EquipmentStatus.RETIRED || nextStatus === EquipmentStatus.IDLE) {
        await tx.equipmentAssignment.updateMany({
          where: { equipmentId, status: 'ACTIVE' },
          data: { status: nextStatus === EquipmentStatus.MAINTENANCE ? 'RELEASED_MAINTENANCE' : 'COMPLETED', assignedTo: new Date() },
        });
      }
      return tx.equipment.update({
        where: { id: equipmentId },
        data: { status: nextStatus },
      });
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'EQUIPMENT_STATUS_CHANGE',
      resourceType: 'Equipment',
      resourceId: equipmentId,
      status: 'SUCCESS',
      req,
      metadata: { from: eq.status, to: nextStatus },
    });

    res.json({ success: true, data: updated });
  }
);

// ============================================================
// COMPANY MANPOWER WORKER POOL & ALLOCATIONS
// ============================================================

router.get(
  '/workers',
  authenticate,
  authorize(PERMISSIONS.MANPOWER_READ),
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
  authorize(PERMISSIONS.MANPOWER_LOG),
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
    res.status(201).json({ success: true, data: worker });
  }
);

router.post(
  '/workers/:workerId/allocate',
  authenticate,
  authorize(PERMISSIONS.MANPOWER_LOG),
  validate({ body: allocateWorkerSchema }),
  async (req, res) => {
    const workerId = req.params.workerId;
    const body = req.body as z.infer<typeof allocateWorkerSchema>;
    const hasAccess = await userHasProjectAccess(req.auth!.userId, req.auth!.role, body.projectId);
    if (!hasAccess) {
      res.status(403).json({ success: false, error: 'Forbidden for target project.' });
      return;
    }

    const worker = await prisma.worker.findUnique({
      where: { id: workerId },
      include: { allocations: { where: { status: 'ACTIVE' } } },
    });
    if (!worker) {
      res.status(404).json({ success: false, error: 'Worker not found.' });
      return;
    }

    const reqFrom = new Date(body.fromDate);
    const reqTo = body.toDate ? new Date(body.toDate) : null;
    if (Number.isNaN(reqFrom.getTime()) || (reqTo && (Number.isNaN(reqTo.getTime()) || reqTo < reqFrom))) {
      res.status(400).json({ success: false, error: 'Invalid worker allocation date range.' });
      return;
    }

    const overlap = worker.allocations.find((a) =>
      datesOverlap(new Date(a.fromDate), a.toDate ? new Date(a.toDate) : null, reqFrom, reqTo)
    );
    if (overlap) {
      res.status(409).json({
        success: false,
        error: `Worker ${worker.employeeCode} is already allocated during overlapping dates.`,
      });
      return;
    }

    let alloc;
    try {
      alloc = await prisma.$transaction(async (tx) => {
        if (tx.manpowerAllocation.findMany) {
          const raceActives = await tx.manpowerAllocation.findMany({
            where: { workerId, status: 'ACTIVE' },
          });
          const raceOverlap = raceActives.find((a) =>
            datesOverlap(new Date(a.fromDate), a.toDate ? new Date(a.toDate) : null, reqFrom, reqTo)
          );
          if (raceOverlap) {
            throw new Error(`Worker ${worker.employeeCode} was concurrently allocated.`);
          }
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
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to allocate worker.';
      if (msg.includes('concurrently allocated')) {
        res.status(409).json({ success: false, error: msg });
        return;
      }
      throw err;
    }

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
