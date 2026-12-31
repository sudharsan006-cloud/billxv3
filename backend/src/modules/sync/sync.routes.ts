import { Router } from 'express';
import { z } from 'zod';
import { AttachmentType, MeasurementStatus, ReportStatus, StockMovementType, UserRole } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { HttpError, lockRowForUpdate, runLockedTransaction } from '../../config/dbLocks';
import { authenticate } from '../../middleware/authenticate';
import { authorize, checkRolePermission, requireProjectScope } from '../../middleware/rbac';
import {
  isDifferentProjectRecord,
  validateBoqItemsInProject,
} from '../../middleware/projectScopeValidation';
import { recordAuditLog } from '../../middleware/audit';
import { validate } from '../../middleware/validate';
import { PERMISSIONS, Permission } from '../auth/permissions';

const SYNC_ENTITY_PERMISSION: Record<string, Permission> = {
  DSR: PERMISSIONS.DSR_WRITE,
  MEASUREMENT: PERMISSIONS.MEASUREMENT_WRITE,
  STOCK_MOVEMENT: PERMISSIONS.INVENTORY_GRN_ISSUE,
  MANPOWER_LOG: PERMISSIONS.MANPOWER_LOG,
  EQUIPMENT_LOG: PERMISSIONS.FLEET_LOG,
};
import {
  computeMeasurementQuantity,
  createMeasurementSchema,
} from '../measurements/measurements.routes';
import { PREDEFINED_SITE_PHRASES } from '../site-reports/siteReports.routes';
import {
  computeCompanyPoolSummary,
  computeProjectPoolMaterialSummary,
  computeStockSummary,
  normalizeLedgerDelta,
  resolveAllocatedUnitRate,
} from '../inventory/inventoryLedger';

function parseDsrWorkEntries(raw: unknown) {
  const rawWorkEntries = Array.isArray(raw) ? raw : [];
  return rawWorkEntries
    .filter(
      (w): w is Record<string, unknown> =>
        Boolean(w && typeof w === 'object' && typeof (w as Record<string, unknown>).boqItemId === 'string')
    )
    .map((w) => ({
      boqItemId: String(w.boqItemId),
      quantityDone: Number(w.quantityDone || 0),
      cycleMinutes:
        w.cycleMinutes !== undefined && w.cycleMinutes !== null ? Number(w.cycleMinutes) : null,
      notes: typeof w.notes === 'string' ? w.notes : null,
    }))
    .filter((w) => Number.isFinite(w.quantityDone) && w.quantityDone >= 0);
}

const router = Router();

const syncMutationSchema = z.object({
  clientSyncId: z.string().min(4).max(100),
  entityType: z.enum(['DSR', 'MEASUREMENT', 'STOCK_MOVEMENT', 'MANPOWER_LOG', 'EQUIPMENT_LOG']),
  clientUpdatedAt: z.string().optional(),
  conflictResolution: z.enum(['CLIENT_WINS', 'SERVER_WINS']).optional(),
  payload: z.record(z.unknown()),
});

const batchSyncSchema = z.object({
  mutations: z.array(syncMutationSchema).min(1).max(100),
});

