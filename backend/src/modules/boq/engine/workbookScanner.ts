import crypto from 'crypto';
import path from 'path';
import * as XLSX from 'xlsx';
import {
  BOQ_ENGINE_LIMITS,
  CellPrimitive,
  MergedRegion,
  ScanWarning,
  ScannedCell,
  ScannedRow,
  ScannedTableCandidate,
  ScannedWorksheet,
  SupportedWorkbookFormat,
  WorkbookScanResult,
} from './types';

const EXCEL_ERROR_TOKENS = new Set([
  '#REF!',
  '#DIV/0!',
  '#VALUE!',
  '#NAME?',
  '#N/A',
  '#NUM!',
  '#NULL!',
  '#CALC!',
  '#SPILL!',
]);

const HEADER_KEYWORD_PATTERNS: Array<{ key: string; regex: RegExp }> = [
  { key: 'item', regex: /\bitems?\b/ },
  { key: 'sl', regex: /\bsl\b/ },
  { key: 'sr', regex: /\bsr\b/ },
  { key: 'sno', regex: /\b(?:s\s+no|sno)\b/ },
  { key: 'code', regex: /\bcodes?\b/ },
  { key: 'ref', regex: /\bref(?:erence)?\b/ },
  { key: 'dsr', regex: /\bdsr\b/ },
  { key: 'wbs', regex: /\bwbs\b/ },
  { key: 'desc', regex: /\bdesc(?:ription)?\b/ },
  { key: 'particular', regex: /\bparticulars?\b/ },
  { key: 'work', regex: /\bworks?\b/ },
  { key: 'scope', regex: /\bscope\b/ },
  { key: 'task', regex: /\btasks?\b/ },
  { key: 'unit', regex: /\bunits?\b/ },
  { key: 'uom', regex: /\buom\b/ },
  { key: 'qty', regex: /\bqty\b/ },
  { key: 'quant', regex: /\bquant(?:ity|ities)?\b/ },
  { key: 'rate', regex: /\brates?\b/ },
  { key: 'price', regex: /\bprices?\b/ },
  { key: 'tariff', regex: /\btariff\b/ },
  { key: 'amount', regex: /\bamounts?\b/ },
  { key: 'amt', regex: /\bamt\b/ },
  { key: 'total', regex: /\btotals?\b/ },
  { key: 'cost', regex: /\bcosts?\b/ },
  { key: 'section', regex: /\bsections?\b/ },
  { key: 'category', regex: /\bcategor(?:y|ies)\b/ },
  { key: 'group', regex: /\bgroups?\b/ },
  { key: 'head', regex: /\bheads?\b/ },
  { key: 'nos', regex: /\bnos\b/ },
  { key: 'length', regex: /\blength\b/ },
  { key: 'breadth', regex: /\bbreadth\b/ },
  { key: 'depth', regex: /\bdepth\b/ },
  { key: 'chainage', regex: /\bchainage\b/ },
  { key: 'period', regex: /\bperiod\b/ },
  { key: 'start', regex: /\bstart\b/ },
  { key: 'end', regex: /\bend\b/ },
  { key: 'rfi', regex: /\brfi\b/ },
  { key: 'date', regex: /\bdates?\b/ },
  { key: 'remarks', regex: /\bremarks?\b/ },
  { key: 'part', regex: /\bpart\b/ },
  { key: 'mu', regex: /\bmu\b/ },
  { key: 'est_q', regex: /\best\s+q\b/ },
];

const TAMIL_HEADER_KEYWORDS = [
  'வ எண்',
  'வரிசை எண்',
  'விவரம்',
  'பணி',
  'குறியீடு',
  'அலகு',
  'அளவு',
  'விகிதம்',
  'விலை',
  'தொகை',
  'மொத்தம்',
  'பிரிவு',
  'குறிப்பு',
];

