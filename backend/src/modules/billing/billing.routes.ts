import { Router } from 'express';
import { z } from 'zod';
import { MeasurementStatus, RaApprovalAction, RaBillStage, UserRole } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { HttpError, lockRowForUpdate, runLockedTransaction } from '../../config/dbLocks';
import { authenticate } from '../../middleware/authenticate';
import { authorize, authorizeAny, checkRolePermission, ensurePermission, requireProjectScope } from '../../middleware/rbac';
import { recordAuditLog } from '../../middleware/audit';
import { validate } from '../../middleware/validate';
import { PERMISSIONS } from '../auth/permissions';
import { calculateRaBillTotals } from './billingCalculator';
import {
  generateAbstractTemplateExcel,
  generateRaBillExcel,
  generateRaBillPdf,
  RaBillExportPayload,
} from './billingExporter';

const router = Router();

const createRaBillSchema = z.object({
  contractId: z.string().uuid().optional(),
  customerOrgAddressId: z.string().uuid().optional().nullable(),
  raNumber: z.coerce.number().int().positive().optional(),
  raCode: z.string().max(50).optional(),
  billPeriodFrom: z.string(),
  billPeriodTo: z.string(),
  escalationAmount: z.coerce.number().min(0).default(0),
  extraItemsAmount: z.coerce.number().min(0).default(0),
  advanceRecovery: z.coerce.number().min(0).optional(),
  otherDeductions: z.coerce.number().min(0).default(0),
  items: z
    .array(
      z.object({
        boqItemId: z.string().uuid(),
        qtyThisBill: z.coerce.number().min(0),
        unitRate: z.coerce.number().min(0).optional(),
        measurementIds: z.array(z.string().uuid()).optional(),
      })
    )
    .min(1),
});

const commentSchema = z.object({
  comment: z.string().min(1).max(1000),
});

const approveSchema = z.object({
  certifiedAmount: z.coerce.number().positive().optional(),
  comment: z.string().max(1000).optional(),
});

const paymentSchema = z.object({
  paymentAmount: z.coerce.number().positive(),
  comment: z.string().max(500).optional(),
});

function toExportPayload(bill: {
  raCode: string;
  raNumber: number;
  stage: RaBillStage;
  billPeriodFrom: Date;
  billPeriodTo: Date;
  basicUptoPrev: unknown;
  basicThisBill: unknown;
  basicUptoDate: unknown;
  escalationAmount: unknown;
  extraItemsAmount: unknown;
  taxMode: string;
  sgstPct: unknown;
  cgstPct: unknown;
  igstPct: unknown;
  sgstAmount: unknown;
  cgstAmount: unknown;
  igstAmount: unknown;
  grossAmount: unknown;
  retentionPct: unknown;
  retentionBase: string;
  retentionAmount: unknown;
  tdsPct: unknown;
  tdsAmount: unknown;
  labourCessPct: unknown;
  labourCessAmount: unknown;
  advanceRecovery: unknown;
  otherDeductions: unknown;
  totalDeductions: unknown;
  netPayable: unknown;
  certifiedAmount: unknown;
  paidAmount: unknown;
  project: {
    code: string;
    name: string;
    clientName: string | null;
    contractNumber?: string | null;
    projectLead?: string | null;
    contactMobile?: string | null;
    contactEmail?: string | null;
    workOrderNumber: string | null;
  };
  contract: { contractNumber: string | null; organization: { name: string } };
  items: Array<{
    qtyUptoPrev: unknown;
    qtyThisBill: unknown;
    qtyUptoDate: unknown;
    qtyBalance: unknown;
    unitRate: unknown;
    amtUptoPrev: unknown;
    amtThisBill: unknown;
    amtUptoDate: unknown;
    boqItem: { itemCode: string; description: string; unit: string; plannedQuantity: unknown };
  }>;
}): RaBillExportPayload {
  return {
    raCode: bill.raCode,
    raNumber: bill.raNumber,
    stage: bill.stage,
    billPeriodFrom: bill.billPeriodFrom,
    billPeriodTo: bill.billPeriodTo,
    project: bill.project,
    contract: bill.contract,
    basicUptoPrev: Number(bill.basicUptoPrev),
    basicThisBill: Number(bill.basicThisBill),
    basicUptoDate: Number(bill.basicUptoDate),
    escalationAmount: Number(bill.escalationAmount),
    extraItemsAmount: Number(bill.extraItemsAmount),
    taxMode: bill.taxMode,
    sgstPct: Number(bill.sgstPct),
    cgstPct: Number(bill.cgstPct),
    igstPct: Number(bill.igstPct),
    sgstAmount: Number(bill.sgstAmount),
    cgstAmount: Number(bill.cgstAmount),
    igstAmount: Number(bill.igstAmount),
    grossAmount: Number(bill.grossAmount),
    retentionPct: Number(bill.retentionPct),
    retentionBase: bill.retentionBase,
    retentionAmount: Number(bill.retentionAmount),
    tdsPct: Number(bill.tdsPct),
    tdsAmount: Number(bill.tdsAmount),
    labourCessPct: Number(bill.labourCessPct),
    labourCessAmount: Number(bill.labourCessAmount),
    advanceRecovery: Number(bill.advanceRecovery),
    otherDeductions: Number(bill.otherDeductions),
    totalDeductions: Number(bill.totalDeductions),
    netPayable: Number(bill.netPayable),
    certifiedAmount: Number(bill.certifiedAmount),
    paidAmount: Number(bill.paidAmount),
    items: bill.items.map((it) => ({
      itemCode: it.boqItem.itemCode,
      description: it.boqItem.description,
      unit: it.boqItem.unit,
      plannedQuantity: Number(it.boqItem.plannedQuantity),
      unitRate: Number(it.unitRate),
      qtyUptoPrev: Number(it.qtyUptoPrev),
      qtyThisBill: Number(it.qtyThisBill),
      qtyUptoDate: Number(it.qtyUptoDate),
      qtyBalance: Number(it.qtyBalance),
      amtUptoPrev: Number(it.amtUptoPrev),
      amtThisBill: Number(it.amtThisBill),
      amtUptoDate: Number(it.amtUptoDate),
    })),
  };
}

