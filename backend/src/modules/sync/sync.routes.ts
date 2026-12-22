import { Router } from 'express';
import { z } from 'zod';
import { ReportStatus, StockMovementType } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { lockRowForUpdate, runLockedTransaction } from '../../config/dbLocks';
import { authenticate } from '../../middleware/authenticate';
import { authorize, requireProjectScope } from '../../middleware/rbac';
import {
  isDifferentProjectRecord,
  validateBoqItemsInProject,
} from '../../middleware/projectScopeValidation';
import { recordAuditLog } from '../../middleware/audit';
import { validate } from '../../middleware/validate';
import { PERMISSIONS } from '../auth/permissions';
import { PREDEFINED_SITE_PHRASES } from '../site-reports/siteReports.routes';
import {
  computeProjectPoolMaterialSummary,
  computeStockSummary,
  normalizeLedgerDelta,
} from '../inventory/inventoryLedger';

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
    const [project, activeVersion, boqItems, materials, equipment, workerRoles] = await Promise.all([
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
        select: { id: true, code: true, name: true, nameTa: true, unit: true, standardRate: true },
      }),
      prisma.equipment.findMany({
        where: {
          OR: [{ projectId }, { assignments: { some: { projectId, status: 'ACTIVE' } } }],
        },
        select: { id: true, assetCode: true, name: true, hourlyRate: true },
      }),
      prisma.workerRole.findMany({
        where: { projectId },
        select: { id: true, name: true, nameTa: true, dailyWageRate: true },
      }),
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
              const p = m.payload as Record<string, unknown>;
              const updated = await prisma.dailySiteReport.update({
                where: { id: existing.id },
                data: {
                  weather: (p.weather as string) || existing.weather,
                  summaryEn: (p.summaryEn as string) || existing.summaryEn,
                  summaryTa: (p.summaryTa as string) || existing.summaryTa,
                  clientUpdatedAt: m.clientUpdatedAt ? new Date(m.clientUpdatedAt) : new Date(),
                },
              });
              applied.push({ clientSyncId: m.clientSyncId, id: updated.id });
            } else {
              deduplicated.push({ clientSyncId: m.clientSyncId, id: existing.id });
            }
            continue;
          }

          const p = m.payload as Record<string, unknown>;
          const rawWorkEntries = Array.isArray(p.workEntries) ? p.workEntries : [];
          const workEntries = rawWorkEntries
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

          const created = await prisma.dailySiteReport.create({
            data: {
              projectId,
              reportDate: new Date(String(p.reportDate || new Date().toISOString().slice(0, 10))),
              weather: (p.weather as string) || null,
              summaryEn: (p.summaryEn as string) || null,
              summaryTa: (p.summaryTa as string) || null,
              predefinedTags: Array.isArray(p.predefinedTags) ? (p.predefinedTags as string[]) : undefined,
              status: ReportStatus.SUBMITTED,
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
          const p = m.payload as Record<string, unknown>;
          if (!p.boqItemId || typeof p.boqItemId !== 'string') {
            errors.push({ clientSyncId: m.clientSyncId, error: 'Missing BOQ item identifier.' });
            continue;
          }
          const boqCheck = await validateBoqItemsInProject(projectId, [String(p.boqItemId)]);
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
          const created = await prisma.measurementEntry.create({
            data: {
              projectId,
              boqItemId: String(p.boqItemId),
              ...(p.reportId ? { reportId: String(p.reportId) } : {}),
              measurementDate: new Date(String(p.measurementDate || new Date().toISOString().slice(0, 10))),
              rfiNumber: (p.rfiNumber as string) || null,
              nos: p.nos !== undefined ? Number(p.nos) : null,
              length: p.length !== undefined ? Number(p.length) : null,
              breadth: p.breadth !== undefined ? Number(p.breadth) : null,
              depth: p.depth !== undefined ? Number(p.depth) : null,
              quantity: Number(p.quantity),
              createdById: req.auth!.userId,
              clientSyncId: m.clientSyncId,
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
          const mat = await prisma.material.findFirst({
            where: { id: String(p.materialId), OR: [{ projectId }, { projectId: null }] },
            select: { id: true },
          });
          if (!mat) {
            errors.push({ clientSyncId: m.clientSyncId, error: 'Material not found in project or company pool.' });
            continue;
          }
          const boqCheck = await validateBoqItemsInProject(projectId, [
            typeof p.boqItemId === 'string' ? p.boqItemId : null,
          ]);
          if (!boqCheck.valid) {
            errors.push({ clientSyncId: m.clientSyncId, error: boqCheck.error });
            continue;
          }
          const movementType = String(p.movementType || 'SITE_ISSUE') as StockMovementType;
          const qty = Number(p.quantity);
          const delta = normalizeLedgerDelta(movementType, qty);
          const created = await runLockedTransaction(async (tx) => {
            await lockRowForUpdate(tx, 'Material', String(p.materialId));
            const matWithLedger = await tx.material.findFirst({
              where: { id: String(p.materialId), OR: [{ projectId }, { projectId: null }] },
              include: { stockLedger: true },
            });
            if (!matWithLedger) throw new Error('Material not found in project or company pool.');

            const isPool = matWithLedger.projectId === null;
            const poolSum = computeProjectPoolMaterialSummary(matWithLedger.stockLedger, projectId);
            const sum = computeStockSummary(matWithLedger.stockLedger);
            const remaining = isPool ? poolSum.remainingQty : sum.currentStock;

            if (movementType === StockMovementType.SITE_RECEIPT && isPool) {
              if (poolSum.receivedQty + qty > poolSum.allocatedQty + 0.001) {
                throw new Error('Site receipt cannot exceed allocated quantity.');
              }
            }
            const reducesStock =
              movementType === StockMovementType.SITE_ISSUE ||
              movementType === StockMovementType.WASTE ||
              (isPool && movementType === StockMovementType.RETURN);
            if (reducesStock && qty > remaining + 0.001) {
              throw new Error(`Insufficient stock: available ${remaining}, requested ${qty}.`);
            }

            return tx.materialStockLedger.create({
              data: {
                projectId,
                fromProjectId: isPool && movementType === StockMovementType.RETURN ? projectId : null,
                toProjectId: isPool && movementType === StockMovementType.RETURN ? null : undefined,
                materialId: String(p.materialId),
                boqItemId: (p.boqItemId as string) || null,
                movementType,
                quantityDelta: delta,
                unitRate: Number(p.unitRate || sum.avgUnitRate || matWithLedger.standardRate || 0),
                totalCost: Math.round(Math.abs(delta) * Number(p.unitRate || sum.avgUnitRate || 0) * 100) / 100,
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
            select: { id: true },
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
          const created = await prisma.manpowerLog.create({
            data: {
              projectId,
              workerRoleId: String(p.workerRoleId),
              boqItemId: (p.boqItemId as string) || null,
              reportId: (p.reportId as string) || null,
              logDate: new Date(String(p.logDate || new Date().toISOString().slice(0, 10))),
              workerCount: Number(p.workerCount || 1),
              hoursWorked: Number(p.hoursWorked || 8),
              overtimeHours: Number(p.overtimeHours || 0),
              wageCost: Number(p.wageCost || 0),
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
            select: { id: true },
          });
          if (!eq) {
            errors.push({ clientSyncId: m.clientSyncId, error: 'Equipment not found in project.' });
            continue;
          }
          const boqCheck = await validateBoqItemsInProject(projectId, [
            typeof p.boqItemId === 'string' ? p.boqItemId : null,
          ]);
          if (!boqCheck.valid) {
            errors.push({ clientSyncId: m.clientSyncId, error: boqCheck.error });
            continue;
          }
          const created = await prisma.equipmentLog.create({
            data: {
              projectId,
              equipmentId: String(p.equipmentId),
              boqItemId: (p.boqItemId as string) || null,
              logDate: new Date(String(p.logDate || new Date().toISOString().slice(0, 10))),
              productiveHours: Number(p.productiveHours || 0),
              idleHours: Number(p.idleHours || 0),
              downtimeHours: Number(p.downtimeHours || 0),
              fuelLitres: Number(p.fuelLitres || 0),
              fuelCost: Number(p.fuelCost || 0),
              rentalOrOpCost: Number(p.rentalOrOpCost || 0),
              recordedById: req.auth!.userId,
              clientSyncId: m.clientSyncId,
            },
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
