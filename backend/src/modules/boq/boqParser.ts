import * as XLSX from 'xlsx';
import { ProjectType } from '@prisma/client';
import { normalizeIs1200Unit, STANDARD_WORK_CATALOG, CatalogSeedItem } from './catalogData';

export type ParseIssueSeverity = 'ERROR' | 'AMBIGUOUS' | 'WARNING';

export interface BoqParseIssue {
  rowNumber: number;
  itemCode: string;
  code:
    | 'INVALID_SHEET'
    | 'UNMATCHED_CATALOG'
    | 'AMBIGUOUS_CATALOG'
    | 'AMBIGUOUS_UNIT'
    | 'MATH_MISMATCH'
    | 'INVALID_NUMERIC'
    | 'UNPRICED_TENDER_ITEM'
    | 'MISSING_FIELD'
    | 'DUPLICATE_ITEM_CODE';
  severity: ParseIssueSeverity;
  message: string;
  field?: string;
  suggestedValue?: string;
}

export interface ParsedBoqRow {
  rowNumber: number;
  sectionName: string;
  itemNo: number;
  itemCode: string;
  dsrCode: string | null;
  description: string;
  unit: string;
  plannedQuantity: number;
  unitRate: number;
  plannedAmount: number;
  catalogMatchStatus: 'EXACT' | 'UNMATCHED' | 'AMBIGUOUS' | 'CUSTOM_OTHER';
  catalogSuggestions: Array<{ dsrCode: string; description: string; unit: string }>;
  issues: BoqParseIssue[];
}

export interface BoqColumnMapping {
  sheetName?: string;
  headerRowIdx?: number;
  itemNoCol?: number;
  itemCodeCol?: number;
  descriptionCol: number;
  unitCol: number;
  quantityCol: number;
  rateCol: number;
  amountCol?: number;
  sectionCol?: number;
}

export interface BoqColumnInspection {
  sheetNames: string[];
  selectedSheet: string;
  headerRowIdx: number;
  headers: string[];
  sampleRows: string[][];
  suggestedMapping: Partial<BoqColumnMapping>;
}

export interface BoqParseResult {
  sheetName: string;
  totalRowsScanned: number;
  items: ParsedBoqRow[];
  sections: string[];
  issues: BoqParseIssue[];
  hasBlockingErrors: boolean;
  hasAmbiguities: boolean;
  totalPlannedAmount: number;
}

function selectBoqSheetName(wb: XLSX.WorkBook, preferredSheet?: string): string {
  const sheetName =
    (preferredSheet && wb.Sheets[preferredSheet] ? preferredSheet : undefined) ??
    wb.SheetNames.find((n) => n.trim().toLowerCase() === 'boq') ??
    wb.SheetNames.find((n) => n.toLowerCase().includes('boq')) ??
    wb.SheetNames[0];

  if (!sheetName || !wb.Sheets[sheetName]) {
    throw new Error('Malformed Excel file: no readable worksheet found');
  }
  return sheetName;
}