// GET /api/billing/abstract-template
router.get('/abstract-template', authenticate, async (_req, res) => {
  const buf = await generateAbstractTemplateExcel();
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader('Content-Disposition', 'attachment; filename="BillX_V3_RA_Abstract_Template.xlsx"');
  res.send(buf);
});

// GET /api/billing/projects/:projectId/ra-bills
router.get(
  '/projects/:projectId/ra-bills',
  authenticate,
  authorize(PERMISSIONS.RA_BILL_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const bills = await prisma.raBill.findMany({
      where: { projectId: req.params.projectId },
      orderBy: { raNumber: 'asc' },
      include: {
        contract: { include: { organization: { select: { name: true } } } },
        approvals: {
          orderBy: { createdAt: 'asc' },
          select: { id: true, action: true, actorRole: true, createdAt: true },
        },
        customerOrgAddress: {
          select: {
            id: true,
            organizationName: true,
            gstNumber: true,
            panNumber: true,
            stateCode: true,
            addressLine1: true,
            city: true,
            pincode: true,
            isRetention: true,
            retentionPct: true,
            isTds: true,
            tdsPct: true,
          },
        },
        _count: { select: { items: true, measurements: true } },
      },
    });
    res.json({ success: true, data: bills });
  }
);

// GET /api/billing/projects/:projectId/ra-bills/:raBillId
router.get(
  '/projects/:projectId/ra-bills/:raBillId',
  authenticate,
  authorize(PERMISSIONS.RA_BILL_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const bill = await prisma.raBill.findFirst({
      where: { id: req.params.raBillId, projectId: req.params.projectId },
      include: {
        project: {
          select: {
            id: true,
            code: true,
            name: true,
            clientName: true,
            contractNumber: true,
            projectLead: true,
            contactMobile: true,
            contactEmail: true,
            workOrderNumber: true,
            customerOrgAddress: {
              select: {
                id: true,
                organizationName: true,
                gstNumber: true,
                panNumber: true,
                stateCode: true,
                addressLine1: true,
                addressLine2: true,
                city: true,
                pincode: true,
                isRetention: true,
                retentionPct: true,
                isTds: true,
                tdsPct: true,
              },
            },
          },
        },
        customerOrgAddress: {
          select: {
            id: true,
            organizationName: true,
            gstNumber: true,
            panNumber: true,
            stateCode: true,
            addressLine1: true,
            addressLine2: true,
            city: true,
            pincode: true,
          },
        },
        contract: { include: { organization: true } },
        items: {
          include: {
            boqItem: {
              select: { id: true, itemNo: true, itemCode: true, description: true, unit: true, plannedQuantity: true },
            },
          },
        },
        measurements: true,
        approvals: {
          orderBy: { createdAt: 'asc' },
          include: { actor: { select: { id: true, name: true, role: true } } },
        },
      },
    });
    if (!bill) {
      res.status(404).json({ success: false, error: 'RA Bill not found' });
      return;
    }
    res.json({ success: true, data: bill });
  }
);

