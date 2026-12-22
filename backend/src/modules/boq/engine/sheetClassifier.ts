import {
  ScannedTableCandidate,
  ScannedWorksheet,
  WorkbookScanResult,
  WorksheetCategory,
  WorksheetClassification,
} from './types';

function norm(str: string): string {
  return str.trim().toLowerCase().replace(/[^a-z0-9\u0B80-\u0BFF]+/g, ' ').trim();
}

interface ScoreBucket {
  score: number;
  evidence: string[];
}

function addScore(
  buckets: Map<WorksheetCategory, ScoreBucket>,
  category: WorksheetCategory,
  points: number,
  reason: string
) {
  const b = buckets.get(category) ?? { score: 0, evidence: [] };
  b.score += points;
  b.evidence.push(reason);
  buckets.set(category, b);
}

/**
 * Classifies a single candidate table using header semantics, sample row patterns,
 * nearby banner text, and (weakly) sheet title hints — never relying on sheet name alone.
 */
export function classifyTable(
  ws: ScannedWorksheet,
  table: ScannedTableCandidate,
  hasAlreadySeenMainBoq: boolean
): WorksheetClassification {
  const buckets = new Map<WorksheetCategory, ScoreBucket>();
  const sheetNorm = norm(ws.sheetName);
  const headersNorm = table.headers.map(norm);
  // When a worksheet has multiple tables, scope banner context to THIS table only so Table 2's banner never poisons Table 1!
  const scopedBanners =
    ws.tables.length > 1
      ? table.bannerContext
      : [...table.bannerContext, ...ws.bannerLines.map((b) => b.text)];
  const bannerNorm = norm(scopedBanners.join(' '));
  const sampleTextNorm = norm(table.sampleRows.flat().slice(0, 60).join(' '));

  const hasHeader = (pred: (h: string) => boolean) => headersNorm.some(pred);

  // Key header signals (English + Tamil)
  const hasDesc = hasHeader(
    (h) =>
      h.includes('description') ||
      h.includes('particular') ||
      h.includes('work item') ||
      h.includes('scope of work') ||
      h === 'scope' ||
      h === 'item' ||
      h === 'part' ||
      h.includes('விவரம்')
  );
  const hasUnit = hasHeader((h) => h === 'unit' || h === 'units' || h === 'uom' || h === 'u m' || h === 'u o m' || h === 'mu' || h.includes('unit of measure') || h.includes('measure unit') || h.includes('அலகு'));
  const hasRate = hasHeader((h) => h.includes('rate') || h.includes('price') || h.includes('tariff') || h === 'r' || h.startsWith('r rs') || h.startsWith('r inr') || h.includes('விகிதம்') || h.includes('விலை'));
  const hasQty = hasHeader((h) => h.includes('qty') || h.includes('quant') || h === 'est q' || h === 'q' || h.includes('அளவு'));
  const hasAmt = hasHeader((h) => h.includes('amount') || h.includes('amt') || h.includes('total') || h.includes('cost') || h.includes('தொகை') || h.includes('மொத்தம்'));
  const hasItemCode = hasHeader((h) => h.includes('item code') || h.includes('boq ref') || h.includes('boq code') || h === 'code' || h.includes('dsr code') || h.includes('item no') || h === 'sl no' || h === 's no' || h === 'sr no' || h.includes('வ எண்') || h.includes('குறியீடு'));
  const hasDims =
    (hasHeader((h) => h === 'nos' || h === 'no of' || h.includes('number of')) ? 1 : 0) +
    (hasHeader((h) => h === 'l' || (h.includes('length') && !h.includes('span') && !h.includes('pipe') && !h.includes('cable') && !h.includes('road'))) ? 1 : 0) +
    (hasHeader((h) => h === 'b' || ((h.includes('breadth') || h.includes('width')) && !h.includes('span') && !h.includes('road'))) ? 1 : 0) +
    (hasHeader((h) => h === 'd' || h === 'h' || ((h.includes('depth') || h.includes('height')) && !h.includes('pier') && !h.includes('slab'))) ? 1 : 0);
  const hasChainage = hasHeader((h) => h.includes('chainage') || h === 'from' || h === 'to' || h === 'side' || h.includes('rfi'));
  const hasScheduleCols =
    hasHeader((h) => h.includes('period start') || h.includes('period end')) ||
    (hasHeader((h) => h.includes('period')) && hasHeader((h) => h.includes('planned')));
  const hasStrongBudgetCols =
    (hasHeader((h) => h.includes('labor rate') || h.includes('labour rate') || h.includes('actual hours') || h.includes('planned hours')) &&
      hasHeader((h) => h.includes('assigned to') || h.includes('department') || h.includes('task name'))) ||
    (hasHeader((h) => h.includes('actual cost')) && hasHeader((h) => h.includes('planned cost')));
  const hasFullBoqCols = hasDesc && hasUnit && hasQty && hasRate;
  // WBS column alone must NOT disqualify a contractual BOQ that has Description + Unit + Qty + Rate!
  const hasInternalBudgetCols =
    hasStrongBudgetCols ||
    (hasHeader((h) => h.includes('wbs')) && !hasFullBoqCols);
  const hasMaterialCols =
    hasHeader((h) => h.includes('material code') || h.includes('material name')) ||
    (hasHeader((h) => h.includes('material')) && (hasHeader((h) => h.includes('coefficient') || h.includes('consumption') || h.includes('stock'))));

  // ── Content & Structural Evidence (stronger than sheet titles) ──

  // Budget / Internal Cost Plan (must NEVER be treated as contractual BOQ!)
  if (hasInternalBudgetCols) {
    addScore(buckets, 'BUDGET_INTERNAL', 55, 'Contains WBS/labor-hours/department internal budget columns');
  }
  if (sampleTextNorm.includes('planned cost') && sampleTextNorm.includes('actual cost')) {
    addScore(buckets, 'BUDGET_INTERNAL', 25, 'Contains planned vs actual internal cost columns');
  }
  if (hasHeader((h) => h.includes('actual cost')) && hasHeader((h) => h.includes('planned cost'))) {
    addScore(buckets, 'BUDGET_INTERNAL', 40, 'Contains planned vs actual cost tracking columns');
  }

  // Schedule / Period breakdown
  if (hasScheduleCols && !hasInternalBudgetCols) {
    addScore(buckets, 'SUPPORTING_INFO', 50, 'Contains period start/end planned schedule columns');
  }

  // Measurement Book details (Nos × L × B × D / RFI / Chainage)
  if (hasDims >= 3) {
    addScore(buckets, 'MEASUREMENT_DETAILS', 50, `Contains ${hasDims} measurement dimension columns (Nos/L/B/D)`);
  }
  if (hasChainage) {
    addScore(buckets, 'MEASUREMENT_DETAILS', 22, 'Contains chainage/side/RFI measurement headers');
  }
  if (/\bitem\s+[a-z0-9.-]+\s*:/i.test(bannerNorm)) {
    addScore(buckets, 'MEASUREMENT_DETAILS', 20, 'Banner references a specific parent BOQ item');
  }

  // Extra / Non-BOQ items (also often have dimensions + rate + amount!)
  const mentionsNonBoq =
    sheetNorm.includes('non boq') ||
    sheetNorm.includes('extra item') ||
    sheetNorm.includes('variation') ||
    sheetNorm.includes('additional item') ||
    bannerNorm.includes('non boq') ||
    bannerNorm.includes('extra item');
  if (mentionsNonBoq && hasDesc && (hasQty || hasRate || hasAmt)) {
    addScore(buckets, 'EXTRA_NON_BOQ', 65, 'Identified as extra / non-BOQ work items');
  }

  // Reference Catalog (CPWD/DSR/IS 1200 lookup)
  if (sheetNorm.includes('is1200') || (headersNorm.includes('unit code') && headersNorm.length <= 3)) {
    addScore(buckets, 'REFERENCE_CATALOG', 70, 'Unit code lookup/reference sheet');
  }
  if (
    hasHeader((h) => h.includes('dsr code')) &&
    hasHeader((h) => h.includes('description en') || h.includes('description ta') || h.includes('reference rate'))
  ) {
    addScore(buckets, 'REFERENCE_CATALOG', 65, 'Bilingual DSR reference catalog structure');
  }

  // Material Schedule
  if (hasMaterialCols) {
    addScore(buckets, 'MATERIAL_SCHEDULE', 55, 'Contains material code/name/consumption columns');
  }

  // Rate Analysis
  const rateAnalysisSignals = [
    hasHeader((h) => h.includes('lead')),
    hasHeader((h) => h.includes('coefficient')),
    hasHeader((h) => h.includes('wastage')),
    hasHeader((h) => h.includes('overheads') || h === 'oh'),
    hasHeader((h) => h.includes('contractor profit') || h === 'cp'),
  ].filter(Boolean).length;
  const isRateAnalysisSheet =
    rateAnalysisSignals >= 2 || (sheetNorm.includes('rate analysis') && rateAnalysisSignals >= 1);
  if (isRateAnalysisSheet) {
    addScore(buckets, 'RATE_ANALYSIS', 70, `Contains ${rateAnalysisSignals} rate analysis factor columns (lead/wastage/OH/profit)`);
  } else if (rateAnalysisSignals === 1) {
    addScore(buckets, 'RATE_ANALYSIS', 45, 'Contains rate analysis factor column (lead/wastage/OH/profit)');
  }

  // Financial Abstract / Summary (no item-level unit+qty+rate table)
  const abstractTerms = ['sgst', 'cgst', 'igst', 'gst', 'gross amount', 'net payable', 'retention', 'tds', 'labour cess', 'ra bill abstract', 'grand total'];
  const abstractHits = abstractTerms.filter((t) => sampleTextNorm.includes(t) || bannerNorm.includes(t)).length;
  if (abstractHits >= 2 && !(hasUnit && hasQty && hasRate)) {
    addScore(buckets, 'FINANCIAL_ABSTRACT', 55 + Math.min(20, abstractHits * 4), `Contains ${abstractHits} financial abstract/tax terms without BOQ unit+qty+rate columns`);
  }
  if (headersNorm.length <= 4 && !hasUnit && !hasQty && !hasRate && (sheetNorm.includes('abstract') || bannerNorm.includes('abstract'))) {
    addScore(buckets, 'FINANCIAL_ABSTRACT', 45, 'Compact key-value abstract summary layout');
  }

  // Main BOQ / Continuation scoring
  const boqCoreHits = (hasDesc ? 1 : 0) + (hasUnit ? 1 : 0) + (hasQty ? 1 : 0) + (hasRate ? 1 : 0);
  if (boqCoreHits === 4 && !mentionsNonBoq && hasDims < 3 && !hasInternalBudgetCols && !isRateAnalysisSheet) {
    const target: WorksheetCategory = hasAlreadySeenMainBoq ? 'BOQ_CONTINUATION' : 'MAIN_BOQ';
    addScore(buckets, target, 62, 'Contains all 4 core BOQ columns (Description, Unit, Quantity, Rate)');
    if (hasItemCode) addScore(buckets, target, 10, 'Includes item number/code identifier column');
    if (hasAmt) addScore(buckets, target, 6, 'Includes amount/total column');
  } else if (boqCoreHits === 3 && !mentionsNonBoq && hasDims < 3 && !hasInternalBudgetCols && !isRateAnalysisSheet) {
    const target: WorksheetCategory = hasAlreadySeenMainBoq ? 'BOQ_CONTINUATION' : 'MAIN_BOQ';
    addScore(buckets, target, 38, `Contains ${boqCoreHits}/4 core BOQ columns`);
  }

  // ── Weak Sheet Title Hints (tie-breakers only, never override strong content evidence) ──
  if (sheetNorm === 'boq' || sheetNorm.includes('bill of quant') || sheetNorm.includes('boq')) {
    if (!mentionsNonBoq) {
      addScore(buckets, hasAlreadySeenMainBoq ? 'BOQ_CONTINUATION' : 'MAIN_BOQ', 12, `Sheet title "${ws.sheetName}" indicates BOQ`);
    }
  }
  if (sheetNorm.includes('abstract')) {
    addScore(buckets, 'FINANCIAL_ABSTRACT', 15, `Sheet title "${ws.sheetName}" indicates financial abstract`);
  }
  if (sheetNorm.includes('summary') && !hasDesc && !hasUnit) {
    addScore(buckets, 'SUMMARY', 25, `Sheet title "${ws.sheetName}" indicates summary`);
  } else if (sheetNorm.includes('estimate summary') && boqCoreHits >= 3) {
    addScore(buckets, hasAlreadySeenMainBoq ? 'BOQ_CONTINUATION' : 'MAIN_BOQ', 10, 'Estimate summary sheet carries full BOQ columns');
  }
  if (sheetNorm.includes('measure') || sheetNorm === 'mb' || /^\d+$/.test(ws.sheetName.trim())) {
    if (hasDims >= 2 || hasChainage) {
      addScore(buckets, 'MEASUREMENT_DETAILS', 14, `Sheet title "${ws.sheetName}" matches measurement sheet pattern`);
    }
  }
  if (sheetNorm.includes('rate analysis')) {
    addScore(buckets, 'RATE_ANALYSIS', 18, `Sheet title "${ws.sheetName}" indicates rate analysis`);
  }
  if (sheetNorm.includes('material')) {
    addScore(buckets, 'MATERIAL_SCHEDULE', 14, `Sheet title "${ws.sheetName}" indicates material schedule`);
  }
  if (sheetNorm.includes('catalog') || sheetNorm.includes('reference') || sheetNorm.includes('units')) {
    addScore(buckets, 'REFERENCE_CATALOG', 14, `Sheet title "${ws.sheetName}" indicates reference catalog`);
  }
  if (sheetNorm.includes('budget')) {
    addScore(buckets, 'BUDGET_INTERNAL', 18, `Sheet title "${ws.sheetName}" indicates internal budget`);
  }
  if (sheetNorm.includes('schedule') && !hasInternalBudgetCols) {
    addScore(buckets, 'SUPPORTING_INFO', 14, `Sheet title "${ws.sheetName}" indicates schedule sheet`);
  }

  // Validation/Error test sheets (e.g. Blocking_Errors_Test) should NOT auto-merge as continuation
  if (sheetNorm.includes('error') || sheetNorm.includes('test') || sheetNorm.includes('draft') || sheetNorm.includes('backup') || sheetNorm.includes('notes')) {
    addScore(buckets, 'SUPPORTING_INFO', 30, `Sheet title "${ws.sheetName}" suggests auxiliary/test/notes sheet`);
  }

  const ranked = Array.from(buckets.entries())
    .map(([category, b]) => ({
      category,
      rawScore: b.score,
      confidence: Math.min(0.98, Number((b.score / 85).toFixed(2))),
      evidence: b.evidence,
    }))
    .sort((a, b) => b.rawScore - a.rawScore);

  const top = ranked[0];
  const winner: WorksheetCategory =
    top && top.rawScore >= 20 ? top.category : 'UNKNOWN';
  const confidence = top && top.rawScore >= 20 ? top.confidence : 0.15;
  const evidence =
    top && top.rawScore >= 20
      ? top.evidence
      : ['Insufficient structural or header evidence to classify worksheet automatically — please confirm.'];

  const includeAsBoqItems =
    winner === 'MAIN_BOQ' || winner === 'BOQ_CONTINUATION' || winner === 'EXTRA_NON_BOQ';
  const includeAsSchedule =
    winner === 'SUPPORTING_INFO' && hasScheduleCols && !hasInternalBudgetCols;

  return {
    sheetName: ws.sheetName,
    tableId: table.tableId,
    category: winner,
    confidence,
    includeAsBoqItems,
    includeAsSchedule,
    isNonBoq: winner === 'EXTRA_NON_BOQ',
    userOverridden: false,
    evidence,
    alternateCategories: ranked.slice(1, 4).map((r) => ({
      category: r.category,
      confidence: r.confidence,
    })),
  };
}

