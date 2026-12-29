import { Router } from 'express';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { PaymentStatus, PurchaseOrderStatus, RaBillStage } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { authenticate } from '../../middleware/authenticate';
import { authorize, requireProjectScope } from '../../middleware/rbac';
import { PERMISSIONS } from '../auth/permissions';

const router = Router();
const r2 = (n: number) => Math.round(n * 100) / 100;

async function buildProjectSummary(projectId: string) {
  const [
    project,
    boqItems,
    raBills,
    expenses,
    openPos,
    equipment,
  ] = await Promise.all([
    prisma.project.findUnique({ where: { id: projectId } }),
    prisma.boqItem.findMany({
      where: { projectId, version: { isActive: true } },
      include: {
        section: { select: { title: true } },
        raBillItems: {
          where: { raBill: { stage: { not: RaBillStage.REJECTED } } },
          select: { qtyThisBill: true, amtThisBill: true },
        },
      },
    }),
    prisma.raBill.findMany({
      where: { projectId, stage: { not: RaBillStage.REJECTED } },
      select: { raCode: true, stage: true, grossAmount: true, netPayable: true, certifiedAmount: true, paidAmount: true },
    }),
    prisma.projectExpense.findMany({
      where: { projectId },
      include: { vendor: { select: { name: true } } },
    }),
    prisma.purchaseOrder.findMany({
      where: { projectId, status: { in: [PurchaseOrderStatus.ISSUED, PurchaseOrderStatus.PARTIAL_RECEIVED] } },
      select: { poNumber: true, totalAmount: true, expectedDate: true },
    }),
    prisma.equipment.findMany({
      where: {
        OR: [{ projectId }, { assignments: { some: { projectId, status: 'ACTIVE' } } }],
      },
      select: { assetCode: true, name: true, currentMeterHours: true, nextServiceHours: true },
    }),
  ]);

  const plannedTotal = boqItems.reduce((s, i) => s + Number(i.plannedAmount), 0);
  // Sum non-rejected billed work across active-version lineages (avoids resetting executedBasic after BOQ v2 revision)
  const lineageIds = Array.from(new Set(boqItems.map((i) => i.lineageId).filter(Boolean)));
  const lineageBillRows = lineageIds.length > 0
    ? await prisma.raBillItem.findMany({
        where: {
          projectId,
          boqItem: { lineageId: { in: lineageIds } },
          raBill: { stage: { not: RaBillStage.REJECTED } },
        },
        select: { amtThisBill: true },
      })
    : [];
  const executedBasic = lineageBillRows.length > 0
    ? lineageBillRows.reduce((s, bi) => s + Number(bi.amtThisBill), 0)
    : boqItems.reduce(
        (s, i) => s + i.raBillItems.reduce((sb, bi) => sb + Number(bi.amtThisBill), 0),
        0
      );
  const completionPct = plannedTotal > 0 ? r2((executedBasic / plannedTotal) * 100) : 0;

  const billedGross = raBills.reduce((s, b) => s + Number(b.grossAmount), 0);
  const netReceivableTotal = raBills.reduce(
    (s, b) => s + (Number(b.certifiedAmount) > 0 ? Number(b.certifiedAmount) : Number(b.netPayable)),
    0
  );
  const totalReceived = raBills.reduce((s, b) => s + Number(b.paidAmount), 0);
  const pendingReceivables = Math.max(0, r2(netReceivableTotal - totalReceived));

  const totalExpenses = expenses.reduce((s, e) => s + Number(e.amount), 0);
  const vendorDues = expenses
    .filter((e) => e.paymentStatus !== PaymentStatus.PAID)
    .reduce((s, e) => s + Number(e.amount), 0);
  const plannedBudget = Number(project?.plannedBudget || 0);
  const costOverrun = Math.max(0, r2(totalExpenses - plannedBudget));

  const openPoCommitments = openPos.reduce((s, p) => s + Number(p.totalAmount), 0);
  const overdueMaintenance = equipment.filter(
    (e) => Number(e.currentMeterHours) >= Number(e.nextServiceHours)
  );

  return {
    project: project
      ? {
          code: project.code,
          name: project.name,
          projectType: project.projectType,
          location: project.location,
          clientName: project.clientName,
          contractNumber: project.contractNumber ?? project.workOrderNumber ?? null,
          projectLead: project.projectLead ?? null,
          contactMobile: project.contactMobile ?? null,
          contactEmail: project.contactEmail ?? null,
          contractValue: Number(project.contractValue),
          plannedBudget,
        }
      : null,
    kpis: {
      completionPct,
      plannedBoqTotal: r2(plannedTotal),
      executedBasic: r2(executedBasic),
      billedGross: r2(billedGross),
      totalReceived: r2(totalReceived),
      pendingReceivables,
      totalExpenses: r2(totalExpenses),
      vendorDues: r2(vendorDues),
      costOverrun,
      openPoCommitments: r2(openPoCommitments),
      overdueMaintenanceCount: overdueMaintenance.length,
    },
    openPos,
    overdueMaintenance,
    raBills,
  };
}