// POST /api/billing/projects/:projectId/ra-bills
router.post(
  '/projects/:projectId/ra-bills',
  authenticate,
  authorize(PERMISSIONS.RA_BILL_CREATE),
  requireProjectScope('projectId'),
  validate({ body: createRaBillSchema }),
  async (req, res) => {
    const projectId = req.params.projectId;
    const body = req.body as z.infer<typeof createRaBillSchema>;

    const project = await prisma.project.findUnique({
      where: { id: projectId },
      include: {
        billingConfig: true,
        contracts: { orderBy: { contractType: 'asc' } },
        boqVersions: { where: { isActive: true }, take: 1 },
      },
    });
    if (!project) {
      res.status(404).json({ success: false, error: 'Project not found' });
      return;
    }

    const contractId = body.contractId ?? project.contracts[0]?.id;
    if (!contractId) {
      res.status(400).json({ success: false, error: 'No contract linked to project' });
      return;
    }

    const config = project.billingConfig;
    const boqItemsDb = await prisma.boqItem.findMany({
      where: {
        projectId,
        id: { in: body.items.map((i) => i.boqItemId) },
      },
    });
    const boqMap = new Map(boqItemsDb.map((b) => [b.id, b]));

    const missingBoq = body.items.find((input) => !boqMap.has(input.boqItemId));
    if (missingBoq) {
      res.status(400).json({
        success: false,
        error: `BOQ item ${missingBoq.boqItemId} not found in this project.`,
      });
      return;
    }

    const seenLineages = new Set<string>();
    for (const input of body.items) {
      const boq = boqMap.get(input.boqItemId)!;
      const lid = boq.lineageId || boq.id;
      if (seenLineages.has(lid)) {
        res.status(400).json({
          success: false,
          error: `Duplicate BOQ lineage ${lid} in RA Bill items; combine quantities onto a single line.`,
        });
        return;
      }
      seenLineages.add(lid);
    }

    const allMeasurementIds = Array.from(new Set(body.items.flatMap((i) => i.measurementIds ?? [])));
    const lineageIds = Array.from(new Set(boqItemsDb.map((b) => b.lineageId).filter(Boolean)));

    const created = await runLockedTransaction(async (tx) => {
      await lockRowForUpdate(tx, 'Project', projectId);

      if (allMeasurementIds.length > 0) {
        const foundMeasurements = await tx.measurementEntry.findMany({
          where: { id: { in: allMeasurementIds }, projectId },
          select: {
            id: true,
            status: true,
            raBillId: true,
            boqItem: { select: { id: true, lineageId: true } },
          },
        });
        if (foundMeasurements.length !== allMeasurementIds.length) {
          throw new HttpError(400, 'One or more linked measurements do not belong to this project.');
        }
        const measMap = new Map(foundMeasurements.map((m) => [m.id, m]));
        for (const input of body.items) {
          const lineBoq = boqMap.get(input.boqItemId)!;
          for (const mid of input.measurementIds ?? []) {
            const meas = measMap.get(mid)!;
            if (meas.status !== MeasurementStatus.VERIFIED) {
              throw new HttpError(
                400,
                `Measurement ${mid} has status ${meas.status}; only VERIFIED measurements can be billed.`
              );
            }
            if (meas.raBillId !== null) {
              throw new HttpError(400, `Measurement ${mid} is already billed on an RA Bill.`);
            }
            if (lineBoq.lineageId && meas.boqItem?.lineageId !== lineBoq.lineageId) {
              throw new HttpError(400, `Measurement ${mid} belongs to a different BOQ lineage.`);
            }
          }
        }
      }

      // Pull cumulative prior quantities & amounts across BOQ versions using stable lineageId (excluding rejected bills)
      const priorItems =
        lineageIds.length > 0
          ? await tx.raBillItem.findMany({
              where: {
                projectId,
                boqItem: { lineageId: { in: lineageIds } },
                raBill: { stage: { not: RaBillStage.REJECTED } },
              },
              select: {
                boqItemId: true,
                qtyThisBill: true,
                amtThisBill: true,
                boqItem: { select: { lineageId: true } },
              },
            })
          : [];

      const prevQtyByLineage = new Map<string, number>();
      const prevAmtByLineage = new Map<string, number>();
      for (const p of priorItems) {
        const lid = p.boqItem.lineageId;
        prevQtyByLineage.set(lid, (prevQtyByLineage.get(lid) ?? 0) + Number(p.qtyThisBill));
        prevAmtByLineage.set(lid, (prevAmtByLineage.get(lid) ?? 0) + Number(p.amtThisBill));
      }

      const calcLines = body.items.map((input) => {
        const boq = boqMap.get(input.boqItemId)!;
        return {
          boqItemId: boq.id,
          plannedQuantity: Number(boq.plannedQuantity),
          qtyUptoPrev: prevQtyByLineage.get(boq.lineageId) ?? 0,
          amtUptoPrev: prevAmtByLineage.get(boq.lineageId) ?? 0,
          qtyThisBill: input.qtyThisBill,
          unitRate: Number(boq.unitRate),
          isNonBoq: boq.isNonBoq,
        };
      });

      const summary = calculateRaBillTotals(calcLines, {
        taxMode: config?.taxMode ?? 'INTRA_STATE',
        sgstPct: Number(config?.sgstPct ?? 9),
        cgstPct: Number(config?.cgstPct ?? 9),
        igstPct: Number(config?.igstPct ?? 18),
        retentionPct: Number(config?.retentionPct ?? 5),
        retentionBase: config?.retentionBase ?? 'GROSS',
        tdsPct: Number(config?.tdsPct ?? 2),
        labourCessPct: Number(config?.labourCessPct ?? 1),
        escalationAmount: config?.escalationEnabled ? body.escalationAmount : 0,
        extraItemsAmount: body.extraItemsAmount,
        advanceRecovery: body.advanceRecovery,
        advanceRecoveryPct: Number(config?.advanceRecoveryPct ?? 0),
        otherDeductions: body.otherDeductions,
      });

      const lastBill = await tx.raBill.findFirst({
        where: { projectId, contractId },
        orderBy: { raNumber: 'desc' },
        select: { raNumber: true },
      });
      const raNumber = body.raNumber ?? (lastBill?.raNumber ?? 0) + 1;
      const raCode = body.raCode ?? `RA-${String(raNumber).padStart(2, '0')}`;

      const resolvedCustomerOrgId =
        body.customerOrgAddressId ??
        (project as { customerOrgAddressId?: string | null }).customerOrgAddressId ??
        null;
      if (body.customerOrgAddressId) {
        const validCustomer = await tx.organizationAddressDetail.findFirst({
          where: {
            id: body.customerOrgAddressId,
            tenantOrganizationId: req.auth!.organizationId,
            status: 'ACTIVE',
          },
          select: { id: true },
        });
        if (!validCustomer) {
          throw new HttpError(400, 'Selected customer organization is not active in tenant.');
        }
      }

      const bill = await tx.raBill.create({
        data: {
          projectId,
          contractId,
          boqVersionId: project.boqVersions[0]?.id ?? null,
          ...(resolvedCustomerOrgId ? { customerOrgAddressId: resolvedCustomerOrgId } : {}),
          raNumber,
          raCode,
          billPeriodFrom: new Date(body.billPeriodFrom),
          billPeriodTo: new Date(body.billPeriodTo),
          stage: RaBillStage.BILLABLE,
          basicUptoPrev: summary.basicUptoPrev,
          basicThisBill: summary.basicThisBill,
          basicUptoDate: summary.basicUptoDate,
          escalationAmount: summary.escalationAmount,
          extraItemsAmount: summary.extraItemsAmount,
          taxMode: config?.taxMode ?? 'INTRA_STATE',
          sgstPct: Number(config?.sgstPct ?? 9),
          cgstPct: Number(config?.cgstPct ?? 9),
          igstPct: Number(config?.igstPct ?? 18),
          sgstAmount: summary.sgstAmount,
          cgstAmount: summary.cgstAmount,
          igstAmount: summary.igstAmount,
          grossAmount: summary.grossAmount,
          retentionPct: Number(config?.retentionPct ?? 5),
          retentionBase: config?.retentionBase ?? 'GROSS',
          retentionAmount: summary.retentionAmount,
          tdsPct: Number(config?.tdsPct ?? 2),
          tdsAmount: summary.tdsAmount,
          labourCessPct: Number(config?.labourCessPct ?? 1),
          labourCessAmount: summary.labourCessAmount,
          advanceRecovery: summary.advanceRecovery,
          otherDeductions: summary.otherDeductions,
          totalDeductions: summary.totalDeductions,
          netPayable: summary.netPayable,
          createdById: req.auth!.userId,
          items: {
            create: summary.lines.map((l) => ({
              projectId,
              boqItemId: l.boqItemId,
              qtyUptoPrev: l.qtyUptoPrev,
              qtyThisBill: l.qtyThisBill,
              qtyUptoDate: l.qtyUptoDate,
              qtyBalance: l.qtyBalance,
              unitRate: l.unitRate,
              amtUptoPrev: l.amtUptoPrev,
              amtThisBill: l.amtThisBill,
              amtUptoDate: l.amtUptoDate,
              amtBalance: l.amtBalance,
              isNonBoq: Boolean(l.isNonBoq),
            })),
          },
        },
        include: { items: true },
      });

      if (allMeasurementIds.length > 0) {
        const linked = await tx.measurementEntry.updateMany({
          where: {
            id: { in: allMeasurementIds },
            projectId,
            status: MeasurementStatus.VERIFIED,
            raBillId: null,
          },
          data: { raBillId: bill.id, status: MeasurementStatus.BILLED },
        });
        if (linked.count !== allMeasurementIds.length) {
          throw new HttpError(
            409,
            'One or more measurements changed status while creating the RA Bill.'
          );
        }
      }

      await recordAuditLog({
        actorId: req.auth!.userId,
        actorRole: req.auth!.role,
        action: 'RA_BILL_CREATED',
        resourceType: 'RaBill',
        resourceId: bill.id,
        projectId,
        afterState: { raCode, netPayable: summary.netPayable },
        req,
        tx,
      });

      return bill;
    });

    res.status(201).json({ success: true, data: created });
  }
);

