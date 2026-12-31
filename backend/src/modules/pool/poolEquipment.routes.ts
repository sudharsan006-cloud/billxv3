import { Router } from 'express';
import { z } from 'zod';
import {
  EquipmentStatus,
  MaintenanceType,
  OwnershipType,
  SparePartMovementType,
} from '@prisma/client';
import { prisma } from '../../config/prisma';
import { HttpError, lockRowForUpdate, runLockedTransaction } from '../../config/dbLocks';
import { authenticate } from '../../middleware/authenticate';
import { authorize, authorizeAny, userHasProjectAccess } from '../../middleware/rbac';
import { validateBoqItemsInProject } from '../../middleware/projectScopeValidation';
import { recordAuditLog } from '../../middleware/audit';
import { validate } from '../../middleware/validate';
import { PERMISSIONS } from '../auth/permissions';
import { computeCompanyEquipmentSummary, isServiceDue } from '../fleet/fleetMetrics';
import { computeSparePartStock } from '../inventory/inventoryLedger';
import { canViewInventoryValuation, isStorekeeperFinancialRedacted } from '../inventory/inventoryPermissions';

const router = Router();

const companyEquipmentSchema = z.object({
  assetCode: z.string().min(2).max(50),
  assetType: z.string().min(2).max(60).default('MACHINERY'),
  name: z.string().min(2).max(150),
  category: z.string().max(80).optional().nullable(),
  brand: z.string().max(100).optional().nullable(),
  make: z.string().max(100).optional().nullable(),
  model: z.string().max(100).optional().nullable(),
  capacity: z.string().max(80).optional().nullable(),
  registrationNumber: z.string().max(80).optional().nullable(),
  serialNumber: z.string().max(100).optional().nullable(),
  chassisNumber: z.string().max(80).optional().nullable(),
  manufactureYear: z.coerce.number().int().min(1950).max(2100).optional().nullable(),
  purchaseDate: z.string().optional().nullable(),
  purchaseValue: z.coerce.number().min(0).optional().nullable(),
  vendorId: z.string().uuid().optional().nullable(),
  gstRate: z.coerce.number().min(0).max(100).optional().nullable(),
  currentWarehouseId: z.string().uuid().optional().nullable(),
  warrantyExpiry: z.string().optional().nullable(),
  insuranceExpiry: z.string().optional().nullable(),
  ownerName: z.string().max(150).optional().nullable(),
  ownership: z.enum(['OWNED', 'RENTED']).default('OWNED'),
  meterType: z.enum(['HOURS', 'KM']).default('HOURS'),
  hourlyRate: z.coerce.number().min(0).default(0),
  serviceIntervalHours: z.coerce.number().positive().default(250),
  currentMeterHours: z.coerce.number().min(0).default(0),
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

const poolSingleMaintenanceSchema = z.object({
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

const releaseEquipmentSchema = z.object({
  reason: z.string().max(300).optional().nullable(),
});

const statusChangeSchema = z.object({
  status: z.enum(['ACTIVE', 'MAINTENANCE', 'BROKEN', 'IDLE', 'RETIRED']),
  reason: z.string().max(300).optional().nullable(),
});

const companyMaintenanceSchema = z.object({
  equipmentId: z.string().uuid(),
  projectId: z.string().uuid().optional().nullable(),
  maintenanceType: z.enum(['PREVENTIVE', 'BREAKDOWN', 'REPAIR']),
  status: z.enum(['SCHEDULED', 'IN_PROGRESS', 'COMPLETED']).default('COMPLETED'),
  serviceDate: z.string(),
  scheduledDate: z.string().optional().nullable(),
  meterHoursAtService: z.coerce.number().min(0).default(0),
  nextDueHours: z.coerce.number().min(0).optional().nullable(),
  description: z.string().min(3).max(500),
  cost: z.coerce.number().min(0).default(0),
  performedBy: z.string().max(150).optional().nullable(),
  partsUsed: z
    .array(
      z.object({
        sparePartId: z.string().uuid(),
        quantity: z.coerce.number().positive(),
      })
    )
    .optional(),
});

const companySparePartSchema = z.object({
  partCode: z.string().min(2).max(50),
  name: z.string().min(2).max(150),
  unit: z.string().min(1).max(20).default('NOS'),
  stockQty: z.coerce.number().min(0).default(0),
  unitCost: z.coerce.number().min(0).default(0),
  reorderLevel: z.coerce.number().min(0).default(2),
});

function datesOverlap(aStart: Date, aEnd: Date | null, bStart: Date, bEnd: Date | null): boolean {
  const effectiveAEnd = aEnd ? aEnd.getTime() : Number.MAX_SAFE_INTEGER;
  const effectiveBEnd = bEnd ? bEnd.getTime() : Number.MAX_SAFE_INTEGER;
  return aStart.getTime() <= effectiveBEnd && bStart.getTime() <= effectiveAEnd;
}

router.get(
  '/equipment',
  authenticate,
  authorizeAny(PERMISSIONS.POOL_READ, PERMISSIONS.FLEET_READ),
  async (req, res) => {
    const activeOnly = req.query.activeOnly === 'true';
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

    const summary = computeCompanyEquipmentSummary(items);
    const redact = isStorekeeperFinancialRedacted(
      req.auth!.role,
      await canViewInventoryValuation(req.auth!.role)
    );
    const nowMs = Date.now();
    const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;

    const data = items.map((eq) => {
      const activeAlloc = eq.assignments[0] || null;
      const currentHours = Number(eq.currentMeterHours ?? 0);
      const nextHours = Number(eq.nextServiceHours ?? 250);
      const serviceAlert = isServiceDue(currentHours, nextHours);
      const insExp = eq.insuranceExpiry ? new Date(eq.insuranceExpiry).getTime() : null;
      const insuranceExpiringSoon = insExp !== null && insExp - nowMs <= thirtyDaysMs;

      return {
        id: eq.id,
        assetCode: eq.assetCode,
        assetType: eq.assetType || 'MACHINERY',
        name: eq.name,
        category: eq.category ?? null,
        brand: eq.brand ?? null,
        make: eq.make,
        model: eq.model,
        capacity: eq.capacity,
        registrationNumber: eq.registrationNumber || null,
        serialNumber: eq.serialNumber ?? null,
        chassisNumber: eq.chassisNumber || null,
        manufactureYear: eq.manufactureYear ?? null,
        purchaseDate: eq.purchaseDate ?? null,
        purchaseValue: redact ? null : eq.purchaseValue !== null && eq.purchaseValue !== undefined ? Number(eq.purchaseValue) : null,
        vendorId: eq.vendorId ?? null,
        currentWarehouseId: eq.currentWarehouseId ?? null,
        warrantyExpiry: eq.warrantyExpiry ?? null,
        insuranceExpiry: eq.insuranceExpiry || null,
        insuranceExpiringSoon,
        ownerName: eq.ownerName || null,
        ownership: eq.ownership,
        meterType: eq.meterType || 'HOURS',
        hourlyRate: redact ? null : Number(eq.hourlyRate),
        currentMeterHours: currentHours,
        nextServiceHours: nextHours,
        serviceIntervalHours: Number(eq.serviceIntervalHours ?? 250),
        remarks: eq.remarks ?? null,
        ...serviceAlert,
        status: eq.status,
        activeAllocation: activeAlloc,
        totalLoggedHours: (eq.logs || []).reduce((s, l) => s + Number(l.productiveHours), 0),
      };
    });

    res.json({
      success: true,
      financialRedacted: redact,
      summary,
      data,
    });
  }
);

router.post(
  '/equipment',
  authenticate,
  authorizeAny(PERMISSIONS.POOL_MANAGE, PERMISSIONS.FLEET_MANAGE, PERMISSIONS.MACHINERY_MANAGE),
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
        assetType: body.assetType.toUpperCase(),
        name: body.name,
        category: body.category || 'GENERAL',
        brand: body.brand || body.make || null,
        make: body.make || body.brand || null,
        model: body.model || null,
        capacity: body.capacity || null,
        registrationNumber: body.registrationNumber ? body.registrationNumber.toUpperCase() : null,
        serialNumber: body.serialNumber || null,
        chassisNumber: body.chassisNumber || null,
        manufactureYear: body.manufactureYear ?? null,
        purchaseDate: body.purchaseDate ? new Date(body.purchaseDate) : null,
        purchaseValue: body.purchaseValue ?? 0,
        vendorId: body.vendorId || null,
        gstRate: body.gstRate ?? 18,
        currentWarehouseId: body.currentWarehouseId || null,
        warrantyExpiry: body.warrantyExpiry ? new Date(body.warrantyExpiry) : null,
        insuranceExpiry: body.insuranceExpiry ? new Date(body.insuranceExpiry) : null,
        ownerName: body.ownerName || null,
        ownership: body.ownership as OwnershipType,
        meterType: body.meterType,
        hourlyRate: body.hourlyRate,
        serviceIntervalHours: body.serviceIntervalHours,
        currentMeterHours: body.currentMeterHours,
        nextServiceHours: body.currentMeterHours + body.serviceIntervalHours,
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
      afterState: eq,
      req,
    });

    res.status(201).json({ success: true, data: eq });
  }
);

router.post(
  '/equipment/:equipmentId/allocate',
  authenticate,
  authorizeAny(PERMISSIONS.POOL_ALLOCATE, PERMISSIONS.MACHINERY_ALLOCATE),
  validate({ body: allocateEquipmentSchema }),
  async (req, res) => {
    const equipmentId = req.params.equipmentId;
    const body = req.body as z.infer<typeof allocateEquipmentSchema>;
    const hasAccess = await userHasProjectAccess(req.auth!.userId, req.auth!.role, body.projectId);
    if (!hasAccess) {
      res.status(403).json({ success: false, error: 'Forbidden for target project.' });
      return;
    }

    const reqFrom = new Date(body.assignedFrom);
    const reqTo = body.assignedTo ? new Date(body.assignedTo) : null;
    if (Number.isNaN(reqFrom.getTime()) || (reqTo && (Number.isNaN(reqTo.getTime()) || reqTo < reqFrom))) {
      res.status(400).json({ success: false, error: 'assignedTo cannot precede assignedFrom.' });
      return;
    }

    const boqCheck = await validateBoqItemsInProject(body.projectId, [body.boqItemId]);
    if (!boqCheck.valid) {
      res.status(400).json({ success: false, error: boqCheck.error });
      return;
    }

    const alloc = await runLockedTransaction(async (tx) => {
      await lockRowForUpdate(tx, 'Equipment', equipmentId);
      const eq = await tx.equipment.findUnique({
        where: { id: equipmentId },
        include: { assignments: { where: { status: 'ACTIVE' } } },
      });
      if (!eq) {
        throw new HttpError(404, 'Equipment not found.');
      }
      if (eq.isActive === false) {
        throw new HttpError(400, `Asset ${eq.assetCode} is deactivated and cannot be allocated.`);
      }
      if (eq.projectId !== null && eq.projectId !== undefined) {
        throw new HttpError(400, 'This equipment is owned by a specific project, not the central pool.');
      }
      if (eq.status === EquipmentStatus.MAINTENANCE || eq.status === EquipmentStatus.BROKEN) {
        throw new HttpError(
          400,
          `Asset ${eq.assetCode} is currently ${eq.status} and cannot be allocated.`
        );
      }

      const conflict = eq.assignments.find((a) =>
        datesOverlap(
          new Date(a.assignedFrom),
          a.assignedTo ? new Date(a.assignedTo) : null,
          reqFrom,
          reqTo
        )
      );
      if (conflict) {
        throw new HttpError(
          409,
          `Double-booking prevented: ${eq.assetCode} is already allocated to another project during overlapping dates.`
        );
      }

      if (eq.status !== EquipmentStatus.ACTIVE) {
        throw new HttpError(
          400,
          `Asset ${eq.assetCode} is currently ${eq.status} and cannot be allocated.`
        );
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
          assignedById: req.auth!.userId,
          issuedById: req.auth!.userId,
          receivedByName: body.receivedByName || null,
          remarks: body.remarks || null,
          status: 'ACTIVE',
        },
        include: { project: { select: { code: true, name: true } }, equipment: true },
      });
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId: body.projectId,
      action: 'EQUIPMENT_ALLOCATE',
      resourceType: 'EquipmentAssignment',
      resourceId: alloc.id,
      status: 'SUCCESS',
      afterState: alloc,
      req,
    });

    res.status(201).json({ success: true, data: alloc });
  }
);

