import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Wrench, Upload } from 'lucide-react';
import { StatusBadge } from '../../components/StatusBadge';

export interface PoolMaterialOption {
  id: string;
  code: string;
  name: string;
  unit: string;
  companyRemainingQty: number;
}

export interface PoolProjectOption {
  id: string;
  code: string;
  name: string;
}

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
  cost: string | number;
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
                  <td className="p-3 text-right font-mono">₹{Number(m.cost).toLocaleString('en-IN')}</td>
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