// POST /api/billing/projects/:projectId/ra-bills/:raBillId/submit
router.post(
  '/projects/:projectId/ra-bills/:raBillId/submit',
  authenticate,
  authorize(PERMISSIONS.RA_BILL_SUBMIT),
  requireProjectScope('projectId'),
  async (req, res) => {
    const existing = await prisma.raBill.findFirst({
      where: { id: req.params.raBillId, projectId: req.params.projectId },
      select: { id: true },
    });
    if (!existing) {
      res.status(404).json({ success: false, error: 'RA Bill not found' });
      return;
    }

    const updated = await runLockedTransaction(async (tx) => {
      await lockRowForUpdate(tx, 'RaBill', existing.id);
      const bill = await tx.raBill.findFirst({
        where: { id: existing.id, projectId: req.params.projectId },
      });
      if (!bill) {
        throw new HttpError(404, 'RA Bill not found');
      }
      if (bill.stage !== RaBillStage.BILLABLE) {
        throw new HttpError(400, `Cannot submit from stage ${bill.stage}`);
      }

      const next = await tx.raBill.update({
        where: { id: bill.id },
        data: { stage: RaBillStage.SUBMITTED, submittedAt: new Date() },
      });
      await tx.raBillApproval.create({
        data: {
          projectId: req.params.projectId,
          raBillId: bill.id,
          actorId: req.auth!.userId,
          actorRole: req.auth!.role,
          fromStage: bill.stage,
          toStage: RaBillStage.SUBMITTED,
          action: RaApprovalAction.SUBMIT,
        },
      });
      return next;
    });

    res.json({ success: true, data: updated });
  }
);