/**
 * ENGINE 2 — Classifies every detected table across all worksheets in a scanned workbook.
 */
export function classifyWorkbookTables(scan: WorkbookScanResult): WorksheetClassification[] {
  const results: WorksheetClassification[] = [];
  let seenMainBoq = false;

  const hiddenBoqCandidates: Array<{ cls: WorksheetClassification; dataRowCount: number }> = [];

  for (const ws of scan.worksheets) {
    if (ws.isEmpty || ws.tables.length === 0) continue;
    for (const table of ws.tables) {
      const cls = classifyTable(ws, table, seenMainBoq);
      // Hidden sheets are never silently auto-included when a visible BOQ sheet exists
      if (ws.isHidden && cls.includeAsBoqItems) {
        cls.includeAsBoqItems = false;
        cls.evidence.push('Hidden worksheet excluded from automatic import — enable manually if intended.');
        hiddenBoqCandidates.push({ cls, dataRowCount: table.dataRowCount });
      }
      if (cls.category === 'MAIN_BOQ' && cls.includeAsBoqItems) {
        seenMainBoq = true;
      }
      results.push(cls);
    }
  }

  // Government eProcurement templates (e.g. NIC GePNIC BoQ_Ver3.0) store the real BOQ inside a
  // hidden/veryHidden worksheet while leaving only a "Please Enable Macros" splash sheet visible.
  // If NO visible BOQ table exists, auto-include the hidden MAIN_BOQ/BOQ_CONTINUATION tables so
  // users aren't left with 0 extracted rows.
  const hasVisibleBoq = results.some((r) => r.includeAsBoqItems);
  if (!hasVisibleBoq && hiddenBoqCandidates.length > 0) {
    const primaryHidden = hiddenBoqCandidates
      .filter((h) => (h.cls.category === 'MAIN_BOQ' || h.cls.category === 'BOQ_CONTINUATION') && h.dataRowCount > 0)
      .sort((a, b) => b.cls.confidence - a.cls.confidence || b.dataRowCount - a.dataRowCount);
    primaryHidden.forEach((entry, idx) => {
      entry.cls.category = idx === 0 ? 'MAIN_BOQ' : 'BOQ_CONTINUATION';
      entry.cls.includeAsBoqItems = true;
      entry.cls.evidence = [
        ...entry.cls.evidence.filter((e) => !e.startsWith('Hidden worksheet excluded')),
        'Auto-included hidden BOQ worksheet because no visible BOQ sheet exists (common in government eProcurement templates). Review before commit.',
      ];
    });
  }

  return results;
}
