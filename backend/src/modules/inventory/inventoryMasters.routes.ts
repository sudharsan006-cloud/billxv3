import { Router } from 'express';
import { z } from 'zod';
import { OwnershipType, StockMovementType, UserRole } from '@prisma/client';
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
  computeWarehouseStock,
} from './inventoryLedger';
import { canViewInventoryValuation, isStorekeeperFinancialRedacted } from './inventoryPermissions';

const router = Router();

async function getScopedOrNullWhere(req: { auth?: { userId: string; role: UserRole } }, projectId?: string) {
  if (projectId) return { OR: [{ projectId: null }, { projectId }] };
  if (!req.auth || req.auth.role === UserRole.ADMIN || req.auth.role === UserRole.STOREKEEPER) {
    return {};
  }
  const memberships = (await prisma.projectMember.findMany({
    where: { userId: req.auth.userId },
    select: { projectId: true },
  })) || [];
  const pids = memberships.map((m) => m.projectId);
  return { OR: [{ projectId: null }, ...(pids.length > 0 ? [{ projectId: { in: pids } }] : [])] };
}

const uomSchema = z.object({
  code: z.string().min(1).max(30),
  name: z.string().min(1).max(100),
  nameTa: z.string().max(100).optional().nullable(),
  category: z.string().min(1).max(60).default('GENERAL'),
  isActive: z.boolean().optional().default(true),
});

const categorySchema = z.object({
  code: z.string().min(1).max(50),
  name: z.string().min(1).max(100),
  nameTa: z.string().max(100).optional().nullable(),
  description: z.string().max(400).optional().nullable(),
  isActive: z.boolean().optional().default(true),
});

const gstSlabSchema = z.object({
  name: z.string().min(1).max(80),
  hsnSacCode: z.string().max(20).optional().nullable(),
  gstPct: z.coerce.number().min(0).max(100),
  isDefault: z.boolean().optional().default(false),
  isActive: z.boolean().optional().default(true),
});

const warehouseSchema = z.object({
  projectId: z.string().uuid().optional().nullable(),
  code: z.string().min(2).max(50),
  name: z.string().min(2).max(160),
  nameTa: z.string().max(160).optional().nullable(),
  locationType: z.string().min(2).max(50).default('CENTRAL'),
  address: z.string().max(400).optional().nullable(),
  addressLine1: z.string().max(200).optional().nullable(),
  city: z.string().max(100).optional().nullable(),
  district: z.string().max(100).optional().nullable(),
  state: z.string().max(100).optional().nullable(),
  pinCode: z.string().max(20).optional().nullable(),
  isActive: z.boolean().optional().default(true),
});

const masterVendorSchema = z.object({
  projectId: z.string().uuid().optional().nullable(),
  organizationAddressDetailId: z.string().uuid().optional().nullable(),
  vendorCode: z.string().max(50).optional().nullable(),
  name: z.string().min(2).max(200),
  gstNumber: z.string().max(20).optional().nullable(),
  panNumber: z.string().max(20).optional().nullable(),
  contactPerson: z.string().max(150).optional().nullable(),
  phone: z.string().max(20).optional().nullable(),
  alternatePhone: z.string().max(20).optional().nullable(),
  email: z.string().email().optional().or(z.literal('')).nullable(),
  address: z.string().max(500).optional().nullable(),
  addressLine1: z.string().max(250).optional().nullable(),
  addressLine2: z.string().max(250).optional().nullable(),
  city: z.string().max(100).optional().nullable(),
  district: z.string().max(100).optional().nullable(),
  state: z.string().max(100).optional().nullable(),
  pinCode: z.string().max(20).optional().nullable(),
  stateCode: z.string().max(10).optional().nullable(),
  vendorType: z.string().max(60).optional().nullable(),
  paymentTerms: z.string().max(120).optional().nullable(),
  notes: z.string().max(500).optional().nullable(),
  manpowerCategory: z.string().max(100).optional().nullable(),
  skillTier: z.string().max(50).optional().nullable(),
  workerType: z.string().max(100).optional().nullable(),
  availableWorkforce: z.coerce.number().int().min(0).optional().nullable(),
  defaultDailyRate: z.coerce.number().min(0).optional().nullable(),
  serviceLocation: z.string().max(200).optional().nullable(),
  isActive: z.boolean().optional().default(true),
});

const masterMaterialSchema = z.object({
  projectId: z.string().uuid().optional().nullable(),
  code: z.string().min(1).max(50),
  name: z.string().min(2).max(200),
  nameTa: z.string().max(200).optional().nullable(),
  category: z.string().min(1).max(80),
  description: z.string().max(600).optional().nullable(),
  aliases: z.string().max(300).optional().nullable(),
  unit: z.string().min(1).max(20),
  standardRate: z.coerce.number().min(0).default(0),
  gstSlabId: z.string().uuid().optional().nullable(),
  defaultGstRate: z.coerce.number().min(0).max(100).default(18),
  hsnCode: z.string().max(20).optional().nullable(),
  reorderLevel: z.coerce.number().min(0).default(0),
  defaultWarehouseId: z.string().uuid().optional().nullable(),
  boqItemId: z.string().uuid().optional().nullable(),
  openingStock: z.coerce.number().min(0).default(0),
  isActive: z.boolean().optional().default(true),
});

const mappingSchema = z.object({
  materialId: z.string().uuid(),
  vendorId: z.string().uuid(),
  vendorMaterialCode: z.string().max(60).optional().nullable(),
  preferredRate: z.coerce.number().min(0).optional().nullable(),
  leadTimeDays: z.coerce.number().int().min(0).optional().nullable(),
  minOrderQty: z.coerce.number().min(0).optional().nullable(),
  isPreferred: z.boolean().optional().default(true),
  isActive: z.boolean().optional().default(true),
  notes: z.string().max(400).optional().nullable(),
});

const masterEquipmentSchema = z.object({
  projectId: z.string().uuid().optional().nullable(),
  currentWarehouseId: z.string().uuid().optional().nullable(),
  vendorId: z.string().uuid().optional().nullable(),
  assetCode: z.string().min(2).max(50),
  name: z.string().min(2).max(150),
  category: z.string().max(80).optional().nullable(),
  brand: z.string().max(100).optional().nullable(),
  make: z.string().max(100).optional().nullable(),
  model: z.string().max(100).optional().nullable(),
  registrationNumber: z.string().max(60).optional().nullable(),
  serialNumber: z.string().max(80).optional().nullable(),
  capacity: z.string().max(80).optional().nullable(),
  ownership: z.enum(['OWNED', 'RENTED']).default('OWNED'),
  purchaseDate: z.string().optional().nullable(),
  purchaseValue: z.coerce.number().min(0).default(0),
  gstRate: z.coerce.number().min(0).max(100).default(18),
  hourlyRate: z.coerce.number().min(0).default(0),
  rentalRateUnit: z.enum(['HOUR', 'DAY', 'MONTH']).optional().nullable(),
  dailyRate: z.coerce.number().min(0).optional().nullable(),
  rentalStartDate: z.string().optional().nullable(),
  rentalEndDate: z.string().optional().nullable(),
  meterType: z.enum(['HOURS', 'KM', 'DAYS']).default('HOURS'),
  serviceIntervalHours: z.coerce.number().positive().default(250),
  currentMeterHours: z.coerce.number().min(0).default(0),
  status: z.enum(['ACTIVE', 'MAINTENANCE', 'IDLE', 'RETIRED']).optional(),
  warrantyExpiry: z.string().optional().nullable(),
  insuranceExpiry: z.string().optional().nullable(),
  remarks: z.string().max(600).optional().nullable(),
  isActive: z.boolean().optional().default(true),
});

async function assertProjectScopeIfSet(userId: string, role: any, projectId: string | null | undefined) {
  if (!projectId) return true;
  return userHasProjectAccess(userId, role, projectId);
}

// ============================================================
// UNITS OF MEASUREMENT, CATEGORIES, GST SLABS, WAREHOUSES
// ============================================================

router.get('/units', authenticate, authorizeAny(PERMISSIONS.MASTER_READ, PERMISSIONS.INVENTORY_READ), async (req, res) => {
  const activeOnly = req.query.activeOnly !== 'false';
  const rows = await prisma.unitOfMeasurement.findMany({
    where: activeOnly ? { isActive: true } : undefined,
    orderBy: [{ category: 'asc' }, { code: 'asc' }],
  });
  res.json({ success: true, data: rows });
});