// POST /api/billing/projects/:projectId/ra-bills/:raBillId/approve
router.post(
  '/projects/:projectId/ra-bills/:raBillId/approve',
  authenticate,
  requireProjectScope('projectId'),
  validate({ body: approveSchema }),
  async (req, res) => {
    const isFinanceOrInvestor =
      req.auth!.role === UserRole.INVESTOR ||
      req.auth!.role === UserRole.FINANCIER ||
      req.auth!.role === UserRole.ADMIN;
    const perm = isFinanceOrInvestor
      ? PERMISSIONS.RA_BILL_FINANCE_APPROVE
      : PERMISSIONS.RA_BILL_PM_APPROVE;

    // Enforce server-side authorization
    if (!(await ensurePermission(req, res, perm))) return;

    const adminCanPm =
      req.auth!.role === UserRole.ADMIN
        ? await checkRolePermission(req.auth!.role, PERMISSIONS.RA_BILL_PM_APPROVE)
        : true;
    const canFinanceApprove = await checkRolePermission(
      req.auth!.role,
      PERMISSIONS.RA_BILL_FINANCE_APPROVE
    );

    const existing = await prisma.raBill.findFirst({
      where: { id: req.params.raBillId, projectId: req.params.projectId },
      select: { id: true },
    });
    if (!existing) {
      res.status(404).json({ success: false, error: 'RA Bill not found' });
      return;
    }

    const updated = await runLockedTransaction(async (tx) => {
      await lockRowForUpdate(tx, 'RaBill', existing.id);
      const bill = await tx.raBill.findFirst({
        where: { id: existing.id, projectId: req.params.projectId },
      });
      if (!bill) {
        throw new HttpError(404, 'RA Bill not found');
      }
      if (bill.stage !== RaBillStage.SUBMITTED) {
        throw new HttpError(400, `Cannot approve bill from stage ${bill.stage}; must be SUBMITTED.`);
      }

      const pmApproval = await tx.raBillApproval.findFirst({
        where: {
          raBillId: bill.id,
          action: RaApprovalAction.PM_APPROVE,
          ...(bill.submittedAt ? { createdAt: { gte: bill.submittedAt } } : {}),
        },
        orderBy: { createdAt: 'desc' },
      });
      const isPmApproved = Boolean(pmApproval);
      const isPmStep =
        req.auth!.role === UserRole.PROJECT_MANAGER ||
        (req.auth!.role === UserRole.ADMIN && !isPmApproved);

      if (isPmStep) {
        if (!adminCanPm) {
          throw new HttpError(403, `Forbidden: missing permission '${PERMISSIONS.RA_BILL_PM_APPROVE}'`);
        }
        if (isPmApproved) {
          throw new HttpError(400, 'PM has already approved this RA Bill.');
        }

        const next =
          req.body.comment !== undefined
            ? await tx.raBill.update({
                where: { id: bill.id },
                data: { reviewerComment: req.body.comment },
              })
            : bill;

        await tx.raBillApproval.create({
          data: {
            projectId: req.params.projectId,
            raBillId: bill.id,
            actorId: req.auth!.userId,
            actorRole: req.auth!.role,
            fromStage: RaBillStage.SUBMITTED,
            toStage: RaBillStage.SUBMITTED,
            action: RaApprovalAction.PM_APPROVE,
            comment: req.body.comment ?? null,
          },
        });
        await recordAuditLog({
          actorId: req.auth!.userId,
          actorRole: req.auth!.role,
          action: 'RA_BILL_PM_APPROVED',
          resourceType: 'RaBill',
          resourceId: bill.id,
          projectId: req.params.projectId,
          beforeState: { stage: bill.stage },
          afterState: { stage: RaBillStage.SUBMITTED, pmApproved: true },
          req,
          tx,
        });
        return next;
      }

      if (!canFinanceApprove) {
        throw new HttpError(
          403,
          `Forbidden: missing permission '${PERMISSIONS.RA_BILL_FINANCE_APPROVE}'`
        );
      }

      if (!isPmApproved) {
        throw new HttpError(400, 'PM approval is required before Finance approval.');
      }

      const netPayable = Number(bill.netPayable);
      const certifiedAmount = req.body.certifiedAmount ?? netPayable;
      if (Math.round(certifiedAmount * 100) > Math.round(netPayable * 100)) {
        throw new HttpError(
          400,
          `Certified amount (${certifiedAmount}) cannot exceed net payable (${netPayable}).`
        );
      }

      const next = await tx.raBill.update({
        where: { id: bill.id },
        data: {
          stage: RaBillStage.APPROVED,
          certifiedAmount,
          approvedAt: new Date(),
          reviewerComment: req.body.comment ?? bill.reviewerComment,
        },
      });
      await tx.raBillApproval.create({
        data: {
          projectId: req.params.projectId,
          raBillId: bill.id,
          actorId: req.auth!.userId,
          actorRole: req.auth!.role,
          fromStage: bill.stage,
          toStage: RaBillStage.APPROVED,
          action: RaApprovalAction.FINANCE_APPROVE,
          comment: req.body.comment ?? null,
          amount: certifiedAmount,
        },
      });
      await recordAuditLog({
        actorId: req.auth!.userId,
        actorRole: req.auth!.role,
        action: 'RA_BILL_APPROVED',
        resourceType: 'RaBill',
        resourceId: bill.id,
        projectId: req.params.projectId,
        beforeState: { stage: bill.stage },
        afterState: { stage: next.stage, certifiedAmount },
        req,
        tx,
      });
      return next;
    });

    res.json({ success: true, data: updated });
  }
);

