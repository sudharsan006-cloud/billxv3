import { Router } from 'express';
import { z } from 'zod';
import {
  PurchaseOrderStatus,
  RequisitionStatus,
  StockMovementType,
} from '@prisma/client';
import { prisma } from '../../config/prisma';
import { HttpError, lockRowForUpdate, runLockedTransaction } from '../../config/dbLocks';
import { authenticate } from '../../middleware/authenticate';
import { authorize, requireProjectScope } from '../../middleware/rbac';
import {
  isDifferentProjectRecord,
  sendClientSyncProjectConflict,
  validateBoqItemsInProject,
} from '../../middleware/projectScopeValidation';
import { recordAuditLog } from '../../middleware/audit';
import { validate } from '../../middleware/validate';
import { PERMISSIONS } from '../auth/permissions';
import {
  computeProjectPoolMaterialSummary,
  computeStockSummary,
  determineGrnQualityStatus,
  normalizeLedgerDelta,
} from './inventoryLedger';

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
  unit: z.string().min(1).max(20),
  standardRate: z.coerce.number().min(0).default(0),
  reorderLevel: z.coerce.number().min(0).default(0),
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
  orderDate: z.string(),
  expectedDate: z.string().optional().nullable(),
  items: z
    .array(
      z.object({
        materialId: z.string().uuid(),
        orderedQty: z.coerce.number().positive(),
        unitRate: z.coerce.number().min(0),
      })
    )
    .min(1),
});

const grnSchema = z.object({
  poId: z.string().uuid().optional().nullable(),
  vendorId: z.string().uuid(),
  locationId: z.string().uuid().optional().nullable(),
  grnNumber: z.string().min(2).max(60),
  receivedDate: z.string(),
  vehicleNo: z.string().max(40).optional().nullable(),
  challanNo: z.string().max(60).optional().nullable(),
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
        batchNo: z.string().max(80).optional().nullable(),
        remarks: z.string().max(300).optional().nullable(),
      })
    )
    .min(1),
});

const stockMovementSchema = z.object({
  materialId: z.string().uuid(),
  boqItemId: z.string().uuid().optional().nullable(),
  locationId: z.string().uuid().optional().nullable(),
  batchNo: z.string().max(80).optional().nullable(),
  movementType: z.enum(['SITE_RECEIPT', 'SITE_ISSUE', 'RETURN', 'WASTE']),
  quantity: z.coerce.number().positive(),
  unitRate: z.coerce.number().min(0).optional(),
  reason: z.string().max(300).optional().nullable(),
  remarks: z.string().max(300).optional().nullable(),
  clientSyncId: z.string().max(100).optional().nullable(),
});

const reconcileSchema = z.object({
  materialId: z.string().uuid(),
  physicalCount: z.coerce.number().min(0),
  remarks: z.string().max(300).optional().nullable(),
});

// ============================================================
// VENDORS
// ============================================================

router.get(
  '/projects/:projectId/vendors',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const vendors = await prisma.vendor.findMany({
      where: { OR: [{ projectId: req.params.projectId }, { projectId: null }] },
      orderBy: { name: 'asc' },
    });
    res.json({ success: true, data: vendors });
  }
);

