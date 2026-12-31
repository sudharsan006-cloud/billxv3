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

const emptyToNull = (val: unknown) => {
  if (typeof val !== 'string') return val;
  const trimmed = val.trim();
  return trimmed === '' ? null : trimmed;
};

const optionalTrimmedString = (max: number) =>
  z.preprocess(emptyToNull, z.string().max(max).nullable().optional());

const optionalPhoneString = z.preprocess(
  emptyToNull,
  z
    .string()
    .max(30)
    .refine((v) => /^[+\d\s()-]{6,20}$/.test(v), 'Enter a valid mobile / phone number')
    .nullable()
    .optional()
);

const optionalEmailString = z.preprocess(
  emptyToNull,
  z.string().max(150).email('Enter a valid email address').nullable().optional()
);

const optionalDateString = z.preprocess(emptyToNull, z.string().nullable().optional());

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
  code: z.string().trim().min(2).max(60),
  name: z.string().trim().min(3).max(300),
  projectType: z.nativeEnum(ProjectType).default(ProjectType.ROADS),
  location: optionalTrimmedString(200),
  clientName: optionalTrimmedString(200),
  contractNumber: optionalTrimmedString(100),
  projectLead: optionalTrimmedString(150),
  contactMobile: optionalPhoneString,
  contactEmail: optionalEmailString,
  workOrderNumber: optionalTrimmedString(100),
  workOrderDate: optionalDateString,
  contractValue: z.coerce.number().min(0),
  plannedProfit: z.coerce.number().min(0),
  startDate: optionalDateString,
  endDate: optionalDateString,
  status: z.nativeEnum(ProjectStatus).default(ProjectStatus.PLANNED),
  description: optionalTrimmedString(2000),
  contractorOrgId: z.string().uuid().optional().nullable(),
  customerOrgAddressId: z.string().uuid().optional().nullable(),
  ownerOrgAddressId: z.string().uuid().optional().nullable(),
  contractorOrgAddressId: z.string().uuid().optional().nullable(),
  billingConfig: billingConfigSchema.optional(),
});

const updateProjectSchema = createProjectSchema.partial();

const createContractSchema = z.object({
  contractType: z.nativeEnum(ContractType).default(ContractType.SUBCONTRACT),
  partyAddressId: z.string().uuid().optional().nullable(),
  contractNumber: optionalTrimmedString(100),
  contractValue: z.coerce.number().min(0),
  scopeDescription: optionalTrimmedString(1000),
  startDate: optionalDateString,
  endDate: optionalDateString,
  parentContractId: z.string().uuid().optional().nullable(),
});

const PARTY_SELECT = {
  id: true,
  organizationName: true,
  organizationType: true,
  panNumber: true,
  gstNumber: true,
  stateCode: true,
  addressLine1: true,
  addressLine2: true,
  city: true,
  pincode: true,
  contactPerson: true,
  mobileNumber: true,
  email: true,
  isRetention: true,
  retentionPct: true,
  isTds: true,
  tdsPct: true,
  status: true,
} as const;

