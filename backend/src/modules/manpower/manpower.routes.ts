import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma';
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

const router = Router();

const workerRoleSchema = z.object({
  name: z.string().min(2).max(100),
  nameTa: z.string().max(100).optional().nullable(),
  dailyWageRate: z.coerce.number().min(0),
});

const manpowerLogSchema = z.object({
  workerRoleId: z.string().uuid(),
  vendorId: z.string().uuid().optional().nullable(),
  workerId: z.string().uuid().optional().nullable(),
  boqItemId: z.string().uuid().optional().nullable(),
  reportId: z.string().uuid().optional().nullable(),
  logDate: z.string(),
  workerCount: z.coerce.number().int().positive(),
  hoursWorked: z.coerce.number().positive().max(24).default(8),
  overtimeHours: z.coerce.number().min(0).max(16).default(0),
  wageCost: z.coerce.number().min(0).optional(),
  notes: z.string().max(300).optional().nullable(),
  clientSyncId: z.string().max(100).optional().nullable(),
});

// GET /api/manpower/projects/:projectId/suppliers (Active global & project Manpower Suppliers)
router.get(
  '/projects/:projectId/suppliers',
  authenticate,
  authorizeAny(PERMISSIONS.MANPOWER_READ, PERMISSIONS.SUPPLIER_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const projectId = req.params.projectId;
    const suppliers = await prisma.vendor.findMany({
      where: {
        isActive: true,
        OR: [{ projectId }, { projectId: null }],
        vendorType: { in: ['MANPOWER_SUPPLIER', 'Manpower Supplier', 'SUBCONTRACTOR', 'Subcontractor'] },
      },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        vendorCode: true,
        name: true,
        vendorType: true,
        contactPerson: true,
        phone: true,
        manpowerCategory: true,
        skillTier: true,
        workerType: true,
        availableWorkforce: true,
        defaultDailyRate: true,
        serviceLocation: true,
        paymentTerms: true,
        projectId: true,
      },
    });
    res.json({ success: true, data: suppliers });
  }
);

// GET /api/manpower/projects/:projectId/roles
router.get(
  '/projects/:projectId/roles',
  authenticate,
  authorize(PERMISSIONS.MANPOWER_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const roles = await prisma.workerRole.findMany({
      where: { projectId: req.params.projectId },
      orderBy: { name: 'asc' },
    });
    res.json({ success: true, data: roles });
  }
);

// POST /api/manpower/projects/:projectId/roles
router.post(
  '/projects/:projectId/roles',
  authenticate,
  authorize(PERMISSIONS.MANPOWER_LOG),
  requireProjectScope('projectId'),
  validate({ body: workerRoleSchema }),
  async (req, res) => {
    const projectId = req.params.projectId;
    const body = req.body as z.infer<typeof workerRoleSchema>;
    const role = await prisma.workerRole.create({
      data: {
        projectId,
        name: body.name,
        nameTa: body.nameTa || null,
        dailyWageRate: body.dailyWageRate,
      },
    });
    res.status(201).json({ success: true, data: role });
  }
);

// GET /api/manpower/projects/:projectId/logs
router.get(
  '/projects/:projectId/logs',
  authenticate,
  authorize(PERMISSIONS.MANPOWER_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const logs = await prisma.manpowerLog.findMany({
      where: { projectId: req.params.projectId },
      orderBy: { logDate: 'desc' },
      take: 250,
      include: {
        workerRole: { select: { name: true, nameTa: true, dailyWageRate: true } },
        boqItem: { select: { itemCode: true, description: true } },
        vendor: { select: { id: true, vendorCode: true, name: true, vendorType: true, manpowerCategory: true, skillTier: true } },
      },
    });
    res.json({ success: true, data: logs });
  }
);

// POST /api/manpower/projects/:projectId/logs
router.post(
  '/projects/:projectId/logs',
  authenticate,
  authorize(PERMISSIONS.MANPOWER_LOG),
  requireProjectScope('projectId'),
  validate({ body: manpowerLogSchema }),
  async (req, res) => {
    const projectId = req.params.projectId;
    const body = req.body as z.infer<typeof manpowerLogSchema>;

    if (body.clientSyncId) {
      const existing = await prisma.manpowerLog.findUnique({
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

    const role = await prisma.workerRole.findFirst({
      where: { id: body.workerRoleId, projectId },
    });
    if (!role) {
      res.status(404).json({ success: false, error: 'Worker role not found in project.' });
      return;
    }

    if (body.vendorId) {
      const sup = await prisma.vendor.findFirst({
        where: { id: body.vendorId, isActive: true, OR: [{ projectId }, { projectId: null }] },
        select: { id: true },
      });
      if (!sup) {
        res.status(400).json({ success: false, error: 'Selected Manpower Supplier is inactive or out of scope.' });
        return;
      }
    }

    if (body.workerId) {
      const wrk = await prisma.worker.findUnique({ where: { id: body.workerId }, select: { id: true } });
      if (!wrk) {
        res.status(400).json({ success: false, error: 'Selected worker does not exist.' });
        return;
      }
    }

    const boqCheck = await validateBoqItemsInProject(projectId, [body.boqItemId]);
    if (!boqCheck.valid) {
      res.status(400).json({ success: false, error: boqCheck.error });
      return;
    }

    if (body.reportId) {
      const rep = await prisma.dailySiteReport.findFirst({
        where: { id: body.reportId, projectId },
        select: { id: true },
      });
      if (!rep) {
        res.status(400).json({ success: false, error: 'Linked Daily Site Report not found in project.' });
        return;
      }
    }

    const hourlyWage = Number(role.dailyWageRate) / 8;
    const computedWage =
      Math.round(
        body.workerCount * (body.hoursWorked * hourlyWage + body.overtimeHours * hourlyWage * 1.5) * 100
      ) / 100;

    const created = await prisma.manpowerLog.create({
      data: {
        projectId,
        workerRoleId: body.workerRoleId,
        vendorId: body.vendorId || null,
        workerId: body.workerId || null,
        boqItemId: body.boqItemId || null,
        reportId: body.reportId || null,
        logDate: new Date(body.logDate),
        workerCount: body.workerCount,
        hoursWorked: body.hoursWorked,
        overtimeHours: body.overtimeHours,
        wageCost: body.wageCost ?? computedWage,
        notes: body.notes || null,
        recordedById: req.auth!.userId,
        clientSyncId: body.clientSyncId || null,
      },
      include: {
        workerRole: { select: { name: true, nameTa: true } },
        boqItem: { select: { itemCode: true, description: true } },
        vendor: { select: { id: true, vendorCode: true, name: true, vendorType: true, manpowerCategory: true, skillTier: true } },
      },
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId,
      action: 'MANPOWER_LOG',
      resourceType: 'ManpowerLog',
      resourceId: created.id,
      status: 'SUCCESS',
      req,
    });

    res.status(201).json({ success: true, data: created });
  }
);

export default router;
