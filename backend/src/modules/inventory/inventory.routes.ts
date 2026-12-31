import { Router } from 'express';
import { z } from 'zod';
import {
  PurchaseOrderStatus,
  RequisitionStatus,
  StockMovementType,
  UserRole,
} from '@prisma/client';
import { prisma } from '../../config/prisma';
import { HttpError, lockRowForUpdate, runLockedTransaction } from '../../config/dbLocks';
import { authenticate } from '../../middleware/authenticate';
import { authorize, authorizeAny, requireProjectScope } from '../../middleware/rbac';
import {
  isDifferentProjectRecord,
  sendClientSyncProjectConflict,
  validateBoqItemsInProject,
} from '../../middleware/projectScopeValidation';
import { recordAuditLog } from '../../middleware/audit';
import { validate } from '../../middleware/validate';
import { PERMISSIONS } from '../auth/permissions';
import {
  computeCompanyPoolSummary,
  computeProjectPoolMaterialSummary,
  computeProjectTransferTotals,
  computeStockSummary,
  computeTaxBreakdown,
  determineGrnQualityStatus,
  normalizeLedgerDelta,
  resolveAllocatedUnitRate,
} from './inventoryLedger';
import { canViewInventoryValuation, isStorekeeperFinancialRedacted } from './inventoryPermissions';

const router = Router();

const vendorSchema = z.object({
  name: z.string().min(2).max(200),
  gstNumber: z.string().max(20).optional().nullable(),
  panNumber: z.string().max(20).optional().nullable(),
  contactPerson: z.string().max(150).optional().nullable(),
  phone: z.string().max(20).optional().nullable(),
  email: z.string().email().optional().nullable().or(z.literal('')),
  address: z.string().max(500).optional().nullable(),
});

const materialSchema = z.object({
  code: z.string().min(1).max(50),
  name: z.string().min(2).max(200),
  nameTa: z.string().max(200).optional().nullable(),
  category: z.string().min(1).max(80),
  description: z.string().max(500).optional().nullable(),
  aliases: z.string().max(300).optional().nullable(),
  unit: z.string().min(1).max(20),
  standardRate: z.coerce.number().min(0).default(0),
  defaultGstRate: z.coerce.number().min(0).max(100).default(18),
  hsnCode: z.string().max(20).optional().nullable(),
  reorderLevel: z.coerce.number().min(0).default(0),
  defaultWarehouseId: z.string().uuid().optional().nullable(),
  boqItemId: z.string().uuid().optional().nullable(),
  openingStock: z.coerce.number().min(0).default(0),
});

const rateHistorySchema = z.object({
  vendorId: z.string().uuid().optional().nullable(),
  unitRate: z.coerce.number().positive(),
  effectiveDate: z.string(),
  sourceRef: z.string().max(100).optional().nullable(),
  updateStandardRate: z.boolean().default(true),
});

const requisitionSchema = z.object({
  reqNumber: z.string().min(2).max(60),
  boqItemId: z.string().uuid().optional().nullable(),
  neededByDate: z.string().optional().nullable(),
  notes: z.string().max(500).optional().nullable(),
  items: z
    .array(
      z.object({
        materialId: z.string().uuid(),
        quantity: z.coerce.number().positive(),
        estimatedRate: z.coerce.number().min(0).default(0),
      })
    )
    .min(1),
});

const poSchema = z.object({
  poNumber: z.string().min(2).max(60),
  vendorId: z.string().uuid(),
  requisitionId: z.string().uuid().optional().nullable(),
  warehouseId: z.string().uuid().optional().nullable(),
  orderDate: z.string(),
  expectedDate: z.string().optional().nullable(),
  paymentTerms: z.string().max(150).optional().nullable(),
  taxMode: z.enum(['INTRA_STATE', 'INTER_STATE']).default('INTRA_STATE'),
  remarks: z.string().max(500).optional().nullable(),
  items: z
    .array(
      z.object({
        materialId: z.string().uuid(),
        orderedQty: z.coerce.number().positive(),
        unitRate: z.coerce.number().min(0),
        gstRate: z.coerce.number().min(0).max(100).default(0),
      })
    )
    .min(1),
});

const grnSchema = z.object({
  poId: z.string().uuid().optional().nullable(),
  warehouseId: z.string().uuid().optional().nullable(),
  vendorId: z.string().uuid(),
  locationId: z.string().uuid().optional().nullable(),
  grnNumber: z.string().min(2).max(60),
  receivedDate: z.string(),
  invoiceNumber: z.string().max(80).optional().nullable(),
  invoiceDate: z.string().optional().nullable(),
  vehicleNo: z.string().max(40).optional().nullable(),
  challanNo: z.string().max(60).optional().nullable(),
  taxMode: z.enum(['INTRA_STATE', 'INTER_STATE']).default('INTRA_STATE'),
  notes: z.string().max(500).optional().nullable(),
  attachments: z.array(z.string().max(500)).optional().nullable(),
  items: z
    .array(
      z.object({
        materialId: z.string().uuid(),
        poItemId: z.string().uuid().optional().nullable(),
        orderedQty: z.coerce.number().min(0).default(0),
        deliveredQty: z.coerce.number().positive(),
        acceptedQty: z.coerce.number().min(0),
        rejectedQty: z.coerce.number().min(0).default(0),
        shortageQty: z.coerce.number().min(0).default(0),
        unitRate: z.coerce.number().min(0),
        gstRate: z.coerce.number().min(0).max(100).default(0),
        batchNo: z.string().max(80).optional().nullable(),
        discrepancyNotes: z.string().max(300).optional().nullable(),
        remarks: z.string().max(300).optional().nullable(),
      })
    )
    .min(1),
});

const stockMovementSchema = z.object({
  materialId: z.string().uuid(),
  boqItemId: z.string().uuid().optional().nullable(),
  locationId: z.string().uuid().optional().nullable(),
  warehouseId: z.string().uuid().optional().nullable(),
  vendorId: z.string().uuid().optional().nullable(),
  reportId: z.string().uuid().optional().nullable(),
  batchNo: z.string().max(80).optional().nullable(),
  movementType: z.enum([
    'SITE_RECEIPT',
    'SITE_ISSUE',
    'CONSUMPTION',
    'RETURN',
    'WASTE',
    'PURCHASE_RETURN',
    'RECONCILIATION_ADJ',
  ]),
  quantity: z.coerce.number().positive(),
  unitRate: z.coerce.number().min(0).optional(),
  voucherNumber: z.string().max(60).optional().nullable(),
  condition: z.string().max(40).optional().nullable(),
  reasonCode: z.string().max(60).optional().nullable(),
  recipientName: z.string().max(150).optional().nullable(),
  occurredAt: z.string().optional().nullable(),
  reason: z.string().max(300).optional().nullable(),
  remarks: z.string().max(300).optional().nullable(),
  clientSyncId: z.string().max(100).optional().nullable(),
});

const bulkStockMovementSchema = z.object({
  warehouseId: z.string().uuid().optional().nullable(),
  reportId: z.string().uuid().optional().nullable(),
  voucherNumber: z.string().max(60).optional().nullable(),
  occurredAt: z.string().optional().nullable(),
  items: z.array(stockMovementSchema).min(1).max(100),
});

const reconcileSchema = z.object({
  materialId: z.string().uuid(),
  warehouseId: z.string().uuid().optional().nullable(),
  reasonCode: z.string().max(60).optional().nullable(),
  physicalCount: z.coerce.number().min(0),
  remarks: z.string().max(300).optional().nullable(),
});