const SUBTOTAL_REGEX =
  /^\s*(?:sub[\s-]*total|grand[\s-]*total|net[\s-]*total|indicative[\s-]*total|total\s*(?:$|[:(\-]|\b(?:for|amount|amt|cost|value|boq|tender|contract|estimate|section|page|bill|c\/f|b\/f|rs|inr|excl|incl|carried|brought|in\s+(?:figures|words)))|quoted\s+rate\s+in\s+(?:figures|words)|tendered\s+rate\s+in\s+(?:figures|words)|net\s+amount\s+in\s+(?:figures|words)|carried[\s]+forward|brought[\s]+forward|c\/f|b\/f|balance[\s]+c\/f|amount[\s]+in[\s]+words|rupees[\s]+in[\s]+words|say[\s]+rs|round[\s-]*off|(?:துணை[\s-]*)?மொத்த(?:ம்|த்?\s*தொகை)|கூட்டுத்தொகை)/i;

const FOOTER_NOISE_REGEX =
  /^\s*(?:say\s+rupees|amount\s+in\s+words|rupees\s+in\s+words|inr\s+zero\s+only|zero\s+only|note\s*:|disclaimer\s*:|e\.?\s*&\s*o\.?\s*e\.?|authorized\s+signatory|authorised\s+signatory|prepared\s+by\s*:|checked\s+by\s*:|approved\s+by\s*:|verified\s+by\s*:|reviewed\s+by\s*:|page\s+\d+\s+of\s+\d+|continued\s+on\s+next)/i;

const PURE_CODE_OR_NUM_REGEX = /^[\s₹$€£+\-.,()0-9/]+$/;
const NUMERIC_TEXT_REGEX = /^[\s₹$€£+\-,(]*\d[\d,\s]*(?:\.\d+)?[\s)%]*$/;
const DATA_CODE_REGEX = /^[A-Z0-9]{1,8}[-_/]\d[\w./-]*$/i;
const SCREAMING_ENUM_REGEX = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/;
const ISO_DATE_TEXT_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Validates file extension, MIME hint, magic bytes, and macro rejection (.xlsm / VBA).
 * Throws an Error with a clear user-facing message if unsupported or unsafe.
 */
export function detectAndValidateWorkbookFormat(
  buffer: Buffer,
  fileName: string
): SupportedWorkbookFormat {
  if (!buffer || buffer.length === 0) {
    throw new Error('Uploaded workbook file is empty.');
  }
  if (buffer.length > BOQ_ENGINE_LIMITS.MAX_FILE_BYTES) {
    throw new Error('Uploaded workbook exceeds maximum allowed size (20 MB).');
  }

  const ext = path.extname(fileName || '').toLowerCase();
  if (ext === '.xlsm' || ext === '.xltm' || ext === '.xlsb') {
    throw new Error(
      `Macro-enabled or binary Excel files (${ext}) are rejected for security. Save as .xlsx, .xls, or .csv.`
    );
  }

  const hasZipMagic =
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07) &&
    (buffer[3] === 0x04 || buffer[3] === 0x06 || buffer[3] === 0x08);

  const hasOleMagic =
    buffer.length >= 8 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0 &&
    buffer[4] === 0xa1 &&
    buffer[5] === 0xb1 &&
    buffer[6] === 0x1a &&
    buffer[7] === 0xe1;

  if (ext === '.xlsx') {
    if (!hasZipMagic) {
      throw new Error('Invalid .xlsx file: file signature does not match a valid ZIP/OOXML workbook.');
    }
    // Reject OOXML archives that actually embed VBA macros
    const asciiProbe = buffer.toString('latin1');
    if (asciiProbe.includes('vbaProject.bin') || asciiProbe.includes('xl/macrosheets/')) {
      throw new Error('Macro-enabled workbook detected (embedded VBA project rejected for security).');
    }
    return 'xlsx';
  }

  if (ext === '.xls') {
    if (!hasOleMagic) {
      // Some legacy tools export HTML/CSV renamed as .xls — reject spoofed binary headers cleanly
      throw new Error('Invalid .xls file: file signature does not match a valid Excel 97–2003 workbook.');
    }
    return 'xls';
  }

  if (ext === '.csv') {
    // Reject obvious binary payloads masquerading as CSV
    const sample = buffer.subarray(0, Math.min(1024, buffer.length));
    if (hasZipMagic || hasOleMagic || sample.includes(0x00)) {
      throw new Error('Invalid .csv file: binary content detected.');
    }
    return 'csv';
  }

  throw new Error(
    `Unsupported workbook format "${ext || 'unknown'}". Supported formats: .xlsx, .xls, .csv (macros rejected).`
  );
}

function colIndexToLetter(colIdx: number): string {
  let n = colIdx + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function toA1Ref(row1: number, col0: number): string {
  return `${colIndexToLetter(col0)}${row1}`;
}

function isNumericOrCurrencyCell(cell: ScannedCell): boolean {
  if (cell.dataType === 'number' || cell.formula !== undefined) return true;
  if (cell.dataType !== 'string') return false;
  const trimmed = cell.formattedText.trim();
  if (!trimmed || trimmed === '-' || ISO_DATE_TEXT_REGEX.test(trimmed)) return false;
  return NUMERIC_TEXT_REGEX.test(trimmed);
}

function headerKeywordScore(cells: string[]): number {
  let hits = 0;
  const distinct = new Set<string>();
  for (const raw of cells) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 48) continue;
    // Skip numeric/currency values, ISO dates, data codes (e.g. DSR-16.2, RFI-101), and enum tokens (e.g. UNIT_RATE)
    if (
      PURE_CODE_OR_NUM_REGEX.test(trimmed) ||
      NUMERIC_TEXT_REGEX.test(trimmed) ||
      ISO_DATE_TEXT_REGEX.test(trimmed) ||
      DATA_CODE_REGEX.test(trimmed) ||
      SCREAMING_ENUM_REGEX.test(trimmed)
    ) {
      continue;
    }
    const normalized = trimmed.toLowerCase().replace(/[^a-z0-9\u0B80-\u0BFF]+/g, ' ').trim();
    if (!normalized) continue;
    let matched = false;
    for (const kw of HEADER_KEYWORD_PATTERNS) {
      if (kw.regex.test(normalized)) {
        hits++;
        distinct.add(kw.key);
        matched = true;
        break;
      }
    }
    if (!matched) {
      for (const tkw of TAMIL_HEADER_KEYWORDS) {
        if (normalized.includes(tkw)) {
          hits++;
          distinct.add(`ta:${tkw}`);
          break;
        }
      }
    }
  }
  // Prefer distinct keyword diversity over repeated words
  return distinct.size >= 2 ? distinct.size : hits >= 2 ? 1 : 0;
}

function looksLikeMetadataKvRow(row: ScannedRow): boolean {
  const texts = row.cells.map((c) => c.formattedText.trim()).filter(Boolean);
  if (texts.length < 2) return false;
  const colonKeys = texts.filter((t) => t.endsWith(':')).length;
  return colonKeys >= 2 || (texts.length >= 2 && texts[0].endsWith(':') && texts.length % 2 === 0 && colonKeys >= texts.length / 2);
}

