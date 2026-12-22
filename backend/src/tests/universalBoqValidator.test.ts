import fs from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { ProjectType } from '@prisma/client';
import { scanWorkbook } from '../modules/boq/engine/workbookScanner';
import { classifyWorkbookTables } from '../modules/boq/engine/sheetClassifier';
import { mapTableColumns } from '../modules/boq/engine/columnMapper';
import { detectCustomFieldCandidates } from '../modules/boq/engine/dynamicFieldRegistry';
import { detectSheetRelationships } from '../modules/boq/engine/relationshipEngine';
import { validateWorkbookImport, parseRegionalNumber } from '../modules/boq/engine/boqValidator';
import { inspectBoqColumns } from '../modules/boq/boqParser';
import { TableColumnMapping } from '../modules/boq/engine/types';

const SAMPLE_DIR = path.resolve(__dirname, '../../../sample_data');
const V2_LEGACY_DIR = path.resolve(__dirname, '../../../migration/v2_legacy');

function runFullPipeline(buf: Buffer, name: string, projectType: ProjectType) {
  const scan = scanWorkbook(buf, name);
  const classifications = classifyWorkbookTables(scan);
  const mappings = new Map<string, TableColumnMapping>();
  const customFields = [];
  for (const ws of scan.worksheets) {
    for (const t of ws.tables) {
      const cls = classifications.find((c) => c.tableId === t.tableId);
      const mp = mapTableColumns(t, { requireBoqFields: Boolean(cls?.includeAsBoqItems) });
      mappings.set(t.tableId, mp);
      if (cls?.includeAsBoqItems) {
        customFields.push(...detectCustomFieldCandidates(ws, t, mp));
      }
    }
  }
  const relationships = detectSheetRelationships(scan, classifications, mappings);
  const validation = validateWorkbookImport({
    scan,
    classifications,
    mappings,
    customFields,
    relationships,
    projectType,
  });
  return { scan, classifications, mappings, customFields, relationships, validation };
}

describe('Universal BOQ Engine 6 — Structural, Unit & Financial Validator', () => {
  it('parses regional Indian currency formatting safely', () => {
    expect(parseRegionalNumber('₹ 1,25,000.50')).toEqual({ value: 125000.5, valid: true, original: '₹ 1,25,000.50' });
    expect(parseRegionalNumber('INR 50,000')).toEqual({ value: 50000, valid: true, original: 'INR 50,000' });
    expect(parseRegionalNumber('(2,500)')).toEqual({ value: -2500, valid: true, original: '(2,500)' });
    expect(parseRegionalNumber('1.250,50')).toEqual({ value: 1250.5, valid: true, original: '1.250,50' });
    expect(parseRegionalNumber('200,00')).toEqual({ value: 200, valid: true, original: '200,00' });
    expect(parseRegionalNumber('250.100,00')).toEqual({ value: 250100, valid: true, original: '250.100,00' });
    expect(parseRegionalNumber('ABC').valid).toBe(false);
  });

  it('validates commercial pricing types, dimension mismatches, cross-section duplicate disambiguation, and subtotals', () => {
    const wb = XLSX.utils.book_new();
    const aoa = [
      ['Section', 'Item Code', 'Description', 'Unit', 'Quantity', 'Rate', 'Amount'],
      ['Sec A', 'C-01', '[DSR-16.1] Clearing and grubbing', 'cum', 100, 45, 5000], // DSR-16.1 is sqm -> DIMENSION_MISMATCH + MATH_MISMATCH
      ['Sec B', 'C-01', 'Other — Lump sum mobilization', 'ls', 1, 0, 250000], // cross-section repeat -> disambiguated + LUMP_SUM keeps 250000!
      ['Sec B', 'C-01', 'Other — Duplicate inside same section', 'nos', 2, 100, 200], // same section dup -> INVALID
      ['Sub Total', '', '', '', '', '', 255200], // skipped!
      ['Sec C', 'C-02', 'Negative test', 'nos', -5, 100, -500], // NEGATIVE_VALUE
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'BOQ');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    const { validation } = runFullPipeline(buf, 'ValidationEdge.xlsx', ProjectType.ROADS);
    expect(validation.summary.skippedSubtotals).toBe(1);
    expect(validation.items).toHaveLength(4);

    const row1 = validation.items[0];
    expect(row1.issues.some((i) => i.code === 'DIMENSION_MISMATCH')).toBe(true);
    expect(row1.issues.some((i) => i.code === 'MATH_MISMATCH')).toBe(true);
    expect(row1.suppliedAmount).toBe(5000);
    expect(row1.calculatedAmount).toBe(4500);
    expect(row1.plannedAmount).toBe(4500);

    const row2 = validation.items[1];
    expect(row2.pricingType).toBe('LUMP_SUM');
    expect(row2.plannedAmount).toBe(250000); // NOT overwritten by 1 * 0 = 0!
    expect(row2.externalItemCode).toBe('C-01');
    expect(row2.itemCode).not.toBe('C-01');
    expect(row2.issues.some((i) => i.code === 'DUPLICATE_ITEM_DISAMBIGUATED')).toBe(true);

    const row3 = validation.items[2];
    expect(row3.validationStatus).toBe('INVALID');
    expect(row3.issues.some((i) => i.code === 'DUPLICATE_ITEM_CODE')).toBe(true);

    const row4 = validation.items[3];
    expect(row4.issues.some((i) => i.code === 'NEGATIVE_VALUE')).toBe(true);
    expect(validation.summary.hasBlockingErrors).toBe(true);
  });

  it('keeps Standard_RA_Bill_Template BOQ items and Non BOQ extra items strictly separated and extracts Schedule tab', () => {
    const v2Buf = fs.readFileSync(path.join(V2_LEGACY_DIR, 'Standard_RA_Bill_Template.xlsx'));
    const { validation } = runFullPipeline(v2Buf, 'Standard_RA_Bill_Template.xlsx', ProjectType.ROADS);
    const contractItems = validation.items.filter((i) => !i.isNonBoq);
    const extraItems = validation.items.filter((i) => i.isNonBoq);
    expect(contractItems.length).toBe(2);
    expect(extraItems.length).toBe(1);
    expect(extraItems[0].description).toContain('Extra Earthwork');
    expect(validation.summary.totalContractPlannedAmount).toBe(100000);
    expect(validation.summary.totalNonBoqAmount).toBe(7500);

    const avBuf = fs.readFileSync(path.join(V2_LEGACY_DIR, 'backend_test_data/Avengers_RABill_1.xlsx'));
    const av = runFullPipeline(avBuf, 'Avengers_RABill_1.xlsx', ProjectType.BUILDINGS);
    expect(av.validation.schedules.length).toBeGreaterThanOrEqual(3);
  });

  it('upgrades backward-compatible inspectBoqColumns to recognize Tariff, Cost & BOQ Ref', () => {
    const customBuf = fs.readFileSync(path.join(SAMPLE_DIR, 'Sample_BOQ_Custom_Columns.xlsx'));
    const insp = inspectBoqColumns(customBuf);
    expect(insp.suggestedMapping.rateCol).toBe(0); // Tariff
    expect(insp.suggestedMapping.amountCol).toBe(6); // Cost
  });
});