const purchaseReturnSchema = z.object({
  vendorId: z.string().uuid(),
  materialId: z.string().uuid(),
  warehouseId: z.string().uuid().optional().nullable(),
  grnNumber: z.string().max(60).optional().nullable(),
  voucherNumber: z.string().max(60).optional().nullable(),
  quantity: z.coerce.number().positive(),
  unitRate: z.coerce.number().min(0).optional(),
  reasonCode: z.string().min(2).max(60).default('DAMAGED_ON_RECEIPT'),
  remarks: z.string().max(300).optional().nullable(),
});

// ============================================================
// VENDORS
// ============================================================

router.get(
  '/projects/:projectId/vendors',
  authenticate,
  authorizeAny(PERMISSIONS.SUPPLIER_READ, PERMISSIONS.INVENTORY_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const activeOnly = req.query.activeOnly !== 'false';
    const vendors = await prisma.vendor.findMany({
      where: {
        ...(activeOnly ? { isActive: true } : {}),
        OR: [{ projectId: req.params.projectId }, { projectId: null }],
      },
      orderBy: { name: 'asc' },
    });
    res.json({ success: true, data: vendors });
  }
);

router.post(
  '/projects/:projectId/vendors',
  authenticate,
  authorizeAny(PERMISSIONS.INVENTORY_REQ_PO, PERMISSIONS.SUPPLIER_MANAGE),
  requireProjectScope('projectId'),
  validate({ body: vendorSchema }),
  async (req, res) => {
    const projectId = req.params.projectId;
    const body = req.body as z.infer<typeof vendorSchema>;
    const vendor = await prisma.vendor.create({
      data: {
        projectId,
        name: body.name,
        gstNumber: body.gstNumber || null,
        panNumber: body.panNumber || null,
        contactPerson: body.contactPerson || null,
        phone: body.phone || null,
        email: body.email || null,
        address: body.address || null,
      },
    });
    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId,
      action: 'VENDOR_CREATE',
      resourceType: 'Vendor',
      resourceId: vendor.id,
      status: 'SUCCESS',
      req,
    });
    res.status(201).json({ success: true, data: vendor });
  }
);

// ============================================================
// MATERIALS + LIVE STOCK BALANCES + RATE HISTORY
// ============================================================

router.get(
  '/projects/:projectId/materials',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const projectId = req.params.projectId;
    const includeInactive = req.query.activeOnly === 'false';
    const materials = await prisma.material.findMany({
      where: {
        OR: [
          { projectId, ...(includeInactive ? {} : { isActive: true }) },
          ...(includeInactive
            ? []
            : [
                {
                  projectId,
                  isActive: false,
                  stockLedger: { some: { projectId } },
                },
              ]),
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
      orderBy: { code: 'asc' },
      include: {
        boqItem: { select: { id: true, itemCode: true, description: true } },
        stockLedger: {
          where: {
            OR: [{ projectId }, { toProjectId: projectId }, { fromProjectId: projectId }],
          },
          select: {
            id: true,
            projectId: true,
            fromProjectId: true,
            toProjectId: true,
            movementType: true,
            quantityDelta: true,
            unitRate: true,
            totalCost: true,
            condition: true,
            isReversed: true,
          },
        },
        rateHistory: {
          orderBy: { effectiveDate: 'desc' },
          take: 5,
          include: { vendor: { select: { name: true } } },
        },
      },
    });

    const redact = isStorekeeperFinancialRedacted(
      req.auth!.role,
      await canViewInventoryValuation(req.auth!.role)
    );

    const enriched = materials.map((m) => {
      const isCompanyPool = m.projectId === null;
      const poolSummary = computeProjectPoolMaterialSummary(m.stockLedger, projectId);
      const transferTotals = computeProjectTransferTotals(m.stockLedger, projectId);
      const summary = computeStockSummary(m.stockLedger);
      const reorderLevel = Number(m.reorderLevel);
      const currentStock = isCompanyPool ? poolSummary.remainingQty : summary.currentStock;
      const effectiveAvgUnitRate =
        summary.avgUnitRate ||
        (isCompanyPool ? resolveAllocatedUnitRate(m.stockLedger, projectId) : 0);
      return {
        id: m.id,
        code: m.code,
        name: m.name,
        nameTa: m.nameTa,
        category: m.category,
        description: m.description,
        aliases: m.aliases,
        unit: m.unit,
        defaultGstRate: Number(m.defaultGstRate),
        hsnCode: m.hsnCode,
        defaultWarehouseId: m.defaultWarehouseId,
        isCompanyPool,
        isActive: m.isActive,
        standardRate: redact ? null : Number(m.standardRate),
        reorderLevel,
        boqItem: m.boqItem,
        ...summary,
        avgUnitRate: redact ? null : effectiveAvgUnitRate,
        totalIssuedCost: redact ? null : summary.totalIssuedCost,
        totalWastedCost: redact ? null : summary.totalWastedCost,
        ...poolSummary,
        actualConsumedQty: summary.actualConsumedQty,
        issuedQty: summary.issuedQty,
        purchaseReturnQty: summary.purchaseReturnQty,
        ...transferTotals,
        currentStock,
        lowStock: currentStock <= reorderLevel,
        rateHistory: redact ? [] : m.rateHistory,
      };
    });

    res.json({ success: true, financialRedacted: redact, data: enriched });
  }
);

router.post(
  '/projects/:projectId/materials',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_REQ_PO),
  requireProjectScope('projectId'),
  validate({ body: materialSchema }),
  async (req, res) => {
    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId: req.params.projectId,
      action: 'PROJECT_MATERIAL_CREATE_BLOCKED',
      resourceType: 'Material',
      status: 'DENIED',
      req,
    });
    res.status(403).json({
      success: false,
      error:
        'All materials are centrally owned in the Company Pool. Register materials at /api/pool/materials and allocate to projects.',
    });
  }
);

router.post(
  '/projects/:projectId/materials/:materialId/rates',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_REQ_PO),
  requireProjectScope('projectId'),
  validate({ body: rateHistorySchema }),
  async (req, res) => {
    const { projectId, materialId } = req.params;
    const body = req.body as z.infer<typeof rateHistorySchema>;

    const material = await prisma.material.findFirst({
      where: { id: materialId, OR: [{ projectId }, { projectId: null }] },
    });
    if (!material) {
      res.status(404).json({ success: false, error: 'Material not found in project or company pool.' });
      return;
    }

    const entry = await prisma.$transaction(async (tx) => {
      const rateRow = await tx.materialRateHistory.create({
        data: {
          projectId,
          materialId,
          vendorId: body.vendorId || null,
          unitRate: body.unitRate,
          effectiveDate: new Date(body.effectiveDate),
          sourceRef: body.sourceRef || 'MANUAL_QUOTE',
        },
      });
      if (body.updateStandardRate && material.projectId === projectId) {
        await tx.material.update({
          where: { id: materialId },
          data: { standardRate: body.unitRate },
        });
      }
      return rateRow;
    });

    res.status(201).json({ success: true, data: entry });
  }
);

// ============================================================
// PURCHASE REQUISITIONS & ORDERS
// ============================================================

router.get(
  '/projects/:projectId/requisitions',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const reqs = await prisma.purchaseRequisition.findMany({
      where: { projectId: req.params.projectId },
      orderBy: { createdAt: 'desc' },
      include: {
        boqItem: { select: { itemCode: true, description: true } },
        items: {
          include: { material: { select: { id: true, code: true, name: true, unit: true } } },
        },
      },
    });
    res.json({ success: true, data: reqs });
  }
);

