import {
  CanonicalBoqField,
  ColumnMappingCandidate,
  InferredColumnType,
  ScannedTableCandidate,
  TableColumnMapping,
} from './types';

interface AliasRule {
  field: CanonicalBoqField;
  exact: string[];
  contains: string[];
  antiTokens?: string[]; // prevent mis-mapping e.g. "previous qty" -> "contractQuantity"
  weight?: number;
}

/**
 * Ordered alias rules with strict semantic separation across quantity columns!
 * Never merges Contract Qty with Previous/Current/Cumulative/Balance Qty.
 */
export const COLUMN_ALIAS_RULES: AliasRule[] = [
  // ── Non-contractual / RA progress quantities MUST be matched BEFORE contractQuantity ──
  {
    field: 'previousQuantity',
    exact: ['prev qty', 'previous qty', 'qty upto prev', 'previous quantity', 'qty prev', 'upto prev qty', 'qty upto previous'],
    contains: ['upto prev', 'previous qty', 'prev qty', 'prev quantity', 'previous quantity'],
    antiTokens: ['amt', 'amount', 'cost', 'value', 'price', 'rs', 'inr'],
  },
  {
    field: 'currentQuantity',
    exact: ['this bill qty', 'qty this bill', 'current qty', 'current month qty', 'executed qty', 'qty executed', 'this period qty', 'present qty'],
    contains: ['this bill', 'this period', 'current qty', 'current month', 'executed qty', 'present qty'],
    antiTokens: ['amt', 'amount', 'cost', 'value', 'price', 'rs', 'inr'],
  },
  {
    field: 'cumulativeQuantity',
    exact: ['cum qty', 'cumulative qty', 'qty upto date', 'upto date qty', 'total executed qty', 'cumulative quantity'],
    contains: ['upto date', 'up to date', 'cumulative qty', 'cum qty', 'cumulative quantity'],
    antiTokens: ['amt', 'amount', 'cost', 'value', 'price', 'rs', 'inr'],
  },
  {
    field: 'balanceQuantity',
    exact: ['bal qty', 'balance qty', 'qty balance', 'remaining qty', 'balance quantity'],
    contains: ['balance qty', 'qty balance', 'remaining qty', 'bal qty'],
    antiTokens: ['amt', 'amount', 'cost', 'value', 'price', 'rs', 'inr'],
  },
  // ── Contract / Planned Quantity (strictly rejects progress quantity tokens) ──
  {
    field: 'contractQuantity',
    exact: ['quantity', 'qty', 'q', 'est q', 'boq qty', 'planned qty', 'contract qty', 'scope qty', 'est qty', 'estimated qty', 'tender qty', 'total qty', 'plan qty', 'அளவு', 'திட்டமிட்ட அளவு', 'ஒப்பந்த அளவு'],
    contains: ['planned qty', 'contract qty', 'scope qty', 'est qty', 'est q', 'estimated qty', 'tender qty', 'boq qty', 'plan qty', 'quantity', 'qty', 'அளவு'],
    antiTokens: ['prev', 'previous', 'this bill', 'this period', 'current', 'executed', 'cum', 'cumulative', 'upto', 'up to', 'balance', 'bal', 'remaining', 'amt', 'amount', 'cost', 'drawing', 'dwg', 'theoretical'],
  },
  // ── Identifiers & Grouping ──
  {
    field: 'itemNo',
    exact: ['item no', 'sl no', 's no', 'sr no', 'serial no', 'sl', 'sr', 'sno', 'no', 'வ எண்', 'வரிசை எண்'],
    contains: ['sl no', 's no', 'sr no', 'serial no', 'item no', 'வ எண்', 'வரிசை எண்'],
    antiTokens: ['code', 'ref', 'rfi', 'drawing', 'spec', 'pier', 'floor'],
  },
  {
    field: 'itemCode',
    exact: ['item code', 'boq ref', 'boq code', 'ref code', 'sch ref', 'sor item', 'code', 'item ref', 'line code', 'sor code', 'குறியீடு', 'பணி குறியீடு'],
    contains: ['item code', 'boq ref', 'boq code', 'ref code', 'sch ref', 'item ref', 'line code', 'குறியீடு'],
    antiTokens: ['dsr', 'wbs', 'hsn', 'sac', 'gl', 'cost code', 'is code', 'bis', 'astm', 'din', 'bs code', 'standard code', 'vendor code', 'asset code', 'dept code', 'pin code', 'ifsc', 'drawing', 'dwg', 'spec', 'rfi', 'doc', 'clause', 'irc', 'invoice', 'challan', 'material', 'cross'],
  },
  {
    field: 'dsrCode',
    exact: ['dsr', 'dsr code', 'cpwd code', 'morth code', 'ssr code', 'schedule ref'],
    contains: ['dsr', 'cpwd', 'morth', 'ssr code'],
  },
  {
    field: 'section',
    exact: ['section', 'boq section', 'category', 'scope group', 'head', 'work head', 'sub head', 'trade', 'group', 'part', 'பிரிவு'],
    contains: ['section', 'scope group', 'category', 'sub head', 'work head', 'பிரிவு'],
    antiTokens: ['road section', 'pier', 'chainage', 'cenvat', 'excise', 'duty', 'credit', 'tax', 'gst', 'vat', 'levy', 'cess', 'supplies under'],
  },
  // ── Description ──
  {
    field: 'description',
    exact: ['description', 'particulars', 'partic', 'work particular', 'work particulars', 'work item', 'item description', 'description of work', 'work description', 'scope of work', 'scope description', 'activity', 'activity description', 'பணி விவரம்', 'விவரம்', 'வேலை விவரம்', 'பொருள் விவரம்'],
    contains: ['description', 'particular', 'work item', 'scope of work', 'பணி விவரம்', 'விவரம்', 'வேலை விவரம்'],
    antiTokens: ['section', 'remarks', 'reason', 'downtime'],
  },
  // ── Units ──
  {
    field: 'unit',
    exact: ['unit', 'uom', 'u m', 'u o m', 'mu', 'units', 'measurement unit', 'unit of measure', 'அலகு'],
    contains: ['uom', 'u m', 'u o m', 'measurement unit', 'unit of measure', 'அலகு'],
    antiTokens: ['unit rate', 'unit price', 'unit cost', 'material unit', 'per unit'],
  },
  // ── Rates & Amounts ──
  {
    field: 'unitRate',
    exact: ['rate', 'r', 'unit rate', 'item rate', 'rate per unit', 'quoted rate', 'unit price', 'price', 'tariff', 'boq rate', 'tender rate', 'contract rate', 'rate inr', 'rate rs', 'விகிதம்', 'விலை', 'அலகு விலை', 'அலகு விகிதம்'],
    contains: ['unit rate', 'item rate', 'rate per unit', 'quoted rate', 'unit price', 'tariff', 'boq rate', 'tender rate', 'contract rate', 'விகிதம்', 'விலை'],
    antiTokens: ['gst', 'tax', 'cgst', 'sgst', 'igst', 'vat', 'tds', 'cess', 'retention', 'interest', 'discount', 'dept', 'department', 'vendor', 'supplier', 'budget', 'internal', 'market', 'benchmark', 'overhead', 'depreciation', 'labor', 'labour', 'material', 'actual', 'prev', 'previous'],
  },
  {
    field: 'suppliedAmount',
    exact: ['amount', 'amt', 'ext amt', 'total amount', 'total cost', 'line total', 'cost', 'planned amt', 'planned amount', 'boq amount', 'value', 'total value', 'total price', 'ext amount', 'total', 'தொகை', 'மொத்த தொகை', 'மொத்தம்'],
    contains: ['planned amt', 'planned amount', 'boq amount', 'ext amt', 'total amount without taxes', 'amount without taxes', 'total without taxes', 'basic amount', 'total amount', 'line total', 'total cost', 'total value', 'amount', 'தொகை'],
    antiTokens: ['upto prev', 'prev', 'this bill', 'upto date', 'up to date', 'balance', 'actual', 'gst', 'tax', 'tds', 'retention', 'in words', 'words', 'zero only', 'with tax', 'inclusive'],
  },
  // ── Commercial / Extra flags ──
  {
    field: 'pricingType',
    exact: ['pricing type', 'rate type', 'item type', 'basis', 'bill basis'],
    contains: ['pricing type', 'rate type', 'item type'],
  },
  {
    field: 'isNonBoq',
    exact: ['non boq', 'is non boq', 'extra item', 'variation'],
    contains: ['non boq', 'extra item'],
  },
  // ── Schedule Dates ──
  {
    field: 'plannedStartDate',
    exact: ['planned start', 'start date', 'planned start date'],
    contains: ['planned start', 'start date'],
  },
  {
    field: 'plannedEndDate',
    exact: ['planned end', 'end date', 'planned end date', 'completion date'],
    contains: ['planned end', 'end date'],
  },
  {
    field: 'periodStart',
    exact: ['period start', 'from date', 'bill from'],
    contains: ['period start'],
  },
  {
    field: 'periodEnd',
    exact: ['period end', 'to date', 'bill to'],
    contains: ['period end'],
  },
  // ── Measurement Sheet Fields ──
  { field: 'rfiNumber', exact: ['rfi', 'rfi no', 'rfi number'], contains: ['rfi'] },
  { field: 'chainageFrom', exact: ['from', 'chainage from', 'ch from', 'from ch'], contains: ['chainage from', 'from ch'] },
  { field: 'chainageTo', exact: ['to', 'chainage to', 'ch to', 'to ch'], contains: ['chainage to', 'to ch'] },
  { field: 'side', exact: ['side', 'lhs rhs'], contains: ['side'] },
  {
    field: 'nos',
    exact: ['nos', 'no of', 'count', 'number'],
    contains: ['no of', 'nos'],
    antiTokens: ['pier', 'floor', 'drawing', 'spec', 'rfi', 'item', 'serial', 'sl', 'sr', 'phone', 'vehicle', 'gst', 'pan', 'invoice', 'challan', 'po', 'grn', 'bill', 'part', 'lot', 'batch', 'room', 'block', 'column', 'beam', 'span', 'girder', 'pile', 'chainage', 'road'],
  },
  {
    field: 'length',
    exact: ['l', 'length', 'len'],
    contains: ['length'],
    antiTokens: ['span', 'pipe', 'cable', 'wire', 'road', 'culvert', 'pier', 'pile', 'beam', 'girder', 'slab', 'wall', 'drain', 'duct', 'chainage', 'total', 'bridge', 'track', 'bar'],
  },
  {
    field: 'breadth',
    exact: ['b', 'breadth', 'width'],
    contains: ['breadth', 'width'],
    antiTokens: ['span', 'road', 'culvert', 'pier', 'pile', 'beam', 'girder', 'slab', 'wall', 'drain', 'carriageway', 'shoulder', 'deck', 'bridge', 'track'],
  },
  {
    field: 'depth',
    exact: ['d', 'h', 'depth', 'height', 'thickness'],
    contains: ['depth', 'height', 'thickness'],
    antiTokens: ['pier', 'pile', 'beam', 'girder', 'slab', 'wall', 'drain', 'layer', 'crust', 'deck', 'bridge', 'emankment', 'embankment', 'clear'],
  },
  // ── Notes ──
  { field: 'remarks', exact: ['remarks', 'notes', 'note', 'comments', 'comment', 'குறிப்பு', 'குறிப்புகள்'], contains: ['remark', 'comment', 'குறிப்பு'] },
];

