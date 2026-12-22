import { z } from 'zod';
import { callLlmJson, LlmRuntimeConfig } from '../../ai/llmRouter';
import {
  CanonicalBoqField,
  TableColumnMapping,
  WorksheetCategory,
  WorksheetClassification,
} from './types';

const WORKSHEET_CATEGORIES: [WorksheetCategory, ...WorksheetCategory[]] = [
  'MAIN_BOQ',
  'BOQ_CONTINUATION',
  'FINANCIAL_ABSTRACT',
  'SUMMARY',
  'MEASUREMENT_DETAILS',
  'EXTRA_NON_BOQ',
  'RATE_ANALYSIS',
  'MATERIAL_SCHEDULE',
  'REFERENCE_CATALOG',
  'SUPPORTING_INFO',
  'BUDGET_INTERNAL',
  'UNKNOWN',
];

const CANONICAL_FIELDS: [CanonicalBoqField, ...CanonicalBoqField[]] = [
  'itemNo',
  'itemCode',
  'dsrCode',
  'section',
  'description',
  'unit',
  'contractQuantity',
  'unitRate',
  'suppliedAmount',
  'previousQuantity',
  'currentQuantity',
  'cumulativeQuantity',
  'balanceQuantity',
  'pricingType',
  'isNonBoq',
  'plannedStartDate',
  'plannedEndDate',
  'remarks',
];

const aiAssistResponseSchema = z.object({
  classifications: z
    .array(
      z.object({
        tableId: z.string(),
        category: z.enum(WORKSHEET_CATEGORIES),
      })
    )
    .default([]),
  columnMappings: z
    .array(
      z.object({
        tableId: z.string(),
        colIndex: z.number().int().min(0),
        targetField: z.enum(CANONICAL_FIELDS).nullable(),
      })
    )
    .default([]),
});

export interface BoqAiAssistMeta {
  triggered: boolean;
  used: boolean;
  provider: string;
  suggestionsApplied: number;
  note: string;
}

/**
 * Optional Smart BOQ AI tie-breaker.
 * PRIVACY: sends ONLY sheet names, table IDs, header labels, and coarse data-type shapes
 * (e.g., "number", "text", "date") — NEVER cell values, prices, quantities, or client names.
 * Suggestions are capped at low/suggested confidence for human review in the wizard.
 */