router.post(
  '/projects/:projectId/requisitions',
  authenticate,
  authorizeAny(
    PERMISSIONS.INVENTORY_REQUISITION_CREATE,
    PERMISSIONS.INVENTORY_REQ_PO,
    PERMISSIONS.INVENTORY_GRN_ISSUE,
    PERMISSIONS.INVENTORY_MANAGE
  ),
  requireProjectScope('projectId'),
  validate({ body: requisitionSchema }),
  async (req, res) => {
    const projectId = req.params.projectId;
    const body = req.body as z.infer<typeof requisitionSchema>;

    const boqCheck = await validateBoqItemsInProject(projectId, [body.boqItemId]);
    if (!boqCheck.valid) {
      res.status(400).json({ success: false, error: boqCheck.error });
      return;
    }

    const matIds = Array.from(new Set(body.items.map((i) => i.materialId)));
    const foundMats = await prisma.material.findMany({
      where: { id: { in: matIds }, isActive: true, OR: [{ projectId }, { projectId: null }] },
      select: { id: true },
    });
    if (foundMats.length !== matIds.length) {
      res.status(400).json({
        success: false,
        error: 'One or more requisition materials do not belong to this project or company pool.',
      });
      return;
    }

    const created = await prisma.purchaseRequisition.create({
      data: {
        projectId,
        reqNumber: body.reqNumber,
        boqItemId: body.boqItemId || null,
        requestedById: req.auth!.userId,
        neededByDate: body.neededByDate ? new Date(body.neededByDate) : null,
        status: RequisitionStatus.PENDING,
        notes: body.notes || null,
        items: {
          create: body.items.map((i) => ({
            materialId: i.materialId,
            quantity: i.quantity,
            estimatedRate: i.estimatedRate,
          })),
        },
      },
      include: { items: true },
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId,
      action: 'REQUISITION_CREATE',
      resourceType: 'PurchaseRequisition',
      resourceId: created.id,
      status: 'SUCCESS',
      req,
    });

    res.status(201).json({ success: true, data: created });
  }
);

router.patch(
  '/projects/:projectId/requisitions/:reqId/status',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_APPROVE),
  requireProjectScope('projectId'),
  validate({ body: z.object({ status: z.enum(['APPROVED', 'REJECTED']) }) }),
  async (req, res) => {
    const { projectId, reqId } = req.params;
    const existing = await prisma.purchaseRequisition.findFirst({ where: { id: reqId, projectId } });
    if (!existing) {
      res.status(404).json({ success: false, error: 'Requisition not found.' });
      return;
    }
    if (existing.requestedById === req.auth!.userId && req.auth!.role !== UserRole.ADMIN) {
      res.status(403).json({
        success: false,
        error: 'Segregation of duties: requisition creator cannot approve their own request.',
      });
      return;
    }
    if (existing.status === RequisitionStatus.ORDERED || existing.status === RequisitionStatus.REJECTED) {
      res.status(400).json({
        success: false,
        error: `Requisition ${existing.reqNumber} is already ${existing.status} and cannot transition.`,
      });
      return;
    }
    if (req.body.status === 'REJECTED') {
      const linkedPo = await prisma.purchaseOrder.findFirst({
        where: { requisitionId: reqId },
        select: { id: true, poNumber: true },
      });
      if (linkedPo) {
        res.status(409).json({
          success: false,
          error: `Cannot reject requisition linked to PO ${linkedPo.poNumber}.`,
        });
        return;
      }
    }

    const updated = await prisma.purchaseRequisition.update({
      where: { id: reqId },
      data: {
        status: req.body.status as RequisitionStatus,
        ...(req.body.status === 'APPROVED'
          ? { approvedById: req.auth!.userId, approvedAt: new Date() }
          : {}),
      },
    });
    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId,
      action: `REQUISITION_${req.body.status}`,
      resourceType: 'PurchaseRequisition',
      resourceId: reqId,
      status: 'SUCCESS',
      beforeState: { status: existing.status },
      afterState: { status: updated.status },
      req,
    });
    res.json({ success: true, data: updated });
  }
);

router.get(
  '/projects/:projectId/purchase-orders',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const pos = await prisma.purchaseOrder.findMany({
      where: { projectId: req.params.projectId },
      orderBy: { orderDate: 'desc' },
      include: {
        vendor: { select: { id: true, name: true, phone: true, gstNumber: true } },
        warehouse: { select: { id: true, code: true, name: true } },
        items: {
          include: { material: { select: { id: true, code: true, name: true, unit: true } } },
        },
        grns: { select: { id: true, grnNumber: true, receivedDate: true } },
      },
    });
    const redact = isStorekeeperFinancialRedacted(
      req.auth!.role,
      await canViewInventoryValuation(req.auth!.role)
    );
    const data = redact
      ? pos.map((po) => ({
          ...po,
          taxableAmount: null,
          gstAmount: null,
          totalAmount: null,
          items: po.items.map((it) => ({
            ...it,
            unitRate: null,
            taxableAmount: null,
            gstAmount: null,
            totalAmount: null,
          })),
        }))
      : pos;
    res.json({ success: true, financialRedacted: redact, data });
  }
);

router.post(
  '/projects/:projectId/purchase-orders',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_REQ_PO),
  requireProjectScope('projectId'),
  validate({ body: poSchema }),
  async (req, res) => {
    const projectId = req.params.projectId;
    const body = req.body as z.infer<typeof poSchema>;

    const orderDt = new Date(body.orderDate);
    if (Number.isNaN(orderDt.getTime())) {
      res.status(400).json({ success: false, error: 'Invalid PO order date.' });
      return;
    }

    const vendor = await prisma.vendor.findFirst({
      where: { id: body.vendorId, isActive: true, OR: [{ projectId }, { projectId: null }] },
      select: { id: true },
    });
    if (!vendor) {
      res.status(404).json({ success: false, error: 'Selected active supplier not found.' });
      return;
    }

    const dupPo = await prisma.purchaseOrder.findFirst({
      where: { projectId, poNumber: body.poNumber },
      select: { id: true },
    });
    if (dupPo) {
      res.status(409).json({ success: false, error: `PO number ${body.poNumber} already exists in this project.` });
      return;
    }

    if (body.requisitionId) {
      const reqRec = await prisma.purchaseRequisition.findFirst({
        where: { id: body.requisitionId, projectId },
        select: { id: true, status: true },
      });
      if (!reqRec) {
        res.status(404).json({ success: false, error: 'Referenced purchase requisition not found in project.' });
        return;
      }
      if (reqRec.status !== RequisitionStatus.APPROVED) {
        res.status(400).json({
          success: false,
          error: `Purchase Requisition must be APPROVED before generating a PO (current: ${reqRec.status}).`,
        });
        return;
      }
    }

    const matIds = Array.from(new Set(body.items.map((i) => i.materialId)));
    const foundMats = await prisma.material.findMany({
      where: { id: { in: matIds }, isActive: true, OR: [{ projectId }, { projectId: null }] },
      select: { id: true, code: true, name: true, unit: true, defaultGstRate: true },
    });
    if (foundMats.length !== matIds.length) {
      res.status(400).json({
        success: false,
        error: 'One or more PO materials do not belong to this project or company pool.',
      });
      return;
    }
    const matMap = new Map(foundMats.map((m) => [m.id, m]));

    let poTaxable = 0;
    let poGst = 0;
    let poTotal = 0;
    const itemCreates = body.items.map((i) => {
      const mat = matMap.get(i.materialId)!;
      const calc = computeTaxBreakdown(i.orderedQty, i.unitRate, i.gstRate, body.taxMode);
      poTaxable += calc.taxableAmount;
      poGst += calc.gstAmount;
      poTotal += calc.totalAmount;
      return {
        materialId: i.materialId,
        itemCodeSnapshot: mat.code,
        descriptionSnapshot: mat.name,
        unitSnapshot: mat.unit,
        orderedQty: i.orderedQty,
        unitRate: i.unitRate,
        gstRate: i.gstRate,
        taxableAmount: calc.taxableAmount,
        gstAmount: calc.gstAmount,
        totalAmount: calc.totalAmount,
      };
    });

    const created = await prisma.$transaction(async (tx) => {
      const po = await tx.purchaseOrder.create({
        data: {
          projectId,
          warehouseId: body.warehouseId || null,
          poNumber: body.poNumber,
          vendorId: body.vendorId,
          requisitionId: body.requisitionId || null,
          orderDate: orderDt,
          expectedDate: body.expectedDate ? new Date(body.expectedDate) : null,
          paymentTerms: body.paymentTerms || null,
          status: PurchaseOrderStatus.ISSUED,
          taxMode: body.taxMode,
          taxableAmount: Math.round(poTaxable * 100) / 100,
          gstAmount: Math.round(poGst * 100) / 100,
          totalAmount: Math.round(poTotal * 100) / 100,
          remarks: body.remarks || null,
          createdById: req.auth!.userId,
          items: { create: itemCreates },
        },
        include: { items: true, vendor: true },
      });

      if (body.requisitionId) {
        await tx.purchaseRequisition.updateMany({
          where: { id: body.requisitionId, projectId },
          data: { status: RequisitionStatus.ORDERED },
        });
      }

      return po;
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId,
      action: 'PO_CREATE',
      resourceType: 'PurchaseOrder',
      resourceId: created.id,
      status: 'SUCCESS',
      req,
    });

    res.status(201).json({ success: true, data: created });
  }
);