export function normalizeHeaderText(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\(\[][^\)\]]*[\)\]]/g, ' ') // strip "(INR)", "[Rs.]", "(m3)", "[cum]"
    .replace(/[._\-\/]+/g, ' ')
    .replace(/[^a-z0-9\u0B80-\u0BFF\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function inferColumnDataType(values: string[]): InferredColumnType {
  const nonEmpty = values.map((v) => v.trim()).filter(Boolean);
  if (nonEmpty.length === 0) return 'empty';

  let ints = 0;
  let nums = 0;
  let dates = 0;
  let bools = 0;
  let texts = 0;

  for (const v of nonEmpty) {
    const lower = v.toLowerCase();
    if (lower === 'true' || lower === 'false' || lower === 'yes' || lower === 'no') {
      bools++;
      continue;
    }
    if (
      /^\d{4}-\d{2}-\d{2}$/.test(v) ||
      /^\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}$/.test(v) ||
      /^\d{1,2}[-\s](?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[-\s]\d{2,4}$/i.test(v)
    ) {
      dates++;
      continue;
    }
    let stripped = v
      .replace(/[₹$€£,\s]/g, '')
      .replace(/^(inr|rs\.?)/i, '')
      .replace(/\/-$/, '')
      .replace(/(?:\/|per\s*)?(cum|cu\.?\s*m(?:tr)?\.?|m3|m³|sqm|sq\.?\s*m(?:tr)?\.?|m2|m²|rmt|r\.?\s*m(?:tr|\.?\s*t)?\.?|rm|mt|m\.?\s*t\.?|kg|kgs|nos\.?|no\.?|ls|l\.?\s*s\.?|ltrs?|litres?|liters?|bags?|ea)$/i, '');
    const rawNoCurr = v
      .replace(/[₹$€£\s]/g, '')
      .replace(/^(inr|rs\.?)/i, '')
      .replace(/\/-$/, '');
    if (rawNoCurr.includes(',') && rawNoCurr.includes('.') && rawNoCurr.lastIndexOf(',') > rawNoCurr.lastIndexOf('.')) {
      stripped = rawNoCurr.replace(/\./g, '').replace(',', '.');
    } else if (/^-?\d+,\d{1,2}$/.test(rawNoCurr)) {
      stripped = rawNoCurr.replace(',', '.');
    }
    const parenNeg = /^\(([0-9]+(?:\.[0-9]+)?)\)$/.exec(stripped);
    const numStr = parenNeg ? `-${parenNeg[1]}` : stripped;
    if (numStr && /^-?\d+(?:\.\d+)?$/.test(numStr)) {
      const n = Number(numStr);
      if (Number.isFinite(n)) {
        nums++;
        if (Number.isInteger(n)) ints++;
        continue;
      }
    }
    texts++;
  }

  const total = nonEmpty.length;
  if (bools / total >= 0.8) return 'boolean';
  if (dates / total >= 0.8) return 'date';
  if (nums / total >= 0.8) return ints === nums ? 'integer' : 'number';
  if (texts / total >= 0.8) return 'text';
  return 'mixed';
}

function tokenSimilarity(a: string, b: string): number {
  const ta = new Set(a.split(' ').filter((w) => w.length >= 2));
  const tb = new Set(b.split(' ').filter((w) => w.length >= 2));
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  // Jaccard similarity prevents 1 generic word (e.g. "Number" inside "Pier Number") from fuzzy-matching
  const union = ta.size + tb.size - inter;
  return union > 0 ? inter / union : 0;
}

const REQUIRED_BOQ_FIELDS: CanonicalBoqField[] = ['description', 'unit', 'contractQuantity', 'unitRate'];

/**
 * ENGINE 3 — Flexible Column Recognition & Semantic Mapping
 * Distinguishes exact/high-confidence/low-confidence/unknown/conflict mappings.
 * NEVER falls back to blind positional column guesses!
 */
export function mapTableColumns(
  table: ScannedTableCandidate,
  options?: {
    requireBoqFields?: boolean;
    overrides?: Array<{ colIndex: number; targetField: CanonicalBoqField | null }>;
  }
): TableColumnMapping {
  const requireBoqFields = options?.requireBoqFields ?? true;
  const overrideMap = new Map<number, CanonicalBoqField | null>();
  for (const ov of options?.overrides ?? []) {
    overrideMap.set(ov.colIndex, ov.targetField);
  }

  const columns: ColumnMappingCandidate[] = table.headers.map((header, colOffset) => {
    const colIndex = table.startCol + colOffset;
    const normalized = normalizeHeaderText(header);
    const sampleValues = table.sampleRows.map((r) => r[colOffset] ?? '').filter((v) => v !== '');
    const inferredType = inferColumnDataType(sampleValues);

    if (overrideMap.has(colIndex)) {
      const targetField = overrideMap.get(colIndex) ?? null;
      return {
        colIndex,
        header,
        normalizedHeader: normalized,
        targetField,
        status: targetField ? 'CONFIRMED' : 'UNKNOWN',
        confidence: targetField ? 1 : 0,
        inferredType,
        sampleValues: sampleValues.slice(0, 5),
        evidence: [targetField ? 'Manually confirmed by user' : 'Manually left unmapped / custom'],
        alternativeFields: [],
      };
    }

    const scored: Array<{ field: CanonicalBoqField; confidence: number; reason: string }> = [];

    // Raw symbol/abbreviation disambiguation before punctuation stripping
    if (header.trim() === '#') {
      scored.push({
        field: 'itemNo',
        confidence: 0.88,
        reason: 'Symbol "#" indicates serial/item number',
      });
    }
    if (/^part\.$/i.test(header.trim())) {
      scored.push({
        field: 'description',
        confidence: 0.97,
        reason: 'Abbreviation "Part." indicates Particulars / Description',
      });
    }

    for (const rule of COLUMN_ALIAS_RULES) {
      if (rule.field === 'section' && /^part\.$/i.test(header.trim())) {
        continue;
      }
      // Guard tax-inclusive amount headers BEFORE parenthetical stripping removes "(Incl. GST)"
      if (rule.field === 'suppliedAmount' && /\b(incl\.?|inclusive|with)\s+(?:of\s+)?(?:gst|tax(?:es)?|vat)\b/i.test(header)) {
        continue;
      }
      // Allow explicit tax-exclusion phrases (e.g. "Total Amount Without Taxes", "Amount (Excl. GST)")
      // to pass anti-token checks for 'tax'/'gst' while keeping tax-inclusive columns excluded.
      const antiTokenText =
        rule.field === 'suppliedAmount' || rule.field === 'unitRate'
          ? normalized.replace(
              /\b(?:without|excl(?:uding)?|before|net of)\s+(?:all\s+)?(?:taxes?|gst|vat|duties|levies)\b/g,
              ' '
            )
          : normalized;
      if (rule.antiTokens && rule.antiTokens.some((tok) => antiTokenText.includes(tok))) {
        continue;
      }

      if (rule.exact.includes(normalized)) {
        scored.push({
          field: rule.field,
          confidence: 0.96,
          reason: `Exact alias match for "${normalized}"`,
        });
        continue;
      }

      // Guard standalone "rate" / "amt" / "amount" / "unit" / "price" / "code" without anti-tokens
      if (rule.field === 'unit' && /\bunits?\b/.test(normalized) && !normalized.includes('rate') && !normalized.includes('price') && !normalized.includes('cost')) {
        scored.push({
          field: 'unit',
          confidence: 0.88,
          reason: `Token match "unit" in "${header}"`,
        });
        continue;
      }
      if (rule.field === 'unitRate' && /\b(rate|price|tariff)\b/.test(normalized)) {
        scored.push({
          field: 'unitRate',
          confidence: 0.86,
          reason: `Token match rate/price/tariff in "${header}"`,
        });
        continue;
      }
      if (rule.field === 'suppliedAmount' && /\b(amount|amt|cost|total)\b/.test(normalized)) {
        scored.push({
          field: 'suppliedAmount',
          confidence: 0.84,
          reason: `Token match amount/cost/total in "${header}"`,
        });
        continue;
      }
      if (rule.field === 'itemCode' && /\b(code|ref)\b/.test(normalized) && !normalized.includes('dsr')) {
        scored.push({
          field: 'itemCode',
          confidence: 0.82,
          reason: `Token match code/ref in "${header}"`,
        });
        continue;
      }

      const containsHit = rule.contains.find((c) => normalized.includes(c));
      if (containsHit) {
        scored.push({
          field: rule.field,
          confidence: 0.8,
          reason: `Contains keyword "${containsHit}"`,
        });
        continue;
      }

      // Soft similarity check — produces LOW_CONFIDENCE suggestion only (never auto-confirmed)
      const bestSim = Math.max(...rule.exact.map((ex) => tokenSimilarity(normalized, ex)));
      if (bestSim >= 0.6) {
        scored.push({
          field: rule.field,
          confidence: Number((0.45 + bestSim * 0.25).toFixed(2)),
          reason: `Partial header similarity (${Math.round(bestSim * 100)}%)`,
        });
      }
    }

    // Type-aware sanity adjustment (boost numeric fields when values are numeric, demote text-only rates/qtys)
    for (const s of scored) {
      if (['contractQuantity', 'unitRate', 'suppliedAmount', 'previousQuantity', 'currentQuantity', 'cumulativeQuantity', 'balanceQuantity', 'nos', 'length', 'breadth', 'depth'].includes(s.field)) {
        if (inferredType === 'number' || inferredType === 'integer') {
          s.confidence = Math.min(0.99, Number((s.confidence + 0.03).toFixed(2)));
        } else if (inferredType === 'text' && sampleValues.length >= 2) {
          s.confidence = Number((s.confidence - 0.35).toFixed(2));
          s.reason += ' (downgraded: sample values look non-numeric)';
        }
      }
      if (['plannedStartDate', 'plannedEndDate', 'periodStart', 'periodEnd'].includes(s.field)) {
        if (inferredType === 'date') s.confidence = Math.min(0.99, Number((s.confidence + 0.04).toFixed(2)));
      }
    }

    scored.sort((a, b) => b.confidence - a.confidence);
    const top = scored[0];

    if (!top || top.confidence < 0.4) {
      return {
        colIndex,
        header,
        normalizedHeader: normalized,
        targetField: null,
        status: 'UNKNOWN',
        confidence: top ? top.confidence : 0,
        inferredType,
        sampleValues: sampleValues.slice(0, 5),
        evidence: ['Unrecognized contractor column — will be preserved as a custom field unless ignored.'],
        alternativeFields: scored.slice(0, 3).map((s) => ({ field: s.field, confidence: s.confidence })),
      };
    }

    // Ambiguity: second candidate within 0.06 confidence -> LOW_CONFIDENCE
    const runnerUp = scored[1];
    const isCloseTie = Boolean(runnerUp && top.confidence - runnerUp.confidence < 0.06 && runnerUp.field !== top.field);
    const status =
      !isCloseTie && top.confidence >= 0.8
        ? 'HIGH_CONFIDENCE'
        : 'LOW_CONFIDENCE';

    return {
      colIndex,
      header,
      normalizedHeader: normalized,
      targetField: status === 'HIGH_CONFIDENCE' ? top.field : top.field,
      status,
      confidence: top.confidence,
      inferredType,
      sampleValues: sampleValues.slice(0, 5),
      evidence: [isCloseTie ? `${top.reason} (close tie with ${runnerUp!.field} — confirm)` : top.reason],
      alternativeFields: scored.slice(1, 4).map((s) => ({ field: s.field, confidence: s.confidence })),
    };
  });

  // Detect duplicate/conflicting mappings targeting the same canonical field
  const targetBuckets = new Map<CanonicalBoqField, number[]>();
  for (const col of columns) {
    if (!col.targetField) continue;
    // Do not treat LOW_CONFIDENCE unconfirmed guesses as hard conflicts unless user confirmed or HIGH_CONFIDENCE
    if (col.status === 'LOW_CONFIDENCE') continue;
    const list = targetBuckets.get(col.targetField) ?? [];
    list.push(col.colIndex);
    targetBuckets.set(col.targetField, list);
  }

  let hasConflicts = false;
  const BIDDER_RATE_RE = /\b(basic\s+rate|bidder|to\s+be\s+entered|quoted\s+rate|tendered\s+rate)\b/i;
  const ESTIMATED_RATE_RE = /\b(estimated\s+rate|estimate\s+rate|dept(?:artmental)?\s+rate|base\s+estimate|sor\s+rate|reference\s+rate)\b/i;

  for (const [field, colIndices] of targetBuckets.entries()) {
    if (colIndices.length > 1) {
      // Semantic tie-breaker for government tender templates carrying BOTH an Estimated Rate
      // and a bidder BASIC RATE column: prefer the single bidder rate cleanly and keep the
      // departmental estimate as a preserved custom field (never guess if ambiguous!).
      if (field === 'unitRate') {
        const colliding = columns.filter(
          (c) => colIndices.includes(c.colIndex) && c.targetField === 'unitRate' && c.status !== 'CONFIRMED'
        );
        const bidderWinners = colliding.filter((c) => BIDDER_RATE_RE.test(c.header));
        const estimatedOthers = colliding.filter(
          (c) => !BIDDER_RATE_RE.test(c.header) && ESTIMATED_RATE_RE.test(c.header)
        );
        if (
          colliding.length === colIndices.length &&
          bidderWinners.length === 1 &&
          estimatedOthers.length === colliding.length - 1
        ) {
          bidderWinners[0].evidence.push(
            'Preferred bidder/basic rate column over departmental estimated rate.'
          );
          for (const estCol of estimatedOthers) {
            estCol.targetField = null;
            estCol.status = 'UNKNOWN';
            estCol.evidence.push(
              'Preserved as custom field: bidder/basic rate column selected as canonical unitRate.'
            );
          }
          continue;
        }
      }

      hasConflicts = true;
      for (const col of columns) {
        if (colIndices.includes(col.colIndex) && col.targetField === field) {
          col.status = 'CONFLICT';
          col.conflictWithCols = colIndices.filter((idx) => idx !== col.colIndex);
          col.evidence.push(`Multiple columns mapped to "${field}" — please resolve conflict.`);
        }
      }
    }
  }

  const mappedConfirmedOrHigh = new Set(
    columns
      .filter((c) => c.targetField && (c.status === 'CONFIRMED' || c.status === 'HIGH_CONFIDENCE'))
      .map((c) => c.targetField!)
  );

  const missingRequiredFields = requireBoqFields
    ? REQUIRED_BOQ_FIELDS.filter((f) => !mappedConfirmedOrHigh.has(f))
    : [];

  return {
    tableId: table.tableId,
    sheetName: table.sheetName,
    headerRowIdx: table.headerRowIdx,
    columns,
    hasConflicts,
    missingRequiredFields,
  };
}
