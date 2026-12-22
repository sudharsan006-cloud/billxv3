import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { ProjectType } from '@prisma/client';
import { scanWorkbook } from '../modules/boq/engine/workbookScanner';
import { runAnalysisPipeline } from '../modules/boq/engine/boqImportService';
import { UserImportConfiguration } from '../modules/boq/engine/types';

function makeWorkbook(
  sheets: Array<{ name: string; rows: unknown[][]; merges?: string[]; hidden?: number }>,
  bookType: 'xlsx' | 'xls' = 'xlsx'
): Buffer {
  const wb = XLSX.utils.book_new();
  for (const s of sheets) {
    const ws = XLSX.utils.aoa_to_sheet(s.rows);
    if (s.merges?.length) ws['!merges'] = s.merges.map((m) => XLSX.utils.decode_range(m));
    XLSX.utils.book_append_sheet(wb, ws, s.name);
  }
  if (sheets.some((s) => Boolean(s.hidden))) {
    wb.Workbook = { Sheets: sheets.map((s) => ({ name: s.name, Hidden: s.hidden || 0 })) };
  }
  return XLSX.write(wb, { type: 'buffer', bookType }) as Buffer;
}

function emptyConfig(rowOverrides: NonNullable<UserImportConfiguration['rowOverrides']>): UserImportConfiguration {
  return {
    classifications: [],
    mappings: [],
    customFields: [],
    relationships: [],
    rowOverrides,
  };
}