router.patch(
  '/projects/:projectId/purchase-orders/:poId/cancel',
  authenticate,
  authorizeAny(PERMISSIONS.INVENTORY_APPROVE, PERMISSIONS.INVENTORY_REQ_PO),
  requireProjectScope('projectId'),
  async (req, res) => {
    const { projectId, poId } = req.params;
    const po = await prisma.purchaseOrder.findFirst({
      where: { id: poId, projectId },
      include: { grns: { where: { status: 'POSTED' }, select: { id: true } } },
    });
    if (!po) {
      res.status(404).json({ success: false, error: 'Purchase Order not found in project.' });
      return;
    }
    if (po.grns.length > 0 || po.status === PurchaseOrderStatus.COMPLETED) {
      res.status(400).json({ success: false, error: 'Cannot cancel a Purchase Order with posted GRNs or COMPLETED status.' });
      return;
    }
    const updated = await prisma.purchaseOrder.update({
      where: { id: po.id },
      data: { status: PurchaseOrderStatus.CANCELLED },
    });
    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId,
      action: 'PO_CANCEL',
      resourceType: 'PurchaseOrder',
      resourceId: po.id,
      status: 'SUCCESS',
      req,
    });
    res.json({ success: true, data: updated });
  }
);

// ============================================================
// GOODS RECEIPT NOTES (GRNs) + IMMUTABLE STOCK LEDGER RECEIPT
// ============================================================

