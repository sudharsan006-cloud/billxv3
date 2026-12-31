import 'dotenv/config';
import { PrismaClient, RaApprovalAction, RaBillStage } from '@prisma/client';

const prisma = new PrismaClient();

export interface AffectedBillFinding {
  billId: string;
  raCode: string;
  projectId: string;
  projectCode: string;
  currentStage: RaBillStage;
  anomalies: string[];
}

export function detectBillAnomalies(
  approvals: Array<{
    action: RaApprovalAction;
    fromStage: RaBillStage;
    toStage: RaBillStage;
    createdAt: Date;
  }>
): string[] {
  const anomalies = new Set<string>();
  let sawReject = false;

  for (const ap of approvals) {
    if (ap.action === RaApprovalAction.SUBMIT) {
      if (ap.fromStage === RaBillStage.REJECTED || sawReject) {
        anomalies.add('SUBMIT after REJECT');
      }
    }
    if (ap.action === RaApprovalAction.REJECT) {
      sawReject = true;
      if (
        ap.fromStage === RaBillStage.PAID ||
        ap.fromStage === RaBillStage.PARTIALLY_PAID
      ) {
        anomalies.add('REJECT from PAID or PARTIALLY_PAID');
      }
    }
    if (
      (ap.action === RaApprovalAction.PM_APPROVE ||
        ap.action === RaApprovalAction.FINANCE_APPROVE) &&
      ap.fromStage !== RaBillStage.SUBMITTED
    ) {
      anomalies.add('Approval from a stage other than SUBMITTED');
    }
    if (
      ap.action === RaApprovalAction.RECORD_PAYMENT &&
      ap.fromStage !== RaBillStage.APPROVED &&
      ap.fromStage !== RaBillStage.PARTIALLY_PAID
    ) {
      anomalies.add('Payment from a stage other than APPROVED or PARTIALLY_PAID');
    }
  }

  return Array.from(anomalies);
}

async function main() {
  const bills = await prisma.raBill.findMany({
    include: {
      project: { select: { code: true, name: true } },
      approvals: { orderBy: { createdAt: 'asc' } },
    },
    orderBy: [{ projectId: 'asc' }, { raNumber: 'asc' }],
  });

  const affected: AffectedBillFinding[] = [];
  for (const bill of bills) {
    const anomalies = detectBillAnomalies(bill.approvals);
    if (anomalies.length > 0) {
      affected.push({
        billId: bill.id,
        raCode: bill.raCode,
        projectId: bill.projectId,
        projectCode: bill.project.code,
        currentStage: bill.stage,
        anomalies,
      });
    }
  }

  console.log(`Scanned ${bills.length} RA Bill(s). Affected bills found: ${affected.length}`);
  if (affected.length > 0) {
    console.table(
      affected.map((b) => ({
        projectCode: b.projectCode,
        raCode: b.raCode,
        billId: b.billId,
        currentStage: b.currentStage,
        anomalies: b.anomalies.join('; '),
      }))
    );
  }
}

main()
  .catch((err) => {
    console.error('Failed to scan RA bills:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
