import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FileSpreadsheet,
  Link2,
  Layers,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import { api } from '../../api/client';
import { FormAlert, StatusBadge } from '../../components/StatusBadge';

interface ContractOption {
  id: string;
  contractType: string;
  contractNumber?: string | null;
}

interface Props {
  projectId: string;
  projectName: string;
  contracts: ContractOption[];
  hasBaseline: boolean;
  existingVersionCount: number;
  onCommitted: (versionId?: string) => void;
}

type WorksheetCategory =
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

interface ClassificationRow {
  sheetName: string;
  tableId: string;
  category: WorksheetCategory;
  confidence: number;
  includeAsBoqItems: boolean;
  includeAsSchedule: boolean;
  isNonBoq: boolean;
  evidence: string[];
}

interface ColumnCandidate {
  colIndex: number;
  header: string;
  targetField: string | null;
  status: 'CONFIRMED' | 'HIGH_CONFIDENCE' | 'LOW_CONFIDENCE' | 'UNKNOWN' | 'CONFLICT';
  confidence: number;
  inferredType: string;
  sampleValues: string[];
  evidence: string[];
}

interface TableMapping {
  tableId: string;
  sheetName: string;
  headerRowIdx: number;
  columns: ColumnCandidate[];
  hasConflicts: boolean;
  missingRequiredFields: string[];
}

interface CustomFieldRow {
  tableId: string;
  sheetName: string;
  colIndex: number;
  fieldKey: string;
  displayName: string;
  sourceColumn: string;
  dataType: 'TEXT' | 'INTEGER' | 'NUMBER' | 'DATE' | 'BOOLEAN';
  category: 'CLASSIFICATION' | 'LOCATION' | 'SPECIFICATION' | 'DATE' | 'QUANTITY' | 'NUMERIC' | 'REFERENCE' | 'TEXT';
  allowedAnalytics: 'NONE' | 'FILTER' | 'GROUP_BY' | 'SUM_SAME_UNIT';
  preserve: boolean;
  sampleValues: string[];
  invalidCount: number;
}

interface RelationshipRow {
  relationshipId: string;
  type: string;
  sourceSheet: string;
  targetSheet: string;
  matchKey: string;
  matchedCount: number;
  unmatchedCount: number;
  confidence: number;
  status: 'SUGGESTED' | 'CONFIRMED' | 'AMBIGUOUS' | 'UNLINKED' | 'REJECTED';
  evidence: string[];
}

interface ValidationRow {
  rowKey: string;
  sheetName: string;
  rowNumber: number;
  sectionName: string;
  itemCode: string;
  externalItemCode: string;
  description: string;
  rawUnit: string;
  unit: string;
  plannedQuantity: number;
  unitRate: number;
  suppliedAmount: number | null;
  calculatedAmount: number;
  plannedAmount: number;
  pricingType: string;
  isNonBoq: boolean;
  validationStatus: 'VALID' | 'WARNING' | 'REQUIRES_REVIEW' | 'INVALID';
  excluded: boolean;
  issues: Array<{ code: string; message: string; cellRef?: string; status: string }>;
}

interface DiffSummary {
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
}

