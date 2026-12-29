import { Router } from 'express';
import { z } from 'zod';
import {
  EquipmentStatus,
  MaintenanceType,
  OwnershipType,
  SparePartMovementType,
  StockMovementType,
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
import { computeStockSummary, computeProjectPoolMaterialSummary, normalizeLedgerDelta } from '../inventory/inventoryLedger';
import { canViewInventoryValuation, isStorekeeperFinancialRedacted } from '../inventory/inventoryPermissions';
import { computeEquipmentUtilization, isServiceDue } from './fleetMetrics';
import { computeSparePartStock } from '../inventory/inventoryLedger';

const router = Router();

const createEquipmentSchema = z.object({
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
  hourlyRate: z.coerce.number().min(0).default(0),
  rentalRateUnit: z.enum(['HOUR', 'DAY', 'MONTH']).optional().nullable(),
  dailyRate: z.coerce.number().min(0).optional().nullable(),
  rentalStartDate: z.string().optional().nullable(),
  rentalEndDate: z.string().optional().nullable(),
  purchaseDate: z.string().optional().nullable(),
  purchaseValue: z.coerce.number().min(0).optional().nullable(),
  vendorId: z.string().uuid().optional().nullable(),
  gstRate: z.coerce.number().min(0).max(100).optional().nullable(),
  warrantyExpiry: z.string().optional().nullable(),
  insuranceExpiry: z.string().optional().nullable(),
  meterType: z.enum(['HOURS', 'KM', 'DAYS']).default('HOURS'),
  serviceIntervalHours: z.coerce.number().positive().default(250),
  currentMeterHours: z.coerce.number().min(0).default(0),
  remarks: z.string().max(500).optional().nullable(),
});

const assignSchema = z.object({
  boqItemId: z.string().uuid().optional().nullable(),
  assignedFrom: z.string(),
  assignedTo: z.string().optional().nullable(),
  expectedReturnDate: z.string().optional().nullable(),
  operatorName: z.string().max(120).optional().nullable(),
  remarks: z.string().max(400).optional().nullable(),
});

const equipmentLogSchema = z.object({
  equipmentId: z.string().uuid(),
  boqItemId: z.string().uuid().optional().nullable(),
  logDate: z.string(),
  productiveHours: z.coerce.number().min(0).max(24).default(0),
  idleHours: z.coerce.number().min(0).max(24).default(0),
  downtimeHours: z.coerce.number().min(0).max(24).default(0),
  downtimeReason: z.string().max(200).optional().nullable(),
  tripOrigin: z.string().max(120).optional().nullable(),
  tripDestination: z.string().max(120).optional().nullable(),
  tripPurpose: z.string().max(200).optional().nullable(),
  fuelMaterialId: z.string().uuid().optional().nullable(),
  fuelLitres: z.coerce.number().min(0).default(0),
  fuelCost: z.coerce.number().min(0).default(0),
  rentalOrOpCost: z.coerce.number().min(0).optional(),
  clientSyncId: z.string().max(100).optional().nullable(),
});

const bulkEquipmentLogSchema = z.object({
  items: z.array(equipmentLogSchema).min(1).max(100),
});

const maintenanceSchema = z.object({
  equipmentId: z.string().uuid(),
  maintenanceType: z.enum(['PREVENTIVE', 'BREAKDOWN', 'REPAIR']),
  serviceDate: z.string(),
  meterHoursAtService: z.coerce.number().min(0),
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

const sparePartSchema = z.object({
  partCode: z.string().min(2).max(50),
  name: z.string().min(2).max(150),
  unit: z.string().min(1).max(20).default('NOS'),
  stockQty: z.coerce.number().min(0).default(0),
  unitCost: z.coerce.number().min(0).default(0),
  reorderLevel: z.coerce.number().min(0).default(2),
});

// ============================================================
// EQUIPMENT REGISTER & ASSIGNMENTS
// ============================================================

router.get(
  '/projects/:projectId/equipment',
  authenticate,
  authorize(PERMISSIONS.FLEET_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const projectId = req.params.projectId;
    const activeOnly = req.query.activeOnly !== 'false';
    const equipment = await prisma.equipment.findMany({
      where: {
        ...(activeOnly ? { isActive: true } : {}),
        OR: [
          { projectId },
          { assignments: { some: { projectId, status: 'ACTIVE' } } },
        ],
      },
      orderBy: { assetCode: 'asc' },
      include: {
        assignments: {
          where: { projectId, status: 'ACTIVE' },
          take: 1,
          orderBy: { assignedFrom: 'desc' },
          include: { boqItem: { select: { itemCode: true, description: true } } },
        },
        logs: {
          where: { projectId },
          select: {
            productiveHours: true,
            idleHours: true,
            downtimeHours: true,
            fuelLitres: true,
            fuelCost: true,
            rentalOrOpCost: true,
          },
        },
        maintenances: {
          orderBy: { serviceDate: 'desc' },
          take: 3,
        },
      },
    });

    const redact = isStorekeeperFinancialRedacted(
      req.auth!.role,
      await canViewInventoryValuation(req.auth!.role)
    );

    const data = equipment.map((eq) => {
      const currentHours = Number(eq.currentMeterHours);
      const nextHours = Number(eq.nextServiceHours);
      const serviceAlert = isServiceDue(currentHours, nextHours);
      const utilization = computeEquipmentUtilization(eq.logs);

      return {
        id: eq.id,
        assetCode: eq.assetCode,
        assetType: eq.assetType || 'MACHINERY',
        name: eq.name,
        category: eq.category,
        brand: eq.brand,
        make: eq.make,
        model: eq.model,
        registrationNumber: eq.registrationNumber || null,
        serialNumber: eq.serialNumber,
        capacity: eq.capacity,
        ownership: eq.ownership,
        meterType: eq.meterType,
        isCompanyPool: eq.projectId === null,
        hourlyRate: redact ? null : Number(eq.hourlyRate),
        serviceIntervalHours: Number(eq.serviceIntervalHours),
        currentMeterHours: currentHours,
        nextServiceHours: nextHours,
        warrantyExpiry: eq.warrantyExpiry,
        insuranceExpiry: eq.insuranceExpiry || null,
        status: eq.status,
        activeAssignment: eq.assignments[0] || null,
        recentMaintenances: eq.maintenances,
        ...serviceAlert,
        utilization: redact
          ? {
              ...utilization,
              totalFuelCost: null,
              totalOpCost: null,
            }
          : utilization,
      };
    });

    res.json({ success: true, financialRedacted: redact, data });
  }
);

router.post(
  '/projects/:projectId/equipment',
  authenticate,
  authorize(PERMISSIONS.FLEET_MANAGE),
  requireProjectScope('projectId'),
  validate({ body: createEquipmentSchema }),
  async (req, res) => {
    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId: req.params.projectId,
      action: 'PROJECT_EQUIPMENT_CREATE_BLOCKED',
      resourceType: 'Equipment',
      status: 'DENIED',
      req,
    });
    res.status(403).json({
      success: false,
      error:
        'All assets are centrally owned in the Company Asset Register. Register assets at /api/pool/equipment and allocate to projects.',
    });
  }
);

router.post(
  '/projects/:projectId/equipment/:equipmentId/assign',
  authenticate,
  authorizeAny(PERMISSIONS.POOL_ALLOCATE, PERMISSIONS.MACHINERY_ALLOCATE),
  requireProjectScope('projectId'),
  validate({ body: assignSchema }),
  async (req, res) => {
    const { projectId, equipmentId } = req.params;
    const body = req.body as z.infer<typeof assignSchema>;

    const boqCheck = await validateBoqItemsInProject(projectId, [body.boqItemId]);
    if (!boqCheck.valid) {
      res.status(400).json({ success: false, error: boqCheck.error });
      return;
    }

    const reqFrom = new Date(body.assignedFrom);
    const reqTo = body.assignedTo ? new Date(body.assignedTo) : null;
    if (Number.isNaN(reqFrom.getTime()) || (reqTo && (Number.isNaN(reqTo.getTime()) || reqTo < reqFrom))) {
      res.status(400).json({ success: false, error: 'Invalid assignment date range.' });
      return;
    }

    const assignment = await runLockedTransaction(async (tx) => {
      await lockRowForUpdate(tx, 'Equipment', equipmentId);
      const eq = await tx.equipment.findFirst({
        where: { id: equipmentId, OR: [{ projectId }, { projectId: null }] },
        include: { assignments: { where: { status: 'ACTIVE' } } },
      });
      if (!eq) throw new HttpError(404, 'Equipment not found.');
      if (eq.isActive === false) {
        throw new HttpError(400, `Asset ${eq.assetCode} is deactivated and cannot be assigned.`);
      }
      if (eq.status !== EquipmentStatus.ACTIVE) {
        throw new HttpError(400, `Asset ${eq.assetCode} is currently ${eq.status} and cannot be assigned.`);
      }

      const conflict = eq.assignments.find((a) => {
        const aStart = new Date(a.assignedFrom).getTime();
        const aEnd = a.assignedTo ? new Date(a.assignedTo).getTime() : Number.MAX_SAFE_INTEGER;
        const bStart = reqFrom.getTime();
        const bEnd = reqTo ? reqTo.getTime() : Number.MAX_SAFE_INTEGER;
        return aStart <= bEnd && bStart <= aEnd;
      });
      if (conflict) {
        throw new HttpError(409, `Double-booking prevented: ${eq.assetCode} already has an overlapping active assignment.`);
      }

      return tx.equipmentAssignment.create({
        data: {
          projectId,
          equipmentId,
          boqItemId: body.boqItemId || null,
          assignedFrom: reqFrom,
          assignedTo: reqTo,
          expectedReturnDate: body.expectedReturnDate ? new Date(body.expectedReturnDate) : reqTo,
          startMeterReading: eq.currentMeterHours ?? 0,
          operatorName: body.operatorName || null,
          assignedById: req.auth!.userId,
          issuedById: req.auth!.userId,
          remarks: body.remarks || null,
          status: 'ACTIVE',
        },
      });
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId,
      action: 'EQUIPMENT_ALLOCATE',
      resourceType: 'EquipmentAssignment',
      resourceId: assignment.id,
      status: 'SUCCESS',
      afterState: assignment,
      req,
    });

    res.status(201).json({ success: true, data: assignment });
  }
);

// ============================================================
// DAILY LOGS (TRIPS, HOURS, FUEL & DOWNTIME)
// ============================================================

router.get(
  '/projects/:projectId/logs',
  authenticate,
  authorize(PERMISSIONS.FLEET_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const rows = await prisma.equipmentLog.findMany({
      where: { projectId: req.params.projectId },
      orderBy: { logDate: 'desc' },
      take: 200,
      include: {
        equipment: { select: { assetCode: true, name: true, ownership: true } },
        boqItem: { select: { itemCode: true, description: true } },
      },
    });
    const redact = isStorekeeperFinancialRedacted(
      req.auth!.role,
      await canViewInventoryValuation(req.auth!.role)
    );
    const data = redact
      ? rows.map((r) => ({ ...r, fuelCost: null, rentalOrOpCost: null }))
      : rows;
    res.json({ success: true, financialRedacted: redact, data });
  }
);

router.post(
  '/projects/:projectId/logs',
  authenticate,
  authorize(PERMISSIONS.FLEET_LOG),
  requireProjectScope('projectId'),
  validate({ body: equipmentLogSchema }),
  async (req, res) => {
    const projectId = req.params.projectId;
    const body = req.body as z.infer<typeof equipmentLogSchema>;

    if (body.productiveHours + body.idleHours + body.downtimeHours > 24.0001) {
      res.status(400).json({
        success: false,
        error: 'Combined productive, idle, and downtime hours cannot exceed 24 hours in a single day log.',
      });
      return;
    }

    if (body.clientSyncId) {
      const existing = await prisma.equipmentLog.findUnique({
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

    const eq = await prisma.equipment.findFirst({
      where: {
        id: body.equipmentId,
        OR: [
          { projectId },
          { assignments: { some: { projectId, status: 'ACTIVE' } } },
        ],
      },
    });
    if (!eq) {
      res.status(404).json({ success: false, error: 'Equipment not found in project.' });
      return;
    }
    if (eq.isActive === false) {
      res.status(400).json({ success: false, error: `Asset ${eq.assetCode} is deactivated.` });
      return;
    }
    if (eq.status === EquipmentStatus.MAINTENANCE || eq.status === EquipmentStatus.RETIRED) {
      res.status(400).json({
        success: false,
        error: `Cannot log daily usage while ${eq.assetCode} is in ${eq.status} state.`,
      });
      return;
    }

    if (body.fuelMaterialId && body.fuelLitres > 0) {
      const fuelMat = await prisma.material.findFirst({
        where: { id: body.fuelMaterialId, OR: [{ projectId }, { projectId: null }] },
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
      if (!fuelMat) {
        res.status(404).json({ success: false, error: 'Fuel material not found in project inventory.' });
        return;
      }
      const avail =
        fuelMat.projectId === null
          ? computeProjectPoolMaterialSummary(fuelMat.stockLedger, projectId).remainingQty
          : computeStockSummary(fuelMat.stockLedger).currentStock;
      if (body.fuelLitres > avail + 0.001) {
        res.status(400).json({
          success: false,
          error: `Insufficient fuel stock for ${fuelMat.name}: available ${avail} ${fuelMat.unit}, requested ${body.fuelLitres}.`,
        });
        return;
      }
    }

    const rentalOrOpCost =
      body.rentalOrOpCost ??
      Math.round(body.productiveHours * Number(eq.hourlyRate) * 100) / 100;
    const meterDelta = body.productiveHours + body.idleHours;

    const created = await prisma.$transaction(async (tx) => {
      const log = await tx.equipmentLog.create({
        data: {
          projectId,
          equipmentId: body.equipmentId,
          boqItemId: body.boqItemId || null,
          logDate: new Date(body.logDate),
          productiveHours: body.productiveHours,
          idleHours: body.idleHours,
          downtimeHours: body.downtimeHours,
          downtimeReason: body.downtimeReason || null,
          tripOrigin: body.tripOrigin || null,
          tripDestination: body.tripDestination || null,
          tripPurpose: body.tripPurpose || null,
          fuelLitres: body.fuelLitres,
          fuelCost: body.fuelCost,
          rentalOrOpCost,
          recordedById: req.auth!.userId,
          clientSyncId: body.clientSyncId || null,
        },
      });

      if (meterDelta > 0) {
        await tx.equipment.update({
          where: { id: eq.id },
          data: {
            currentMeterHours: { increment: meterDelta },
          },
        });
      }

      if (body.fuelMaterialId && body.fuelLitres > 0) {
        const fuelMat = await tx.material.findUnique({ where: { id: body.fuelMaterialId } });
        if (fuelMat) {
          const fuelRate = Number(fuelMat.standardRate);
          const fuelVal = body.fuelCost > 0 ? body.fuelCost : Math.round(body.fuelLitres * fuelRate * 100) / 100;
          await tx.materialStockLedger.create({
            data: {
              projectId,
              materialId: fuelMat.id,
              boqItemId: body.boqItemId || null,
              movementType: StockMovementType.SITE_ISSUE,
              quantityDelta: normalizeLedgerDelta(StockMovementType.SITE_ISSUE, body.fuelLitres),
              unitRate: fuelRate,
              taxableAmount: fuelVal,
              totalCost: fuelVal,
              materialCodeSnapshot: fuelMat.code,
              materialNameSnapshot: fuelMat.name,
              unitSnapshot: fuelMat.unit,
              referenceType: 'EQUIPMENT_FUEL',
              referenceId: log.id,
              remarks: `Fuel consumed by ${eq.assetCode} on ${body.logDate}`,
              recordedById: req.auth!.userId,
            },
          });
        }
      }

      return log;
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId,
      action: 'EQUIPMENT_LOG',
      resourceType: 'EquipmentLog',
      resourceId: created.id,
      status: 'SUCCESS',
      req,
    });

    res.status(201).json({ success: true, data: created });
  }
);

router.post(
  '/projects/:projectId/logs/bulk',
  authenticate,
  authorize(PERMISSIONS.FLEET_LOG),
  requireProjectScope('projectId'),
  validate({ body: bulkEquipmentLogSchema }),
  async (req, res) => {
    const projectId = req.params.projectId;
    const body = req.body as z.infer<typeof bulkEquipmentLogSchema>;

    for (const row of body.items) {
      if (row.productiveHours + row.idleHours + row.downtimeHours > 24.0001) {
        res.status(400).json({ success: false, error: 'Hours per day log cannot exceed 24.' });
        return;
      }
    }

    const boqCheck = await validateBoqItemsInProject(
      projectId,
      body.items.map((i) => i.boqItemId).filter(Boolean) as string[]
    );
    if (!boqCheck.valid) {
      res.status(400).json({ success: false, error: boqCheck.error });
      return;
    }

    const syncIds = body.items.map((i) => i.clientSyncId).filter(Boolean) as string[];
    const existingSyncMap = new Map<string, any>();
    if (syncIds.length > 0 && prisma.equipmentLog.findMany) {
      const existingLogs = await prisma.equipmentLog.findMany({
        where: { clientSyncId: { in: syncIds } },
      });
      for (const ex of existingLogs) {
        if (ex.clientSyncId) {
          if (isDifferentProjectRecord(ex.projectId, projectId)) {
            sendClientSyncProjectConflict(res);
            return;
          }
          existingSyncMap.set(ex.clientSyncId, ex);
        }
      }
    }

    const eqIds = Array.from(new Set(body.items.map((i) => i.equipmentId)));
    const foundEq = await prisma.equipment.findMany({
      where: {
        id: { in: eqIds },
        isActive: true,
        OR: [{ projectId }, { assignments: { some: { projectId, status: 'ACTIVE' } } }],
      },
    });
    if (foundEq.length !== eqIds.length) {
      res.status(400).json({ success: false, error: 'One or more assets are not assigned to this project or inactive.' });
      return;
    }
    const eqMap = new Map(foundEq.map((e) => [e.id, e]));
    for (const eq of foundEq) {
      if (eq.status === EquipmentStatus.MAINTENANCE || eq.status === EquipmentStatus.RETIRED) {
        res.status(400).json({ success: false, error: `${eq.assetCode} is in ${eq.status} state.` });
        return;
      }
    }

    const created = await prisma.$transaction(async (tx) => {
      const logs = [];
      for (const row of body.items) {
        if (row.clientSyncId && existingSyncMap.has(row.clientSyncId)) {
          logs.push(existingSyncMap.get(row.clientSyncId));
          continue;
        }
        const eq = eqMap.get(row.equipmentId)!;
        const rentalOrOpCost =
          row.rentalOrOpCost ?? Math.round(row.productiveHours * Number(eq.hourlyRate) * 100) / 100;
        const meterDelta = row.productiveHours + row.idleHours;
        const log = await tx.equipmentLog.create({
          data: {
            projectId,
            equipmentId: row.equipmentId,
            boqItemId: row.boqItemId || null,
            logDate: new Date(row.logDate),
            productiveHours: row.productiveHours,
            idleHours: row.idleHours,
            downtimeHours: row.downtimeHours,
            downtimeReason: row.downtimeReason || null,
            tripOrigin: row.tripOrigin || null,
            tripDestination: row.tripDestination || null,
            tripPurpose: row.tripPurpose || null,
            fuelLitres: row.fuelLitres,
            fuelCost: row.fuelCost,
            rentalOrOpCost,
            recordedById: req.auth!.userId,
            clientSyncId: row.clientSyncId || null,
          },
        });
        if (meterDelta > 0) {
          await tx.equipment.update({
            where: { id: eq.id },
            data: { currentMeterHours: { increment: meterDelta } },
          });
        }
        logs.push(log);
      }
      return logs;
    });

    res.status(201).json({ success: true, count: created.length, data: created });
  }
);

// ============================================================
// MAINTENANCE & SPARE PARTS
// ============================================================

router.get(
  '/projects/:projectId/maintenance',
  authenticate,
  authorize(PERMISSIONS.FLEET_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const projectId = req.params.projectId;
    const rows = await prisma.equipmentMaintenance.findMany({
      where: {
        OR: [
          { projectId },
          { equipment: { assignments: { some: { projectId, status: 'ACTIVE' } } } },
        ],
      },
      orderBy: { serviceDate: 'desc' },
      include: {
        equipment: { select: { assetCode: true, name: true } },
        partsUsed: { include: { sparePart: { select: { partCode: true, name: true, unit: true } } } },
      },
    });
    const redact = isStorekeeperFinancialRedacted(
      req.auth!.role,
      await canViewInventoryValuation(req.auth!.role)
    );
    const data = redact ? rows.map((r) => ({ ...r, cost: null })) : rows;
    res.json({ success: true, financialRedacted: redact, data });
  }
);

router.post(
  '/projects/:projectId/maintenance',
  authenticate,
  authorize(PERMISSIONS.FLEET_MANAGE),
  requireProjectScope('projectId'),
  validate({ body: maintenanceSchema }),
  async (req, res) => {
    const projectId = req.params.projectId;
    const body = req.body as z.infer<typeof maintenanceSchema>;

    const created = await runLockedTransaction(async (tx) => {
      await lockRowForUpdate(tx, 'Equipment', body.equipmentId);
      const eq = await tx.equipment.findFirst({
        where: {
          id: body.equipmentId,
          OR: [
            { projectId },
            { assignments: { some: { projectId, status: 'ACTIVE' } } },
          ],
        },
      });
      if (!eq) {
        throw new HttpError(404, 'Equipment not found or not assigned to this project.');
      }

      const nextDue =
        body.nextDueHours ??
        (body.maintenanceType === 'PREVENTIVE'
          ? body.meterHoursAtService + Number(eq.serviceIntervalHours)
          : Number(eq.nextServiceHours));

      if (body.maintenanceType === 'BREAKDOWN') {
        await tx.equipmentAssignment.updateMany({
          where: { equipmentId: eq.id, status: 'ACTIVE' },
          data: { status: 'RELEASED_MAINTENANCE', assignedTo: new Date(body.serviceDate) },
        });
      }

      const maint = await tx.equipmentMaintenance.create({
        data: {
          projectId,
          equipmentId: body.equipmentId,
          maintenanceType: body.maintenanceType as MaintenanceType,
          serviceDate: new Date(body.serviceDate),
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
          const part = await tx.sparePart.findFirst({
            where: { id: pu.sparePartId, OR: [{ projectId }, { projectId: null }] },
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
              projectId,
              maintenanceId: maint.id,
              sparePartId: part.id,
              quantity: pu.quantity,
              totalCost: lineCost,
            },
          });
          await tx.sparePartLedger.create({
            data: {
              projectId,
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

      await tx.equipment.update({
        where: { id: eq.id },
        data: {
          nextServiceHours: nextDue,
          currentMeterHours: Math.max(Number(eq.currentMeterHours), body.meterHoursAtService),
          status:
            body.maintenanceType === 'BREAKDOWN'
              ? EquipmentStatus.MAINTENANCE
              : EquipmentStatus.ACTIVE,
        },
      });

      return maint;
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId,
      action: 'EQUIPMENT_MAINTENANCE',
      resourceType: 'EquipmentMaintenance',
      resourceId: created.id,
      status: 'SUCCESS',
      req,
    });

    res.status(201).json({ success: true, data: created });
  }
);

router.get(
  '/projects/:projectId/spare-parts',
  authenticate,
  authorize(PERMISSIONS.FLEET_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const projectId = req.params.projectId;
    const parts = await prisma.sparePart.findMany({
      where: { OR: [{ projectId }, { projectId: null }] },
      orderBy: { partCode: 'asc' },
      include: { ledger: { select: { quantityDelta: true } } },
    });
    const redact = isStorekeeperFinancialRedacted(
      req.auth!.role,
      await canViewInventoryValuation(req.auth!.role)
    );
    res.json({
      success: true,
      financialRedacted: redact,
      data: parts.map((p) => {
        const liveQty = computeSparePartStock(p.ledger, Number(p.stockQty));
        return {
          ...p,
          stockQty: liveQty,
          unitCost: redact ? null : Number(p.unitCost),
          reorderLevel: Number(p.reorderLevel),
          lowStock: liveQty <= Number(p.reorderLevel),
        };
      }),
    });
  }
);

router.post(
  '/projects/:projectId/spare-parts',
  authenticate,
  authorize(PERMISSIONS.FLEET_MANAGE),
  requireProjectScope('projectId'),
  validate({ body: sparePartSchema }),
  async (req, res) => {
    const projectId = req.params.projectId;
    const body = req.body as z.infer<typeof sparePartSchema>;

    const part = await prisma.$transaction(async (tx) => {
      const created = await tx.sparePart.create({
        data: {
          projectId,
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
            projectId,
            sparePartId: created.id,
            movementType: SparePartMovementType.OPENING,
            quantityDelta: body.stockQty,
            unitCost: body.unitCost,
            totalCost: Math.round(body.stockQty * body.unitCost * 100) / 100,
            remarks: 'Opening spare parts stock',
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