// POST /api/billing/projects/:projectId/ra-bills/:raBillId/comment
router.post(
  '/projects/:projectId/ra-bills/:raBillId/comment',
  authenticate,
  authorize(PERMISSIONS.RA_BILL_COMMENT),
  requireProjectScope('projectId'),
  validate({ body: commentSchema }),
  async (req, res) => {
    const bill = await prisma.raBill.findFirst({
      where: { id: req.params.raBillId, projectId: req.params.projectId },
    });
    if (!bill) {
      res.status(404).json({ success: false, error: 'RA Bill not found' });
      return;
    }

    const entry = await prisma.raBillApproval.create({
      data: {
        projectId: req.params.projectId,
        raBillId: bill.id,
        actorId: req.auth!.userId,
        actorRole: req.auth!.role,
        fromStage: bill.stage,
        toStage: bill.stage,
        action: RaApprovalAction.INVESTOR_COMMENT,
        comment: req.body.comment,
      },
    });
    res.status(201).json({ success: true, data: entry });
  }
);

// POST /api/billing/projects/:projectId/ra-bills/:raBillId/reject
router.post(
  '/projects/:projectId/ra-bills/:raBillId/reject',
  authenticate,
  authorizeAny(PERMISSIONS.RA_BILL_PM_APPROVE, PERMISSIONS.RA_BILL_FINANCE_APPROVE),
  requireProjectScope('projectId'),
  validate({ body: commentSchema }),
  async (req, res) => {
    const existing = await prisma.raBill.findFirst({
      where: { id: req.params.raBillId, projectId: req.params.projectId },
      select: { id: true },
    });
    if (!existing) {
      res.status(404).json({ success: false, error: 'RA Bill not found' });
      return;
    }

    const updated = await runLockedTransaction(async (tx) => {
      await lockRowForUpdate(tx, 'RaBill', existing.id);
      const bill = await tx.raBill.findFirst({
        where: { id: existing.id, projectId: req.params.projectId },
      });
      if (!bill) {
        throw new HttpError(404, 'RA Bill not found');
      }
      if (bill.stage !== RaBillStage.SUBMITTED) {
        throw new HttpError(400, `Cannot reject from stage ${bill.stage}; must be SUBMITTED.`);
      }

      const next = await tx.raBill.update({
        where: { id: bill.id },
        data: { stage: RaBillStage.REJECTED, reviewerComment: req.body.comment },
      });
      await tx.measurementEntry.updateMany({
        where: { raBillId: bill.id, projectId: req.params.projectId },
        data: { status: MeasurementStatus.VERIFIED, raBillId: null },
      });
      await tx.raBillApproval.create({
        data: {
          projectId: req.params.projectId,
          raBillId: bill.id,
          actorId: req.auth!.userId,
          actorRole: req.auth!.role,
          fromStage: bill.stage,
          toStage: RaBillStage.REJECTED,
          action: RaApprovalAction.REJECT,
          comment: req.body.comment,
        },
      });
      await recordAuditLog({
        actorId: req.auth!.userId,
        actorRole: req.auth!.role,
        action: 'RA_BILL_REJECTED',
        resourceType: 'RaBill',
        resourceId: bill.id,
        projectId: req.params.projectId,
        beforeState: { stage: bill.stage },
        afterState: { stage: next.stage, comment: req.body.comment },
        req,
        tx,
      });
      return next;
    });
    res.json({ success: true, data: updated });
  }
);

