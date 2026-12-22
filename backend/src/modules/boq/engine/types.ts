export const BOQ_ENGINE_LIMITS = {
  MAX_FILE_BYTES: 20 * 1024 * 1024, // 20 MB
  MAX_SHEETS: 30,
  MAX_ROWS_PER_SHEET: 10000,
  MAX_COLS_PER_SHEET: 120,
  MAX_COMMIT_ITEMS: 5000,
  IMPORT_BATCH_TTL_DAYS: 7,
  AMOUNT_TOLERANCE: 1.0,
} as const;

export type SupportedWorkbookFormat = 'xlsx' | 'xls' | 'csv';

export type CellPrimitive = string | number | boolean | null;

export interface ScannedCell {
  row: number; // 1-based Excel row number
  col: number; // 0-based column index
  ref: string; // e.g. "B4"
  rawValue: CellPrimitive;
  formattedText: string;
  dataType: 'empty' | 'string' | 'number' | 'boolean' | 'date' | 'error';
  formula?: string;
  hasCachedValue?: boolean;
  errorToken?: string;
  numberFormat?: string;
  isMergedOrigin?: boolean;
  mergeRange?: string;
}

export interface MergedRegion {
  ref: string; // e.g. "A1:F1"
  startRow: number; // 1-based
  endRow: number;
  startCol: number; // 0-based
  endCol: number;
  topLeftValue: string;
}

export interface ScannedRow {
  rowNumber: number; // 1-based Excel row number
  cells: ScannedCell[];
  nonEmptyCount: number;
  isBlank: boolean;
  isFullRowMerge: boolean;
  rowHint: 'blank' | 'banner' | 'header_candidate' | 'subtotal_total' | 'repeated_header' | 'data';
}

export interface ScannedTableCandidate {
  tableId: string; // e.g. "BOQ::T1"
  sheetName: string;
  startRow: number; // 1-based inclusive (header row)
  endRow: number; // 1-based inclusive (last row in table)
  startCol: number; // 0-based inclusive
  endCol: number; // 0-based inclusive
  headerRowNumber: number; // 1-based
  headerRowIdx: number; // 0-based index into sheet rows
  headers: string[];
  rawHeaders: string[];
  dataRowCount: number;
  subtotalRowNumbers: number[];
  repeatedHeaderRowNumbers: number[];
  sectionBannerRowNumbers: number[];
  sampleRows: string[][];
  bannerContext: string[]; // nearby merged titles/banners above table (e.g. "Item 1001: ...")
  hasFormulas: boolean;
  formulaErrorCount: number;
  missingCachedFormulaCount: number;
  confidence: number;
}

export interface ScannedWorksheet {
  sheetName: string;
  sheetIndex: number;
  isHidden: boolean;
  dimensionsRef: string | null;
  totalRows: number;
  totalCols: number;
  merges: MergedRegion[];
  bannerLines: Array<{ rowNumber: number; text: string }>;
  tables: ScannedTableCandidate[];
  rows: ScannedRow[]; // capped at MAX_ROWS_PER_SHEET, excludes empty trailing rows
  formulaCount: number;
  formulaErrorCells: Array<{ ref: string; formula?: string; errorToken: string }>;
  missingCachedFormulaCells: Array<{ ref: string; formula: string }>;
  isEmpty: boolean;
  warnings: ScanWarning[];
}

export interface ScanWarning {
  code:
    | 'EMPTY_WORKSHEET'
    | 'HIDDEN_WORKSHEET'
    | 'FORMULA_ERROR'
    | 'FORMULA_MISSING_CACHE'
    | 'ROW_LIMIT_TRUNCATED'
    | 'COL_LIMIT_TRUNCATED'
    | 'REPEATED_HEADER_DETECTED'
    | 'SUBTOTAL_ROW_DETECTED'
    | 'MULTIPLE_TABLES_DETECTED'
    | 'NO_TABLE_DETECTED'
    | 'EXTERNAL_LINK_DETECTED';
  sheetName: string;
  cellRef?: string;
  rowNumber?: number;
  message: string;
}