router.post(
  '/units',
  authenticate,
  authorizeAny(PERMISSIONS.MASTER_MANAGE, PERMISSIONS.INVENTORY_MASTER_MANAGE),
  validate({ body: uomSchema }),
  async (req, res) => {
    const code = req.body.code.trim().toUpperCase();
    const dup = await prisma.unitOfMeasurement.findUnique({ where: { code } });
    if (dup) {
      res.status(409).json({ success: false, error: `Unit code '${code}' already exists.` });
      return;
    }
    const created = await prisma.unitOfMeasurement.create({
      data: { ...req.body, code, name: req.body.name.trim() },
    });
    res.status(201).json({ success: true, data: created });
  }
);

router.patch(
  '/units/:id',
  authenticate,
  authorizeAny(PERMISSIONS.MASTER_MANAGE, PERMISSIONS.INVENTORY_MASTER_MANAGE),
  validate({ body: uomSchema.partial() }),
  async (req, res) => {
    const updated = await prisma.unitOfMeasurement.update({
      where: { id: req.params.id },
      data: {
        ...(req.body.code ? { code: req.body.code.trim().toUpperCase() } : {}),
        ...(req.body.name !== undefined ? { name: req.body.name.trim() } : {}),
        ...(req.body.nameTa !== undefined ? { nameTa: req.body.nameTa } : {}),
        ...(req.body.category !== undefined ? { category: req.body.category } : {}),
        ...(req.body.isActive !== undefined ? { isActive: req.body.isActive } : {}),
      },
    });
    res.json({ success: true, data: updated });
  }
);

router.delete(
  '/units/:id',
  authenticate,
  authorizeAny(PERMISSIONS.MASTER_MANAGE, PERMISSIONS.INVENTORY_MASTER_MANAGE),
  async (req, res) => {
    const existing = await prisma.unitOfMeasurement.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      res.status(404).json({ success: false, error: 'Unit not found.' });
      return;
    }
    const usedCount = await prisma.material.count({ where: { unit: existing.code } });
    if (usedCount > 0) {
      res.status(409).json({
        success: false,
        error: `Cannot delete unit '${existing.code}' because ${usedCount} material(s) use it. Set status to Inactive instead.`,
      });
      return;
    }
    await prisma.unitOfMeasurement.delete({ where: { id: existing.id } });
    res.json({ success: true, message: `Deleted unit '${existing.code}'.` });
  }
);

router.get('/categories', authenticate, authorizeAny(PERMISSIONS.MASTER_READ, PERMISSIONS.INVENTORY_READ), async (req, res) => {
  const activeOnly = req.query.activeOnly !== 'false';
  const rows = await prisma.materialCategory.findMany({
    where: activeOnly ? { isActive: true } : undefined,
    orderBy: { name: 'asc' },
  });
  res.json({ success: true, data: rows });
});

router.post(
  '/categories',
  authenticate,
  authorizeAny(PERMISSIONS.MASTER_MANAGE, PERMISSIONS.INVENTORY_MASTER_MANAGE),
  validate({ body: categorySchema }),
  async (req, res) => {
    const code = req.body.code.trim().toUpperCase();
    const name = req.body.name.trim();
    const dup = await prisma.materialCategory.findFirst({
      where: { OR: [{ code }, { name: { equals: name, mode: 'insensitive' } }] },
    });
    if (dup) {
      res.status(409).json({ success: false, error: `Material category '${name}' (${code}) already exists.` });
      return;
    }
    const created = await prisma.materialCategory.create({
      data: { ...req.body, code, name },
    });
    res.status(201).json({ success: true, data: created });
  }
);

router.patch(
  '/categories/:id',
  authenticate,
  authorizeAny(PERMISSIONS.MASTER_MANAGE, PERMISSIONS.INVENTORY_MASTER_MANAGE),
  validate({ body: categorySchema.partial() }),
  async (req, res) => {
    const updated = await prisma.materialCategory.update({
      where: { id: req.params.id },
      data: {
        ...(req.body.code ? { code: req.body.code.trim().toUpperCase() } : {}),
        ...(req.body.name !== undefined ? { name: req.body.name.trim() } : {}),
        ...(req.body.nameTa !== undefined ? { nameTa: req.body.nameTa } : {}),
        ...(req.body.description !== undefined ? { description: req.body.description } : {}),
        ...(req.body.isActive !== undefined ? { isActive: req.body.isActive } : {}),
      },
    });
    res.json({ success: true, data: updated });
  }
);

router.delete(
  '/categories/:id',
  authenticate,
  authorizeAny(PERMISSIONS.MASTER_MANAGE, PERMISSIONS.INVENTORY_MASTER_MANAGE),
  async (req, res) => {
    const existing = await prisma.materialCategory.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      res.status(404).json({ success: false, error: 'Category not found.' });
      return;
    }
    const usedCount = await prisma.material.count({
      where: { category: { equals: existing.name, mode: 'insensitive' } },
    });
    if (usedCount > 0) {
      res.status(409).json({
        success: false,
        error: `Cannot delete category '${existing.name}' because ${usedCount} material(s) belong to it. Set status to Inactive instead.`,
      });
      return;
    }
    await prisma.materialCategory.delete({ where: { id: existing.id } });
    res.json({ success: true, message: `Deleted category '${existing.name}'.` });
  }
);

router.get('/gst-slabs', authenticate, authorizeAny(PERMISSIONS.MASTER_READ, PERMISSIONS.INVENTORY_READ), async (req, res) => {
  const activeOnly = req.query.activeOnly !== 'false';
  const rows = await prisma.gstSlab.findMany({
    where: activeOnly ? { isActive: true } : undefined,
    orderBy: { gstPct: 'asc' },
  });
  res.json({ success: true, data: rows });
});

router.post(
  '/gst-slabs',
  authenticate,
  authorizeAny(PERMISSIONS.MASTER_MANAGE, PERMISSIONS.INVENTORY_MASTER_MANAGE),
  validate({ body: gstSlabSchema }),
  async (req, res) => {
    const gstPct = Number(req.body.gstPct);
    const half = Math.round((gstPct / 2) * 100) / 100;
    const isDefault = Boolean(req.body.isDefault);
    const created = await prisma.$transaction(async (tx) => {
      if (isDefault && tx.gstSlab.updateMany) {
        await tx.gstSlab.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
      }
      return tx.gstSlab.create({
        data: {
          name: req.body.name.trim(),
          hsnSacCode: req.body.hsnSacCode || null,
          gstPct,
          cgstPct: half,
          sgstPct: half,
          igstPct: gstPct,
          isDefault,
          isActive: req.body.isActive ?? true,
        },
      });
    });
    res.status(201).json({ success: true, data: created });
  }
);

router.patch(
  '/gst-slabs/:id',
  authenticate,
  authorizeAny(PERMISSIONS.MASTER_MANAGE, PERMISSIONS.INVENTORY_MASTER_MANAGE),
  validate({ body: gstSlabSchema.partial() }),
  async (req, res) => {
    const existing = await prisma.gstSlab.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      res.status(404).json({ success: false, error: 'GST slab not found.' });
      return;
    }
    const updated = await prisma.$transaction(async (tx) => {
      if (req.body.isDefault === true && tx.gstSlab.updateMany) {
        await tx.gstSlab.updateMany({ where: { isDefault: true, id: { not: existing.id } }, data: { isDefault: false } });
      }
      const nextPct = req.body.gstPct !== undefined ? Number(req.body.gstPct) : undefined;
      const half = nextPct !== undefined ? Math.round((nextPct / 2) * 100) / 100 : undefined;
      return tx.gstSlab.update({
        where: { id: existing.id },
        data: {
          ...(req.body.name !== undefined ? { name: req.body.name.trim() } : {}),
          ...(req.body.hsnSacCode !== undefined ? { hsnSacCode: req.body.hsnSacCode } : {}),
          ...(nextPct !== undefined ? { gstPct: nextPct, cgstPct: half, sgstPct: half, igstPct: nextPct } : {}),
          ...(req.body.isDefault !== undefined ? { isDefault: req.body.isDefault } : {}),
          ...(req.body.isActive !== undefined ? { isActive: req.body.isActive } : {}),
        },
      });
    });
    res.json({ success: true, data: updated });
  }
);