// POST /api/billing/projects/:projectId/ra-bills/:raBillId/payment
router.post(
  '/projects/:projectId/ra-bills/:raBillId/payment',
  authenticate,
  authorize(PERMISSIONS.RA_BILL_PAYMENT),
  requireProjectScope('projectId'),
  validate({ body: paymentSchema }),
  async (req, res) => {
    const existing = await prisma.raBill.findFirst({
      where: { id: req.params.raBillId, projectId: req.params.projectId },
      select: { id: true },
    });
    if (!existing) {
      res.status(404).json({ success: false, error: 'RA Bill not found' });
      return;
    }

    const updated = await runLockedTransaction(async (tx) => {
      await lockRowForUpdate(tx, 'RaBill', existing.id);
      const bill = await tx.raBill.findFirst({
        where: { id: existing.id, projectId: req.params.projectId },
      });
      if (!bill) {
        throw new HttpError(404, 'RA Bill not found');
      }
      if (bill.stage !== RaBillStage.APPROVED && bill.stage !== RaBillStage.PARTIALLY_PAID) {
        throw new HttpError(
          400,
          `Cannot record payment from stage ${bill.stage}; must be APPROVED or PARTIALLY_PAID.`
        );
      }

      const alreadyPaid = Number(bill.paidAmount);
      const targetAmt =
        Number(bill.certifiedAmount) > 0
          ? Number(bill.certifiedAmount)
          : Number(bill.netPayable);
      const unpaidBalance = targetAmt - alreadyPaid;
      if (req.body.paymentAmount > unpaidBalance + 0.01) {
        throw new HttpError(
          400,
          `Payment amount (${req.body.paymentAmount}) exceeds remaining unpaid balance (${Math.round(Math.max(0, unpaidBalance) * 100) / 100}).`
        );
      }

      const totalPaid = Math.min(
        targetAmt,
        Math.round((alreadyPaid + req.body.paymentAmount) * 100) / 100
      );
      const nextStage =
        Math.round(totalPaid * 100) >= Math.round(targetAmt * 100)
          ? RaBillStage.PAID
          : RaBillStage.PARTIALLY_PAID;

      const next = await tx.raBill.update({
        where: { id: bill.id },
        data: {
          paidAmount: totalPaid,
          stage: nextStage,
          paidAt: new Date(),
        },
      });
      await tx.raBillApproval.create({
        data: {
          projectId: req.params.projectId,
          raBillId: bill.id,
          actorId: req.auth!.userId,
          actorRole: req.auth!.role,
          fromStage: bill.stage,
          toStage: nextStage,
          action: RaApprovalAction.RECORD_PAYMENT,
          amount: req.body.paymentAmount,
          comment: req.body.comment ?? null,
        },
      });
      await recordAuditLog({
        actorId: req.auth!.userId,
        actorRole: req.auth!.role,
        action: 'RA_BILL_PAYMENT_RECORDED',
        resourceType: 'RaBill',
        resourceId: bill.id,
        projectId: req.params.projectId,
        beforeState: { paidAmount: alreadyPaid, stage: bill.stage },
        afterState: { paidAmount: totalPaid, stage: nextStage },
        req,
        tx,
      });
      return next;
    });

    res.json({ success: true, data: updated });
  }
);

