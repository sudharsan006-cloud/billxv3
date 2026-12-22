import fs from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { scanWorkbook } from '../modules/boq/engine/workbookScanner';
import { classifyWorkbookTables } from '../modules/boq/engine/sheetClassifier';
import { mapTableColumns } from '../modules/boq/engine/columnMapper';

const SAMPLE_DIR = path.resolve(__dirname, '../../../sample_data');
const V2_LEGACY_DIR = path.resolve(__dirname, '../../../migration/v2_legacy');

describe('Universal BOQ Engine 2 — Worksheet Classification & Column Recognition', () => {
  it('classifies real multi-sheet legacy V2 RA Bill template accurately', () => {
    const buf = fs.readFileSync(path.join(V2_LEGACY_DIR, 'Standard_RA_Bill_Template.xlsx'));
    const scan = scanWorkbook(buf, 'Standard_RA_Bill_Template.xlsx');
    const classes = classifyWorkbookTables(scan);
    const bySheet = new Map(classes.map((c) => [c.sheetName, c]));

    expect(bySheet.get('Abstract')?.category).toBe('FINANCIAL_ABSTRACT');
    expect(bySheet.get('Abstract')?.includeAsBoqItems).toBe(false);

    expect(bySheet.get('BOQ')?.category).toBe('MAIN_BOQ');
    expect(bySheet.get('BOQ')?.includeAsBoqItems).toBe(true);

    expect(bySheet.get('10')?.category).toBe('MEASUREMENT_DETAILS');
    expect(bySheet.get('10')?.includeAsBoqItems).toBe(false);

    expect(bySheet.get('20')?.category).toBe('MEASUREMENT_DETAILS');
    expect(bySheet.get('20')?.includeAsBoqItems).toBe(false);

    expect(bySheet.get('Non BOQ')?.category).toBe('EXTRA_NON_BOQ');
    expect(bySheet.get('Non BOQ')?.isNonBoq).toBe(true);
    expect(bySheet.get('Non BOQ')?.includeAsBoqItems).toBe(true);
  });

  it('keeps internal budget workbooks out of contractual BOQ import', () => {
    const buf = fs.readFileSync(path.join(V2_LEGACY_DIR, 'backend_test_data/Avengers_Budget.xlsx'));
    const scan = scanWorkbook(buf, 'Avengers_Budget.xlsx');
    const classes = classifyWorkbookTables(scan);
    for (const c of classes) {
      expect(c.includeAsBoqItems).toBe(false);
    }
    expect(classes.find((c) => c.sheetName === 'Budget')?.category).toBe('BUDGET_INTERNAL');
  });

  it('maps reordered custom repo headers (Tariff, Cost, BOQ Ref, Work Particular, UOM, Scope Qty, Unit Price, Line Total)', () => {
    const customBuf = fs.readFileSync(path.join(SAMPLE_DIR, 'Sample_BOQ_Custom_Columns.xlsx'));
    const customScan = scanWorkbook(customBuf, 'Sample_BOQ_Custom_Columns.xlsx');
    const customMap = mapTableColumns(customScan.worksheets[0].tables[0]);
    const getField = (h: string) => customMap.columns.find((c) => c.header === h)?.targetField;

    expect(getField('Tariff')).toBe('unitRate');
    expect(getField('UoM')).toBe('unit');
    expect(getField('Work Particular')).toBe('description');
    expect(getField('Scope Group')).toBe('section');
    expect(getField('Est Qty')).toBe('contractQuantity');
    expect(getField('Code')).toBe('itemCode');
    expect(getField('Cost')).toBe('suppliedAmount');
    expect(customMap.hasConflicts).toBe(false);
    expect(customMap.missingRequiredFields).toEqual([]);

    const reorderedBuf = fs.readFileSync(path.join(SAMPLE_DIR, 'Test_BOQ_Custom_Reordered_Buildings.xlsx'));
    const reorderedScan = scanWorkbook(reorderedBuf, 'Test_BOQ_Custom_Reordered_Buildings.xlsx');
    const reorderedMap = mapTableColumns(reorderedScan.worksheets[0].tables[0]);
    const getR = (h: string) => reorderedMap.columns.find((c) => c.header === h)?.targetField;

    expect(getR('S.No')).toBe('itemNo');
    expect(getR('Category')).toBe('section');
    expect(getR('BOQ Ref')).toBe('itemCode');
    expect(getR('Work Item')).toBe('description');
    expect(getR('UOM')).toBe('unit');
    expect(getR('Scope Qty')).toBe('contractQuantity');
    expect(getR('Unit Price')).toBe('unitRate');
    expect(getR('Line Total')).toBe('suppliedAmount');
  });

  it('strictly separates Contract Qty vs Previous/Current/Cumulative Qty, preserves unknown columns, and flags conflicts', () => {
    const wb = XLSX.utils.book_new();
    const aoa = [
      ['Item Code', 'Description', 'Unit', 'Planned Qty', 'Qty Upto Prev', 'Qty This Bill', 'Qty Upto Date', 'Rate', 'Unit Price', 'Pier Number', 'Concrete Grade'],
      ['B-01', 'Pile cap concreting', 'cum', 100, 20, 30, 50, 9600, 9600, 'P-04', 'M35'],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'BOQ');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    const scan = scanWorkbook(buf, 'MultiQtyConflict.xlsx');
    const mapping = mapTableColumns(scan.worksheets[0].tables[0]);
    const byHeader = new Map(mapping.columns.map((c) => [c.header, c]));

    expect(byHeader.get('Planned Qty')?.targetField).toBe('contractQuantity');
    expect(byHeader.get('Qty Upto Prev')?.targetField).toBe('previousQuantity');
    expect(byHeader.get('Qty This Bill')?.targetField).toBe('currentQuantity');
    expect(byHeader.get('Qty Upto Date')?.targetField).toBe('cumulativeQuantity');

    // Rate AND Unit Price both map to unitRate -> CONFLICT!
    expect(mapping.hasConflicts).toBe(true);
    expect(byHeader.get('Rate')?.status).toBe('CONFLICT');
    expect(byHeader.get('Unit Price')?.status).toBe('CONFLICT');

    // Unknown contractor-specific fields MUST stay UNKNOWN (never dropped or guessed)
    expect(byHeader.get('Pier Number')?.status).toBe('UNKNOWN');
    expect(byHeader.get('Pier Number')?.targetField).toBeNull();
    expect(byHeader.get('Concrete Grade')?.status).toBe('UNKNOWN');
    expect(byHeader.get('Concrete Grade')?.targetField).toBeNull();
  });

  it('supports manual override to resolve conflicts', () => {
    const wb = XLSX.utils.book_new();
    const aoa = [
      ['Description', 'Unit', 'Qty', 'Rate', 'Unit Price'],
      ['RCC Slab', 'cum', 50, 8400, 8600],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'BOQ');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    const scan = scanWorkbook(buf, 'ConflictResolve.xlsx');

    const resolved = mapTableColumns(scan.worksheets[0].tables[0], {
      overrides: [{ colIndex: 4, targetField: null }],
    });
    expect(resolved.hasConflicts).toBe(false);
    expect(resolved.columns[3].targetField).toBe('unitRate');
    expect(resolved.columns[4].targetField).toBeNull();
    expect(resolved.missingRequiredFields).toEqual([]);
  });

  it('handles WBS Code in real BOQs, Tamil headers, abbreviated headers, and keeps structural dims custom', () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ['WBS Code', 'BOQ Code', 'Description', 'Unit', 'Qty', 'Unit Rate', 'Amount', 'Span Length', 'Pier Height', 'Slab Thickness'],
        ['W-1.1', 'B-01', 'Pier concrete', 'cum', 50, 9000, 450000, 24.5, 8.2, 0.45],
      ]),
      'BOQ_WBS'
    );
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ['வ.எண்', 'பணி விவரம்', 'அலகு', 'அளவு', 'விகிதம்', 'தொகை'],
        [1, 'மண் தோண்டும் பணி', 'cum', 100, 260, 26000],
      ]),
      'BOQ_TA'
    );
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ['#', 'Code', 'Part.', 'MU', 'Est. Q', 'R (Rs.)', 'Amt.'],
        [1, 'AB-1', 'Excavation in hard soil', 'cum', 100, 320, 32000],
      ]),
      'BOQ_ABBR'
    );
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    const scan = scanWorkbook(buf, 'HardCases.xlsx');
    const classes = classifyWorkbookTables(scan);

    expect(classes.find((c) => c.sheetName === 'BOQ_WBS')?.category).toBe('MAIN_BOQ');
    expect(classes.find((c) => c.sheetName === 'BOQ_TA')?.category).toBe('BOQ_CONTINUATION');
    expect(classes.find((c) => c.sheetName === 'BOQ_ABBR')?.category).toBe('BOQ_CONTINUATION');

    const wbsMap = mapTableColumns(scan.worksheets[0].tables[0]);
    expect(wbsMap.columns.find((c) => c.header === 'BOQ Code')?.targetField).toBe('itemCode');
    expect(wbsMap.columns.find((c) => c.header === 'Span Length')?.targetField).toBeNull();
    expect(wbsMap.columns.find((c) => c.header === 'Pier Height')?.targetField).toBeNull();
    expect(wbsMap.columns.find((c) => c.header === 'Slab Thickness')?.targetField).toBeNull();

    const abbrMap = mapTableColumns(scan.worksheets[2].tables[0]);
    expect(abbrMap.columns.find((c) => c.header === '#')?.targetField).toBe('itemNo');
    expect(abbrMap.columns.find((c) => c.header === 'Part.')?.targetField).toBe('description');
    expect(abbrMap.columns.find((c) => c.header === 'MU')?.targetField).toBe('unit');
    expect(abbrMap.columns.find((c) => c.header === 'Est. Q')?.targetField).toBe('contractQuantity');
    expect(abbrMap.columns.find((c) => c.header === 'R (Rs.)')?.targetField).toBe('unitRate');
    expect(abbrMap.columns.find((c) => c.header === 'Amt.')?.targetField).toBe('suppliedAmount');
  });
});
