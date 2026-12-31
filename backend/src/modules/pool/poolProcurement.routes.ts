import { Router } from 'express';
import { z } from 'zod';
import { LocationType, PurchaseOrderStatus, StockMovementType } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { HttpError, lockRowForUpdate, runLockedTransaction } from '../../config/dbLocks';
import { authenticate } from '../../middleware/authenticate';
import { authorize } from '../../middleware/rbac';
import { recordAuditLog } from '../../middleware/audit';
import { validate } from '../../middleware/validate';
import { PERMISSIONS } from '../auth/permissions';
import { determineGrnQualityStatus, normalizeLedgerDelta } from '../inventory/inventoryLedger';
import { canViewInventoryValuation, isStorekeeperFinancialRedacted } from '../inventory/inventoryPermissions';

const router = Router();

const locationSchema = z.object({
  code: z.string().min(2).max(50),
  name: z.string().min(2).max(150),
  locationType: z.enum(['CENTRAL_WAREHOUSE', 'PROJECT_SITE']).default('CENTRAL_WAREHOUSE'),
  projectId: z.string().uuid().optional().nullable(),
  address: z.string().max(400).optional().nullable(),
});

const poolVendorSchema = z.object({
  name: z.string().min(2).max(200),
  gstNumber: z.string().max(20).optional().nullable(),
  panNumber: z.string().max(20).optional().nullable(),
  contactPerson: z.string().max(150).optional().nullable(),
  phone: z.string().max(20).optional().nullable(),
  email: z.string().email().optional().nullable().or(z.literal('')),
  address: z.string().max(500).optional().nullable(),
});