router.post(
  '/projects/:projectId/vendors',
  authenticate,
  authorize(PERMISSIONS.INVENTORY_REQ_PO),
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

    const enriched = materials.map((m) => {
      const isCompanyPool = m.projectId === null;
      const poolSummary = computeProjectPoolMaterialSummary(m.stockLedger, projectId);
      const summary = computeStockSummary(m.stockLedger);
      const reorderLevel = Number(m.reorderLevel);
      const currentStock = isCompanyPool ? poolSummary.remainingQty : summary.currentStock;
      return {
        id: m.id,
        code: m.code,
        name: m.name,
        nameTa: m.nameTa,
        category: m.category,
        unit: m.unit,
        isCompanyPool,
        standardRate: Number(m.standardRate),
        reorderLevel,
        boqItem: m.boqItem,
        ...summary,
        ...poolSummary,
        currentStock,
        lowStock: currentStock <= reorderLevel,
        rateHistory: m.rateHistory,
      };
    });

    res.json({ success: true, data: enriched });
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
  authorize(PERMISSIONS.INVENTORY_REQUISITION_CREATE),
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
      where: { id: { in: matIds }, OR: [{ projectId }, { projectId: null }] },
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
  authorize(PERMISSIONS.INVENTORY_REQ_PO),
  requireProjectScope('projectId'),
  validate({ body: z.object({ status: z.enum(['APPROVED', 'REJECTED']) }) }),
  async (req, res) => {
    const { projectId, reqId } = req.params;
    const existing = await prisma.purchaseRequisition.findFirst({ where: { id: reqId, projectId } });
    if (!existing) {
      res.status(404).json({ success: false, error: 'Requisition not found.' });
      return;
    }

    const updated = await prisma.purchaseRequisition.update({
      where: { id: reqId },
      data: { status: req.body.status as RequisitionStatus },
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
        vendor: { select: { id: true, name: true, phone: true } },
        items: {
          include: { material: { select: { id: true, code: true, name: true, unit: true } } },
        },
        grns: { select: { id: true, grnNumber: true, receivedDate: true } },
      },
    });
    res.json({ success: true, data: pos });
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

    const totalAmount = Math.round(
      body.items.reduce((s, i) => s + i.orderedQty * i.unitRate, 0) * 100
    ) / 100;

    const created = await prisma.$transaction(async (tx) => {
      const po = await tx.purchaseOrder.create({
        data: {
          projectId,
          poNumber: body.poNumber,
          vendorId: body.vendorId,
          requisitionId: body.requisitionId || null,
          orderDate: new Date(body.orderDate),
          expectedDate: body.expectedDate ? new Date(body.expectedDate) : null,
          status: PurchaseOrderStatus.ISSUED,
          totalAmount,
          createdById: req.auth!.userId,
          items: {
            create: body.items.map((i) => ({
              materialId: i.materialId,
              orderedQty: i.orderedQty,
              unitRate: i.unitRate,
              totalAmount: Math.round(i.orderedQty * i.unitRate * 100) / 100,
            })),
          },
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
        vendor: { select: { id: true, name: true } },
        po: { select: { id: true, poNumber: true } },
        items: {
          include: { material: { select: { id: true, code: true, name: true, unit: true } } },
        },
      },
    });
    res.json({ success: true, data: grns });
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

    for (const item of body.items) {
      if (item.acceptedQty + item.rejectedQty > item.deliveredQty + 0.0001) {
        res.status(400).json({
          success: false,
          error: 'Accepted + rejected quantity cannot exceed delivered quantity.',
        });
        return;
      }
    }

    const created = await runLockedTransaction(async (tx) => {
      if (body.poId) {
        const po = await tx.purchaseOrder.findFirst({
          where: { id: body.poId, projectId },
          include: { items: true, grns: { include: { items: true } } },
        });
        if (!po) throw new HttpError(404, 'Purchase Order not found in project.');
        for (const item of body.items) {
          const poLine = po.items.find((pi) => pi.materialId === item.materialId);
          if (!poLine) {
            throw new HttpError(400, 'GRN contains material not listed on the referenced PO.');
          }
          const alreadyAccepted = po.grns.reduce(
            (sum, g) =>
              sum +
              g.items
                .filter((gi) => gi.materialId === item.materialId)
                .reduce((s2, gi) => s2 + Number(gi.acceptedQty), 0),
            0
          );
          if (alreadyAccepted + item.acceptedQty > Number(poLine.orderedQty) + 0.001) {
            throw new HttpError(
              400,
              `Accepted quantity (${alreadyAccepted + item.acceptedQty}) exceeds PO ordered quantity (${poLine.orderedQty}).`
            );
          }
        }
      }

      const grn = await tx.goodsReceiptNote.create({
        data: {
          projectId,
          poId: body.poId || null,
          vendorId: body.vendorId,
          grnNumber: body.grnNumber,
          receivedDate: new Date(body.receivedDate),
          vehicleNo: body.vehicleNo || null,
          challanNo: body.challanNo || null,
          verifiedById: req.auth!.userId,
          notes: body.notes || null,
          items: {
            create: body.items.map((item) => ({
              materialId: item.materialId,
              orderedQty: item.orderedQty,
              deliveredQty: item.deliveredQty,
              acceptedQty: item.acceptedQty,
              rejectedQty: item.rejectedQty,
              qualityStatus: determineGrnQualityStatus(
                item.deliveredQty,
                item.acceptedQty,
                item.rejectedQty
              ),
              unitRate: item.unitRate,
              remarks: item.remarks || null,
            })),
          },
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
          await tx.materialStockLedger.create({
            data: {
              projectId,
              locationId: body.locationId || null,
              materialId: item.materialId,
              movementType: StockMovementType.GRN_RECEIPT,
              quantityDelta: accepted,
              unitRate: rate,
              totalCost: Math.round(accepted * rate * 100) / 100,
              batchNo: reqItem?.batchNo || null,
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
                effectiveDate: new Date(body.receivedDate),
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
            grns: { include: { items: true } },
          },
        });
        if (po) {
          const acceptedMap = new Map<string, number>();
          for (const g of po.grns) {
            for (const gi of g.items) {
              acceptedMap.set(
                gi.materialId,
                (acceptedMap.get(gi.materialId) || 0) + Number(gi.acceptedQty)
              );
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
                : PurchaseOrderStatus.PARTIAL_RECEIVED,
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
    const isCompanyPool = material.projectId === null;
    res.json({
      success: true,
      data: {
        material: {
          id: material.id,
          code: material.code,
          name: material.name,
          nameTa: material.nameTa,
          unit: material.unit,
          isCompanyPool,
        },
        summary: isCompanyPool
          ? computeProjectPoolMaterialSummary(material.stockLedger, projectId)
          : computeStockSummary(material.stockLedger),
        ledger: material.stockLedger,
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
    const rows = await prisma.materialStockLedger.findMany({
      where: {
        OR: [{ projectId }, { toProjectId: projectId }, { fromProjectId: projectId }],
        ...(materialId ? { materialId } : {}),
      },
      orderBy: { occurredAt: 'desc' },
      take: 250,
      include: {
        material: { select: { code: true, name: true, unit: true } },
        boqItem: { select: { itemCode: true, description: true } },
        location: { select: { code: true, name: true } },
      },
    });
    res.json({ success: true, data: rows });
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

    const { material, entry, delta, totalCost } = await runLockedTransaction(async (tx) => {
      await lockRowForUpdate(tx, 'Material', body.materialId);
      const mat = await tx.material.findFirst({
        where: {
          id: body.materialId,
          OR: [{ projectId }, { projectId: null }],
        },
        include: {
          stockLedger: {
            select: {
              projectId: true,
              fromProjectId: true,
              toProjectId: true,
              movementType: true,
              quantityDelta: true,
              unitRate: true,
              totalCost: true,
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
        if (isCompanyPool && poolSummary.receivedQty + body.quantity > poolSummary.allocatedQty + 0.001) {
          throw new HttpError(
            400,
            `Site receipt (${poolSummary.receivedQty + body.quantity}) cannot exceed allocated quantity (${poolSummary.allocatedQty}).`
          );
        }
      }

      const reducesProjectStock =
        movementType === StockMovementType.SITE_ISSUE ||
        movementType === StockMovementType.WASTE ||
        (isCompanyPool && movementType === StockMovementType.RETURN);

      if (reducesProjectStock && body.quantity > availableRemaining + 0.001) {
        throw new HttpError(
          400,
          `Insufficient stock for ${mat.name}: available ${availableRemaining} ${mat.unit}, requested ${body.quantity}.`
        );
      }

      const unitRate = body.unitRate ?? (summary.avgUnitRate || Number(mat.standardRate));
      const cost = Math.round(Math.abs(normalizedDelta) * unitRate * 100) / 100;

      const createdEntry = await tx.materialStockLedger.create({
        data: {
          projectId,
          locationId: body.locationId || null,
          fromProjectId: isCompanyPool && movementType === StockMovementType.RETURN ? projectId : null,
          toProjectId: isCompanyPool && movementType === StockMovementType.RETURN ? null : undefined,
          materialId: body.materialId,
          boqItemId: body.boqItemId || mat.boqItemId || null,
          movementType,
          quantityDelta: normalizedDelta,
          unitRate,
          totalCost: cost,
          batchNo: body.batchNo || null,
          referenceType: body.movementType,
          reason: body.reason || null,
          remarks: body.remarks || body.reason || null,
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
          materialId: body.materialId,
          movementType: StockMovementType.RECONCILIATION_ADJ,
          quantityDelta: variance,
          unitRate: rate,
          totalCost: Math.round(Math.abs(variance) * rate * 100) / 100,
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

export default router;