router.delete(
  '/gst-slabs/:id',
  authenticate,
  authorizeAny(PERMISSIONS.MASTER_MANAGE, PERMISSIONS.INVENTORY_MASTER_MANAGE),
  async (req, res) => {
    const existing = await prisma.gstSlab.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      res.status(404).json({ success: false, error: 'GST slab not found.' });
      return;
    }
    const usedCount = await prisma.material.count({ where: { gstSlabId: existing.id } });
    if (usedCount > 0) {
      res.status(409).json({
        success: false,
        error: `Cannot delete GST slab '${existing.name}' because ${usedCount} material(s) reference it. Set status to Inactive instead.`,
      });
      return;
    }
    await prisma.gstSlab.delete({ where: { id: existing.id } });
    res.json({ success: true, message: `Deleted GST slab '${existing.name}'.` });
  }
);

router.get('/warehouses', authenticate, authorizeAny(PERMISSIONS.MASTER_READ, PERMISSIONS.INVENTORY_READ), async (req, res) => {
  const projectId = typeof req.query.projectId === 'string' && req.query.projectId ? req.query.projectId : undefined;
  const locationType = typeof req.query.locationType === 'string' && req.query.locationType ? req.query.locationType : undefined;
  const activeOnly = req.query.activeOnly !== 'false';

  if (projectId && !(await assertProjectScopeIfSet(req.auth!.userId, req.auth!.role, projectId))) {
    res.status(403).json({ success: false, error: 'Forbidden: no access to requested project warehouses.' });
    return;
  }

  const scopeWhere = await getScopedOrNullWhere(req, projectId);
  const rows = await prisma.warehouseLocation.findMany({
    where: {
      ...(activeOnly ? { isActive: true } : {}),
      ...(locationType ? { locationType } : {}),
      ...scopeWhere,
    },
    include: { project: { select: { id: true, code: true, name: true } } },
    orderBy: [{ locationType: 'asc' }, { name: 'asc' }],
  });
  res.json({ success: true, data: rows });
});

router.post(
  '/warehouses',
  authenticate,
  authorizeAny(PERMISSIONS.MASTER_MANAGE, PERMISSIONS.INVENTORY_MASTER_MANAGE),
  validate({ body: warehouseSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof warehouseSchema>;
    if (!(await assertProjectScopeIfSet(req.auth!.userId, req.auth!.role, body.projectId))) {
      res.status(403).json({ success: false, error: 'Forbidden: no access to target project.' });
      return;
    }
    const code = body.code.trim().toUpperCase();
    const dup = await prisma.warehouseLocation.findUnique({ where: { code } });
    if (dup) {
      res.status(409).json({ success: false, error: `Warehouse code '${code}' already exists.` });
      return;
    }
    const created = await prisma.warehouseLocation.create({
      data: {
        ...body,
        code,
        locationType: body.locationType.trim().toUpperCase(),
        projectId: body.locationType.toUpperCase() === 'CENTRAL' ? null : body.projectId || null,
        name: body.name.trim(),
      },
      include: { project: { select: { id: true, code: true, name: true } } },
    });
    res.status(201).json({ success: true, data: created });
  }
);

router.patch(
  '/warehouses/:id',
  authenticate,
  authorizeAny(PERMISSIONS.MASTER_MANAGE, PERMISSIONS.INVENTORY_MASTER_MANAGE),
  validate({ body: warehouseSchema.partial() }),
  async (req, res) => {
    const existing = await prisma.warehouseLocation.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      res.status(404).json({ success: false, error: 'Warehouse not found.' });
      return;
    }
    if (!(await assertProjectScopeIfSet(req.auth!.userId, req.auth!.role, existing.projectId))) {
      res.status(403).json({ success: false, error: 'Forbidden' });
      return;
    }
    const updated = await prisma.warehouseLocation.update({
      where: { id: existing.id },
      data: {
        ...(req.body.name !== undefined ? { name: req.body.name.trim() } : {}),
        ...(req.body.nameTa !== undefined ? { nameTa: req.body.nameTa } : {}),
        ...(req.body.locationType !== undefined ? { locationType: req.body.locationType.trim().toUpperCase() } : {}),
        ...(req.body.address !== undefined ? { address: req.body.address } : {}),
        ...(req.body.addressLine1 !== undefined ? { addressLine1: req.body.addressLine1 } : {}),
        ...(req.body.city !== undefined ? { city: req.body.city } : {}),
        ...(req.body.district !== undefined ? { district: req.body.district } : {}),
        ...(req.body.state !== undefined ? { state: req.body.state } : {}),
        ...(req.body.pinCode !== undefined ? { pinCode: req.body.pinCode } : {}),
        ...(req.body.isActive !== undefined ? { isActive: req.body.isActive } : {}),
      },
      include: { project: { select: { id: true, code: true, name: true } } },
    });
    res.json({ success: true, data: updated });
  }
);

router.delete(
  '/warehouses/:id',
  authenticate,
  authorizeAny(PERMISSIONS.MASTER_MANAGE, PERMISSIONS.INVENTORY_MASTER_MANAGE),
  async (req, res) => {
    const existing = await prisma.warehouseLocation.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      res.status(404).json({ success: false, error: 'Warehouse not found.' });
      return;
    }
    if (!(await assertProjectScopeIfSet(req.auth!.userId, req.auth!.role, existing.projectId))) {
      res.status(403).json({ success: false, error: 'Forbidden' });
      return;
    }
    const [matCount, eqCount, ledgerCount, poCount, grnCount] = await Promise.all([
      prisma.material.count({ where: { defaultWarehouseId: existing.id } }),
      prisma.equipment.count({ where: { currentWarehouseId: existing.id } }),
      prisma.materialStockLedger.count({
        where: { OR: [{ warehouseId: existing.id }, { destinationWarehouseId: existing.id }] },
      }),
      prisma.purchaseOrder.count({ where: { warehouseId: existing.id } }),
      prisma.goodsReceiptNote.count({ where: { warehouseId: existing.id } }),
    ]);
    const totalRefs = matCount + eqCount + ledgerCount + poCount + grnCount;
    if (totalRefs > 0) {
      res.status(409).json({
        success: false,
        error: `Cannot delete warehouse '${existing.code}' because ${totalRefs} linked master/inventory record(s) reference it. Set status to Inactive instead.`,
      });
      return;
    }
    await prisma.warehouseLocation.delete({ where: { id: existing.id } });
    res.json({ success: true, message: `Deleted warehouse '${existing.code}'.` });
  }
);

// ============================================================
// VENDORS MASTER + SEARCH + MATERIAL-VENDOR DEPENDENT SUGGESTIONS
// ============================================================

