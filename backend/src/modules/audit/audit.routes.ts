import { Router } from 'express';
import { z } from 'zod';
import { AuditStatus, Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { authenticate } from '../../middleware/authenticate';
import { authorize, requireProjectScope } from '../../middleware/rbac';
import { validate } from '../../middleware/validate';
import { PERMISSIONS } from '../auth/permissions';

const router = Router();

const auditQuerySchema = z.object({
  projectId: z.string().uuid().optional(),
  action: z.string().max(100).optional(),
  status: z.nativeEnum(AuditStatus).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

// GET /api/audit — Admin sees system-wide or filtered; non-admin must pass scoped projectId
router.get(
  '/',
  authenticate,
  authorize(PERMISSIONS.AUDIT_READ),
  validate({ query: auditQuerySchema }),
  async (req, res) => {
    const { projectId, action, status, limit } = req.query as unknown as z.infer<typeof auditQuerySchema>;
    const where: Prisma.AuditLogWhereInput = {};

    if (req.auth!.role === 'STOREKEEPER') {
      where.resourceType = {
        in: [
          'Material',
          'MaterialStockLedger',
          'ProjectMaterialAllocation',
          'Equipment',
          'EquipmentAssignment',
          'EquipmentMaintenance',
          'SparePart',
          'PurchaseRequisition',
          'PurchaseOrder',
          'GoodsReceiptNote',
          'Worker',
          'ManpowerAllocation',
          'Location',
        ],
      };
      if (projectId) where.projectId = projectId;
    } else if (req.auth!.role === 'FINANCIER') {
      where.resourceType = {
        in: ['RaBill', 'ProjectExpense', 'ProjectBillingConfig', 'ProjectContract', 'Project'],
      };
      if (projectId) where.projectId = projectId;
    } else if (req.auth!.role !== 'ADMIN') {
      const memberships = await prisma.projectMember.findMany({
        where: { userId: req.auth!.userId },
        select: { projectId: true },
      });
      const allowedIds = memberships.map((m) => m.projectId);
      if (projectId) {
        if (!allowedIds.includes(projectId)) {
          res.status(403).json({ success: false, error: 'Forbidden: project audit scope denied' });
          return;
        }
        where.projectId = projectId;
      } else {
        where.projectId = { in: allowedIds };
      }
    } else if (projectId) {
      where.projectId = projectId;
    }

    if (action) where.action = { contains: action, mode: 'insensitive' };
    if (status) where.status = status;

    const logs = await prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: {
        actor: { select: { id: true, name: true, email: true, role: true } },
        project: { select: { id: true, code: true, name: true } },
      },
    });

    res.json({ success: true, data: logs });
  }
);

// GET /api/audit/projects/:projectId
router.get(
  '/projects/:projectId',
  authenticate,
  authorize(PERMISSIONS.AUDIT_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const logs = await prisma.auditLog.findMany({
      where: { projectId: req.params.projectId },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        actor: { select: { id: true, name: true, email: true, role: true } },
      },
    });
    res.json({ success: true, data: logs });
  }
);

export default router;
