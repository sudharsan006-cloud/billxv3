import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRightLeft, Plus, RotateCcw, Trash2, Upload, Wrench } from 'lucide-react';
import { api } from '../../api/client';
import { FormAlert, StatusBadge } from '../../components/StatusBadge';
import { SearchableSelect } from '../../components/SearchableSelect';

export interface PoolMaterialOption {
  id: string;
  code: string;
  name: string;
  unit: string;
  companyRemainingQty: number;
}

export interface PoolMatOption extends PoolMaterialOption {
  standardRate: number | null;
  avgUnitRate: number | null;
  reorderLevel: number;
}

export interface PoolProjectOption {
  id: string;
  code: string;
  name: string;
}

export type ProjectRef = PoolProjectOption;

export interface PoolEquipmentOption {
  id: string;
  assetCode: string;
  name: string;
  currentMeterHours?: number;
  status: string;
}

export interface PoolMaintenanceRow {
  id: string;
  maintenanceType: string;
  status: string;
  serviceDate: string;
  scheduledDate?: string | null;
  description: string;
  cost: string | number | null;
  equipment: { assetCode: string; name: string };
  project?: { code: string; name: string } | null;
}

export function BulkAllocationPanel({
  materials,
  projects,
  onBulkAllocate,
}: {
  materials: PoolMaterialOption[];
  projects: PoolProjectOption[];
  onBulkAllocate: (
    items: Array<{ materialId: string; projectId: string; quantity: number; remarks?: string }>
  ) => void;
}) {
  const { t } = useTranslation();
  const [csvText, setCsvText] = useState('');
  const [parseError, setParseError] = useState('');

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setCsvText(String(reader.result || ''));
    reader.readAsText(file);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setParseError('');
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.toLowerCase().startsWith('materialcode'));

    if (lines.length === 0) {
      setParseError('Enter at least one CSV row: materialCode,projectCode,quantity,remarks');
      return;
    }

    const parsed: Array<{ materialId: string; projectId: string; quantity: number; remarks?: string }> = [];
    for (let i = 0; i < lines.length; i++) {
      const [matCode, projCode, qtyStr, ...rest] = lines[i].split(',').map((s) => s.trim());
      const mat = materials.find((m) => m.code.toUpperCase() === (matCode || '').toUpperCase());
      const proj = projects.find((p) => p.code.toUpperCase() === (projCode || '').toUpperCase());
      const qty = Number(qtyStr);
      if (!mat || !proj || !Number.isFinite(qty) || qty <= 0) {
        setParseError(`Row ${i + 1} invalid: check material code (${matCode}), project code (${projCode}), and positive quantity.`);
        return;
      }
      parsed.push({
        materialId: mat.id,
        projectId: proj.id,
        quantity: qty,
        remarks: rest.join(',').trim() || undefined,
      });
    }

    onBulkAllocate(parsed);
    setCsvText('');
  };

  return (
    <form onSubmit={handleSubmit} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
          <Upload className="w-4 h-4 text-slate-700" aria-hidden="true" />
          <span>{t('pool.bulkAllocate')}</span>
        </h2>
        <label className="text-xs font-semibold text-amber-700 cursor-pointer underline">
          <span>Upload CSV</span>
          <input type="file" accept=".csv,.txt" onChange={handleFile} className="sr-only" />
        </label>
      </div>
      <div>
        <label htmlFor="bulk-csv-text" className="block text-xs font-semibold text-slate-700 mb-1">
          CSV Rows (materialCode,projectCode,quantity,remarks)
        </label>
        <textarea
          id="bulk-csv-text"
          rows={3}
          value={csvText}
          onChange={(e) => setCsvText(e.target.value)}
          placeholder="CEM-OPC53,NH-45-BYPASS,50,Culvert slab batch"
          className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
        />
      </div>
      {parseError && <div className="text-xs text-red-700 font-semibold">{parseError}</div>}
      <button type="submit" className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-bold">
        Preview & Allocate Batch
      </button>
    </form>
  );
}

