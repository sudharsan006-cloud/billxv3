import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { scanWorkbook } from '../modules/boq/engine/workbookScanner';
import { mapTableColumns } from '../modules/boq/engine/columnMapper';
import {
  detectCustomFieldCandidates,
  isSafeToSumCustomField,
  parseCustomAttributeValue,
} from '../modules/boq/engine/dynamicFieldRegistry';

describe('Universal BOQ Engine 4 — Dynamic Field Registry', () => {
  it('detects typed custom fields, infers safe analytics modes, preserves raw values, and flags invalid entries', () => {
    const wb = XLSX.utils.book_new();
    const aoa = [
      ['Item Code', 'Description', 'Unit', 'Qty', 'Rate', 'Pier Number', 'Concrete Grade', 'Drawing Ref', 'Target Date', 'Duplicate Col', 'Duplicate Col'],
      ['B-01', 'Pile cap', 'cum', 100, 9600, 'P-01', 'M35', 'DWG-101', '2026-07-01', 10, 20],
      ['B-02', 'Pier shaft', 'cum', 80, 9800, 'P-02', 'M40', 'DWG-102', 'not-a-date', '', 25],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'BOQ');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    const scan = scanWorkbook(buf, 'CustomFields.xlsx');
    const ws = scan.worksheets[0];
    const table = ws.tables[0];
    const mapping = mapTableColumns(table);
    const fields = detectCustomFieldCandidates(ws, table, mapping);

    const bySource = new Map(fields.map((f) => [f.sourceColumn, f]));
    expect(bySource.get('Pier Number')?.category).toBe('LOCATION');
    expect(bySource.get('Pier Number')?.allowedAnalytics).toBe('GROUP_BY');

    expect(bySource.get('Concrete Grade')?.category).toBe('SPECIFICATION');
    expect(bySource.get('Concrete Grade')?.allowedAnalytics).toBe('GROUP_BY');

    expect(bySource.get('Drawing Ref')?.category).toBe('REFERENCE');
    expect(bySource.get('Drawing Ref')?.allowedAnalytics).toBe('FILTER');

    // Duplicate column headers are disambiguated cleanly
    const dupKeys = fields.filter((f) => f.sourceColumn === 'Duplicate Col').map((f) => f.fieldKey);
    expect(dupKeys).toEqual(['duplicate_col', 'duplicate_col_2']);
    expect(bySource.get('Duplicate Col')?.allowedAnalytics).toBe('NONE');

    // Typed parser keeps raw values and catches conflicting types
    const parsedDate = parseCustomAttributeValue('15/08/2026', 'DATE');
    expect(parsedDate.valid).toBe(true);
    expect(parsedDate.typed).toBe('2026-08-15');
    expect(parsedDate.raw).toBe('15/08/2026');

    const badDate = parseCustomAttributeValue('not-a-date', 'DATE');
    expect(badDate.valid).toBe(false);
    expect(badDate.raw).toBe('not-a-date');

    const badInt = parseCustomAttributeValue('12.5', 'INTEGER');
    expect(badInt.valid).toBe(false);

    const parenNeg = parseCustomAttributeValue('(1,250.75)', 'NUMBER');
    expect(parenNeg.valid).toBe(true);
    expect(parenNeg.typed).toBe(-1250.75);

    // Safe summation check
    expect(isSafeToSumCustomField('GROUP_BY', ['cum']).safe).toBe(false);
    expect(isSafeToSumCustomField('SUM_SAME_UNIT', ['cum', 'sqm']).safe).toBe(false);
    expect(isSafeToSumCustomField('SUM_SAME_UNIT', ['cum', 'cum']).safe).toBe(true);
  });
});