router.post(
  '/equipment/:equipmentId/return',
  authenticate,
  authorizeAny(PERMISSIONS.POOL_MANAGE, PERMISSIONS.FLEET_MANAGE, PERMISSIONS.POOL_ALLOCATE),
  validate({ body: returnEquipmentSchema }),
  async (req, res) => {
    const equipmentId = req.params.equipmentId;
    const body = req.body as z.infer<typeof returnEquipmentSchema>;
    const returnDt = new Date(body.returnDate);
    if (Number.isNaN(returnDt.getTime())) {
      res.status(400).json({ success: false, error: 'Invalid return date.' });
      return;
    }

    const result = await runLockedTransaction(async (tx) => {
      await lockRowForUpdate(tx, 'Equipment', equipmentId);
      const eq = await tx.equipment.findUnique({
        where: { id: equipmentId },
        include: {
          assignments: {
            where: { status: 'ACTIVE' },
            orderBy: { assignedFrom: 'desc' },
            take: 1,
          },
        },
      });
      if (!eq) throw new HttpError(404, 'Equipment not found.');

      const activeAlloc = eq.assignments[0];
      if (!activeAlloc) {
        throw new HttpError(400, `Asset ${eq.assetCode} has no active project allocation to return.`);
      }

      const hasAccess = await userHasProjectAccess(req.auth!.userId, req.auth!.role, activeAlloc.projectId);
      if (!hasAccess) {
        throw new HttpError(403, 'Forbidden for allocated project.');
      }

      const baselineMeter = Number(activeAlloc.startMeterReading ?? eq.currentMeterHours ?? 0);
      if (body.endMeterReading !== null && body.endMeterReading !== undefined && body.endMeterReading < baselineMeter) {
        throw new HttpError(
          400,
          `Final meter reading (${body.endMeterReading}) cannot be less than starting meter (${baselineMeter}).`
        );
      }

      const finalMeter =
        body.endMeterReading !== null && body.endMeterReading !== undefined
          ? body.endMeterReading
          : Math.max(Number(eq.currentMeterHours), baselineMeter + body.operatingHours);
      const isDamaged =
        body.damaged || body.returnCondition.toUpperCase() === 'DAMAGED' || body.returnCondition.toUpperCase() === 'BREAKDOWN';
      const nextEqStatus = isDamaged ? EquipmentStatus.MAINTENANCE : EquipmentStatus.ACTIVE;

      const returnedAlloc = await tx.equipmentAssignment.update({
        where: { id: activeAlloc.id },
        data: {
          status: isDamaged ? 'RELEASED_MAINTENANCE' : 'COMPLETED',
          assignedTo: returnDt,
          returnDate: returnDt,
          releasedAt: returnDt,
          releaseReason: body.remarks || `Returned (${body.returnCondition})`,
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

      return { activeAlloc, returnedAlloc, updatedEquipment, isDamaged, finalMeter };
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId: result.activeAlloc.projectId,
      action: 'EQUIPMENT_RETURN',
      resourceType: 'EquipmentAssignment',
      resourceId: result.activeAlloc.id,
      status: 'SUCCESS',
      req,
      metadata: { damaged: result.isDamaged, finalMeter: result.finalMeter, returnCondition: body.returnCondition },
    });

    res.json({ success: true, data: { returnedAlloc: result.returnedAlloc, updatedEquipment: result.updatedEquipment } });
  }
);

router.get(
  '/equipment/:equipmentId/maintenance',
  authenticate,
  authorizeAny(PERMISSIONS.POOL_READ, PERMISSIONS.FLEET_READ),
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
  authorizeAny(PERMISSIONS.POOL_MANAGE, PERMISSIONS.FLEET_MANAGE),
  validate({ body: poolSingleMaintenanceSchema }),
  async (req, res) => {
    const equipmentId = req.params.equipmentId;
    const body = req.body as z.infer<typeof poolSingleMaintenanceSchema>;
    const serviceDt = new Date(body.serviceDate);
    if (Number.isNaN(serviceDt.getTime())) {
      res.status(400).json({ success: false, error: 'Invalid service date.' });
      return;
    }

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

    const linkedProjectId = eq.projectId || eq.assignments[0]?.projectId || null;
    const nextDue = body.nextDueHours ?? Number(body.meterHoursAtService) + Number(eq.serviceIntervalHours || 250);
    const nextStatus =
      body.maintenanceType === 'BREAKDOWN' ? EquipmentStatus.MAINTENANCE : EquipmentStatus.ACTIVE;

    const record = await runLockedTransaction(async (tx) => {
      await lockRowForUpdate(tx, 'Equipment', eq.id);
      if (nextStatus === EquipmentStatus.MAINTENANCE) {
        await tx.equipmentAssignment.updateMany({
          where: { equipmentId: eq.id, status: 'ACTIVE' },
          data: { status: 'RELEASED_MAINTENANCE', assignedTo: serviceDt, releasedAt: serviceDt },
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

router.post(
  '/equipment/:equipmentId/release',
  authenticate,
  authorize(PERMISSIONS.POOL_ALLOCATE),
  validate({ body: releaseEquipmentSchema }),
  async (req, res) => {
    const equipmentId = req.params.equipmentId;
    const body = req.body as z.infer<typeof releaseEquipmentSchema>;

    const released = await runLockedTransaction(async (tx) => {
      await lockRowForUpdate(tx, 'Equipment', equipmentId);
      const eq = await tx.equipment.findUnique({ where: { id: equipmentId } });
      if (!eq) throw new HttpError(404, 'Equipment not found.');

      const result = await tx.equipmentAssignment.updateMany({
        where: { equipmentId, status: 'ACTIVE' },
        data: {
          status: 'COMPLETED',
          assignedTo: new Date(),
          releasedAt: new Date(),
          releaseReason: body.reason || 'Released back to Company Pool',
        },
      });
      if (result.count === 0) {
        throw new HttpError(400, `Asset ${eq.assetCode} has no active project assignment to release.`);
      }
      return { equipment: eq, releasedCount: result.count };
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'EQUIPMENT_RELEASE',
      resourceType: 'Equipment',
      resourceId: equipmentId,
      status: 'SUCCESS',
      req,
      metadata: { reason: body.reason || 'Released back to Company Pool', count: released.releasedCount },
    });

    res.json({ success: true, data: released });
  }
);

router.patch(
  '/equipment/:equipmentId/status',
  authenticate,
  authorize(PERMISSIONS.POOL_MANAGE),
  validate({ body: statusChangeSchema }),
  async (req, res) => {
    const equipmentId = req.params.equipmentId;
    const body = req.body as z.infer<typeof statusChangeSchema>;
    const nextStatus = body.status as EquipmentStatus;

    const result = await runLockedTransaction(async (tx) => {
      await lockRowForUpdate(tx, 'Equipment', equipmentId);
      const eq = await tx.equipment.findUnique({ where: { id: equipmentId } });
      if (!eq) throw new HttpError(404, 'Equipment not found.');

      if (nextStatus !== EquipmentStatus.ACTIVE) {
        const releaseStatus =
          nextStatus === EquipmentStatus.MAINTENANCE
            ? 'RELEASED_MAINTENANCE'
            : nextStatus === EquipmentStatus.BROKEN
              ? 'RELEASED_BROKEN'
              : 'COMPLETED';
        await tx.equipmentAssignment.updateMany({
          where: { equipmentId, status: 'ACTIVE' },
          data: {
            status: releaseStatus,
            assignedTo: new Date(),
            releasedAt: new Date(),
            releaseReason: body.reason || `Auto-released due to status change to ${nextStatus}`,
          },
        });
      }

      const updated = await tx.equipment.update({
        where: { id: equipmentId },
        data: { status: nextStatus },
      });
      return { previousStatus: eq.status, updated };
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'EQUIPMENT_STATUS_CHANGE',
      resourceType: 'Equipment',
      resourceId: equipmentId,
      status: 'SUCCESS',
      beforeState: { status: result.previousStatus },
      afterState: { status: nextStatus, reason: body.reason || null },
      req,
      metadata: { from: result.previousStatus, to: nextStatus, reason: body.reason || null },
    });

    res.json({ success: true, data: result.updated });
  }
);

router.get(
  '/equipment/:equipmentId/history',
  authenticate,
  authorize(PERMISSIONS.POOL_READ),
  async (req, res) => {
    const equipmentId = req.params.equipmentId;
    const eq = await prisma.equipment.findUnique({
      where: { id: equipmentId },
      include: {
        assignments: {
          orderBy: { assignedFrom: 'desc' },
          include: {
            project: { select: { id: true, code: true, name: true } },
            boqItem: { select: { itemCode: true, description: true } },
          },
        },
        maintenances: {
          orderBy: { serviceDate: 'desc' },
          include: {
            project: { select: { code: true, name: true } },
            partsUsed: { include: { sparePart: { select: { partCode: true, name: true, unit: true } } } },
          },
        },
        logs: {
          orderBy: { logDate: 'desc' },
          take: 50,
          include: { project: { select: { code: true, name: true } } },
        },
      },
    });
    if (!eq) {
      res.status(404).json({ success: false, error: 'Equipment not found.' });
      return;
    }
    res.json({ success: true, data: eq });
  }
);

router.get(
  '/maintenance',
  authenticate,
  authorize(PERMISSIONS.POOL_READ),
  async (_req, res) => {
    const rows = await prisma.equipmentMaintenance.findMany({
      orderBy: { serviceDate: 'desc' },
      take: 200,
      include: {
        equipment: { select: { id: true, assetCode: true, name: true, status: true } },
        project: { select: { code: true, name: true } },
        partsUsed: { include: { sparePart: { select: { partCode: true, name: true, unit: true } } } },
      },
    });
    res.json({ success: true, data: rows });
  }
);

router.post(
  '/maintenance',
  authenticate,
  authorize(PERMISSIONS.POOL_MANAGE),
  validate({ body: companyMaintenanceSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof companyMaintenanceSchema>;

    const created = await runLockedTransaction(async (tx) => {
      await lockRowForUpdate(tx, 'Equipment', body.equipmentId);
      const eq = await tx.equipment.findUnique({ where: { id: body.equipmentId } });
      if (!eq) throw new HttpError(404, 'Equipment not found.');

      const nextDue =
        body.nextDueHours ??
        (body.maintenanceType === 'PREVENTIVE'
          ? body.meterHoursAtService + Number(eq.serviceIntervalHours)
          : Number(eq.nextServiceHours));

      const maint = await tx.equipmentMaintenance.create({
        data: {
          projectId: body.projectId || null,
          equipmentId: eq.id,
          maintenanceType: body.maintenanceType as MaintenanceType,
          status: body.status,
          serviceDate: new Date(body.serviceDate),
          scheduledDate: body.scheduledDate ? new Date(body.scheduledDate) : null,
          meterHoursAtService: body.meterHoursAtService,
          nextDueHours: nextDue,
          description: body.description,
          cost: body.cost,
          performedBy: body.performedBy || null,
        },
      });

      if (body.partsUsed && body.partsUsed.length > 0) {
        for (const pu of body.partsUsed) {
          await lockRowForUpdate(tx, 'SparePart', pu.sparePartId);
          const part = await tx.sparePart.findUnique({
            where: { id: pu.sparePartId },
            include: { ledger: { select: { quantityDelta: true } } },
          });
          if (!part) throw new HttpError(404, 'Referenced spare part not found.');
          const availableQty = computeSparePartStock(part.ledger, Number(part.stockQty));
          if (availableQty < pu.quantity - 0.001) {
            throw new HttpError(400, `Insufficient stock for spare part ${part.name}.`);
          }
          const lineCost = Math.round(pu.quantity * Number(part.unitCost) * 100) / 100;
          await tx.sparePartUsage.create({
            data: {
              projectId: body.projectId || null,
              maintenanceId: maint.id,
              sparePartId: part.id,
              quantity: pu.quantity,
              totalCost: lineCost,
            },
          });
          await tx.sparePartLedger.create({
            data: {
              projectId: body.projectId || null,
              sparePartId: part.id,
              maintenanceId: maint.id,
              movementType: SparePartMovementType.ISSUE,
              quantityDelta: -Math.abs(pu.quantity),
              unitCost: Number(part.unitCost),
              totalCost: lineCost,
              remarks: `Consumed in ${body.maintenanceType} maintenance (${eq.assetCode})`,
              recordedById: req.auth!.userId,
            },
          });
        }
      }

      if (body.status === 'IN_PROGRESS') {
        await tx.equipmentAssignment.updateMany({
          where: { equipmentId: eq.id, status: 'ACTIVE' },
          data: {
            status: 'RELEASED_MAINTENANCE',
            assignedTo: new Date(),
            releasedAt: new Date(),
            releaseReason: `Entered ${body.maintenanceType} maintenance`,
          },
        });
        await tx.equipment.update({
          where: { id: eq.id },
          data: { status: EquipmentStatus.MAINTENANCE },
        });
      } else if (body.status === 'COMPLETED') {
        await tx.equipment.update({
          where: { id: eq.id },
          data: {
            ...(body.maintenanceType === 'PREVENTIVE' ? { nextServiceHours: nextDue } : {}),
            ...(eq.status === EquipmentStatus.MAINTENANCE || eq.status === EquipmentStatus.BROKEN
              ? { status: EquipmentStatus.ACTIVE }
              : {}),
          },
        });
      }

      return maint;
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId: body.projectId || null,
      action: 'COMPANY_EQUIPMENT_MAINTENANCE',
      resourceType: 'EquipmentMaintenance',
      resourceId: created.id,
      status: 'SUCCESS',
      afterState: created,
      req,
    });

    res.status(201).json({ success: true, data: created });
  }
);

router.get(
  '/spare-parts',
  authenticate,
  authorize(PERMISSIONS.POOL_READ),
  async (req, res) => {
    const canSeeValuation = await canViewInventoryValuation(req.auth!.role);
    const financialRedacted = isStorekeeperFinancialRedacted(req.auth!.role, canSeeValuation);
    const parts = await prisma.sparePart.findMany({
      where: { projectId: null },
      orderBy: { partCode: 'asc' },
      include: { ledger: { select: { quantityDelta: true } } },
    });
    res.json({
      success: true,
      financialRedacted,
      data: parts.map((p) => {
        const liveQty = computeSparePartStock(p.ledger, Number(p.stockQty));
        return {
          ...p,
          stockQty: liveQty,
          unitCost: financialRedacted ? null : Number(p.unitCost),
          reorderLevel: Number(p.reorderLevel),
          lowStock: liveQty <= Number(p.reorderLevel),
        };
      }),
    });
  }
);

router.post(
  '/spare-parts',
  authenticate,
  authorize(PERMISSIONS.POOL_MANAGE),
  validate({ body: companySparePartSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof companySparePartSchema>;
    const part = await prisma.$transaction(async (tx) => {
      const created = await tx.sparePart.create({
        data: {
          projectId: null,
          partCode: body.partCode.toUpperCase(),
          name: body.name,
          unit: body.unit,
          stockQty: body.stockQty,
          unitCost: body.unitCost,
          reorderLevel: body.reorderLevel,
        },
      });
      if (body.stockQty > 0) {
        await tx.sparePartLedger.create({
          data: {
            projectId: null,
            sparePartId: created.id,
            movementType: SparePartMovementType.OPENING,
            quantityDelta: body.stockQty,
            unitCost: body.unitCost,
            totalCost: Math.round(body.stockQty * body.unitCost * 100) / 100,
            remarks: 'Opening company spare parts stock',
            recordedById: req.auth!.userId,
          },
        });
      }
      return created;
    });
    res.status(201).json({ success: true, data: part });
  }
);

export default router;