export interface WorkbookScanResult {
  fileName: string;
  format: SupportedWorkbookFormat;
  fileSizeBytes: number;
  fileHashSha256: string;
  sheetCount: number;
  hasHiddenSheets: boolean;
  hasMacrosRejected: boolean;
  hasExternalLinks: boolean;
  worksheets: ScannedWorksheet[];
  warnings: ScanWarning[];
  scannedAt: string;
}

// ── Engine 2: Worksheet Classification ──

export type WorksheetCategory =
  | 'MAIN_BOQ'
  | 'BOQ_CONTINUATION'
  | 'FINANCIAL_ABSTRACT'
  | 'SUMMARY'
  | 'MEASUREMENT_DETAILS'
  | 'EXTRA_NON_BOQ'
  | 'RATE_ANALYSIS'
  | 'MATERIAL_SCHEDULE'
  | 'REFERENCE_CATALOG'
  | 'SUPPORTING_INFO'
  | 'BUDGET_INTERNAL'
  | 'UNKNOWN';

export interface WorksheetClassification {
  sheetName: string;
  tableId: string;
  category: WorksheetCategory;
  confidence: number; // 0..1
  includeAsBoqItems: boolean;
  includeAsSchedule: boolean;
  isNonBoq: boolean;
  userOverridden: boolean;
  evidence: string[];
  alternateCategories: Array<{ category: WorksheetCategory; confidence: number }>;
}

// ── Engine 3: Column Recognition & Mapping ──

export type CanonicalBoqField =
  | 'itemNo'
  | 'itemCode'
  | 'dsrCode'
  | 'section'
  | 'description'
  | 'unit'
  | 'contractQuantity' // maps to BoqItem.plannedQuantity
  | 'previousQuantity' // informational / RA context — NEVER merged into contractQuantity
  | 'currentQuantity' // informational / RA context
  | 'cumulativeQuantity' // informational / RA context
  | 'balanceQuantity' // informational / RA context
  | 'unitRate'
  | 'suppliedAmount'
  | 'pricingType'
  | 'plannedStartDate'
  | 'plannedEndDate'
  | 'periodStart'
  | 'periodEnd'
  | 'isNonBoq'
  | 'nos'
  | 'length'
  | 'breadth'
  | 'depth'
  | 'chainageFrom'
  | 'chainageTo'
  | 'side'
  | 'rfiNumber'
  | 'remarks';

export type ColumnMappingStatus =
  | 'CONFIRMED'
  | 'HIGH_CONFIDENCE'
  | 'LOW_CONFIDENCE'
  | 'UNKNOWN'
  | 'CONFLICT';

export type InferredColumnType = 'empty' | 'text' | 'integer' | 'number' | 'date' | 'boolean' | 'mixed';

export interface ColumnMappingCandidate {
  colIndex: number;
  header: string;
  normalizedHeader: string;
  targetField: CanonicalBoqField | null;
  status: ColumnMappingStatus;
  confidence: number; // 0..1
  inferredType: InferredColumnType;
  sampleValues: string[];
  evidence: string[];
  alternativeFields: Array<{ field: CanonicalBoqField; confidence: number }>;
  conflictWithCols?: number[];
}

export interface TableColumnMapping {
  tableId: string;
  sheetName: string;
  headerRowIdx: number;
  columns: ColumnMappingCandidate[];
  hasConflicts: boolean;
  missingRequiredFields: CanonicalBoqField[];
}

// ── Engine 4: Dynamic Field Registry ──

export type CustomFieldDataType = 'TEXT' | 'INTEGER' | 'NUMBER' | 'DATE' | 'BOOLEAN';

export type CustomFieldCategory =
  | 'CLASSIFICATION'
  | 'LOCATION'
  | 'SPECIFICATION'
  | 'DATE'
  | 'QUANTITY'
  | 'NUMERIC'
  | 'REFERENCE'
  | 'TEXT';

export type CustomFieldAnalyticsMode = 'NONE' | 'FILTER' | 'GROUP_BY' | 'SUM_SAME_UNIT';

export interface CustomFieldCandidate {
  tableId: string;
  sheetName: string;
  colIndex: number;
  fieldKey: string;
  displayName: string;
  sourceColumn: string;
  dataType: CustomFieldDataType;
  category: CustomFieldCategory;
  allowedAnalytics: CustomFieldAnalyticsMode;
  preserve: boolean;
  sampleValues: string[];
  emptyCount: number;
  invalidCount: number;
  userConfigured: boolean;
}