function looksLikeHeaderRow(row: ScannedRow): boolean {
  if (row.isBlank || row.isFullRowMerge || row.nonEmptyCount < 2) return false;
  if (looksLikeMetadataKvRow(row)) return false;
  const textCells = row.cells
    .map((c) => c.formattedText.trim())
    .filter((t) => t !== '');
  const numericCount = row.cells.filter(isNumericOrCurrencyCell).length;
  const kwScore = headerKeywordScore(textCells);
  if (kwScore >= 3 && numericCount <= Math.floor(textCells.length / 2)) return true;
  if (kwScore >= 2 && row.nonEmptyCount >= 3 && numericCount === 0) return true;
  return false;
}

function looksLikeSubtotalRow(row: ScannedRow): boolean {
  if (row.isBlank) return false;
  const texts = row.cells.map((c) => c.formattedText.trim()).filter(Boolean);
  if (texts.length === 0) return false;
  const numericCount = row.cells.filter(isNumericOrCurrencyCell).length;
  // Pure single-cell full-row merges with no numeric values are section title banners, not totals
  if (row.isFullRowMerge && numericCount === 0 && texts.length <= 1) return false;
  // Never skip a full priced BOQ line item (e.g., "Total station survey", qty, rate, amount)
  const hasUnitToken = texts.some((t) =>
    /^(cum|sqm|rmt|rm|kg|kgs|mt|nos|no|ls|ea|ltr|litre|bag|bags|m3|m2|m³|m²|hr|hrs|day|days|shift|ps|%)$/i.test(t)
  );
  if (numericCount >= 3 && hasUnitToken) return false;
  // Check first 3 non-empty text cells for subtotal/grand-total labels
  return texts.slice(0, 3).some((t) => SUBTOTAL_REGEX.test(t));
}

function looksLikeFooterDisclaimerRow(row: ScannedRow): boolean {
  if (row.isBlank) return false;
  const texts = row.cells.map((c) => c.formattedText.trim()).filter(Boolean);
  if (texts.length === 0) return false;
  const numericCount = row.cells.filter(isNumericOrCurrencyCell).length;
  if (numericCount >= 2) return false;
  return texts.every((t) => FOOTER_NOISE_REGEX.test(t)) || (texts.length <= 2 && FOOTER_NOISE_REGEX.test(texts[0]));
}

function looksLikeBannerRow(row: ScannedRow, totalCols: number): boolean {
  if (row.isBlank) return false;
  if (row.isFullRowMerge && row.nonEmptyCount <= 2) return true;
  if (row.nonEmptyCount === 1 && totalCols >= 3) {
    const text = row.cells.find((c) => c.formattedText.trim() !== '')?.formattedText.trim() || '';
    return text.length > 0 && !PURE_CODE_OR_NUM_REGEX.test(text);
  }
  // First column has section heading text while columns 1..n are all empty
  if (row.nonEmptyCount === 1 && row.cells[0]?.formattedText.trim()) return true;
  return false;
}

function normalizeHeaderSignature(cells: string[]): string {
  return cells
    .map((c) => c.trim().toLowerCase().replace(/[^a-z0-9\u0B80-\u0BFF]+/g, ' ').trim())
    .filter(Boolean)
    .join('|');
}

function hasAnyNumericCell(row: ScannedRow): boolean {
  return row.cells.some((c) => c.dataType === 'number' || c.formula !== undefined);
}

/**
 * Detects NIC GePNIC / CPPP / PWD column-index numbering rows placed directly beneath headers
 * (e.g. "1 | 2 | 3 | 4 | ... | 55").
 */
function looksLikeColumnIndexRow(row: ScannedRow, startCol: number, endCol: number): boolean {
  if (row.isBlank) return false;
  const values: number[] = [];
  for (let c = startCol; c <= endCol && c < row.cells.length; c++) {
    const txt = row.cells[c]?.formattedText.trim() ?? '';
    if (!txt) continue;
    if (!/^\d+$/.test(txt)) return false;
    values.push(Number(txt));
  }
  if (values.length < 4 || values[0] !== 1) return false;
  let consecutive = 0;
  for (let idx = 0; idx < values.length; idx++) {
    if (values[idx] === idx + 1) consecutive++;
  }
  return consecutive >= 4 && consecutive / values.length >= 0.8;
}

