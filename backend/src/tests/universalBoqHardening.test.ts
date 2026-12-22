import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { ProjectType } from '@prisma/client';
import { scanWorkbook } from '../modules/boq/engine/workbookScanner';
import { runAnalysisPipeline } from '../modules/boq/engine/boqImportService';

function makeXlsx(
  sheets: Array<{ name: string; rows: unknown[][]; merges?: string[]; hidden?: boolean }>
): Buffer {
  const wb = XLSX.utils.book_new();
  const meta: Array<{ name: string; Hidden: number }> = [];
  for (const s of sheets) {
    const ws = XLSX.utils.aoa_to_sheet(s.rows);
    if (s.merges?.length) ws['!merges'] = s.merges.map((m) => XLSX.utils.decode_range(m));
    XLSX.utils.book_append_sheet(wb, ws, s.name);
    meta.push({ name: s.name, Hidden: s.hidden ? 1 : 0 });
  }
  if (sheets.some((s) => s.hidden)) wb.Workbook = { Sheets: meta };
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

describe('Universal BOQ Engine — Hardened Adversarial Regression Tests', () => {
  it('flattens 3-level merged headers even when top-row merge touches the last column', () => {
    const buf = makeXlsx([
      {
        name: 'BOQ',
        rows: [
          ['S.No', 'Description', 'Unit', 'Financial Details', '', '', ''],
          ['', '', '', 'Quantity', '', 'Pricing', ''],
          ['', '', '', 'Tender Qty', 'Executed Qty', 'Unit Rate', 'Amount'],
          [1, 'Excavation', 'cum', 200, 50, 250, 50000],
          [2, 'Concrete M25', 'cum', 20, 5, 8000, 160000],
        ],
        merges: ['A1:A3', 'B1:B3', 'C1:C3', 'D1:G1', 'D2:E2', 'F2:G2'],
      },
    ]);
    const a = runAnalysisPipeline(scanWorkbook(buf, 'ThreeLevel.xlsx'), ProjectType.BUILDINGS);
    expect(a.validation.items).toHaveLength(2);
    expect(a.validation.summary.totalContractPlannedAmount).toBe(210000);
  });

  it('keeps "Total station..." descriptions, skips Tamil totals & signature footers', () => {
    const buf = makeXlsx([
      {
        name: 'BOQ',
        rows: [
          ['Item Code', 'Description', 'Unit', 'Qty', 'Rate', 'Amount'],
          ['TS-1', 'Total station topographic survey', 'ls', 1, 85000, 85000],
          ['TS-2', 'RCC culvert work', 'cum', 10, 8000, 80000],
          ['', 'மொத்தம்', '', '', '', 165000],
          ['Say Rupees One Lakh Sixty Five Thousand Only'],
          ['Prepared by: JE', '', 'Checked by: AE'],
          ['Page 1 of 2'],
        ],
      },
    ]);
    const a = runAnalysisPipeline(scanWorkbook(buf, 'Footers.xlsx'), ProjectType.ROADS);
    expect(a.validation.items).toHaveLength(2);
    expect(a.validation.summary.totalContractPlannedAmount).toBe(165000);
  });

  it('parses Indian Rs./-, embedded units in qty/rate, and Unicode/dotted units', () => {
    const buf = makeXlsx([
      {
        name: 'BOQ',
        rows: [
          ['Item Code', 'Description', 'U/M', 'Qty [cum]', 'Rate [INR]', 'Amount [Rs.]'],
          ['U1', 'Concrete', 'm³', '10 cum', 'Rs. 5,000 per cum', 'Rs. 50,000/-'],
          ['U2', 'Plaster', 'm²', '100', 'INR 300/sqm', 'INR 30,000/-'],
          ['U3', 'Pipe', 'r. mtr.', '50', '1,000/-', '50,000/-'],
          ['U4', 'Valves', 'EA', '5', '2,000', '10,000'],
        ],
      },
    ]);
    const a = runAnalysisPipeline(scanWorkbook(buf, 'UnitsCurr.xlsx'), ProjectType.WATER_SUPPLY);
    expect(a.validation.items.map((i) => i.unit)).toEqual(['cum', 'sqm', 'rmt', 'nos']);
    expect(a.validation.summary.totalContractPlannedAmount).toBe(140000);
  });

  it('avoids rate/amount/qty/IS-Code traps and excludes Rate Analysis sheets', () => {
    const buf = makeXlsx([
      {
        name: 'BOQ',
        rows: [
          [
            'Item Code',
            'IS Code',
            'Description',
            'Unit',
            'Qty as per Drawing',
            'BOQ Qty',
            'GST Rate',
            'Dept Rate',
            'Vendor Rate',
            'Budget Rate',
            'Quoted Rate',
            'Amount (Incl. GST)',
            'Amount (Excl. GST)',
          ],
          ['T-1', 'IS-456', 'RCC M25', 'cum', 12, 10, 18, 9200, 8800, 8700, 9000, 106200, 90000],
        ],
      },
      {
        name: 'Rate Analysis',
        rows: [
          ['Description', 'Unit', 'Qty', 'Lead', 'Wastage', 'Overheads', 'Contractor Profit', 'Rate', 'Amount'],
          ['Cement', 'bag', 8, 12, 0.02, 0.1, 0.1, 400, 3200],
        ],
      },
    ]);
    const a = runAnalysisPipeline(scanWorkbook(buf, 'Traps.xlsx'), ProjectType.BUILDINGS);
    expect(a.classifications.find((c) => c.sheetName === 'Rate Analysis')?.category).toBe('RATE_ANALYSIS');
    expect(a.validation.summary.totalContractPlannedAmount).toBe(90000);
    expect(a.customFields.some((f) => f.fieldKey === 'is_code')).toBe(true);
  });

  it('scopes banners per table when Main BOQ and Extra Non-BOQ share one sheet', () => {
    const buf = makeXlsx([
      {
        name: 'Combined',
        rows: [
          ['Item Code', 'Description', 'Unit', 'Qty', 'Rate', 'Amount'],
          ['M-1', 'Main excavation', 'cum', 100, 200, 20000],
          [],
          [],
          ['EXTRA / NON-BOQ ITEMS'],
          ['Item Code', 'Description', 'Unit', 'Qty', 'Rate', 'Amount'],
          ['E-1', 'Extra dewatering', 'hr', 10, 1000, 10000],
        ],
      },
    ]);
    const a = runAnalysisPipeline(scanWorkbook(buf, 'StackedSameSheet.xlsx'), ProjectType.ROADS);
    expect(a.validation.summary.totalContractPlannedAmount).toBe(20000);
    expect(a.validation.summary.totalNonBoqAmount).toBe(10000);
  });
});
