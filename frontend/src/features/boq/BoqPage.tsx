import React, { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Download,
  Upload,
  Lock,
  CheckCircle2,
  AlertTriangle,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  Columns3,
  FileEdit,
} from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { FormAlert, StatusBadge } from '../../components/StatusBadge';
import { UniversalBoqWizard } from './UniversalBoqWizard';

interface BoqItemRow {
  id: string;
  itemNo: number;
  itemCode: string;
  dsrCode: string | null;
  description: string;
  unit: string;
  section: string;
  plannedQuantity: number;
  unitRate: number;
  plannedAmount: number;
  qtyUptoPrev: number;
  qtyThisPeriod: number;
  qtyUptoDate: number;
  qtyBalance: number;
  amtUptoDate: number;
  completionPct: number;
}

interface ParsedIssue {
  rowNumber: number;
  itemCode: string;
  code: string;
  severity: 'ERROR' | 'AMBIGUOUS' | 'WARNING';
  message: string;
  suggestedValue?: string;
}

interface ParsedRow {
  rowNumber: number;
  sectionName: string;
  itemNo: number;
  itemCode: string;
  dsrCode: string | null;
  description: string;
  unit: string;
  plannedQuantity: number;
  unitRate: number;
  plannedAmount: number;
  catalogMatchStatus: string;
  catalogSuggestions: Array<{ dsrCode: string; description: string; unit: string }>;
  issues: ParsedIssue[];
}

interface ManualBoqItem {
  itemCode: string;
  description: string;
  unit: string;
  plannedQuantity: number;
  unitRate: number;
}

interface ManualBoqSection {
  code?: string;
  title: string;
  items: ManualBoqItem[];
}

interface ColumnInspectionState {
  file: File;
  fileName: string;
  sheetNames: string[];
  selectedSheet: string;
  headerRowIdx: number;
  headers: string[];
  sampleRows: string[][];
  mapping: {
    itemNoCol: number;
    itemCodeCol: number;
    descriptionCol: number;
    unitCol: number;
    quantityCol: number;
    rateCol: number;
    amountCol: number;
    sectionCol: number;
  };
}

const TEMPLATE_TYPES = [
  { id: 'ROADS', label: 'Roads & Highways' },
  { id: 'BUILDINGS', label: 'Buildings' },
  { id: 'BRIDGES', label: 'Bridges' },
  { id: 'CULVERTS_DRAINAGE', label: 'Culverts & Drainage' },
  { id: 'IRRIGATION_CANAL', label: 'Irrigation & Canal' },
  { id: 'WATER_SUPPLY', label: 'Water Supply' },
  { id: 'OTHER', label: 'Other Civil Works' },
];

const IS1200_COMMON_UNITS = ['cum', 'sqm', 'rmt', 'MT', 'kg', 'nos', 'Ltr', 'LS'];

interface BoqProjectInfo {
  id?: string;
  code?: string;
  name?: string;
  projectType?: string;
  plannedBudget?: number | string | null;
  contractValue?: number | string | null;
  contracts?: Array<{ id: string; contractType: string; contractNumber?: string | null }>;
}