export function PoolMaintenancePanel({
  equipment,
  maintenances,
  canManage,
  onSaveMaintenance,
}: {
  equipment: PoolEquipmentOption[];
  maintenances: PoolMaintenanceRow[];
  canManage: boolean;
  onSaveMaintenance: (payload: {
    equipmentId: string;
    maintenanceType: string;
    status: string;
    serviceDate: string;
    scheduledDate?: string | null;
    meterHoursAtService: number;
    description: string;
    cost: number;
    performedBy?: string | null;
  }) => Promise<void>;
}) {
  const [form, setForm] = useState({
    equipmentId: equipment[0]?.id || '',
    maintenanceType: 'PREVENTIVE',
    status: 'COMPLETED',
    serviceDate: new Date().toISOString().slice(0, 10),
    scheduledDate: '',
    meterHoursAtService: String(equipment[0]?.currentMeterHours ?? 0),
    description: '',
    cost: '0',
    performedBy: '',
  });
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetId = form.equipmentId || equipment[0]?.id;
    if (!targetId) return;
    await onSaveMaintenance({
      equipmentId: targetId,
      maintenanceType: form.maintenanceType,
      status: form.status,
      serviceDate: form.serviceDate,
      scheduledDate: form.scheduledDate || null,
      meterHoursAtService: Number(form.meterHoursAtService) || 0,
      description: form.description,
      cost: Number(form.cost) || 0,
      performedBy: form.performedBy || null,
    });
    setForm((f) => ({ ...f, description: '', cost: '0' }));
  };

  return (
    <div className="space-y-6">
      {canManage && (
        <form onSubmit={handleSubmit} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Wrench className="w-4 h-4 text-amber-600" aria-hidden="true" />
            <span>Schedule / Log Company Asset Maintenance</span>
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label htmlFor="pm-eq" className="block text-xs font-semibold text-slate-700 mb-1">Asset *</label>
              <select
                id="pm-eq"
                value={form.equipmentId || equipment[0]?.id || ''}
                onChange={(e) => setForm({ ...form, equipmentId: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              >
                {equipment.map((eq) => (
                  <option key={eq.id} value={eq.id}>{eq.assetCode} — {eq.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="pm-type" className="block text-xs font-semibold text-slate-700 mb-1">Type</label>
              <select id="pm-type" value={form.maintenanceType} onChange={(e) => setForm({ ...form, maintenanceType: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm">
                <option value="PREVENTIVE">Preventive PM</option>
                <option value="BREAKDOWN">Breakdown</option>
                <option value="REPAIR">Repair</option>
              </select>
            </div>
            <div>
              <label htmlFor="pm-status" className="block text-xs font-semibold text-slate-700 mb-1">Status</label>
              <select id="pm-status" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm">
                <option value="COMPLETED">Completed</option>
                <option value="IN_PROGRESS">In Progress (Under Maintenance)</option>
                <option value="SCHEDULED">Scheduled</option>
              </select>
            </div>
            <div>
              <label htmlFor="pm-date" className="block text-xs font-semibold text-slate-700 mb-1">Service Date</label>
              <input id="pm-date" type="date" required value={form.serviceDate} onChange={(e) => setForm({ ...form, serviceDate: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
            </div>
            <div>
              <label htmlFor="pm-meter" className="block text-xs font-semibold text-slate-700 mb-1">Meter Hours</label>
              <input id="pm-meter" type="number" value={form.meterHoursAtService} onChange={(e) => setForm({ ...form, meterHoursAtService: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
            </div>
            <div>
              <label htmlFor="pm-cost" className="block text-xs font-semibold text-slate-700 mb-1">Cost (₹)</label>
              <input id="pm-cost" type="number" value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
            </div>
            <div className="col-span-2">
              <label htmlFor="pm-desc" className="block text-xs font-semibold text-slate-700 mb-1">Work / Issue Description *</label>
              <input id="pm-desc" required value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
            </div>
          </div>
          <button type="submit" disabled={equipment.length === 0} className="px-4 py-2.5 rounded-lg bg-amber-600 text-white text-sm font-bold">
            Save Maintenance Record
          </button>
        </form>
      )}

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-700">
                <th className="p-3">Date</th>
                <th className="p-3">Asset</th>
                <th className="p-3">Type</th>
                <th className="p-3">Status</th>
                <th className="p-3">Description</th>
                <th className="p-3 text-right">Cost</th>
              </tr>
            </thead>
            <tbody>
              {maintenances.map((m) => (
                <tr key={m.id} className="border-b border-slate-100">
                  <td className="p-3 text-xs">{String(m.serviceDate).slice(0, 10)}</td>
                  <td className="p-3 font-medium">{m.equipment.assetCode} — {m.equipment.name}</td>
                  <td className="p-3 text-xs">{m.maintenanceType}</td>
                  <td className="p-3">
                    <StatusBadge label={m.status} tone={m.status === 'IN_PROGRESS' ? 'red' : m.status === 'SCHEDULED' ? 'amber' : 'emerald'} />
                  </td>
                  <td className="p-3 text-xs text-slate-700">{m.description}</td>
                  <td className="p-3 text-right font-mono">
                    {m.cost === null || m.cost === undefined || Number.isNaN(Number(m.cost))
                      ? 'REDACTED'
                      : `₹${Number(m.cost).toLocaleString('en-IN')}`}
                  </td>
                </tr>
              ))}
              {maintenances.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-slate-500">No company maintenance records logged yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

interface WarehouseRef {
  id: string;
  code: string;
  name: string;
  locationType: string;
  projectId: string | null;
}

interface BulkAllocLine {
  key: string;
  materialId: string;
  quantity: string;
  remarks: string;
}

const makeAllocLine = (): BulkAllocLine => ({
  key: `${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
  materialId: '',
  quantity: '',
  remarks: '',
});

export function PoolTransfersPanel({
  materials,
  projects,
  onCompleted,
}: {
  materials: PoolMatOption[];
  projects: ProjectRef[];
  onCompleted: () => void;
}) {
  const [warehouses, setWarehouses] = useState<WarehouseRef[]>([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Bulk Allocate (Materials OUT)
  const [bulkProjId, setBulkProjId] = useState(projects[0]?.id || '');
  const [bulkSourceWh, setBulkSourceWh] = useState('');
  const [voucherNo, setVoucherNo] = useState(() => `ISS-${Date.now().toString().slice(-5)}`);
  const [bulkLines, setBulkLines] = useState<BulkAllocLine[]>([makeAllocLine()]);

  // Transfer Form
  const [txForm, setTxForm] = useState({
    materialId: '',
    direction: 'PROJECT_TO_PROJECT' as
      | 'WAREHOUSE_TO_WAREHOUSE'
      | 'WAREHOUSE_TO_PROJECT'
      | 'PROJECT_TO_WAREHOUSE'
      | 'PROJECT_TO_PROJECT',
    fromProjectId: projects[0]?.id || '',
    toProjectId: projects[1]?.id || projects[0]?.id || '',
    fromWarehouseId: '',
    toWarehouseId: '',
    quantity: '',
    condition: 'GOOD',
    voucherNumber: '',
    remarks: '',
  });

  // Pool Reconcile
  const [recForm, setRecForm] = useState({ materialId: '', physicalCount: '', remarks: '' });

  useEffect(() => {
    api.get('/inventory/masters/warehouses').then((r) => setWarehouses(r.data?.data || [])).catch(() => {});
  }, []);

  useEffect(() => {
    if (projects.length > 0 && !bulkProjId) setBulkProjId(projects[0].id);
    if (projects.length > 0 && !txForm.fromProjectId) {
      setTxForm((f) => ({
        ...f,
        fromProjectId: projects[0].id,
        toProjectId: projects[1]?.id || projects[0].id,
      }));
    }
  }, [projects]);

  const handleBulkAllocate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    const valid = bulkLines.filter((l) => l.materialId && Number(l.quantity) > 0);
    if (!bulkProjId || valid.length === 0) {
      setError('Select destination project and enter at least one valid material row.');
      return;
    }

    for (const row of valid) {
      const m = materials.find((mat) => mat.id === row.materialId);
      if (m && Number(row.quantity) > m.companyRemainingQty + 0.001) {
        setError(`Insufficient central stock for ${m.name}: available ${m.companyRemainingQty} ${m.unit}, entered ${row.quantity}.`);
        return;
      }
    }

    try {
      await api.post('/pool/materials/bulk-allocate', {
        projectId: bulkProjId,
        sourceWarehouseId: bulkSourceWh || null,
        voucherNumber: voucherNo || null,
        items: valid.map((v) => ({
          materialId: v.materialId,
          quantity: Number(v.quantity),
          remarks: v.remarks || null,
        })),
      });
      setSuccess(`Allocated ${valid.length} material line(s) from central warehouse to project.`);
      setVoucherNo(`ISS-${Date.now().toString().slice(-5)}`);
      setBulkLines([makeAllocLine()]);
      onCompleted();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Bulk allocation failed.');
    }
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    if (!txForm.materialId || !(Number(txForm.quantity) > 0)) {
      setError('Select material and valid transfer quantity.');
      return;
    }
    try {
      await api.post('/pool/materials/transfer', {
        materialId: txForm.materialId,
        transferType: txForm.direction,
        fromProjectId: txForm.direction.startsWith('PROJECT') ? txForm.fromProjectId : null,
        toProjectId: txForm.direction.endsWith('PROJECT') ? txForm.toProjectId : null,
        sourceWarehouseId: txForm.fromWarehouseId || null,
        destinationWarehouseId: txForm.toWarehouseId || null,
        quantity: Number(txForm.quantity),
        condition: txForm.condition,
        voucherNumber: txForm.voucherNumber || null,
        remarks: txForm.remarks || null,
      });
      setSuccess('Stock transfer recorded cleanly in dual-sided ledger.');
      setTxForm((f) => ({ ...f, quantity: '', remarks: '' }));
      onCompleted();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Stock transfer failed.');
    }
  };

  const handleReconcile = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      const res = await api.post('/pool/materials/reconcile', {
        materialId: recForm.materialId,
        physicalCount: Number(recForm.physicalCount),
        remarks: recForm.remarks || null,
      });
      setSuccess(`Central stock reconciled (variance: ${res.data?.variance ?? 0}).`);
      setRecForm({ materialId: '', physicalCount: '', remarks: '' });
      onCompleted();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Reconciliation failed.');
    }
  };

  const matOptions = materials.map((m) => ({
    value: m.id,
    code: m.code,
    label: m.name,
    subtitle: `Avail: ${m.companyRemainingQty} ${m.unit}`,
    meta: m,
  }));

  return (
    <div className="space-y-6">
      {error && <FormAlert type="error" message={error} />}
      {success && <FormAlert type="success" message={success} />}

      {/* Multi-Row Materials OUT / Bulk Allocate */}
      <form onSubmit={handleBulkAllocate} className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900">Bulk Materials OUT (Warehouse → Project Allocation)</h2>
          <button
            type="button"
            onClick={() => setBulkLines((prev) => [...prev, makeAllocLine()])}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-xs font-bold"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Add Allocation Row</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label htmlFor="ba-proj" className="block text-xs font-semibold text-slate-700 mb-1">Destination Project *</label>
            <select id="ba-proj" required value={bulkProjId} onChange={(e) => setBulkProjId(e.target.value)} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs">
              {projects.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="ba-wh" className="block text-xs font-semibold text-slate-700 mb-1">Source Central Warehouse</label>
            <select id="ba-wh" value={bulkSourceWh} onChange={(e) => setBulkSourceWh(e.target.value)} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs">
              <option value="">Main Pool</option>
              {warehouses.filter((w) => w.locationType === 'CENTRAL').map((w) => (
                <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="ba-vch" className="block text-xs font-semibold text-slate-700 mb-1">Issue Voucher #</label>
            <input id="ba-vch" value={voucherNo} onChange={(e) => setVoucherNo(e.target.value)} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono" />
          </div>
        </div>

        <div className="space-y-2.5">
          {bulkLines.map((row, idx) => {
            const mat = materials.find((m) => m.id === row.materialId);
            const overStock = mat ? (Number(row.quantity) || 0) > mat.companyRemainingQty : false;
            return (
              <div key={row.key} className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-end p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div className="lg:col-span-5">
                  <SearchableSelect
                    label={`Material #${idx + 1}`}
                    placeholder="Search pool material..."
                    value={row.materialId}
                    onChange={(val) => setBulkLines((prev) => prev.map((r, i) => (i === idx ? { ...r, materialId: val } : r)))}
                    options={matOptions}
                  />
                </div>
                <div className="lg:col-span-2 text-xs">
                  <span className="block text-slate-500 mb-1">Available Stock</span>
                  <div className="min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-200 bg-white font-mono font-bold flex items-center">
                    {mat ? `${mat.companyRemainingQty} ${mat.unit}` : '—'}
                  </div>
                </div>
                <div className="lg:col-span-2">
                  <label htmlFor={`ba-qty-${row.key}`} className="block text-xs font-semibold text-slate-700 mb-1">Issue Qty *</label>
                  <input
                    id={`ba-qty-${row.key}`}
                    type="number"
                    step="0.001"
                    value={row.quantity}
                    onChange={(e) => setBulkLines((prev) => prev.map((r, i) => (i === idx ? { ...r, quantity: e.target.value } : r)))}
                    className={`w-full min-h-[44px] px-2.5 py-2 rounded-lg border bg-white text-xs ${overStock ? 'border-red-500 ring-1 ring-red-500' : 'border-slate-300'}`}
                  />
                </div>
                <div className="lg:col-span-2">
                  <label htmlFor={`ba-rem-${row.key}`} className="block text-xs font-semibold text-slate-700 mb-1">Remarks</label>
                  <input
                    id={`ba-rem-${row.key}`}
                    value={row.remarks}
                    onChange={(e) => setBulkLines((prev) => prev.map((r, i) => (i === idx ? { ...r, remarks: e.target.value } : r)))}
                    className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs"
                  />
                </div>
                <div className="lg:col-span-1 flex justify-end">
                  {bulkLines.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setBulkLines((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label="Remove allocation row"
                      className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-red-200 bg-red-50 text-red-700"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <button type="submit" className="min-h-[44px] px-5 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold">
          Post Bulk Allocation to Project
        </button>
      </form>

      {/* Transfers + Physical Pool Reconciliation */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleTransfer} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <ArrowRightLeft className="w-4 h-4 text-amber-600" aria-hidden="true" />
            <span>Inter-Warehouse & Inter-Project Transfer</span>
          </h3>
          <SearchableSelect
            label="Material"
            required
            placeholder="Select material..."
            value={txForm.materialId}
            onChange={(val) => setTxForm({ ...txForm, materialId: val })}
            options={matOptions}
          />
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="tx-dir" className="block text-xs font-semibold text-slate-700 mb-1">Transfer Route</label>
              <select id="tx-dir" value={txForm.direction} onChange={(e) => setTxForm({ ...txForm, direction: e.target.value as typeof txForm.direction })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs">
                <option value="WAREHOUSE_TO_PROJECT">Warehouse → Project</option>
                <option value="PROJECT_TO_WAREHOUSE">Project → Central Warehouse (Return)</option>
                <option value="PROJECT_TO_PROJECT">Project → Another Project</option>
                <option value="WAREHOUSE_TO_WAREHOUSE">Warehouse → Warehouse</option>
              </select>
            </div>
            <div>
              <label htmlFor="tx-qty" className="block text-xs font-semibold text-slate-700 mb-1">Quantity *</label>
              <input id="tx-qty" required type="number" step="0.001" value={txForm.quantity} onChange={(e) => setTxForm({ ...txForm, quantity: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            {txForm.direction.startsWith('PROJECT') ? (
              <div>
                <label htmlFor="tx-fp" className="block text-xs font-semibold text-slate-700 mb-1">Source Project</label>
                <select id="tx-fp" value={txForm.fromProjectId} onChange={(e) => setTxForm({ ...txForm, fromProjectId: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs">
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
                </select>
              </div>
            ) : (
              <div>
                <label htmlFor="tx-fw" className="block text-xs font-semibold text-slate-700 mb-1">Source Warehouse</label>
                <select id="tx-fw" value={txForm.fromWarehouseId} onChange={(e) => setTxForm({ ...txForm, fromWarehouseId: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs">
                  <option value="">Main Warehouse</option>
                  {warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
                </select>
              </div>
            )}

            {txForm.direction.endsWith('PROJECT') ? (
              <div>
                <label htmlFor="tx-tp" className="block text-xs font-semibold text-slate-700 mb-1">Destination Project</label>
                <select id="tx-tp" value={txForm.toProjectId} onChange={(e) => setTxForm({ ...txForm, toProjectId: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs">
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
                </select>
              </div>
            ) : (
              <div>
                <label htmlFor="tx-tw" className="block text-xs font-semibold text-slate-700 mb-1">Destination Warehouse</label>
                <select id="tx-tw" value={txForm.toWarehouseId} onChange={(e) => setTxForm({ ...txForm, toWarehouseId: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs">
                  <option value="">Main Warehouse</option>
                  {warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
                </select>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="tx-cond" className="block text-xs font-semibold text-slate-700 mb-1">Condition</label>
              <select id="tx-cond" value={txForm.condition} onChange={(e) => setTxForm({ ...txForm, condition: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs">
                <option value="GOOD">Usable / GOOD</option>
                <option value="DAMAGED">DAMAGED (Non-usable)</option>
              </select>
            </div>
            <div>
              <label htmlFor="tx-rem" className="block text-xs font-semibold text-slate-700 mb-1">Transfer Note / DC #</label>
              <input id="tx-rem" value={txForm.remarks} onChange={(e) => setTxForm({ ...txForm, remarks: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
            </div>
          </div>
          <button type="submit" className="min-h-[44px] px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold">
            Execute Transfer
          </button>
        </form>

        <form onSubmit={handleReconcile} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <RotateCcw className="w-4 h-4 text-slate-700" aria-hidden="true" />
            <span>Central Warehouse Physical Reconciliation</span>
          </h3>
          <SearchableSelect
            label="Material"
            required
            placeholder="Select pool material..."
            value={recForm.materialId}
            onChange={(val) => setRecForm({ ...recForm, materialId: val })}
            options={matOptions}
          />
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="prec-cnt" className="block text-xs font-semibold text-slate-700 mb-1">Physical Count *</label>
              <input id="prec-cnt" required type="number" step="0.001" value={recForm.physicalCount} onChange={(e) => setRecForm({ ...recForm, physicalCount: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
            </div>
            <div>
              <label htmlFor="prec-rem" className="block text-xs font-semibold text-slate-700 mb-1">Audit Reason</label>
              <input id="prec-rem" value={recForm.remarks} onChange={(e) => setRecForm({ ...recForm, remarks: e.target.value })} placeholder="Monthly store audit" className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
            </div>
          </div>
          <button type="submit" className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 bg-slate-100 hover:bg-slate-200 text-slate-900 text-xs font-bold">
            Post Reconciliation Adjustment
          </button>
        </form>
      </div>
    </div>
  );
}

export function PoolMachineryActionsPanel({
  equipment,
  onCompleted,
}: {
  equipment: Array<{
    id: string;
    assetCode: string;
    name: string;
    status: string;
    currentMeterHours?: number;
    activeAllocation?: { project?: { code: string; name: string } } | null;
  }>;
  onCompleted: () => void;
}) {
  const [selectedEqId, setSelectedEqId] = useState(equipment[0]?.id || '');
  const [warehouses, setWarehouses] = useState<WarehouseRef[]>([]);
  const [history, setHistory] = useState<Array<{ id: string; maintenanceType: string; serviceDate: string; meterHoursAtService: string; description: string; cost: number | null }>>([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [retForm, setRetForm] = useState({
    returnDate: new Date().toISOString().slice(0, 10),
    returningWarehouseId: '',
    endMeterReading: '',
    operatingHours: '0',
    idleHours: '0',
    fuelLitres: '0',
    returnCondition: 'GOOD',
    damaged: false,
    remarks: '',
  });

  const [maintForm, setMaintForm] = useState({
    maintenanceType: 'PREVENTIVE' as 'PREVENTIVE' | 'BREAKDOWN' | 'REPAIR',
    serviceDate: new Date().toISOString().slice(0, 10),
    meterHoursAtService: '0',
    downtimeHours: '0',
    description: '',
    cost: '0',
    performedBy: '',
  });
  useEffect(() => {
    api.get('/inventory/masters/warehouses').then((r) => setWarehouses(r.data?.data || [])).catch(() => {});
  }, []);

  useEffect(() => {
    if (!selectedEqId && equipment.length > 0) setSelectedEqId(equipment[0].id);
  }, [equipment]);

  useEffect(() => {
    if (!selectedEqId) return;
    api
      .get(`/pool/equipment/${selectedEqId}/maintenance`)
      .then((res) => setHistory(res.data?.data?.maintenanceLogs || []))
      .catch(() => setHistory([]));
  }, [selectedEqId]);

  const handleReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEqId) return;
    setError('');
    setSuccess('');
    try {
      await api.post(`/pool/equipment/${selectedEqId}/return`, {
        ...retForm,
        returningWarehouseId: retForm.returningWarehouseId || null,
        endMeterReading: retForm.endMeterReading ? Number(retForm.endMeterReading) : null,
        operatingHours: Number(retForm.operatingHours) || 0,
        idleHours: Number(retForm.idleHours) || 0,
        fuelLitres: Number(retForm.fuelLitres) || 0,
      });
      setSuccess('Machinery return recorded cleanly.');
      setRetForm((f) => ({ ...f, endMeterReading: '', remarks: '' }));
      onCompleted();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Machinery return failed.');
    }
  };

  const handlePoolMaintenance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEqId) return;
    setError('');
    setSuccess('');
    try {
      await api.post(`/pool/equipment/${selectedEqId}/maintenance`, {
        ...maintForm,
        meterHoursAtService: Number(maintForm.meterHoursAtService) || 0,
        downtimeHours: Number(maintForm.downtimeHours) || 0,
        cost: Number(maintForm.cost) || 0,
      });
      setSuccess(`Machinery ${maintForm.maintenanceType} ticket logged cleanly.`);
      setMaintForm((f) => ({ ...f, description: '', cost: '0' }));
      onCompleted();
      const res = await api.get(`/pool/equipment/${selectedEqId}/maintenance`);
      setHistory(res.data?.data?.maintenanceLogs || []);
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Maintenance logging failed.');
    }
  };

  const activeAsset = equipment.find((e) => e.id === selectedEqId);

  return (
    <div className="space-y-5 pt-2 border-t border-slate-200">
      {error && <FormAlert type="error" message={error} />}
      {success && <FormAlert type="success" message={success} />}

      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <SearchableSelect
          label="Select Pool Asset for Return / Maintenance History"
          value={selectedEqId}
          onChange={setSelectedEqId}
          options={equipment.map((e) => ({
            value: e.id,
            code: e.assetCode,
            label: e.name,
            subtitle: `${e.status}${e.activeAllocation?.project ? ` · At ${e.activeAllocation.project.code}` : ' · In Pool'}`,
          }))}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleReturn} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
          <h3 className="text-base font-bold text-slate-900">Machinery Return to Central Yard</h3>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="pmr-date" className="block text-xs font-semibold text-slate-700 mb-1">Return Date *</label>
              <input id="pmr-date" type="date" required value={retForm.returnDate} onChange={(e) => setRetForm({ ...retForm, returnDate: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
            </div>
            <div>
              <label htmlFor="pmr-wh" className="block text-xs font-semibold text-slate-700 mb-1">Returning Yard</label>
              <select id="pmr-wh" value={retForm.returningWarehouseId} onChange={(e) => setRetForm({ ...retForm, returningWarehouseId: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs">
                <option value="">Main Yard</option>
                {warehouses.filter((w) => w.locationType === 'CENTRAL').map((w) => (
                  <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label htmlFor="pmr-meter" className="block text-xs font-semibold text-slate-700 mb-1">Final Meter</label>
              <input id="pmr-meter" type="number" step="0.1" value={retForm.endMeterReading} onChange={(e) => setRetForm({ ...retForm, endMeterReading: e.target.value })} placeholder={String(activeAsset?.currentMeterHours ?? 0)} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
            </div>
            <div>
              <label htmlFor="pmr-hrs" className="block text-xs font-semibold text-slate-700 mb-1">Run Hrs</label>
              <input id="pmr-hrs" type="number" step="0.1" value={retForm.operatingHours} onChange={(e) => setRetForm({ ...retForm, operatingHours: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
            </div>
            <div>
              <label htmlFor="pmr-cond" className="block text-xs font-semibold text-slate-700 mb-1">Condition</label>
              <select id="pmr-cond" value={retForm.returnCondition} onChange={(e) => setRetForm({ ...retForm, returnCondition: e.target.value, damaged: e.target.value === 'DAMAGED' || e.target.value === 'BREAKDOWN' })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs">
                <option value="GOOD">Good / Ready</option>
                <option value="MINOR_WEAR">Minor Wear</option>
                <option value="DAMAGED">Damaged (Auto Maintenance)</option>
              </select>
            </div>
          </div>
          <input aria-label="Return Remarks" placeholder="Inspection remarks..." value={retForm.remarks} onChange={(e) => setRetForm({ ...retForm, remarks: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs" />
          <button
            type="submit"
            disabled={!activeAsset?.activeAllocation}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold disabled:opacity-40"
          >
            {activeAsset?.activeAllocation ? `Return ${activeAsset.assetCode} from ${activeAsset.activeAllocation.project?.code}` : 'Select an Allocated Asset to Return'}
          </button>
        </form>

        <form onSubmit={handlePoolMaintenance} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-1.5">
            <Wrench className="w-4 h-4 text-amber-600" aria-hidden="true" />
            <span>Pool Machinery Service / Breakdown Log</span>
          </h3>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label htmlFor="pmt-type" className="block text-xs font-semibold text-slate-700 mb-1">Type</label>
              <select id="pmt-type" value={maintForm.maintenanceType} onChange={(e) => setMaintForm({ ...maintForm, maintenanceType: e.target.value as typeof maintForm.maintenanceType })} className="w-full min-h-[44px] px-2 rounded-lg border border-slate-300 text-xs">
                <option value="PREVENTIVE">Preventive (Active)</option>
                <option value="BREAKDOWN">Breakdown (Hold)</option>
                <option value="REPAIR">Repair Done (Active)</option>
              </select>
            </div>
            <div>
              <label htmlFor="pmt-dt" className="block text-xs font-semibold text-slate-700 mb-1">Date</label>
              <input id="pmt-dt" type="date" value={maintForm.serviceDate} onChange={(e) => setMaintForm({ ...maintForm, serviceDate: e.target.value })} className="w-full min-h-[44px] px-2 rounded-lg border border-slate-300 text-xs" />
            </div>
            <div>
              <label htmlFor="pmt-cost" className="block text-xs font-semibold text-slate-700 mb-1">Cost ₹</label>
              <input id="pmt-cost" type="number" value={maintForm.cost} onChange={(e) => setMaintForm({ ...maintForm, cost: e.target.value })} className="w-full min-h-[44px] px-2 rounded-lg border border-slate-300 text-xs" />
            </div>
          </div>
          <input aria-label="Service Description" required placeholder="Service or breakdown details..." value={maintForm.description} onChange={(e) => setMaintForm({ ...maintForm, description: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs" />
          <button type="submit" className="min-h-[44px] px-4 py-2 rounded-lg bg-amber-600 text-white text-xs font-bold">
            Record Service Ticket
          </button>

          {history.length > 0 && (
            <div className="pt-2 border-t border-slate-100 space-y-1.5 max-h-36 overflow-y-auto">
              {history.map((h) => (
                <div key={h.id} className="text-xs p-2 rounded bg-slate-50 flex justify-between gap-2">
                  <div>
                    <StatusBadge label={h.maintenanceType} tone={h.maintenanceType === 'BREAKDOWN' ? 'red' : 'emerald'} />{' '}
                    <span className="ml-1 font-medium">{h.description}</span>
                  </div>
                  <span className="text-slate-500">{String(h.serviceDate).slice(0, 10)}</span>
                </div>
              ))}
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