// GET /api/billing/projects/:projectId/ra-bills/:raBillId/export/excel
router.get(
  '/projects/:projectId/ra-bills/:raBillId/export/excel',
  authenticate,
  authorize(PERMISSIONS.RA_BILL_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const bill = await prisma.raBill.findFirst({
      where: { id: req.params.raBillId, projectId: req.params.projectId },
      include: {
        project: {
          select: {
            code: true,
            name: true,
            clientName: true,
            contractNumber: true,
            projectLead: true,
            contactMobile: true,
            contactEmail: true,
            workOrderNumber: true,
          },
        },
        contract: { include: { organization: { select: { name: true } } } },
        items: { include: { boqItem: true } },
      },
    });
    if (!bill) {
      res.status(404).json({ success: false, error: 'RA Bill not found' });
      return;
    }

    const buf = await generateRaBillExcel(toExportPayload(bill));
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${bill.project.code}_${bill.raCode}.xlsx"`
    );
    res.send(buf);
  }
);

// GET /api/billing/projects/:projectId/ra-bills/:raBillId/export/pdf
router.get(
  '/projects/:projectId/ra-bills/:raBillId/export/pdf',
  authenticate,
  authorize(PERMISSIONS.RA_BILL_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const bill = await prisma.raBill.findFirst({
      where: { id: req.params.raBillId, projectId: req.params.projectId },
      include: {
        project: {
          select: {
            code: true,
            name: true,
            clientName: true,
            contractNumber: true,
            projectLead: true,
            contactMobile: true,
            contactEmail: true,
            workOrderNumber: true,
          },
        },
        contract: { include: { organization: { select: { name: true } } } },
        items: { include: { boqItem: true } },
      },
    });
    if (!bill) {
      res.status(404).json({ success: false, error: 'RA Bill not found' });
      return;
    }

    const buf = await generateRaBillPdf(toExportPayload(bill));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${bill.project.code}_${bill.raCode}.pdf"`
    );
    res.send(buf);
  }
);

export default router;