function buildCell(
  ws: XLSX.WorkSheet,
  row1: number,
  col0: number,
  mergeLookup: Map<string, MergedRegion>
): ScannedCell {
  const ref = toA1Ref(row1, col0);
  const rawCell = ws[ref] as XLSX.CellObject | undefined;
  const merge = mergeLookup.get(ref);
  const isMergedOrigin = Boolean(merge && merge.startRow === row1 && merge.startCol === col0);

  if (!rawCell) {
    return {
      row: row1,
      col: col0,
      ref,
      rawValue: null,
      formattedText: '',
      dataType: 'empty',
      ...(merge ? { isMergedOrigin, mergeRange: merge.ref } : {}),
    };
  }

  const formula = typeof rawCell.f === 'string' && rawCell.f.trim() ? rawCell.f.trim() : undefined;
  const numberFormat = typeof rawCell.z === 'string' ? rawCell.z : undefined;

  let dataType: ScannedCell['dataType'] = 'empty';
  let rawValue: CellPrimitive = null;
  let formattedText = '';
  let errorToken: string | undefined;
  let hasCachedValue: boolean | undefined;

  if (rawCell.t === 'z') {
    // Stub cell (commonly produced for formulas that have no cached value)
    dataType = 'empty';
    rawValue = null;
    formattedText = '';
    if (formula !== undefined) hasCachedValue = false;
  } else if (rawCell.t === 'e') {
    dataType = 'error';
    errorToken = String(rawCell.w || rawCell.v || '#ERROR!');
    formattedText = errorToken;
    rawValue = errorToken;
    hasCachedValue = false;
  } else if (rawCell.t === 'd' && rawCell.v instanceof Date) {
    dataType = 'date';
    rawValue = rawCell.v.toISOString().slice(0, 10);
    formattedText = rawCell.w ? String(rawCell.w).trim() : rawValue;
  } else if (rawCell.t === 'n' && typeof rawCell.v === 'number') {
    dataType = 'number';
    rawValue = Number.isFinite(rawCell.v) ? rawCell.v : null;
    formattedText = rawValue !== null ? String(rawValue) : '';
  } else if (rawCell.t === 'b') {
    dataType = 'boolean';
    rawValue = Boolean(rawCell.v);
    formattedText = rawValue ? 'TRUE' : 'FALSE';
  } else if (rawCell.v !== undefined && rawCell.v !== null) {
    const strVal = String(rawCell.v).trim();
    if (EXCEL_ERROR_TOKENS.has(strVal.toUpperCase())) {
      dataType = 'error';
      errorToken = strVal.toUpperCase();
      formattedText = errorToken;
      rawValue = errorToken;
    } else if (strVal !== '') {
      dataType = 'string';
      rawValue = strVal;
      formattedText = strVal;
    }
  }

  if (formula !== undefined && hasCachedValue === undefined) {
    // SheetJS stores cached value on rawCell.v; if undefined/null/empty (and not error/stub), cache is missing
    if (dataType === 'error' || dataType === 'empty') {
      hasCachedValue = false;
    } else {
      hasCachedValue = rawCell.v !== undefined && rawCell.v !== null && String(rawCell.v).trim() !== '';
    }
  }

  return {
    row: row1,
    col: col0,
    ref,
    rawValue,
    formattedText,
    dataType,
    ...(formula !== undefined ? { formula, hasCachedValue } : {}),
    ...(errorToken ? { errorToken } : {}),
    ...(numberFormat ? { numberFormat } : {}),
    ...(merge ? { isMergedOrigin, mergeRange: merge.ref } : {}),
  };
}