export interface CustomAttributeValue {
  raw: string;
  typed: string | number | boolean | null;
  dataType: CustomFieldDataType;
  valid: boolean;
  error?: string;
}

// ── Engine 5: Multi-Sheet Relationship Engine ──

export type RelationshipType =
  | 'BOQ_TO_MEASUREMENT'
  | 'BOQ_TO_SCHEDULE'
  | 'BOQ_TO_ABSTRACT'
  | 'BOQ_TO_EXTRA_ITEMS'
  | 'BOQ_TO_MATERIAL_SCHEDULE'
  | 'CONTINUATION_OF_BOQ';

export type RelationshipStatus = 'SUGGESTED' | 'CONFIRMED' | 'AMBIGUOUS' | 'UNLINKED' | 'REJECTED';

export interface SheetRelationship {
  relationshipId: string;
  type: RelationshipType;
  sourceSheet: string;
  sourceTableId: string;
  targetSheet: string;
  targetTableId: string;
  matchKey: 'BANNER_ITEM_REF' | 'ITEM_CODE' | 'ITEM_NO' | 'SECTION_TITLE' | 'DESCRIPTION_SIMILARITY' | 'SUMMARY_TOTAL';
  matchedCount: number;
  unmatchedCount: number;
  ambiguousCount: number;
  confidence: number;
  status: RelationshipStatus;
  evidence: string[];
  sampleMatches: Array<{ sourceRef: string; targetItemCode: string; detail: string }>;
  unmatchedSamples: string[];
}

// ── Engine 6: Validation Engine ──

export type ValidationStatus = 'VALID' | 'WARNING' | 'REQUIRES_REVIEW' | 'INVALID';

export type BoqPricingTypeValue =
  | 'UNIT_RATE'
  | 'LUMP_SUM'
  | 'PERCENTAGE'
  | 'PROVISIONAL_SUM'
  | 'DAYWORK';

export interface ValidationIssue {
  sheetName: string;
  tableId: string;
  rowNumber: number;
  colIndex?: number;
  cellRef?: string;
  itemCode: string;
  field?: string;
  code:
    | 'INVALID_SHEET'
    | 'UNMATCHED_CATALOG'
    | 'AMBIGUOUS_CATALOG'
    | 'AMBIGUOUS_UNIT'
    | 'DIMENSION_MISMATCH'
    | 'MATH_MISMATCH'
    | 'INVALID_NUMERIC'
    | 'NEGATIVE_VALUE'
    | 'OVERFLOW_PRECISION'
    | 'MISSING_FIELD'
    | 'DUPLICATE_ITEM_CODE'
    | 'DUPLICATE_ITEM_DISAMBIGUATED'
    | 'FORMULA_ERROR'
    | 'FORMULA_MISSING_CACHE'
    | 'UNPRICED_TENDER_ITEM'
    | 'SUBTOTAL_SKIPPED'
    | 'REPEATED_HEADER_SKIPPED'
    | 'CUSTOM_FIELD_TYPE_ERROR'
    | 'UNLINKED_REFERENCE'
    | 'ABSTRACT_TOTAL_MISMATCH';
  status: ValidationStatus;
  severity: 'ERROR' | 'AMBIGUOUS' | 'WARNING'; // backward-compatible severity mapping
  originalValue?: string;
  expectedValue?: string;
  message: string;
  suggestedValue?: string;
}

export interface ValidatedBoqRow {
  rowKey: string; // e.g. "BOQ::T1::R6"
  sheetName: string;
  tableId: string;
  rowNumber: number;
  sectionName: string;
  itemNo: number;
  itemCode: string; // canonical unique code within version
  externalItemCode: string; // original contractor code preserved verbatim
  dsrCode: string | null;
  description: string;
  rawUnit: string;
  unit: string;
  plannedQuantity: number;
  unitRate: number;
  suppliedAmount: number | null;
  calculatedAmount: number;
  amountDifference: number | null;
  plannedAmount: number; // committed amount
  pricingType: BoqPricingTypeValue;
  isNonBoq: boolean;
  plannedStartDate: string | null;
  plannedEndDate: string | null;
  catalogMatchStatus: 'EXACT' | 'UNMATCHED' | 'AMBIGUOUS' | 'CUSTOM_OTHER';
  catalogSuggestions: Array<{ dsrCode: string; description: string; unit: string }>;
  customAttributes: Record<string, CustomAttributeValue>;
  validationStatus: ValidationStatus;
  reviewed: boolean;
  issues: ValidationIssue[];
  excluded: boolean;
  extraQuantities?: {
    previousQuantity?: number | null;
    currentQuantity?: number | null;
    cumulativeQuantity?: number | null;
    balanceQuantity?: number | null;
  };
}

