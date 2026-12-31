import { Router } from 'express';
import { z } from 'zod';
import { MeasurementStatus, RaApprovalAction, RaBillStage, UserRole } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { authenticate } from '../../middleware/authenticate';
import { authorize, ensurePermission, requireProjectScope } from '../../middleware/rbac';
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
  certifiedAmount: z.coerce.number().min(0).optional(),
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

    // Pull cumulative prior quantities across BOQ versions using stable lineageId (excluding rejected bills)
    const lineageIds = Array.from(new Set(boqItemsDb.map((b) => b.lineageId).filter(Boolean)));
    const priorItems = await prisma.raBillItem.findMany({
      where: {
        projectId,
        boqItem: { lineageId: { in: lineageIds } },
        raBill: { stage: { not: RaBillStage.REJECTED } },
      },
      select: { boqItemId: true, qtyThisBill: true, boqItem: { select: { lineageId: true } } },
    });

    const prevMapByLineage = new Map<string, number>();
    for (const p of priorItems) {
      const lid = p.boqItem.lineageId;
      prevMapByLineage.set(lid, (prevMapByLineage.get(lid) ?? 0) + Number(p.qtyThisBill));
    }

    const missingBoq = body.items.find((input) => !boqMap.has(input.boqItemId));
    if (missingBoq) {
      res.status(400).json({
        success: false,
        error: `BOQ item ${missingBoq.boqItemId} not found in this project.`,
      });
      return;
    }

    const calcLines = body.items.map((input) => {
      const boq = boqMap.get(input.boqItemId)!;
      return {
        boqItemId: boq.id,
        plannedQuantity: Number(boq.plannedQuantity),
        qtyUptoPrev: prevMapByLineage.get(boq.lineageId) ?? 0,
        qtyThisBill: input.qtyThisBill,
        unitRate: input.unitRate ?? Number(boq.unitRate),
        isNonBoq: boq.isNonBoq,
      };
    });

    const allMeasurementIds = Array.from(new Set(body.items.flatMap((i) => i.measurementIds ?? [])));
    if (allMeasurementIds.length > 0) {
      const foundMeasurements = await prisma.measurementEntry.findMany({
        where: { id: { in: allMeasurementIds }, projectId },
        select: { id: true },
      });
      if (foundMeasurements.length !== allMeasurementIds.length) {
        res.status(400).json({
          success: false,
          error: 'One or more linked measurements do not belong to this project.',
        });
        return;
      }
    }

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

    const lastBill = await prisma.raBill.findFirst({
      where: { projectId, contractId },
      orderBy: { raNumber: 'desc' },
      select: { raNumber: true },
    });
    const raNumber = body.raNumber ?? (lastBill?.raNumber ?? 0) + 1;
    const raCode = body.raCode ?? `RA-${String(raNumber).padStart(2, '0')}`;

    const resolvedCustomerOrgId = body.customerOrgAddressId ?? (project as { customerOrgAddressId?: string | null }).customerOrgAddressId ?? null;
    if (body.customerOrgAddressId) {
      const validCustomer = await prisma.organizationAddressDetail.findFirst({
        where: { id: body.customerOrgAddressId, tenantOrganizationId: req.auth!.organizationId, status: 'ACTIVE' },
        select: { id: true },
      });
      if (!validCustomer) {
        res.status(400).json({ success: false, error: 'Selected customer organization is not active in tenant.' });
        return;
      }
    }

    const created = await prisma.$transaction(async (tx) => {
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
        await tx.measurementEntry.updateMany({
          where: { id: { in: allMeasurementIds }, projectId },
          data: { raBillId: bill.id, status: MeasurementStatus.BILLED },
        });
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
    const bill = await prisma.raBill.findFirst({
      where: { id: req.params.raBillId, projectId: req.params.projectId },
    });
    if (!bill) {
      res.status(404).json({ success: false, error: 'RA Bill not found' });
      return;
    }
    if (bill.stage !== RaBillStage.BILLABLE && bill.stage !== RaBillStage.REJECTED) {
      res.status(400).json({ success: false, error: `Cannot submit from stage ${bill.stage}` });
      return;
    }

    const updated = await prisma.$transaction(async (tx) => {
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

    const bill = await prisma.raBill.findFirst({
      where: { id: req.params.raBillId, projectId: req.params.projectId },
    });
    if (!bill) {
      res.status(404).json({ success: false, error: 'RA Bill not found' });
      return;
    }

    const certifiedAmount = req.body.certifiedAmount ?? Number(bill.netPayable);
    const updated = await prisma.$transaction(async (tx) => {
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
          action: isFinanceOrInvestor ? RaApprovalAction.FINANCE_APPROVE : RaApprovalAction.PM_APPROVE,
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

    const updated = await prisma.$transaction(async (tx) => {
      const next = await tx.raBill.update({
        where: { id: bill.id },
        data: { stage: RaBillStage.REJECTED, reviewerComment: req.body.comment },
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
    const bill = await prisma.raBill.findFirst({
      where: { id: req.params.raBillId, projectId: req.params.projectId },
    });
    if (!bill) {
      res.status(404).json({ success: false, error: 'RA Bill not found' });
      return;
    }

    const totalPaid = Number(bill.paidAmount) + req.body.paymentAmount;
    const targetAmt = Number(bill.certifiedAmount) > 0 ? Number(bill.certifiedAmount) : Number(bill.netPayable);
    const nextStage = totalPaid >= targetAmt ? RaBillStage.PAID : RaBillStage.PARTIALLY_PAID;

    const updated = await prisma.$transaction(async (tx) => {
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
        beforeState: { paidAmount: Number(bill.paidAmount), stage: bill.stage },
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