function normalizeHeaderLabel(raw: unknown): string {
  return String(raw ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function isColumnIndexRow(row: unknown[]): boolean {
  const vals: number[] = [];
  for (const c of row) {
    const t = String(c ?? '').trim();
    if (!t) continue;
    if (!/^\d+$/.test(t)) return false;
    vals.push(Number(t));
  }
  if (vals.length < 4 || vals[0] !== 1) return false;
  let seqHits = 0;
  for (let i = 0; i < vals.length; i++) if (vals[i] === i + 1) seqHits++;
  return seqHits >= 4 && seqHits / vals.length >= 0.8;
}

function isLegacyTenderFooterRow(row: unknown[]): boolean {
  const firstCells = row
    .slice(0, 4)
    .map((c) => normalizeHeaderLabel(c))
    .filter(Boolean);
  return firstCells.some((t) =>
    /^(total\s+in\s+(figures|words)|quoted\s+rate\s+in\s+(figures|words)|grand\s+total|sub[\s-]*total|net\s+total|amount\s+in\s+words|rupees\s+in\s+words|inr\s+zero\s+only)/.test(
      t
    )
  );
}

function suggestColumnMappingFromHeaders(rawHeaders: string[]): Partial<BoqColumnMapping> {
  const normalized = rawHeaders.map((h) => normalizeHeaderLabel(h));
  const findFirst = (pred: (h: string) => boolean): number | undefined => {
    const idx = normalized.findIndex(pred);
    return idx === -1 ? undefined : idx;
  };
  const bidderRateCol = findFirst(
    (h) =>
      /\b(basic\s+rate|bidder|to\s+be\s+entered|quoted\s+rate|tendered\s+rate)\b/.test(h) &&
      !h.includes('gst') &&
      !h.includes('with tax') &&
      !h.includes('in words')
  );

  return {
    itemNoCol: findFirst((h) => ['item no', 'sl no', 'sl. no.', 'sl.no.', 's.no', 'sr no', 'sl.no'].includes(h)),
    itemCodeCol: findFirst((h) =>
      (h.includes('code') || h.includes('boq ref') || h.includes('ref code') || h.includes('dsr')) &&
      !h.includes('drawing') &&
      !h.includes('dwg')
    ),
    descriptionCol: findFirst(
      (h) => h.includes('description') || h.includes('particular') || h.includes('work item') || h.includes('scope')
    ),
    unitCol: findFirst(
      (h) =>
        h === 'unit' ||
        h === 'units' ||
        h === 'uom' ||
        (h.includes('unit') && !h.includes('rate') && !h.includes('price') && !h.includes('cost'))
    ),
    quantityCol: findFirst(
      (h) =>
        (h === 'quantity' || h === 'qty' || (h.includes('plan') && h.includes('qty')) || h.includes('qty')) &&
        !h.includes('prev') &&
        !h.includes('upto') &&
        !h.includes('this bill') &&
        !h.includes('balance')
    ),
    rateCol:
      bidderRateCol ??
      findFirst(
        (h) =>
          (h === 'rate' || h === 'unit rate' || h.includes('rate') || h.includes('price') || h.includes('tariff')) &&
          !h.includes('gst') &&
          !h.includes('with tax') &&
          !h.includes('estimated rate') &&
          !h.includes('in words')
      ) ??
      findFirst((h) => h.includes('estimated rate')),
    amountCol: findFirst(
      (h) =>
        (h === 'amount' || h.includes('amount') || h.includes('total') || h === 'cost' || h.includes('line total')) &&
        !h.includes('prev') &&
        !h.includes('this bill') &&
        !h.includes('upto') &&
        !h.includes('with tax') &&
        !h.includes('incl') &&
        !h.includes('gst') &&
        !h.includes('in words')
    ),
    sectionCol: findFirst(
      (h) =>
        (h.includes('section') || h.includes('category') || h.includes('head') || h.includes('scope group')) &&
        !h.includes('cenvat') &&
        !h.includes('excise') &&
        !h.includes('duty') &&
        !h.includes('tax') &&
        !h.includes('credit')
    ),
  };
}

/**
 * Inspects an arbitrary Excel BOQ workbook without failing on custom or reordered headers,
 * returning available headers, preview rows, and auto-suggested column indices (Test F).
 */
export function inspectBoqColumns(
  buffer: Buffer,
  preferredSheet?: string,
  preferredHeaderRowIdx?: number
): BoqColumnInspection {
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  const selectedSheet = selectBoqSheetName(wb, preferredSheet);
  const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[selectedSheet], {
    header: 1,
    raw: true,
    defval: '',
  });

  let headerRowIdx = preferredHeaderRowIdx !== undefined && preferredHeaderRowIdx >= 0 ? preferredHeaderRowIdx : -1;

  if (headerRowIdx === -1) {
    // First look for recognizable BOQ header keywords regardless of column order
    for (let i = 0; i < Math.min(20, rows.length); i++) {
      const normalized = (rows[i] ?? []).map((c) => String(c ?? '').trim().toLowerCase());
      const keywordHits = normalized.filter(
        (h) =>
          h.includes('desc') ||
          h.includes('particular') ||
          h.includes('unit') ||
          h.includes('uom') ||
          h.includes('qty') ||
          h.includes('quantity') ||
          h.includes('rate') ||
          h.includes('amount') ||
          h.includes('item')
      ).length;
      if (keywordHits >= 3) {
        headerRowIdx = i;
        break;
      }
    }
  }

  // Fallback to first row with at least 3 non-empty text cells so custom headers (e.g. Col A/Col B) still inspect cleanly
  if (headerRowIdx === -1) {
    for (let i = 0; i < Math.min(20, rows.length); i++) {
      const nonEmpty = (rows[i] ?? []).filter((c) => String(c ?? '').trim() !== '');
      if (nonEmpty.length >= 3) {
        headerRowIdx = i;
        break;
      }
    }
  }

  if (headerRowIdx === -1) headerRowIdx = 0;

  const headerCells = rows[headerRowIdx] ?? [];
  const maxWidth = Math.max(
    headerCells.length,
    ...rows.slice(headerRowIdx + 1, headerRowIdx + 9).map((r) => (r ?? []).length)
  );
  const headers = Array.from({ length: maxWidth }, (_, idx) => {
    const label = String(headerCells[idx] ?? '').trim();
    return label || `Column ${idx + 1}`;
  });

  const sampleRows = rows
    .slice(headerRowIdx + 1)
    .filter((r) => (r ?? []).some((c) => String(c ?? '').trim() !== '') && !isColumnIndexRow(r ?? []))
    .slice(0, 8)
    .map((r) => Array.from({ length: maxWidth }, (_, idx) => String(r[idx] ?? '').trim()));

  const suggestedMapping = {
    ...suggestColumnMappingFromHeaders(headers),
    sheetName: selectedSheet,
    headerRowIdx,
  };

  return {
    sheetNames: wb.SheetNames,
    selectedSheet,
    headerRowIdx,
    headers,
    sampleRows,
    suggestedMapping,
  };
}

function parseNumberStrict(val: unknown): { value: number; valid: boolean } {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? { value: val, valid: true } : { value: 0, valid: false };
  }
  const str = String(val ?? '').trim().replace(/,/g, '');
  if (!str) return { value: 0, valid: false };
  const num = Number(str);
  return Number.isFinite(num) ? { value: num, valid: true } : { value: 0, valid: false };
}