describe('Universal BOQ Engine — Brutal-Force Adversarial & Row Override Suite', () => {
  it('unblocks duplicate item code when the earlier duplicate row is skipped via excluded=true', () => {
    const buf = makeWorkbook([
      {
        name: 'BOQ',
        rows: [
          ['Item Code', 'Description', 'Unit', 'Qty', 'Rate', 'Amount'],
          ['DUP-1', 'Old duplicate row', 'cum', 10, 100, 1000],
          ['DUP-1', 'Surviving valid row', 'cum', 25, 200, 5000],
        ],
      },
    ]);
    const scan = scanWorkbook(buf, 'dup.xlsx');
    const raw = runAnalysisPipeline(scan, ProjectType.ROADS);
    expect(raw.validation.summary.hasBlockingErrors).toBe(true);

    const fixed = runAnalysisPipeline(
      scan,
      ProjectType.ROADS,
      emptyConfig([{ rowKey: 'BOQ::T1::R2', excluded: true }])
    );
    expect(fixed.validation.summary.hasBlockingErrors).toBe(false);
    expect(fixed.validation.summary.invalidRows).toBe(0);
    expect(fixed.validation.summary.totalContractPlannedAmount).toBe(5000);
    expect(fixed.validation.items.find((i) => i.rowNumber === 3)?.itemCode).toBe('DUP-1');
  });

  it('catches >60-char itemCode truncation collisions, >30-char units, and Decimal(15,2) unitRate overflow', () => {
    const prefix60 = 'X'.repeat(60);
    const buf = makeWorkbook([
      {
        name: 'BOQ',
        rows: [
          ['Item Code', 'Description', 'Unit', 'Qty', 'Rate', 'Amount'],
          [prefix60 + '1', 'Long code one', 'cum', 1, 100, 100],
          [prefix60 + '2', 'Long code two', 'cum', 1, 100, 100],
          ['U-LONG', 'Long unit item', 'super_long_non_standard_unit_beyond_30_chars', 1, 100, 100],
          ['R-OVER', 'Overflow rate with zero qty', 'cum', 0, 99_999_999_999_999, 0],
        ],
      },
    ]);
    const res = runAnalysisPipeline(scanWorkbook(buf, 'overflows.xlsx'), ProjectType.BUILDINGS);
    expect(res.validation.summary.hasBlockingErrors).toBe(true);
    expect(res.validation.summary.invalidRows).toBe(4);
    expect(res.validation.issues.filter((i) => i.code === 'OVERFLOW_PRECISION').length).toBeGreaterThanOrEqual(4);
  });

  it('resolves FORMULA_ERROR and FORMULA_MISSING_CACHE on amount column once user overrides Qty/Rate, while keeping un-overridden formula errors blocking', () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['Item Code', 'Description', 'Unit', 'Qty', 'Rate', 'Amount'],
      ['F-ERR', 'Div zero amount', 'cum', 10, 500, 0],
      ['F-UNC', 'Uncached amount', 'cum', 5, 200, null],
      ['F-RATE', 'Broken rate formula', 'cum', 2, 0, 0],
    ]);
    ws['F2'] = { t: 'e', v: 0x07, w: '#DIV/0!', f: 'D2/0' };
    ws['F3'] = { t: 'z', f: 'D3*E3' };
    ws['E4'] = { t: 'e', v: 0x17, w: '#REF!', f: 'REF!A1' };
    XLSX.utils.book_append_sheet(wb, ws, 'BOQ');
    const scan = scanWorkbook(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer, 'formulas.xlsx');

    const before = runAnalysisPipeline(scan, ProjectType.BUILDINGS);
    expect(before.validation.summary.invalidRows).toBe(2);
    expect(before.validation.items[1].issues.some((i) => i.code === 'FORMULA_MISSING_CACHE')).toBe(true);

    // Override Qty/Rate on F-ERR and F-UNC, and only Description on F-RATE (must remain BLOCKING!)
    const after = runAnalysisPipeline(
      scan,
      ProjectType.BUILDINGS,
      emptyConfig([
        { rowKey: 'BOQ::T1::R2', unitRate: 500, plannedQuantity: 10, reviewed: true },
        { rowKey: 'BOQ::T1::R3', unitRate: 200, reviewed: true },
        { rowKey: 'BOQ::T1::R4', description: 'Edited desc only', reviewed: true }, // MUST NOT clear #REF! on E4
      ])
    );

    expect(after.validation.items[0].validationStatus).toBe('VALID');
    expect(after.validation.items[0].reviewed).toBe(true);
    expect(after.validation.items[0].issues.some((i) => i.code === 'FORMULA_ERROR')).toBe(false);

    expect(after.validation.items[1].validationStatus).toBe('VALID');
    expect(after.validation.items[1].reviewed).toBe(true);
    expect(after.validation.items[1].issues.some((i) => i.code === 'FORMULA_MISSING_CACHE')).toBe(false);

    expect(after.validation.items[2].validationStatus).toBe('INVALID');
    expect(after.validation.items[2].reviewed).toBe(false); // Cannot blind-approve INVALID!
    expect(after.validation.summary.hasBlockingErrors).toBe(true);

    // Fixing E4 rate directly clears the blocking error
    const fullyFixed = runAnalysisPipeline(
      scan,
      ProjectType.BUILDINGS,
      emptyConfig([
        { rowKey: 'BOQ::T1::R2', unitRate: 500, plannedQuantity: 10, reviewed: true },
        { rowKey: 'BOQ::T1::R3', unitRate: 200, reviewed: true },
        { rowKey: 'BOQ::T1::R4', unitRate: 400, reviewed: true },
      ])
    );
    expect(fullyFixed.validation.summary.hasBlockingErrors).toBe(false);
    expect(fullyFixed.validation.summary.reviewedRows).toBe(3);
    expect(fullyFixed.validation.summary.totalContractPlannedAmount).toBe(6800);
  });

  it('scopes default sections by worksheet name across multi-sheet BOQs so identical codes do not collide', () => {
    const buf = makeWorkbook([
      {
        name: 'Civil BOQ',
        rows: [
          ['Item Code', 'Description', 'Unit', 'Qty', 'Rate', 'Amount'],
          ['1.1', 'Excavation', 'cum', 10, 200, 2000],
        ],
      },
      {
        name: 'Electrical BOQ',
        rows: [
          ['Item Code', 'Description', 'Unit', 'Qty', 'Rate', 'Amount'],
          ['1.1', 'PVC conduit', 'rmt', 50, 100, 5000],
        ],
      },
      {
        name: 'Extra Items',
        rows: [
          ['Item Code', 'Description', 'Unit', 'Qty', 'Rate', 'Amount'],
          ['E-1', 'Dewatering', 'ls', 1, 5000, 5000],
        ],
      },
    ]);
    const res = runAnalysisPipeline(scanWorkbook(buf, 'multi.xlsx'), ProjectType.BUILDINGS);
    expect(res.validation.summary.hasBlockingErrors).toBe(false);
    expect(res.validation.items).toHaveLength(3);
    expect(res.validation.summary.totalContractPlannedAmount).toBe(7000);
    expect(res.validation.summary.totalNonBoqAmount).toBe(5000);
    expect(res.validation.items.map((i) => i.sectionName)).toEqual([
      'Civil BOQ',
      'Electrical BOQ',
      'Extra / Non-BOQ Items',
    ]);
  });

  it('detects merged SUBTOTAL and INDICATIVE TOTAL footer rows accurately', () => {
    const buf = makeWorkbook([
      {
        name: 'House BOQ',
        rows: [
          ['SAMPLE HOUSE BOQ'],
          ['S.No', 'Description of Work', 'Unit', 'Quantity', 'Rate (₹)', 'Amount (₹)'],
          ['A. PRELIMINARIES'],
          [1, 'Site clearance', 'LS', 1, 100000, 100000],
          [2, 'Excavation', 'm³', 10, 5000, 50000],
          ['SUBTOTAL', '', '', '', '', 150000],
          ['Contingency allowance (5%)', '', '', '', '', 7500],
          ['INDICATIVE TOTAL', '', '', '', '', 157500],
        ],
        merges: ['A1:F1', 'A3:F3', 'A6:E6', 'A7:E7', 'A8:E8'],
      },
    ]);
    const res = runAnalysisPipeline(scanWorkbook(buf, 'house.xlsx'), ProjectType.BUILDINGS);
    expect(res.validation.items).toHaveLength(2);
    expect(res.validation.summary.totalContractPlannedAmount).toBe(150000);
    expect(res.validation.summary.skippedSubtotals).toBe(2);
  });

  it('handles UTF-8 BOM CSV with quoted commas, European numbers, Tamil headers, whitespace/case duplicates, and parenthetical negatives', () => {
    // BOM CSV
    const csvRes = runAnalysisPipeline(
      scanWorkbook(
        Buffer.from(
          '\uFEFFItem Code,Description,Unit,Qty,Rate,Amount\r\nC-1,"Earthwork, soft soil",cum,"1,250.50","Rs. 250.00","3,12,625.00"\r\n'
        ),
        'bom.csv'
      ),
      ProjectType.ROADS
    );
    expect(csvRes.validation.summary.totalContractPlannedAmount).toBe(312625);

    // European format
    const euRes = runAnalysisPipeline(
      scanWorkbook(
        makeWorkbook([
          {
            name: 'BOQ',
            rows: [
              ['Item Code', 'Description', 'Unit', 'Qty', 'Rate', 'Amount'],
              ['E1', 'Concrete', 'cum', '1.250,50', '200,00', '250.100,00'],
            ],
          },
        ]),
        'eu.xlsx'
      ),
      ProjectType.BUILDINGS
    );
    expect(euRes.validation.summary.totalContractPlannedAmount).toBe(250100);

    // Parenthetical negative must stay BLOCKING even with reviewed=true
    const negScan = scanWorkbook(
      makeWorkbook([
        {
          name: 'BOQ',
          rows: [
            ['Item Code', 'Description', 'Unit', 'Qty', 'Rate', 'Amount'],
            ['PN1', 'Credit item', 'cum', '(10)', 500, '(5000)'],
          ],
        },
      ]),
      'neg.xlsx'
    );
    const negRes = runAnalysisPipeline(
      negScan,
      ProjectType.BUILDINGS,
      emptyConfig([{ rowKey: 'BOQ::T1::R2', reviewed: true }])
    );
    expect(negRes.validation.summary.hasBlockingErrors).toBe(true);
    expect(negRes.validation.items[0].reviewed).toBe(false);

    // Whitespace / case-insensitive duplicate codes
    const dupCaseRes = runAnalysisPipeline(
      scanWorkbook(
        makeWorkbook([
          {
            name: 'BOQ',
            rows: [
              ['Item Code', 'Description', 'Unit', 'Qty', 'Rate', 'Amount'],
              [' a-1 ', 'First', 'cum', 1, 10, 10],
              ['A-1', 'Second', 'cum', 2, 10, 20],
            ],
          },
        ]),
        'dupcase.xlsx'
      ),
      ProjectType.BUILDINGS
    );
    expect(dupCaseRes.validation.summary.hasBlockingErrors).toBe(true);
  });

  it('survives deterministic brutal-force fuzzing of 50 randomized multi-section workbooks with zero crashes and exact totals', () => {
    let seed = 4219;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const units = ['cum', 'sqm', 'rmt', 'kg', 'nos', 'm³', 'm²', 'Each', 'Metre', 'LS'];

    for (let w = 0; w < 50; w++) {
      const rows: unknown[][] = [
        ['PROJECT ESTIMATE ' + w],
        ['S.No', 'Description', 'Unit', 'Qty', 'Rate (₹)', 'Amount (₹)'],
      ];
      let expectedTotal = 0;
      let expectedItems = 0;
      const sections = 1 + Math.floor(rand() * 4);
      let idx = 1;
      for (let s = 0; s < sections; s++) {
        rows.push([`SECTION ${s + 1}`]);
        const count = 2 + Math.floor(rand() * 8);
        for (let k = 0; k < count; k++) {
          const u = units[Math.floor(rand() * units.length)];
          const qty = Math.round((1 + rand() * 500) * 100) / 100;
          const rate = Math.round((10 + rand() * 5000) * 100) / 100;
          const amt = Math.round(qty * rate * 100) / 100;
          rows.push([`${s + 1}.${k + 1}`, `Work item ${idx++} concrete/road`, u, qty, rate, amt]);
          expectedTotal = Math.round((expectedTotal + amt) * 100) / 100;
          expectedItems++;
        }
        if (rand() > 0.5) {
          rows.push(['SUBTOTAL', '', '', '', '', expectedTotal]);
        }
      }
      rows.push(['GRAND TOTAL', '', '', '', '', expectedTotal]);

      const buf = makeWorkbook([{ name: 'BOQ', rows }], w % 5 === 0 ? 'xls' : 'xlsx');
      const res = runAnalysisPipeline(
        scanWorkbook(buf, `fuzz_${w}.${w % 5 === 0 ? 'xls' : 'xlsx'}`),
        ProjectType.BUILDINGS
      );
      expect(res.validation.items).toHaveLength(expectedItems);
      expect(res.validation.summary.hasBlockingErrors).toBe(false);
      expect(Math.abs(res.validation.summary.totalContractPlannedAmount - expectedTotal)).toBeLessThanOrEqual(0.05 * expectedItems);
    }
  });
});