export async function applyBoqAiAssist(params: {
  classifications: WorksheetClassification[];
  mappings: TableColumnMapping[];
  userId?: string;
  config?: LlmRuntimeConfig;
  fetchImpl?: typeof fetch;
}): Promise<{
  classifications: WorksheetClassification[];
  mappings: TableColumnMapping[];
  aiAssist: BoqAiAssistMeta;
}> {
  const lowConfTables = params.classifications.filter(
    (c) => c.category === 'UNKNOWN' || c.confidence < 0.55
  );
  const includedTableIds = new Set(
    params.classifications.filter((c) => c.includeAsBoqItems).map((c) => c.tableId)
  );
  const ambiguousMappings = params.mappings.filter(
    (m) =>
      (includedTableIds.has(m.tableId) || lowConfTables.some((lc) => lc.tableId === m.tableId)) &&
      (m.missingRequiredFields.length > 0 || m.hasConflicts)
  );

  if (lowConfTables.length === 0 && ambiguousMappings.length === 0) {
    return {
      classifications: params.classifications,
      mappings: params.mappings,
      aiAssist: {
        triggered: false,
        used: false,
        provider: 'none',
        suggestionsApplied: 0,
        note: 'Deterministic engine resolved all sheets and required BOQ fields cleanly (0 AI calls).',
      },
    };
  }

  // Strictly anonymized payload — zero cell values, zero prices, zero vendor/client data!
  const anonymizedTables = params.mappings
    .filter(
      (m) =>
        lowConfTables.some((lc) => lc.tableId === m.tableId) ||
        ambiguousMappings.some((am) => am.tableId === m.tableId)
    )
    .map((m) => ({
      tableId: m.tableId,
      sheetName: m.sheetName,
      currentMissingRequired: m.missingRequiredFields,
      hasConflicts: m.hasConflicts,
      columns: m.columns.map((c) => ({
        colIndex: c.colIndex,
        header: c.header,
        inferredType: c.inferredType,
        currentField: c.targetField,
        currentStatus: c.status,
      })),
    }));

  const systemPrompt = [
    'You are a construction BOQ spreadsheet schema classifier.',
    'Given ONLY anonymized table headers and coarse inferred column types (no numbers or prices),',
    'return STRICT JSON with keys "classifications" and "columnMappings".',
    `Allowed classification categories: ${WORKSHEET_CATEGORIES.join(', ')}.`,
    `Allowed canonical column fields: ${CANONICAL_FIELDS.join(', ')} (or null to leave custom/unmapped).`,
    'Never guess if truly unclear; use null or UNKNOWN. Return JSON only, no markdown prose.',
  ].join(' ');

  const llm = await callLlmJson({
    systemPrompt,
    userContent: JSON.stringify({ tables: anonymizedTables }),
    schema: aiAssistResponseSchema,
    userId: params.userId,
    config: params.config,
    fetchImpl: params.fetchImpl,
  });

  if (!llm.ok || !llm.data) {
    return {
      classifications: params.classifications,
      mappings: params.mappings,
      aiAssist: {
        triggered: true,
        used: false,
        provider: 'none',
        suggestionsApplied: 0,
        note: llm.rateLimited
          ? 'AI rate limit reached — showing deterministic results for manual review.'
          : 'AI providers unavailable — showing deterministic results for manual review.',
      },
    };
  }

  let suggestionsApplied = 0;
  const clsMap = new Map((llm.data.classifications ?? []).map((c) => [c.tableId, c.category]));
  const nextClassifications = params.classifications.map((cls) => {
    const suggested = clsMap.get(cls.tableId);
    if (!suggested || suggested === 'UNKNOWN') return cls;
    if (cls.category !== 'UNKNOWN' && cls.confidence >= 0.55) return cls;
    suggestionsApplied++;
    return {
      ...cls,
      category: suggested,
      confidence: Math.min(0.68, Math.max(cls.confidence, 0.62)),
      includeAsBoqItems: ['MAIN_BOQ', 'BOQ_CONTINUATION', 'EXTRA_NON_BOQ'].includes(suggested),
      isNonBoq: suggested === 'EXTRA_NON_BOQ',
      evidence: [...cls.evidence, `AI Suggested (${llm.provider}): verify before commit`],
    };
  });

  const colOverrideByTable = new Map<string, Map<number, CanonicalBoqField | null>>();
  for (const cm of llm.data.columnMappings ?? []) {
    if (!colOverrideByTable.has(cm.tableId)) colOverrideByTable.set(cm.tableId, new Map());
    colOverrideByTable.get(cm.tableId)!.set(cm.colIndex, cm.targetField);
  }

  const nextMappings = params.mappings.map((mp) => {
    const overrides = colOverrideByTable.get(mp.tableId);
    if (!overrides) return mp;
    let changed = false;
    const cols = mp.columns.map((c) => {
      if (!overrides.has(c.colIndex)) return c;
      // Only suggest for unmapped, low-confidence, or conflicting columns
      if (c.status === 'CONFIRMED' || c.status === 'HIGH_CONFIDENCE') return c;
      const suggestedField = overrides.get(c.colIndex) ?? null;
      if (!suggestedField || suggestedField === c.targetField) return c;
      changed = true;
      suggestionsApplied++;
      return {
        ...c,
        targetField: suggestedField,
        status: 'LOW_CONFIDENCE' as const,
        confidence: 0.65,
        evidence: [...c.evidence, `AI Suggested (${llm.provider}): verify before commit`],
      };
    });
    if (!changed) return mp;
    const requiredFields: CanonicalBoqField[] = ['description', 'unit', 'contractQuantity', 'unitRate'];
    const present = new Set(cols.map((c) => c.targetField).filter(Boolean));
    return {
      ...mp,
      columns: cols,
      missingRequiredFields: requiredFields.filter((f) => !present.has(f)),
    };
  });

  return {
    classifications: nextClassifications,
    mappings: nextMappings,
    aiAssist: {
      triggered: true,
      used: suggestionsApplied > 0,
      provider: llm.provider,
      suggestionsApplied,
      note:
        suggestionsApplied > 0
          ? `Applied ${suggestionsApplied} anonymized AI suggestion(s) via ${llm.provider}. Please verify before committing.`
          : `Checked via ${llm.provider}; no additional changes suggested.`,
    },
  };
}