router.get(
  '/vendors',
  authenticate,
  authorizeAny(PERMISSIONS.MASTER_READ, PERMISSIONS.SUPPLIER_READ, PERMISSIONS.INVENTORY_READ),
  async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const projectId = typeof req.query.projectId === 'string' && req.query.projectId ? req.query.projectId : undefined;
    const materialId = typeof req.query.materialId === 'string' && req.query.materialId ? req.query.materialId : undefined;
    const vendorType = typeof req.query.vendorType === 'string' && req.query.vendorType ? req.query.vendorType : undefined;
    const activeOnly = req.query.activeOnly !== 'false';
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 50)));

    if (projectId && !(await assertProjectScopeIfSet(req.auth!.userId, req.auth!.role, projectId))) {
      res.status(403).json({ success: false, error: 'Forbidden' });
      return;
    }

    const canViewVal = await canViewInventoryValuation(req.auth!.role);
    const redacted = isStorekeeperFinancialRedacted(req.auth!.role, canViewVal);
    const scopeWhere = await getScopedOrNullWhere(req, projectId);

    const rows = await prisma.vendor.findMany({
      where: {
        ...(activeOnly ? { isActive: true } : {}),
        ...(vendorType ? { vendorType: { equals: vendorType, mode: 'insensitive' } } : {}),
        ...scopeWhere,
        ...(q
          ? {
              OR: [
                { name: { contains: q, mode: 'insensitive' } },
                { vendorCode: { contains: q, mode: 'insensitive' } },
                { gstNumber: { contains: q, mode: 'insensitive' } },
                { phone: { contains: q, mode: 'insensitive' } },
                { city: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: {
        project: { select: { id: true, code: true, name: true } },
        organizationAddressDetail: {
          select: {
            id: true,
            organizationName: true,
            organizationType: true,
            panNumber: true,
            gstNumber: true,
            status: true,
          },
        },
        materialMappings: {
          where: { isActive: true },
          include: { material: { select: { id: true, code: true, name: true, unit: true } } },
        },
      },
      orderBy: { name: 'asc' },
      take: limit,
    });

    const enriched = rows.map((v) => {
      const match = materialId ? v.materialMappings.find((m) => m.materialId === materialId) : undefined;
      return {
        ...v,
        defaultDailyRate: redacted || v.defaultDailyRate === null || v.defaultDailyRate === undefined ? null : Number(v.defaultDailyRate),
        suppliesSelectedMaterial: Boolean(match),
        preferredRateForMaterial:
          redacted || match?.preferredRate === null || match?.preferredRate === undefined
            ? null
            : Number(match.preferredRate),
        leadTimeDaysForMaterial: match?.leadTimeDays ?? null,
        vendorMaterialCodeForMaterial: match?.vendorMaterialCode ?? null,
        minOrderQtyForMaterial: match?.minOrderQty !== null && match?.minOrderQty !== undefined ? Number(match.minOrderQty) : null,
        materialMappings: redacted
          ? v.materialMappings.map((vm) => ({ ...vm, preferredRate: null }))
          : v.materialMappings,
      };
    });

    if (materialId) {
      enriched.sort((a, b) => Number(b.suppliesSelectedMaterial) - Number(a.suppliesSelectedMaterial));
    }

    res.json({ success: true, valuationRedacted: redacted, data: enriched });
  }
);

router.post(
  '/vendors',
  authenticate,
  authorizeAny(PERMISSIONS.MASTER_MANAGE, PERMISSIONS.SUPPLIER_MANAGE, PERMISSIONS.INVENTORY_MASTER_MANAGE),
  validate({ body: masterVendorSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof masterVendorSchema>;
    if (!(await assertProjectScopeIfSet(req.auth!.userId, req.auth!.role, body.projectId))) {
      res.status(403).json({ success: false, error: 'Forbidden: no access to target project.' });
      return;
    }

    const vendorCode = body.vendorCode ? body.vendorCode.trim().toUpperCase() : null;
    if (vendorCode) {
      const dup = await prisma.vendor.findFirst({
        where: { vendorCode: { equals: vendorCode, mode: 'insensitive' }, projectId: body.projectId || null },
      });
      if (dup) {
        res.status(409).json({ success: false, error: `Supplier code '${vendorCode}' already exists.` });
        return;
      }
    }

    if (body.organizationAddressDetailId) {
      const linkedOrg = await prisma.organizationAddressDetail.findFirst({
        where: { id: body.organizationAddressDetailId, tenantOrganizationId: req.auth!.organizationId, status: 'ACTIVE' },
        select: { id: true },
      });
      if (!linkedOrg) {
        res.status(400).json({ success: false, error: 'Linked active Organization Address Detail record not found.' });
        return;
      }
    }

    const composedAddress =
      body.address ||
      [body.addressLine1, body.addressLine2, body.city, body.district, body.state, body.pinCode].filter(Boolean).join(', ') ||
      null;

    const created = await prisma.vendor.create({
      data: {
        projectId: body.projectId || null,
        organizationAddressDetailId: body.organizationAddressDetailId || null,
        vendorCode,
        name: body.name.trim(),
        gstNumber: body.gstNumber?.trim().toUpperCase() || null,
        panNumber: body.panNumber?.trim().toUpperCase() || null,
        contactPerson: body.contactPerson || null,
        phone: body.phone || null,
        alternatePhone: body.alternatePhone || null,
        email: body.email || null,
        address: composedAddress,
        addressLine1: body.addressLine1 || null,
        addressLine2: body.addressLine2 || null,
        city: body.city || null,
        district: body.district || null,
        state: body.state || null,
        pinCode: body.pinCode || null,
        stateCode: body.stateCode || null,
        vendorType: body.vendorType || null,
        paymentTerms: body.paymentTerms || null,
        notes: body.notes || null,
        manpowerCategory: body.manpowerCategory || null,
        skillTier: body.skillTier || null,
        workerType: body.workerType || null,
        availableWorkforce: body.availableWorkforce ?? null,
        defaultDailyRate: body.defaultDailyRate ?? null,
        serviceLocation: body.serviceLocation || null,
        isActive: body.isActive ?? true,
      },
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId: created.projectId,
      action: 'MASTER_SUPPLIER_CREATE',
      resourceType: 'Vendor',
      resourceId: created.id,
      status: 'SUCCESS',
      req,
    });

    res.status(201).json({ success: true, data: created });
  }
);

router.patch(
  '/vendors/:id',
  authenticate,
  authorizeAny(PERMISSIONS.MASTER_MANAGE, PERMISSIONS.SUPPLIER_MANAGE, PERMISSIONS.INVENTORY_MASTER_MANAGE),
  validate({ body: masterVendorSchema.partial() }),
  async (req, res) => {
    const existing = await prisma.vendor.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      res.status(404).json({ success: false, error: 'Supplier not found.' });
      return;
    }
    if (!(await assertProjectScopeIfSet(req.auth!.userId, req.auth!.role, existing.projectId))) {
      res.status(403).json({ success: false, error: 'Forbidden' });
      return;
    }
    const body = req.body as Partial<z.infer<typeof masterVendorSchema>>;
    const updated = await prisma.vendor.update({
      where: { id: existing.id },
      data: {
        ...(body.organizationAddressDetailId !== undefined ? { organizationAddressDetailId: body.organizationAddressDetailId } : {}),
        ...(body.vendorCode !== undefined ? { vendorCode: body.vendorCode ? body.vendorCode.trim().toUpperCase() : null } : {}),
        ...(body.name !== undefined ? { name: body.name.trim() } : {}),
        ...(body.gstNumber !== undefined ? { gstNumber: body.gstNumber ? body.gstNumber.trim().toUpperCase() : null } : {}),
        ...(body.panNumber !== undefined ? { panNumber: body.panNumber ? body.panNumber.trim().toUpperCase() : null } : {}),
        ...(body.contactPerson !== undefined ? { contactPerson: body.contactPerson } : {}),
        ...(body.phone !== undefined ? { phone: body.phone } : {}),
        ...(body.alternatePhone !== undefined ? { alternatePhone: body.alternatePhone } : {}),
        ...(body.email !== undefined ? { email: body.email || null } : {}),
        ...(body.address !== undefined ? { address: body.address } : {}),
        ...(body.addressLine1 !== undefined ? { addressLine1: body.addressLine1 } : {}),
        ...(body.addressLine2 !== undefined ? { addressLine2: body.addressLine2 } : {}),
        ...(body.city !== undefined ? { city: body.city } : {}),
        ...(body.district !== undefined ? { district: body.district } : {}),
        ...(body.state !== undefined ? { state: body.state } : {}),
        ...(body.pinCode !== undefined ? { pinCode: body.pinCode } : {}),
        ...(body.stateCode !== undefined ? { stateCode: body.stateCode } : {}),
        ...(body.vendorType !== undefined ? { vendorType: body.vendorType } : {}),
        ...(body.paymentTerms !== undefined ? { paymentTerms: body.paymentTerms } : {}),
        ...(body.notes !== undefined ? { notes: body.notes } : {}),
        ...(body.manpowerCategory !== undefined ? { manpowerCategory: body.manpowerCategory } : {}),
        ...(body.skillTier !== undefined ? { skillTier: body.skillTier } : {}),
        ...(body.workerType !== undefined ? { workerType: body.workerType } : {}),
        ...(body.availableWorkforce !== undefined ? { availableWorkforce: body.availableWorkforce } : {}),
        ...(body.defaultDailyRate !== undefined ? { defaultDailyRate: body.defaultDailyRate } : {}),
        ...(body.serviceLocation !== undefined ? { serviceLocation: body.serviceLocation } : {}),
        ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
      },
    });
    res.json({ success: true, data: updated });
  }
);

router.delete(
  '/vendors/:id',
  authenticate,
  authorizeAny(PERMISSIONS.MASTER_MANAGE, PERMISSIONS.SUPPLIER_MANAGE, PERMISSIONS.INVENTORY_MASTER_MANAGE),
  async (req, res) => {
    const existing = await prisma.vendor.findUnique({
      where: { id: req.params.id },
      include: {
        _count: {
          select: {
            purchaseOrders: true,
            grns: true,
            expenses: true,
            suppliedEquipment: true,
            workers: true,
            manpowerLogs: true,
            stockLedger: true,
          },
        },
      },
    });
    if (!existing) {
      res.status(404).json({ success: false, error: 'Supplier not found.' });
      return;
    }
    if (!(await assertProjectScopeIfSet(req.auth!.userId, req.auth!.role, existing.projectId))) {
      res.status(403).json({ success: false, error: 'Forbidden' });
      return;
    }
    const c = existing._count;
    const totalRefs =
      c.purchaseOrders + c.grns + c.expenses + c.suppliedEquipment + c.workers + c.manpowerLogs + c.stockLedger;
    if (totalRefs > 0) {
      res.status(409).json({
        success: false,
        error: `Cannot delete supplier '${existing.name}' because ${totalRefs} transaction/operational record(s) reference it. Mark it Inactive instead.`,
      });
      return;
    }
    await prisma.vendor.delete({ where: { id: existing.id } });
    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId: existing.projectId,
      action: 'MASTER_SUPPLIER_DELETE',
      resourceType: 'Vendor',
      resourceId: existing.id,
      beforeState: { name: existing.name, vendorCode: existing.vendorCode },
      status: 'SUCCESS',
      req,
    });
    res.json({ success: true, message: `Deleted supplier '${existing.name}'.` });
  }
);

// ============================================================
// MATERIALS MASTER + FAST SEARCH + DEPENDENT VENDOR LOOKUP
// ============================================================

router.get('/materials', authenticate, authorizeAny(PERMISSIONS.MASTER_READ, PERMISSIONS.INVENTORY_READ), async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const projectId = typeof req.query.projectId === 'string' && req.query.projectId ? req.query.projectId : undefined;
  const warehouseId = typeof req.query.warehouseId === 'string' && req.query.warehouseId ? req.query.warehouseId : undefined;
  const vendorId = typeof req.query.vendorId === 'string' && req.query.vendorId ? req.query.vendorId : undefined;
  const category = typeof req.query.category === 'string' && req.query.category ? req.query.category : undefined;
  const scope = typeof req.query.scope === 'string' ? req.query.scope : projectId ? 'project_or_pool' : 'all';
  const activeOnly = req.query.activeOnly !== 'false';
  const limit = Math.min(100, Math.max(1, Number(req.query.limit || 40)));

  if (projectId && !(await assertProjectScopeIfSet(req.auth!.userId, req.auth!.role, projectId))) {
    res.status(403).json({ success: false, error: 'Forbidden' });
    return;
  }

  const canViewVal = await canViewInventoryValuation(req.auth!.role);
  const redacted = isStorekeeperFinancialRedacted(req.auth!.role, canViewVal);

  const scopeWhere =
    scope === 'pool'
      ? { projectId: null }
      : projectId
      ? { OR: [{ projectId: null }, { projectId }] }
      : await getScopedOrNullWhere(req);

  const rows = await prisma.material.findMany({
    where: {
      ...scopeWhere,
      ...(activeOnly ? { isActive: true } : {}),
      ...(category ? { category: { equals: category, mode: 'insensitive' } } : {}),
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              { code: { contains: q, mode: 'insensitive' } },
              { nameTa: { contains: q, mode: 'insensitive' } },
              { aliases: { contains: q, mode: 'insensitive' } },
              { hsnCode: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    },
    include: {
      defaultWarehouse: { select: { id: true, code: true, name: true, locationType: true } },
      project: { select: { id: true, code: true, name: true } },
      vendorMappings: {
        where: { isActive: true },
        include: {
          vendor: {
            select: { id: true, vendorCode: true, name: true, gstNumber: true, phone: true, state: true, isActive: true },
          },
        },
        orderBy: [{ isPreferred: 'desc' }],
      },
      stockLedger: {
        select: {
          projectId: true,
          fromProjectId: true,
          toProjectId: true,
          warehouseId: true,
          destinationWarehouseId: true,
          movementType: true,
          quantityDelta: true,
          unitRate: true,
          totalCost: true,
          condition: true,
          isReversed: true,
        },
      },
    },
    orderBy: [{ name: 'asc' }],
    take: limit,
  });

  const enriched = rows.map((m) => {
    const isCompanyPool = m.projectId === null;
    const poolSummary = computeCompanyPoolSummary(m.stockLedger);
    const projectPoolSummary = projectId ? computeProjectPoolMaterialSummary(m.stockLedger, projectId) : null;
    const localSummary = computeStockSummary(m.stockLedger);

    const centralQty = isCompanyPool ? poolSummary.companyRemainingQty : localSummary.currentStock;
    let availableQty = isCompanyPool
      ? scope === 'project' && projectPoolSummary
        ? projectPoolSummary.remainingQty
        : poolSummary.companyRemainingQty
      : localSummary.currentStock;

    if (warehouseId) {
      availableQty = computeWarehouseStock(m.stockLedger, warehouseId, m.defaultWarehouseId);
    }

    const vendorMatch = vendorId ? m.vendorMappings.find((vm) => vm.vendorId === vendorId) : undefined;
    const effectiveRate =
      vendorMatch?.preferredRate !== null && vendorMatch?.preferredRate !== undefined
        ? Number(vendorMatch.preferredRate)
        : isCompanyPool && poolSummary.avgUnitRate > 0
        ? poolSummary.avgUnitRate
        : Number(m.standardRate);

    return {
      id: m.id,
      projectId: m.projectId,
      isCompanyPool,
      code: m.code,
      name: m.name,
      nameTa: m.nameTa,
      category: m.category,
      description: m.description,
      aliases: m.aliases,
      unit: m.unit,
      standardRate: redacted ? null : Number(m.standardRate),
      suggestedRate: redacted ? null : effectiveRate,
      gstSlabId: m.gstSlabId ?? null,
      defaultGstRate: Number(m.defaultGstRate),
      hsnCode: m.hsnCode,
      reorderLevel: Number(m.reorderLevel),
      defaultWarehouseId: m.defaultWarehouseId,
      defaultWarehouse: m.defaultWarehouse,
      project: m.project,
      boqItemId: m.boqItemId,
      isActive: m.isActive,
      centralRemainingQty: centralQty,
      projectRemainingQty: projectPoolSummary ? projectPoolSummary.remainingQty : isCompanyPool ? null : localSummary.currentStock,
      availableQty,
      suppliedBySelectedVendor: Boolean(vendorMatch),
      mappedVendors: m.vendorMappings.map((vm) => ({
        mappingId: vm.id,
        vendorId: vm.vendorId,
        vendorCode: vm.vendor.vendorCode,
        vendorMaterialCode: vm.vendorMaterialCode ?? null,
        name: vm.vendor.name,
        gstNumber: vm.vendor.gstNumber,
        phone: vm.vendor.phone,
        isPreferred: vm.isPreferred,
        preferredRate: redacted || vm.preferredRate === null ? null : Number(vm.preferredRate),
        leadTimeDays: vm.leadTimeDays,
        minOrderQty: vm.minOrderQty !== null && vm.minOrderQty !== undefined ? Number(vm.minOrderQty) : null,
      })),
    };
  });

  if (vendorId) {
    enriched.sort((a, b) => Number(b.suppliedBySelectedVendor) - Number(a.suppliedBySelectedVendor));
  }

  res.json({ success: true, valuationRedacted: redacted, data: enriched });
});

router.post(
  '/materials',
  authenticate,
  authorizeAny(PERMISSIONS.MASTER_MANAGE, PERMISSIONS.INVENTORY_MASTER_MANAGE),
  validate({ body: masterMaterialSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof masterMaterialSchema>;
    if (!(await assertProjectScopeIfSet(req.auth!.userId, req.auth!.role, body.projectId))) {
      res.status(403).json({ success: false, error: 'Forbidden' });
      return;
    }

    const code = body.code.trim().toUpperCase();
    const dup = await prisma.material.findFirst({
      where: {
        code: { equals: code, mode: 'insensitive' },
        projectId: body.projectId || null,
      },
    });
    if (dup) {
      res.status(409).json({ success: false, error: `Material code '${code}' already exists in this scope.` });
      return;
    }

    if (body.projectId && body.boqItemId) {
      const boqCheck = await validateBoqItemsInProject(body.projectId, [body.boqItemId]);
      if (!boqCheck.valid) {
        res.status(400).json({ success: false, error: boqCheck.error });
        return;
      }
    }

    const slab =
      body.gstSlabId && prisma.gstSlab?.findUnique
        ? await prisma.gstSlab.findUnique({ where: { id: body.gstSlabId } })
        : null;

    const created = await prisma.$transaction(async (tx) => {
      const mat = await tx.material.create({
        data: {
          projectId: body.projectId || null,
          code,
          name: body.name.trim(),
          nameTa: body.nameTa || null,
          category: body.category.trim(),
          description: body.description || null,
          aliases: body.aliases || null,
          unit: body.unit.trim().toUpperCase(),
          standardRate: body.standardRate,
          gstSlabId: slab?.id || body.gstSlabId || null,
          defaultGstRate: slab ? Number(slab.gstPct) : body.defaultGstRate,
          hsnCode: body.hsnCode || slab?.hsnSacCode || null,
          reorderLevel: body.reorderLevel,
          defaultWarehouseId: body.defaultWarehouseId || null,
          boqItemId: body.projectId ? body.boqItemId || null : null,
          isActive: body.isActive ?? true,
          createdById: req.auth!.userId,
        },
      });

      if (body.openingStock > 0) {
        await tx.materialStockLedger.create({
          data: {
            projectId: mat.projectId,
            warehouseId: mat.defaultWarehouseId,
            materialId: mat.id,
            movementType: StockMovementType.OPENING,
            quantityDelta: body.openingStock,
            unitRate: body.standardRate,
            gstRate: slab ? Number(slab.gstPct) : body.defaultGstRate,
            taxableAmount: Math.round(body.openingStock * body.standardRate * 100) / 100,
            totalCost: Math.round(body.openingStock * body.standardRate * 100) / 100,
            materialCodeSnapshot: mat.code,
            materialNameSnapshot: mat.name,
            unitSnapshot: mat.unit,
            referenceType: mat.projectId ? 'OPENING' : 'COMPANY_OPENING',
            recordedById: req.auth!.userId,
            remarks: 'Opening stock on master registration',
          },
        });
      }

      if (body.standardRate > 0) {
        await tx.materialRateHistory.create({
          data: {
            projectId: mat.projectId,
            materialId: mat.id,
            unitRate: body.standardRate,
            effectiveDate: new Date(),
            sourceRef: 'MASTER_STANDARD_RATE',
          },
        });
      }

      return mat;
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId: created.projectId,
      action: 'MASTER_MATERIAL_CREATE',
      resourceType: 'Material',
      resourceId: created.id,
      status: 'SUCCESS',
      req,
    });

    res.status(201).json({ success: true, data: created });
  }
);

router.patch(
  '/materials/:id',
  authenticate,
  authorizeAny(PERMISSIONS.MASTER_MANAGE, PERMISSIONS.INVENTORY_MASTER_MANAGE),
  validate({ body: masterMaterialSchema.partial() }),
  async (req, res) => {
    const existing = await prisma.material.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      res.status(404).json({ success: false, error: 'Material not found.' });
      return;
    }
    if (!(await assertProjectScopeIfSet(req.auth!.userId, req.auth!.role, existing.projectId))) {
      res.status(403).json({ success: false, error: 'Forbidden' });
      return;
    }
    const body = req.body as Partial<z.infer<typeof masterMaterialSchema>>;
    if (body.code && body.code.trim().toUpperCase() !== existing.code) {
      const nextCode = body.code.trim().toUpperCase();
      const dup = await prisma.material.findFirst({
        where: { code: nextCode, projectId: existing.projectId, id: { not: existing.id } },
      });
      if (dup) {
        res.status(409).json({ success: false, error: `Material code '${nextCode}' already exists.` });
        return;
      }
    }

    const updated = await prisma.material.update({
      where: { id: existing.id },
      data: {
        ...(body.code !== undefined ? { code: body.code.trim().toUpperCase() } : {}),
        ...(body.name !== undefined ? { name: body.name.trim() } : {}),
        ...(body.nameTa !== undefined ? { nameTa: body.nameTa } : {}),
        ...(body.category !== undefined ? { category: body.category.trim() } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.aliases !== undefined ? { aliases: body.aliases } : {}),
        ...(body.unit !== undefined ? { unit: body.unit.trim().toUpperCase() } : {}),
        ...(body.standardRate !== undefined ? { standardRate: body.standardRate } : {}),
        ...(body.gstSlabId !== undefined ? { gstSlabId: body.gstSlabId } : {}),
        ...(body.defaultGstRate !== undefined ? { defaultGstRate: body.defaultGstRate } : {}),
        ...(body.hsnCode !== undefined ? { hsnCode: body.hsnCode } : {}),
        ...(body.reorderLevel !== undefined ? { reorderLevel: body.reorderLevel } : {}),
        ...(body.defaultWarehouseId !== undefined ? { defaultWarehouseId: body.defaultWarehouseId } : {}),
        ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
      },
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId: existing.projectId,
      action: 'MASTER_MATERIAL_UPDATE',
      resourceType: 'Material',
      resourceId: existing.id,
      status: 'SUCCESS',
      req,
      beforeState: { name: existing.name, unit: existing.unit, standardRate: existing.standardRate },
      afterState: { name: updated.name, unit: updated.unit, standardRate: updated.standardRate },
    });

    res.json({ success: true, data: updated });
  }
);

router.delete(
  '/materials/:id',
  authenticate,
  authorizeAny(PERMISSIONS.MASTER_MANAGE, PERMISSIONS.INVENTORY_MASTER_MANAGE),
  async (req, res) => {
    const existing = await prisma.material.findUnique({
      where: { id: req.params.id },
      include: {
        _count: {
          select: {
            reqItems: true,
            poItems: true,
            grnItems: true,
            stockLedger: true,
            allocations: true,
            expenses: true,
          },
        },
      },
    });
    if (!existing) {
      res.status(404).json({ success: false, error: 'Material not found.' });
      return;
    }
    if (!(await assertProjectScopeIfSet(req.auth!.userId, req.auth!.role, existing.projectId))) {
      res.status(403).json({ success: false, error: 'Forbidden' });
      return;
    }
    const c = existing._count;
    const totalRefs = c.reqItems + c.poItems + c.grnItems + c.stockLedger + c.allocations + c.expenses;
    if (totalRefs > 0) {
      res.status(409).json({
        success: false,
        error: `Cannot delete material '${existing.code}' because ${totalRefs} transaction/ledger record(s) reference it. Mark it Inactive instead.`,
      });
      return;
    }
    await prisma.material.delete({ where: { id: existing.id } });
    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId: existing.projectId,
      action: 'MASTER_MATERIAL_DELETE',
      resourceType: 'Material',
      resourceId: existing.id,
      beforeState: { code: existing.code, name: existing.name },
      status: 'SUCCESS',
      req,
    });
    res.json({ success: true, message: `Deleted material '${existing.code}'.` });
  }
);