async function validatePartyIds(tenantOrganizationId: string, rawIds: Array<string | null | undefined>) {
  const ids = Array.from(new Set(rawIds.filter((v): v is string => Boolean(v))));
  if (ids.length === 0) return { valid: true as const, map: new Map<string, { id: string; organizationName: string }>() };
  const found = await prisma.organizationAddressDetail.findMany({
    where: { id: { in: ids }, tenantOrganizationId, status: 'ACTIVE' },
    select: { id: true, organizationName: true },
  });
  if (found.length !== ids.length) {
    return { valid: false as const, error: 'Selected organization record was not found or is inactive.' };
  }
  return { valid: true as const, map: new Map(found.map((p) => [p.id, p])) };
}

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
      customerOrgAddress: { select: PARTY_SELECT },
      ownerOrgAddress: { select: PARTY_SELECT },
      contractorOrgAddress: { select: PARTY_SELECT },
      contracts: {
        where: { contractType: ContractType.MAIN },
        take: 1,
        select: { contractNumber: true, partyAddressId: true },
      },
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
      contractNumber: p.contractNumber ?? p.workOrderNumber ?? p.contracts?.[0]?.contractNumber ?? null,
      projectLead: p.projectLead ?? null,
      contactMobile: p.contactMobile ?? null,
      contactEmail: p.contactEmail ?? null,
      workOrderNumber: p.workOrderNumber ?? null,
      workOrderDate: p.workOrderDate ?? null,
      description: p.description ?? null,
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
      customerOrgAddressId: isStorekeeper ? null : (p as { customerOrgAddressId?: string | null }).customerOrgAddressId ?? null,
      ownerOrgAddressId: isStorekeeper ? null : (p as { ownerOrgAddressId?: string | null }).ownerOrgAddressId ?? null,
      contractorOrgAddressId: (p as { contractorOrgAddressId?: string | null }).contractorOrgAddressId ?? null,
      customerOrgAddress: isStorekeeper ? null : (p as { customerOrgAddress?: unknown }).customerOrgAddress ?? null,
      ownerOrgAddress: isStorekeeper ? null : (p as { ownerOrgAddress?: unknown }).ownerOrgAddress ?? null,
      contractorOrgAddress: (p as { contractorOrgAddress?: unknown }).contractorOrgAddress ?? null,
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

    const partyValidation = await validatePartyIds(req.auth!.organizationId, [
      body.customerOrgAddressId,
      body.ownerOrgAddressId,
      body.contractorOrgAddressId,
    ]);
    if (!partyValidation.valid) {
      res.status(400).json({ success: false, error: partyValidation.error });
      return;
    }
    const customerPartyName = body.customerOrgAddressId
      ? partyValidation.map.get(body.customerOrgAddressId)?.organizationName
      : undefined;

    const plannedBudget = Math.round((body.contractValue - body.plannedProfit) * 100) / 100;
    const effectiveContractNumber = body.contractNumber ?? body.workOrderNumber ?? null;

    const project = await prisma.$transaction(async (tx) => {
      const created = await tx.project.create({
        data: {
          code: body.code,
          name: body.name,
          projectType: body.projectType,
          location: body.location ?? null,
          clientName: body.clientName ?? customerPartyName ?? null,
          contractNumber: effectiveContractNumber,
          projectLead: body.projectLead ?? null,
          contactMobile: body.contactMobile ?? null,
          contactEmail: body.contactEmail ?? null,
          customerOrgAddressId: body.customerOrgAddressId ?? null,
          ownerOrgAddressId: body.ownerOrgAddressId ?? null,
          contractorOrgAddressId: body.contractorOrgAddressId ?? null,
          workOrderNumber: body.workOrderNumber ?? effectiveContractNumber,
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
          partyAddressId: body.contractorOrgAddressId ?? null,
          contractType: ContractType.MAIN,
          contractNumber: effectiveContractNumber,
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
        customerOrgAddress: { select: PARTY_SELECT },
        ownerOrgAddress: { select: PARTY_SELECT },
        contractorOrgAddress: { select: PARTY_SELECT },
        contracts: { include: { organization: true, partyAddress: { select: PARTY_SELECT } } },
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
    if (body.code && body.code !== existing.code) {
      const duplicate = await prisma.project.findFirst({
        where: { code: body.code, id: { not: existing.id } },
        select: { id: true },
      });
      if (duplicate) {
        res.status(409).json({ success: false, error: 'Project code already exists' });
        return;
      }
    }

    const partyValidation = await validatePartyIds(req.auth!.organizationId, [
      body.customerOrgAddressId !== existing.customerOrgAddressId ? body.customerOrgAddressId : undefined,
      body.ownerOrgAddressId !== existing.ownerOrgAddressId ? body.ownerOrgAddressId : undefined,
      body.contractorOrgAddressId !== existing.contractorOrgAddressId ? body.contractorOrgAddressId : undefined,
    ]);
    if (!partyValidation.valid) {
      res.status(400).json({ success: false, error: partyValidation.error });
      return;
    }

    const contractValue = body.contractValue ?? Number(existing.contractValue);
    const plannedProfit = body.plannedProfit ?? Number(existing.plannedProfit);
    if (plannedProfit > contractValue) {
      res.status(400).json({ success: false, error: 'Planned profit cannot exceed contract value' });
      return;
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (body.billingConfig) {
        await tx.projectBillingConfig.upsert({
          where: { projectId: existing.id },
          update: body.billingConfig,
          create: { projectId: existing.id, ...body.billingConfig },
        });
      }

      const saved = await tx.project.update({
        where: { id: existing.id },
        data: {
          ...(body.code !== undefined ? { code: body.code } : {}),
          name: body.name,
          projectType: body.projectType,
          location: body.location,
          clientName: body.clientName,
          contractNumber: body.contractNumber,
          projectLead: body.projectLead,
          contactMobile: body.contactMobile,
          contactEmail: body.contactEmail,
          ...(body.customerOrgAddressId !== undefined ? { customerOrgAddressId: body.customerOrgAddressId } : {}),
          ...(body.ownerOrgAddressId !== undefined ? { ownerOrgAddressId: body.ownerOrgAddressId } : {}),
          ...(body.contractorOrgAddressId !== undefined ? { contractorOrgAddressId: body.contractorOrgAddressId } : {}),
          workOrderNumber: body.workOrderNumber !== undefined ? body.workOrderNumber : body.contractNumber,
          workOrderDate:
            body.workOrderDate !== undefined
              ? body.workOrderDate
                ? new Date(body.workOrderDate)
                : null
              : undefined,
          contractValue,
          plannedProfit,
          plannedBudget: Math.round((contractValue - plannedProfit) * 100) / 100,
          startDate:
            body.startDate !== undefined
              ? body.startDate
                ? new Date(body.startDate)
                : null
              : undefined,
          endDate:
            body.endDate !== undefined
              ? body.endDate
                ? new Date(body.endDate)
                : null
              : undefined,
          status: body.status,
          description: body.description,
        },
        include: { billingConfig: true },
      });

      await tx.projectContract.updateMany({
        where: { projectId: existing.id, contractType: ContractType.MAIN },
        data: {
          ...(body.contractNumber !== undefined ? { contractNumber: body.contractNumber } : {}),
          ...(body.contractorOrgAddressId !== undefined ? { partyAddressId: body.contractorOrgAddressId } : {}),
          contractValue,
          ...(body.startDate !== undefined
            ? { startDate: body.startDate ? new Date(body.startDate) : null }
            : {}),
          ...(body.endDate !== undefined
            ? { endDate: body.endDate ? new Date(body.endDate) : null }
            : {}),
        },
      });

      await recordAuditLog({
        actorId: req.auth!.userId,
        actorRole: req.auth!.role,
        action: 'PROJECT_UPDATED',
        resourceType: 'Project',
        resourceId: saved.id,
        projectId: saved.id,
        beforeState: existing,
        afterState: saved,
        req,
        tx,
      });

      return saved;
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

// GET /api/projects/:projectId/contracts
router.get(
  '/:projectId/contracts',
  authenticate,
  authorize(PERMISSIONS.PROJECT_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const contracts = await prisma.projectContract.findMany({
      where: { projectId: req.params.projectId },
      include: {
        organization: { select: { id: true, name: true, orgType: true } },
        partyAddress: { select: PARTY_SELECT },
      },
      orderBy: { createdAt: 'asc' },
    });
    res.json({ success: true, data: contracts });
  }
);

// POST /api/projects/:projectId/contracts
router.post(
  '/:projectId/contracts',
  authenticate,
  authorize(PERMISSIONS.PROJECT_UPDATE),
  requireProjectScope('projectId'),
  validate({ body: createContractSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof createContractSchema>;
    if (body.partyAddressId) {
      const partyCheck = await validatePartyIds(req.auth!.organizationId, [body.partyAddressId]);
      if (!partyCheck.valid) {
        res.status(400).json({ success: false, error: partyCheck.error });
        return;
      }
    }
    const created = await prisma.projectContract.create({
      data: {
        projectId: req.params.projectId,
        organizationId: req.auth!.organizationId,
        partyAddressId: body.partyAddressId ?? null,
        contractType: body.contractType,
        contractNumber: body.contractNumber ?? null,
        contractValue: body.contractValue,
        scopeDescription: body.scopeDescription ?? null,
        startDate: body.startDate ? new Date(body.startDate) : null,
        endDate: body.endDate ? new Date(body.endDate) : null,
        parentContractId: body.parentContractId ?? null,
      },
      include: {
        organization: { select: { id: true, name: true, orgType: true } },
        partyAddress: { select: PARTY_SELECT },
      },
    });
    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'PROJECT_CONTRACT_CREATED',
      resourceType: 'ProjectContract',
      resourceId: created.id,
      projectId: req.params.projectId,
      afterState: created,
      req,
    });
    res.status(201).json({ success: true, data: created });
  }
);

export default router;
