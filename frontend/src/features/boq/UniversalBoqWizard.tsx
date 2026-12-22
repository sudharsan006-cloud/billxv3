import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Edit3,
  FileSpreadsheet,
  Link2,
  Layers,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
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
  reviewed?: boolean;
  excluded: boolean;
  issues: Array<{ code: string; message: string; cellRef?: string; status: string }>;
}

interface RowOverrideEntry {
  rowKey: string;
  excluded?: boolean;
  reviewed?: boolean;
  itemCode?: string;
  description?: string;
  unit?: string;
  plannedQuantity?: number;
  unitRate?: number;
  pricingType?: 'UNIT_RATE' | 'LUMP_SUM' | 'PERCENTAGE' | 'PROVISIONAL_SUM' | 'DAYWORK';
  isNonBoq?: boolean;
  sectionName?: string;
}

interface RowEditDraft {
  itemCode: string;
  sectionName: string;
  description: string;
  unit: string;
  plannedQuantity: string;
  unitRate: string;
  pricingType: 'UNIT_RATE' | 'LUMP_SUM' | 'PERCENTAGE' | 'PROVISIONAL_SUM' | 'DAYWORK';
  isNonBoq: boolean;
}

const IS1200_UNIT_SUGGESTIONS = ['cum', 'sqm', 'rmt', 'kg', 'mt', 'nos', 'ls', 'litre', 'bag', 'shift'];
const PRICING_TYPES: RowEditDraft['pricingType'][] = [
  'UNIT_RATE',
  'LUMP_SUM',
  'PERCENTAGE',
  'PROVISIONAL_SUM',
  'DAYWORK',
];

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
  const [rowOverrides, setRowOverrides] = useState<Map<string, RowOverrideEntry>>(new Map());
  const [editingRowKey, setEditingRowKey] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<RowEditDraft | null>(null);
  const [editError, setEditError] = useState('');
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
      setRowOverrides(new Map());
      setEditingRowKey(null);
      setEditDraft(null);
      setEditError('');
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

  const buildCurrentConfig = (overrideMap?: Map<string, RowOverrideEntry>) => {
    const ovMap = overrideMap ?? rowOverrides;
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
      rowOverrides: Array.from(ovMap.values()),
    };
  };

  const syncConfigure = async (
    goToStep?: number,
    overrideMap?: Map<string, RowOverrideEntry>
  ): Promise<boolean> => {
    if (!batchId) return false;
    setError('');
    setBusy(true);
    try {
      const res = await api.patch(
        `/boq/projects/${projectId}/imports/${batchId}/configure`,
        buildCurrentConfig(overrideMap)
      );
      applyPipelineData(res.data.data);
      if (goToStep === 8) {
        const diffRes = await api.get(`/boq/projects/${projectId}/imports/${batchId}/diff`);
        setDiffSummary(diffRes.data.data);
      }
      if (goToStep) setStep(goToStep);
      return true;
    } catch (err: unknown) {
      setError(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
          'Failed to apply configuration.'
      );
      return false;
    } finally {
      setBusy(false);
    }
  };

  const hasRowEdits = (rowKey: string): boolean => {
    const ov = rowOverrides.get(rowKey);
    if (!ov) return false;
    return (
      ov.itemCode !== undefined ||
      ov.description !== undefined ||
      ov.unit !== undefined ||
      ov.plannedQuantity !== undefined ||
      ov.unitRate !== undefined ||
      ov.pricingType !== undefined ||
      ov.isNonBoq !== undefined ||
      ov.sectionName !== undefined
    );
  };

  const openRowEditor = (row: ValidationRow) => {
    const ov = rowOverrides.get(row.rowKey);
    setEditError('');
    setEditingRowKey(row.rowKey);
    setEditDraft({
      itemCode: ov?.itemCode ?? row.externalItemCode,
      sectionName: ov?.sectionName ?? row.sectionName,
      description: ov?.description ?? row.description,
      unit: ov?.unit ?? row.unit,
      plannedQuantity: String(ov?.plannedQuantity ?? row.plannedQuantity),
      unitRate: String(ov?.unitRate ?? row.unitRate),
      pricingType: (ov?.pricingType ?? row.pricingType) as RowEditDraft['pricingType'],
      isNonBoq: ov?.isNonBoq ?? row.isNonBoq,
    });
  };

  const saveRowEdit = async (rowKey: string, markReviewed: boolean) => {
    if (!editDraft) return;
    const qtyNum = Number(editDraft.plannedQuantity.trim());
    const rateNum = Number(editDraft.unitRate.trim());
    if (!editDraft.description.trim()) {
      setEditError('Description is required.');
      return;
    }
    if (!editDraft.unit.trim()) {
      setEditError('Unit is required.');
      return;
    }
    if (editDraft.unit.trim().length > 30) {
      setEditError('Unit must be 30 characters or fewer.');
      return;
    }
    if (!editDraft.plannedQuantity.trim() || !Number.isFinite(qtyNum) || qtyNum < 0) {
      setEditError('Quantity must be a valid non-negative number.');
      return;
    }
    if (!editDraft.unitRate.trim() || !Number.isFinite(rateNum) || rateNum < 0) {
      setEditError('Unit Rate must be a valid non-negative number.');
      return;
    }
    if (editDraft.itemCode.trim().length > 60) {
      setEditError('Item Code must be 60 characters or fewer.');
      return;
    }

    setEditError('');
    const prev = rowOverrides.get(rowKey);
    const next = new Map(rowOverrides);
    next.set(rowKey, {
      ...prev,
      rowKey,
      itemCode: editDraft.itemCode.trim(),
      sectionName: editDraft.sectionName.trim() || 'General Scope',
      description: editDraft.description.trim(),
      unit: editDraft.unit.trim(),
      plannedQuantity: qtyNum,
      unitRate: rateNum,
      pricingType: editDraft.pricingType,
      isNonBoq: editDraft.isNonBoq,
      reviewed: markReviewed ? true : prev?.reviewed,
    });
    const ok = await syncConfigure(7, next);
    if (ok) {
      setRowOverrides(next);
      setEditingRowKey(null);
      setEditDraft(null);
    }
  };

  const resetRowEdit = async (rowKey: string) => {
    const prev = rowOverrides.get(rowKey);
    const next = new Map(rowOverrides);
    if (prev?.excluded) {
      next.set(rowKey, { rowKey, excluded: true });
    } else {
      next.delete(rowKey);
    }
    const ok = await syncConfigure(7, next);
    if (ok) {
      setRowOverrides(next);
      setEditingRowKey(null);
      setEditDraft(null);
      setEditError('');
    }
  };

  const toggleRowReviewed = async (row: ValidationRow) => {
    if (row.validationStatus === 'INVALID' || row.excluded) return;
    const prev = rowOverrides.get(row.rowKey);
    const next = new Map(rowOverrides);
    const nextReviewed = !row.reviewed;
    next.set(row.rowKey, { ...prev, rowKey: row.rowKey, reviewed: nextReviewed });
    const ok = await syncConfigure(7, next);
    if (ok) setRowOverrides(next);
  };

  const markAllReviewableRows = async (reviewedValue: boolean) => {
    const next = new Map(rowOverrides);
    let changed = 0;
    for (const row of validationItems) {
      if (row.excluded || row.validationStatus === 'INVALID') continue;
      if (reviewedValue && (row.validationStatus === 'WARNING' || row.validationStatus === 'REQUIRES_REVIEW')) {
        const prev = next.get(row.rowKey);
        next.set(row.rowKey, { ...prev, rowKey: row.rowKey, reviewed: true });
        changed++;
      } else if (!reviewedValue && row.reviewed) {
        const prev = next.get(row.rowKey);
        if (prev) {
          next.set(row.rowKey, { ...prev, reviewed: false });
          changed++;
        }
      }
    }
    if (changed === 0) return;
    const ok = await syncConfigure(7, next);
    if (ok) setRowOverrides(next);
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
      {step === 7 && validationSummary && (() => {
        const activeRowCount = Math.max(0, (validationSummary.totalRows || 0) - (validationSummary.excludedRows || 0));
        const reviewableCount = (validationSummary.warningRows || 0) + (validationSummary.reviewRows || 0);
        const reviewedCount = validationSummary.reviewedRows || validationItems.filter((r) => !r.excluded && r.reviewed).length;
        const canProceedToDiff = !busy && !validationSummary.hasBlockingErrors && activeRowCount > 0;
        const draftQty = editDraft ? Number(editDraft.plannedQuantity) : 0;
        const draftRate = editDraft ? Number(editDraft.unitRate) : 0;
        const draftTotal = Number.isFinite(draftQty) && Number.isFinite(draftRate) ? draftQty * draftRate : 0;

        return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-slate-900">Validation Preview</h2>
              <div className="flex gap-2">
                <button type="button" onClick={() => setStep(6)} className="px-3 py-2 rounded-lg border border-slate-300 text-sm font-semibold">Back</button>
                <button
                  type="button"
                  disabled={!canProceedToDiff}
                  onClick={() => syncConfigure(8)}
                  className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold disabled:opacity-50"
                >
                  {busy ? t('app.loading') : 'Review Version Diff & Confirm'}
                </button>
              </div>
            </div>

            {activeRowCount === 0 && (
              <FormAlert type="error" message="No active BOQ rows remain to import. Uncheck Skip on at least one item or upload a workbook with data rows." />
            )}
            {validationSummary.hasBlockingErrors && (
              <FormAlert type="error" message="Blocking errors remain — click Edit to fix each red row or Skip it before proceeding to Step 8." />
            )}

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-center text-xs">
              <div className="rounded-lg border p-2.5 bg-white"><div className="text-lg font-bold">{validationSummary.totalRows}</div>Total</div>
              <div className="rounded-lg border border-emerald-200 p-2.5 bg-emerald-50 text-emerald-900">
                <div className="text-lg font-bold">{validationSummary.validRows}</div>
                Valid{reviewedCount > 0 ? ` (${reviewedCount} reviewed)` : ''}
              </div>
              <div className="rounded-lg border border-amber-200 p-2.5 bg-amber-50 text-amber-950"><div className="text-lg font-bold">{reviewableCount}</div>Optional Review</div>
              <div className="rounded-lg border border-red-200 p-2.5 bg-red-50 text-red-900"><div className="text-lg font-bold">{validationSummary.invalidRows}</div>Blocking</div>
              <div className="rounded-lg border p-2.5 bg-slate-50"><div className="text-sm font-bold">₹{Number(validationSummary.totalContractPlannedAmount).toLocaleString('en-IN')}</div>Contract Total</div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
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
                    {f === 'INVALID' ? 'BLOCKING' : f.replace('_', ' ')}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {reviewableCount > 0 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => markAllReviewableRows(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Mark All Reviewed ({reviewableCount})</span>
                  </button>
                )}
                {reviewedCount > 0 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => markAllReviewableRows(false)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold disabled:opacity-50"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Clear Reviewed</span>
                  </button>
                )}
              </div>
            </div>

            <datalist id="ubiq-is1200-units">
              {IS1200_UNIT_SUGGESTIONS.map((u) => (
                <option key={u} value={u} />
              ))}
            </datalist>

            <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-[32rem]">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 sticky top-0 z-10 border-b border-slate-200">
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
                    <th className="px-2.5 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRows.map((row) => {
                    const isEditing = editingRowKey === row.rowKey && editDraft !== null;
                    const edited = hasRowEdits(row.rowKey);
                    const canApprove =
                      !row.excluded &&
                      row.validationStatus !== 'INVALID' &&
                      (row.validationStatus === 'WARNING' || row.validationStatus === 'REQUIRES_REVIEW' || row.reviewed);
                    const badgeLabel =
                      row.validationStatus === 'INVALID'
                        ? 'BLOCKING'
                        : row.validationStatus === 'REQUIRES_REVIEW'
                          ? 'REVIEW'
                          : row.reviewed
                            ? 'REVIEWED'
                            : row.validationStatus;

                    return (
                      <React.Fragment key={row.rowKey}>
                        <tr className={row.excluded ? 'opacity-40 bg-slate-50' : row.validationStatus === 'INVALID' ? 'bg-red-50/70' : row.reviewed ? 'bg-emerald-50/40' : ''}>
                          <td className="px-2.5 py-2">
                            <input
                              type="checkbox"
                              aria-label={`Exclude row ${row.itemCode}`}
                              checked={row.excluded}
                              onChange={(e) => {
                                const prev = rowOverrides.get(row.rowKey);
                                const next = new Map(rowOverrides);
                                next.set(row.rowKey, { ...prev, rowKey: row.rowKey, excluded: e.target.checked });
                                void syncConfigure(7, next).then((ok) => {
                                  if (ok) setRowOverrides(next);
                                });
                              }}
                            />
                          </td>
                          <td className="px-2.5 py-2 font-mono">{row.sheetName}!R{row.rowNumber}</td>
                          <td className="px-2.5 py-2 font-mono font-semibold">
                            {row.itemCode}
                            {row.isNonBoq && <div className="text-[10px] text-blue-800">NON-BOQ</div>}
                            {edited && <div className="text-[10px] text-indigo-700">EDITED</div>}
                          </td>
                          <td className="px-2.5 py-2 max-w-xs">
                            <div className="truncate font-medium" title={row.description}>{row.description}</div>
                            <div className="text-[10px] text-slate-500">{row.sectionName}</div>
                            {!row.reviewed && row.issues.slice(0, 2).map((iss, ii) => (
                              <div key={ii} className={`text-[11px] ${iss.status === 'INVALID' ? 'text-red-800 font-semibold' : 'text-amber-900'}`}>
                                {iss.message}
                              </div>
                            ))}
                          </td>
                          <td className="px-2.5 py-2 font-mono">{row.unit}</td>
                          <td className="px-2.5 py-2 text-right font-mono">{row.plannedQuantity}</td>
                          <td className="px-2.5 py-2 text-right font-mono">₹{row.unitRate.toLocaleString('en-IN')}</td>
                          <td className="px-2.5 py-2 text-right font-mono">
                            ₹{row.plannedAmount.toLocaleString('en-IN')}
                            {row.suppliedAmount !== null && row.suppliedAmount !== row.calculatedAmount && (
                              <div className="text-[10px] text-amber-800">Sheet: ₹{row.suppliedAmount.toLocaleString('en-IN')}</div>
                            )}
                          </td>
                          <td className="px-2.5 py-2">
                            <StatusBadge
                              label={badgeLabel}
                              tone={
                                row.validationStatus === 'VALID'
                                  ? 'emerald'
                                  : row.validationStatus === 'INVALID'
                                    ? 'red'
                                    : 'amber'
                              }
                            />
                          </td>
                          <td className="px-2.5 py-2 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={busy || row.excluded}
                                aria-label={`Edit row ${row.itemCode}`}
                                onClick={() => (isEditing ? setEditingRowKey(null) : openRowEditor(row))}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 font-semibold disabled:opacity-40"
                              >
                                <Edit3 className="w-3 h-3" aria-hidden="true" />
                                <span>Edit</span>
                              </button>
                              {canApprove && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  aria-label={row.reviewed ? `Unmark reviewed ${row.itemCode}` : `Approve row ${row.itemCode}`}
                                  onClick={() => toggleRowReviewed(row)}
                                  className={`inline-flex items-center gap-1 px-2 py-1 rounded border font-semibold disabled:opacity-40 ${
                                    row.reviewed
                                      ? 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                                      : 'border-amber-300 bg-amber-50 text-amber-950 hover:bg-amber-100'
                                  }`}
                                >
                                  <Check className="w-3 h-3" aria-hidden="true" />
                                  <span>{row.reviewed ? 'Undo' : 'Approve'}</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                        {isEditing && editDraft && (
                          <tr className="bg-slate-50 border-y border-slate-300">
                            <td colSpan={10} className="p-4">
                              <div className="space-y-3">
                                <div className="flex items-center justify-between">
                                  <span className="font-bold text-slate-900 text-xs">
                                    Edit Row — {row.sheetName}!R{row.rowNumber} ({row.itemCode})
                                  </span>
                                  <button
                                    type="button"
                                    aria-label="Close row editor"
                                    onClick={() => {
                                      setEditingRowKey(null);
                                      setEditDraft(null);
                                      setEditError('');
                                    }}
                                    className="p-1 rounded hover:bg-slate-200 text-slate-600"
                                  >
                                    <X className="w-4 h-4" aria-hidden="true" />
                                  </button>
                                </div>
                                {editError && <FormAlert type="error" message={editError} />}
                                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                                  <div>
                                    <label htmlFor={`edit-code-${row.rowKey}`} className="block text-[11px] font-semibold text-slate-700 mb-1">
                                      Item Code
                                    </label>
                                    <input
                                      id={`edit-code-${row.rowKey}`}
                                      type="text"
                                      maxLength={60}
                                      value={editDraft.itemCode}
                                      onChange={(e) => setEditDraft({ ...editDraft, itemCode: e.target.value })}
                                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white text-xs font-mono"
                                    />
                                  </div>
                                  <div>
                                    <label htmlFor={`edit-sec-${row.rowKey}`} className="block text-[11px] font-semibold text-slate-700 mb-1">
                                      Section
                                    </label>
                                    <input
                                      id={`edit-sec-${row.rowKey}`}
                                      type="text"
                                      maxLength={200}
                                      value={editDraft.sectionName}
                                      onChange={(e) => setEditDraft({ ...editDraft, sectionName: e.target.value })}
                                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white text-xs"
                                    />
                                  </div>
                                  <div className="sm:col-span-2">
                                    <label htmlFor={`edit-desc-${row.rowKey}`} className="block text-[11px] font-semibold text-slate-700 mb-1">
                                      Description *
                                    </label>
                                    <input
                                      id={`edit-desc-${row.rowKey}`}
                                      type="text"
                                      value={editDraft.description}
                                      onChange={(e) => setEditDraft({ ...editDraft, description: e.target.value })}
                                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white text-xs"
                                    />
                                  </div>
                                  <div>
                                    <label htmlFor={`edit-unit-${row.rowKey}`} className="block text-[11px] font-semibold text-slate-700 mb-1">
                                      Unit (IS 1200) *
                                    </label>
                                    <input
                                      id={`edit-unit-${row.rowKey}`}
                                      type="text"
                                      list="ubiq-is1200-units"
                                      maxLength={30}
                                      value={editDraft.unit}
                                      onChange={(e) => setEditDraft({ ...editDraft, unit: e.target.value })}
                                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white text-xs font-mono"
                                    />
                                  </div>
                                  <div>
                                    <label htmlFor={`edit-qty-${row.rowKey}`} className="block text-[11px] font-semibold text-slate-700 mb-1">
                                      Quantity *
                                    </label>
                                    <input
                                      id={`edit-qty-${row.rowKey}`}
                                      type="number"
                                      step="any"
                                      min="0"
                                      value={editDraft.plannedQuantity}
                                      onChange={(e) => setEditDraft({ ...editDraft, plannedQuantity: e.target.value })}
                                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white text-xs font-mono text-right"
                                    />
                                  </div>
                                  <div>
                                    <label htmlFor={`edit-rate-${row.rowKey}`} className="block text-[11px] font-semibold text-slate-700 mb-1">
                                      Unit Rate (₹) *
                                    </label>
                                    <input
                                      id={`edit-rate-${row.rowKey}`}
                                      type="number"
                                      step="any"
                                      min="0"
                                      value={editDraft.unitRate}
                                      onChange={(e) => setEditDraft({ ...editDraft, unitRate: e.target.value })}
                                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white text-xs font-mono text-right"
                                    />
                                  </div>
                                  <div>
                                    <label htmlFor={`edit-price-${row.rowKey}`} className="block text-[11px] font-semibold text-slate-700 mb-1">
                                      Pricing Type
                                    </label>
                                    <select
                                      id={`edit-price-${row.rowKey}`}
                                      value={editDraft.pricingType}
                                      onChange={(e) => setEditDraft({ ...editDraft, pricingType: e.target.value as RowEditDraft['pricingType'] })}
                                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white text-xs"
                                    >
                                      {PRICING_TYPES.map((pt) => (
                                        <option key={pt} value={pt}>{pt.replace(/_/g, ' ')}</option>
                                      ))}
                                    </select>
                                  </div>
                                </div>
                                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                                  <div className="flex flex-wrap items-center gap-4">
                                    <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                                      <input
                                        type="checkbox"
                                        checked={editDraft.isNonBoq}
                                        onChange={(e) => setEditDraft({ ...editDraft, isNonBoq: e.target.checked })}
                                      />
                                      Non-BOQ / Extra Item
                                    </label>
                                    <span className="text-xs font-mono text-slate-700">
                                      Calculated: <strong>₹{draftTotal.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</strong>
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap gap-2">
                                    {edited && (
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => resetRowEdit(row.rowKey)}
                                        className="px-3 py-1.5 rounded border border-slate-300 bg-white text-slate-700 text-xs font-semibold"
                                      >
                                        Reset Row
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingRowKey(null);
                                        setEditDraft(null);
                                        setEditError('');
                                      }}
                                      className="px-3 py-1.5 rounded border border-slate-300 bg-white text-slate-700 text-xs font-semibold"
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => saveRowEdit(row.rowKey, false)}
                                      className="px-3 py-1.5 rounded bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-50"
                                    >
                                      Save Changes
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => saveRowEdit(row.rowKey, true)}
                                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold disabled:opacity-50"
                                    >
                                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                      <span>Save &amp; Approve</span>
                                    </button>
                                  </div>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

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