// ============================================================
// MATERIAL <-> VENDOR MAPPINGS
// ============================================================

router.get('/mappings', authenticate, authorizeAny(PERMISSIONS.MASTER_READ, PERMISSIONS.SUPPLIER_READ, PERMISSIONS.INVENTORY_READ), async (req, res) => {
  const materialId = typeof req.query.materialId === 'string' && req.query.materialId ? req.query.materialId : undefined;
  const vendorId = typeof req.query.vendorId === 'string' && req.query.vendorId ? req.query.vendorId : undefined;
  const activeOnly = req.query.activeOnly === 'true';

  const canViewVal = await canViewInventoryValuation(req.auth!.role);
  const redacted = isStorekeeperFinancialRedacted(req.auth!.role, canViewVal);

  const rows = await prisma.materialVendorMapping.findMany({
    where: {
      ...(materialId ? { materialId } : {}),
      ...(vendorId ? { vendorId } : {}),
      ...(activeOnly ? { isActive: true } : {}),
    },
    include: {
      material: { select: { id: true, code: true, name: true, category: true, unit: true, defaultGstRate: true } },
      vendor: { select: { id: true, vendorCode: true, name: true, gstNumber: true, phone: true } },
    },
    orderBy: [{ isPreferred: 'desc' }, { createdAt: 'desc' }],
  });

  res.json({
    success: true,
    data: rows.map((r) => ({
      ...r,
      preferredRate: redacted || r.preferredRate === null ? null : Number(r.preferredRate),
      minOrderQty: r.minOrderQty !== null && r.minOrderQty !== undefined ? Number(r.minOrderQty) : null,
    })),
  });
});