// GET /api/sync/projects/:projectId/bootstrap
router.get(
  '/projects/:projectId/bootstrap',
  authenticate,
  authorize(PERMISSIONS.OFFLINE_SYNC),
  requireProjectScope('projectId'),
  async (req, res) => {
    const projectId = req.params.projectId;
    const [project, activeVersion, boqItems, materials, equipment, workerRoles, warehouses, vendors, units] = await Promise.all([
      prisma.project.findUnique({ where: { id: projectId } }),
      prisma.boqVersion.findFirst({
        where: { projectId, isActive: true },
        orderBy: { versionNumber: 'desc' },
        select: { id: true, versionNumber: true, label: true, status: true, isBaseline: true },
      }),
      prisma.boqItem.findMany({
        where: { projectId, version: { isActive: true } },
        select: {
          id: true,
          versionId: true,
          lineageId: true,
          itemCode: true,
          externalItemCode: true,
          description: true,
          unit: true,
          unitRate: true,
          pricingType: true,
        },
        orderBy: { itemNo: 'asc' },
      }),
      prisma.material.findMany({
        where: {
          isActive: true,
          OR: [
            { projectId },
            {
              projectId: null,
              stockLedger: {
                some: { OR: [{ projectId }, { toProjectId: projectId }, { fromProjectId: projectId }] },
              },
            },
          ],
        },
        select: { id: true, projectId: true, code: true, name: true, nameTa: true, category: true, unit: true, standardRate: true, defaultGstRate: true },
      }),
      prisma.equipment.findMany({
        where: {
          isActive: true,
          OR: [{ projectId }, { assignments: { some: { projectId, status: 'ACTIVE' } } }],
        },
        select: { id: true, projectId: true, assetCode: true, name: true, ownership: true, hourlyRate: true, currentMeterHours: true, status: true },
      }),
      prisma.workerRole.findMany({
        where: { projectId },
        select: { id: true, name: true, nameTa: true, dailyWageRate: true },
      }),
      prisma.warehouseLocation.findMany({
        where: { isActive: true, OR: [{ projectId: null }, { projectId }] },
        select: { id: true, code: true, name: true, locationType: true },
      }),
      prisma.vendor.findMany({
        where: { isActive: true, OR: [{ projectId: null }, { projectId }] },
        select: { id: true, vendorCode: true, name: true, gstNumber: true, vendorType: true },
      }),
      prisma.unitOfMeasurement?.findMany
        ? prisma.unitOfMeasurement.findMany({
            where: { isActive: true },
            select: { id: true, code: true, name: true, category: true },
            orderBy: { code: 'asc' },
          })
        : Promise.resolve([]),
    ]);

    res.json({
      success: true,
      syncedAt: new Date().toISOString(),
      data: {
        project,
        activeBoqVersion: activeVersion,
        boqItems,
        materials,
        equipment,
        workerRoles,
        warehouses,
        vendors,
        units,
        phrases: PREDEFINED_SITE_PHRASES,
      },
    });
  }
);