function detectTablesInSheet(
  sheetName: string,
  rows: ScannedRow[],
  totalCols: number,
  merges: MergedRegion[] = []
): { tables: ScannedTableCandidate[]; warnings: ScanWarning[] } {
  const warnings: ScanWarning[] = [];
  const tables: ScannedTableCandidate[] = [];

  if (rows.length === 0) {
    return { tables, warnings };
  }

  // Locate header row candidates (skipping banner rows)
  const nonBlankRows = rows.filter((r) => !r.isBlank);
  if (nonBlankRows.length === 0) {
    return { tables, warnings };
  }

  let i = 0;
  let tableSeq = 1;
  const recentBanners: string[] = [];

  while (i < rows.length) {
    const row = rows[i];

    if (row.isBlank) {
      i++;
      continue;
    }

    if (looksLikeBannerRow(row, totalCols)) {
      const txt = row.cells.find((c) => c.formattedText.trim())?.formattedText.trim();
      if (txt) {
        recentBanners.push(txt);
        if (recentBanners.length > 4) recentBanners.shift();
      }
      row.rowHint = 'banner';
      i++;
      continue;
    }

    const isHeader = looksLikeHeaderRow(row);
    const nextRow = i + 1 < rows.length ? rows[i + 1] : undefined;
    // If current row looks weak and next row is a stronger BOQ header, treat current as banner context
    const nextIsStrongerHeader =
      !isHeader && nextRow !== undefined && looksLikeHeaderRow(nextRow);
    // Fallback: if we haven't found any table yet and encounter a multi-column text row followed by data
    const isFallbackHeader =
      !isHeader &&
      !nextIsStrongerHeader &&
      !looksLikeMetadataKvRow(row) &&
      tables.length === 0 &&
      row.nonEmptyCount >= 3 &&
      row.cells.filter((c) => c.dataType === 'number').length === 0 &&
      i + 1 < rows.length &&
      rows.slice(i + 1, Math.min(rows.length, i + 4)).some((nr) => !nr.isBlank && hasAnyNumericCell(nr));

    if (!isHeader && !isFallbackHeader) {
      // Collect leading key-value metadata lines as banner context (e.g., Abstract sheets)
      if (row.nonEmptyCount <= 3) {
        const summary = row.cells
          .map((c) => c.formattedText.trim())
          .filter(Boolean)
          .join(': ');
        if (summary) {
          recentBanners.push(summary);
          if (recentBanners.length > 4) recentBanners.shift();
        }
      }
      i++;
      continue;
    }

    // Found start of a table candidate
    let headerRow = row;
    headerRow.rowHint = 'header_candidate';
    let rawHeaderTexts = headerRow.cells.map((c) => c.formattedText.trim());
    let dataStartIdx = i + 1;

    // Detect multi-level merged headers (up to 3 rows: CPWD / NHAI / EPC print style)
    let tierIdx = i;
    while (tierIdx - i < 2 && tierIdx + 1 < rows.length) {
      const subRow = rows[tierIdx + 1];
      const topNum = rows[i].rowNumber;
      const curTopNum = rows[tierIdx].rowNumber;
      const rowHasFullBannerMerge = rows[i].isFullRowMerge && rows[i].nonEmptyCount <= 1;
      const hasVerticalSpan = merges.some(
        (m) => m.startRow <= curTopNum && m.endRow >= curTopNum + 1 && !rowHasFullBannerMerge
      );
      const horizHeaderMerges = merges.filter(
        (m) => m.startRow >= topNum && m.startRow <= curTopNum && m.endRow === m.startRow && m.endCol > m.startCol && !rowHasFullBannerMerge
      );
      const subHasChildUnderMerge = horizHeaderMerges.some((m) => {
        for (let c = m.startCol; c <= m.endCol; c++) {
          if (subRow.cells[c]?.formattedText.trim()) return true;
        }
        return false;
      });
      const subNumericCount = subRow.cells.filter(isNumericOrCurrencyCell).length;
      const subTextCount = subRow.cells.filter((c) => c.formattedText.trim() !== '').length;
      const isValidHeaderTier =
        !subRow.isBlank &&
        !subRow.isFullRowMerge &&
        !looksLikeSubtotalRow(subRow) &&
        !looksLikeFooterDisclaimerRow(subRow) &&
        subNumericCount === 0 &&
        subTextCount >= 2 &&
        ((horizHeaderMerges.length > 0 && subHasChildUnderMerge) ||
          (hasVerticalSpan && headerKeywordScore(subRow.cells.map((c) => c.formattedText.trim())) >= 1));
      if (!isValidHeaderTier) break;

      const mergedWidth = Math.max(rawHeaderTexts.length, subRow.cells.length);
      rawHeaderTexts = Array.from({ length: mergedWidth }, (_, cIdx) => {
        const subTxt = subRow.cells[cIdx]?.formattedText.trim() || '';
        const prevTxt = rawHeaderTexts[cIdx] || '';
        return subTxt || prevTxt;
      });
      subRow.rowHint = 'header_candidate';
      headerRow = subRow;
      tierIdx++;
      dataStartIdx = tierIdx + 1;
    }

    const headerSig = normalizeHeaderSignature(rawHeaderTexts);
    const headerKwCount = headerKeywordScore(rawHeaderTexts);

    // Determine effective column span from header + lookahead
    let startCol = rawHeaderTexts.findIndex((t) => t !== '');
    if (startCol < 0) startCol = 0;
    let endCol = Math.max(...rawHeaderTexts.map((t, idx) => (t !== '' ? idx : -1)));
    if (endCol < startCol) endCol = Math.max(0, totalCols - 1);

    const subtotalRowNumbers: number[] = [];
    const repeatedHeaderRowNumbers: number[] = [];
    const sectionBannerRowNumbers: number[] = [];
    const dataRows: ScannedRow[] = [];
    let hasFormulas = false;
    let formulaErrorCount = 0;
    let missingCachedFormulaCount = 0;
    let endRow = headerRow.rowNumber;
    let blankStreak = 0;
    let j = dataStartIdx;

    while (j < rows.length) {
      const cur = rows[j];

      if (cur.isBlank) {
        blankStreak++;
        // Two or more consecutive blank rows terminate the current table if we already have data
        if (blankStreak >= 2 && dataRows.length > 0) {
          break;
        }
        j++;
        continue;
      }

      // Skip column-index numbering row directly below the header (e.g. "1 | 2 | 3 | ... | 55")
      if (dataRows.length === 0 && looksLikeColumnIndexRow(cur, startCol, endCol)) {
        cur.rowHint = 'header_candidate';
        endRow = cur.rowNumber;
        j++;
        continue;
      }

      // Single blank row followed by a clearly different header row -> start of a new table!
      if (blankStreak >= 1 && looksLikeHeaderRow(cur)) {
        const curTexts = cur.cells.map((c) => c.formattedText.trim());
        const curSig = normalizeHeaderSignature(curTexts);
        if (curSig !== headerSig) {
          break;
        }
      }

      blankStreak = 0;
      const curTexts = cur.cells.map((c) => c.formattedText.trim());
      const curSig = normalizeHeaderSignature(curTexts);

      // Repeated header inside same table
      if (headerSig && curSig === headerSig) {
        cur.rowHint = 'repeated_header';
        repeatedHeaderRowNumbers.push(cur.rowNumber);
        warnings.push({
          code: 'REPEATED_HEADER_DETECTED',
          sheetName,
          rowNumber: cur.rowNumber,
          message: `Repeated header row detected at row ${cur.rowNumber} on sheet "${sheetName}".`,
        });
        endRow = cur.rowNumber;
        j++;
        continue;
      }

      // Different header row right after a subtotal/data block -> split into a second table candidate
      if (dataRows.length > 0 && !looksLikeSubtotalRow(cur) && looksLikeHeaderRow(cur) && curSig !== headerSig) {
        const afterSubtotal = subtotalRowNumbers.includes(endRow);
        const curNumericLike = cur.cells.filter(isNumericOrCurrencyCell).length;
        const curFirstVal = cur.cells[startCol]?.formattedText.trim() || '';
        const prevDataRow = dataRows[dataRows.length - 1];
        const prevFirstVal = prevDataRow?.cells[startCol]?.formattedText.trim() || '';
        const looksLikeSequentialData =
          /^\d+$/.test(curFirstVal) &&
          /^\d+$/.test(prevFirstVal) &&
          Number(curFirstVal) === Number(prevFirstVal) + 1;

        const dataNumericCols = new Set<number>();
        for (const dr of dataRows.slice(-5)) {
          dr.cells.forEach((c, idx) => {
            if (isNumericOrCurrencyCell(c)) dataNumericCols.add(idx);
          });
        }
        let overlappingNumericCols = 0;
        if (dataNumericCols.size > 0) {
          cur.cells.forEach((c, idx) => {
            if (dataNumericCols.has(idx) && isNumericOrCurrencyCell(c)) overlappingNumericCols++;
          });
        }
        const continuesDataShape =
          looksLikeSequentialData ||
          (dataNumericCols.size >= 2 && overlappingNumericCols >= 2) ||
          (curNumericLike >= 2 && !afterSubtotal);

        if (afterSubtotal || (curNumericLike === 0 && cur.nonEmptyCount >= 3 && !continuesDataShape)) {
          break;
        }
      }

      if (looksLikeSubtotalRow(cur)) {
        cur.rowHint = 'subtotal_total';
        subtotalRowNumbers.push(cur.rowNumber);
        warnings.push({
          code: 'SUBTOTAL_ROW_DETECTED',
          sheetName,
          rowNumber: cur.rowNumber,
          message: `Possible subtotal/total row detected at row ${cur.rowNumber} on sheet "${sheetName}".`,
        });
        endRow = cur.rowNumber;
        j++;
        continue;
      }

      if (looksLikeFooterDisclaimerRow(cur)) {
        cur.rowHint = 'banner';
        sectionBannerRowNumbers.push(cur.rowNumber);
        endRow = cur.rowNumber;
        j++;
        continue;
      }

      if (looksLikeBannerRow(cur, totalCols)) {
        cur.rowHint = 'banner';
        sectionBannerRowNumbers.push(cur.rowNumber);
        endRow = cur.rowNumber;
        j++;
        continue;
      }

      // Expand endCol if a data row actually carries values slightly right of last named header
      for (let cIdx = endCol + 1; cIdx < cur.cells.length; cIdx++) {
        if (cur.cells[cIdx]?.formattedText.trim()) {
          endCol = cIdx;
        }
      }

      cur.rowHint = 'data';
      dataRows.push(cur);
      for (const cell of cur.cells) {
        if (cell.formula !== undefined) {
          hasFormulas = true;
          if (cell.dataType === 'error') formulaErrorCount++;
          else if (cell.hasCachedValue === false) missingCachedFormulaCount++;
        } else if (cell.dataType === 'error') {
          formulaErrorCount++;
        }
      }
      endRow = cur.rowNumber;
      j++;
    }

    const width = endCol - startCol + 1;
    const rawHeaders = Array.from({ length: width }, (_, k) =>
      (rawHeaderTexts[startCol + k] || '').trim()
    );
    const headers = rawHeaders.map((h, k) => h || `Column ${startCol + k + 1}`);
    const sampleRows = dataRows.slice(0, 8).map((dr) =>
      Array.from({ length: width }, (_, k) => dr.cells[startCol + k]?.formattedText.trim() ?? '')
    );

    const confidence = Math.min(
      0.99,
      Number(
        (
          0.35 +
          Math.min(0.4, headerKwCount * 0.08) +
          (dataRows.length > 0 ? 0.15 : -0.15) +
          (isHeader ? 0.08 : 0)
        ).toFixed(2)
      )
    );

    tables.push({
      tableId: `${sheetName}::T${tableSeq++}`,
      sheetName,
      startRow: headerRow.rowNumber,
      endRow,
      startCol,
      endCol,
      headerRowNumber: headerRow.rowNumber,
      headerRowIdx: headerRow.rowNumber - 1,
      headers,
      rawHeaders,
      dataRowCount: dataRows.length,
      subtotalRowNumbers,
      repeatedHeaderRowNumbers,
      sectionBannerRowNumbers,
      sampleRows,
      bannerContext: [...recentBanners],
      hasFormulas,
      formulaErrorCount,
      missingCachedFormulaCount,
      confidence: Math.max(0.1, confidence),
    });

    recentBanners.length = 0;
    i = j;
  }

  // Fallback for key-value Abstract/Summary sheets that have no multi-column header row
  if (tables.length === 0 && nonBlankRows.length >= 2) {
    const first = nonBlankRows[0];
    const last = nonBlankRows[nonBlankRows.length - 1];
    const width = Math.max(
      ...nonBlankRows.map((r) => {
        const lastNonEmpty = r.cells.reduce((acc, c, idx) => (c.formattedText.trim() ? idx : acc), -1);
        return lastNonEmpty + 1;
      })
    );
    if (width >= 2) {
      tables.push({
        tableId: `${sheetName}::T1`,
        sheetName,
        startRow: first.rowNumber,
        endRow: last.rowNumber,
        startCol: 0,
        endCol: width - 1,
        headerRowNumber: first.rowNumber,
        headerRowIdx: first.rowNumber - 1,
        headers: Array.from({ length: width }, (_, k) => first.cells[k]?.formattedText.trim() || `Column ${k + 1}`),
        rawHeaders: Array.from({ length: width }, (_, k) => first.cells[k]?.formattedText.trim() || ''),
        dataRowCount: Math.max(0, nonBlankRows.length - 1),
        subtotalRowNumbers: nonBlankRows.filter(looksLikeSubtotalRow).map((r) => r.rowNumber),
        repeatedHeaderRowNumbers: [],
        sectionBannerRowNumbers: nonBlankRows.filter((r) => looksLikeBannerRow(r, width)).map((r) => r.rowNumber),
        sampleRows: nonBlankRows
          .slice(1, 9)
          .map((dr) => Array.from({ length: width }, (_, k) => dr.cells[k]?.formattedText.trim() ?? '')),
        bannerContext: [],
        hasFormulas: nonBlankRows.some((r) => r.cells.some((c) => c.formula !== undefined)),
        formulaErrorCount: nonBlankRows.reduce(
          (s, r) => s + r.cells.filter((c) => c.dataType === 'error').length,
          0
        ),
        missingCachedFormulaCount: nonBlankRows.reduce(
          (s, r) => s + r.cells.filter((c) => c.formula !== undefined && c.hasCachedValue === false).length,
          0
        ),
        confidence: 0.35,
      });
    } else {
      warnings.push({
        code: 'NO_TABLE_DETECTED',
        sheetName,
        message: `Sheet "${sheetName}" contains content but no structured table was detected.`,
      });
    }
  }

  if (tables.length > 1) {
    warnings.push({
      code: 'MULTIPLE_TABLES_DETECTED',
      sheetName,
      message: `Sheet "${sheetName}" contains ${tables.length} distinct table candidates.`,
    });
  }

  return { tables, warnings };
}