const SHEET_CATEGORIES: WorksheetCategory[] = [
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

const CANONICAL_FIELDS = [
  { id: '', label: '— Custom / Ignore —' },
  { id: 'itemNo', label: 'Item Number' },
  { id: 'itemCode', label: 'Item Code / BOQ Ref' },
  { id: 'dsrCode', label: 'DSR / Schedule Code' },
  { id: 'section', label: 'BOQ Section' },
  { id: 'description', label: 'Description *' },
  { id: 'unit', label: 'Unit (IS 1200) *' },
  { id: 'contractQuantity', label: 'Contract / Planned Qty *' },
  { id: 'unitRate', label: 'Unit Rate *' },
  { id: 'suppliedAmount', label: 'Supplied Amount' },
  { id: 'pricingType', label: 'Pricing Type (LS/UR/PS)' },
  { id: 'previousQuantity', label: 'Previous Qty (Info Only)' },
  { id: 'currentQuantity', label: 'Current Bill Qty (Info Only)' },
  { id: 'cumulativeQuantity', label: 'Cumulative Qty (Info Only)' },
  { id: 'balanceQuantity', label: 'Balance Qty (Info Only)' },
  { id: 'plannedStartDate', label: 'Planned Start Date' },
  { id: 'plannedEndDate', label: 'Planned End Date' },
  { id: 'periodStart', label: 'Schedule Period Start' },
  { id: 'periodEnd', label: 'Schedule Period End' },
  { id: 'remarks', label: 'Remarks' },
];

const makeIdemKey = () => {
  try {
    return `boq-${crypto.randomUUID()}`;
  } catch {
    return `boq-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
  }
};

export function UniversalBoqWizard({
  projectId,
  projectName,
  contracts,
  hasBaseline,
  existingVersionCount,
  onCommitted,
}: Props) {
  const { t } = useTranslation();

  const [step, setStep] = useState<number>(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [contractId, setContractId] = useState(contracts[0]?.id || '');

  // Staged batch data
  const [batchId, setBatchId] = useState('');
  const [fileName, setFileName] = useState('');
  const [dupWarning, setDupWarning] = useState<{ fileName: string; committedAt: string } | null>(null);
  const [scanSummary, setScanSummary] = useState<any>(null);
  const [aiAssistInfo, setAiAssistInfo] = useState<{ used: boolean; provider: string; suggestionsApplied: number; note: string } | null>(null);
  const [classifications, setClassifications] = useState<ClassificationRow[]>([]);
  const [mappings, setMappings] = useState<TableMapping[]>([]);
  const [customFields, setCustomFields] = useState<CustomFieldRow[]>([]);
  const [relationships, setRelationships] = useState<RelationshipRow[]>([]);
  const [validationItems, setValidationItems] = useState<ValidationRow[]>([]);
  const [validationSummary, setValidationSummary] = useState<any>(null);
  const [valFilter, setValFilter] = useState<'ALL' | 'VALID' | 'WARNING' | 'REQUIRES_REVIEW' | 'INVALID'>('ALL');
  const [rowExclusions, setRowExclusions] = useState<Map<string, boolean>>(new Map());
  const [diffSummary, setDiffSummary] = useState<DiffSummary | null>(null);

  // Commit options
  const [versionLabel, setVersionLabel] = useState(
    existingVersionCount === 0 ? 'Baseline BOQ' : `Revised BOQ v${existingVersionCount + 1}`
  );
  const [activateImmediately, setActivateImmediately] = useState(!hasBaseline);
  const [saveProfile, setSaveProfile] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [idemKey, setIdemKey] = useState(makeIdemKey);
  const [commitReport, setCommitReport] = useState<any>(null);

  const steps = [
    t('boq.stepUpload'),
    t('boq.stepScan'),
    t('boq.stepClassify'),
    t('boq.stepMap'),
    t('boq.stepCustom'),
    t('boq.stepLinks'),
    t('boq.stepValidate'),
    t('boq.stepConfirm'),
    t('boq.stepDone'),
  ];

  const applyPipelineData = (d: any) => {
    setClassifications(d.classifications || []);
    setMappings(d.mappings || []);
    setCustomFields(d.customFields || []);
    setRelationships(d.relationships || []);
    setValidationItems(d.validation?.items || []);
    setValidationSummary(d.validation?.summary || null);
  };

  const handleScanFile = async (file: File) => {
    setError('');
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (contractId) fd.append('contractId', contractId);
      const res = await api.post(`/boq/projects/${projectId}/imports/scan`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const d = res.data.data;
      setBatchId(d.batch.id);
      setFileName(d.batch.fileName);
      setDupWarning(d.duplicateUploadWarning || null);
      setScanSummary(d.scan);
      setAiAssistInfo(d.aiAssist || null);
      setRowExclusions(new Map());
      setConfirmed(false);
      setIdemKey(makeIdemKey());
      applyPipelineData(d);
      setStep(2);
    } catch (err: unknown) {
      setError(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
          'Workbook scan failed. Confirm file is .xlsx, .xls, or .csv without macros.'
      );
    } finally {
      setBusy(false);
    }
  };

  const buildCurrentConfig = (overrideExclusions?: Map<string, boolean>) => {
    const exclMap = overrideExclusions ?? rowExclusions;
    return {
      classifications: classifications.map((c) => ({
        tableId: c.tableId,
        category: c.category,
        includeAsBoqItems: c.includeAsBoqItems,
        includeAsSchedule: c.includeAsSchedule,
        isNonBoq: c.isNonBoq,
      })),
      mappings: mappings.map((m) => ({
        tableId: m.tableId,
        headerRowIdx: m.headerRowIdx,
        columnOverrides: m.columns.map((col) => ({
          colIndex: col.colIndex,
          targetField: col.targetField,
        })),
      })),
      customFields: customFields.map((cf) => ({
        tableId: cf.tableId,
        colIndex: cf.colIndex,
        fieldKey: cf.fieldKey,
        displayName: cf.displayName,
        dataType: cf.dataType,
        category: cf.category,
        allowedAnalytics: cf.allowedAnalytics,
        preserve: cf.preserve,
      })),
      relationships: relationships.map((r) => ({
        relationshipId: r.relationshipId,
        status: r.status,
      })),
      rowOverrides: Array.from(exclMap.entries()).map(([rowKey, excluded]) => ({
        rowKey,
        excluded,
      })),
    };
  };

  const syncConfigure = async (goToStep?: number, overrideExclusions?: Map<string, boolean>) => {
    if (!batchId) return;
    setError('');
    setBusy(true);
    try {
      const res = await api.patch(`/boq/projects/${projectId}/imports/${batchId}/configure`, buildCurrentConfig(overrideExclusions));
      applyPipelineData(res.data.data);
      if (goToStep === 8) {
        const diffRes = await api.get(`/boq/projects/${projectId}/imports/${batchId}/diff`);
        setDiffSummary(diffRes.data.data);
      }
      if (goToStep) setStep(goToStep);
    } catch (err: unknown) {
      setError(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
          'Failed to apply configuration.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCommit = async () => {
    if (!batchId || !confirmed) return;
    setError('');
    setBusy(true);
    try {
      const res = await api.post(`/boq/projects/${projectId}/imports/${batchId}/commit`, {
        label: versionLabel.trim() || 'Imported BOQ',
        contractId: contractId || null,
        makeBaseline: !hasBaseline,
        activateImmediately: hasBaseline ? activateImmediately : true,
        saveMappingProfile: saveProfile,
        profileName: fileName,
        idempotencyKey: idemKey,
      });
      setCommitReport(res.data.report);
      setStep(9);
      onCommitted(res.data.version?.id);
    } catch (err: unknown) {
      setError(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
          'Failed to commit BOQ import.'
      );
    } finally {
      setBusy(false);
    }
  };

  const filteredRows = validationItems.filter((r) =>
    valFilter === 'ALL' ? true : r.validationStatus === valFilter
  );

  return (
    <div className="space-y-5">
      {/* Progress Stepper */}
      <nav aria-label="Universal BOQ Import Steps" className="flex flex-wrap gap-1.5">
        {steps.map((label, idx) => {
          const num = idx + 1;
          const active = step === num;
          const done = step > num;
          return (
            <button
              key={label}
              type="button"
              disabled={!batchId && num > 1 && num < 9}
              onClick={() => (batchId || num === 1) && num < 9 && setStep(num)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition ${
                active
                  ? 'bg-slate-900 text-white border-slate-900'
                  : done
                    ? 'bg-emerald-50 text-emerald-900 border-emerald-300'
                    : 'bg-white text-slate-600 border-slate-200 disabled:opacity-40'
              }`}
            >
              {num}. {label}
            </button>
          );
        })}
      </nav>

      {error && <FormAlert type="error" message={error} />}

      {/* Step 1: Upload */}
      {step === 1 && (
        <div className="rounded-xl border-2 border-dashed border-amber-400 bg-amber-50/50 p-6 space-y-4">
          <div className="flex items-start gap-3">
            <Sparkles className="w-6 h-6 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Universal BOQ Intelligence Engine
              </h2>
              <p className="text-sm text-slate-700 mt-0.5">
                Upload any contractor workbook (.xlsx, .xls, or .csv — macros rejected). All worksheets,
                tables, merged headers, formulas, custom columns, extra items, and cross-sheet links are
                analyzed safely in staging before anything touches your project database.
              </p>
            </div>
          </div>

          {contracts.length > 0 && (
            <div className="max-w-sm">
              <label htmlFor="ubiq-contract" className="block text-xs font-semibold text-slate-800 mb-1">
                Target Contract
              </label>
              <select
                id="ubiq-contract"
                value={contractId}
                onChange={(e) => setContractId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
              >
                {contracts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.contractType} — {c.contractNumber || c.id.slice(0, 8)}
                  </option>
                ))}
              </select>
            </div>
          )}

          <label
            htmlFor="ubiq-file-input"
            className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold cursor-pointer"
          >
            <Upload className="w-4 h-4" aria-hidden="true" />
            <span>{busy ? t('app.loading') : 'Select Contractor Workbook (.xlsx / .xls / .csv)'}</span>
            <input
              id="ubiq-file-input"
              type="file"
              accept=".xlsx,.xls,.csv"
              className="sr-only"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleScanFile(f);
                e.target.value = '';
              }}
            />
          </label>
        </div>
      )}

      {/* Step 2: Scanner Results */}
      {step === 2 && scanSummary && (
        <div className="space-y-4">
          {dupWarning && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                Identical workbook hash already committed as <strong>{dupWarning.fileName}</strong> on{' '}
                {new Date(dupWarning.committedAt).toLocaleDateString()}. Confirm before importing again.
              </span>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-slate-700" aria-hidden="true" />
              <span>Scan Results — {fileName} ({scanSummary.sheetCount} sheets)</span>
            </h2>
            <div className="flex gap-2">
              <button type="button" onClick={() => setStep(1)} className="px-3 py-2 rounded-lg border border-slate-300 text-sm font-semibold">
                <ArrowLeft className="w-4 h-4 inline mr-1" aria-hidden="true" />Back
              </button>
              <button type="button" onClick={() => setStep(3)} className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-semibold">
                Classify Sheets<ArrowRight className="w-4 h-4 inline ml-1" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-slate-700 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2">Worksheet</th>
                  <th className="px-3 py-2">Dimensions</th>
                  <th className="px-3 py-2">Tables</th>
                  <th className="px-3 py-2">Header Row</th>
                  <th className="px-3 py-2">Merges</th>
                  <th className="px-3 py-2">Formulas / Issues</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {scanSummary.worksheets.map((ws: any) => (
                  <tr key={ws.sheetName}>
                    <td className="px-3 py-2 font-semibold">
                      {ws.sheetName}{' '}
                      {ws.isHidden && <StatusBadge label="HIDDEN" tone="amber" />}
                      {ws.isEmpty && <StatusBadge label="EMPTY" tone="slate" />}
                    </td>
                    <td className="px-3 py-2 font-mono text-xs">{ws.dimensionsRef || '—'}</td>
                    <td className="px-3 py-2">{ws.tables.length}</td>
                    <td className="px-3 py-2 font-mono text-xs">
                      {ws.tables.map((tb: any) => `R${tb.headerRowNumber} (${tb.dataRowCount} rows)`).join(', ') || '—'}
                    </td>
                    <td className="px-3 py-2">{ws.mergeCount}</td>
                    <td className="px-3 py-2 text-xs">
                      {ws.formulaCount} formulas
                      {ws.formulaErrorCount > 0 && (
                        <span className="ml-2 text-red-700 font-semibold">{ws.formulaErrorCount} errors</span>
                      )}
                      {ws.missingCachedFormulaCount > 0 && (
                        <span className="ml-2 text-amber-800 font-semibold">{ws.missingCachedFormulaCount} uncached</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {aiAssistInfo && aiAssistInfo.used && (
        <div className="mb-3 flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl bg-indigo-50 border border-indigo-200 text-xs text-indigo-900">
          <Sparkles className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <span className="font-bold">AI Suggested ({aiAssistInfo.provider})</span> — {aiAssistInfo.note}
          </div>
        </div>
      )}

      {/* Step 3: Worksheet Classification */}
      {step === 3 && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Layers className="w-5 h-5 text-slate-700" aria-hidden="true" />
              <span>Worksheet / Table Classification</span>
            </h2>
            <div className="flex gap-2">
              <button type="button" onClick={() => setStep(2)} className="px-3 py-2 rounded-lg border border-slate-300 text-sm font-semibold">Back</button>
              <button type="button" disabled={busy} onClick={() => syncConfigure(4)} className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-semibold">
                {busy ? t('app.loading') : 'Save & Map Fields'}
              </button>
            </div>
          </div>
          <div className="space-y-3">
            {classifications.map((cls, idx) => (
              <div key={cls.tableId} className="rounded-xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-4 bg-white">
                <div className="space-y-1 max-w-xl">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-slate-900">{cls.tableId}</span>
                    <StatusBadge label={`${Math.round(cls.confidence * 100)}%`} tone={cls.confidence >= 0.7 ? 'emerald' : 'amber'} />
                  </div>
                  <p className="text-xs text-slate-600">{cls.evidence.join(' • ')}</p>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-sm">
                  <label htmlFor={`cls-cat-${idx}`} className="sr-only">Classification for {cls.tableId}</label>
                  <select
                    id={`cls-cat-${idx}`}
                    value={cls.category}
                    onChange={(e) => {
                      const cat = e.target.value as WorksheetCategory;
                      setClassifications((prev) =>
                        prev.map((c, i) =>
                          i === idx
                            ? {
                                ...c,
                                category: cat,
                                includeAsBoqItems: ['MAIN_BOQ', 'BOQ_CONTINUATION', 'EXTRA_NON_BOQ'].includes(cat),
                                isNonBoq: cat === 'EXTRA_NON_BOQ',
                              }
                            : c
                        )
                      );
                    }}
                    className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
                  >
                    {SHEET_CATEGORIES.map((sc) => (
                      <option key={sc} value={sc}>{sc.replace(/_/g, ' ')}</option>
                    ))}
                  </select>
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold">
                    <input
                      type="checkbox"
                      checked={cls.includeAsBoqItems}
                      onChange={(e) =>
                        setClassifications((prev) =>
                          prev.map((c, i) => (i === idx ? { ...c, includeAsBoqItems: e.target.checked } : c))
                        )
                      }
                    />
                    Import as BOQ
                  </label>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Step 4: Column Recognition & Mapping */}
      {step === 4 && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900">Field Mapping (No Blind Guessing)</h2>
            <div className="flex gap-2">
              <button type="button" onClick={() => setStep(3)} className="px-3 py-2 rounded-lg border border-slate-300 text-sm font-semibold">Back</button>
              <button type="button" disabled={busy} onClick={() => syncConfigure(5)} className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-semibold">
                {busy ? t('app.loading') : 'Review Custom Fields'}
              </button>
            </div>
          </div>

          {mappings
            .filter((mp) => classifications.some((c) => c.tableId === mp.tableId && c.includeAsBoqItems))
            .map((mp) => (
              <div key={mp.tableId} className="border border-slate-200 rounded-xl overflow-hidden bg-white">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-sm font-bold">{mp.tableId} (Header Row {mp.headerRowIdx + 1})</span>
                  {mp.hasConflicts && <StatusBadge label="CONFLICT" tone="red" />}
                  {mp.missingRequiredFields.length > 0 && (
                    <span className="text-xs font-semibold text-red-700">
                      Missing: {mp.missingRequiredFields.join(', ')}
                    </span>
                  )}
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="bg-slate-50 text-slate-700 border-b border-slate-100">
                      <tr>
                        <th className="px-3 py-2">Contractor Header</th>
                        <th className="px-3 py-2">BillX Field</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2">Type</th>
                        <th className="px-3 py-2">Samples</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {mp.columns.map((col, cIdx) => (
                        <tr key={col.colIndex} className={col.status === 'CONFLICT' ? 'bg-red-50/70' : ''}>
                          <td className="px-3 py-2 font-semibold">{col.header}</td>
                          <td className="px-3 py-2">
                            <label htmlFor={`map-${mp.tableId}-${col.colIndex}`} className="sr-only">
                              Map column {col.header}
                            </label>
                            <select
                              id={`map-${mp.tableId}-${col.colIndex}`}
                              value={col.targetField || ''}
                              onChange={(e) => {
                                const val = e.target.value || null;
                                setMappings((prev) =>
                                  prev.map((m) =>
                                    m.tableId !== mp.tableId
                                      ? m
                                      : {
                                          ...m,
                                          columns: m.columns.map((c, idx2) =>
                                            idx2 === cIdx ? { ...c, targetField: val, status: val ? 'CONFIRMED' : 'UNKNOWN' } : c
                                          ),
                                        }
                                  )
                                );
                              }}
                              className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-sm"
                            >
                              {CANONICAL_FIELDS.map((f) => (
                                <option key={f.id} value={f.id}>{f.label}</option>
                              ))}
                            </select>
                          </td>
                          <td className="px-3 py-2">
                            <StatusBadge
                              label={col.status}
                              tone={
                                col.status === 'CONFLICT'
                                  ? 'red'
                                  : col.status === 'CONFIRMED' || col.status === 'HIGH_CONFIDENCE'
                                    ? 'emerald'
                                    : col.status === 'LOW_CONFIDENCE'
                                      ? 'amber'
                                      : 'slate'
                              }
                            />
                          </td>
                          <td className="px-3 py-2 font-mono text-xs">{col.inferredType}</td>
                          <td className="px-3 py-2 text-xs text-slate-600">{col.sampleValues.slice(0, 3).join(' | ') || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
        </div>
      )}

      {/* Step 5: Custom Fields */}
      {step === 5 && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900">Unfamiliar Custom Fields ({customFields.length})</h2>
            <div className="flex gap-2">
              <button type="button" onClick={() => setStep(4)} className="px-3 py-2 rounded-lg border border-slate-300 text-sm font-semibold">Back</button>
              <button type="button" disabled={busy} onClick={() => syncConfigure(6)} className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-semibold">
                {busy ? t('app.loading') : 'Review Relationships'}
              </button>
            </div>
          </div>

          {customFields.length === 0 ? (
            <p className="text-sm text-slate-600 bg-slate-50 rounded-lg p-4 border border-slate-200">
              All columns matched standard BillX fields — no extra custom columns detected.
            </p>
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2">Preserve</th>
                    <th className="px-3 py-2">Column</th>
                    <th className="px-3 py-2">Key</th>
                    <th className="px-3 py-2">Data Type</th>
                    <th className="px-3 py-2">Category</th>
                    <th className="px-3 py-2">Analytics</th>
                    <th className="px-3 py-2">Samples</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {customFields.map((cf, idx) => (
                    <tr key={`${cf.tableId}-${cf.colIndex}`}>
                      <td className="px-3 py-2">
                        <input
                          type="checkbox"
                          aria-label={`Preserve ${cf.displayName}`}
                          checked={cf.preserve}
                          onChange={(e) =>
                            setCustomFields((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, preserve: e.target.checked } : x))
                            )
                          }
                        />
                      </td>
                      <td className="px-3 py-2 font-semibold">{cf.displayName}</td>
                      <td className="px-3 py-2 font-mono text-xs">{cf.fieldKey}</td>
                      <td className="px-3 py-2">
                        <select
                          aria-label={`Data type for ${cf.displayName}`}
                          value={cf.dataType}
                          onChange={(e) =>
                            setCustomFields((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, dataType: e.target.value as CustomFieldRow['dataType'] } : x))
                            )
                          }
                          className="px-2 py-1 border border-slate-300 rounded text-xs"
                        >
                          {['TEXT', 'INTEGER', 'NUMBER', 'DATE', 'BOOLEAN'].map((dt) => (
                            <option key={dt} value={dt}>{dt}</option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-2 text-xs">{cf.category}</td>
                      <td className="px-3 py-2">
                        <select
                          aria-label={`Analytics mode for ${cf.displayName}`}
                          value={cf.allowedAnalytics}
                          onChange={(e) =>
                            setCustomFields((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, allowedAnalytics: e.target.value as CustomFieldRow['allowedAnalytics'] } : x))
                            )
                          }
                          className="px-2 py-1 border border-slate-300 rounded text-xs"
                        >
                          {['NONE', 'FILTER', 'GROUP_BY', 'SUM_SAME_UNIT'].map((am) => (
                            <option key={am} value={am}>{am}</option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-2 text-xs text-slate-600">
                        {cf.sampleValues.slice(0, 3).join(', ') || '—'}
                        {cf.invalidCount > 0 && <span className="ml-1 text-red-700">({cf.invalidCount} invalid)</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Step 6: Multi-Sheet Relationships */}
      {step === 6 && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Link2 className="w-5 h-5 text-slate-700" aria-hidden="true" />
              <span>Multi-Sheet Relationships ({relationships.length})</span>
            </h2>
            <div className="flex gap-2">
              <button type="button" onClick={() => setStep(5)} className="px-3 py-2 rounded-lg border border-slate-300 text-sm font-semibold">Back</button>
              <button type="button" disabled={busy} onClick={() => syncConfigure(7)} className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-semibold">
                {busy ? t('app.loading') : 'Run Validation'}
              </button>
            </div>
          </div>

          {relationships.length === 0 ? (
            <p className="text-sm text-slate-600 bg-slate-50 rounded-lg p-4 border border-slate-200">
              Single-table BOQ workbook — no secondary worksheet links detected.
            </p>
          ) : (
            <div className="space-y-2.5">
              {relationships.map((r, idx) => (
                <div key={r.relationshipId} className="rounded-xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3 bg-white">
                  <div className="space-y-1 max-w-xl">
                    <div className="text-sm font-bold">
                      {r.sourceSheet} → {r.targetSheet}{' '}
                      <StatusBadge label={r.type.replace(/_/g, ' ')} tone="blue" />
                    </div>
                    <p className="text-xs text-slate-600">{r.evidence.join(' • ')}</p>
                  </div>
                  <select
                    aria-label={`Relationship status for ${r.sourceSheet}`}
                    value={r.status}
                    onChange={(e) =>
                      setRelationships((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, status: e.target.value as RelationshipRow['status'] } : x))
                      )
                    }
                    className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm"
                  >
                    {['SUGGESTED', 'CONFIRMED', 'AMBIGUOUS', 'UNLINKED', 'REJECTED'].map((st) => (
                      <option key={st} value={st}>{st}</option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Step 7: Validation Preview */}
      {step === 7 && validationSummary && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900">Validation Preview</h2>
            <div className="flex gap-2">
              <button type="button" onClick={() => setStep(6)} className="px-3 py-2 rounded-lg border border-slate-300 text-sm font-semibold">Back</button>
              <button
                type="button"
                disabled={busy || validationSummary.hasBlockingErrors}
                onClick={() => syncConfigure(8)}
                className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold disabled:opacity-50"
              >
                {busy ? t('app.loading') : 'Review Version Diff & Confirm'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-center text-xs">
            <div className="rounded-lg border p-2.5 bg-white"><div className="text-lg font-bold">{validationSummary.totalRows}</div>Total</div>
            <div className="rounded-lg border border-emerald-200 p-2.5 bg-emerald-50 text-emerald-900"><div className="text-lg font-bold">{validationSummary.validRows}</div>Valid</div>
            <div className="rounded-lg border border-amber-200 p-2.5 bg-amber-50 text-amber-900"><div className="text-lg font-bold">{validationSummary.warningRows + validationSummary.reviewRows}</div>Warn / Review</div>
            <div className="rounded-lg border border-red-200 p-2.5 bg-red-50 text-red-900"><div className="text-lg font-bold">{validationSummary.invalidRows}</div>Invalid</div>
            <div className="rounded-lg border p-2.5 bg-slate-50"><div className="text-sm font-bold">₹{Number(validationSummary.totalContractPlannedAmount).toLocaleString('en-IN')}</div>Contract Total</div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(['ALL', 'VALID', 'WARNING', 'REQUIRES_REVIEW', 'INVALID'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setValFilter(f)}
                className={`px-3 py-1 rounded-full text-xs font-semibold border ${
                  valFilter === f ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300'
                }`}
              >
                {f.replace('_', ' ')}
              </button>
            ))}
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-96">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 sticky top-0 border-b border-slate-200">
                <tr>
                  <th className="px-2.5 py-2">Skip</th>
                  <th className="px-2.5 py-2">Source</th>
                  <th className="px-2.5 py-2">Code</th>
                  <th className="px-2.5 py-2">Description</th>
                  <th className="px-2.5 py-2">Unit</th>
                  <th className="px-2.5 py-2 text-right">Qty</th>
                  <th className="px-2.5 py-2 text-right">Rate</th>
                  <th className="px-2.5 py-2 text-right">Supplied / Calc</th>
                  <th className="px-2.5 py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRows.map((row) => (
                  <tr key={row.rowKey} className={row.excluded ? 'opacity-40 bg-slate-50' : row.validationStatus === 'INVALID' ? 'bg-red-50/70' : ''}>
                    <td className="px-2.5 py-2">
                      <input
                        type="checkbox"
                        aria-label={`Exclude row ${row.itemCode}`}
                        checked={row.excluded}
                        onChange={(e) => {
                          const next = new Map(rowExclusions);
                          next.set(row.rowKey, e.target.checked);
                          setRowExclusions(next);
                          syncConfigure(7, next);
                        }}
                      />
                    </td>
                    <td className="px-2.5 py-2 font-mono">{row.sheetName}!R{row.rowNumber}</td>
                    <td className="px-2.5 py-2 font-mono font-semibold">
                      {row.itemCode}
                      {row.isNonBoq && <div className="text-[10px] text-blue-800">NON-BOQ</div>}
                    </td>
                    <td className="px-2.5 py-2 max-w-xs">
                      <div className="truncate font-medium">{row.description}</div>
                      {row.issues.slice(0, 2).map((iss, ii) => (
                        <div key={ii} className="text-[11px] text-amber-900">{iss.message}</div>
                      ))}
                    </td>
                    <td className="px-2.5 py-2 font-mono">{row.unit}</td>
                    <td className="px-2.5 py-2 text-right font-mono">{row.plannedQuantity}</td>
                    <td className="px-2.5 py-2 text-right font-mono">₹{row.unitRate}</td>
                    <td className="px-2.5 py-2 text-right font-mono">
                      ₹{row.plannedAmount.toLocaleString('en-IN')}
                      {row.suppliedAmount !== null && row.suppliedAmount !== row.calculatedAmount && (
                        <div className="text-[10px] text-amber-800">Sheet: ₹{row.suppliedAmount.toLocaleString('en-IN')}</div>
                      )}
                    </td>
                    <td className="px-2.5 py-2">
                      <StatusBadge
                        label={row.validationStatus}
                        tone={
                          row.validationStatus === 'VALID'
                            ? 'emerald'
                            : row.validationStatus === 'INVALID'
                              ? 'red'
                              : 'amber'
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Step 8: Version Diff & Explicit Confirmation */}
      {step === 8 && (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-5">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-700" aria-hidden="true" />
            <span>Confirm Version & Commit — {projectName}</span>
          </h2>

          {diffSummary && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center text-xs">
              <div className="bg-white rounded-lg border p-2"><div className="font-bold text-emerald-800">+{diffSummary.addedCount}</div>Added</div>
              <div className="bg-white rounded-lg border p-2"><div className="font-bold text-red-700">-{diffSummary.removedCount}</div>Removed</div>
              <div className="bg-white rounded-lg border p-2"><div className="font-bold text-amber-800">~{diffSummary.changedCount}</div>Changed</div>
              <div className="bg-white rounded-lg border p-2"><div className="font-bold">{diffSummary.unchangedCount}</div>Unchanged</div>
              <div className="bg-white rounded-lg border p-2"><div className="font-bold">{diffSummary.ambiguousCount}</div>Ambiguous</div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="ubiq-ver-label" className="block text-xs font-semibold text-slate-800 mb-1">
                New BOQ Version Label
              </label>
              <input
                id="ubiq-ver-label"
                type="text"
                value={versionLabel}
                onChange={(e) => setVersionLabel(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
              />
            </div>
            <div className="space-y-2 pt-4">
              {hasBaseline && (
                <label className="flex items-center gap-2 text-sm font-medium text-slate-800">
                  <input
                    type="checkbox"
                    checked={activateImmediately}
                    onChange={(e) => setActivateImmediately(e.target.checked)}
                  />
                  Activate immediately (baseline v1 remains locked forever)
                </label>
              )}
              <label className="flex items-center gap-2 text-sm font-medium text-slate-800">
                <input
                  type="checkbox"
                  checked={saveProfile}
                  onChange={(e) => setSaveProfile(e.target.checked)}
                />
                Save mapping profile for repeat contractor uploads
              </label>
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm font-semibold text-slate-900 bg-white p-3 rounded-lg border border-slate-200">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            I confirm these mappings, custom fields, and validation results are accurate for project commit.
          </label>

          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setStep(7)} className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-sm font-semibold">
              Back
            </button>
            <button
              type="button"
              disabled={!confirmed || busy}
              onClick={handleCommit}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              <span>{busy ? t('app.loading') : 'Commit BOQ Version'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Step 9: Import Results */}
      {step === 9 && commitReport && (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-5 space-y-3">
          <div className="flex items-center gap-2 text-emerald-900 font-bold text-base">
            <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
            <span>BOQ Import Committed — Version v{commitReport.versionNumber} ({commitReport.versionStatus})</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
            <div className="bg-white rounded-lg p-3 border border-emerald-200">Items Created: <strong>{commitReport.itemsCreated}</strong></div>
            <div className="bg-white rounded-lg p-3 border border-emerald-200">Sections: <strong>{commitReport.sectionsCreated}</strong></div>
            <div className="bg-white rounded-lg p-3 border border-emerald-200">Custom Fields: <strong>{commitReport.customFieldsRegistered}</strong></div>
            <div className="bg-white rounded-lg p-3 border border-emerald-200">Schedule Rows: <strong>{commitReport.schedulePeriodsCreated}</strong></div>
          </div>
          <button
            type="button"
            onClick={() => {
              setStep(1);
              setBatchId('');
              setCommitReport(null);
            }}
            className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-semibold"
          >
            Import Another Workbook
          </button>
        </div>
      )}
    </div>
  );
}