router.get(
  '/projects/:projectId/grns',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const grns = await prisma.goodsReceiptNote.findMany({
      where: { projectId: req.params.projectId },
      orderBy: { receivedDate: 'desc' },
      include: {
        vendor: { select: { id: true, name: true, gstNumber: true } },
        warehouse: { select: { id: true, code: true, name: true } },
        po: { select: { id: true, poNumber: true } },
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
  '/projects/:projectId/grns',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_GRN_ISSUE),
  requireProjectScope('projectId'),
  validate({ body: grnSchema }),
  async (req, res) => {
    const projectId = req.params.projectId;
    const body = req.body as z.infer<typeof grnSchema>;

    const receivedDt = new Date(body.receivedDate);
    if (Number.isNaN(receivedDt.getTime())) {
      res.status(400).json({ success: false, error: 'Invalid GRN received date.' });
      return;
    }

    for (const item of body.items) {
      if (item.acceptedQty + item.rejectedQty > item.deliveredQty + 0.0001) {
        res.status(400).json({
          success: false,
          error: 'Accepted + rejected quantity cannot exceed delivered quantity.',
        });
        return;
      }
    }

    const vendor = await prisma.vendor.findFirst({
      where: { id: body.vendorId, isActive: true, OR: [{ projectId }, { projectId: null }] },
      select: { id: true },
    });
    if (!vendor) {
      res.status(404).json({ success: false, error: 'Selected active supplier not found.' });
      return;
    }

    const dupGrn = await prisma.goodsReceiptNote.findFirst({
      where: { projectId, grnNumber: body.grnNumber },
      select: { id: true },
    });
    if (dupGrn) {
      res.status(409).json({ success: false, error: `GRN number ${body.grnNumber} already exists in project.` });
      return;
    }

    if (body.invoiceNumber && body.invoiceNumber.trim()) {
      const dupInv = await prisma.goodsReceiptNote.findFirst({
        where: {
          vendorId: body.vendorId,
          invoiceNumber: body.invoiceNumber.trim(),
          status: { not: 'REVERSED' },
        },
        select: { id: true, grnNumber: true },
      });
      if (dupInv) {
        res.status(409).json({
          success: false,
          error: `Duplicate invoice ${body.invoiceNumber.trim()} already recorded on GRN ${dupInv.grnNumber}.`,
        });
        return;
      }
    }

    const matIds = Array.from(new Set(body.items.map((i) => i.materialId)));
    const foundMats = await prisma.material.findMany({
      where: { id: { in: matIds }, isActive: true, OR: [{ projectId }, { projectId: null }] },
      select: { id: true, code: true, name: true, unit: true, defaultGstRate: true },
    });
    if (foundMats.length !== matIds.length) {
      res.status(400).json({
        success: false,
        error: 'One or more GRN materials do not belong to this project or company pool.',
      });
      return;
    }
    const matMap = new Map(foundMats.map((m) => [m.id, m]));

    if (body.poId) {
      const po = await prisma.purchaseOrder.findFirst({
        where: { id: body.poId, projectId },
        include: { items: true, grns: { where: { status: { not: 'REVERSED' } }, include: { items: true } } },
      });
      if (!po) {
        res.status(404).json({ success: false, error: 'Referenced Purchase Order not found in project.' });
        return;
      }
      if (po.vendorId !== body.vendorId) {
        res.status(400).json({ success: false, error: 'GRN vendor must match referenced Purchase Order vendor.' });
        return;
      }
      if (po.status === PurchaseOrderStatus.CANCELLED || po.status === PurchaseOrderStatus.COMPLETED) {
        res.status(400).json({ success: false, error: `Purchase Order ${po.poNumber} is ${po.status}.` });
        return;
      }
      const orderedByMat = new Map<string, number>();
      for (const pi of po.items) {
        orderedByMat.set(pi.materialId, (orderedByMat.get(pi.materialId) || 0) + Number(pi.orderedQty));
      }
      const priorByMat = new Map<string, number>();
      for (const g of po.grns) {
        for (const gi of g.items) {
          priorByMat.set(gi.materialId, (priorByMat.get(gi.materialId) || 0) + Number(gi.acceptedQty));
        }
      }
      const newByMat = new Map<string, number>();
      for (const line of body.items) {
        newByMat.set(line.materialId, (newByMat.get(line.materialId) || 0) + line.acceptedQty);
      }
      for (const [mId, newAcc] of newByMat.entries()) {
        const ordered = orderedByMat.get(mId);
        if (ordered === undefined) {
          res.status(400).json({ success: false, error: 'GRN includes material not ordered on referenced PO.' });
          return;
        }
        const prior = priorByMat.get(mId) || 0;
        if (prior + newAcc > ordered + 0.001) {
          const mat = matMap.get(mId);
          res.status(400).json({
            success: false,
            error: `Over-receipt blocked for ${mat?.name || mId}: ordered ${ordered}, previously accepted ${prior}, new accepted ${newAcc}.`,
          });
          return;
        }
      }
    }

    let grnTaxable = 0;
    let grnGst = 0;
    let grnTotal = 0;
    const itemDiscrepancyNotes: string[] = [];
    const grnItemCreates = body.items.map((item) => {
      const mat = matMap.get(item.materialId)!;
      const calc = computeTaxBreakdown(item.acceptedQty, item.unitRate, item.gstRate, body.taxMode);
      grnTaxable += calc.taxableAmount;
      grnGst += calc.gstAmount;
      grnTotal += calc.totalAmount;
      const discNote = item.discrepancyNotes?.trim();
      if (discNote) {
        itemDiscrepancyNotes.push(`${mat.code}: ${discNote}`);
      }
      return {
        materialId: item.materialId,
        poItemId: item.poItemId || null,
        itemCodeSnapshot: mat.code,
        descriptionSnapshot: mat.name,
        unitSnapshot: mat.unit,
        orderedQty: item.orderedQty,
        deliveredQty: item.deliveredQty,
        acceptedQty: item.acceptedQty,
        rejectedQty: item.rejectedQty,
        shortageQty: item.shortageQty ?? Math.max(0, item.orderedQty - item.deliveredQty),
        qualityStatus: determineGrnQualityStatus(item.deliveredQty, item.acceptedQty, item.rejectedQty),
        unitRate: item.unitRate,
        gstRate: item.gstRate,
        taxableAmount: calc.taxableAmount,
        gstAmount: calc.gstAmount,
        totalAmount: calc.totalAmount,
        batchNo: item.batchNo || null,
        remarks: item.remarks || null,
      };
    });
    const headerDiscrepancyNotes =
      itemDiscrepancyNotes.length > 0 ? itemDiscrepancyNotes.join('; ') : null;

    const created = await runLockedTransaction(async (tx) => {
      const grn = await tx.goodsReceiptNote.create({
        data: {
          projectId,
          warehouseId: body.warehouseId || null,
          poId: body.poId || null,
          vendorId: body.vendorId,
          grnNumber: body.grnNumber,
          receiptType: 'PROJECT_DIRECT',
          receivedDate: receivedDt,
          invoiceNumber: body.invoiceNumber?.trim() || null,
          invoiceDate: body.invoiceDate ? new Date(body.invoiceDate) : null,
          vehicleNo: body.vehicleNo || null,
          challanNo: body.challanNo || null,
          taxMode: body.taxMode,
          taxableAmount: Math.round(grnTaxable * 100) / 100,
          gstAmount: Math.round(grnGst * 100) / 100,
          totalAmount: Math.round(grnTotal * 100) / 100,
          status: 'POSTED',
          verifiedById: req.auth!.userId,
          discrepancyNotes: headerDiscrepancyNotes,
          notes: body.notes || null,
          attachments: body.attachments || undefined,
          items: { create: grnItemCreates },
        },
        include: { items: true },
      });

      for (let idx = 0; idx < grn.items.length; idx++) {
        const item = grn.items[idx];
        const reqItem = body.items[idx];
        if (Number(item.acceptedQty) > 0) {
          await lockRowForUpdate(tx, 'Material', item.materialId);
          const accepted = Number(item.acceptedQty);
          const rate = Number(item.unitRate);
          const mat = matMap.get(item.materialId)!;
          await tx.materialStockLedger.create({
            data: {
              projectId,
              locationId: body.locationId || null,
              warehouseId: body.warehouseId || null,
              vendorId: body.vendorId,
              materialId: item.materialId,
              movementType: StockMovementType.GRN_RECEIPT,
              voucherNumber: grn.grnNumber,
              invoiceNumber: grn.invoiceNumber,
              quantityDelta: accepted,
              unitRate: rate,
              gstRate: Number(item.gstRate),
              taxableAmount: Number(item.taxableAmount),
              gstAmount: Number(item.gstAmount),
              totalCost: Math.round(accepted * rate * 100) / 100,
              batchNo: reqItem?.batchNo || null,
              materialCodeSnapshot: mat.code,
              materialNameSnapshot: mat.name,
              unitSnapshot: mat.unit,
              referenceType: 'GRN',
              referenceId: grn.id,
              recordedById: req.auth!.userId,
              remarks: `GRN ${grn.grnNumber}${body.challanNo ? ` / Challan ${body.challanNo}` : ''}`,
            },
          });

          if (rate > 0) {
            await tx.materialRateHistory.create({
              data: {
                projectId,
                materialId: item.materialId,
                vendorId: body.vendorId,
                unitRate: rate,
                effectiveDate: receivedDt,
                sourceRef: grn.grnNumber,
              },
            });
          }
        }
      }

      if (body.poId) {
        const po = await tx.purchaseOrder.findFirst({
          where: { id: body.poId, projectId },
          include: {
            items: true,
            grns: { where: { status: { not: 'REVERSED' } }, include: { items: true } },
          },
        });
        if (po) {
          const acceptedMap = new Map<string, number>();
          let totalAcceptedAcrossGrns = 0;
          for (const g of po.grns) {
            for (const gi of g.items) {
              const acc = Number(gi.acceptedQty);
              totalAcceptedAcrossGrns += acc;
              acceptedMap.set(gi.materialId, (acceptedMap.get(gi.materialId) || 0) + acc);
            }
          }
          const allFulfilled = po.items.every(
            (pi) => (acceptedMap.get(pi.materialId) || 0) >= Number(pi.orderedQty) - 0.001
          );
          await tx.purchaseOrder.update({
            where: { id: po.id },
            data: {
              status: allFulfilled
                ? PurchaseOrderStatus.COMPLETED
                : totalAcceptedAcrossGrns > 0
                  ? PurchaseOrderStatus.PARTIAL_RECEIVED
                  : po.status,
            },
          });
        }
      }

      return grn;
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId,
      action: 'GRN_CREATE',
      resourceType: 'GoodsReceiptNote',
      resourceId: created.id,
      status: 'SUCCESS',
      req,
    });

    res.status(201).json({ success: true, data: created });
  }
);

// ============================================================
// STOCK MOVEMENTS (ISSUE, RETURN, WASTE) & RECONCILIATION
// ============================================================

router.get(
  '/projects/:projectId/materials/:materialId/history',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const { projectId, materialId } = req.params;
    const material = await prisma.material.findFirst({
      where: { id: materialId, OR: [{ projectId }, { projectId: null }] },
      include: {
        stockLedger: {
          where: {
            OR: [{ projectId }, { toProjectId: projectId }, { fromProjectId: projectId }],
          },
          orderBy: { occurredAt: 'desc' },
          include: {
            location: { select: { code: true, name: true } },
            boqItem: { select: { itemCode: true, description: true } },
          },
        },
      },
    });
    if (!material) {
      res.status(404).json({ success: false, error: 'Material not found in project.' });
      return;
    }
    const canSeeValuation = await canViewInventoryValuation(req.auth!.role);
    const financialRedacted = isStorekeeperFinancialRedacted(req.auth!.role, canSeeValuation);
    const isCompanyPool = material.projectId === null;
    const rawSummary = isCompanyPool
      ? computeProjectPoolMaterialSummary(material.stockLedger, projectId)
      : computeStockSummary(material.stockLedger);
    const summary =
      financialRedacted && !isCompanyPool
        ? {
            ...rawSummary,
            avgUnitRate: null,
            totalIssuedCost: null,
            totalWastedCost: null,
          }
        : rawSummary;
    const ledger = financialRedacted
      ? material.stockLedger.map((r) => ({
          ...r,
          unitRate: null,
          taxableAmount: null,
          gstAmount: null,
          totalCost: null,
        }))
      : material.stockLedger;
    res.json({
      success: true,
      financialRedacted,
      data: {
        material: {
          id: material.id,
          code: material.code,
          name: material.name,
          nameTa: material.nameTa,
          unit: material.unit,
          isCompanyPool,
        },
        summary,
        ledger,
      },
    });
  }
);

router.get(
  '/projects/:projectId/ledger',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const projectId = req.params.projectId;
    const materialId = typeof req.query.materialId === 'string' ? req.query.materialId : undefined;
    const movementType = typeof req.query.movementType === 'string' ? req.query.movementType : undefined;
    const fromDate = typeof req.query.fromDate === 'string' ? new Date(req.query.fromDate) : null;
    const toDate = typeof req.query.toDate === 'string' ? new Date(req.query.toDate) : null;

    const occurredFilter: { gte?: Date; lte?: Date } = {};
    if (fromDate && !Number.isNaN(fromDate.getTime())) occurredFilter.gte = fromDate;
    if (toDate && !Number.isNaN(toDate.getTime())) {
      toDate.setHours(23, 59, 59, 999);
      occurredFilter.lte = toDate;
    }

    const rows = await prisma.materialStockLedger.findMany({
      where: {
        OR: [{ projectId }, { toProjectId: projectId }, { fromProjectId: projectId }],
        ...(materialId ? { materialId } : {}),
        ...(movementType ? { movementType: movementType as StockMovementType } : {}),
        ...(Object.keys(occurredFilter).length > 0 ? { occurredAt: occurredFilter } : {}),
      },
      orderBy: { occurredAt: 'desc' },
      take: 250,
      include: {
        material: { select: { code: true, name: true, unit: true } },
        boqItem: { select: { itemCode: true, description: true } },
        location: { select: { code: true, name: true } },
        warehouse: { select: { code: true, name: true } },
        report: { select: { id: true, reportDate: true } },
      },
    });

    const redact = isStorekeeperFinancialRedacted(
      req.auth!.role,
      await canViewInventoryValuation(req.auth!.role)
    );
    const data = redact
      ? rows.map((r) => ({
          ...r,
          unitRate: null,
          taxableAmount: null,
          gstAmount: null,
          totalCost: null,
        }))
      : rows;
    res.json({ success: true, financialRedacted: redact, data });
  }
);