/**
 * ENGINE 1 — Complete Workbook Scanner
 * Inspects every worksheet, merge region, formula, cached value, error cell,
 * banner line, subtotal/repeated header, and multiple table candidates.
 * Strictly read-only: NEVER writes to the database or executes macros/formulas.
 */
export function scanWorkbook(buffer: Buffer, fileName: string): WorkbookScanResult {
  const format = detectAndValidateWorkbookFormat(buffer, fileName);
  const fileHashSha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  let wb: XLSX.WorkBook;
  try {
    wb =
      format === 'csv'
        ? XLSX.read(buffer.toString('utf-8'), {
            type: 'string',
            cellDates: true,
            cellNF: true,
            raw: true,
          })
        : XLSX.read(buffer, {
            type: 'buffer',
            cellFormula: true,
            cellDates: true,
            cellNF: true,
            sheetStubs: true,
            bookVBA: false,
          });
  } catch (err) {
    throw new Error(
      `Malformed workbook: unable to read file (${err instanceof Error ? err.message : 'parse error'}).`
    );
  }

  if (!wb.SheetNames || wb.SheetNames.length === 0) {
    throw new Error('Malformed workbook: no readable worksheet found.');
  }
  if (wb.SheetNames.length > BOQ_ENGINE_LIMITS.MAX_SHEETS) {
    throw new Error(
      `Workbook contains ${wb.SheetNames.length} worksheets, exceeding limit of ${BOQ_ENGINE_LIMITS.MAX_SHEETS}.`
    );
  }

  const wbMetaSheets = wb.Workbook?.Sheets ?? [];
  const hasExternalLinks = Boolean(
    format === 'xlsx' && buffer.toString('latin1').includes('xl/externalLinks/')
  );

  const globalWarnings: ScanWarning[] = [];
  if (hasExternalLinks) {
    globalWarnings.push({
      code: 'EXTERNAL_LINK_DETECTED',
      sheetName: '*',
      message: 'Workbook references external links; external links are never fetched or evaluated.',
    });
  }

  const worksheets: ScannedWorksheet[] = [];

  for (let sIdx = 0; sIdx < wb.SheetNames.length; sIdx++) {
    const sheetName = wb.SheetNames[sIdx];
    const ws = wb.Sheets[sheetName];
    const isHidden = Boolean(wbMetaSheets[sIdx]?.Hidden && wbMetaSheets[sIdx].Hidden !== 0);
    const sheetWarnings: ScanWarning[] = [];

    if (isHidden) {
      sheetWarnings.push({
        code: 'HIDDEN_WORKSHEET',
        sheetName,
        message: `Worksheet "${sheetName}" is hidden in the source workbook.`,
      });
    }

    const ref = ws?.['!ref'] || null;
    if (!ws || !ref) {
      sheetWarnings.push({
        code: 'EMPTY_WORKSHEET',
        sheetName,
        message: `Worksheet "${sheetName}" is empty.`,
      });
      worksheets.push({
        sheetName,
        sheetIndex: sIdx,
        isHidden,
        dimensionsRef: null,
        totalRows: 0,
        totalCols: 0,
        merges: [],
        bannerLines: [],
        tables: [],
        rows: [],
        formulaCount: 0,
        formulaErrorCells: [],
        missingCachedFormulaCells: [],
        isEmpty: true,
        warnings: sheetWarnings,
      });
      globalWarnings.push(...sheetWarnings);
      continue;
    }

    const range = XLSX.utils.decode_range(ref);
    let totalRows = range.e.r + 1;
    let totalCols = range.e.c + 1;

    if (totalRows > BOQ_ENGINE_LIMITS.MAX_ROWS_PER_SHEET) {
      sheetWarnings.push({
        code: 'ROW_LIMIT_TRUNCATED',
        sheetName,
        message: `Worksheet "${sheetName}" has ${totalRows} rows; scanned first ${BOQ_ENGINE_LIMITS.MAX_ROWS_PER_SHEET} rows.`,
      });
      totalRows = BOQ_ENGINE_LIMITS.MAX_ROWS_PER_SHEET;
    }
    if (totalCols > BOQ_ENGINE_LIMITS.MAX_COLS_PER_SHEET) {
      sheetWarnings.push({
        code: 'COL_LIMIT_TRUNCATED',
        sheetName,
        message: `Worksheet "${sheetName}" has ${totalCols} columns; scanned first ${BOQ_ENGINE_LIMITS.MAX_COLS_PER_SHEET} columns.`,
      });
      totalCols = BOQ_ENGINE_LIMITS.MAX_COLS_PER_SHEET;
    }

    // Build merged region metadata + fast coordinate lookup
    const merges: MergedRegion[] = [];
    const mergeLookup = new Map<string, MergedRegion>();
    for (const m of ws['!merges'] ?? []) {
      const mRef = XLSX.utils.encode_range(m);
      const topLeftRef = toA1Ref(m.s.r + 1, m.s.c);
      const topLeftVal = ws[topLeftRef]?.v !== undefined ? String(ws[topLeftRef].v).trim() : '';
      const region: MergedRegion = {
        ref: mRef,
        startRow: m.s.r + 1,
        endRow: m.e.r + 1,
        startCol: m.s.c,
        endCol: m.e.c,
        topLeftValue: topLeftVal,
      };
      merges.push(region);
      for (let r = region.startRow; r <= Math.min(region.endRow, totalRows); r++) {
        for (let c = region.startCol; c <= Math.min(region.endCol, totalCols - 1); c++) {
          mergeLookup.set(toA1Ref(r, c), region);
        }
      }
    }

    const fullRowMergeRows = new Set<number>();
    for (const m of merges) {
      if (m.startRow === m.endRow && m.endCol - m.startCol + 1 >= Math.max(3, Math.floor(totalCols * 0.6))) {
        fullRowMergeRows.add(m.startRow);
      }
    }

    const rows: ScannedRow[] = [];
    const formulaErrorCells: ScannedWorksheet['formulaErrorCells'] = [];
    const missingCachedFormulaCells: ScannedWorksheet['missingCachedFormulaCells'] = [];
    let formulaCount = 0;

    for (let r0 = 0; r0 < totalRows; r0++) {
      const row1 = r0 + 1;
      const cells: ScannedCell[] = [];
      let nonEmptyCount = 0;

      for (let c0 = 0; c0 < totalCols; c0++) {
        const cell = buildCell(ws, row1, c0, mergeLookup);
        cells.push(cell);
        if (cell.dataType !== 'empty' || cell.formula !== undefined) nonEmptyCount++;
        if (cell.formula !== undefined) {
          formulaCount++;
          if (cell.dataType === 'error') {
            formulaErrorCells.push({
              ref: cell.ref,
              formula: cell.formula,
              errorToken: cell.errorToken || '#ERROR!',
            });
            sheetWarnings.push({
              code: 'FORMULA_ERROR',
              sheetName,
              cellRef: cell.ref,
              rowNumber: row1,
              message: `Formula error ${cell.errorToken} at ${sheetName}!${cell.ref} (=${cell.formula}).`,
            });
          } else if (cell.hasCachedValue === false) {
            missingCachedFormulaCells.push({ ref: cell.ref, formula: cell.formula });
            sheetWarnings.push({
              code: 'FORMULA_MISSING_CACHE',
              sheetName,
              cellRef: cell.ref,
              rowNumber: row1,
              message: `Formula at ${sheetName}!${cell.ref} (=${cell.formula}) has no cached value.`,
            });
          }
        } else if (cell.dataType === 'error') {
          formulaErrorCells.push({
            ref: cell.ref,
            errorToken: cell.errorToken || '#ERROR!',
          });
          sheetWarnings.push({
            code: 'FORMULA_ERROR',
            sheetName,
            cellRef: cell.ref,
            rowNumber: row1,
            message: `Error token ${cell.errorToken} at ${sheetName}!${cell.ref}.`,
          });
        }
      }

      rows.push({
        rowNumber: row1,
        cells,
        nonEmptyCount,
        isBlank: nonEmptyCount === 0,
        isFullRowMerge: fullRowMergeRows.has(row1),
        rowHint: nonEmptyCount === 0 ? 'blank' : 'data',
      });
    }

    // Trim trailing blank rows to keep staged JSON lean
    while (rows.length > 0 && rows[rows.length - 1].isBlank) {
      rows.pop();
    }

    const isEmpty = rows.every((r) => r.isBlank);
    if (isEmpty) {
      sheetWarnings.push({
        code: 'EMPTY_WORKSHEET',
        sheetName,
        message: `Worksheet "${sheetName}" has no non-empty cells.`,
      });
    }

    const { tables, warnings: tableWarnings } = isEmpty
      ? { tables: [], warnings: [] }
      : detectTablesInSheet(sheetName, rows, totalCols, merges);
    sheetWarnings.push(...tableWarnings);

    const bannerLines = rows
      .filter((r) => r.rowHint === 'banner')
      .map((r) => ({
        rowNumber: r.rowNumber,
        text: r.cells.find((c) => c.formattedText.trim())?.formattedText.trim() || '',
      }))
      .filter((b) => b.text !== '');

    worksheets.push({
      sheetName,
      sheetIndex: sIdx,
      isHidden,
      dimensionsRef: ref,
      totalRows,
      totalCols,
      merges,
      bannerLines,
      tables,
      rows,
      formulaCount,
      formulaErrorCells,
      missingCachedFormulaCells,
      isEmpty,
      warnings: sheetWarnings,
    });
    globalWarnings.push(...sheetWarnings);
  }

  return {
    fileName,
    format,
    fileSizeBytes: buffer.length,
    fileHashSha256,
    sheetCount: worksheets.length,
    hasHiddenSheets: worksheets.some((w) => w.isHidden),
    hasMacrosRejected: false,
    hasExternalLinks,
    worksheets,
    warnings: globalWarnings,
    scannedAt: new Date().toISOString(),
  };
}