const poolPoSchema = z.object({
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

const poolGrnSchema = z.object({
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

router.get('/locations', authenticate, authorize(PERMISSIONS.POOL_READ), async (_req, res) => {
  const rows = await prisma.location.findMany({
    where: { isActive: true },
    orderBy: [{ locationType: 'asc' }, { code: 'asc' }],
    include: { project: { select: { id: true, code: true, name: true } } },
  });
  res.json({ success: true, data: rows });
});

router.post(
  '/locations',
  authenticate,
  authorize(PERMISSIONS.POOL_MANAGE),
  validate({ body: locationSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof locationSchema>;
    const existing = await prisma.location.findUnique({ where: { code: body.code.toUpperCase() } });
    if (existing) {
      res.status(409).json({ success: false, error: `Location ${body.code} already exists.` });
      return;
    }
    const loc = await prisma.location.create({
      data: {
        code: body.code.toUpperCase(),
        name: body.name,
        locationType: body.locationType as LocationType,
        projectId: body.projectId || null,
        address: body.address || null,
      },
    });
    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId: body.projectId || null,
      action: 'LOCATION_CREATE',
      resourceType: 'Location',
      resourceId: loc.id,
      status: 'SUCCESS',
      afterState: loc,
      req,
    });
    res.status(201).json({ success: true, data: loc });
  }
);

router.get('/vendors', authenticate, authorize(PERMISSIONS.POOL_READ), async (_req, res) => {
  const vendors = await prisma.vendor.findMany({
    where: { projectId: null },
    orderBy: { name: 'asc' },
  });
  res.json({ success: true, data: vendors });
});

router.post(
  '/vendors',
  authenticate,
  authorize(PERMISSIONS.POOL_MANAGE),
  validate({ body: poolVendorSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof poolVendorSchema>;
    const vendor = await prisma.vendor.create({
      data: {
        projectId: null,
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
      action: 'COMPANY_VENDOR_CREATE',
      resourceType: 'Vendor',
      resourceId: vendor.id,
      status: 'SUCCESS',
      req,
    });
    res.status(201).json({ success: true, data: vendor });
  }
);

router.get('/requisitions', authenticate, authorize(PERMISSIONS.POOL_READ), async (_req, res) => {
  const rows = await prisma.purchaseRequisition.findMany({
    orderBy: { createdAt: 'desc' },
    take: 100,
    include: {
      project: { select: { id: true, code: true, name: true } },
      boqItem: { select: { itemCode: true, description: true } },
      items: { include: { material: { select: { id: true, code: true, name: true, unit: true } } } },
    },
  });
  res.json({ success: true, data: rows });
});

router.get('/purchase-orders', authenticate, authorize(PERMISSIONS.POOL_READ), async (req, res) => {
  const canSeeValuation = await canViewInventoryValuation(req.auth!.role);
  const financialRedacted = isStorekeeperFinancialRedacted(req.auth!.role, canSeeValuation);
  const pos = await prisma.purchaseOrder.findMany({
    where: { projectId: null },
    orderBy: { orderDate: 'desc' },
    include: {
      vendor: { select: { id: true, name: true } },
      items: { include: { material: { select: { id: true, code: true, name: true, unit: true } } } },
      grns: { select: { id: true, grnNumber: true, receivedDate: true } },
    },
  });
  const payload = financialRedacted
    ? pos.map((po) => ({
        ...po,
        taxableAmount: null,
        gstAmount: null,
        totalAmount: null,
        items: po.items.map((item) => ({
          ...item,
          unitRate: null,
          taxableAmount: null,
          gstAmount: null,
          totalAmount: null,
        })),
      }))
    : pos;
  res.json({ success: true, financialRedacted, data: payload });
});

router.post(
  '/purchase-orders',
  authenticate,
  authorize(PERMISSIONS.POOL_MANAGE),
  validate({ body: poolPoSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof poolPoSchema>;
    const dup = await prisma.purchaseOrder.findFirst({
      where: { projectId: null, poNumber: body.poNumber },
    });
    if (dup) {
      res.status(409).json({ success: false, error: `PO ${body.poNumber} already exists.` });
      return;
    }

    const totalAmount =
      Math.round(body.items.reduce((s, i) => s + i.orderedQty * i.unitRate, 0) * 100) / 100;

    const po = await prisma.purchaseOrder.create({
      data: {
        projectId: null,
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

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'COMPANY_PO_CREATE',
      resourceType: 'PurchaseOrder',
      resourceId: po.id,
      status: 'SUCCESS',
      req,
    });

    res.status(201).json({ success: true, data: po });
  }
);

router.post(
  '/grns',
  authenticate,
  authorize(PERMISSIONS.POOL_MANAGE),
  validate({ body: poolGrnSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof poolGrnSchema>;

    for (const item of body.items) {
      if (item.acceptedQty + item.rejectedQty > item.deliveredQty + 0.0001) {
        res.status(400).json({
          success: false,
          error: 'Accepted + rejected quantity cannot exceed delivered quantity.',
        });
        return;
      }
    }

    const dup = await prisma.goodsReceiptNote.findFirst({
      where: { projectId: null, grnNumber: body.grnNumber },
    });
    if (dup) {
      res.status(409).json({ success: false, error: `GRN ${body.grnNumber} already exists.` });
      return;
    }

    const created = await runLockedTransaction(async (tx) => {
      if (body.poId) {
        const po = await tx.purchaseOrder.findFirst({
          where: { id: body.poId, projectId: null },
          include: {
            items: true,
            grns: { where: { status: { not: 'REVERSED' } }, include: { items: true } },
          },
        });
        if (!po) throw new HttpError(404, 'Company Purchase Order not found.');
        if (
          po.status === PurchaseOrderStatus.CANCELLED ||
          po.status === PurchaseOrderStatus.COMPLETED
        ) {
          throw new HttpError(400, `PO ${po.poNumber} is already ${po.status}.`);
        }
        if (po.vendorId !== body.vendorId) {
          throw new HttpError(400, 'PO vendor does not match selected GRN vendor.');
        }

        const requestedByMat = new Map<string, number>();
        for (const item of body.items) {
          const poLine = po.items.find((pi) => pi.materialId === item.materialId);
          if (!poLine) {
            throw new HttpError(400, 'GRN contains material not listed on the referenced PO.');
          }
          requestedByMat.set(
            item.materialId,
            (requestedByMat.get(item.materialId) || 0) + item.acceptedQty
          );
        }

        for (const [matId, batchAccepted] of requestedByMat.entries()) {
          const orderedQty = po.items
            .filter((pi) => pi.materialId === matId)
            .reduce((sum, pi) => sum + Number(pi.orderedQty), 0);
          const alreadyAccepted = po.grns.reduce(
            (sum, g) =>
              sum +
              g.items
                .filter((gi) => gi.materialId === matId)
                .reduce((s2, gi) => s2 + Number(gi.acceptedQty), 0),
            0
          );
          if (alreadyAccepted + batchAccepted > orderedQty + 0.001) {
            throw new HttpError(
              400,
              `Accepted quantity (${alreadyAccepted + batchAccepted}) exceeds PO ordered quantity (${orderedQty}).`
            );
          }
        }
      }

      const grn = await tx.goodsReceiptNote.create({
        data: {
          projectId: null,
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
        const gi = grn.items[idx];
        const reqItem = body.items[idx];
        if (Number(gi.acceptedQty) > 0) {
          await lockRowForUpdate(tx, 'Material', gi.materialId);
          const accepted = Number(gi.acceptedQty);
          const rate = Number(gi.unitRate);
          await tx.materialStockLedger.create({
            data: {
              projectId: null,
              locationId: body.locationId || null,
              materialId: gi.materialId,
              movementType: StockMovementType.GRN_RECEIPT,
              quantityDelta: normalizeLedgerDelta(StockMovementType.GRN_RECEIPT, accepted),
              unitRate: rate,
              totalCost: Math.round(accepted * rate * 100) / 100,
              batchNo: reqItem?.batchNo || null,
              referenceType: 'COMPANY_GRN',
              referenceId: grn.id,
              recordedById: req.auth!.userId,
              remarks: `Company GRN ${grn.grnNumber}${body.challanNo ? ` / Challan ${body.challanNo}` : ''}`,
            },
          });

          if (rate > 0) {
            await tx.materialRateHistory.create({
              data: {
                projectId: null,
                materialId: gi.materialId,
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
          where: { id: body.poId, projectId: null },
          include: {
            items: true,
            grns: { where: { status: { not: 'REVERSED' } }, include: { items: true } },
          },
        });
        if (po) {
          const acceptedMap = new Map<string, number>();
          for (const g of po.grns) {
            for (const gi of g.items) {
              acceptedMap.set(gi.materialId, (acceptedMap.get(gi.materialId) || 0) + Number(gi.acceptedQty));
            }
          }
          const allFulfilled = po.items.every(
            (pi) => (acceptedMap.get(pi.materialId) || 0) >= Number(pi.orderedQty) - 0.001
          );
          await tx.purchaseOrder.update({
            where: { id: po.id },
            data: {
              status: allFulfilled ? PurchaseOrderStatus.COMPLETED : PurchaseOrderStatus.PARTIAL_RECEIVED,
            },
          });
        }
      }

      return grn;
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'COMPANY_GRN_CREATE',
      resourceType: 'GoodsReceiptNote',
      resourceId: created.id,
      status: 'SUCCESS',
      req,
    });

    res.status(201).json({ success: true, data: created });
  }
);

export default router;
