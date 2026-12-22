import fs from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import {
  detectAndValidateWorkbookFormat,
  scanWorkbook,
} from '../modules/boq/engine/workbookScanner';

const SAMPLE_DIR = path.resolve(__dirname, '../../../sample_data');
const V2_LEGACY_DIR = path.resolve(__dirname, '../../../migration/v2_legacy');

describe('Universal BOQ Engine 1 — Workbook Scanner', () => {
  it('scans all worksheets, merges, banners, and formulas across real repo fixtures', () => {
    const nh45Buf = fs.readFileSync(path.join(SAMPLE_DIR, 'Sample_BOQ_NH45_Roads.xlsx'));
    const nh45 = scanWorkbook(nh45Buf, 'Sample_BOQ_NH45_Roads.xlsx');
    expect(nh45.format).toBe('xlsx');
    expect(nh45.sheetCount).toBe(2);
    expect(nh45.worksheets.map((w) => w.sheetName)).toEqual(['BOQ', 'IS1200_Units']);
    expect(nh45.fileHashSha256).toMatch(/^[a-f0-9]{64}$/);
    const boqSheet = nh45.worksheets[0];
    expect(boqSheet.merges.length).toBeGreaterThan(0);
    expect(boqSheet.formulaCount).toBeGreaterThan(0);
    expect(boqSheet.tables.length).toBeGreaterThanOrEqual(1);
    expect(boqSheet.tables[0].headerRowNumber).toBe(4);
    expect(boqSheet.tables[0].headers).toEqual(['Item No', 'Description', 'Unit', 'Quantity', 'Rate', 'Amount']);

    // Multi-sheet legacy V2 template with measurement tabs "10", "20", and "Non BOQ"
    const v2Buf = fs.readFileSync(path.join(V2_LEGACY_DIR, 'Standard_RA_Bill_Template.xlsx'));
    const v2 = scanWorkbook(v2Buf, 'Standard_RA_Bill_Template.xlsx');
    expect(v2.worksheets.map((w) => w.sheetName)).toEqual(['Abstract', 'BOQ', '10', '20', 'Non BOQ']);
    const tab10 = v2.worksheets.find((w) => w.sheetName === '10')!;
    expect(tab10.tables.length).toBe(1);
    expect(tab10.tables[0].bannerContext.some((b) => b.includes('1001'))).toBe(true);
    expect(tab10.tables[0].headerRowNumber).toBeGreaterThan(1);

    // Reordered custom header on row 3
    const reorderedBuf = fs.readFileSync(path.join(SAMPLE_DIR, 'Test_BOQ_Custom_Reordered_Buildings.xlsx'));
    const reordered = scanWorkbook(reorderedBuf, 'Test_BOQ_Custom_Reordered_Buildings.xlsx');
    expect(reordered.worksheets[0].tables[0].headerRowNumber).toBe(3);
    expect(reordered.worksheets[0].tables[0].headers).toEqual([
      'S.No',
      'Category',
      'BOQ Ref',
      'Work Item',
      'UOM',
      'Scope Qty',
      'Unit Price',
      'Line Total',
    ]);
  });

  it('detects multiple tables per sheet, repeated headers, subtotal rows, and empty sheets', () => {
    const wb = XLSX.utils.book_new();
    const multiAoa = [
      ['PROJECT ESTIMATE'],
      ['Item No', 'Description', 'Unit', 'Quantity', 'Rate', 'Amount'],
      [1, 'Excavation in soil', 'cum', 100, 260, 26000],
      ['Item No', 'Description', 'Unit', 'Quantity', 'Rate', 'Amount'], // repeated header
      [2, 'GSB laying', 'cum', 50, 1850, 92500],
      ['Sub Total', '', '', '', '', 118500],
      [],
      [],
      ['Material Code', 'Material Name', 'UOM', 'Est Qty', 'Unit Rate'], // second distinct table
      ['CEM-53', 'OPC 53 Cement', 'bag', 500, 400],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(multiAoa), 'Combined');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([]), 'EmptySheet');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    const scan = scanWorkbook(buf, 'MultiTable.xlsx');
    const combined = scan.worksheets[0];
    expect(combined.tables).toHaveLength(2);
    expect(combined.tables[0].repeatedHeaderRowNumbers).toEqual([4]);
    expect(combined.tables[0].subtotalRowNumbers).toEqual([6]);
    expect(combined.tables[1].headers[0]).toBe('Material Code');
    expect(combined.tables[1].dataRowCount).toBe(1);
    expect(scan.worksheets[1].isEmpty).toBe(true);
    expect(scan.warnings.some((w) => w.code === 'MULTIPLE_TABLES_DETECTED')).toBe(true);
    expect(scan.warnings.some((w) => w.code === 'EMPTY_WORKSHEET')).toBe(true);
  });

  it('flags formula errors and formulas lacking cached values without fabricating results', () => {
    const ws = XLSX.utils.aoa_to_sheet([
      ['Item No', 'Description', 'Unit', 'Quantity', 'Rate', 'Amount'],
      [1, 'RCC M25 concrete', 'cum', 10, 8400, 84000],
      [2, 'Broken formula row', 'cum', 5, 100, 0],
    ]);
    ws['F2'] = { t: 'n', f: 'D2*E2' }; // formula with NO cached value!
    ws['F3'] = { t: 'e', v: 0x17, w: '#REF!', f: 'D3*#REF!' }; // formula error
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'BOQ');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    const scan = scanWorkbook(buf, 'Formulas.xlsx');
    expect(scan.worksheets[0].missingCachedFormulaCells.length).toBeGreaterThanOrEqual(1);
    expect(scan.worksheets[0].formulaErrorCells.length).toBeGreaterThanOrEqual(1);
    expect(scan.warnings.some((w) => w.code === 'FORMULA_MISSING_CACHE')).toBe(true);
    expect(scan.warnings.some((w) => w.code === 'FORMULA_ERROR')).toBe(true);
  });

  it('supports CSV input and rejects macro-enabled, spoofed, and unsupported files', () => {
    const csv = Buffer.from(
      'Item No,Description,Unit,Quantity,Rate,Amount\n1,Excavation,cum,100,260,26000\n',
      'utf-8'
    );
    const csvScan = scanWorkbook(csv, 'contractor.csv');
    expect(csvScan.format).toBe('csv');
    expect(csvScan.worksheets[0].tables[0].dataRowCount).toBe(1);

    expect(() => detectAndValidateWorkbookFormat(csv, 'macro.xlsm')).toThrow(/Macro-enabled/i);
    expect(() => detectAndValidateWorkbookFormat(Buffer.from('not-a-zip'), 'fake.xlsx')).toThrow(
      /Invalid \.xlsx/i
    );
    expect(() => detectAndValidateWorkbookFormat(Buffer.from('plain'), 'doc.pdf')).toThrow(
      /Unsupported workbook format/i
    );
    expect(() => detectAndValidateWorkbookFormat(Buffer.alloc(0), 'empty.xlsx')).toThrow(/empty/i);
  });

  it('does not split BOQ tables on data rows containing UNIT_RATE, DSR codes, Earthwork, or text-formatted currency', () => {
    const wb = XLSX.utils.book_new();
    const aoa = [
      ['BOQ TITLE BANNER'],
      [],
      ['Sl. No', 'Section', 'BOQ Ref Code', 'DSR Code', 'Description of Work', 'UOM', 'Planned Qty', 'Unit Rate', 'Amount', 'Pricing Type'],
      [1, '1. Site Clearing & Earthwork', 'EW-01', 'DSR-16.1', 'Clearing and grubbing', 'sqm', 10000, 45, 450000, 'UNIT_RATE'],
      [2, '1. Site Clearing & Earthwork', 'EW-02', 'DSR-16.2', 'Earthwork in excavation in ordinary soil', 'cum', 5000, 260, 1300000, 'UNIT_RATE'],
      [3, '2. Pavement & Base', 'GSB-01', 'MORTH-401', 'Granular Sub-Base', 'cum', '2,000.00', '₹ 1,850.00', '₹ 37,00,000.00', 'UNIT_RATE'],
      [4, '3. Preliminaries', 'LS-01', 'REF-01', 'Item rate provisional scope work', 'ls', 'As per actuals', '-', '-', 'LUMP_SUM'],
      ['', '', '', '', 'TOTAL', '', '', '', 5450000, ''],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Main BOQ');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    const scan = scanWorkbook(buf, 'UnitRateDataRows.xlsx');
    const sheet = scan.worksheets[0];
    expect(sheet.tables).toHaveLength(1);
    expect(sheet.tables[0].headerRowNumber).toBe(3);
    expect(sheet.tables[0].dataRowCount).toBe(4);
    expect(sheet.tables[0].subtotalRowNumbers).toEqual([8]);
  });

  it('still splits genuinely stacked tables without blank rows (both directly stacked and after subtotals)', () => {
    const wb = XLSX.utils.book_new();
    const directStacked = [
      ['Item No', 'Description', 'Unit', 'Quantity', 'Rate', 'Amount'],
      [1, 'Excavation in ordinary soil', 'cum', 100, 260, 26000],
      ['Material Code', 'Material Name', 'UOM', 'Est Qty', 'Unit Rate', 'Remarks'],
      ['CEM-53', 'OPC 53 Cement', 'bag', 500, 400, 'Warehouse'],
    ];
    const subtotalStacked = [
      ['Item No', 'Description', 'Unit', 'Quantity', 'Rate', 'Amount'],
      [1, 'Excavation in ordinary soil', 'cum', 100, 260, 26000],
      ['Sub Total', '', '', '', '', 26000],
      ['Material Code', 'Material Name', 'UOM', 'Est Qty', 'Unit Rate', 'Phase 2026'],
      ['AGG-20', '20mm Blue Metal', 'cum', 200, 1150, 'Crusher'],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(directStacked), 'DirectStack');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(subtotalStacked), 'SubtotalStack');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    const scan = scanWorkbook(buf, 'Stacked.xlsx');
    expect(scan.worksheets[0].tables).toHaveLength(2);
    expect(scan.worksheets[0].tables[0].dataRowCount).toBe(1);
    expect(scan.worksheets[0].tables[1].headers[0]).toBe('Material Code');
    expect(scan.worksheets[1].tables).toHaveLength(2);
    expect(scan.worksheets[1].tables[0].subtotalRowNumbers).toEqual([3]);
    expect(scan.worksheets[1].tables[1].headers[0]).toBe('Material Code');
  });

  it('keeps CSV rows with quoted currency strings inside one table', () => {
    const csv = Buffer.from(
      [
        'Sl. No,Section,BOQ Ref Code,Description of Work,UOM,Planned Qty,Unit Rate,Amount,Pricing Type',
        '1,Earthwork,EW-01,Clearing and grubbing,sqm,"10,000","₹ 45.00","₹ 4,50,000.00",UNIT_RATE',
        '2,Earthwork,EW-02,Ordinary soil excavation,cum,"5,000","₹ 260.00","₹ 13,00,000.00",UNIT_RATE',
      ].join('\n'),
      'utf-8'
    );
    const scan = scanWorkbook(csv, 'currency.csv');
    expect(scan.worksheets[0].tables).toHaveLength(1);
    expect(scan.worksheets[0].tables[0].dataRowCount).toBe(2);
  });

  it('flattens two-level merged CPWD/NHAI headers cleanly', () => {
    const ws = XLSX.utils.aoa_to_sheet([
      ['Item', 'Description', 'Unit', 'Quantity', '', 'Pricing', ''],
      ['', '', '', 'Tender Qty', 'Prev Qty', 'Unit Rate', 'Amount'],
      ['1.1', 'Excavation in soil', 'cum', 200, 0, 260, 52000],
      ['1.2', 'GSB layer', 'cum', 100, 0, 1850, 185000],
    ]);
    ws['!merges'] = ['A1:A2', 'B1:B2', 'C1:C2', 'D1:E1', 'F1:G1'].map((m) => XLSX.utils.decode_range(m));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'BOQ');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    const scan = scanWorkbook(buf, 'TwoLevelMerged.xlsx');
    const table = scan.worksheets[0].tables[0];
    expect(table.headerRowNumber).toBe(2);
    expect(table.headers).toEqual(['Item', 'Description', 'Unit', 'Tender Qty', 'Prev Qty', 'Unit Rate', 'Amount']);
    expect(table.dataRowCount).toBe(2);
  });
});