export interface ValidatedScheduleRow {
  sheetName: string;
  tableId: string;
  rowNumber: number;
  itemCode: string;
  periodStart: string;
  periodEnd: string;
  plannedQty: number;
  plannedAmount: number;
  notes?: string | null;
}

export interface ValidationSummary {
  totalRows: number;
  validRows: number;
  warningRows: number;
  reviewRows: number;
  reviewedRows: number;
  invalidRows: number;
  excludedRows: number;
  skippedSubtotals: number;
  skippedRepeatedHeaders: number;
  totalContractPlannedAmount: number;
  totalNonBoqAmount: number;
  abstractComparison?: {
    abstractSheet: string;
    abstractTotal: number;
    itemsTotal: number;
    difference: number;
    matches: boolean;
  } | null;
  hasBlockingErrors: boolean;
  hasAmbiguities: boolean;
}

export interface FullValidationResult {
  items: ValidatedBoqRow[];
  schedules: ValidatedScheduleRow[];
  sections: string[];
  issues: ValidationIssue[];
  summary: ValidationSummary;
}

// ── Engine 7: Import Configuration & Version Diff ──

export interface UserImportConfiguration {
  classifications: Array<{
    tableId: string;
    category: WorksheetCategory;
    includeAsBoqItems: boolean;
    includeAsSchedule: boolean;
    isNonBoq: boolean;
  }>;
  mappings: Array<{
    tableId: string;
    headerRowIdx?: number;
    columnOverrides: Array<{
      colIndex: number;
      targetField: CanonicalBoqField | null;
    }>;
  }>;
  customFields: Array<{
    tableId: string;
    colIndex: number;
    fieldKey: string;
    displayName: string;
    dataType: CustomFieldDataType;
    category: CustomFieldCategory;
    allowedAnalytics: CustomFieldAnalyticsMode;
    preserve: boolean;
  }>;
  relationships: Array<{
    relationshipId: string;
    status: RelationshipStatus;
  }>;
  rowOverrides?: Array<{
    rowKey: string;
    excluded?: boolean;
    reviewed?: boolean;
    itemCode?: string;
    description?: string;
    unit?: string;
    plannedQuantity?: number;
    unitRate?: number;
    pricingType?: BoqPricingTypeValue;
    isNonBoq?: boolean;
    sectionName?: string;
  }>;
}

export type VersionDiffChangeType =
  | 'ADDED'
  | 'REMOVED'
  | 'QTY_CHANGED'
  | 'RATE_CHANGED'
  | 'DESC_CHANGED'
  | 'SECTION_CHANGED'
  | 'MODIFIED_MULTIPLE'
  | 'UNCHANGED'
  | 'AMBIGUOUS_MATCH';

export interface VersionDiffEntry {
  changeType: VersionDiffChangeType;
  lineageId: string | null;
  itemCode: string;
  previousItemId?: string;
  previousCode?: string;
  previousDescription?: string;
  previousSection?: string;
  previousQty?: number;
  previousRate?: number;
  previousAmount?: number;
  newDescription?: string;
  newSection?: string;
  newQty?: number;
  newRate?: number;
  newAmount?: number;
  qtyDelta?: number;
  amountDelta?: number;
  matchEvidence?: string;
}

export interface VersionDiffSummary {
  baseVersionId: string | null;
  baseVersionNumber: number | null;
  baseIsBaseline: boolean;
  addedCount: number;
  removedCount: number;
  changedCount: number;
  unchangedCount: number;
  ambiguousCount: number;
  previousTotalAmount: number;
  newTotalAmount: number;
  amountDelta: number;
  entries: VersionDiffEntry[];
}
