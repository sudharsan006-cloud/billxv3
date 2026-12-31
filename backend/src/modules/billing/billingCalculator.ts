import { RetentionBase, TaxMode } from '@prisma/client';

export interface BillingLineInput {
  boqItemId: string;
  plannedQuantity: number;
  qtyUptoPrev: number;
  qtyThisBill: number;
  unitRate: number;
  amtUptoPrev?: number;
  isNonBoq?: boolean;
}

export interface BillingConfigInput {
  taxMode: TaxMode;
  sgstPct: number;
  cgstPct: number;
  igstPct: number;
  retentionPct: number;
  retentionBase: RetentionBase;
  tdsPct: number;
  labourCessPct: number;
  escalationAmount?: number;
  extraItemsAmount?: number;
  advanceRecovery?: number;
  advanceRecoveryPct?: number;
  otherDeductions?: number;
}

export interface ComputedBillLine extends BillingLineInput {
  qtyUptoDate: number;
  qtyBalance: number;
  amtUptoPrev: number;
  amtThisBill: number;
  amtUptoDate: number;
  amtBalance: number;
}

export interface ComputedRaBillSummary {
  lines: ComputedBillLine[];
  basicUptoPrev: number;
  basicThisBill: number;
  basicUptoDate: number;
  escalationAmount: number;
  extraItemsAmount: number;
  taxableValue: number;
  sgstAmount: number;
  cgstAmount: number;
  igstAmount: number;
  grossAmount: number;
  retentionAmount: number;
  tdsAmount: number;
  labourCessAmount: number;
  advanceRecovery: number;
  otherDeductions: number;
  totalDeductions: number;
  netPayable: number;
}

const r2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
const r4 = (n: number): number => Math.round((n + Number.EPSILON) * 10000) / 10000;

export function calculateRaBillTotals(
  lineInputs: BillingLineInput[],
  config: BillingConfigInput
): ComputedRaBillSummary {
  const lines: ComputedBillLine[] = lineInputs.map((item) => {
    const qtyUptoDate = r4(item.qtyUptoPrev + item.qtyThisBill);
    const qtyBalance = r4(item.plannedQuantity - qtyUptoDate);
    const amtUptoPrev =
      item.amtUptoPrev !== undefined ? r2(item.amtUptoPrev) : r2(item.qtyUptoPrev * item.unitRate);
    const amtThisBill = r2(item.qtyThisBill * item.unitRate);
    const amtUptoDate =
      item.amtUptoPrev !== undefined ? r2(amtUptoPrev + amtThisBill) : r2(qtyUptoDate * item.unitRate);
    const plannedAmt = r2(item.plannedQuantity * item.unitRate);
    const amtBalance = r2(plannedAmt - amtUptoDate);

    return {
      ...item,
      qtyUptoDate,
      qtyBalance,
      amtUptoPrev,
      amtThisBill,
      amtUptoDate,
      amtBalance,
    };
  });

  const standardLines = lines.filter((l) => !l.isNonBoq);
  const nonBoqLines = lines.filter((l) => l.isNonBoq);

  const basicUptoPrev = r2(standardLines.reduce((s, l) => s + l.amtUptoPrev, 0));
  const basicThisBill = r2(standardLines.reduce((s, l) => s + l.amtThisBill, 0));
  const basicUptoDate = r2(basicUptoPrev + basicThisBill);

  const escalationAmount = r2(config.escalationAmount ?? 0);
  const nonBoqThisBill = r2(nonBoqLines.reduce((s, l) => s + l.amtThisBill, 0));
  const extraItemsAmount = r2((config.extraItemsAmount ?? 0) + nonBoqThisBill);

  const taxableValue = r2(basicThisBill + escalationAmount + extraItemsAmount);

  const sgstAmount =
    config.taxMode === TaxMode.INTRA_STATE ? r2((taxableValue * config.sgstPct) / 100) : 0;
  const cgstAmount =
    config.taxMode === TaxMode.INTRA_STATE ? r2((taxableValue * config.cgstPct) / 100) : 0;
  const igstAmount =
    config.taxMode === TaxMode.INTER_STATE ? r2((taxableValue * config.igstPct) / 100) : 0;

  const grossAmount = r2(taxableValue + sgstAmount + cgstAmount + igstAmount);

  const retentionBasis = config.retentionBase === RetentionBase.GROSS ? grossAmount : taxableValue;
  const retentionAmount = r2((retentionBasis * config.retentionPct) / 100);
  const tdsAmount = r2((taxableValue * config.tdsPct) / 100);
  const labourCessAmount = r2((taxableValue * config.labourCessPct) / 100);

  const advanceRecovery =
    config.advanceRecovery !== undefined
      ? r2(config.advanceRecovery)
      : r2((taxableValue * (config.advanceRecoveryPct ?? 0)) / 100);

  const otherDeductions = r2(config.otherDeductions ?? 0);

  const totalDeductions = r2(
    retentionAmount + tdsAmount + labourCessAmount + advanceRecovery + otherDeductions
  );
  const netPayable = r2(grossAmount - totalDeductions);

  return {
    lines,
    basicUptoPrev,
    basicThisBill,
    basicUptoDate,
    escalationAmount,
    extraItemsAmount,
    taxableValue,
    sgstAmount,
    cgstAmount,
    igstAmount,
    grossAmount,
    retentionAmount,
    tdsAmount,
    labourCessAmount,
    advanceRecovery,
    otherDeductions,
    totalDeductions,
    netPayable,
  };
}