router.post(
  '/projects/:projectId/stock-movement',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_GRN_ISSUE),
  requireProjectScope('projectId'),
  validate({ body: stockMovementSchema }),
  async (req, res) => {
    const projectId = req.params.projectId;
    const body = req.body as z.infer<typeof stockMovementSchema>;

    if (body.clientSyncId) {
      const existing = await prisma.materialStockLedger.findUnique({
        where: { clientSyncId: body.clientSyncId },
      });
      if (existing) {
        if (isDifferentProjectRecord(existing.projectId, projectId)) {
          sendClientSyncProjectConflict(res);
          return;
        }
        res.json({ success: true, deduplicated: true, data: existing });
        return;
      }
    }

    const boqCheck = await validateBoqItemsInProject(projectId, [body.boqItemId]);
    if (!boqCheck.valid) {
      res.status(400).json({ success: false, error: boqCheck.error });
      return;
    }

    if (body.reportId) {
      const dsr = await prisma.dailySiteReport.findFirst({
        where: { id: body.reportId, projectId },
        select: { id: true },
      });
      if (!dsr) {
        res.status(400).json({ success: false, error: 'Referenced Daily Site Report does not belong to this project.' });
        return;
      }
    }

    const { material, entry, delta, totalCost } = await runLockedTransaction(async (tx) => {
      await lockRowForUpdate(tx, 'Material', body.materialId);
      const mat = await tx.material.findFirst({
        where: {
          id: body.materialId,
          isActive: true,
          OR: [{ projectId }, { projectId: null }],
        },
        include: {
          stockLedger: {
            where: {
              OR: [{ projectId }, { toProjectId: projectId }, { fromProjectId: projectId }],
            },
            select: {
              projectId: true,
              fromProjectId: true,
              toProjectId: true,
              movementType: true,
              quantityDelta: true,
              unitRate: true,
              totalCost: true,
              condition: true,
              isReversed: true,
            },
          },
        },
      });
      if (!mat) {
        throw new HttpError(404, 'Material not found in project or company pool.');
      }

      const isCompanyPool = mat.projectId === null;
      const poolSummary = computeProjectPoolMaterialSummary(mat.stockLedger, projectId);
      const summary = computeStockSummary(mat.stockLedger);
      const availableRemaining = isCompanyPool ? poolSummary.remainingQty : summary.currentStock;
      const movementType = body.movementType as StockMovementType;
      const normalizedDelta = normalizeLedgerDelta(movementType, body.quantity);

      if (movementType === StockMovementType.SITE_RECEIPT) {
        if (!isCompanyPool) {
          throw new HttpError(
            400,
            'Direct project materials must be received via GRN or Opening stock; Site Receipt confirms company pool allocations only.'
          );
        }
        if (poolSummary.receivedQty + body.quantity > poolSummary.allocatedQty + 0.001) {
          throw new HttpError(
            400,
            `Site receipt (${poolSummary.receivedQty + body.quantity}) cannot exceed allocated quantity (${poolSummary.allocatedQty}).`
          );
        }
      }

      const reducesProjectStock =
        movementType === StockMovementType.SITE_ISSUE ||
        movementType === StockMovementType.CONSUMPTION ||
        movementType === StockMovementType.PURCHASE_RETURN ||
        movementType === StockMovementType.WASTE ||
        (isCompanyPool && movementType === StockMovementType.RETURN);

      if (reducesProjectStock && body.quantity > availableRemaining + 0.001) {
        throw new HttpError(
          400,
          `Insufficient stock for ${mat.name}: available ${availableRemaining} ${mat.unit}, requested ${body.quantity}.`
        );
      }

      const condUpper = (body.condition || '').toUpperCase();
      const isUsablePoolReturn =
        isCompanyPool &&
        movementType === StockMovementType.RETURN &&
        condUpper !== 'DAMAGED' &&
        condUpper !== 'REJECTED';

      let defaultUnitRate = summary.avgUnitRate || Number(mat.standardRate);
      if (isCompanyPool && movementType === StockMovementType.SITE_RECEIPT) {
        const allocRate = resolveAllocatedUnitRate(mat.stockLedger, projectId);
        if (allocRate > 0) {
          defaultUnitRate = allocRate;
        } else if (defaultUnitRate === 0) {
          const centralRows = await tx.materialStockLedger.findMany({
            where: { materialId: body.materialId, projectId: null },
            select: {
              projectId: true,
              fromProjectId: true,
              toProjectId: true,
              movementType: true,
              quantityDelta: true,
              unitRate: true,
              totalCost: true,
              condition: true,
              isReversed: true,
            },
          });
          const poolAvg = computeCompanyPoolSummary(centralRows).avgUnitRate;
          if (poolAvg > 0) defaultUnitRate = poolAvg;
        }
      }
      const unitRate = body.unitRate ?? defaultUnitRate;
      const cost = Math.round(Math.abs(normalizedDelta) * unitRate * 100) / 100;

      const createdEntry = await tx.materialStockLedger.create({
        data: {
          projectId,
          locationId: body.locationId || null,
          warehouseId: body.warehouseId || null,
          vendorId: body.vendorId || null,
          fromProjectId: isCompanyPool && movementType === StockMovementType.RETURN ? projectId : null,
          toProjectId: isUsablePoolReturn ? null : undefined,
          materialId: body.materialId,
          boqItemId: body.boqItemId || mat.boqItemId || null,
          reportId: body.reportId || null,
          movementType,
          voucherNumber: body.voucherNumber || null,
          condition: body.condition || null,
          reasonCode: body.reasonCode || null,
          recipientName: body.recipientName || null,
          quantityDelta: normalizedDelta,
          unitRate,
          taxableAmount: cost,
          totalCost: cost,
          batchNo: body.batchNo || null,
          materialCodeSnapshot: mat.code,
          materialNameSnapshot: mat.name,
          unitSnapshot: mat.unit,
          referenceType: body.movementType,
          reason: body.reason || null,
          remarks: body.remarks || body.reason || null,
          occurredAt: body.occurredAt ? new Date(body.occurredAt) : undefined,
          recordedById: req.auth!.userId,
          clientSyncId: body.clientSyncId || null,
        },
      });

      return { material: mat, entry: createdEntry, delta: normalizedDelta, totalCost: cost };
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId,
      action: `STOCK_${body.movementType}`,
      resourceType: 'MaterialStockLedger',
      resourceId: entry.id,
      status: 'SUCCESS',
      afterState: entry,
      req,
      metadata: { materialCode: material.code, delta, totalCost, reason: body.reason || null },
    });

    res.status(201).json({ success: true, data: entry });
  }
);

