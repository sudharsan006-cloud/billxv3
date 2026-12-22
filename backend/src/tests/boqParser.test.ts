import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { ProjectType } from '@prisma/client';
import { generateProjectBoqTemplate } from '../modules/boq/boqTemplates';
import { inspectBoqColumns, parseBoqWorkbook } from '../modules/boq/boqParser';

describe('BOQ Templates & Non-Guessing Excel Parser', () => {
  it('generates valid 6-column BOQ templates for all 6 required civil project types and round-trip parses ROADS cleanly', async () => {
    const types: ProjectType[] = [
      ProjectType.ROADS,
      ProjectType.BUILDINGS,
      ProjectType.BRIDGES,
      ProjectType.CULVERTS_DRAINAGE,
      ProjectType.IRRIGATION_CANAL,
      ProjectType.WATER_SUPPLY,
    ];

    for (const t of types) {
      const buf = await generateProjectBoqTemplate(t);
      const parsed = parseBoqWorkbook(buf, t);
      expect(parsed.items.length).toBeGreaterThanOrEqual(3);
      expect(parsed.hasBlockingErrors).toBe(false);
    }
  });

  it('flags ambiguous units, unmatched catalog descriptions, and math mismatches instead of silently guessing', () => {
    const wb = XLSX.utils.book_new();
    const aoa = [
      ['Item No', 'Description', 'Unit', 'Quantity', 'Rate', 'Amount'],
      [1, '[DSR-16.1] Clearing and grubbing road land', 'm3', 100, 50, 9999], // math mismatch, valid synonym m3 -> cum
      [2, 'Completely unknown specialty item XYZ', 'weird_unit', 10, 200, 2000], // ambiguous unit + unmatched catalog
      [3, 'Other — Temporary site shed', 'Other', 1, 50000, 50000], // explicit Other unit triggers ambiguity review
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'BOQ');
    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    const parsed = parseBoqWorkbook(buffer, ProjectType.ROADS);
    expect(parsed.items).toHaveLength(3);
    expect(parsed.items[0].unit).toBe('cum');
    expect(parsed.items[0].plannedAmount).toBe(5000); // uses computed Qty * Rate
    expect(parsed.items[0].issues.some((i) => i.code === 'MATH_MISMATCH')).toBe(true);

    expect(parsed.hasAmbiguities).toBe(true);
    expect(parsed.items[1].catalogMatchStatus).toBe('UNMATCHED');
    expect(parsed.items[1].issues.some((i) => i.code === 'AMBIGUOUS_UNIT')).toBe(true);
    expect(parsed.items[1].issues.some((i) => i.code === 'UNMATCHED_CATALOG')).toBe(true);

    expect(parsed.items[2].catalogMatchStatus).toBe('CUSTOM_OTHER');
    expect(parsed.items[2].issues.some((i) => i.code === 'AMBIGUOUS_UNIT')).toBe(true);
  });

  it('rejects malformed sheets missing required BOQ columns', () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Random', 'Sheet'], [1, 2]]), 'Sheet1');
    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    expect(() => parseBoqWorkbook(buffer, ProjectType.ROADS)).toThrow(/Malformed BOQ sheet/);
  });

  it('flags invalid numeric cells and duplicate item codes as blocking errors', () => {
    const wb = XLSX.utils.book_new();
    const aoa = [
      ['Item No', 'Description', 'Unit', 'Quantity', 'Rate', 'Amount'],
      [1, '[DSR-16.1] Clearing work', 'sqm', 'not-a-number', 50, 0],
      [1, '[DSR-16.2] Duplicate row', 'cum', 10, 100, 1000],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'BOQ');
    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    const parsed = parseBoqWorkbook(buffer, ProjectType.ROADS);
    expect(parsed.hasBlockingErrors).toBe(true);
    expect(parsed.issues.some((i) => i.code === 'INVALID_NUMERIC')).toBe(true);
  });

  it('handles unpriced NIC GePNIC .xls tenders with numbering row, section headings, and footers', () => {
    const wb = XLSX.utils.book_new();
    const aoa = [
      ['Item Rate BoQ'],
      ['Sl.\nNo.', 'Item Description', 'Item Code / Make', 'Quantity', 'Units', 'Estimated Rate Rs. P', 'BASIC RATE In Figures To be entered by the Bidder Rs. P', 'TOTAL AMOUNT Without Taxes in Rs. P'],
      [1, 2, 3, 4, 5, 6, 7, 8],
      ['1', 'PAINTING'],
      ['1.01', 'Primer and emulsion paint', '', 100, 'Sqm', '', '', 0],
      ['2', 'Switchboard fixing', '', 2, 'Each', '', '', 0],
      ['Total in Figures', '', '', '', '', '', '', 0],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'BoQ1');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Please Enable Macros']]), 'Macros');
    wb.Workbook = { Sheets: [{ name: 'BoQ1', Hidden: 2 }, { name: 'Macros', Hidden: 0 }] };
    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xls' }) as Buffer;

    const insp = inspectBoqColumns(buffer);
    expect(insp.selectedSheet).toBe('BoQ1');
    expect(insp.suggestedMapping.rateCol).toBe(6);
    expect(insp.suggestedMapping.amountCol).toBe(7);
    expect(insp.sampleRows[0]?.[0]).toBe('1'); // skips column-index row 1..8

    const parsed = parseBoqWorkbook(buffer, ProjectType.BUILDINGS);
    expect(parsed.hasBlockingErrors).toBe(false);
    expect(parsed.items).toHaveLength(2);
    expect(parsed.items.every((i) => Number.isInteger(i.itemNo))).toBe(true);
    expect(parsed.items[0].sectionName).toBe('PAINTING');
    expect(parsed.items[0].issues.some((x) => x.code === 'UNPRICED_TENDER_ITEM')).toBe(true);
  });
});
