import { ProjectType } from '@prisma/client';
import {
  CatalogSeedItem,
  normalizeIs1200Unit,
  STANDARD_WORK_CATALOG,
} from '../catalogData';
import { parseCustomAttributeValue } from './dynamicFieldRegistry';
import {
  BOQ_ENGINE_LIMITS,
  BoqPricingTypeValue,
  CanonicalBoqField,
  CustomAttributeValue,
  CustomFieldCandidate,
  FullValidationResult,
  ScannedRow,
  ScannedTableCandidate,
  ScannedWorksheet,
  SheetRelationship,
  TableColumnMapping,
  UserImportConfiguration,
  ValidatedBoqRow,
  ValidatedScheduleRow,
  ValidationIssue,
  ValidationStatus,
  WorkbookScanResult,
  WorksheetClassification,
} from './types';

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const r4 = (n: number) => Math.round((n + Number.EPSILON) * 10000) / 10000;

const MAX_QTY_ABS = 99_999_999_999; // fits Decimal(15, 4) safely
const MAX_RATE_ABS = 9_999_999_999_999; // fits Decimal(15, 2) safely
const MAX_AMT_ABS = 9_999_999_999_999; // fits Decimal(18, 2) safely
const MAX_ITEM_CODE_LEN = 60; // matches VarChar(60)
const MAX_UNIT_LEN = 30; // matches VarChar(30)

// Dimensional groups for detecting incompatible unit expectations (never silently converts!)
const UNIT_DIMENSIONS: Record<string, string> = {
  cum: 'VOLUME',
  sqm: 'AREA',
  rmt: 'LENGTH',
  kg: 'MASS',
  mt: 'MASS',
  nos: 'COUNT',
  ls: 'LUMP_SUM',
  litre: 'VOLUME_LIQUID',
  bag: 'COUNT_BAG',
  shift: 'TIME_SHIFT',
};

function severityFromStatus(status: ValidationStatus): 'ERROR' | 'AMBIGUOUS' | 'WARNING' {
  if (status === 'INVALID') return 'ERROR';
  if (status === 'REQUIRES_REVIEW') return 'AMBIGUOUS';
  return 'WARNING';
}

function worstStatus(issues: ValidationIssue[]): ValidationStatus {
  if (issues.some((i) => i.status === 'INVALID')) return 'INVALID';
  if (issues.some((i) => i.status === 'REQUIRES_REVIEW')) return 'REQUIRES_REVIEW';
  if (issues.some((i) => i.status === 'WARNING')) return 'WARNING';
  return 'VALID';
}