router.post(
  '/projects/:projectId/stock-movements/bulk',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_GRN_ISSUE),
  requireProjectScope('projectId'),
  validate({ body: bulkStockMovementSchema }),
  async (req, res) => {
    const projectId = req.params.projectId;
    const body = req.body as z.infer<typeof bulkStockMovementSchema>;

    const boqIds = body.items.map((i) => i.boqItemId).filter(Boolean) as string[];
    const boqCheck = await validateBoqItemsInProject(projectId, boqIds);
    if (!boqCheck.valid) {
      res.status(400).json({ success: false, error: boqCheck.error });
      return;
    }

    if (body.reportId) {
      const dsr = await prisma.dailySiteReport.findFirst({
        where: { id: body.reportId, projectId },
        select: { id: true },
      });
      if (!dsr) {
        res.status(400).json({ success: false, error: 'Referenced Daily Site Report does not belong to this project.' });
        return;
      }
    }

    const syncIds = body.items.map((i) => i.clientSyncId).filter(Boolean) as string[];
    const existingSyncMap = new Map<string, any>();
    if (syncIds.length > 0 && prisma.materialStockLedger.findMany) {
      const existingRows = await prisma.materialStockLedger.findMany({
        where: { clientSyncId: { in: syncIds } },
      });
      for (const ex of existingRows) {
        if (ex.clientSyncId) {
          if (isDifferentProjectRecord(ex.projectId, projectId)) {
            sendClientSyncProjectConflict(res);
            return;
          }
          existingSyncMap.set(ex.clientSyncId, ex);
        }
      }
    }

    const matIds = Array.from(new Set(body.items.map((i) => i.materialId)));
    const materials = await prisma.material.findMany({
      where: { id: { in: matIds }, isActive: true, OR: [{ projectId }, { projectId: null }] },
      include: {
        stockLedger: {
          where: { OR: [{ projectId }, { toProjectId: projectId }, { fromProjectId: projectId }] },
          select: {
            projectId: true,
            fromProjectId: true,
            toProjectId: true,
            movementType: true,
            quantityDelta: true,
            unitRate: true,
            totalCost: true,
            condition: true,
            isReversed: true,
          },
        },
      },
    });
    if (materials.length !== matIds.length) {
      res.status(400).json({ success: false, error: 'One or more materials do not belong to this project or company pool.' });
      return;
    }
    const matMap = new Map(materials.map((m) => [m.id, m]));
    const simRemaining = new Map<string, number>();
    const simPoolRec = new Map<string, { rec: number; alloc: number }>();

    for (const m of materials) {
      const ps = computeProjectPoolMaterialSummary(m.stockLedger, projectId);
      const ss = computeStockSummary(m.stockLedger);
      simRemaining.set(m.id, m.projectId === null ? ps.remainingQty : ss.currentStock);
      simPoolRec.set(m.id, { rec: ps.receivedQty, alloc: ps.allocatedQty });
    }

    for (const row of body.items) {
      const m = matMap.get(row.materialId)!;
      const isPool = m.projectId === null;
      if (row.movementType === 'SITE_RECEIPT') {
        if (!isPool) {
          res.status(400).json({ success: false, error: `${m.code}: Site Receipt is only valid for company pool allocations.` });
          return;
        }
        const pr = simPoolRec.get(m.id)!;
        if (pr.rec + row.quantity > pr.alloc + 0.001) {
          res.status(400).json({ success: false, error: `${m.code}: Site receipt exceeds allocated quantity (${pr.alloc}).` });
          return;
        }
        pr.rec += row.quantity;
        simRemaining.set(m.id, (simRemaining.get(m.id) || 0) + row.quantity);
      } else if (
        row.movementType === 'SITE_ISSUE' ||
        row.movementType === 'CONSUMPTION' ||
        row.movementType === 'PURCHASE_RETURN' ||
        row.movementType === 'WASTE' ||
        (isPool && row.movementType === 'RETURN')
      ) {
        const rem = simRemaining.get(m.id) || 0;
        if (row.quantity > rem + 0.001) {
          res.status(400).json({
            success: false,
            error: `Insufficient stock for ${m.name}: remaining ${rem} ${m.unit}, requested ${row.quantity}.`,
          });
          return;
        }
        simRemaining.set(m.id, rem - row.quantity);
      } else if (row.movementType === 'RETURN') {
        simRemaining.set(m.id, (simRemaining.get(m.id) || 0) + row.quantity);
      }
    }

    const created = await prisma.$transaction(async (tx) => {
      const rows = [];
      for (const row of body.items) {
        if (row.clientSyncId && existingSyncMap.has(row.clientSyncId)) {
          rows.push(existingSyncMap.get(row.clientSyncId));
          continue;
        }
        const m = matMap.get(row.materialId)!;
        const isPool = m.projectId === null;
        const mType = row.movementType as StockMovementType;
        const delta = normalizeLedgerDelta(mType, row.quantity);
        const ss = computeStockSummary(m.stockLedger);
        let defaultUnitRate = ss.avgUnitRate || Number(m.standardRate);
        if (isPool && mType === StockMovementType.SITE_RECEIPT) {
          const allocRate = resolveAllocatedUnitRate(m.stockLedger, projectId);
          if (allocRate > 0) {
            defaultUnitRate = allocRate;
          } else if (defaultUnitRate === 0) {
            const centralRows = await tx.materialStockLedger.findMany({
              where: { materialId: m.id, projectId: null },
              select: {
                projectId: true,
                fromProjectId: true,
                toProjectId: true,
                movementType: true,
                quantityDelta: true,
                unitRate: true,
                totalCost: true,
                condition: true,
                isReversed: true,
              },
            });
            const poolAvg = computeCompanyPoolSummary(centralRows).avgUnitRate;
            if (poolAvg > 0) defaultUnitRate = poolAvg;
          }
        }
        const unitRate = row.unitRate ?? defaultUnitRate;
        const totalCost = Math.round(Math.abs(delta) * unitRate * 100) / 100;
        const condUpper = (row.condition || '').toUpperCase();
        const isUsablePoolReturn =
          isPool && mType === StockMovementType.RETURN && condUpper !== 'DAMAGED' && condUpper !== 'REJECTED';

        rows.push(
          await tx.materialStockLedger.create({
            data: {
              projectId,
              warehouseId: row.warehouseId || body.warehouseId || null,
              vendorId: row.vendorId || null,
              fromProjectId: isPool && mType === StockMovementType.RETURN ? projectId : null,
              toProjectId: isUsablePoolReturn ? null : undefined,
              materialId: m.id,
              boqItemId: row.boqItemId || m.boqItemId || null,
              reportId: row.reportId || body.reportId || null,
              movementType: mType,
              voucherNumber: row.voucherNumber || body.voucherNumber || null,
              condition: row.condition || null,
              reasonCode: row.reasonCode || null,
              recipientName: row.recipientName || null,
              quantityDelta: delta,
              unitRate,
              taxableAmount: totalCost,
              totalCost,
              materialCodeSnapshot: m.code,
              materialNameSnapshot: m.name,
              unitSnapshot: m.unit,
              referenceType: `BULK_${mType}`,
              remarks: row.remarks || null,
              occurredAt: row.occurredAt ? new Date(row.occurredAt) : body.occurredAt ? new Date(body.occurredAt) : undefined,
              recordedById: req.auth!.userId,
              clientSyncId: row.clientSyncId || null,
            },
          })
        );
      }
      return rows;
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId,
      action: 'STOCK_BULK_MOVEMENT',
      resourceType: 'MaterialStockLedger',
      resourceId: projectId,
      status: 'SUCCESS',
      req,
      metadata: { count: created.length },
    });

    res.status(201).json({ success: true, count: created.length, data: created });
  }
);

