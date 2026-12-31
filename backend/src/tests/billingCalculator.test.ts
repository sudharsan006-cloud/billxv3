import { describe, it, expect } from 'vitest';
import { RetentionBase, TaxMode } from '@prisma/client';
import { calculateRaBillTotals } from '../modules/billing/billingCalculator';
import { generateAbstractTemplateExcel, generateRaBillExcel, generateRaBillPdf } from '../modules/billing/billingExporter';

describe('Standardized RA Billing Calculator & Exporters', () => {
  it('computes 3-column quantities, SGST/CGST @9%, Gross retention @5%, TDS @2%, Labour Cess @1%', () => {
    const summary = calculateRaBillTotals(
      [
        {
          boqItemId: 'boq-1',
          plannedQuantity: 1000,
          qtyUptoPrev: 200,
          qtyThisBill: 300,
          unitRate: 500,
        },
        {
          boqItemId: 'boq-2',
          plannedQuantity: 100,
          qtyUptoPrev: 0,
          qtyThisBill: 10,
          unitRate: 2000,
          isNonBoq: true,
        },
      ],
      {
        taxMode: TaxMode.INTRA_STATE,
        sgstPct: 9,
        cgstPct: 9,
        igstPct: 18,
        retentionPct: 5,
        retentionBase: RetentionBase.GROSS,
        tdsPct: 2,
        labourCessPct: 1,
        escalationAmount: 10000,
        extraItemsAmount: 5000,
      }
    );

    // Line 1 (standard): 300 * 500 = 150,000; prev = 100,000; uptoDate = 250,000; balance qty = 500
    expect(summary.lines[0].qtyUptoDate).toBe(500);
    expect(summary.lines[0].qtyBalance).toBe(500);
    expect(summary.basicUptoPrev).toBe(100000);
    expect(summary.basicThisBill).toBe(150000);
    expect(summary.basicUptoDate).toBe(250000);

    // Line 2 (non-BOQ) = 20,000 + extraItemsAmount (5,000) = 25,000
    expect(summary.extraItemsAmount).toBe(25000);
    expect(summary.escalationAmount).toBe(10000);

    // Taxable = 150,000 + 10,000 + 25,000 = 185,000
    expect(summary.taxableValue).toBe(185000);
    expect(summary.sgstAmount).toBe(16650);
    expect(summary.cgstAmount).toBe(16650);
    expect(summary.igstAmount).toBe(0);
    expect(summary.grossAmount).toBe(218300);

    // Retention 5% of GROSS (218,300) = 10,915
    // TDS 2% of taxable (185,000) = 3,700
    // Labour Cess 1% of taxable (185,000) = 1,850
    expect(summary.retentionAmount).toBe(10915);
    expect(summary.tdsAmount).toBe(3700);
    expect(summary.labourCessAmount).toBe(1850);
    expect(summary.totalDeductions).toBe(16465);
    expect(summary.netPayable).toBe(201835);
  });

  it('supports INTER_STATE IGST @18%, BASIC retention base, and advance recovery', () => {
    const summary = calculateRaBillTotals(
      [
        {
          boqItemId: 'boq-1',
          plannedQuantity: 500,
          qtyUptoPrev: 0,
          qtyThisBill: 100,
          unitRate: 1000,
        },
      ],
      {
        taxMode: TaxMode.INTER_STATE,
        sgstPct: 9,
        cgstPct: 9,
        igstPct: 18,
        retentionPct: 5,
        retentionBase: RetentionBase.BASIC,
        tdsPct: 2,
        labourCessPct: 1,
        advanceRecoveryPct: 10,
      }
    );

    expect(summary.taxableValue).toBe(100000);
    expect(summary.sgstAmount).toBe(0);
    expect(summary.cgstAmount).toBe(0);
    expect(summary.igstAmount).toBe(18000);
    expect(summary.grossAmount).toBe(118000);
    expect(summary.retentionAmount).toBe(5000); // 5% of BASIC
    expect(summary.advanceRecovery).toBe(10000); // 10% of taxable
    expect(summary.totalDeductions).toBe(18000); // 5k + 2k + 1k + 10k
    expect(summary.netPayable).toBe(100000);
  });

  it('generates valid Excel and PDF buffers for an RA Bill', async () => {
    const absBuf = await generateAbstractTemplateExcel();
    expect(absBuf.length).toBeGreaterThan(1000);

    const payload = {
      raCode: 'RA-01',
      raNumber: 1,
      stage: 'APPROVED',
      billPeriodFrom: new Date('2026-01-01'),
      billPeriodTo: new Date('2026-01-31'),
      project: { code: 'NH-45', name: 'NH-45 Bypass', clientName: 'Highways Dept', workOrderNumber: 'WO-1' },
      contract: { contractNumber: 'C-01', organization: { name: 'BillX Infra' } },
      basicUptoPrev: 0,
      basicThisBill: 100000,
      basicUptoDate: 100000,
      escalationAmount: 0,
      extraItemsAmount: 0,
      taxMode: 'INTRA_STATE',
      sgstPct: 9,
      cgstPct: 9,
      igstPct: 0,
      sgstAmount: 9000,
      cgstAmount: 9000,
      igstAmount: 0,
      grossAmount: 118000,
      retentionPct: 5,
      retentionBase: 'GROSS',
      retentionAmount: 5900,
      tdsPct: 2,
      tdsAmount: 2000,
      labourCessPct: 1,
      labourCessAmount: 1000,
      advanceRecovery: 0,
      otherDeductions: 0,
      totalDeductions: 8900,
      netPayable: 109100,
      certifiedAmount: 109100,
      paidAmount: 0,
      items: [
        {
          itemCode: 'DSR-16.1',
          description: 'Clearing and grubbing',
          unit: 'sqm',
          plannedQuantity: 1000,
          unitRate: 100,
          qtyUptoPrev: 0,
          qtyThisBill: 1000,
          qtyUptoDate: 1000,
          qtyBalance: 0,
          amtUptoPrev: 0,
          amtThisBill: 100000,
          amtUptoDate: 100000,
        },
      ],
    };

    const xlsxBuf = await generateRaBillExcel(payload);
    expect(xlsxBuf.length).toBeGreaterThan(2000);

    const pdfBuf = await generateRaBillPdf(payload);
    expect(pdfBuf.subarray(0, 4).toString('utf8')).toBe('%PDF');
  });

  it('preserves explicit amtUptoPrev when provided instead of repricing prior qty at current rate', () => {
    const lineWithOverride = {
      boqItemId: 'boq-rev',
      plannedQuantity: 100,
      qtyUptoPrev: 40,
      amtUptoPrev: 18000, // previously billed 40 @ 450
      qtyThisBill: 20,
      unitRate: 600, // revised rate 600
    };
    const summary = calculateRaBillTotals([lineWithOverride], {
      taxMode: TaxMode.INTRA_STATE,
      sgstPct: 9,
      cgstPct: 9,
      igstPct: 18,
      retentionPct: 5,
      retentionBase: RetentionBase.GROSS,
      tdsPct: 2,
      labourCessPct: 1,
    });

    expect(summary.lines[0].amtUptoPrev).toBe(18000);
    expect(summary.lines[0].amtThisBill).toBe(12000);
    expect(summary.lines[0].amtUptoDate).toBe(30000);
    expect(summary.lines[0].amtBalance).toBe(30000); // plannedAmt 60,000 - 30,000
    expect(summary.basicUptoPrev).toBe(18000);
    expect(summary.basicThisBill).toBe(12000);
    expect(summary.basicUptoDate).toBe(30000);
  });
});
