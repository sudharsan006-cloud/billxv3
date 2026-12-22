import {
  CustomAttributeValue,
  CustomFieldAnalyticsMode,
  CustomFieldCandidate,
  CustomFieldCategory,
  CustomFieldDataType,
  ScannedTableCandidate,
  ScannedWorksheet,
  TableColumnMapping,
} from './types';
import { inferColumnDataType } from './columnMapper';

export function slugifyFieldKey(displayName: string): string {
  const slug = displayName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return slug || 'custom_field';
}

function inferCategory(header: string, dataType: CustomFieldDataType): CustomFieldCategory {
  const h = header.toLowerCase();
  if (
    /\b(pier|floor|level|chainage|road section|location|span|block|wing|zone|grid)\b/.test(h)
  ) {
    return 'LOCATION';
  }
  if (
    /\b(grade|spec|specification|standard|mix|class|material type|dia|diameter)\b/.test(h)
  ) {
    return 'SPECIFICATION';
  }
  if (
    /\b(drawing|dwg|ref|reference|doc|document|clause|hsn|sac)\b/.test(h)
  ) {
    return 'REFERENCE';
  }
  if (
    /\b(type|group|category|package|phase|stage|trade|discipline)\b/.test(h)
  ) {
    return 'CLASSIFICATION';
  }
  if (dataType === 'DATE' || /\bdate\b/.test(h)) return 'DATE';
  if (/\b(qty|quantity|weight|volume)\b/.test(h)) {
    return 'QUANTITY';
  }
  if (dataType === 'NUMBER' || dataType === 'INTEGER') return 'NUMERIC';
  return 'TEXT';
}

function defaultAnalyticsMode(category: CustomFieldCategory): CustomFieldAnalyticsMode {
  // Never default unfamiliar numeric/rate/quantity columns to SUM!
  if (category === 'CLASSIFICATION' || category === 'LOCATION' || category === 'SPECIFICATION') {
    return 'GROUP_BY';
  }
  if (category === 'REFERENCE' || category === 'DATE') {
    return 'FILTER';
  }
  return 'NONE';
}

function mapInferredToFieldType(inferred: ReturnType<typeof inferColumnDataType>): CustomFieldDataType {
  switch (inferred) {
    case 'integer':
      return 'INTEGER';
    case 'number':
      return 'NUMBER';
    case 'date':
      return 'DATE';
    case 'boolean':
      return 'BOOLEAN';
    default:
      return 'TEXT';
  }
}

export function parseCustomAttributeValue(
  raw: string,
  dataType: CustomFieldDataType
): CustomAttributeValue {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { raw: '', typed: null, dataType, valid: true };
  }

  switch (dataType) {
    case 'TEXT':
      return { raw: trimmed, typed: trimmed, dataType, valid: true };

    case 'BOOLEAN': {
      const lower = trimmed.toLowerCase();
      if (['true', 'yes', 'y', '1'].includes(lower)) {
        return { raw: trimmed, typed: true, dataType, valid: true };
      }
      if (['false', 'no', 'n', '0'].includes(lower)) {
        return { raw: trimmed, typed: false, dataType, valid: true };
      }
      return {
        raw: trimmed,
        typed: null,
        dataType,
        valid: false,
        error: `Expected boolean (true/false/yes/no), got "${trimmed}".`,
      };
    }

    case 'INTEGER':
    case 'NUMBER': {
      const stripped = trimmed.replace(/[₹$€£,\s]/g, '').replace(/^(inr|rs\.?)/i, '');
      const parenNeg = /^\(([0-9]+(?:\.[0-9]+)?)\)$/.exec(stripped);
      const numStr = parenNeg ? `-${parenNeg[1]}` : stripped;
      const num = Number(numStr);
      if (!numStr || !Number.isFinite(num)) {
        return {
          raw: trimmed,
          typed: null,
          dataType,
          valid: false,
          error: `Expected ${dataType.toLowerCase()}, got "${trimmed}".`,
        };
      }
      if (dataType === 'INTEGER' && !Number.isInteger(num)) {
        return {
          raw: trimmed,
          typed: null,
          dataType,
          valid: false,
          error: `Expected whole integer, got "${trimmed}".`,
        };
      }
      return { raw: trimmed, typed: num, dataType, valid: true };
    }

    case 'DATE': {
      if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
        const d = new Date(`${trimmed}T00:00:00.000Z`);
        if (!Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === trimmed) {
          return { raw: trimmed, typed: trimmed, dataType, valid: true };
        }
      }
      const dm = /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/.exec(trimmed);
      if (dm) {
        const day = Number(dm[1]);
        const month = Number(dm[2]);
        let year = Number(dm[3]);
        if (year < 100) year += 2000;
        if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
          const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
          const d = new Date(`${iso}T00:00:00.000Z`);
          if (!Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso) {
            return { raw: trimmed, typed: iso, dataType, valid: true };
          }
        }
      }
      return {
        raw: trimmed,
        typed: null,
        dataType,
        valid: false,
        error: `Expected valid date (YYYY-MM-DD or DD/MM/YYYY), got "${trimmed}".`,
      };
    }
  }
}