router.post(
  '/projects/:projectId/reconcile',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_GRN_ISSUE),
  requireProjectScope('projectId'),
  validate({ body: reconcileSchema }),
  async (req, res) => {
    const projectId = req.params.projectId;
    const body = req.body as z.infer<typeof reconcileSchema>;

    const result = await runLockedTransaction(async (tx) => {
      await lockRowForUpdate(tx, 'Material', body.materialId);
      const material = await tx.material.findFirst({
        where: { id: body.materialId, OR: [{ projectId }, { projectId: null }] },
        include: {
          stockLedger: {
            where: {
              OR: [{ projectId }, { toProjectId: projectId }, { fromProjectId: projectId }],
            },
            select: {
              projectId: true,
              fromProjectId: true,
              toProjectId: true,
              movementType: true,
              quantityDelta: true,
              unitRate: true,
              totalCost: true,
              condition: true,
              isReversed: true,
            },
          },
        },
      });
      if (!material) {
        throw new HttpError(404, 'Material not found in project or company pool.');
      }

      const isCompanyPool = material.projectId === null;
      const poolSummary = computeProjectPoolMaterialSummary(material.stockLedger, projectId);
      const summary = computeStockSummary(material.stockLedger);
      const bookStock = isCompanyPool ? poolSummary.remainingQty : summary.currentStock;
      const variance = Math.round((body.physicalCount - bookStock) * 1000) / 1000;
      const rate = summary.avgUnitRate || Number(material.standardRate);

      if (Math.abs(variance) < 0.001) {
        return { material, bookStock, variance: 0, adj: null };
      }

      const adj = await tx.materialStockLedger.create({
        data: {
          projectId,
          warehouseId: body.warehouseId || material.defaultWarehouseId || null,
          materialId: body.materialId,
          movementType: StockMovementType.RECONCILIATION_ADJ,
          reasonCode: body.reasonCode || 'PHYSICAL_COUNT',
          quantityDelta: variance,
          unitRate: rate,
          taxableAmount: Math.round(Math.abs(variance) * rate * 100) / 100,
          totalCost: Math.round(Math.abs(variance) * rate * 100) / 100,
          materialCodeSnapshot: material.code,
          materialNameSnapshot: material.name,
          unitSnapshot: material.unit,
          referenceType: 'STOCK_RECONCILIATION',
          remarks:
            body.remarks ||
            `Reconciled from book ${bookStock} to physical ${body.physicalCount}`,
          recordedById: req.auth!.userId,
        },
      });

      return { material, bookStock, variance, adj };
    });

    if (!result.adj) {
      res.json({
        success: true,
        message: 'Book stock matches physical count. No adjustment required.',
        variance: 0,
      });
      return;
    }

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId,
      action: 'STOCK_RECONCILE',
      resourceType: 'MaterialStockLedger',
      resourceId: result.adj.id,
      status: 'SUCCESS',
      req,
      metadata: {
        materialCode: result.material.code,
        bookStock: result.bookStock,
        physicalCount: body.physicalCount,
        variance: result.variance,
      },
    });

    res.status(201).json({ success: true, variance: result.variance, data: result.adj });
  }
);

router.post(
  '/projects/:projectId/purchase-returns',
  authenticate,
  authorizeAny(PERMISSIONS.INVENTORY_GRN_ISSUE, PERMISSIONS.INVENTORY_MANAGE),
  requireProjectScope('projectId'),
  validate({ body: purchaseReturnSchema }),
  async (req, res) => {
    const projectId = req.params.projectId;
    const body = req.body as z.infer<typeof purchaseReturnSchema>;

    const [vendor, material] = await Promise.all([
      prisma.vendor.findFirst({ where: { id: body.vendorId, isActive: true, OR: [{ projectId }, { projectId: null }] } }),
      prisma.material.findFirst({
        where: { id: body.materialId, isActive: true, OR: [{ projectId }, { projectId: null }] },
        include: {
          stockLedger: {
            where: { OR: [{ projectId }, { toProjectId: projectId }, { fromProjectId: projectId }] },
          },
        },
      }),
    ]);
    if (!vendor) {
      res.status(404).json({ success: false, error: 'Active supplier not found in project scope.' });
      return;
    }
    if (!material) {
      res.status(404).json({ success: false, error: 'Active material not found in project scope.' });
      return;
    }

    const isPool = material.projectId === null;
    const avail = isPool
      ? computeProjectPoolMaterialSummary(material.stockLedger, projectId).remainingQty
      : computeStockSummary(material.stockLedger).currentStock;

    if (body.quantity > avail + 0.001) {
      res.status(400).json({
        success: false,
        error: `Insufficient stock to return to supplier: available ${avail} ${material.unit}, requested ${body.quantity}.`,
      });
      return;
    }

    const rate = body.unitRate ?? (computeStockSummary(material.stockLedger).avgUnitRate || Number(material.standardRate));
    const totalCost = Math.round(body.quantity * rate * 100) / 100;
    const created = await prisma.materialStockLedger.create({
      data: {
        projectId,
        warehouseId: body.warehouseId || material.defaultWarehouseId || null,
        vendorId: vendor.id,
        materialId: material.id,
        movementType: StockMovementType.PURCHASE_RETURN,
        voucherNumber: body.voucherNumber || body.grnNumber || null,
        reasonCode: body.reasonCode,
        quantityDelta: normalizeLedgerDelta(StockMovementType.PURCHASE_RETURN, body.quantity),
        unitRate: rate,
        taxableAmount: totalCost,
        totalCost,
        materialCodeSnapshot: material.code,
        materialNameSnapshot: material.name,
        unitSnapshot: material.unit,
        referenceType: 'PURCHASE_RETURN',
        remarks: body.remarks || `Returned to supplier ${vendor.name} (${body.reasonCode})`,
        recordedById: req.auth!.userId,
      },
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId,
      action: 'PURCHASE_RETURN',
      resourceType: 'MaterialStockLedger',
      resourceId: created.id,
      status: 'SUCCESS',
      req,
      metadata: { vendorName: vendor.name, materialCode: material.code, quantity: body.quantity },
    });

    res.status(201).json({ success: true, data: created });
  }
);

export default router;
