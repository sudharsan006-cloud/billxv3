import fs from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { scanWorkbook } from '../modules/boq/engine/workbookScanner';
import { classifyWorkbookTables } from '../modules/boq/engine/sheetClassifier';
import { mapTableColumns } from '../modules/boq/engine/columnMapper';
import { detectSheetRelationships } from '../modules/boq/engine/relationshipEngine';
import { TableColumnMapping } from '../modules/boq/engine/types';

const V2_LEGACY_DIR = path.resolve(__dirname, '../../../migration/v2_legacy');

function analyze(buf: Buffer, name: string) {
  const scan = scanWorkbook(buf, name);
  const classes = classifyWorkbookTables(scan);
  const mappings = new Map<string, TableColumnMapping>();
  for (const ws of scan.worksheets) {
    for (const t of ws.tables) {
      mappings.set(t.tableId, mapTableColumns(t, { requireBoqFields: false }));
    }
  }
  const rels = detectSheetRelationships(scan, classes, mappings);
  return { scan, classes, mappings, rels };
}

describe('Universal BOQ Engine 5 — Multi-Sheet Relationship Engine', () => {
  it('links measurement tabs "10"/"20" via banner item references and isolates Abstract & Non BOQ in Standard_RA_Bill_Template.xlsx', () => {
    const buf = fs.readFileSync(path.join(V2_LEGACY_DIR, 'Standard_RA_Bill_Template.xlsx'));
    const { rels } = analyze(buf, 'Standard_RA_Bill_Template.xlsx');

    const abs = rels.find((r) => r.sourceSheet === 'Abstract');
    expect(abs?.type).toBe('BOQ_TO_ABSTRACT');

    const m10 = rels.find((r) => r.sourceSheet === '10');
    expect(m10?.type).toBe('BOQ_TO_MEASUREMENT');
    expect(m10?.matchKey).toBe('BANNER_ITEM_REF');
    expect(m10?.sampleMatches[0]?.targetItemCode).toBe('1001');
    expect(m10?.status).toBe('SUGGESTED');

    const m20 = rels.find((r) => r.sourceSheet === '20');
    expect(m20?.sampleMatches[0]?.targetItemCode).toBe('1002');

    const nonBoq = rels.find((r) => r.sourceSheet === 'Non BOQ');
    expect(nonBoq?.type).toBe('BOQ_TO_EXTRA_ITEMS');
    expect(nonBoq?.status).toBe('SUGGESTED');
  });

  it('links Schedule tab by item code in Avengers_RABill_1.xlsx', () => {
    const buf = fs.readFileSync(path.join(V2_LEGACY_DIR, 'backend_test_data/Avengers_RABill_1.xlsx'));
    const { rels } = analyze(buf, 'Avengers_RABill_1.xlsx');
    const sched = rels.find((r) => r.sourceSheet === 'Schedule');
    expect(sched?.type).toBe('BOQ_TO_SCHEDULE');
    expect(sched?.matchedCount).toBeGreaterThanOrEqual(1);
    expect(sched?.unmatchedCount).toBe(0);
  });

  it('flags missing banner references cleanly as AMBIGUOUS instead of silently merging', () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ['Item Code', 'Description', 'Unit', 'Qty', 'Rate'],
        ['A-1', 'Excavation', 'cum', 100, 260],
      ]),
      'BOQ'
    );
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ['Item GHOST-999: Orphan Measurement Sheet'],
        ['S.No', 'Nos', 'Length', 'Breadth', 'Depth', 'Quantity'],
        [1, 1, 10, 5, 2, 100],
      ]),
      'MB_Orphan'
    );
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    const { rels } = analyze(buf, 'OrphanMB.xlsx');
    const mb = rels.find((r) => r.sourceSheet === 'MB_Orphan');
    expect(mb?.type).toBe('BOQ_TO_MEASUREMENT');
    expect(mb?.status).toBe('AMBIGUOUS');
    expect(mb?.unmatchedSamples).toEqual(['GHOST-999']);
  });
});
