import { Router } from 'express';
import { z } from 'zod';
import { ContractType, ProjectStatus, ProjectType, RetentionBase, TaxMode, UserRole } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { authenticate } from '../../middleware/authenticate';
import { authorize, requireProjectScope } from '../../middleware/rbac';
import { recordAuditLog } from '../../middleware/audit';
import { validate } from '../../middleware/validate';
import { PERMISSIONS } from '../auth/permissions';

const router = Router();

const billingConfigSchema = z.object({
  taxMode: z.nativeEnum(TaxMode).default(TaxMode.INTRA_STATE),
  sgstPct: z.coerce.number().min(0).max(28).default(9),
  cgstPct: z.coerce.number().min(0).max(28).default(9),
  igstPct: z.coerce.number().min(0).max(28).default(18),
  retentionPct: z.coerce.number().min(0).max(25).default(5),
  retentionBase: z.nativeEnum(RetentionBase).default(RetentionBase.GROSS),
  tdsPct: z.coerce.number().min(0).max(20).default(2),
  labourCessPct: z.coerce.number().min(0).max(10).default(1),
  escalationEnabled: z.boolean().default(false),
  advanceRecoveryPct: z.coerce.number().min(0).max(50).default(0),
});

const createProjectSchema = z.object({
  code: z.string().min(2).max(60),
  name: z.string().min(3).max(300),
  projectType: z.nativeEnum(ProjectType).default(ProjectType.ROADS),
  location: z.string().max(200).optional().nullable(),
  clientName: z.string().max(200).optional().nullable(),
  workOrderNumber: z.string().max(100).optional().nullable(),
  workOrderDate: z.string().optional().nullable(),
  contractValue: z.coerce.number().min(0),
  plannedProfit: z.coerce.number().min(0),
  startDate: z.string().optional().nullable(),
  endDate: z.string().optional().nullable(),
  status: z.nativeEnum(ProjectStatus).default(ProjectStatus.PLANNED),
  description: z.string().max(2000).optional().nullable(),
  contractorOrgId: z.string().uuid().optional().nullable(),
  billingConfig: billingConfigSchema.optional(),
});

const updateProjectSchema = createProjectSchema.partial().omit({ code: true });

const addMemberSchema = z.object({
  userId: z.string().uuid(),
  roleInProject: z.nativeEnum(UserRole).optional().nullable(),
});

// GET /api/projects — Strictly scoped to user's assigned/funded projects (Admin, Storekeeper, Financier see all)
router.get('/', authenticate, authorize(PERMISSIONS.PROJECT_READ), async (req, res) => {
  const { userId, role } = req.auth!;
  const hasCompanyProjectList =
    role === UserRole.ADMIN || role === UserRole.STOREKEEPER || role === UserRole.FINANCIER;
  const where = hasCompanyProjectList
    ? {}
    : {
        OR: [
          { members: { some: { userId } } },
          ...(role === UserRole.INVESTOR
            ? [{ investments: { some: { investor: { userId } } } }]
            : []),
        ],
      };

  const projects = await prisma.project.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    include: {
      billingConfig: true,
      _count: {
        select: {
          boqItems: true,
          raBills: true,
          siteReports: true,
        },
      },
      raBills: {
        select: { paidAmount: true, netPayable: true, certifiedAmount: true },
      },
      expenses: {
        select: { amount: true },
      },
    },
  });

  const isStorekeeper = role === UserRole.STOREKEEPER;
  const formatted = projects.map((p) => {
    const totalReceived = p.raBills.reduce((s, r) => s + Number(r.paidAmount), 0);
    const totalCertified = p.raBills.reduce((s, r) => s + Number(r.certifiedAmount), 0);
    const totalExpenses = p.expenses.reduce((s, e) => s + Number(e.amount), 0);
    const plannedBudget = Number(p.plannedBudget);
    const budgetUsedPct =
      plannedBudget > 0 ? Math.round((totalExpenses / plannedBudget) * 10000) / 100 : 0;

    return {
      id: p.id,
      code: p.code,
      name: p.name,
      projectType: p.projectType,
      location: p.location,
      clientName: isStorekeeper ? null : p.clientName,
      contractValue: isStorekeeper ? 0 : Number(p.contractValue),
      plannedProfit: isStorekeeper ? 0 : Number(p.plannedProfit),
      plannedBudget: isStorekeeper ? 0 : plannedBudget,
      startDate: p.startDate,
      endDate: p.endDate,
      status: p.status,
      billingConfig: isStorekeeper ? null : p.billingConfig,
      counts: p._count,
      totalReceived: isStorekeeper ? 0 : totalReceived,
      totalCertified: isStorekeeper ? 0 : totalCertified,
      totalExpenses: isStorekeeper ? 0 : totalExpenses,
      budgetUsedPct: isStorekeeper ? 0 : budgetUsedPct,
      createdAt: p.createdAt,
    };
  });

  res.json({ success: true, data: formatted });
});