router.post(
  '/mappings',
  authenticate,
  authorizeAny(PERMISSIONS.MASTER_MANAGE, PERMISSIONS.SUPPLIER_MANAGE, PERMISSIONS.INVENTORY_MASTER_MANAGE),
  validate({ body: mappingSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof mappingSchema>;
    const [mat, vendor] = await Promise.all([
      prisma.material.findUnique({ where: { id: body.materialId } }),
      prisma.vendor.findUnique({ where: { id: body.vendorId } }),
    ]);
    if (!mat || !vendor) {
      res.status(404).json({ success: false, error: 'Material or Supplier not found.' });
      return;
    }

    const saved = await prisma.materialVendorMapping.upsert({
      where: { materialId_vendorId: { materialId: body.materialId, vendorId: body.vendorId } },
      update: {
        vendorMaterialCode: body.vendorMaterialCode ?? undefined,
        preferredRate: body.preferredRate ?? undefined,
        leadTimeDays: body.leadTimeDays ?? undefined,
        minOrderQty: body.minOrderQty ?? undefined,
        isPreferred: body.isPreferred,
        isActive: body.isActive,
        notes: body.notes ?? undefined,
      },
      create: {
        materialId: body.materialId,
        vendorId: body.vendorId,
        vendorMaterialCode: body.vendorMaterialCode || null,
        preferredRate: body.preferredRate ?? null,
        leadTimeDays: body.leadTimeDays ?? null,
        minOrderQty: body.minOrderQty ?? null,
        isPreferred: body.isPreferred,
        isActive: body.isActive,
        notes: body.notes || null,
      },
      include: {
        material: { select: { id: true, code: true, name: true, unit: true } },
        vendor: { select: { id: true, vendorCode: true, name: true, gstNumber: true } },
      },
    });
    res.status(201).json({ success: true, data: saved });
  }
);

router.patch(
  '/mappings/:id',
  authenticate,
  authorizeAny(PERMISSIONS.MASTER_MANAGE, PERMISSIONS.SUPPLIER_MANAGE, PERMISSIONS.INVENTORY_MASTER_MANAGE),
  validate({ body: mappingSchema.partial() }),
  async (req, res) => {
    const existing = await prisma.materialVendorMapping.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      res.status(404).json({ success: false, error: 'Material-Supplier mapping not found.' });
      return;
    }
    const body = req.body as Partial<z.infer<typeof mappingSchema>>;
    const updated = await prisma.materialVendorMapping.update({
      where: { id: existing.id },
      data: {
        ...(body.vendorMaterialCode !== undefined ? { vendorMaterialCode: body.vendorMaterialCode } : {}),
        ...(body.preferredRate !== undefined ? { preferredRate: body.preferredRate } : {}),
        ...(body.leadTimeDays !== undefined ? { leadTimeDays: body.leadTimeDays } : {}),
        ...(body.minOrderQty !== undefined ? { minOrderQty: body.minOrderQty } : {}),
        ...(body.isPreferred !== undefined ? { isPreferred: body.isPreferred } : {}),
        ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
        ...(body.notes !== undefined ? { notes: body.notes } : {}),
      },
      include: {
        material: { select: { id: true, code: true, name: true, unit: true } },
        vendor: { select: { id: true, vendorCode: true, name: true, gstNumber: true } },
      },
    });
    res.json({ success: true, data: updated });
  }
);