export function parseRegionalNumber(raw: string): { value: number; valid: boolean; original: string } {
  const original = raw.trim();
  if (!original) return { value: 0, valid: false, original };
  // Strip Indian/Western currency symbols, codes, trailing "/-" suffix, and whitespace
  let cleaned = original
    .replace(/[₹$€£\s]/g, '')
    .replace(/^(inr|rs\.?)/i, '')
    .replace(/\/-$/, '');
  const parenNeg = /^\(([0-9.,]+)\)$/.exec(cleaned);
  if (parenNeg) cleaned = `-${parenNeg[1]}`;

  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    if (lastComma > lastDot) {
      // European format: 1.250,50 -> 1250.50
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // Indian/US format: 12,50,000.50 or 1,250.50 -> 1250000.50
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (lastComma >= 0) {
    if (/^-?\d+,\d{1,2}$/.test(cleaned)) {
      // Decimal comma without thousands dot: 200,00 -> 200.00
      cleaned = cleaned.replace(',', '.');
    } else {
      // Thousands separators: 1,250 or 12,50,000
      cleaned = cleaned.replace(/,/g, '');
    }
  }

  if (!cleaned || !/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(cleaned)) {
    return { value: 0, valid: false, original };
  }
  const num = Number(cleaned);
  return Number.isFinite(num)
    ? { value: num, valid: true, original }
    : { value: 0, valid: false, original };
}

const MONTH_MAP: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function parseQuantityValue(raw: string): { value: number; valid: boolean; original: string } {
  const direct = parseRegionalNumber(raw);
  if (direct.valid) return direct;
  const m = /^(.+?)\s*(?:\/|\bper\s+)?(cum|cu\.?\s*m(?:tr)?\.?|m3|m³|sqm|sq\.?\s*m(?:tr)?\.?|m2|m²|rmt|r\.?\s*m(?:tr|\.?\s*t)?\.?|rm|mt|m\.?\s*t\.?|kg|kgs|nos\.?|no\.?|ls|l\.?\s*s\.?|ltrs?|litres?|liters?|bags?|ea)$/i.exec(
    raw.trim()
  );
  if (m) {
    const inner = parseRegionalNumber(m[1]);
    if (inner.valid) return { value: inner.value, valid: true, original: raw.trim() };
  }
  return direct;
}

function parseIsoDateFlexible(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) {
    const d = new Date(`${t}T00:00:00.000Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === t ? t : null;
  }
  const mm = /^(\d{1,2})[-\s]([a-z]{3})[a-z]*[-\s](\d{2,4})$/i.exec(t);
  if (mm) {
    const day = Number(mm[1]);
    const month = MONTH_MAP[mm[2].toLowerCase()];
    let year = Number(mm[3]);
    if (year < 100) year += 2000;
    if (month) {
      const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const d = new Date(`${iso}T00:00:00.000Z`);
      return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
    }
  }
  const dm = /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/.exec(t);
  if (dm) {
    const day = Number(dm[1]);
    const month = Number(dm[2]);
    let year = Number(dm[3]);
    if (year < 100) year += 2000;
    const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const d = new Date(`${iso}T00:00:00.000Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
  }
  return null;
}

function detectPricingType(
  rawPricingType: string,
  unit: string,
  description: string
): BoqPricingTypeValue {
  const p = rawPricingType.trim().toLowerCase();
  const d = description.toLowerCase();
  if (p.includes('lump') || p === 'ls') return 'LUMP_SUM';
  if (p.includes('percent') || p === '%') return 'PERCENTAGE';
  if (p.includes('provisional') || p === 'ps') return 'PROVISIONAL_SUM';
  if (p.includes('daywork') || p.includes('day work')) return 'DAYWORK';

  if (unit.toLowerCase() === 'ls' || /\blump\s*sum\b/.test(d)) return 'LUMP_SUM';
  if (unit.trim() === '%' || /\bpercentage\s+item\b/.test(d)) return 'PERCENTAGE';
  if (/\bprovisional\s+sum\b/.test(d)) return 'PROVISIONAL_SUM';
  if (/\bday\s*work\b/.test(d)) return 'DAYWORK';
  return 'UNIT_RATE';
}

function getCol(mapping: TableColumnMapping | undefined, field: CanonicalBoqField): number | null {
  if (!mapping) return null;
  const col = mapping.columns.find(
    (c) =>
      c.targetField === field &&
      (c.status === 'CONFIRMED' || c.status === 'HIGH_CONFIDENCE')
  );
  return col ? col.colIndex : null;
}

function cellText(row: ScannedRow, col: number | null): string {
  if (col === null) return '';
  return row.cells[col]?.formattedText?.trim() ?? '';
}

function sectionSlug(section: string): string {
  return section
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .slice(0, 8) || 'SEC';
}

/**
 * ENGINE 6 — Deterministic Structural, Unit & Financial Validator
 * Preserves original source coordinates, raw units, supplied amounts, custom attributes,
 * commercial pricing types, and flags formula errors/uncached values and context-aware duplicates.
 */
export function validateWorkbookImport(params: {
  scan: WorkbookScanResult;
  classifications: WorksheetClassification[];
  mappings: Map<string, TableColumnMapping>;
  customFields: CustomFieldCandidate[];
  relationships: SheetRelationship[];
  projectType: ProjectType;
  catalogOverride?: CatalogSeedItem[];
  rowOverrides?: UserImportConfiguration['rowOverrides'];
}): FullValidationResult {
  const {
    scan,
    classifications,
    mappings,
    customFields,
    relationships,
    projectType,
    catalogOverride,
    rowOverrides,
  } = params;

  const catalog = (catalogOverride ?? STANDARD_WORK_CATALOG).filter(
    (c) => c.projectType === projectType
  );
  const allCatalog = catalogOverride ?? STANDARD_WORK_CATALOG;

  const wsMap = new Map<string, ScannedWorksheet>(scan.worksheets.map((w) => [w.sheetName, w]));
  const tableMap = new Map<string, { ws: ScannedWorksheet; table: ScannedTableCandidate }>();
  for (const ws of scan.worksheets) {
    for (const t of ws.tables) {
      tableMap.set(t.tableId, { ws, table: t });
    }
  }

  const rowOverrideMap = new Map<string, NonNullable<typeof rowOverrides>[number]>();
  for (const ov of rowOverrides ?? []) {
    rowOverrideMap.set(ov.rowKey, ov);
  }

  const customFieldsByTable = new Map<string, CustomFieldCandidate[]>();
  for (const cf of customFields) {
    if (!cf.preserve) continue;
    const list = customFieldsByTable.get(cf.tableId) ?? [];
    list.push(cf);
    customFieldsByTable.set(cf.tableId, list);
  }

  const items: ValidatedBoqRow[] = [];
  const schedules: ValidatedScheduleRow[] = [];
  const sectionsSet = new Set<string>();
  const globalIssues: ValidationIssue[] = [];

  // Track duplicates with section awareness:
  // - Same canonical (section + code) => HARD INVALID duplicate
  // - Same code across DIFFERENT sections => disambiguated itemCode preserving externalItemCode + WARNING/REVIEW
  const usedCanonicalCodes = new Map<string, number>();
  const seenSectionCode = new Set<string>();

  let skippedSubtotals = 0;
  let skippedRepeatedHeaders = 0;
  let seq = 1;

  const boqClasses = classifications.filter((c) => c.includeAsBoqItems);

  for (const cls of boqClasses) {
    const ref = tableMap.get(cls.tableId);
    if (!ref) continue;
    const { ws, table } = ref;
    const mp = mappings.get(cls.tableId);
    if (!mp) continue;

    if (mp.hasConflicts) {
      globalIssues.push({
        sheetName: ws.sheetName,
        tableId: table.tableId,
        rowNumber: table.headerRowNumber,
        itemCode: 'HEADER',
        code: 'INVALID_SHEET',
        status: 'INVALID',
        severity: 'ERROR',
        message: `Sheet "${ws.sheetName}" table "${table.tableId}" has conflicting column mappings. Resolve conflicts before commit.`,
      });
    }

    const itemNoCol = getCol(mp, 'itemNo');
    const itemCodeCol = getCol(mp, 'itemCode');
    const dsrCol = getCol(mp, 'dsrCode');
    const secCol = getCol(mp, 'section');
    const descCol = getCol(mp, 'description');
    const unitCol = getCol(mp, 'unit');
    const qtyCol = getCol(mp, 'contractQuantity');
    const rateCol = getCol(mp, 'unitRate');
    const amtCol = getCol(mp, 'suppliedAmount');
    const pricingCol = getCol(mp, 'pricingType');
    const startCol = getCol(mp, 'plannedStartDate');
    const endCol = getCol(mp, 'plannedEndDate');
    const prevQtyCol = getCol(mp, 'previousQuantity');
    const curQtyCol = getCol(mp, 'currentQuantity');
    const cumQtyCol = getCol(mp, 'cumulativeQuantity');
    const balQtyCol = getCol(mp, 'balanceQuantity');
    const nonBoqCol = getCol(mp, 'isNonBoq');
    // For Non-BOQ sheets using dimension columns (Nos/L/B/D) when qtyCol is missing
    const nosCol = getCol(mp, 'nos');
    const lenCol = getCol(mp, 'length');
    const brCol = getCol(mp, 'breadth');
    const depCol = getCol(mp, 'depth');

    const tableCustomFields = customFieldsByTable.get(table.tableId) ?? [];
    // When a workbook carries multiple BOQ sheets, scope the default section to the sheet name
    // so identical item codes (e.g. "1.1" on Civil BOQ and Electrical BOQ) disambiguate cleanly.
    let currentSection = cls.isNonBoq
      ? 'Extra / Non-BOQ Items'
      : boqClasses.length > 1
        ? ws.sheetName
        : 'General Scope';

    const rowsInTable = ws.rows.filter(
      (r) => r.rowNumber > table.headerRowNumber && r.rowNumber <= table.endRow
    );
    const hasDecimalItemNos =
      itemNoCol !== null &&
      rowsInTable.some(
        (r) =>
          r.rowHint === 'data' &&
          /^\d+\.\d+/.test(cellText(r, itemNoCol))
      );

    for (const row of rowsInTable) {
      if (row.isBlank || row.rowHint === 'header_candidate') continue;

      if (row.rowHint === 'repeated_header') {
        skippedRepeatedHeaders++;
        globalIssues.push({
          sheetName: ws.sheetName,
          tableId: table.tableId,
          rowNumber: row.rowNumber,
          itemCode: 'HEADER',
          code: 'REPEATED_HEADER_SKIPPED',
          status: 'WARNING',
          severity: 'WARNING',
          message: `Skipped repeated header at ${ws.sheetName}!Row ${row.rowNumber}.`,
        });
        continue;
      }

      if (row.rowHint === 'subtotal_total') {
        skippedSubtotals++;
        globalIssues.push({
          sheetName: ws.sheetName,
          tableId: table.tableId,
          rowNumber: row.rowNumber,
          itemCode: 'TOTAL',
          code: 'SUBTOTAL_SKIPPED',
          status: 'WARNING',
          severity: 'WARNING',
          message: `Skipped subtotal/total row at ${ws.sheetName}!Row ${row.rowNumber} to avoid double counting.`,
        });
        continue;
      }

      if (row.rowHint === 'banner') {
        const bannerText = row.cells.find((c) => c.formattedText.trim())?.formattedText.trim();
        if (bannerText) {
          currentSection = bannerText;
          sectionsSet.add(currentSection);
        }
        continue;
      }

      const rowKey = `${table.tableId}::R${row.rowNumber}`;
      const ov = rowOverrideMap.get(rowKey);

      const explicitSec = cellText(row, secCol);
      if (explicitSec) currentSection = explicitSec;
      const sectionName = ov?.sectionName?.trim() || currentSection;

      const rawItemNo = cellText(row, itemNoCol);
      const rawCode = cellText(row, itemCodeCol);
      const rawDsr = cellText(row, dsrCol);
      const rawDesc = cellText(row, descCol);
      const rawUnit = cellText(row, unitCol);
      const rawQty = cellText(row, qtyCol);
      const rawRate = cellText(row, rateCol);
      const rawAmt = cellText(row, amtCol);
      const rawPricing = cellText(row, pricingCol);
      const rawNonBoq = cellText(row, nonBoqCol).toLowerCase();

      // Detect hierarchical section/sub-section header rows (e.g. "0.01 | CIVIL WORKS",
      // "1 | PAINTING", "17 | MGPS Works") where description is present and unit/qty/rate/amount
      // are all blank with no formula errors.
      const hasFormulaError = row.cells.some(
        (c) => c.col >= table.startCol && c.col <= table.endCol && c.dataType === 'error'
      );
      if (
        rawDesc &&
        !rawUnit &&
        !rawQty &&
        !rawRate &&
        !rawAmt &&
        !hasFormulaError &&
        !ov?.unit &&
        ov?.plannedQuantity === undefined &&
        ov?.unitRate === undefined
      ) {
        currentSection = rawDesc.replace(/:\s*$/, '').trim() || currentSection;
        continue;
      }

      const parsedRawItemNo = rawItemNo ? Number(rawItemNo) : NaN;
      const itemNo =
        !hasDecimalItemNos &&
        Number.isInteger(parsedRawItemNo) &&
        parsedRawItemNo > 0 &&
        parsedRawItemNo <= 2_147_483_647
          ? parsedRawItemNo
          : seq;

      // Extract optional [DSR-CODE] prefix in description
      const dsrMatch = /^\[([A-Za-z0-9.-]+)\]\s*(.+)$/.exec(rawDesc);
      const extractedDsr = rawDsr || (dsrMatch ? dsrMatch[1] : null);
      const cleanDescription =
        ov?.description !== undefined
          ? ov.description.trim()
          : dsrMatch
            ? dsrMatch[2].trim()
            : rawDesc;

      const externalItemCode =
        ov?.itemCode?.trim() ||
        rawCode ||
        extractedDsr ||
        (rawItemNo ? `ITEM-${rawItemNo}` : `${cls.isNonBoq ? 'NBQ' : 'ITEM'}-${seq}`);
      seq++;

      const excluded = Boolean(ov?.excluded);
      const reviewed = Boolean(ov?.reviewed);
      const rowIssues: ValidationIssue[] = [];

      // Check formula errors / missing cached values on cells in this row.
      // When a user explicitly overrides Qty/Rate via rowOverrides, errors/missing cache on the
      // overridden column (or computed amount column) are resolved because BillX recomputes Qty × Rate.
      for (const cell of row.cells) {
        if (cell.col < table.startCol || cell.col > table.endCol) continue;
        const overriddenCell =
          (cell.col === rateCol && ov?.unitRate !== undefined) ||
          (cell.col === qtyCol && ov?.plannedQuantity !== undefined) ||
          (cell.col === amtCol && (ov?.unitRate !== undefined || ov?.plannedQuantity !== undefined));
        if (cell.dataType === 'error') {
          if (overriddenCell) continue;
          rowIssues.push({
            sheetName: ws.sheetName,
            tableId: table.tableId,
            rowNumber: row.rowNumber,
            colIndex: cell.col,
            cellRef: `${ws.sheetName}!${cell.ref}`,
            itemCode: externalItemCode,
            code: 'FORMULA_ERROR',
            status: 'INVALID',
            severity: 'ERROR',
            originalValue: cell.formula ? `=${cell.formula} (${cell.errorToken})` : cell.errorToken,
            message: `Formula error ${cell.errorToken} at ${ws.sheetName}!${cell.ref}.`,
          });
        } else if (cell.formula !== undefined && cell.hasCachedValue === false) {
          if (overriddenCell) continue;
          rowIssues.push({
            sheetName: ws.sheetName,
            tableId: table.tableId,
            rowNumber: row.rowNumber,
            colIndex: cell.col,
            cellRef: `${ws.sheetName}!${cell.ref}`,
            itemCode: externalItemCode,
            code: 'FORMULA_MISSING_CACHE',
            status: 'REQUIRES_REVIEW',
            severity: 'AMBIGUOUS',
            originalValue: `=${cell.formula}`,
            message: `Formula at ${ws.sheetName}!${cell.ref} has no cached result — review or confirm computed value.`,
          });
        }
      }

      // Description mandatory
      if (!cleanDescription) {
        rowIssues.push({
          sheetName: ws.sheetName,
          tableId: table.tableId,
          rowNumber: row.rowNumber,
          colIndex: descCol ?? undefined,
          cellRef: descCol !== null ? `${ws.sheetName}!${row.cells[descCol]?.ref}` : undefined,
          itemCode: externalItemCode,
          field: 'description',
          code: 'MISSING_FIELD',
          status: 'INVALID',
          severity: 'ERROR',
          message: `Row ${row.rowNumber}: Description is required.`,
        });
      }

      // Context-aware duplicate handling (aligned with VarChar(60) persistence):
      // - Excluded rows do NOT reserve item codes, so skipping a duplicate unblocks the kept row!
      // - Same section + same (truncated 60-char) code => blocking DUPLICATE_ITEM_CODE
      // - Different section + same code => preserve externalItemCode & disambiguate canonical itemCode!
      let canonicalItemCode = externalItemCode;
      const truncatedExternal = externalItemCode.trim().slice(0, MAX_ITEM_CODE_LEN);
      if (externalItemCode.trim().length > MAX_ITEM_CODE_LEN) {
        rowIssues.push({
          sheetName: ws.sheetName,
          tableId: table.tableId,
          rowNumber: row.rowNumber,
          colIndex: itemCodeCol ?? undefined,
          itemCode: truncatedExternal,
          field: 'itemCode',
          code: 'OVERFLOW_PRECISION',
          status: 'INVALID',
          severity: 'ERROR',
          originalValue: externalItemCode,
          suggestedValue: truncatedExternal,
          message: `Row ${row.rowNumber}: Item code exceeds ${MAX_ITEM_CODE_LEN} characters — edit to avoid database truncation or collision.`,
        });
      }
      const sectionCodeKey = `${sectionName.trim().toLowerCase()}::${truncatedExternal.toLowerCase()}`;
      if (!excluded) {
        if (seenSectionCode.has(sectionCodeKey)) {
          rowIssues.push({
            sheetName: ws.sheetName,
            tableId: table.tableId,
            rowNumber: row.rowNumber,
            colIndex: itemCodeCol ?? undefined,
            itemCode: externalItemCode,
            field: 'itemCode',
            code: 'DUPLICATE_ITEM_CODE',
            status: 'INVALID',
            severity: 'ERROR',
            originalValue: externalItemCode,
            message: `Row ${row.rowNumber}: Duplicate item code "${externalItemCode}" within section "${sectionName}".`,
          });
        } else if (usedCanonicalCodes.has(truncatedExternal.toLowerCase())) {
          const count = (usedCanonicalCodes.get(truncatedExternal.toLowerCase()) ?? 1) + 1;
          usedCanonicalCodes.set(truncatedExternal.toLowerCase(), count);
          canonicalItemCode = `${sectionSlug(sectionName)}-${truncatedExternal}-${count}`.slice(0, MAX_ITEM_CODE_LEN);
          rowIssues.push({
            sheetName: ws.sheetName,
            tableId: table.tableId,
            rowNumber: row.rowNumber,
            colIndex: itemCodeCol ?? undefined,
            itemCode: canonicalItemCode,
            field: 'itemCode',
            code: 'DUPLICATE_ITEM_DISAMBIGUATED',
            status: 'REQUIRES_REVIEW',
            severity: 'AMBIGUOUS',
            originalValue: externalItemCode,
            suggestedValue: canonicalItemCode,
            message: `Row ${row.rowNumber}: Item code "${externalItemCode}" repeats in another section ("${sectionName}"). Disambiguated to "${canonicalItemCode}" while preserving original code.`,
          });
        }
        seenSectionCode.add(sectionCodeKey);
        const canonKey = canonicalItemCode.slice(0, MAX_ITEM_CODE_LEN).toLowerCase();
        usedCanonicalCodes.set(canonKey, usedCanonicalCodes.get(canonKey) ?? 1);
      }

      // Unit normalization (aliases only — NEVER silent dimension conversion!)
      const effectiveRawUnit = ov?.unit !== undefined ? ov.unit : rawUnit;
      const unitNorm = normalizeIs1200Unit(effectiveRawUnit);
      const effectiveUnit = unitNorm.unit || effectiveRawUnit;
      if (!effectiveRawUnit) {
        rowIssues.push({
          sheetName: ws.sheetName,
          tableId: table.tableId,
          rowNumber: row.rowNumber,
          colIndex: unitCol ?? undefined,
          itemCode: canonicalItemCode,
          field: 'unit',
          code: 'MISSING_FIELD',
          status: 'INVALID',
          severity: 'ERROR',
          message: `Row ${row.rowNumber}: Unit is missing.`,
        });
      } else if (effectiveUnit.length > MAX_UNIT_LEN) {
        rowIssues.push({
          sheetName: ws.sheetName,
          tableId: table.tableId,
          rowNumber: row.rowNumber,
          colIndex: unitCol ?? undefined,
          itemCode: canonicalItemCode,
          field: 'unit',
          code: 'OVERFLOW_PRECISION',
          status: 'INVALID',
          severity: 'ERROR',
          originalValue: effectiveRawUnit,
          suggestedValue: 'nos',
          message: `Row ${row.rowNumber}: Unit "${effectiveUnit}" exceeds ${MAX_UNIT_LEN} characters — edit to a valid IS 1200 unit.`,
        });
      } else if (unitNorm.ambiguous || unitNorm.unit === 'Other') {
        rowIssues.push({
          sheetName: ws.sheetName,
          tableId: table.tableId,
          rowNumber: row.rowNumber,
          colIndex: unitCol ?? undefined,
          itemCode: canonicalItemCode,
          field: 'unit',
          code: 'AMBIGUOUS_UNIT',
          status: 'REQUIRES_REVIEW',
          severity: 'AMBIGUOUS',
          originalValue: effectiveRawUnit,
          suggestedValue: 'nos',
          message: `Row ${row.rowNumber}: Unit "${effectiveRawUnit}" is non-standard or "Other" — confirm IS 1200 unit.`,
        });
      }

      // Commercial pricing type detection
      const pricingType =
        ov?.pricingType ?? detectPricingType(rawPricing, effectiveUnit, cleanDescription);

      // Quantity parsing (regional formats; fallback to Nos×L×B×D only on Non-BOQ sheets without Qty col)
      let qtyVal = 0;
      let qtyValid = false;
      if (ov?.plannedQuantity !== undefined) {
        qtyVal = ov.plannedQuantity;
        qtyValid = Number.isFinite(qtyVal);
      } else if (qtyCol !== null) {
        const qp = parseQuantityValue(rawQty);
        qtyVal = qp.value;
        qtyValid = qp.valid;
      } else if (cls.isNonBoq && (nosCol !== null || lenCol !== null || brCol !== null || depCol !== null)) {
        const prod =
          (parseRegionalNumber(cellText(row, nosCol)).value || 1) *
          (parseRegionalNumber(cellText(row, lenCol)).value || 1) *
          (parseRegionalNumber(cellText(row, brCol)).value || 1) *
          (parseRegionalNumber(cellText(row, depCol)).value || 1);
        qtyVal = r4(prod);
        qtyValid = Number.isFinite(qtyVal) && qtyVal > 0;
      } else if (pricingType === 'LUMP_SUM' || pricingType === 'PROVISIONAL_SUM') {
        qtyVal = 1;
        qtyValid = true;
      }

      if (!qtyValid) {
        rowIssues.push({
          sheetName: ws.sheetName,
          tableId: table.tableId,
          rowNumber: row.rowNumber,
          colIndex: qtyCol ?? undefined,
          itemCode: canonicalItemCode,
          field: 'plannedQuantity',
          code: 'INVALID_NUMERIC',
          status: 'INVALID',
          severity: 'ERROR',
          originalValue: rawQty,
          message: `Row ${row.rowNumber}: Invalid Quantity "${rawQty}".`,
        });
      } else if (qtyVal < 0) {
        rowIssues.push({
          sheetName: ws.sheetName,
          tableId: table.tableId,
          rowNumber: row.rowNumber,
          colIndex: qtyCol ?? undefined,
          itemCode: canonicalItemCode,
          field: 'plannedQuantity',
          code: 'NEGATIVE_VALUE',
          status: 'INVALID',
          severity: 'ERROR',
          originalValue: rawQty,
          message: `Row ${row.rowNumber}: Negative Quantity "${qtyVal}" is not allowed.`,
        });
      } else if (Math.abs(qtyVal) > MAX_QTY_ABS) {
        rowIssues.push({
          sheetName: ws.sheetName,
          tableId: table.tableId,
          rowNumber: row.rowNumber,
          colIndex: qtyCol ?? undefined,
          itemCode: canonicalItemCode,
          field: 'plannedQuantity',
          code: 'OVERFLOW_PRECISION',
          status: 'INVALID',
          severity: 'ERROR',
          originalValue: rawQty,
          message: `Row ${row.rowNumber}: Quantity exceeds Decimal(15,4) storage range.`,
        });
      }

      // Rate parsing (supports trailing "/cum", "per cum", "Rs. 250/-", and unpriced blank tender rows)
      const isBlankUnpricedTenderRate =
        ov?.unitRate === undefined &&
        rawRate.trim() === '' &&
        Boolean(cleanDescription) &&
        Boolean(effectiveRawUnit) &&
        qtyValid &&
        qtyVal >= 0;

      const rateParsed =
        ov?.unitRate !== undefined
          ? { value: ov.unitRate, valid: Number.isFinite(ov.unitRate), original: String(ov.unitRate) }
          : isBlankUnpricedTenderRate
            ? { value: 0, valid: true, original: '' }
            : parseQuantityValue(rawRate);

      if (isBlankUnpricedTenderRate && pricingType !== 'PROVISIONAL_SUM' && pricingType !== 'LUMP_SUM') {
        rowIssues.push({
          sheetName: ws.sheetName,
          tableId: table.tableId,
          rowNumber: row.rowNumber,
          colIndex: rateCol ?? undefined,
          itemCode: canonicalItemCode,
          field: 'unitRate',
          code: 'UNPRICED_TENDER_ITEM',
          status: 'WARNING',
          severity: 'WARNING',
          originalValue: '',
          expectedValue: '0',
          message: `Row ${row.rowNumber}: Rate is blank (unpriced tender item). Imported with ₹0 — enter your quoted rate before billing.`,
        });
      }

      if (!rateParsed.valid) {
        if (pricingType === 'PROVISIONAL_SUM' || pricingType === 'LUMP_SUM') {
          rateParsed.value = 0;
          rateParsed.valid = true;
        } else {
          rowIssues.push({
            sheetName: ws.sheetName,
            tableId: table.tableId,
            rowNumber: row.rowNumber,
            colIndex: rateCol ?? undefined,
            itemCode: canonicalItemCode,
            field: 'unitRate',
            code: 'INVALID_NUMERIC',
            status: 'INVALID',
            severity: 'ERROR',
            originalValue: rawRate,
            message: `Row ${row.rowNumber}: Invalid Rate "${rawRate}".`,
          });
        }
      } else if (rateParsed.value < 0) {
        rowIssues.push({
          sheetName: ws.sheetName,
          tableId: table.tableId,
          rowNumber: row.rowNumber,
          colIndex: rateCol ?? undefined,
          itemCode: canonicalItemCode,
          field: 'unitRate',
          code: 'NEGATIVE_VALUE',
          status: 'INVALID',
          severity: 'ERROR',
          originalValue: rawRate,
          message: `Row ${row.rowNumber}: Negative Rate "${rateParsed.value}" is not allowed.`,
        });
      } else if (Math.abs(rateParsed.value) > MAX_RATE_ABS) {
        rowIssues.push({
          sheetName: ws.sheetName,
          tableId: table.tableId,
          rowNumber: row.rowNumber,
          colIndex: rateCol ?? undefined,
          itemCode: canonicalItemCode,
          field: 'unitRate',
          code: 'OVERFLOW_PRECISION',
          status: 'INVALID',
          severity: 'ERROR',
          originalValue: rawRate,
          message: `Row ${row.rowNumber}: Unit rate exceeds Decimal(15,2) storage range.`,
        });
      }

      // Amount reconciliation (strict Qty × Rate for UNIT_RATE only; retain suppliedAmount verbatim!)
      const amtParsed = rawAmt ? parseRegionalNumber(rawAmt) : null;
      const suppliedAmount = amtParsed && amtParsed.valid ? r2(amtParsed.value) : null;
      const calculatedAmount = r2(qtyVal * rateParsed.value);

      let plannedAmount = calculatedAmount;
      let amountDifference: number | null = null;

      if (pricingType === 'UNIT_RATE') {
        if (suppliedAmount !== null) {
          amountDifference = r2(suppliedAmount - calculatedAmount);
          if (Math.abs(amountDifference) > BOQ_ENGINE_LIMITS.AMOUNT_TOLERANCE) {
            rowIssues.push({
              sheetName: ws.sheetName,
              tableId: table.tableId,
              rowNumber: row.rowNumber,
              colIndex: amtCol ?? undefined,
              itemCode: canonicalItemCode,
              field: 'plannedAmount',
              code: 'MATH_MISMATCH',
              status: 'WARNING',
              severity: 'WARNING',
              originalValue: String(suppliedAmount),
              expectedValue: String(calculatedAmount),
              suggestedValue: String(calculatedAmount),
              message: `Row ${row.rowNumber}: Supplied amount (${suppliedAmount}) differs from Qty × Rate (${calculatedAmount}) by ${amountDifference}. Calculated amount will be used.`,
            });
          }
        }
      } else {
        // Lump sum / percentage / provisional sum / daywork: preserve supplied amount if present!
        if (suppliedAmount !== null) {
          plannedAmount = suppliedAmount;
          amountDifference = r2(suppliedAmount - calculatedAmount);
        }
      }

      if (Math.abs(plannedAmount) > MAX_AMT_ABS) {
        rowIssues.push({
          sheetName: ws.sheetName,
          tableId: table.tableId,
          rowNumber: row.rowNumber,
          itemCode: canonicalItemCode,
          field: 'plannedAmount',
          code: 'OVERFLOW_PRECISION',
          status: 'INVALID',
          severity: 'ERROR',
          message: `Row ${row.rowNumber}: Amount exceeds Decimal(18,2) storage range.`,
        });
      }

      // Catalog matching & dimension compatibility check
      let catalogMatchStatus: ValidatedBoqRow['catalogMatchStatus'] = 'UNMATCHED';
      let catalogSuggestions: ValidatedBoqRow['catalogSuggestions'] = [];

      if (cleanDescription.toLowerCase().startsWith('other')) {
        catalogMatchStatus = 'CUSTOM_OTHER';
      } else if (extractedDsr) {
        const exact = allCatalog.find(
          (c) => c.dsrCode.toLowerCase() === extractedDsr.toLowerCase()
        );
        if (exact) {
          catalogMatchStatus = 'EXACT';
          catalogSuggestions = [
            { dsrCode: exact.dsrCode, description: exact.description, unit: exact.unit },
          ];
          const suppliedDim = UNIT_DIMENSIONS[effectiveUnit.toLowerCase()];
          const catalogDim = UNIT_DIMENSIONS[exact.unit.toLowerCase()];
          if (suppliedDim && catalogDim && suppliedDim !== catalogDim) {
            rowIssues.push({
              sheetName: ws.sheetName,
              tableId: table.tableId,
              rowNumber: row.rowNumber,
              colIndex: unitCol ?? undefined,
              itemCode: canonicalItemCode,
              field: 'unit',
              code: 'DIMENSION_MISMATCH',
              status: 'REQUIRES_REVIEW',
              severity: 'AMBIGUOUS',
              originalValue: effectiveUnit,
              expectedValue: exact.unit,
              message: `Row ${row.rowNumber}: Unit "${effectiveUnit}" (${suppliedDim}) is dimensionally incompatible with catalog unit "${exact.unit}" (${catalogDim}) for ${exact.dsrCode}. No silent conversion applied.`,
            });
          }
        } else {
          rowIssues.push({
            sheetName: ws.sheetName,
            tableId: table.tableId,
            rowNumber: row.rowNumber,
            itemCode: canonicalItemCode,
            field: 'dsrCode',
            code: 'UNMATCHED_CATALOG',
            status: 'REQUIRES_REVIEW',
            severity: 'AMBIGUOUS',
            originalValue: extractedDsr,
            message: `Row ${row.rowNumber}: DSR code "${extractedDsr}" not found in standard catalog — review or mark custom.`,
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
            return { item: c, hits: words.filter((w) => hay.includes(w)).length };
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
            sheetName: ws.sheetName,
            tableId: table.tableId,
            rowNumber: row.rowNumber,
            itemCode: canonicalItemCode,
            field: 'dsrCode',
            code: 'AMBIGUOUS_CATALOG',
            status: 'REQUIRES_REVIEW',
            severity: 'AMBIGUOUS',
            suggestedValue: catalogSuggestions[0]?.dsrCode,
            message: `Row ${row.rowNumber}: Multiple or partial catalog matches for "${cleanDescription.slice(0, 40)}".`,
          });
        } else {
          rowIssues.push({
            sheetName: ws.sheetName,
            tableId: table.tableId,
            rowNumber: row.rowNumber,
            itemCode: canonicalItemCode,
            field: 'dsrCode',
            code: 'UNMATCHED_CATALOG',
            status: 'REQUIRES_REVIEW',
            severity: 'AMBIGUOUS',
            message: `Row ${row.rowNumber}: No CPWD/DSR match found for "${cleanDescription.slice(0, 40)}".`,
          });
        }
      }

      // Dynamic custom attributes parsing (preserves raw value always!)
      const customAttributes: Record<string, CustomAttributeValue> = {};
      for (const cf of tableCustomFields) {
        const rawVal = cellText(row, cf.colIndex);
        const parsed = parseCustomAttributeValue(rawVal, cf.dataType);
        customAttributes[cf.fieldKey] = parsed;
        if (!parsed.valid) {
          rowIssues.push({
            sheetName: ws.sheetName,
            tableId: table.tableId,
            rowNumber: row.rowNumber,
            colIndex: cf.colIndex,
            itemCode: canonicalItemCode,
            field: cf.fieldKey,
            code: 'CUSTOM_FIELD_TYPE_ERROR',
            status: 'WARNING',
            severity: 'WARNING',
            originalValue: rawVal,
            message: `Row ${row.rowNumber} custom field "${cf.displayName}": ${parsed.error}`,
          });
        }
      }

      const isNonBoq =
        ov?.isNonBoq ??
        (cls.isNonBoq || ['true', 'yes', '1'].includes(rawNonBoq));

      const extraQuantities =
        prevQtyCol !== null || curQtyCol !== null || cumQtyCol !== null || balQtyCol !== null
          ? {
              previousQuantity: prevQtyCol !== null && rawQty !== undefined ? parseRegionalNumber(cellText(row, prevQtyCol)).value : null,
              currentQuantity: curQtyCol !== null ? parseRegionalNumber(cellText(row, curQtyCol)).value : null,
              cumulativeQuantity: cumQtyCol !== null ? parseRegionalNumber(cellText(row, cumQtyCol)).value : null,
              balanceQuantity: balQtyCol !== null ? parseRegionalNumber(cellText(row, balQtyCol)).value : null,
            }
          : undefined;

      const rawRowStatus = worstStatus(rowIssues);
      // Reviewed/approved clears non-blocking WARNING / REQUIRES_REVIEW statuses while preserving
      // audit issues — NEVER clears blocking INVALID errors!
      const effectiveStatus: ValidationStatus =
        reviewed && rawRowStatus !== 'INVALID' ? 'VALID' : rawRowStatus;
      const effectiveReviewed = reviewed && rawRowStatus !== 'INVALID';

      if (!excluded) {
        // Keep blocking errors always in globalIssues; only suppress non-blocking warnings from
        // summary ambiguity flag when the row has been explicitly reviewed.
        for (const iss of rowIssues) {
          if (effectiveReviewed && iss.status !== 'INVALID') continue;
          globalIssues.push(iss);
        }
      }
      sectionsSet.add(sectionName);

      items.push({
        rowKey,
        sheetName: ws.sheetName,
        tableId: table.tableId,
        rowNumber: row.rowNumber,
        sectionName,
        itemNo,
        itemCode: canonicalItemCode,
        externalItemCode,
        dsrCode: extractedDsr,
        description: cleanDescription,
        rawUnit: effectiveRawUnit,
        unit: effectiveUnit,
        plannedQuantity: qtyVal,
        unitRate: rateParsed.value,
        suppliedAmount,
        calculatedAmount,
        amountDifference,
        plannedAmount,
        pricingType,
        isNonBoq,
        plannedStartDate: parseIsoDateFlexible(cellText(row, startCol)),
        plannedEndDate: parseIsoDateFlexible(cellText(row, endCol)),
        catalogMatchStatus,
        catalogSuggestions,
        customAttributes,
        validationStatus: effectiveStatus,
        reviewed: effectiveReviewed,
        issues: rowIssues,
        excluded,
        extraQuantities,
      });
    }
  }

  // Extract linked Schedule sheet rows (never creates BOQ items!)
  const scheduleClasses = classifications.filter((c) => c.includeAsSchedule);
  for (const cls of scheduleClasses) {
    const ref = tableMap.get(cls.tableId);
    if (!ref) continue;
    const mp = mappings.get(cls.tableId);
    if (!mp) continue;
    const codeCol = getCol(mp, 'itemCode') ?? getCol(mp, 'itemNo');
    const pStartCol = getCol(mp, 'periodStart') ?? getCol(mp, 'plannedStartDate');
    const pEndCol = getCol(mp, 'periodEnd') ?? getCol(mp, 'plannedEndDate');
    const qtyCol = getCol(mp, 'contractQuantity');
    const amtCol = getCol(mp, 'suppliedAmount');
    const remCol = getCol(mp, 'remarks');

    if (codeCol === null || pStartCol === null || pEndCol === null) continue;

    for (const row of ref.ws.rows) {
      if (row.rowNumber <= ref.table.headerRowNumber || row.rowNumber > ref.table.endRow) continue;
      if (row.rowHint !== 'data') continue;
      const itemCode = cellText(row, codeCol);
      const periodStart = parseIsoDateFlexible(cellText(row, pStartCol));
      const periodEnd = parseIsoDateFlexible(cellText(row, pEndCol));
      if (!itemCode || !periodStart || !periodEnd) continue;
      schedules.push({
        sheetName: ref.ws.sheetName,
        tableId: ref.table.tableId,
        rowNumber: row.rowNumber,
        itemCode,
        periodStart,
        periodEnd,
        plannedQty: qtyCol !== null ? parseRegionalNumber(cellText(row, qtyCol)).value : 0,
        plannedAmount: amtCol !== null ? parseRegionalNumber(cellText(row, amtCol)).value : 0,
        notes: remCol !== null ? cellText(row, remCol) || null : null,
      });
    }
  }

  const activeItems = items.filter((it) => !it.excluded);
  const totalContractPlannedAmount = r2(
    activeItems.filter((it) => !it.isNonBoq).reduce((s, it) => s + it.plannedAmount, 0)
  );
  const totalNonBoqAmount = r2(
    activeItems.filter((it) => it.isNonBoq).reduce((s, it) => s + it.plannedAmount, 0)
  );

  // Abstract total reconciliation (read-only cross-check — never adds to BOQ totals!)
  let abstractComparison: FullValidationResult['summary']['abstractComparison'] = null;
  const abstractRel = relationships.find(
    (r) => r.type === 'BOQ_TO_ABSTRACT' && r.status !== 'REJECTED' && r.sampleMatches[0]
  );
  if (abstractRel) {
    const match = /Summary\s*=\s*(-?\d+(?:\.\d+)?)/.exec(abstractRel.sampleMatches[0].detail);
    if (match) {
      const abstractTotal = r2(Number(match[1]));
      const diff = r2(abstractTotal - totalContractPlannedAmount);
      const matches = Math.abs(diff) <= BOQ_ENGINE_LIMITS.AMOUNT_TOLERANCE;
      abstractComparison = {
        abstractSheet: abstractRel.sourceSheet,
        abstractTotal,
        itemsTotal: totalContractPlannedAmount,
        difference: diff,
        matches,
      };
      if (!matches && abstractTotal > 0) {
        globalIssues.push({
          sheetName: abstractRel.sourceSheet,
          tableId: abstractRel.sourceTableId,
          rowNumber: 1,
          itemCode: 'ABSTRACT',
          code: 'ABSTRACT_TOTAL_MISMATCH',
          status: 'WARNING',
          severity: 'WARNING',
          originalValue: String(abstractTotal),
          expectedValue: String(totalContractPlannedAmount),
          message: `Abstract sheet "${abstractRel.sourceSheet}" total (${abstractTotal}) differs from contract BOQ items sum (${totalContractPlannedAmount}) by ${diff}.`,
        });
      }
    }
  }

  // Flag unlinked / ambiguous relationships as warnings for reviewer visibility
  for (const rel of relationships) {
    if (rel.status === 'AMBIGUOUS') {
      globalIssues.push({
        sheetName: rel.sourceSheet,
        tableId: rel.sourceTableId,
        rowNumber: 1,
        itemCode: rel.sourceSheet,
        code: 'UNLINKED_REFERENCE',
        status: 'REQUIRES_REVIEW',
        severity: 'AMBIGUOUS',
        message: rel.evidence[0] || `Ambiguous cross-sheet link from "${rel.sourceSheet}".`,
      });
    }
  }

  void wsMap;

  const validRows = activeItems.filter((i) => i.validationStatus === 'VALID').length;
  const warningRows = activeItems.filter((i) => i.validationStatus === 'WARNING').length;
  const reviewRows = activeItems.filter((i) => i.validationStatus === 'REQUIRES_REVIEW').length;
  const reviewedRows = activeItems.filter((i) => i.reviewed).length;
  const invalidRows = activeItems.filter((i) => i.validationStatus === 'INVALID').length;

  return {
    items,
    schedules,
    sections: Array.from(sectionsSet),
    issues: globalIssues,
    summary: {
      totalRows: items.length,
      validRows,
      warningRows,
      reviewRows,
      reviewedRows,
      invalidRows,
      excludedRows: items.length - activeItems.length,
      skippedSubtotals,
      skippedRepeatedHeaders,
      totalContractPlannedAmount,
      totalNonBoqAmount,
      abstractComparison,
      hasBlockingErrors: globalIssues.some((i) => i.status === 'INVALID'),
      hasAmbiguities: globalIssues.some((i) => i.status === 'REQUIRES_REVIEW'),
    },
  };
}