// POST /api/sync/projects/:projectId/batch
router.post(
  '/projects/:projectId/batch',
  authenticate,
  authorize(PERMISSIONS.OFFLINE_SYNC),
  requireProjectScope('projectId'),
  validate({ body: batchSyncSchema }),
  async (req, res) => {
    const projectId = req.params.projectId;
    const body = req.body as z.infer<typeof batchSyncSchema>;

    const applied: Array<{ clientSyncId: string; id: string }> = [];
    const deduplicated: Array<{ clientSyncId: string; id: string }> = [];
    const conflicts: Array<{
      clientSyncId: string;
      entityType: string;
      reason: string;
      serverRecord: unknown;
      clientPayload: unknown;
    }> = [];
    const errors: Array<{ clientSyncId: string; error: string }> = [];

    for (const m of body.mutations) {
      try {
        const requiredPerm = SYNC_ENTITY_PERMISSION[m.entityType];
        if (requiredPerm && !(await checkRolePermission(req.auth!.role, requiredPerm))) {
          errors.push({
            clientSyncId: m.clientSyncId,
            error: `Forbidden: role lacks '${requiredPerm}' for ${m.entityType}.`,
          });
          continue;
        }
        if (m.entityType === 'DSR') {
          const existing = await prisma.dailySiteReport.findUnique({
            where: { clientSyncId: m.clientSyncId },
          });
          if (existing) {
            if (isDifferentProjectRecord(existing.projectId, projectId)) {
              errors.push({
                clientSyncId: m.clientSyncId,
                error: 'Client sync identifier belongs to a different project.',
              });
              continue;
            }
            const clientTime = m.clientUpdatedAt ? new Date(m.clientUpdatedAt).getTime() : 0;
            const serverTime = new Date(existing.updatedAt).getTime();
            if (
              m.conflictResolution !== 'CLIENT_WINS' &&
              clientTime > 0 &&
              serverTime > clientTime
            ) {
              conflicts.push({
                clientSyncId: m.clientSyncId,
                entityType: 'DSR',
                reason: 'Server record was updated more recently by another user.',
                serverRecord: existing,
                clientPayload: m.payload,
              });
            } else if (m.conflictResolution === 'CLIENT_WINS') {
              if (existing.status === ReportStatus.APPROVED) {
                errors.push({
                  clientSyncId: m.clientSyncId,
                  error: 'Approved Daily Site Reports cannot be modified.',
                });
                continue;
              }
              if (
                existing.status === ReportStatus.SUBMITTED &&
                req.auth!.role === UserRole.SITE_ENGINEER
              ) {
                errors.push({
                  clientSyncId: m.clientSyncId,
                  error: 'Submitted reports can only be edited by a PM or Admin.',
                });
                continue;
              }

              const p = m.payload as Record<string, unknown>;
              if (p.workEntries !== undefined && !Array.isArray(p.workEntries)) {
                errors.push({
                  clientSyncId: m.clientSyncId,
                  error: 'workEntries must be an array.',
                });
                continue;
              }
              const hasWorkEntries = Array.isArray(p.workEntries);
              const workEntries = hasWorkEntries ? parseDsrWorkEntries(p.workEntries) : [];
              if (workEntries.length > 0) {
                const boqCheck = await validateBoqItemsInProject(
                  projectId,
                  workEntries.map((w) => w.boqItemId)
                );
                if (!boqCheck.valid) {
                  errors.push({ clientSyncId: m.clientSyncId, error: boqCheck.error });
                  continue;
                }
              }

              const hasPredefinedTags = Array.isArray(p.predefinedTags);
              const updated = await prisma.$transaction(async (tx) => {
                if (hasWorkEntries) {
                  await tx.dailyWorkEntry.deleteMany({
                    where: { reportId: existing.id, projectId },
                  });
                }
                return tx.dailySiteReport.update({
                  where: { id: existing.id },
                  data: {
                    weather: (p.weather as string) || existing.weather,
                    summaryEn: (p.summaryEn as string) || existing.summaryEn,
                    summaryTa: (p.summaryTa as string) || existing.summaryTa,
                    ...(hasPredefinedTags
                      ? { predefinedTags: p.predefinedTags as string[] }
                      : {}),
                    clientUpdatedAt: m.clientUpdatedAt ? new Date(m.clientUpdatedAt) : new Date(),
                    ...(hasWorkEntries && workEntries.length > 0
                      ? {
                          workEntries: {
                            create: workEntries.map((w) => ({
                              projectId,
                              boqItemId: w.boqItemId,
                              quantityDone: w.quantityDone,
                              cycleMinutes: w.cycleMinutes,
                              notes: w.notes,
                            })),
                          },
                        }
                      : {}),
                  },
                });
              });
              applied.push({ clientSyncId: m.clientSyncId, id: updated.id });
            } else {
              deduplicated.push({ clientSyncId: m.clientSyncId, id: existing.id });
            }
            continue;
          }

          const p = m.payload as Record<string, unknown>;
          const workEntries = parseDsrWorkEntries(p.workEntries);

          if (workEntries.length > 0) {
            const boqCheck = await validateBoqItemsInProject(
              projectId,
              workEntries.map((w) => w.boqItemId)
            );
            if (!boqCheck.valid) {
              errors.push({ clientSyncId: m.clientSyncId, error: boqCheck.error });
              continue;
            }
          }

          const reportDateStr = String(p.reportDate || new Date().toISOString().slice(0, 10));
          const reportDateObj = /^\d{4}-\d{2}-\d{2}$/.test(reportDateStr)
            ? new Date(`${reportDateStr}T00:00:00.000Z`)
            : new Date(reportDateStr);
          if (Number.isNaN(reportDateObj.getTime())) {
            errors.push({ clientSyncId: m.clientSyncId, error: 'Invalid reportDate.' });
            continue;
          }

          const targetStatus =
            p.status === 'DRAFT' ? ReportStatus.DRAFT : ReportStatus.SUBMITTED;
          const allowDuplicate = Boolean(p.allowDuplicate);

          if (
            targetStatus === ReportStatus.SUBMITTED &&
            !allowDuplicate &&
            m.conflictResolution !== 'CLIENT_WINS'
          ) {
            const existingSameDate = await prisma.dailySiteReport.findFirst({
              where: {
                projectId,
                reportDate: reportDateObj,
                status: { in: [ReportStatus.SUBMITTED, ReportStatus.APPROVED] },
              },
            });
            if (existingSameDate) {
              conflicts.push({
                clientSyncId: m.clientSyncId,
                entityType: 'DSR',
                reason: `A submitted or approved report already exists for ${reportDateStr.slice(0, 10)}.`,
                serverRecord: existingSameDate,
                clientPayload: m.payload,
              });
              continue;
            }
          }

          const created = await prisma.dailySiteReport.create({
            data: {
              projectId,
              reportDate: reportDateObj,
              weather: (p.weather as string) || null,
              summaryEn: (p.summaryEn as string) || null,
              summaryTa: (p.summaryTa as string) || null,
              predefinedTags: Array.isArray(p.predefinedTags) ? (p.predefinedTags as string[]) : undefined,
              status: targetStatus,
              submittedById: req.auth!.userId,
              clientSyncId: m.clientSyncId,
              clientUpdatedAt: m.clientUpdatedAt ? new Date(m.clientUpdatedAt) : new Date(),
              ...(workEntries.length > 0
                ? {
                    workEntries: {
                      create: workEntries.map((w) => ({
                        projectId,
                        boqItemId: w.boqItemId,
                        quantityDone: w.quantityDone,
                        cycleMinutes: w.cycleMinutes,
                        notes: w.notes,
                      })),
                    },
                  }
                : {}),
            },
          });
          applied.push({ clientSyncId: m.clientSyncId, id: created.id });
        } else if (m.entityType === 'MEASUREMENT') {
          const existing = await prisma.measurementEntry.findUnique({
            where: { clientSyncId: m.clientSyncId },
          });
          if (existing) {
            if (isDifferentProjectRecord(existing.projectId, projectId)) {
              errors.push({
                clientSyncId: m.clientSyncId,
                error: 'Client sync identifier belongs to a different project.',
              });
              continue;
            }
            deduplicated.push({ clientSyncId: m.clientSyncId, id: existing.id });
            continue;
          }

          const parsedResult = createMeasurementSchema.safeParse(m.payload);
          if (!parsedResult.success) {
            const firstIssue = parsedResult.error.errors[0];
            const pathLabel = firstIssue?.path.length ? `${firstIssue.path.join('.')}: ` : '';
            errors.push({
              clientSyncId: m.clientSyncId,
              error: firstIssue ? `${pathLabel}${firstIssue.message}` : 'Validation failed',
            });
            continue;
          }
          const measBody = parsedResult.data;

          const measDate = new Date(measBody.measurementDate);
          if (Number.isNaN(measDate.getTime())) {
            errors.push({ clientSyncId: m.clientSyncId, error: 'Invalid measurementDate.' });
            continue;
          }

          const boqCheck = await validateBoqItemsInProject(projectId, [measBody.boqItemId]);
          if (!boqCheck.valid) {
            errors.push({ clientSyncId: m.clientSyncId, error: boqCheck.error });
            continue;
          }
          if (measBody.reportId) {
            const rep = await prisma.dailySiteReport.findFirst({
              where: { id: measBody.reportId, projectId },
              select: { id: true },
            });
            if (!rep) {
              errors.push({ clientSyncId: m.clientSyncId, error: 'Linked report not found in project.' });
              continue;
            }
          }

          const evidenceInputs = measBody.evidenceAttachments ?? [];
          if (evidenceInputs.length > 0) {
            const photoIds = Array.from(new Set(evidenceInputs.map((ev) => ev.attachmentId)));
            const validPhotos = await prisma.mediaAttachment.findMany({
              where: {
                id: { in: photoIds },
                projectId,
                attachmentType: AttachmentType.PHOTO,
              },
              select: { id: true },
            });
            if (validPhotos.length !== photoIds.length) {
              errors.push({
                clientSyncId: m.clientSyncId,
                error: 'One or more evidence photos were not found in this project.',
              });
              continue;
            }
          }

          const computedQty = computeMeasurementQuantity(measBody);
          if (computedQty <= 0) {
            errors.push({
              clientSyncId: m.clientSyncId,
              error: 'Computed or provided quantity must be > 0',
            });
            continue;
          }

          const uniqueEvidence = Array.from(
            new Map(evidenceInputs.map((ev) => [ev.attachmentId, ev])).values()
          );

          const created = await prisma.measurementEntry.create({
            data: {
              projectId,
              boqItemId: measBody.boqItemId,
              reportId: measBody.reportId ?? null,
              serialNo: measBody.serialNo ?? null,
              measurementDate: measDate,
              rfiNumber: measBody.rfiNumber ?? null,
              description: measBody.description ?? null,
              locationFrom: measBody.locationFrom ?? null,
              locationTo: measBody.locationTo ?? null,
              side: measBody.side ?? null,
              nos: measBody.nos ?? null,
              length: measBody.length ?? null,
              breadth: measBody.breadth ?? null,
              depth: measBody.depth ?? null,
              quantity: computedQty,
              remarks: measBody.remarks ?? null,
              status: MeasurementStatus.DRAFT,
              createdById: req.auth!.userId,
              clientSyncId: m.clientSyncId,
              ...(uniqueEvidence.length > 0
                ? {
                    photoEvidence: {
                      create: uniqueEvidence.map((ev) => ({
                        projectId,
                        attachmentId: ev.attachmentId,
                        annotation: ev.annotation ?? null,
                        attachedById: req.auth!.userId,
                      })),
                    },
                  }
                : {}),
            },
          });
          applied.push({ clientSyncId: m.clientSyncId, id: created.id });
        } else if (m.entityType === 'STOCK_MOVEMENT') {
          const existing = await prisma.materialStockLedger.findUnique({
            where: { clientSyncId: m.clientSyncId },
          });
          if (existing) {
            if (isDifferentProjectRecord(existing.projectId, projectId)) {
              errors.push({
                clientSyncId: m.clientSyncId,
                error: 'Client sync identifier belongs to a different project.',
              });
              continue;
            }
            deduplicated.push({ clientSyncId: m.clientSyncId, id: existing.id });
            continue;
          }
          const p = m.payload as Record<string, unknown>;
          const allowedTypes = new Set(['SITE_RECEIPT', 'SITE_ISSUE', 'CONSUMPTION', 'RETURN', 'WASTE']);
          const rawType = String(p.movementType || 'SITE_ISSUE');
          if (!allowedTypes.has(rawType)) {
            errors.push({ clientSyncId: m.clientSyncId, error: `Invalid offline stock movement type '${rawType}'.` });
            continue;
          }
          const qty = Number(p.quantity);
          if (!Number.isFinite(qty) || qty <= 0) {
            errors.push({ clientSyncId: m.clientSyncId, error: 'Stock movement quantity must be greater than 0.' });
            continue;
          }

          const mat = await prisma.material.findFirst({
            where: { id: String(p.materialId), isActive: true, OR: [{ projectId }, { projectId: null }] },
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
          if (!mat) {
            errors.push({ clientSyncId: m.clientSyncId, error: 'Active material not found in project or company pool.' });
            continue;
          }
          const boqCheck = await validateBoqItemsInProject(projectId, [
            typeof p.boqItemId === 'string' ? p.boqItemId : null,
          ]);
          if (!boqCheck.valid) {
            errors.push({ clientSyncId: m.clientSyncId, error: boqCheck.error });
            continue;
          }
          const movementType = rawType as StockMovementType;
          const delta = normalizeLedgerDelta(movementType, qty);
          const created = await runLockedTransaction(async (tx) => {
            await lockRowForUpdate(tx, 'Material', String(p.materialId));
            const matWithLedger = await tx.material.findFirst({
              where: { id: String(p.materialId), isActive: true, OR: [{ projectId }, { projectId: null }] },
              include: { stockLedger: true },
            });
            if (!matWithLedger) throw new Error('Active material not found in project or company pool.');

            const isPool = matWithLedger.projectId === null;
            const poolSum = computeProjectPoolMaterialSummary(matWithLedger.stockLedger, projectId);
            const sum = computeStockSummary(matWithLedger.stockLedger);
            const remaining = isPool ? poolSum.remainingQty : sum.currentStock;

            if (movementType === StockMovementType.SITE_RECEIPT) {
              if (!isPool) {
                throw new Error('SITE_RECEIPT is only allowed for company pool allocations.');
              }
              if (poolSum.receivedQty + qty > poolSum.allocatedQty + 0.001) {
                throw new Error('Site receipt cannot exceed allocated quantity.');
              }
            }
            const reducesStock =
              movementType === StockMovementType.SITE_ISSUE ||
              movementType === StockMovementType.CONSUMPTION ||
              movementType === StockMovementType.WASTE ||
              (isPool && movementType === StockMovementType.RETURN);
            if (reducesStock && qty > remaining + 0.001) {
              throw new Error(`Insufficient stock for ${matWithLedger.name}: available ${remaining}, requested ${qty}.`);
            }

            const condStr = typeof p.condition === 'string' ? p.condition : null;
            const isUsableReturn =
              isPool &&
              movementType === StockMovementType.RETURN &&
              condStr?.toUpperCase() !== 'DAMAGED' &&
              condStr?.toUpperCase() !== 'REJECTED';
            const defaultRate =
              isPool && movementType === StockMovementType.SITE_RECEIPT
                ? resolveAllocatedUnitRate(matWithLedger.stockLedger, projectId) ||
                  computeCompanyPoolSummary(matWithLedger.stockLedger).avgUnitRate ||
                  sum.avgUnitRate ||
                  Number(matWithLedger.standardRate || 0)
                : sum.avgUnitRate || Number(matWithLedger.standardRate || 0);
            const resolvedRate =
              p.unitRate !== undefined && Number(p.unitRate) > 0
                ? Number(p.unitRate)
                : defaultRate;

            return tx.materialStockLedger.create({
              data: {
                projectId,
                fromProjectId: isPool && movementType === StockMovementType.RETURN ? projectId : null,
                toProjectId: isUsableReturn ? null : undefined,
                warehouseId: typeof p.warehouseId === 'string' && p.warehouseId ? p.warehouseId : null,
                materialId: matWithLedger.id,
                boqItemId: (p.boqItemId as string) || matWithLedger.boqItemId || null,
                reportId: typeof p.reportId === 'string' ? p.reportId : null,
                movementType,
                condition: condStr,
                voucherNumber: typeof p.voucherNumber === 'string' ? p.voucherNumber : null,
                recipientName: typeof p.recipientName === 'string' ? p.recipientName : null,
                quantityDelta: delta,
                unitRate: resolvedRate,
                totalCost: Math.round(Math.abs(delta) * resolvedRate * 100) / 100,
                materialCodeSnapshot: matWithLedger.code,
                materialNameSnapshot: matWithLedger.name,
                unitSnapshot: matWithLedger.unit,
                remarks: (p.remarks as string) || 'Synced from offline mobile queue',
                recordedById: req.auth!.userId,
                clientSyncId: m.clientSyncId,
              },
            });
          });
          applied.push({ clientSyncId: m.clientSyncId, id: created.id });
        } else if (m.entityType === 'MANPOWER_LOG') {
          const existing = await prisma.manpowerLog.findUnique({
            where: { clientSyncId: m.clientSyncId },
          });
          if (existing) {
            if (isDifferentProjectRecord(existing.projectId, projectId)) {
              errors.push({
                clientSyncId: m.clientSyncId,
                error: 'Client sync identifier belongs to a different project.',
              });
              continue;
            }
            deduplicated.push({ clientSyncId: m.clientSyncId, id: existing.id });
            continue;
          }
          const p = m.payload as Record<string, unknown>;
          const role = await prisma.workerRole.findFirst({
            where: { id: String(p.workerRoleId), projectId },
            select: { id: true, dailyWageRate: true },
          });
          if (!role) {
            errors.push({ clientSyncId: m.clientSyncId, error: 'Worker role not found in project.' });
            continue;
          }
          const boqCheck = await validateBoqItemsInProject(projectId, [
            typeof p.boqItemId === 'string' ? p.boqItemId : null,
          ]);
          if (!boqCheck.valid) {
            errors.push({ clientSyncId: m.clientSyncId, error: boqCheck.error });
            continue;
          }
          if (p.reportId && typeof p.reportId === 'string') {
            const rep = await prisma.dailySiteReport.findFirst({
              where: { id: p.reportId, projectId },
              select: { id: true },
            });
            if (!rep) {
              errors.push({ clientSyncId: m.clientSyncId, error: 'Linked report not found in project.' });
              continue;
            }
          }
          const workerCount = Number(p.workerCount || 1);
          const hoursWorked = Number(p.hoursWorked || 8);
          const overtimeHours = Number(p.overtimeHours || 0);
          const hourlyWage = Number(role.dailyWageRate) / 8;
          const computedWage =
            Math.round(workerCount * (hoursWorked * hourlyWage + overtimeHours * hourlyWage * 1.5) * 100) / 100;
          const wageCost = p.wageCost !== undefined && Number(p.wageCost) > 0 ? Number(p.wageCost) : computedWage;

          const created = await prisma.manpowerLog.create({
            data: {
              projectId,
              workerRoleId: String(p.workerRoleId),
              vendorId: typeof p.vendorId === 'string' ? p.vendorId : null,
              boqItemId: (p.boqItemId as string) || null,
              reportId: (p.reportId as string) || null,
              logDate: new Date(String(p.logDate || new Date().toISOString().slice(0, 10))),
              workerCount,
              hoursWorked,
              overtimeHours,
              wageCost,
              recordedById: req.auth!.userId,
              clientSyncId: m.clientSyncId,
            },
          });
          applied.push({ clientSyncId: m.clientSyncId, id: created.id });
        } else if (m.entityType === 'EQUIPMENT_LOG') {
          const existing = await prisma.equipmentLog.findUnique({
            where: { clientSyncId: m.clientSyncId },
          });
          if (existing) {
            if (isDifferentProjectRecord(existing.projectId, projectId)) {
              errors.push({
                clientSyncId: m.clientSyncId,
                error: 'Client sync identifier belongs to a different project.',
              });
              continue;
            }
            deduplicated.push({ clientSyncId: m.clientSyncId, id: existing.id });
            continue;
          }
          const p = m.payload as Record<string, unknown>;
          const eq = await prisma.equipment.findFirst({
            where: {
              id: String(p.equipmentId),
              OR: [{ projectId }, { assignments: { some: { projectId, status: 'ACTIVE' } } }],
            },
            select: { id: true, assetCode: true, hourlyRate: true, status: true, isActive: true },
          });
          if (!eq) {
            errors.push({ clientSyncId: m.clientSyncId, error: 'Equipment not found in project.' });
            continue;
          }
          if (eq.isActive === false || eq.status === 'MAINTENANCE' || eq.status === 'RETIRED') {
            errors.push({ clientSyncId: m.clientSyncId, error: `Equipment is ${eq.isActive === false ? 'INACTIVE' : eq.status} and cannot log hours.` });
            continue;
          }
          const boqCheck = await validateBoqItemsInProject(projectId, [
            typeof p.boqItemId === 'string' ? p.boqItemId : null,
          ]);
          if (!boqCheck.valid) {
            errors.push({ clientSyncId: m.clientSyncId, error: boqCheck.error });
            continue;
          }
          const productiveHours = Number(p.productiveHours || 0);
          const idleHours = Number(p.idleHours || 0);
          const downtimeHours = Number(p.downtimeHours || 0);
          if (productiveHours + idleHours + downtimeHours > 24.0001) {
            errors.push({ clientSyncId: m.clientSyncId, error: 'Combined equipment hours cannot exceed 24.' });
            continue;
          }
          const fuelMaterialId =
            typeof p.fuelMaterialId === 'string' && p.fuelMaterialId.trim().length > 0
              ? p.fuelMaterialId.trim()
              : null;
          const fuelLitres = Number(p.fuelLitres || 0);
          const fuelCost = Number(p.fuelCost || 0);
          const logDateStr = String(p.logDate || new Date().toISOString().slice(0, 10));
          const computedCost = Math.round(productiveHours * Number(eq.hourlyRate) * 100) / 100;
          const rentalOrOpCost =
            p.rentalOrOpCost !== undefined && Number(p.rentalOrOpCost) > 0
              ? Number(p.rentalOrOpCost)
              : computedCost;
          const meterDelta = productiveHours + idleHours;

          const created = await runLockedTransaction(async (tx) => {
            await lockRowForUpdate(tx, 'Equipment', eq.id);

            let fuelMat: {
              id: string;
              code: string;
              name: string;
              unit: string;
              standardRate: unknown;
            } | null = null;

            if (fuelMaterialId && fuelLitres > 0) {
              await lockRowForUpdate(tx, 'Material', fuelMaterialId);
              const foundFuelMat = await tx.material.findFirst({
                where: { id: fuelMaterialId, OR: [{ projectId }, { projectId: null }] },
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
              if (!foundFuelMat) {
                throw new HttpError(404, 'Fuel material not found in project inventory.');
              }
              const avail =
                foundFuelMat.projectId === null
                  ? computeProjectPoolMaterialSummary(foundFuelMat.stockLedger, projectId).remainingQty
                  : computeStockSummary(foundFuelMat.stockLedger).currentStock;
              if (fuelLitres > avail + 0.001) {
                throw new HttpError(
                  400,
                  `Insufficient fuel stock for ${foundFuelMat.name}: available ${avail} ${foundFuelMat.unit}, requested ${fuelLitres}.`
                );
              }
              fuelMat = foundFuelMat;
            }

            const log = await tx.equipmentLog.create({
              data: {
                projectId,
                equipmentId: String(p.equipmentId),
                boqItemId: (p.boqItemId as string) || null,
                logDate: new Date(logDateStr),
                productiveHours,
                idleHours,
                downtimeHours,
                downtimeReason: typeof p.downtimeReason === 'string' ? p.downtimeReason : null,
                tripOrigin: typeof p.tripOrigin === 'string' ? p.tripOrigin : null,
                tripDestination: typeof p.tripDestination === 'string' ? p.tripDestination : null,
                tripPurpose: typeof p.tripPurpose === 'string' ? p.tripPurpose : null,
                fuelLitres,
                fuelCost,
                rentalOrOpCost,
                recordedById: req.auth!.userId,
                clientSyncId: m.clientSyncId,
              },
            });
            if (meterDelta > 0) {
              await tx.equipment.update({
                where: { id: eq.id },
                data: { currentMeterHours: { increment: meterDelta } },
              });
            }
            if (fuelMat && fuelLitres > 0) {
              const fuelRate = Number(fuelMat.standardRate);
              const fuelVal =
                fuelCost > 0 ? fuelCost : Math.round(fuelLitres * fuelRate * 100) / 100;
              await tx.materialStockLedger.create({
                data: {
                  projectId,
                  materialId: fuelMat.id,
                  boqItemId: (p.boqItemId as string) || null,
                  movementType: StockMovementType.SITE_ISSUE,
                  quantityDelta: normalizeLedgerDelta(StockMovementType.SITE_ISSUE, fuelLitres),
                  unitRate: fuelRate,
                  taxableAmount: fuelVal,
                  totalCost: fuelVal,
                  materialCodeSnapshot: fuelMat.code,
                  materialNameSnapshot: fuelMat.name,
                  unitSnapshot: fuelMat.unit,
                  referenceType: 'EQUIPMENT_FUEL',
                  referenceId: log.id,
                  remarks: `Fuel consumed by ${eq.assetCode} on ${logDateStr}`,
                  recordedById: req.auth!.userId,
                },
              });
            }
            return log;
          });
          applied.push({ clientSyncId: m.clientSyncId, id: created.id });
        }
      } catch (err) {
        errors.push({
          clientSyncId: m.clientSyncId,
          error: err instanceof Error ? err.message : 'Sync processing error',
        });
      }
    }

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId,
      action: 'OFFLINE_BATCH_SYNC',
      resourceType: 'SyncBatch',
      status: 'SUCCESS',
      req,
      metadata: {
        appliedCount: applied.length,
        deduplicatedCount: deduplicated.length,
        conflictsCount: conflicts.length,
        errorsCount: errors.length,
      },
    });

    res.json({
      success: true,
      applied,
      deduplicated,
      conflicts,
      errors,
    });
  }
);

export default router;