export function parseBoqWorkbook(
  buffer: Buffer,
  projectType: ProjectType,
  catalogOverride?: CatalogSeedItem[],
  columnMapping?: BoqColumnMapping
): BoqParseResult {
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  const sheetName = selectBoqSheetName(wb, columnMapping?.sheetName);

  const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheetName], {
    header: 1,
    raw: true,
    defval: '',
  });

  let headerRowIdx = -1;
  let colIdx: {
    itemNo: number;
    itemCode: number;
    description: number;
    unit: number;
    quantity: number;
    rate: number;
    amount: number;
    section: number;
  };

  if (columnMapping) {
    headerRowIdx =
      columnMapping.headerRowIdx !== undefined && columnMapping.headerRowIdx >= 0
        ? columnMapping.headerRowIdx
        : inspectBoqColumns(buffer, sheetName).headerRowIdx;

    colIdx = {
      itemNo: columnMapping.itemNoCol ?? -1,
      itemCode: columnMapping.itemCodeCol ?? -1,
      description: columnMapping.descriptionCol,
      unit: columnMapping.unitCol,
      quantity: columnMapping.quantityCol,
      rate: columnMapping.rateCol,
      amount: columnMapping.amountCol ?? -1,
      section: columnMapping.sectionCol ?? -1,
    };

    if (
      colIdx.description < 0 ||
      colIdx.unit < 0 ||
      colIdx.quantity < 0 ||
      colIdx.rate < 0
    ) {
      throw new Error(
        'Invalid column mapping: Description, Unit, Quantity, and Rate columns must be mapped'
      );
    }
  } else {
    // Auto-locate header row supporting 6-column V3 or V2 layouts
    for (let i = 0; i < Math.min(20, rows.length); i++) {
      const row = rows[i] ?? [];
      const normalized = row.map((c) => normalizeHeaderLabel(c));
      const hasItem = normalized.some((h) => ['item no', 'item code', 'sl no', 'sl. no.', 'sl.no.', 's.no', 'sr no'].includes(h));
      const hasDesc = normalized.some((h) => h.includes('description'));
      const hasUnit = normalized.some((h) => h === 'unit' || h === 'units' || h === 'uom');
      if (hasItem && hasDesc && hasUnit) {
        headerRowIdx = i;
        break;
      }
    }

    if (headerRowIdx === -1) {
      throw new Error(
        'Malformed BOQ sheet: missing required columns (Item No, Description, Unit, Quantity, Rate, Amount)'
      );
    }

    const headerStrings = (rows[headerRowIdx] ?? []).map((h) => String(h ?? ''));
    const suggested = suggestColumnMappingFromHeaders(headerStrings);
    colIdx = {
      itemNo: suggested.itemNoCol ?? -1,
      itemCode: suggested.itemCodeCol ?? -1,
      description: suggested.descriptionCol ?? -1,
      unit: suggested.unitCol ?? -1,
      quantity: suggested.quantityCol ?? -1,
      rate: suggested.rateCol ?? -1,
      amount: suggested.amountCol ?? -1,
      section: suggested.sectionCol ?? -1,
    };

    if (colIdx.description === -1 || colIdx.unit === -1 || colIdx.quantity === -1 || colIdx.rate === -1) {
      throw new Error(
        'Malformed BOQ header: expected Description, Unit, Quantity, and Rate columns'
      );
    }
  }

  const catalog = (catalogOverride ?? STANDARD_WORK_CATALOG).filter(
    (c) => c.projectType === projectType
  );
  const allCatalog = catalogOverride ?? STANDARD_WORK_CATALOG;

  const items: ParsedBoqRow[] = [];
  const globalIssues: BoqParseIssue[] = [];
  const seenCodes = new Set<string>();
  const sectionsSet = new Set<string>();
  let currentSection = 'General Scope';
  let seq = 1;

  const hasDecimalItemNos =
    colIdx.itemNo !== -1 &&
    rows
      .slice(headerRowIdx + 1)
      .some((r) => /^\d+\.\d+/.test(String((r ?? [])[colIdx.itemNo] ?? '').trim()));

  for (let r = headerRowIdx + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    const nonEmptyCount = row.filter((c) => String(c ?? '').trim() !== '').length;
    if (nonEmptyCount === 0) continue;

    // Skip NIC GePNIC column numbering row (1 | 2 | 3 | ... | N) right beneath headers
    if (items.length === 0 && isColumnIndexRow(row)) continue;

    // Skip tender footer/summary rows (Total in Figures, Quoted Rate in Figures/Words, etc.)
    if (isLegacyTenderFooterRow(row)) continue;

    const firstCell = String(row[0] ?? '').trim();
    const descCell = String(row[colIdx.description] ?? '').trim();
    const unitCell = String(row[colIdx.unit] ?? '').trim();
    const qtyCell = row[colIdx.quantity];
    const rateCell = row[colIdx.rate];
    const amtRaw = colIdx.amount !== -1 ? String(row[colIdx.amount] ?? '').trim() : '';

    if (colIdx.section !== -1) {
      const explicitSec = String(row[colIdx.section] ?? '').trim();
      if (explicitSec && (descCell || unitCell)) {
        currentSection = explicitSec;
      }
    }

    // Section banner detection: heading text in first column or description while unit/qty/rate/amount empty
    if (
      (firstCell && !descCell && !unitCell && String(rateCell ?? '').trim() === '') ||
      (descCell && !unitCell && String(qtyCell ?? '').trim() === '' && String(rateCell ?? '').trim() === '' && amtRaw === '')
    ) {
      currentSection = (descCell || firstCell).replace(/:\s*$/, '').trim() || currentSection;
      sectionsSet.add(currentSection);
      continue;
    }

    // Skip blank pre-validated template tail rows
    if (!firstCell && !descCell && !unitCell && String(qtyCell ?? '').trim() === '') {
      continue;
    }

    const rowNumber = r + 1;
    const rawItemNo = colIdx.itemNo !== -1 ? String(row[colIdx.itemNo] ?? '').trim() : '';
    const rawCode = colIdx.itemCode !== -1 ? String(row[colIdx.itemCode] ?? '').trim() : '';
    const parsedRawNo = rawItemNo !== '' ? Number(rawItemNo) : NaN;
    const itemNo =
      !hasDecimalItemNos && Number.isInteger(parsedRawNo) && parsedRawNo > 0 && parsedRawNo <= 2_147_483_647
        ? parsedRawNo
        : seq;
    const dsrMatch = descCell.match(/^\[([A-Za-z0-9.-]+)\]\s*(.+)$/);
    const extractedDsr = dsrMatch ? dsrMatch[1] : null;
    const cleanDescription = dsrMatch ? dsrMatch[2].trim() : descCell;
    const itemCode = rawCode || extractedDsr || (rawItemNo ? `ITEM-${rawItemNo}` : `ITEM-${seq}`);
    seq++;

    const rowIssues: BoqParseIssue[] = [];

    if (!cleanDescription) {
      rowIssues.push({
        rowNumber,
        itemCode,
        code: 'MISSING_FIELD',
        severity: 'ERROR',
        field: 'description',
        message: `Row ${rowNumber}: Description is required`,
      });
    }

    if (seenCodes.has(itemCode)) {
      rowIssues.push({
        rowNumber,
        itemCode,
        code: 'DUPLICATE_ITEM_CODE',
        severity: 'ERROR',
        field: 'itemCode',
        message: `Row ${rowNumber}: Duplicate item code "${itemCode}"`,
      });
    }
    seenCodes.add(itemCode);

    // Unit validation per IS 1200 (never silently guess unknown units)
    const unitNorm = normalizeIs1200Unit(unitCell);
    if (!unitCell) {
      rowIssues.push({
        rowNumber,
        itemCode,
        code: 'MISSING_FIELD',
        severity: 'ERROR',
        field: 'unit',
        message: `Row ${rowNumber}: Unit is missing`,
      });
    } else if (unitNorm.ambiguous || unitNorm.unit === 'Other') {
      rowIssues.push({
        rowNumber,
        itemCode,
        code: 'AMBIGUOUS_UNIT',
        severity: 'AMBIGUOUS',
        field: 'unit',
        message: `Row ${rowNumber}: Unit "${unitCell}" is non-standard or "Other" — confirm IS 1200 mapping`,
        suggestedValue: 'nos',
      });
    }

    // Quantity & Rate validation (allow blank rate on unpriced tender BOQ items with warning)
    const qtyParsed = parseNumberStrict(qtyCell);
    const isBlankUnpricedRate =
      String(rateCell ?? '').trim() === '' &&
      Boolean(cleanDescription) &&
      Boolean(unitCell) &&
      qtyParsed.valid &&
      qtyParsed.value >= 0;
    const rateParsed = isBlankUnpricedRate ? { value: 0, valid: true } : parseNumberStrict(rateCell);
    if (!qtyParsed.valid || qtyParsed.value < 0) {
      rowIssues.push({
        rowNumber,
        itemCode,
        code: 'INVALID_NUMERIC',
        severity: 'ERROR',
        field: 'plannedQuantity',
        message: `Row ${rowNumber}: Invalid Quantity "${qtyCell}"`,
      });
    }
    if (isBlankUnpricedRate) {
      rowIssues.push({
        rowNumber,
        itemCode,
        code: 'UNPRICED_TENDER_ITEM',
        severity: 'WARNING',
        field: 'unitRate',
        message: `Row ${rowNumber}: Rate is blank (unpriced tender item). Imported with ₹0 — enter quoted rate before billing.`,
      });
    } else if (!rateParsed.valid || rateParsed.value < 0) {
      rowIssues.push({
        rowNumber,
        itemCode,
        code: 'INVALID_NUMERIC',
        severity: 'ERROR',
        field: 'unitRate',
        message: `Row ${rowNumber}: Invalid Rate "${rateCell}"`,
      });
    }

    const computedAmount = Math.round(qtyParsed.value * rateParsed.value * 100) / 100;
    if (colIdx.amount !== -1 && String(row[colIdx.amount] ?? '').trim() !== '') {
      const amtParsed = parseNumberStrict(row[colIdx.amount]);
      if (amtParsed.valid && Math.abs(amtParsed.value - computedAmount) > 1) {
        rowIssues.push({
          rowNumber,
          itemCode,
          code: 'MATH_MISMATCH',
          severity: 'WARNING',
          field: 'plannedAmount',
          message: `Row ${rowNumber}: Sheet Amount (${amtParsed.value}) != Qty × Rate (${computedAmount}). Computed value will be used.`,
          suggestedValue: String(computedAmount),
        });
      }
    }

    // Catalog matching (exact DSR or keyword match — flag unmatched/ambiguous instead of silently guessing)
    let catalogMatchStatus: ParsedBoqRow['catalogMatchStatus'] = 'UNMATCHED';
    let catalogSuggestions: ParsedBoqRow['catalogSuggestions'] = [];

    const isExplicitOther = cleanDescription.toLowerCase().startsWith('other');
    if (isExplicitOther) {
      catalogMatchStatus = 'CUSTOM_OTHER';
    } else if (extractedDsr) {
      const exactCode = allCatalog.find((c) => c.dsrCode.toLowerCase() === extractedDsr.toLowerCase());
      if (exactCode) {
        catalogMatchStatus = 'EXACT';
        catalogSuggestions = [{ dsrCode: exactCode.dsrCode, description: exactCode.description, unit: exactCode.unit }];
      } else {
        catalogMatchStatus = 'UNMATCHED';
        rowIssues.push({
          rowNumber,
          itemCode,
          code: 'UNMATCHED_CATALOG',
          severity: 'AMBIGUOUS',
          field: 'dsrCode',
          message: `Row ${rowNumber}: DSR/Code "${extractedDsr}" not found in standard catalog — confirm item or mark as Other`,
        });
      }
    } else if (cleanDescription) {
      const words = cleanDescription
        .toLowerCase()
        .split(/\W+/)
        .filter((w) => w.length >= 4);
      const scored = catalog
        .map((c) => {
          const hay = c.description.toLowerCase();
          const hits = words.filter((w) => hay.includes(w)).length;
          return { item: c, hits };
        })
        .filter((s) => s.hits >= 2)
        .sort((a, b) => b.hits - a.hits);

      if (scored.length === 1 && scored[0].hits >= 3) {
        catalogMatchStatus = 'EXACT';
        catalogSuggestions = [
          {
            dsrCode: scored[0].item.dsrCode,
            description: scored[0].item.description,
            unit: scored[0].item.unit,
          },
        ];
      } else if (scored.length >= 1) {
        catalogMatchStatus = 'AMBIGUOUS';
        catalogSuggestions = scored.slice(0, 3).map((s) => ({
          dsrCode: s.item.dsrCode,
          description: s.item.description,
          unit: s.item.unit,
        }));
        rowIssues.push({
          rowNumber,
          itemCode,
          code: 'AMBIGUOUS_CATALOG',
          severity: 'AMBIGUOUS',
          field: 'dsrCode',
          message: `Row ${rowNumber}: Multiple or partial catalog matches for "${cleanDescription.slice(0, 40)}" — review and confirm`,
          suggestedValue: catalogSuggestions[0]?.dsrCode,
        });
      } else {
        catalogMatchStatus = 'UNMATCHED';
        rowIssues.push({
          rowNumber,
          itemCode,
          code: 'UNMATCHED_CATALOG',
          severity: 'AMBIGUOUS',
          field: 'dsrCode',
          message: `Row ${rowNumber}: No CPWD/DSR match found for "${cleanDescription.slice(0, 40)}" — confirm custom entry`,
        });
      }
    }

    sectionsSet.add(currentSection);
    globalIssues.push(...rowIssues);

    items.push({
      rowNumber,
      sectionName: currentSection,
      itemNo,
      itemCode,
      dsrCode: extractedDsr,
      description: cleanDescription,
      unit: unitNorm.unit || unitCell,
      plannedQuantity: qtyParsed.value,
      unitRate: rateParsed.value,
      plannedAmount: computedAmount,
      catalogMatchStatus,
      catalogSuggestions,
      issues: rowIssues,
    });
  }

  if (items.length === 0) {
    throw new Error('Malformed BOQ sheet: zero line items found under header row');
  }

  const totalPlannedAmount = Math.round(items.reduce((s, it) => s + it.plannedAmount, 0) * 100) / 100;

  return {
    sheetName,
    totalRowsScanned: items.length,
    items,
    sections: Array.from(sectionsSet),
    issues: globalIssues,
    hasBlockingErrors: globalIssues.some((i) => i.severity === 'ERROR'),
    hasAmbiguities: globalIssues.some((i) => i.severity === 'AMBIGUOUS'),
    totalPlannedAmount,
  };
}