export function BoqPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { t } = useTranslation();
  const { can } = useAuth();

  const [items, setItems] = useState<BoqItemRow[]>([]);
  const [version, setVersion] = useState<{ id: string; versionNumber: number; label: string; isBaseline: boolean } | null>(null);
  const [versions, setVersions] = useState<Array<{ id: string; versionNumber: number; label: string; isBaseline: boolean }>>([]);
  const [projectInfo, setProjectInfo] = useState<BoqProjectInfo | null>(null);
  const [projectError, setProjectError] = useState('');
  const [templateType, setTemplateType] = useState('ROADS');
  const [parsedPreview, setParsedPreview] = useState<{
    fileName: string;
    items: ParsedRow[];
    issues: ParsedIssue[];
    hasBlockingErrors: boolean;
    hasAmbiguities: boolean;
  } | null>(null);
  const [versionLabel, setVersionLabel] = useState('Baseline BOQ');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);

  const [editorTab, setEditorTab] = useState<'excel' | 'universal' | 'manual'>('excel');
  const [manualLabel, setManualLabel] = useState('Manual Baseline BOQ');
  const [manualSections, setManualSections] = useState<ManualBoqSection[]>([]);
  const [unitOptions, setUnitOptions] = useState<string[]>(IS1200_COMMON_UNITS);
  const [columnInspection, setColumnInspection] = useState<ColumnInspectionState | null>(null);
  const loadSeqRef = useRef(0);

  useEffect(() => {
    api
      .get('/inventory/masters/units')
      .then((res) => {
        const list: Array<{ code?: string }> = Array.isArray(res.data?.data) ? res.data.data : [];
        if (list.length > 0) {
          const merged = Array.from(
            new Set([
              ...list.map((u) => String(u.code || '').trim()).filter(Boolean),
              ...IS1200_COMMON_UNITS,
            ])
          );
          setUnitOptions(merged);
        }
      })
      .catch(() => {});
  }, []);

  const loadBoq = async (versionId?: string) => {
    const seq = ++loadSeqRef.current;
    if (!projectId) {
      setLoading(false);
      setProjectError('Select a valid project before viewing or managing BOQ items.');
      return;
    }
    setLoading(true);
    setProjectError('');
    try {
      const [itemsRes, verRes, projRes] = await Promise.all([
        api.get(`/boq/projects/${projectId}/items${versionId ? `?versionId=${versionId}` : ''}`),
        api.get(`/boq/projects/${projectId}/versions`),
        api.get(`/projects/${projectId}`),
      ]);
      if (seq !== loadSeqRef.current) return;
      setItems(Array.isArray(itemsRes.data?.data) ? itemsRes.data.data : []);
      setVersion(itemsRes.data?.version || null);
      setVersions(Array.isArray(verRes.data?.data) ? verRes.data.data : []);

      const rawProj = projRes?.data?.data;
      if (rawProj && typeof rawProj === 'object' && !Array.isArray(rawProj) && (rawProj.id || rawProj.name)) {
        const info = rawProj as BoqProjectInfo;
        setProjectInfo(info);
        if (info.projectType) setTemplateType(info.projectType);
      } else {
        setProjectInfo(null);
      }
    } catch (err: unknown) {
      if (seq !== loadSeqRef.current) return;
      const errMsg =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        'Failed to load project BOQ';
      setItems([]);
      setVersion(null);
      setVersions([]);
      setProjectInfo(null);
      setProjectError(errMsg);
      setError(errMsg);
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  };

  const loadDefaultSections = async (typeOverride?: string) => {
    const pType = typeOverride || templateType;
    setError('');
    try {
      const res = await api.get(`/boq/default-sections/${pType}`);
      const defs: Array<{ code: string; title: string }> = res.data?.data || [];
      setManualSections(
        defs.map((s, idx) => ({
          code: s.code,
          title: s.title,
          items: [
            {
              itemCode: `${s.code || `SEC-${idx + 1}`}.1`,
              description: '',
              unit: 'cum',
              plannedQuantity: 0,
              unitRate: 0,
            },
          ],
        }))
      );
      setEditorTab('manual');
    } catch {
      setError('Failed to load default sections for project type.');
    }
  };

  useEffect(() => {
    setItems([]);
    setVersion(null);
    setVersions([]);
    setProjectInfo(null);
    setProjectError('');
    setParsedPreview(null);
    setColumnInspection(null);
    setManualSections([]);
    setEditorTab('excel');
    setVersionLabel('Baseline BOQ');
    setManualLabel('Manual Baseline BOQ');
    setError('');
    setSuccess('');
    loadBoq();
  }, [projectId]);

  const downloadBlob = async (url: string, filename: string) => {
    const res = await api.get(url, { responseType: 'blob' });
    const blobUrl = window.URL.createObjectURL(res.data);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.URL.revokeObjectURL(blobUrl);
  };

  const inspectColumnsForFile = async (file: File, sheetName?: string, headerRowIdx?: number) => {
    if (!projectId) return;
    setUploading(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (sheetName) fd.append('sheetName', sheetName);
      if (headerRowIdx !== undefined) fd.append('headerRowIdx', String(headerRowIdx));
      const res = await api.post(`/boq/projects/${projectId}/inspect-columns`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const d = res.data.data;
      const s = d.suggestedMapping || {};
      setColumnInspection({
        file,
        fileName: res.data.fileName || file.name,
        sheetNames: d.sheetNames || [],
        selectedSheet: d.selectedSheet,
        headerRowIdx: d.headerRowIdx ?? 0,
        headers: d.headers || [],
        sampleRows: d.sampleRows || [],
        mapping: {
          itemNoCol: s.itemNoCol ?? -1,
          itemCodeCol: s.itemCodeCol ?? -1,
          descriptionCol: s.descriptionCol ?? 0,
          unitCol: s.unitCol ?? Math.min(1, Math.max(0, (d.headers?.length || 1) - 1)),
          quantityCol: s.quantityCol ?? Math.min(2, Math.max(0, (d.headers?.length || 1) - 1)),
          rateCol: s.rateCol ?? Math.min(3, Math.max(0, (d.headers?.length || 1) - 1)),
          amountCol: s.amountCol ?? -1,
          sectionCol: s.sectionCol ?? -1,
        },
      });
    } catch (err: unknown) {
      setError(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
          'Failed to inspect Excel columns'
      );
    } finally {
      setUploading(false);
    }
  };

  const handleParseWithMapping = async () => {
    if (!projectId || !columnInspection) return;
    setUploading(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('file', columnInspection.file);
      fd.append(
        'columnMapping',
        JSON.stringify({
          sheetName: columnInspection.selectedSheet,
          headerRowIdx: columnInspection.headerRowIdx,
          ...columnInspection.mapping,
        })
      );
      const res = await api.post(`/boq/projects/${projectId}/parse`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setParsedPreview({
        fileName: res.data.fileName,
        ...res.data.data,
      });
      setColumnInspection(null);
    } catch (err: unknown) {
      setError(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
          'Mapped parse failed'
      );
    } finally {
      setUploading(false);
    }
  };

  const handleUploadParse = async (file: File) => {
    if (!projectId) return;
    setError('');
    setSuccess('');
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await api.post(`/boq/projects/${projectId}/parse`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setParsedPreview({
        fileName: res.data.fileName,
        ...res.data.data,
      });
    } catch {
      // Automatically fall back to interactive Column Mapping Wizard when standard headers don't match (Test F)
      setUploading(false);
      await inspectColumnsForFile(file);
      return;
    } finally {
      setUploading(false);
    }
  };

  const handleSaveManualBoq = async () => {
    if (!projectId) return;
    const validSections = manualSections
      .map((s) => ({
        code: s.code,
        title: s.title.trim() || 'General Scope',
        items: s.items.filter((it) => it.description.trim() !== ''),
      }))
      .filter((s) => s.items.length > 0);

    if (validSections.length === 0) {
      setError('Add at least one BOQ line item with a description before saving.');
      return;
    }

    setUploading(true);
    setError('');
    setSuccess('');
    try {
      await api.post(`/boq/projects/${projectId}/manual-save`, {
        label: manualLabel || 'Manual BOQ',
        makeBaseline: versions.length === 0,
        sections: validSections,
      });
      setSuccess('Manual BOQ sections and items saved as active project version.');
      await loadBoq();
      setEditorTab('excel');
    } catch (err: unknown) {
      setError(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
          'Failed to save Manual BOQ'
      );
    } finally {
      setUploading(false);
    }
  };

  const updateManualItem = (
    secIdx: number,
    rowIdx: number,
    field: keyof ManualBoqItem,
    val: string | number
  ) => {
    setManualSections((prev) =>
      prev.map((sec, sI) => {
        if (sI !== secIdx) return sec;
        const nextItems = sec.items.map((it, rI) => (rI === rowIdx ? { ...it, [field]: val } : it));
        return { ...sec, items: nextItems };
      })
    );
  };

  const moveManualItem = (secIdx: number, rowIdx: number, dir: -1 | 1) => {
    setManualSections((prev) =>
      prev.map((sec, sI) => {
        if (sI !== secIdx) return sec;
        const targetIdx = rowIdx + dir;
        if (targetIdx < 0 || targetIdx >= sec.items.length) return sec;
        const nextItems = [...sec.items];
        [nextItems[rowIdx], nextItems[targetIdx]] = [nextItems[targetIdx], nextItems[rowIdx]];
        return { ...sec, items: nextItems };
      })
    );
  };

  const updatePreviewRow = (idx: number, field: keyof ParsedRow, value: string | number) => {
    if (!parsedPreview) return;
    const next = [...parsedPreview.items];
    const row = { ...next[idx], [field]: value };
    if (field === 'plannedQuantity' || field === 'unitRate') {
      row.plannedAmount = Math.round(Number(row.plannedQuantity) * Number(row.unitRate) * 100) / 100;
    }
    next[idx] = row;
    setParsedPreview({ ...parsedPreview, items: next });
  };

  const handleCommit = async () => {
    if (!projectId || !parsedPreview) return;
    setError('');
    setUploading(true);
    try {
      await api.post(`/boq/projects/${projectId}/commit`, {
        label: versionLabel,
        sourceFileName: parsedPreview.fileName,
        makeBaseline: versions.length === 0,
        items: parsedPreview.items.map((r) => ({
          sectionName: r.sectionName,
          itemNo: r.itemNo,
          itemCode: r.itemCode,
          dsrCode: r.dsrCode,
          description: r.description,
          unit: r.unit,
          plannedQuantity: r.plannedQuantity,
          unitRate: r.unitRate,
          isNonBoq: false,
        })),
      });
      setParsedPreview(null);
      setSuccess('BOQ version saved cleanly without overwriting previous versions.');
      await loadBoq();
    } catch (err: unknown) {
      setError(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
          'Commit failed'
      );
    } finally {
      setUploading(false);
    }
  };

  const handleLockBaseline = async () => {
    if (!projectId || !version) return;
    await api.post(`/boq/projects/${projectId}/versions/${version.id}/lock`);
    setSuccess('Contract baseline locked.');
    loadBoq(version.id);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('boq.title')}</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            IS 1200 standardized 6-column BOQ with baseline version preservation
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {versions.length > 0 && (
            <select
              aria-label="Select BOQ Version"
              value={version?.id || ''}
              onChange={(e) => loadBoq(e.target.value)}
              className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm font-semibold"
            >
              {versions.map((v) => (
                <option key={v.id} value={v.id}>
                  v{v.versionNumber} — {v.label} {v.isBaseline ? '(Baseline)' : ''}
                </option>
              ))}
            </select>
          )}
          {version && !version.isBaseline && can('boq:baseline:lock') && (
            <button
              type="button"
              onClick={handleLockBaseline}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-50"
            >
              <Lock className="w-4 h-4" aria-hidden="true" />
              <span>{t('boq.lockBaseline')}</span>
            </button>
          )}
          {version?.isBaseline && <StatusBadge label={t('boq.baselineLocked')} tone="emerald" />}
        </div>
      </div>

      {projectInfo && (
        <section
          aria-label="Selected Project Details"
          className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-sm"
        >
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <div>
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-700">Project: </span>
              <span className="font-bold text-slate-900">{projectInfo.name || projectId}</span>
            </div>
            <div>
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-700">Code / ID: </span>
              <span className="font-mono font-semibold text-slate-800">{projectInfo.code || projectInfo.id || projectId}</span>
            </div>
            {projectInfo.projectType && (
              <div>
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-700">Category: </span>
                <span className="font-semibold text-slate-800">{projectInfo.projectType}</span>
              </div>
            )}
          </div>
          {(projectInfo.plannedBudget != null || projectInfo.contractValue != null) && (
            <div className="flex flex-wrap items-center gap-4">
              {projectInfo.plannedBudget != null && (
                <div>
                  <span className="text-xs font-semibold uppercase tracking-wide text-slate-700">Planned Budget: </span>
                  <span className="font-bold text-slate-900">
                    ₹{Number(projectInfo.plannedBudget).toLocaleString('en-IN')}
                  </span>
                </div>
              )}
              {projectInfo.contractValue != null && (
                <div>
                  <span className="text-xs font-semibold uppercase tracking-wide text-slate-700">Contract Value: </span>
                  <span className="font-semibold text-slate-800">
                    ₹{Number(projectInfo.contractValue).toLocaleString('en-IN')}
                  </span>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {error && <FormAlert type="error" message={error} />}
      {!error && projectError && <FormAlert type="error" message={projectError} />}
      {success && <FormAlert type="success" message={success} />}

      {/* Template Download, Column-Mapped Excel Upload & Manual BOQ Editor (Tests D, E, F) */}
      {can('boq:write') && Boolean(projectId) && !projectError && (
        <section className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setEditorTab('excel')}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold ${
                  editorTab === 'excel' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-800'
                }`}
              >
                <Columns3 className="w-4 h-4" aria-hidden="true" />
                <span>{t('boq.excelImport')}</span>
              </button>
              <button
                type="button"
                onClick={() => setEditorTab('universal')}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold ${
                  editorTab === 'universal' ? 'bg-amber-600 text-white' : 'bg-white border border-slate-300 text-slate-800'
                }`}
              >
                <Columns3 className="w-4 h-4" aria-hidden="true" />
                <span>{t('boq.universalTab')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (manualSections.length === 0) {
                    loadDefaultSections();
                  } else {
                    setEditorTab('manual');
                  }
                }}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold ${
                  editorTab === 'manual' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-800'
                }`}
              >
                <FileEdit className="w-4 h-4" aria-hidden="true" />
                <span>{t('boq.manualEditor')}</span>
              </button>
            </div>
          </div>

          {editorTab === 'excel' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-end">
              <div className="space-y-2">
                <label htmlFor="tpl-type" className="block text-sm font-semibold text-slate-800">
                  Standard Project-Type BOQ Template (IS 1200 + DSR Dropdowns)
                </label>
                <div className="flex flex-wrap gap-2">
                  <select
                    id="tpl-type"
                    value={templateType}
                    onChange={(e) => setTemplateType(e.target.value)}
                    className="flex-1 min-w-[200px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
                  >
                    {TEMPLATE_TYPES.map((tp) => (
                      <option key={tp.id} value={tp.id}>
                        {tp.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() =>
                      downloadBlob(
                        `/boq/templates/${templateType}`,
                        `BillX_V3_BOQ_${templateType}.xlsx`
                      )
                    }
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold"
                  >
                    <Download className="w-4 h-4" aria-hidden="true" />
                    <span>{t('boq.downloadTemplate')}</span>
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <span className="block text-sm font-semibold text-slate-800">
                  {t('boq.uploadExcel')}
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label
                    htmlFor="boq-upload"
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border-2 border-dashed border-amber-500 bg-amber-50 hover:bg-amber-100 text-amber-950 font-semibold text-sm cursor-pointer"
                  >
                    <Upload className="w-4 h-4" aria-hidden="true" />
                    <span>{uploading ? t('app.loading') : 'Auto-Parse (.xlsx / .xls)'}</span>
                    <input
                      id="boq-upload"
                      type="file"
                      accept=".xlsx,.xls"
                      className="sr-only"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleUploadParse(f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  <label
                    htmlFor="boq-upload-map"
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-900 font-semibold text-sm cursor-pointer"
                  >
                    <Columns3 className="w-4 h-4" aria-hidden="true" />
                    <span>{t('boq.mapColumns')}</span>
                    <input
                      id="boq-upload-map"
                      type="file"
                      accept=".xlsx,.xls"
                      className="sr-only"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) inspectColumnsForFile(f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
              </div>
            </div>
          )}

          {editorTab === 'universal' && projectId && (
            <UniversalBoqWizard
              key={projectId}
              projectId={projectId}
              projectName={projectInfo?.name || projectId}
              contracts={projectInfo?.contracts || []}
              hasBaseline={versions.some((v) => v.isBaseline)}
              existingVersionCount={versions.length}
              onCommitted={(verId) => {
                setSuccess('Universal BOQ workbook committed successfully.');
                loadBoq(verId);
              }}
            />
          )}

          {editorTab === 'manual' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-3 bg-slate-50 p-3.5 rounded-lg border border-slate-200">
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label htmlFor="manual-tpl-type" className="block text-xs font-semibold text-slate-700 mb-1">
                      Default Sections By Project Type
                    </label>
                    <select
                      id="manual-tpl-type"
                      value={templateType}
                      onChange={(e) => setTemplateType(e.target.value)}
                      className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
                    >
                      {TEMPLATE_TYPES.map((tp) => (
                        <option key={tp.id} value={tp.id}>{tp.label}</option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={() => loadDefaultSections(templateType)}
                    className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-sm font-semibold text-slate-800"
                  >
                    {t('boq.loadDefaults')}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setManualSections((prev) => [
                        ...prev,
                        {
                          code: `SEC-${prev.length + 1}`,
                          title: `${prev.length + 1}. Custom Scope Section`,
                          items: [{ itemCode: `C-${prev.length + 1}.1`, description: '', unit: 'cum', plannedQuantity: 0, unitRate: 0 }],
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-800"
                  >
                    <Plus className="w-4 h-4" aria-hidden="true" />
                    <span>{t('boq.addSection')}</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-end gap-2">
                  <div>
                    <label htmlFor="manual-ver-label" className="block text-xs font-semibold text-slate-700 mb-1">
                      BOQ Version Label
                    </label>
                    <input
                      id="manual-ver-label"
                      value={manualLabel}
                      onChange={(e) => setManualLabel(e.target.value)}
                      className="px-3 py-2 rounded-lg border border-slate-300 text-sm"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={handleSaveManualBoq}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-bold"
                  >
                    <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                    <span>{t('boq.saveManualBoq')}</span>
                  </button>
                </div>
              </div>

              <div className="space-y-4">
                {manualSections.map((sec, secIdx) => (
                  <div key={secIdx} className="rounded-xl border border-slate-200 overflow-hidden">
                    <div className="bg-slate-100 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200">
                      <div className="flex-1 min-w-[240px]">
                        <label htmlFor={`sec-title-${secIdx}`} className="sr-only">Section Title</label>
                        <input
                          id={`sec-title-${secIdx}`}
                          value={sec.title}
                          onChange={(e) =>
                            setManualSections((prev) =>
                              prev.map((s, idx) => (idx === secIdx ? { ...s, title: e.target.value } : s))
                            )
                          }
                          className="w-full max-w-md px-2.5 py-1 rounded border border-slate-300 bg-white text-sm font-bold text-slate-900"
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setManualSections((prev) =>
                              prev.map((s, idx) =>
                                idx === secIdx
                                  ? {
                                      ...s,
                                      items: [
                                        ...s.items,
                                        {
                                          itemCode: `${s.code || `S${idx + 1}`}.${s.items.length + 1}`,
                                          description: '',
                                          unit: 'cum',
                                          plannedQuantity: 0,
                                          unitRate: 0,
                                        },
                                      ],
                                    }
                                  : s
                              )
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-900 text-white text-xs font-semibold"
                        >
                          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{t('boq.addRow')}</span>
                        </button>
                      </div>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 uppercase text-slate-600">
                            <th className="p-2">Code</th>
                            <th className="p-2">Description</th>
                            <th className="p-2">Unit</th>
                            <th className="p-2 text-right">Qty</th>
                            <th className="p-2 text-right">Rate (₹)</th>
                            <th className="p-2 text-right">Amount</th>
                            <th className="p-2">Order / Del</th>
                          </tr>
                        </thead>
                        <tbody>
                          {sec.items.map((row, rIdx) => (
                            <tr key={rIdx} className="border-b border-slate-100">
                              <td className="p-2">
                                <label htmlFor={`m-code-${secIdx}-${rIdx}`} className="sr-only">Item Code</label>
                                <input
                                  id={`m-code-${secIdx}-${rIdx}`}
                                  value={row.itemCode}
                                  onChange={(e) => updateManualItem(secIdx, rIdx, 'itemCode', e.target.value)}
                                  className="w-24 px-2 py-1 rounded border border-slate-300 font-mono"
                                />
                              </td>
                              <td className="p-2">
                                <label htmlFor={`m-desc-${secIdx}-${rIdx}`} className="sr-only">Description</label>
                                <input
                                  id={`m-desc-${secIdx}-${rIdx}`}
                                  value={row.description}
                                  placeholder="Enter work description"
                                  onChange={(e) => updateManualItem(secIdx, rIdx, 'description', e.target.value)}
                                  className="w-full min-w-[200px] px-2 py-1 rounded border border-slate-300"
                                />
                              </td>
                              <td className="p-2">
                                <label htmlFor={`m-unit-${secIdx}-${rIdx}`} className="sr-only">Unit</label>
                                <select
                                  id={`m-unit-${secIdx}-${rIdx}`}
                                  value={row.unit}
                                  onChange={(e) => updateManualItem(secIdx, rIdx, 'unit', e.target.value)}
                                  className="px-2 py-1 rounded border border-slate-300 bg-white"
                                >
                                  {unitOptions.map((u) => (
                                    <option key={u} value={u}>{u}</option>
                                  ))}
                                </select>
                              </td>
                              <td className="p-2 text-right">
                                <label htmlFor={`m-qty-${secIdx}-${rIdx}`} className="sr-only">Quantity</label>
                                <input
                                  id={`m-qty-${secIdx}-${rIdx}`}
                                  type="number"
                                  step="0.01"
                                  value={row.plannedQuantity}
                                  onChange={(e) => updateManualItem(secIdx, rIdx, 'plannedQuantity', Number(e.target.value))}
                                  className="w-24 px-2 py-1 rounded border border-slate-300 text-right"
                                />
                              </td>
                              <td className="p-2 text-right">
                                <label htmlFor={`m-rate-${secIdx}-${rIdx}`} className="sr-only">Unit Rate</label>
                                <input
                                  id={`m-rate-${secIdx}-${rIdx}`}
                                  type="number"
                                  step="0.01"
                                  value={row.unitRate}
                                  onChange={(e) => updateManualItem(secIdx, rIdx, 'unitRate', Number(e.target.value))}
                                  className="w-24 px-2 py-1 rounded border border-slate-300 text-right"
                                />
                              </td>
                              <td className="p-2 text-right font-mono font-bold">
                                ₹{(Math.round(row.plannedQuantity * row.unitRate * 100) / 100).toLocaleString('en-IN')}
                              </td>
                              <td className="p-2">
                                <div className="flex items-center gap-1">
                                  <button type="button" aria-label="Move Row Up" onClick={() => moveManualItem(secIdx, rIdx, -1)} className="p-1 rounded border border-slate-300 hover:bg-slate-100">
                                    <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                                  </button>
                                  <button type="button" aria-label="Move Row Down" onClick={() => moveManualItem(secIdx, rIdx, 1)} className="p-1 rounded border border-slate-300 hover:bg-slate-100">
                                    <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
                                  </button>
                                  <button
                                    type="button"
                                    aria-label="Delete Row"
                                    onClick={() =>
                                      setManualSections((prev) =>
                                        prev.map((s, idx) =>
                                          idx === secIdx ? { ...s, items: s.items.filter((_, i) => i !== rIdx) } : s
                                        )
                                      )
                                    }
                                    className="p-1 rounded border border-red-200 text-red-700 hover:bg-red-50"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Interactive Column-Mapping Wizard (Test F) */}
      {columnInspection && (
        <section className="bg-white rounded-xl border-2 border-slate-900 p-5 space-y-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                Interactive Excel Column Mapper — {columnInspection.fileName}
              </h2>
              <p className="text-sm text-slate-600">
                Map spreadsheet headers in any column order to BOQ schema fields before parsing.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={uploading}
                onClick={handleParseWithMapping}
                className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold"
              >
                {t('boq.parseMapped')}
              </button>
              <button
                type="button"
                onClick={() => setColumnInspection(null)}
                className="px-3 py-2 rounded-lg border border-slate-300 text-sm font-semibold"
              >
                {t('app.cancel')}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
            <div>
              <label htmlFor="map-desc" className="block text-xs font-semibold text-slate-700 mb-1">Description Column *</label>
              <select
                id="map-desc"
                value={columnInspection.mapping.descriptionCol}
                onChange={(e) =>
                  setColumnInspection({
                    ...columnInspection,
                    mapping: { ...columnInspection.mapping, descriptionCol: Number(e.target.value) },
                  })
                }
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              >
                {columnInspection.headers.map((h, i) => (
                  <option key={i} value={i}>{i + 1}: {h}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="map-unit" className="block text-xs font-semibold text-slate-700 mb-1">Unit Column *</label>
              <select
                id="map-unit"
                value={columnInspection.mapping.unitCol}
                onChange={(e) =>
                  setColumnInspection({
                    ...columnInspection,
                    mapping: { ...columnInspection.mapping, unitCol: Number(e.target.value) },
                  })
                }
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              >
                {columnInspection.headers.map((h, i) => (
                  <option key={i} value={i}>{i + 1}: {h}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="map-qty" className="block text-xs font-semibold text-slate-700 mb-1">Quantity Column *</label>
              <select
                id="map-qty"
                value={columnInspection.mapping.quantityCol}
                onChange={(e) =>
                  setColumnInspection({
                    ...columnInspection,
                    mapping: { ...columnInspection.mapping, quantityCol: Number(e.target.value) },
                  })
                }
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              >
                {columnInspection.headers.map((h, i) => (
                  <option key={i} value={i}>{i + 1}: {h}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="map-rate" className="block text-xs font-semibold text-slate-700 mb-1">Unit Rate Column *</label>
              <select
                id="map-rate"
                value={columnInspection.mapping.rateCol}
                onChange={(e) =>
                  setColumnInspection({
                    ...columnInspection,
                    mapping: { ...columnInspection.mapping, rateCol: Number(e.target.value) },
                  })
                }
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              >
                {columnInspection.headers.map((h, i) => (
                  <option key={i} value={i}>{i + 1}: {h}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="map-sec" className="block text-xs font-semibold text-slate-700 mb-1">Section Column</label>
              <select
                id="map-sec"
                value={columnInspection.mapping.sectionCol}
                onChange={(e) =>
                  setColumnInspection({
                    ...columnInspection,
                    mapping: { ...columnInspection.mapping, sectionCol: Number(e.target.value) },
                  })
                }
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              >
                <option value={-1}>None (Default Section)</option>
                {columnInspection.headers.map((h, i) => (
                  <option key={i} value={i}>{i + 1}: {h}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="map-code" className="block text-xs font-semibold text-slate-700 mb-1">Item Code Column</label>
              <select
                id="map-code"
                value={columnInspection.mapping.itemCodeCol}
                onChange={(e) =>
                  setColumnInspection({
                    ...columnInspection,
                    mapping: { ...columnInspection.mapping, itemCodeCol: Number(e.target.value) },
                  })
                }
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              >
                <option value={-1}>Auto-generate</option>
                {columnInspection.headers.map((h, i) => (
                  <option key={i} value={i}>{i + 1}: {h}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-200">
                  {columnInspection.headers.map((h, i) => (
                    <th key={i} className="p-2 font-bold text-slate-700">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {columnInspection.sampleRows.slice(0, 5).map((r, rIdx) => (
                  <tr key={rIdx} className="border-b border-slate-100">
                    {r.map((cell, cIdx) => (
                      <td key={cIdx} className="p-2 text-slate-700">{cell || '—'}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Ambiguity / Mismatch Review Panel */}
      {parsedPreview && (
        <section className="bg-white rounded-xl border-2 border-amber-500 p-5 space-y-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                Review Parsed BOQ — {parsedPreview.fileName}
              </h2>
              <p className="text-sm text-amber-900 font-medium mt-0.5">
                {t('boq.reviewWarning')}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                aria-label="BOQ Version Label"
                value={versionLabel}
                onChange={(e) => setVersionLabel(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-300 text-sm"
                placeholder="Version label"
              />
              <button
                type="button"
                disabled={parsedPreview.hasBlockingErrors || uploading}
                onClick={handleCommit}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-bold disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                <span>{t('boq.commitVersion')}</span>
              </button>
              <button
                type="button"
                onClick={() => setParsedPreview(null)}
                className="px-3 py-2 rounded-lg border border-slate-300 text-sm font-semibold"
              >
                {t('app.cancel')}
              </button>
            </div>
          </div>

          {parsedPreview.issues.length > 0 && (
            <div className="bg-amber-50 border border-amber-300 rounded-lg p-3 space-y-1">
              <div className="flex items-center gap-2 font-bold text-amber-950 text-sm">
                <AlertTriangle className="w-4 h-4" aria-hidden="true" />
                <span>{parsedPreview.issues.length} item(s) flagged for review</span>
              </div>
              <ul className="text-xs text-amber-900 list-disc pl-5 space-y-0.5">
                {parsedPreview.issues.slice(0, 6).map((iss, idx) => (
                  <li key={idx}>
                    [{iss.severity}] {iss.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm border-collapse">
              <thead>
                <tr className="bg-slate-100 text-slate-700 border-b border-slate-200">
                  <th className="p-2.5">Code</th>
                  <th className="p-2.5">Description</th>
                  <th className="p-2.5">Unit (IS 1200)</th>
                  <th className="p-2.5 text-right">Quantity</th>
                  <th className="p-2.5 text-right">Rate (₹)</th>
                  <th className="p-2.5 text-right">Amount (₹)</th>
                  <th className="p-2.5">Match Status</th>
                </tr>
              </thead>
              <tbody>
                {parsedPreview.items.map((row, idx) => {
                  const hasIssue = row.issues.length > 0;
                  return (
                    <tr
                      key={idx}
                      className={`border-b border-slate-200 ${hasIssue ? 'bg-amber-50/70' : ''}`}
                    >
                      <td className="p-2 font-mono text-xs">{row.itemCode}</td>
                      <td className="p-2">
                        <input
                          value={row.description}
                          onChange={(e) => updatePreviewRow(idx, 'description', e.target.value)}
                          className="w-full px-2 py-1 rounded border border-slate-300 text-sm"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          value={row.unit}
                          onChange={(e) => updatePreviewRow(idx, 'unit', e.target.value)}
                          className="w-24 px-2 py-1 rounded border border-slate-300 text-sm"
                        />
                      </td>
                      <td className="p-2 text-right">
                        <input
                          type="number"
                          value={row.plannedQuantity}
                          onChange={(e) =>
                            updatePreviewRow(idx, 'plannedQuantity', Number(e.target.value))
                          }
                          className="w-28 px-2 py-1 rounded border border-slate-300 text-sm text-right"
                        />
                      </td>
                      <td className="p-2 text-right">
                        <input
                          type="number"
                          value={row.unitRate}
                          onChange={(e) => updatePreviewRow(idx, 'unitRate', Number(e.target.value))}
                          className="w-28 px-2 py-1 rounded border border-slate-300 text-sm text-right"
                        />
                      </td>
                      <td className="p-2 text-right font-mono font-semibold">
                        ₹{row.plannedAmount.toLocaleString('en-IN')}
                      </td>
                      <td className="p-2">
                        <StatusBadge
                          label={row.catalogMatchStatus}
                          tone={
                            row.catalogMatchStatus === 'EXACT'
                              ? 'emerald'
                              : row.catalogMatchStatus === 'CUSTOM_OTHER'
                                ? 'blue'
                                : 'amber'
                          }
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Normalized Active BOQ Table */}
      <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="font-bold text-slate-900">Normalized BOQ Schedule ({items.length} items)</h2>
        </div>

        {loading ? (
          <div className="p-8 text-center text-slate-600">{t('app.loading')}</div>
        ) : items.length === 0 ? (
          <div className="p-8 text-center text-slate-600">
            No BOQ items found for {projectInfo ? `${projectInfo.name || projectId} (${projectInfo.code || projectId})` : 'this project'} yet. Download a template, import an Excel file, or use Manual BOQ Editor above to create project-specific BOQ items.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 text-slate-700 border-b border-slate-200 text-xs uppercase">
                  <th className="p-3">Code</th>
                  <th className="p-3">Description</th>
                  <th className="p-3">Unit</th>
                  <th className="p-3 text-right">Baseline Qty</th>
                  <th className="p-3 text-right">Prev Qty</th>
                  <th className="p-3 text-right">This Period</th>
                  <th className="p-3 text-right">Upto Date</th>
                  <th className="p-3 text-right">Balance</th>
                  <th className="p-3 text-right">Rate (₹)</th>
                  <th className="p-3 text-right">Planned Amt</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id} className="border-b border-slate-100 hover:bg-slate-50">
                    <td className="p-3 font-mono text-xs font-bold text-slate-900">
                      {item.itemCode}
                    </td>
                    <td className="p-3">
                      <div className="font-medium text-slate-900">{item.description}</div>
                      <div className="text-xs text-slate-500">{item.section}</div>
                    </td>
                    <td className="p-3 font-mono text-xs">{item.unit}</td>
                    <td className="p-3 text-right font-mono">{item.plannedQuantity}</td>
                    <td className="p-3 text-right font-mono text-slate-600">{item.qtyUptoPrev}</td>
                    <td className="p-3 text-right font-mono text-amber-800 font-semibold">
                      {item.qtyThisPeriod}
                    </td>
                    <td className="p-3 text-right font-mono font-semibold">{item.qtyUptoDate}</td>
                    <td className="p-3 text-right font-mono text-emerald-800">{item.qtyBalance}</td>
                    <td className="p-3 text-right font-mono">
                      ₹{item.unitRate.toLocaleString('en-IN')}
                    </td>
                    <td className="p-3 text-right font-mono font-bold">
                      ₹{item.plannedAmount.toLocaleString('en-IN')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