router.delete(
  '/mappings/:id',
  authenticate,
  authorizeAny(PERMISSIONS.MASTER_MANAGE, PERMISSIONS.SUPPLIER_MANAGE, PERMISSIONS.INVENTORY_MASTER_MANAGE),
  async (req, res) => {
    await prisma.materialVendorMapping.delete({ where: { id: req.params.id } });
    res.json({ success: true });
  }
);

// ============================================================
// MACHINERY MASTER SEARCH, CREATE & EDIT
// ============================================================

router.get(
  '/equipment',
  authenticate,
  authorizeAny(PERMISSIONS.MASTER_READ, PERMISSIONS.MACHINERY_READ, PERMISSIONS.FLEET_READ),
  async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const projectId = typeof req.query.projectId === 'string' && req.query.projectId ? req.query.projectId : undefined;
    const ownership = typeof req.query.ownership === 'string' && req.query.ownership ? req.query.ownership : undefined;
    const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : undefined;
    const activeOnly = req.query.activeOnly !== 'false';
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 50)));

    if (projectId && !(await assertProjectScopeIfSet(req.auth!.userId, req.auth!.role, projectId))) {
      res.status(403).json({ success: false, error: 'Forbidden' });
      return;
    }

    const canViewVal = await canViewInventoryValuation(req.auth!.role);
    const redacted = isStorekeeperFinancialRedacted(req.auth!.role, canViewVal);
    const scopeWhere = await getScopedOrNullWhere(req, projectId);

    const rows = await prisma.equipment.findMany({
      where: {
        ...(activeOnly ? { isActive: true } : {}),
        ...(ownership ? { ownership: ownership as OwnershipType } : {}),
        ...(status ? { status: status as any } : {}),
        ...scopeWhere,
        ...(q
          ? {
              OR: [
                { name: { contains: q, mode: 'insensitive' } },
                { assetCode: { contains: q, mode: 'insensitive' } },
                { brand: { contains: q, mode: 'insensitive' } },
                { make: { contains: q, mode: 'insensitive' } },
                { model: { contains: q, mode: 'insensitive' } },
                { registrationNumber: { contains: q, mode: 'insensitive' } },
                { serialNumber: { contains: q, mode: 'insensitive' } },
                { category: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: {
        project: { select: { id: true, code: true, name: true } },
        currentWarehouse: { select: { id: true, code: true, name: true, locationType: true } },
        vendor: { select: { id: true, name: true, gstNumber: true, phone: true } },
        assignments: {
          where: { status: 'ACTIVE' },
          include: { project: { select: { id: true, code: true, name: true } } },
          take: 1,
        },
      },
      orderBy: [{ name: 'asc' }],
      take: limit,
    });

    const enriched = rows.map((eq) => {
      const activeAssignment = eq.assignments[0] || null;
      const isBusy = Boolean(activeAssignment) || eq.status !== 'ACTIVE' || !eq.isActive;
      let unavailableReason: string | null = null;
      if (!eq.isActive) unavailableReason = 'Asset deactivated';
      else if (eq.status === 'MAINTENANCE') unavailableReason = 'Under maintenance';
      else if (eq.status === 'RETIRED') unavailableReason = 'Retired';
      else if (eq.status === 'IDLE') unavailableReason = 'Marked IDLE / hold';
      else if (activeAssignment) {
        unavailableReason = `Allocated to ${activeAssignment.project.code} (${activeAssignment.project.name})`;
      }

      return {
        ...eq,
        purchaseValue: redacted ? null : Number(eq.purchaseValue),
        hourlyRate: redacted ? null : Number(eq.hourlyRate),
        dailyRate: redacted || eq.dailyRate === null || eq.dailyRate === undefined ? null : Number(eq.dailyRate),
        currentMeterHours: Number(eq.currentMeterHours),
        nextServiceHours: Number(eq.nextServiceHours),
        serviceIntervalHours: Number(eq.serviceIntervalHours),
        activeAssignment,
        isAvailableForAllocation: !isBusy,
        unavailableReason,
      };
    });

    res.json({ success: true, valuationRedacted: redacted, data: enriched });
  }
);

router.post(
  '/equipment',
  authenticate,
  authorizeAny(PERMISSIONS.MASTER_MANAGE, PERMISSIONS.MACHINERY_MANAGE, PERMISSIONS.FLEET_MANAGE),
  validate({ body: masterEquipmentSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof masterEquipmentSchema>;
    if (!(await assertProjectScopeIfSet(req.auth!.userId, req.auth!.role, body.projectId))) {
      res.status(403).json({ success: false, error: 'Forbidden' });
      return;
    }

    const assetCode = body.assetCode.trim().toUpperCase();
    const dup = await prisma.equipment.findFirst({
      where: { assetCode, projectId: body.projectId || null },
    });
    if (dup) {
      res.status(409).json({ success: false, error: `Asset code '${assetCode}' already exists.` });
      return;
    }

    const created = await prisma.equipment.create({
      data: {
        projectId: body.projectId || null,
        currentWarehouseId: body.currentWarehouseId || null,
        vendorId: body.vendorId || null,
        assetCode,
        name: body.name.trim(),
        category: body.category || null,
        brand: body.brand || body.make || null,
        make: body.make || body.brand || null,
        model: body.model || null,
        registrationNumber: body.registrationNumber?.trim().toUpperCase() || null,
        serialNumber: body.serialNumber?.trim().toUpperCase() || null,
        capacity: body.capacity || null,
        ownership: body.ownership as OwnershipType,
        purchaseDate: body.purchaseDate ? new Date(body.purchaseDate) : null,
        purchaseValue: body.purchaseValue,
        gstRate: body.gstRate,
        hourlyRate: body.hourlyRate,
        rentalRateUnit: body.rentalRateUnit || 'HOURLY',
        dailyRate: body.dailyRate ?? 0,
        rentalStartDate: body.rentalStartDate ? new Date(body.rentalStartDate) : null,
        rentalEndDate: body.rentalEndDate ? new Date(body.rentalEndDate) : null,
        meterType: body.meterType,
        serviceIntervalHours: body.serviceIntervalHours,
        currentMeterHours: body.currentMeterHours,
        nextServiceHours: body.currentMeterHours + body.serviceIntervalHours,
        warrantyExpiry: body.warrantyExpiry ? new Date(body.warrantyExpiry) : null,
        insuranceExpiry: body.insuranceExpiry ? new Date(body.insuranceExpiry) : null,
        remarks: body.remarks || null,
        isActive: body.isActive ?? true,
        status: (body.status as any) || 'ACTIVE',
      },
      include: {
        currentWarehouse: { select: { id: true, code: true, name: true } },
        vendor: { select: { id: true, name: true } },
      },
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId: created.projectId,
      action: 'MASTER_EQUIPMENT_CREATE',
      resourceType: 'Equipment',
      resourceId: created.id,
      status: 'SUCCESS',
      req,
    });

    res.status(201).json({ success: true, data: created });
  }
);

router.patch(
  '/equipment/:id',
  authenticate,
  authorizeAny(PERMISSIONS.MASTER_MANAGE, PERMISSIONS.MACHINERY_MANAGE, PERMISSIONS.FLEET_MANAGE),
  validate({ body: masterEquipmentSchema.partial() }),
  async (req, res) => {
    const existing = await prisma.equipment.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      res.status(404).json({ success: false, error: 'Equipment asset not found.' });
      return;
    }
    if (!(await assertProjectScopeIfSet(req.auth!.userId, req.auth!.role, existing.projectId))) {
      res.status(403).json({ success: false, error: 'Forbidden' });
      return;
    }
    const body = req.body as Partial<z.infer<typeof masterEquipmentSchema>>;
    const updated = await prisma.equipment.update({
      where: { id: existing.id },
      data: {
        ...(body.name !== undefined ? { name: body.name.trim() } : {}),
        ...(body.category !== undefined ? { category: body.category } : {}),
        ...(body.brand !== undefined ? { brand: body.brand } : {}),
        ...(body.make !== undefined ? { make: body.make } : {}),
        ...(body.model !== undefined ? { model: body.model } : {}),
        ...(body.registrationNumber !== undefined ? { registrationNumber: body.registrationNumber?.trim().toUpperCase() || null } : {}),
        ...(body.serialNumber !== undefined ? { serialNumber: body.serialNumber?.trim().toUpperCase() || null } : {}),
        ...(body.capacity !== undefined ? { capacity: body.capacity } : {}),
        ...(body.ownership !== undefined ? { ownership: body.ownership as OwnershipType } : {}),
        ...(body.purchaseDate !== undefined ? { purchaseDate: body.purchaseDate ? new Date(body.purchaseDate) : null } : {}),
        ...(body.hourlyRate !== undefined ? { hourlyRate: body.hourlyRate } : {}),
        ...(body.rentalRateUnit ? { rentalRateUnit: body.rentalRateUnit } : {}),
        ...(body.dailyRate !== undefined && body.dailyRate !== null ? { dailyRate: body.dailyRate } : {}),
        ...(body.rentalStartDate !== undefined ? { rentalStartDate: body.rentalStartDate ? new Date(body.rentalStartDate) : null } : {}),
        ...(body.rentalEndDate !== undefined ? { rentalEndDate: body.rentalEndDate ? new Date(body.rentalEndDate) : null } : {}),
        ...(body.purchaseValue !== undefined ? { purchaseValue: body.purchaseValue } : {}),
        ...(body.gstRate !== undefined ? { gstRate: body.gstRate } : {}),
        ...(body.currentWarehouseId !== undefined ? { currentWarehouseId: body.currentWarehouseId } : {}),
        ...(body.vendorId !== undefined ? { vendorId: body.vendorId } : {}),
        ...(body.meterType !== undefined ? { meterType: body.meterType } : {}),
        ...(body.currentMeterHours !== undefined ? { currentMeterHours: body.currentMeterHours } : {}),
        ...(body.serviceIntervalHours !== undefined ? { serviceIntervalHours: body.serviceIntervalHours } : {}),
        ...(body.status !== undefined ? { status: body.status as any } : {}),
        ...(body.warrantyExpiry !== undefined ? { warrantyExpiry: body.warrantyExpiry ? new Date(body.warrantyExpiry) : null } : {}),
        ...(body.insuranceExpiry !== undefined ? { insuranceExpiry: body.insuranceExpiry ? new Date(body.insuranceExpiry) : null } : {}),
        ...(body.remarks !== undefined ? { remarks: body.remarks } : {}),
        ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
      },
    });
    res.json({ success: true, data: updated });
  }
);

router.delete(
  '/equipment/:id',
  authenticate,
  authorizeAny(PERMISSIONS.MASTER_MANAGE, PERMISSIONS.MACHINERY_MANAGE, PERMISSIONS.FLEET_MANAGE),
  async (req, res) => {
    const existing = await prisma.equipment.findUnique({
      where: { id: req.params.id },
      include: {
        _count: {
          select: {
            assignments: true,
            logs: true,
            maintenances: true,
          },
        },
      },
    });
    if (!existing) {
      res.status(404).json({ success: false, error: 'Equipment asset not found.' });
      return;
    }
    if (!(await assertProjectScopeIfSet(req.auth!.userId, req.auth!.role, existing.projectId))) {
      res.status(403).json({ success: false, error: 'Forbidden' });
      return;
    }
    const c = existing._count;
    const totalRefs = c.assignments + c.logs + c.maintenances;
    if (totalRefs > 0) {
      res.status(409).json({
        success: false,
        error: `Cannot delete machinery '${existing.assetCode}' because ${totalRefs} fleet/maintenance record(s) reference it. Mark it Inactive instead.`,
      });
      return;
    }
    await prisma.equipment.delete({ where: { id: existing.id } });
    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId: existing.projectId,
      action: 'MASTER_EQUIPMENT_DELETE',
      resourceType: 'Equipment',
      resourceId: existing.id,
      beforeState: { assetCode: existing.assetCode, name: existing.name },
      status: 'SUCCESS',
      req,
    });
    res.json({ success: true, message: `Deleted machinery '${existing.assetCode}'.` });
  }
);

export default router;
