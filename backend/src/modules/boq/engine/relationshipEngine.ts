import {
  CanonicalBoqField,
  RelationshipStatus,
  ScannedTableCandidate,
  ScannedWorksheet,
  SheetRelationship,
  TableColumnMapping,
  WorkbookScanResult,
  WorksheetClassification,
} from './types';

function normCode(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, '');
}

function getMappedCol(mapping: TableColumnMapping | undefined, field: CanonicalBoqField): number | null {
  if (!mapping) return null;
  const col = mapping.columns.find(
    (c) =>
      c.targetField === field &&
      (c.status === 'CONFIRMED' || c.status === 'HIGH_CONFIDENCE')
  );
  return col ? col.colIndex : null;
}

function extractColumnValues(
  ws: ScannedWorksheet,
  table: ScannedTableCandidate,
  colIndex: number
): string[] {
  return ws.rows
    .filter((r) => r.rowNumber > table.headerRowNumber && r.rowNumber <= table.endRow && r.rowHint === 'data')
    .map((r) => r.cells[colIndex]?.formattedText?.trim() ?? '')
    .filter(Boolean);
}

function extractBannerItemRef(ws: ScannedWorksheet, table: ScannedTableCandidate): string | null {
  const candidates = [...table.bannerContext, ...ws.bannerLines.map((b) => b.text)];
  for (const text of candidates) {
    // e.g. "Item 1001: Sample BOQ Item 1" or "BOQ Item No. 1001 - Earthwork"
    const m = /\bitem\s*(?:no\.?|code|#)?\s*[:\-]?\s*([A-Za-z0-9.\-\/]+)/i.exec(text);
    if (m && m[1]) {
      return m[1].trim();
    }
  }
  return null;
}

function extractSummaryTotalFromAbstract(ws: ScannedWorksheet): number | null {
  // Look for bottom-most Gross / Total / Basic / Contract Total numeric line on Abstract/Summary sheets
  const priorityLabels = [
    /basic\s*(boq|work|total|value)/i,
    /sub[\s-]*total/i,
    /total\s*(boq|contract|amount|cost|work)/i,
    /grand\s*total/i,
  ];
  for (const pattern of priorityLabels) {
    for (const r of ws.rows) {
      const joined = r.cells.map((c) => c.formattedText.trim()).filter(Boolean);
      if (joined.length < 2) continue;
      if (pattern.test(joined[0])) {
        const nums = r.cells
          .filter((c) => c.dataType === 'number' && typeof c.rawValue === 'number')
          .map((c) => c.rawValue as number);
        if (nums.length > 0) {
          return Math.round(nums[nums.length - 1] * 100) / 100;
        }
      }
    }
  }
  return null;
}

/**
 * ENGINE 5 — Multi-Sheet Relationship Engine
 * Discovers candidate cross-sheet links using multi-signal evidence:
 *   - Banner item references (e.g., sheet "10" banner "Item 1001: ...")
 *   - Canonical item codes (checked against target BOQ table, never sole blind proof!)
 *   - Schedule period tables linked by itemCode/itemNo
 *   - Abstract reconciliation totals (NEVER creates duplicate BOQ items)
 *   - Extra/Non-BOQ separation
 */
export function detectSheetRelationships(
  scan: WorkbookScanResult,
  classifications: WorksheetClassification[],
  mappings: Map<string, TableColumnMapping>,
  existingOverrides?: Array<{ relationshipId: string; status: RelationshipStatus }>
): SheetRelationship[] {
  const overrideMap = new Map<string, RelationshipStatus>();
  for (const ov of existingOverrides ?? []) {
    overrideMap.set(ov.relationshipId, ov.status);
  }

  const wsMap = new Map<string, ScannedWorksheet>(scan.worksheets.map((w) => [w.sheetName, w]));
  const tableMap = new Map<string, { ws: ScannedWorksheet; table: ScannedTableCandidate }>();
  for (const ws of scan.worksheets) {
    for (const t of ws.tables) {
      tableMap.set(t.tableId, { ws, table: t });
    }
  }

  const mainBoqClasses = classifications.filter(
    (c) => c.category === 'MAIN_BOQ' && c.includeAsBoqItems
  );
  if (mainBoqClasses.length === 0) {
    return [];
  }

  const primaryBoqClass = mainBoqClasses[0];
  const primaryRef = tableMap.get(primaryBoqClass.tableId);
  if (!primaryRef) return [];

  const primaryMap = mappings.get(primaryBoqClass.tableId);
  const pCodeCol = getMappedCol(primaryMap, 'itemCode');
  const pNoCol = getMappedCol(primaryMap, 'itemNo');
  const pDescCol = getMappedCol(primaryMap, 'description');

  // Collect primary BOQ item keys across all MAIN_BOQ + BOQ_CONTINUATION tables
  const primaryCodes = new Map<string, string>(); // normCode -> displayCode
  const primaryNos = new Map<string, string>(); // normNo -> displayCode
  const primaryTokens = new Map<string, Set<string>>();

  const boqTargetTables = classifications.filter(
    (c) => (c.category === 'MAIN_BOQ' || c.category === 'BOQ_CONTINUATION') && c.includeAsBoqItems
  );

  for (const cls of boqTargetTables) {
    const ref = tableMap.get(cls.tableId);
    if (!ref) continue;
    const mp = mappings.get(cls.tableId);
    const codeCol = getMappedCol(mp, 'itemCode');
    const noCol = getMappedCol(mp, 'itemNo');
    const descCol = getMappedCol(mp, 'description');

    const dataRows = ref.ws.rows.filter(
      (r) => r.rowNumber > ref.table.headerRowNumber && r.rowNumber <= ref.table.endRow && r.rowHint === 'data'
    );
    for (const r of dataRows) {
      const code = codeCol !== null ? r.cells[codeCol]?.formattedText?.trim() || '' : '';
      const no = noCol !== null ? r.cells[noCol]?.formattedText?.trim() || '' : '';
      const desc = descCol !== null ? r.cells[descCol]?.formattedText?.trim() || '' : '';
      const displayCode = code || (no ? `ITEM-${no}` : '');
      if (code) primaryCodes.set(normCode(code), code);
      if (no) primaryNos.set(normCode(no), displayCode);
      if (displayCode && desc) {
        primaryTokens.set(
          displayCode,
          new Set(desc.toLowerCase().split(/\W+/).filter((w) => w.length >= 4))
        );
      }
    }
  }

  const relationships: SheetRelationship[] = [];

  for (const cls of classifications) {
    if (cls.tableId === primaryBoqClass.tableId) continue;
    const src = tableMap.get(cls.tableId);
    if (!src) continue;
    const srcMap = mappings.get(cls.tableId);

    const buildRel = (
      base: Omit<SheetRelationship, 'relationshipId' | 'status'> & { defaultStatus: RelationshipStatus }
    ): SheetRelationship => {
      const relationshipId = `${base.type}::${base.sourceTableId}->${base.targetTableId}`;
      return {
        relationshipId,
        type: base.type,
        sourceSheet: base.sourceSheet,
        sourceTableId: base.sourceTableId,
        targetSheet: base.targetSheet,
        targetTableId: base.targetTableId,
        matchKey: base.matchKey,
        matchedCount: base.matchedCount,
        unmatchedCount: base.unmatchedCount,
        ambiguousCount: base.ambiguousCount,
        confidence: base.confidence,
        status: overrideMap.get(relationshipId) ?? base.defaultStatus,
        evidence: base.evidence,
        sampleMatches: base.sampleMatches,
        unmatchedSamples: base.unmatchedSamples,
      };
    };

    // 1. BOQ Continuation
    if (cls.category === 'BOQ_CONTINUATION') {
      relationships.push(
        buildRel({
          type: 'CONTINUATION_OF_BOQ',
          sourceSheet: cls.sheetName,
          sourceTableId: cls.tableId,
          targetSheet: primaryBoqClass.sheetName,
          targetTableId: primaryBoqClass.tableId,
          matchKey: 'SECTION_TITLE',
          matchedCount: src.table.dataRowCount,
          unmatchedCount: 0,
          ambiguousCount: 0,
          confidence: Math.min(0.95, cls.confidence),
          defaultStatus: cls.includeAsBoqItems ? 'SUGGESTED' : 'UNLINKED',
          evidence: [`Sheet/table "${cls.tableId}" continues BOQ line items from "${primaryBoqClass.sheetName}".`],
          sampleMatches: [],
          unmatchedSamples: [],
        })
      );
      continue;
    }

    // 2. Financial Abstract / Summary (reconciliation only — NEVER creates BOQ items)
    if (cls.category === 'FINANCIAL_ABSTRACT' || cls.category === 'SUMMARY') {
      const total = extractSummaryTotalFromAbstract(src.ws);
      relationships.push(
        buildRel({
          type: 'BOQ_TO_ABSTRACT',
          sourceSheet: cls.sheetName,
          sourceTableId: cls.tableId,
          targetSheet: primaryBoqClass.sheetName,
          targetTableId: primaryBoqClass.tableId,
          matchKey: 'SUMMARY_TOTAL',
          matchedCount: total !== null ? 1 : 0,
          unmatchedCount: total !== null ? 0 : 1,
          ambiguousCount: 0,
          confidence: total !== null ? 0.78 : 0.4,
          defaultStatus: total !== null ? 'SUGGESTED' : 'AMBIGUOUS',
          evidence: [
            total !== null
              ? `Detected summary/abstract figure (${total.toLocaleString('en-IN')}) for reconciliation against BOQ items (never added to BOQ totals).`
              : `Abstract sheet detected; no unambiguous total row identified — manual review recommended.`,
          ],
          sampleMatches: total !== null ? [{ sourceRef: cls.sheetName, targetItemCode: 'TOTAL', detail: `Summary = ${total}` }] : [],
          unmatchedSamples: [],
        })
      );
      continue;
    }

    // 3. Measurement Details (e.g. sheet "10" with banner "Item 1001: ...")
    if (cls.category === 'MEASUREMENT_DETAILS') {
      const bannerRef = extractBannerItemRef(src.ws, src.table);
      const srcCodeCol = getMappedCol(srcMap, 'itemCode');
      const srcNoCol = getMappedCol(srcMap, 'itemNo');

      if (bannerRef && primaryCodes.has(normCode(bannerRef))) {
        const targetCode = primaryCodes.get(normCode(bannerRef))!;
        relationships.push(
          buildRel({
            type: 'BOQ_TO_MEASUREMENT',
            sourceSheet: cls.sheetName,
            sourceTableId: cls.tableId,
            targetSheet: primaryBoqClass.sheetName,
            targetTableId: primaryBoqClass.tableId,
            matchKey: 'BANNER_ITEM_REF',
            matchedCount: src.table.dataRowCount,
            unmatchedCount: 0,
            ambiguousCount: 0,
            confidence: 0.92,
            defaultStatus: 'SUGGESTED',
            evidence: [
              `Sheet "${cls.sheetName}" banner references BOQ item "${bannerRef}" matched to "${targetCode}" in "${primaryBoqClass.sheetName}". Measurement rows will NOT create new BOQ items.`,
            ],
            sampleMatches: [{ sourceRef: `Banner:${bannerRef}`, targetItemCode: targetCode, detail: `${src.table.dataRowCount} measurement row(s)` }],
            unmatchedSamples: [],
          })
        );
        continue;
      }

      if (bannerRef && !primaryCodes.has(normCode(bannerRef))) {
        relationships.push(
          buildRel({
            type: 'BOQ_TO_MEASUREMENT',
            sourceSheet: cls.sheetName,
            sourceTableId: cls.tableId,
            targetSheet: primaryBoqClass.sheetName,
            targetTableId: primaryBoqClass.tableId,
            matchKey: 'BANNER_ITEM_REF',
            matchedCount: 0,
            unmatchedCount: src.table.dataRowCount,
            ambiguousCount: 1,
            confidence: 0.35,
            defaultStatus: 'AMBIGUOUS',
            evidence: [
              `Measurement sheet "${cls.sheetName}" banner references item "${bannerRef}", which was NOT found in "${primaryBoqClass.sheetName}".`,
            ],
            sampleMatches: [],
            unmatchedSamples: [bannerRef],
          })
        );
        continue;
      }

      if (srcCodeCol !== null || srcNoCol !== null) {
        const codes = extractColumnValues(src.ws, src.table, (srcCodeCol ?? srcNoCol)!);
        const matches: SheetRelationship['sampleMatches'] = [];
        const unmatched: string[] = [];
        for (const c of Array.from(new Set(codes))) {
          const hit = primaryCodes.get(normCode(c)) ?? (srcCodeCol === null ? primaryNos.get(normCode(c)) : undefined);
          if (hit) matches.push({ sourceRef: c, targetItemCode: hit, detail: 'Row reference match' });
          else unmatched.push(c);
        }
        const total = matches.length + unmatched.length;
        relationships.push(
          buildRel({
            type: 'BOQ_TO_MEASUREMENT',
            sourceSheet: cls.sheetName,
            sourceTableId: cls.tableId,
            targetSheet: primaryBoqClass.sheetName,
            targetTableId: primaryBoqClass.tableId,
            matchKey: srcCodeCol !== null ? 'ITEM_CODE' : 'ITEM_NO',
            matchedCount: matches.length,
            unmatchedCount: unmatched.length,
            ambiguousCount: unmatched.length > 0 ? unmatched.length : 0,
            confidence: total > 0 ? Number((matches.length / total).toFixed(2)) : 0.2,
            defaultStatus: matches.length > 0 && unmatched.length === 0 ? 'SUGGESTED' : 'AMBIGUOUS',
            evidence: [`Matched ${matches.length}/${total} unique references in measurement sheet "${cls.sheetName}".`],
            sampleMatches: matches.slice(0, 5),
            unmatchedSamples: unmatched.slice(0, 5),
          })
        );
        continue;
      }

      relationships.push(
        buildRel({
          type: 'BOQ_TO_MEASUREMENT',
          sourceSheet: cls.sheetName,
          sourceTableId: cls.tableId,
          targetSheet: primaryBoqClass.sheetName,
          targetTableId: primaryBoqClass.tableId,
          matchKey: 'DESCRIPTION_SIMILARITY',
          matchedCount: 0,
          unmatchedCount: src.table.dataRowCount,
          ambiguousCount: 1,
          confidence: 0.2,
          defaultStatus: 'UNLINKED',
          evidence: [`Measurement sheet "${cls.sheetName}" has no item code column or matching banner — link manually if required.`],
          sampleMatches: [],
          unmatchedSamples: [],
        })
      );
      continue;
    }

    // 4. Schedule sheets (e.g. Avengers_RABill_1.xlsx "Schedule" tab)
    if (cls.includeAsSchedule) {
      const srcCodeCol = getMappedCol(srcMap, 'itemCode') ?? getMappedCol(srcMap, 'itemNo');
      if (srcCodeCol !== null) {
        const codes = Array.from(new Set(extractColumnValues(src.ws, src.table, srcCodeCol)));
        const matches: SheetRelationship['sampleMatches'] = [];
        const unmatched: string[] = [];
        for (const c of codes) {
          const hit = primaryCodes.get(normCode(c)) ?? primaryNos.get(normCode(c));
          if (hit) matches.push({ sourceRef: c, targetItemCode: hit, detail: 'Schedule period linkage' });
          else unmatched.push(c);
        }
        relationships.push(
          buildRel({
            type: 'BOQ_TO_SCHEDULE',
            sourceSheet: cls.sheetName,
            sourceTableId: cls.tableId,
            targetSheet: primaryBoqClass.sheetName,
            targetTableId: primaryBoqClass.tableId,
            matchKey: 'ITEM_CODE',
            matchedCount: matches.length,
            unmatchedCount: unmatched.length,
            ambiguousCount: unmatched.length > 0 ? 1 : 0,
            confidence: codes.length > 0 ? Number((matches.length / codes.length).toFixed(2)) : 0.2,
            defaultStatus: matches.length > 0 && unmatched.length === 0 ? 'SUGGESTED' : 'AMBIGUOUS',
            evidence: [`Schedule sheet "${cls.sheetName}" matches ${matches.length}/${codes.length} BOQ items by code.`],
            sampleMatches: matches.slice(0, 5),
            unmatchedSamples: unmatched.slice(0, 5),
          })
        );
      }
      continue;
    }

    // 5. Extra / Non-BOQ items (kept strictly distinct from contractual BOQ)
    if (cls.category === 'EXTRA_NON_BOQ') {
      relationships.push(
        buildRel({
          type: 'BOQ_TO_EXTRA_ITEMS',
          sourceSheet: cls.sheetName,
          sourceTableId: cls.tableId,
          targetSheet: primaryBoqClass.sheetName,
          targetTableId: primaryBoqClass.tableId,
          matchKey: 'SECTION_TITLE',
          matchedCount: src.table.dataRowCount,
          unmatchedCount: 0,
          ambiguousCount: 0,
          confidence: 0.9,
          defaultStatus: 'SUGGESTED',
          evidence: [
            `Sheet "${cls.sheetName}" contains ${src.table.dataRowCount} extra/non-BOQ item(s). Preserved with isNonBoq=true, separate from original contract BOQ.`,
          ],
          sampleMatches: [],
          unmatchedSamples: [],
        })
      );
      continue;
    }

    // 6. Material Schedule (auxiliary link only, never merged into BOQ items)
    if (cls.category === 'MATERIAL_SCHEDULE' && (pCodeCol !== null || pNoCol !== null || pDescCol !== null)) {
      const srcCodeCol = getMappedCol(srcMap, 'itemCode');
      let matchedCount = 0;
      const sampleMatches: SheetRelationship['sampleMatches'] = [];
      if (srcCodeCol !== null) {
        for (const c of Array.from(new Set(extractColumnValues(src.ws, src.table, srcCodeCol)))) {
          const hit = primaryCodes.get(normCode(c));
          if (hit) {
            matchedCount++;
            if (sampleMatches.length < 5) sampleMatches.push({ sourceRef: c, targetItemCode: hit, detail: 'Material link' });
          }
        }
      }
      relationships.push(
        buildRel({
          type: 'BOQ_TO_MATERIAL_SCHEDULE',
          sourceSheet: cls.sheetName,
          sourceTableId: cls.tableId,
          targetSheet: primaryBoqClass.sheetName,
          targetTableId: primaryBoqClass.tableId,
          matchKey: 'ITEM_CODE',
          matchedCount,
          unmatchedCount: Math.max(0, src.table.dataRowCount - matchedCount),
          ambiguousCount: 0,
          confidence: matchedCount > 0 ? 0.72 : 0.25,
          defaultStatus: matchedCount > 0 ? 'SUGGESTED' : 'UNLINKED',
          evidence: [`Material schedule "${cls.sheetName}" kept separate from BOQ line items.`],
          sampleMatches,
          unmatchedSamples: [],
        })
      );
    }
  }

  // Silence unused map warning cleanly while preserving readability
  void wsMap;
  void primaryTokens;

  return relationships;
}