// GET /api/reports/projects/:projectId/summary
router.get(
  '/projects/:projectId/summary',
  authenticate,
  authorize(PERMISSIONS.REPORT_EXPORT),
  requireProjectScope('projectId'),
  async (req, res) => {
    const summary = await buildProjectSummary(req.params.projectId);
    res.json({ success: true, data: summary });
  }
);

// GET /api/reports/projects/:projectId/export?format=csv|xlsx|pdf
router.get(
  '/projects/:projectId/export',
  authenticate,
  authorize(PERMISSIONS.REPORT_EXPORT),
  requireProjectScope('projectId'),
  async (req, res) => {
    const format = String(req.query.format || 'xlsx').toLowerCase();
    const summary = await buildProjectSummary(req.params.projectId);
    const code = summary.project?.code || 'PROJECT';

    if (format === 'csv') {
      const rows = [
        ['Metric', 'Value'],
        ['Project', `${code} - ${summary.project?.name || ''}`],
        ['Completion %', `${summary.kpis.completionPct}%`],
        ['Executed Value (INR)', String(summary.kpis.executedBasic)],
        ['Billed Gross (INR)', String(summary.kpis.billedGross)],
        ['Received Payments (INR)', String(summary.kpis.totalReceived)],
        ['Pending Receivables (INR)', String(summary.kpis.pendingReceivables)],
        ['Total Expenses (INR)', String(summary.kpis.totalExpenses)],
        ['Vendor Dues Pending (INR)', String(summary.kpis.vendorDues)],
        ['Cost Overrun (INR)', String(summary.kpis.costOverrun)],
        ['Open PO Commitments (INR)', String(summary.kpis.openPoCommitments)],
        ['Overdue Equipment Maintenance', String(summary.kpis.overdueMaintenanceCount)],
      ];
      const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="BillX_V3_Summary_${code}.csv"`);
      res.send(csv);
      return;
    }

    if (format === 'pdf') {
      const doc = new PDFDocument({ size: 'A4', margin: 45 });
      const chunks: Buffer[] = [];
      doc.on('data', (chunk) => chunks.push(chunk as Buffer));
      const done = new Promise<Buffer>((resolve) => {
        doc.on('end', () => resolve(Buffer.concat(chunks)));
      });

      doc.fontSize(16).text(`BillX V3 Executive Project Summary — ${code}`);
      doc.fontSize(11).text(summary.project?.name || '');
      doc.moveDown();

      const k = summary.kpis;
      const lines = [
        `Physical / Billing Completion: ${k.completionPct}%`,
        `Contract Value: INR ${summary.project?.contractValue.toLocaleString('en-IN') || 0}`,
        `Billed Gross: INR ${k.billedGross.toLocaleString('en-IN')}`,
        `Total Payments Received: INR ${k.totalReceived.toLocaleString('en-IN')}`,
        `Pending Receivables: INR ${k.pendingReceivables.toLocaleString('en-IN')}`,
        `Total Expenses Incurred: INR ${k.totalExpenses.toLocaleString('en-IN')}`,
        `Vendor Dues Outstanding: INR ${k.vendorDues.toLocaleString('en-IN')}`,
        `Cost Overrun vs Budget: INR ${k.costOverrun.toLocaleString('en-IN')}`,
        `Open PO Commitments: INR ${k.openPoCommitments.toLocaleString('en-IN')}`,
        `Overdue Preventive Maintenance Alerts: ${k.overdueMaintenanceCount}`,
      ];
      for (const l of lines) doc.fontSize(10).text(`• ${l}`).moveDown(0.3);

      doc.end();
      const buf = await done;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="BillX_V3_Summary_${code}.pdf"`);
      res.send(buf);
      return;
    }

    // Default XLSX
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Executive Summary');
    ws.addRow(['BillX V3 Project Executive Summary', `${code} — ${summary.project?.name || ''}`]);
    ws.addRow([]);
    ws.addRow(['Key Indicator', 'Amount / Value']);
    ws.addRow(['Physical Completion %', summary.kpis.completionPct]);
    ws.addRow(['Planned BOQ Total (INR)', summary.kpis.plannedBoqTotal]);
    ws.addRow(['Executed Basic Value (INR)', summary.kpis.executedBasic]);
    ws.addRow(['Billed Gross (INR)', summary.kpis.billedGross]);
    ws.addRow(['Payments Received (INR)', summary.kpis.totalReceived]);
    ws.addRow(['Pending Receivables (INR)', summary.kpis.pendingReceivables]);
    ws.addRow(['Total Expenses (INR)', summary.kpis.totalExpenses]);
    ws.addRow(['Pending Vendor Dues (INR)', summary.kpis.vendorDues]);
    ws.addRow(['Budget Cost Overrun (INR)', summary.kpis.costOverrun]);
    ws.addRow(['Open PO Commitments (INR)', summary.kpis.openPoCommitments]);
    ws.addRow(['Overdue Maintenance Count', summary.kpis.overdueMaintenanceCount]);
    ws.getColumn(1).width = 36;
    ws.getColumn(2).width = 24;

    const buffer = await wb.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="BillX_V3_Summary_${code}.xlsx"`);
    res.send(Buffer.from(buffer));
  }
);

export default router;
