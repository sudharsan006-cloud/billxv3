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
import { authorize, userHasProjectAccess } from '../../middleware/rbac';
import { validateBoqItemsInProject } from '../../middleware/projectScopeValidation';
import { recordAuditLog } from '../../middleware/audit';
import { validate } from '../../middleware/validate';
import { PERMISSIONS } from '../auth/permissions';
import { computeCompanyEquipmentSummary, isServiceDue } from '../fleet/fleetMetrics';
import { computeSparePartStock } from '../inventory/inventoryLedger';

const router = Router();

const companyEquipmentSchema = z.object({
  assetCode: z.string().min(2).max(50),
  assetType: z.string().min(2).max(60).default('MACHINERY'),
  name: z.string().min(2).max(150),
  make: z.string().max(100).optional().nullable(),
  model: z.string().max(100).optional().nullable(),
  capacity: z.string().max(80).optional().nullable(),
  registrationNumber: z.string().max(80).optional().nullable(),
  chassisNumber: z.string().max(80).optional().nullable(),
  manufactureYear: z.coerce.number().int().min(1950).max(2100).optional().nullable(),
  insuranceExpiry: z.string().optional().nullable(),
  ownerName: z.string().max(150).optional().nullable(),
  ownership: z.enum(['OWNED', 'RENTED']).default('OWNED'),
  hourlyRate: z.coerce.number().min(0).default(0),
  serviceIntervalHours: z.coerce.number().positive().default(250),
  currentMeterHours: z.coerce.number().min(0).default(0),
});

const allocateEquipmentSchema = z.object({
  projectId: z.string().uuid(),
  boqItemId: z.string().uuid().optional().nullable(),
  assignedFrom: z.string(),
  assignedTo: z.string().optional().nullable(),
  operatorName: z.string().max(120).optional().nullable(),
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
  authorize(PERMISSIONS.POOL_READ),
  async (_req, res) => {
    const items = await prisma.equipment.findMany({
      where: { projectId: null },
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
        make: eq.make,
        model: eq.model,
        capacity: eq.capacity,
        registrationNumber: eq.registrationNumber || null,
        chassisNumber: eq.chassisNumber || null,
        manufactureYear: eq.manufactureYear ?? null,
        insuranceExpiry: eq.insuranceExpiry || null,
        insuranceExpiringSoon,
        ownerName: eq.ownerName || null,
        ownership: eq.ownership,
        hourlyRate: Number(eq.hourlyRate),
        currentMeterHours: currentHours,
        nextServiceHours: nextHours,
        ...serviceAlert,
        status: eq.status,
        activeAllocation: activeAlloc,
        totalLoggedHours: (eq.logs || []).reduce((s, l) => s + Number(l.productiveHours), 0),
      };
    });

    res.json({
      success: true,
      summary,
      data,
    });
  }
);

router.post(
  '/equipment',
  authenticate,
  authorize(PERMISSIONS.POOL_MANAGE),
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
        make: body.make || null,
        model: body.model || null,
        capacity: body.capacity || null,
        registrationNumber: body.registrationNumber || null,
        chassisNumber: body.chassisNumber || null,
        manufactureYear: body.manufactureYear ?? null,
        insuranceExpiry: body.insuranceExpiry ? new Date(body.insuranceExpiry) : null,
        ownerName: body.ownerName || null,
        ownership: body.ownership as OwnershipType,
        hourlyRate: body.hourlyRate,
        serviceIntervalHours: body.serviceIntervalHours,
        currentMeterHours: body.currentMeterHours,
        nextServiceHours: body.currentMeterHours + body.serviceIntervalHours,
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
  authorize(PERMISSIONS.POOL_ALLOCATE),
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
    if (reqTo && reqTo < reqFrom) {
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
      if (eq.status !== EquipmentStatus.ACTIVE) {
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

      return tx.equipmentAssignment.create({
        data: {
          projectId: body.projectId,
          equipmentId: eq.id,
          boqItemId: body.boqItemId || null,
          assignedFrom: reqFrom,
          assignedTo: reqTo,
          operatorName: body.operatorName || null,
          assignedById: req.auth!.userId,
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
  async (_req, res) => {
    const parts = await prisma.sparePart.findMany({
      where: { projectId: null },
      orderBy: { partCode: 'asc' },
      include: { ledger: { select: { quantityDelta: true } } },
    });
    res.json({
      success: true,
      data: parts.map((p) => {
        const liveQty = computeSparePartStock(p.ledger, Number(p.stockQty));
        return {
          ...p,
          stockQty: liveQty,
          unitCost: Number(p.unitCost),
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