/**
 * ENGINE 4 — Dynamic Field Registry
 * Detects unfamiliar unmapped contractor columns and builds typed custom field candidates
 * while preserving original raw values and disallowing unsafe default numeric aggregation.
 */
export function detectCustomFieldCandidates(
  ws: ScannedWorksheet,
  table: ScannedTableCandidate,
  mapping: TableColumnMapping,
  existingOverrides?: Array<{
    tableId: string;
    colIndex: number;
    fieldKey: string;
    displayName: string;
    dataType: CustomFieldDataType;
    category: CustomFieldCategory;
    allowedAnalytics: CustomFieldAnalyticsMode;
    preserve: boolean;
  }>
): CustomFieldCandidate[] {
  const candidates: CustomFieldCandidate[] = [];
  const usedKeys = new Set<string>();
  const dataRows = ws.rows.filter(
    (r) =>
      r.rowNumber > table.headerRowNumber &&
      r.rowNumber <= table.endRow &&
      r.rowHint === 'data'
  );

  const overrideMap = new Map<string, NonNullable<typeof existingOverrides>[number]>();
  for (const ov of existingOverrides ?? []) {
    overrideMap.set(`${ov.tableId}::${ov.colIndex}`, ov);
  }

  for (const col of mapping.columns) {
    // Only unmapped/unknown columns become custom field candidates
    if (col.targetField !== null) continue;

    const allValues = dataRows.map((r) => r.cells[col.colIndex]?.formattedText?.trim() ?? '');
    const nonEmpty = allValues.filter(Boolean);
    const ov = overrideMap.get(`${table.tableId}::${col.colIndex}`);

    // Skip completely empty unnamed trailing columns unless explicitly configured
    if (!ov && nonEmpty.length === 0 && /^column \d+$/i.test(col.header.trim())) {
      continue;
    }

    const baseKey = ov?.fieldKey ? slugifyFieldKey(ov.fieldKey) : slugifyFieldKey(col.header);
    let fieldKey = baseKey;
    let suffix = 2;
    while (usedKeys.has(fieldKey)) {
      fieldKey = `${baseKey}_${suffix++}`;
    }
    usedKeys.add(fieldKey);

    const inferredType = inferColumnDataType(nonEmpty);
    const dataType = ov?.dataType ?? mapInferredToFieldType(inferredType);
    const category = ov?.category ?? inferCategory(col.header, dataType);
    const allowedAnalytics = ov?.allowedAnalytics ?? defaultAnalyticsMode(category);

    let invalidCount = 0;
    for (const v of nonEmpty) {
      if (!parseCustomAttributeValue(v, dataType).valid) {
        invalidCount++;
      }
    }

    candidates.push({
      tableId: table.tableId,
      sheetName: table.sheetName,
      colIndex: col.colIndex,
      fieldKey,
      displayName: ov?.displayName ?? col.header,
      sourceColumn: col.header,
      dataType,
      category,
      allowedAnalytics,
      preserve: ov?.preserve ?? true,
      sampleValues: nonEmpty.slice(0, 5),
      emptyCount: allValues.length - nonEmpty.length,
      invalidCount,
      userConfigured: Boolean(ov),
    });
  }

  return candidates;
}

/**
 * Safeguard ensuring analytics callers cannot sum incompatible or unsafe custom fields.
 */
export function isSafeToSumCustomField(
  allowedAnalytics: CustomFieldAnalyticsMode,
  unitsPresent: string[]
): { safe: boolean; reason?: string } {
  if (allowedAnalytics !== 'SUM_SAME_UNIT') {
    return {
      safe: false,
      reason: `Custom field analytics mode "${allowedAnalytics}" does not permit summation.`,
    };
  }
  const uniqueUnits = new Set(unitsPresent.map((u) => u.trim().toLowerCase()).filter(Boolean));
  if (uniqueUnits.size > 1) {
    return {
      safe: false,
      reason: `Cannot sum custom field across incompatible units: ${Array.from(uniqueUnits).join(', ')}.`,
    };
  }
  return { safe: true };
}