// POST /api/projects
router.post(
  '/',
  authenticate,
  authorize(PERMISSIONS.PROJECT_CREATE),
  validate({ body: createProjectSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof createProjectSchema>;
    if (body.plannedProfit > body.contractValue) {
      res.status(400).json({
        success: false,
        error: 'Planned profit cannot exceed contract value',
      });
      return;
    }

    const existing = await prisma.project.findUnique({ where: { code: body.code } });
    if (existing) {
      res.status(409).json({ success: false, error: 'Project code already exists' });
      return;
    }

    const plannedBudget = Math.round((body.contractValue - body.plannedProfit) * 100) / 100;

    const project = await prisma.$transaction(async (tx) => {
      const created = await tx.project.create({
        data: {
          code: body.code,
          name: body.name,
          projectType: body.projectType,
          location: body.location ?? null,
          clientName: body.clientName ?? null,
          workOrderNumber: body.workOrderNumber ?? null,
          workOrderDate: body.workOrderDate ? new Date(body.workOrderDate) : null,
          contractValue: body.contractValue,
          plannedProfit: body.plannedProfit,
          plannedBudget,
          startDate: body.startDate ? new Date(body.startDate) : null,
          endDate: body.endDate ? new Date(body.endDate) : null,
          status: body.status,
          description: body.description ?? null,
          createdById: req.auth!.userId,
          billingConfig: {
            create: body.billingConfig ?? {},
          },
          members: {
            create: {
              userId: req.auth!.userId,
              roleInProject: req.auth!.role,
            },
          },
        },
        include: { billingConfig: true },
      });

      const orgId = body.contractorOrgId ?? req.auth!.organizationId;
      await tx.projectContract.create({
        data: {
          projectId: created.id,
          organizationId: orgId,
          contractType: ContractType.MAIN,
          contractNumber: body.workOrderNumber ?? null,
          contractValue: body.contractValue,
          startDate: created.startDate,
          endDate: created.endDate,
        },
      });

      // Seed baseline bilingual worker roles for the project
      const defaultRoles = [
        { name: 'Mason', nameTa: 'மேஸ்திரி / கொத்தனார்', dailyWageRate: 950 },
        { name: 'Helper / Mazdoor', nameTa: 'உதவியாளர்', dailyWageRate: 650 },
        { name: 'Bar Bender', nameTa: 'கம்பி கட்டும் தொழிலாளர்', dailyWageRate: 900 },
        { name: 'Site Supervisor', nameTa: 'தள மேற்பார்வையாளர்', dailyWageRate: 1200 },
      ];
      await tx.workerRole.createMany({
        data: defaultRoles.map((r) => ({ ...r, projectId: created.id })),
      });

      await recordAuditLog({
        actorId: req.auth!.userId,
        actorRole: req.auth!.role,
        action: 'PROJECT_CREATED',
        resourceType: 'Project',
        resourceId: created.id,
        projectId: created.id,
        afterState: created,
        req,
        tx,
      });

      return created;
    });

    res.status(201).json({ success: true, data: project });
  }
);

// GET /api/projects/:projectId
router.get(
  '/:projectId',
  authenticate,
  authorize(PERMISSIONS.PROJECT_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const project = await prisma.project.findUnique({
      where: { id: req.params.projectId },
      include: {
        billingConfig: true,
        contracts: { include: { organization: true } },
        members: {
          include: {
            user: { select: { id: true, name: true, email: true, role: true } },
          },
        },
        boqVersions: { orderBy: { versionNumber: 'desc' } },
      },
    });
    if (project && req.auth!.role === UserRole.STOREKEEPER) {
      res.json({
        success: true,
        data: {
          ...project,
          contractValue: 0,
          plannedProfit: 0,
          plannedBudget: 0,
          billingConfig: null,
          contracts: [],
        },
      });
      return;
    }
    res.json({ success: true, data: project });
  }
);

// PUT /api/projects/:projectId
router.put(
  '/:projectId',
  authenticate,
  authorize(PERMISSIONS.PROJECT_UPDATE),
  requireProjectScope('projectId'),
  validate({ body: updateProjectSchema }),
  async (req, res) => {
    const existing = await prisma.project.findUnique({ where: { id: req.params.projectId } });
    if (!existing) {
      res.status(404).json({ success: false, error: 'Project not found' });
      return;
    }

    const body = req.body as z.infer<typeof updateProjectSchema>;
    const contractValue = body.contractValue ?? Number(existing.contractValue);
    const plannedProfit = body.plannedProfit ?? Number(existing.plannedProfit);
    if (plannedProfit > contractValue) {
      res.status(400).json({ success: false, error: 'Planned profit cannot exceed contract value' });
      return;
    }

    const updated = await prisma.project.update({
      where: { id: existing.id },
      data: {
        name: body.name,
        projectType: body.projectType,
        location: body.location,
        clientName: body.clientName,
        workOrderNumber: body.workOrderNumber,
        workOrderDate: body.workOrderDate ? new Date(body.workOrderDate) : undefined,
        contractValue,
        plannedProfit,
        plannedBudget: Math.round((contractValue - plannedProfit) * 100) / 100,
        startDate: body.startDate ? new Date(body.startDate) : undefined,
        endDate: body.endDate ? new Date(body.endDate) : undefined,
        status: body.status,
        description: body.description,
      },
      include: { billingConfig: true },
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'PROJECT_UPDATED',
      resourceType: 'Project',
      resourceId: updated.id,
      projectId: updated.id,
      beforeState: existing,
      afterState: updated,
      req,
    });

    res.json({ success: true, data: updated });
  }
);

// PUT /api/projects/:projectId/billing-config
router.put(
  '/:projectId/billing-config',
  authenticate,
  authorize(PERMISSIONS.BILLING_CONFIG_MANAGE),
  requireProjectScope('projectId'),
  validate({ body: billingConfigSchema }),
  async (req, res) => {
    const before = await prisma.projectBillingConfig.findUnique({
      where: { projectId: req.params.projectId },
    });
    const config = await prisma.projectBillingConfig.upsert({
      where: { projectId: req.params.projectId },
      update: req.body,
      create: { projectId: req.params.projectId, ...req.body },
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'BILLING_CONFIG_UPDATED',
      resourceType: 'ProjectBillingConfig',
      resourceId: config.id,
      projectId: req.params.projectId,
      beforeState: before,
      afterState: config,
      req,
    });

    res.json({ success: true, data: config });
  }
);

// GET /api/projects/:projectId/members
router.get(
  '/:projectId/members',
  authenticate,
  authorize(PERMISSIONS.PROJECT_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const members = await prisma.projectMember.findMany({
      where: { projectId: req.params.projectId },
      include: {
        user: { select: { id: true, name: true, email: true, role: true } },
      },
      orderBy: { assignedAt: 'asc' },
    });
    res.json({ success: true, data: members });
  }
);

// POST /api/projects/:projectId/members
router.post(
  '/:projectId/members',
  authenticate,
  authorize(PERMISSIONS.PROJECT_MEMBERS_MANAGE),
  requireProjectScope('projectId'),
  validate({ body: addMemberSchema }),
  async (req, res) => {
    const member = await prisma.projectMember.upsert({
      where: {
        projectId_userId: {
          projectId: req.params.projectId,
          userId: req.body.userId,
        },
      },
      update: { roleInProject: req.body.roleInProject ?? null },
      create: {
        projectId: req.params.projectId,
        userId: req.body.userId,
        roleInProject: req.body.roleInProject ?? null,
      },
      include: {
        user: { select: { id: true, name: true, email: true, role: true } },
      },
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'PROJECT_MEMBER_ASSIGNED',
      resourceType: 'ProjectMember',
      resourceId: member.id,
      projectId: req.params.projectId,
      afterState: member,
      req,
    });

    res.status(201).json({ success: true, data: member });
  }
);

// DELETE /api/projects/:projectId/members/:userId
router.delete(
  '/:projectId/members/:userId',
  authenticate,
  authorize(PERMISSIONS.PROJECT_MEMBERS_MANAGE),
  requireProjectScope('projectId'),
  async (req, res) => {
    await prisma.projectMember.deleteMany({
      where: { projectId: req.params.projectId, userId: req.params.userId },
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'PROJECT_MEMBER_REMOVED',
      resourceType: 'ProjectMember',
      resourceId: req.params.userId,
      projectId: req.params.projectId,
      req,
    });

    res.json({ success: true });
  }
);

export default router;
