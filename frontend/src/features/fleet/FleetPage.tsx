import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Truck, Wrench, AlertTriangle, Plus, History, Lock, RotateCcw, Trash2 } from 'lucide-react';
import { api } from '../../api/client';
import { formatLoadError, getApiErrorMessage } from '../../api/errors';
import { useAuth } from '../../context/AuthContext';
import { FormAlert, StatusBadge } from '../../components/StatusBadge';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { HistoryModal } from '../../components/HistoryModal';
import { SearchableSelect } from '../../components/SearchableSelect';
import { queueOfflineMutation } from '../../offline/syncService';

interface EquipmentRow {
  id: string;
  assetCode: string;
  assetType?: string;
  name: string;
  category?: string | null;
  brand?: string | null;
  make: string | null;
  registrationNumber?: string | null;
  serialNumber?: string | null;
  meterType?: string;
  ownership: string;
  isCompanyPool?: boolean;
  hourlyRate: number | null;
  currentMeterHours: number;
  nextServiceHours: number;
  status: string;
  serviceDue: boolean;
  serviceWarning: boolean;
  hoursRemaining: number;
  activeAssignment?: {
    id: string;
    assignedFrom: string;
    assignedTo: string | null;
    operatorName: string | null;
  } | null;
  utilization: {
    totalProductiveHours: number;
    totalIdleHours: number;
    totalDowntimeHours: number;
    utilizationPct: number;
    totalFuelLitres: number;
    totalOpCost: number | null;
  };
}

interface EquipmentLogRow {
  id: string;
  logDate: string;
  productiveHours: string;
  idleHours: string;
  downtimeHours: string;
  downtimeReason: string | null;
  tripOrigin: string | null;
  tripDestination: string | null;
  fuelLitres: string;
  rentalOrOpCost: string | null;
  equipment: { assetCode: string; name: string };
}

interface MaintRow {
  id: string;
  maintenanceType: string;
  serviceDate: string;
  meterHoursAtService: string | number;
  description: string;
  cost: number | null;
  equipment: { assetCode: string; name: string };
}

interface FuelMatOpt {
  id: string;
  code: string;
  name: string;
  unit: string;
  remainingQty?: number;
  currentStock: number;
}

interface SparePartRow {
  id: string;
  partCode: string;
  name: string;
  unit: string;
  stockQty: number;
  unitCost: number | null;
  lowStock: boolean;
}

interface AssetHistoryPayload {
  assetCode: string;
  name: string;
  assignments: Array<{
    id: string;
    assignedFrom: string;
    assignedTo: string | null;
    status: string;
    releaseReason?: string | null;
    project?: { code: string; name: string };
  }>;
  maintenances: Array<{
    id: string;
    maintenanceType: string;
    serviceDate: string;
    description: string;
    cost: string | number;
    status?: string;
  }>;
}

export function FleetPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { t } = useTranslation();
  const { can, user } = useAuth();
  const financialRedacted = user?.role === 'STOREKEEPER' && !can('inventory:valuation:read');

  const [tab, setTab] = useState<'logs' | 'maintenance'>('logs');
  const [equipment, setEquipment] = useState<EquipmentRow[]>([]);
  const [logs, setLogs] = useState<EquipmentLogRow[]>([]);
  const [maintHistory, setMaintHistory] = useState<MaintRow[]>([]);
  const [fuelMats, setFuelMats] = useState<FuelMatOpt[]>([]);
  const [suppliers, setSuppliers] = useState<Array<{ id: string; vendorCode?: string | null; name: string; supplierType?: string | null }>>([]);
  const [spareParts, setSpareParts] = useState<SparePartRow[]>([]);
  const [bulkLogMode, setBulkLogMode] = useState(false);
  const [bulkLogs, setBulkLogs] = useState([
    { key: '1', equipmentId: '', logDate: new Date().toISOString().slice(0, 10), productiveHours: '6', idleHours: '1', downtimeHours: '0', fuelLitres: '0' },
  ]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyData, setHistoryData] = useState<AssetHistoryPayload | null>(null);
  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    message: string;
    tone?: 'amber' | 'red';
    onConfirm: () => Promise<void>;
  }>({ open: false, title: '', message: '', onConfirm: async () => {} });

  const [logForm, setLogForm] = useState({
    equipmentId: '',
    logDate: new Date().toISOString().slice(0, 10),
    productiveHours: '6',
    idleHours: '1',
    downtimeHours: '0',
    downtimeReason: '',
    tripOrigin: '',
    tripDestination: '',
    fuelMaterialId: '',
    fuelLitres: '40',
    fuelCost: '3800',
  });

  const [maintForm, setMaintForm] = useState({
    equipmentId: '',
    maintenanceType: 'PREVENTIVE',
    serviceDate: new Date().toISOString().slice(0, 10),
    meterHoursAtService: '',
    description: '',
    cost: '',
    performedBy: '',
  });

  const [partForm, setPartForm] = useState({
    partCode: '',
    name: '',
    unit: 'NOS',
    stockQty: '10',
    unitCost: '500',
  });

  const loadAll = async () => {
    if (!projectId) return;
    const [eRes, lRes, spRes, mtRes, matRes, supRes] = await Promise.allSettled([
      api.get(`/fleet/projects/${projectId}/equipment`),
      api.get(`/fleet/projects/${projectId}/logs`),
      api.get(`/fleet/projects/${projectId}/spare-parts`),
      api.get(`/fleet/projects/${projectId}/maintenance`),
      api.get(`/inventory/projects/${projectId}/materials`),
      api.get('/inventory/masters/vendors', { params: { activeOnly: true, limit: 100 } }),
    ]);
    const list: EquipmentRow[] = eRes.status === 'fulfilled' ? eRes.value.data?.data || [] : [];
    setEquipment(list);
    setLogs(lRes.status === 'fulfilled' ? lRes.value.data?.data || [] : []);
    setSpareParts(spRes.status === 'fulfilled' ? spRes.value.data?.data || [] : []);
    setMaintHistory(mtRes.status === 'fulfilled' ? mtRes.value.data?.data || [] : []);
    setFuelMats(matRes.status === 'fulfilled' ? matRes.value.data?.data || [] : []);
    setSuppliers(supRes.status === 'fulfilled' ? supRes.value.data?.data || [] : []);

    if (eRes.status === 'rejected') {
      throw eRes.reason;
    }

    setLogForm((f) => {
      if (list.length === 0) return f.equipmentId ? { ...f, equipmentId: '' } : f;
      return list.some((eq) => eq.id === f.equipmentId) ? f : { ...f, equipmentId: list[0].id };
    });
    setMaintForm((f) => {
      if (list.length === 0) {
        return f.equipmentId || f.meterHoursAtService
          ? { ...f, equipmentId: '', meterHoursAtService: '' }
          : f;
      }
      if (list.some((eq) => eq.id === f.equipmentId)) return f;
      return {
        ...f,
        equipmentId: list[0].id,
        meterHoursAtService: String(list[0].currentMeterHours),
      };
    });
  };

  useEffect(() => {
    let active = true;
    setError('');
    setSuccess('');
    loadAll().catch((err: unknown) => {
      if (active) setError(formatLoadError(err, 'Failed to load fleet data.'));
    });
    return () => {
      active = false;
    };
  }, [projectId]);

  const handleAddLog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) return;
    setError('');
    setSuccess('');
    const payload = {
      ...logForm,
      fuelMaterialId: logForm.fuelMaterialId || null,
      productiveHours: Number(logForm.productiveHours) || 0,
      idleHours: Number(logForm.idleHours) || 0,
      downtimeHours: Number(logForm.downtimeHours) || 0,
      fuelLitres: Number(logForm.fuelLitres) || 0,
      fuelCost: Number(logForm.fuelCost) || 0,
    };
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      await queueOfflineMutation(projectId, 'EQUIPMENT_LOG', payload);
      setSuccess('Offline detected: machinery usage log queued in IndexedDB for sync.');
      return;
    }
    try {
      await api.post(`/fleet/projects/${projectId}/logs`, payload);
      setSuccess('Equipment utilization, meter & fuel log saved.');
      await loadAll();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, 'Failed to log hours.'));
    }
  };

  const handleQueueOfflineLog = async () => {
    if (!projectId || !logForm.equipmentId) {
      setError('Select machinery before queuing offline log.');
      return;
    }
    await queueOfflineMutation(projectId, 'EQUIPMENT_LOG', {
      ...logForm,
      fuelMaterialId: logForm.fuelMaterialId || null,
      productiveHours: Number(logForm.productiveHours) || 0,
      idleHours: Number(logForm.idleHours) || 0,
      downtimeHours: Number(logForm.downtimeHours) || 0,
      fuelLitres: Number(logForm.fuelLitres) || 0,
      fuelCost: Number(logForm.fuelCost) || 0,
    });
    setSuccess('Equipment log saved to Pending Offline Sync queue.');
  };

  const handleBulkLogs = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) return;
    setError('');
    setSuccess('');
    const valid = bulkLogs.filter((b) => b.equipmentId);
    if (valid.length === 0) {
      setError('Select machinery on at least one bulk log row.');
      return;
    }
    try {
      await api.post(`/fleet/projects/${projectId}/logs/bulk`, {
        items: valid.map((b) => ({
          equipmentId: b.equipmentId,
          logDate: b.logDate,
          productiveHours: Number(b.productiveHours) || 0,
          idleHours: Number(b.idleHours) || 0,
          downtimeHours: Number(b.downtimeHours) || 0,
          fuelLitres: Number(b.fuelLitres) || 0,
        })),
      });
      setSuccess(`Saved ${valid.length} machinery daily usage log(s).`);
      setBulkLogs([{ key: String(Date.now()), equipmentId: equipment[0]?.id || '', logDate: new Date().toISOString().slice(0, 10), productiveHours: '6', idleHours: '1', downtimeHours: '0', fuelLitres: '0' }]);
      await loadAll();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Bulk log submission failed.');
    }
  };

  const handleReturnPoolEquipment = async (eq: EquipmentRow) => {
    setError('');
    setSuccess('');
    try {
      await api.post(`/pool/equipment/${eq.id}/return`, {
        returnDate: new Date().toISOString().slice(0, 10),
        endMeterReading: eq.currentMeterHours,
        returnCondition: 'GOOD',
      });
      setSuccess(`Returned ${eq.assetCode} back to Company Pool.`);
      await loadAll();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Equipment return failed.');
    }
  };

  const handleAddMaint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) return;
    setError('');
    setSuccess('');
    try {
      await api.post(`/fleet/projects/${projectId}/maintenance`, {
        ...maintForm,
        meterHoursAtService: Number(maintForm.meterHoursAtService) || 0,
        cost: Number(maintForm.cost) || 0,
      });
      setSuccess('Maintenance record logged and service schedule updated.');
      setMaintForm((f) => ({ ...f, description: '', cost: '' }));
      await loadAll();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, 'Maintenance save failed.'));
    }
  };

  const handleAddPart = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) return;
    setError('');
    setSuccess('');
    try {
      await api.post(`/fleet/projects/${projectId}/spare-parts`, {
        ...partForm,
        stockQty: Number(partForm.stockQty) || 0,
        unitCost: Number(partForm.unitCost) || 0,
      });
      setSuccess('Spare part saved.');
      setPartForm({ partCode: '', name: '', unit: 'NOS', stockQty: '10', unitCost: '500' });
      await loadAll();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, 'Failed to add spare part.'));
    }
  };

  const openAssetHistory = async (equipmentId: string) => {
    setError('');
    try {
      const res = await api.get(`/pool/equipment/${equipmentId}/history`);
      setHistoryData(res.data?.data || null);
      setHistoryOpen(true);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, 'History unavailable for this role.'));
    }
  };

  const requestReleaseAsset = (eq: EquipmentRow) => {
    setConfirmState({
      open: true,
      title: t('pool.confirmStatusTitle'),
      message: `Release ${eq.assetCode} — ${eq.name} back to the Company Pool?`,
      tone: 'amber',
      onConfirm: async () => {
        try {
          await api.post(`/pool/equipment/${eq.id}/release`, { reason: 'Released from project workspace' });
          setSuccess(`${eq.assetCode} released back to Company Pool.`);
          await loadAll();
        } catch (err: unknown) {
          setError(getApiErrorMessage(err, 'Release failed.'));
        } finally {
          setConfirmState((s) => ({ ...s, open: false }));
        }
      },
    });
  };

  const requestMarkBroken = (eq: EquipmentRow) => {
    setConfirmState({
      open: true,
      title: t('pool.confirmStatusTitle'),
      message: `Mark ${eq.assetCode} — ${eq.name} as BROKEN? It will be released from this project and blocked from allocation.`,
      tone: 'red',
      onConfirm: async () => {
        try {
          await api.patch(`/pool/equipment/${eq.id}/status`, {
            status: 'BROKEN',
            reason: 'Breakdown reported from site',
          });
          setSuccess(`${eq.assetCode} marked BROKEN.`);
          await loadAll();
        } catch (err: unknown) {
          setError(getApiErrorMessage(err, 'Status change failed.'));
        } finally {
          setConfirmState((s) => ({ ...s, open: false }));
        }
      },
    });
  };

  const serviceDueCount = equipment.filter((e) => e.serviceDue).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('fleet.title')}</h1>
          <p className="text-sm text-slate-600">{t('fleet.subtitle')}</p>
        </div>
        {serviceDueCount > 0 && (
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-red-100 text-red-900 text-xs font-bold">
            <AlertTriangle className="w-4 h-4" aria-hidden="true" />
            <span>{serviceDueCount} Preventive Service Due</span>
          </div>
        )}
      </div>

      {financialRedacted && (
        <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-300 text-xs font-semibold text-amber-900">
          <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Financial rental/fuel costs redacted for Storekeeper role.</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {equipment.map((eq) => (
          <div key={eq.id} className="bg-white rounded-xl border border-slate-200 p-4 space-y-2.5">
            <div className="flex justify-between items-start gap-2">
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-xs font-bold text-amber-700">{eq.assetCode}</span>
                  {eq.isCompanyPool && <StatusBadge label="POOL" tone="blue" />}
                </div>
                <div className="font-bold text-slate-900">{eq.name}</div>
                {eq.registrationNumber && (
                  <div className="text-[11px] font-mono text-slate-500">
                    {eq.assetType ? `${eq.assetType} · ` : 'Reg: '}
                    {eq.registrationNumber}
                  </div>
                )}
              </div>
              <StatusBadge
                label={eq.serviceDue ? 'SERVICE DUE' : eq.serviceWarning ? 'DUE SOON' : eq.status}
                tone={eq.status === 'BROKEN' || eq.status === 'MAINTENANCE' || eq.serviceDue ? 'red' : 'emerald'}
              />
            </div>

            <div className="grid grid-cols-3 gap-2 text-xs pt-2 border-t border-slate-100">
              <div>
                <div className="text-slate-500">Meter</div>
                <div className="font-bold">{eq.currentMeterHours} {eq.meterType === 'KM' ? 'km' : 'hrs'}</div>
              </div>
              <div>
                <div className="text-slate-500">Utilization</div>
                <div className="font-bold text-emerald-700">{eq.utilization.utilizationPct}%</div>
              </div>
              <div>
                <div className="text-slate-500">{t('fleet.fuelLabel')}</div>
                <div className="font-bold">{eq.utilization.totalFuelLitres} L</div>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
              {can('pool:read') && (
                <button
                  type="button"
                  onClick={() => openAssetHistory(eq.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <History className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t('pool.history')}</span>
                </button>
              )}
              {eq.isCompanyPool && can('fleet:manage') && (
                <button
                  type="button"
                  onClick={() => handleReturnPoolEquipment(eq)}
                  className="min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-800"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Return to Pool</span>
                </button>
              )}
              {can('pool:allocate') && eq.isCompanyPool && eq.activeAssignment && (
                <button
                  type="button"
                  onClick={() => requestReleaseAsset(eq)}
                  className="px-2.5 py-1 rounded border border-amber-300 bg-amber-50 text-amber-900 text-xs font-semibold"
                >
                  {t('pool.releaseAsset')}
                </button>
              )}
              {can('pool:manage') && eq.status === 'ACTIVE' && (
                <button
                  type="button"
                  onClick={() => requestMarkBroken(eq)}
                  className="px-2.5 py-1 rounded border border-red-300 bg-red-50 text-red-900 text-xs font-semibold"
                >
                  {t('pool.markBroken')}
                </button>
              )}
            </div>
          </div>
        ))}
        {equipment.length === 0 && (
          <div className="md:col-span-2 lg:col-span-3 bg-white rounded-xl border border-slate-200 p-6 text-center text-sm text-slate-500">
            No fleet assets currently assigned to this project. Ask the Storekeeper / Fleet Manager to allocate assets from the Company Pool.
          </div>
        )}
      </div>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setTab('logs')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold ${tab === 'logs' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300'}`}
        >
          Daily Logs & Assets
        </button>
        <button
          type="button"
          onClick={() => setTab('maintenance')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold ${tab === 'maintenance' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300'}`}
        >
          Maintenance & Spares
        </button>
      </div>

      {error && <FormAlert type="error" message={error} />}
      {success && <FormAlert type="success" message={success} />}

      {tab === 'logs' && (
        <div className="space-y-6">
          {can('fleet:log') && (
            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Truck className="w-4 h-4 text-amber-600" aria-hidden="true" />
                  <span>Log Daily Hours, Fuel & Trips (This Project)</span>
                </h2>
                <button
                  type="button"
                  onClick={() => setBulkLogMode((v) => !v)}
                  className="min-h-[36px] px-3 py-1 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-800"
                >
                  {bulkLogMode ? 'Single Entry' : 'Bulk Usage Entry'}
                </button>
              </div>

              {!bulkLogMode ? (
                <form onSubmit={handleAddLog} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <SearchableSelect
                      id="fl-eq"
                      label="Equipment *"
                      value={logForm.equipmentId}
                      onChange={(val) => setLogForm({ ...logForm, equipmentId: val })}
                      options={equipment.map((eq) => ({
                        value: eq.id,
                        code: eq.assetCode,
                        label: eq.name,
                        subtitle: `${eq.status} · Meter ${eq.currentMeterHours}`,
                      }))}
                    />
                    <div>
                      <label htmlFor="fl-date" className="block text-xs font-semibold text-slate-700 mb-1">Date *</label>
                      <input id="fl-date" type="date" required value={logForm.logDate} onChange={(e) => setLogForm({ ...logForm, logDate: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                    </div>
                    <div>
                      <label htmlFor="fl-prod" className="block text-xs font-semibold text-emerald-700 mb-1">Productive Hrs</label>
                      <input id="fl-prod" type="number" step="0.5" value={logForm.productiveHours} onChange={(e) => setLogForm({ ...logForm, productiveHours: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                    </div>
                    <div>
                      <label htmlFor="fl-idle" className="block text-xs font-semibold text-slate-700 mb-1">Idle / Downtime Hrs</label>
                      <div className="flex gap-2">
                        <input id="fl-idle" aria-label="Idle hours" type="number" step="0.5" value={logForm.idleHours} onChange={(e) => setLogForm({ ...logForm, idleHours: e.target.value })} className="w-1/2 min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-sm" />
                        <input aria-label="Downtime hours" type="number" step="0.5" value={logForm.downtimeHours} onChange={(e) => setLogForm({ ...logForm, downtimeHours: e.target.value })} className="w-1/2 min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-sm" />
                      </div>
                    </div>
                    <SearchableSelect
                      id="fl-fmat"
                      label="Deduct Fuel from Store"
                      placeholder="Manual fuel (no store deduction)..."
                      value={logForm.fuelMaterialId}
                      onChange={(val) => setLogForm({ ...logForm, fuelMaterialId: val })}
                      options={fuelMats.map((m) => ({
                        value: m.id,
                        code: m.code,
                        label: m.name,
                        subtitle: `${m.remainingQty ?? m.currentStock} ${m.unit}`,
                      }))}
                    />
                    <div>
                      <label htmlFor="fl-fuel" className="block text-xs font-semibold text-slate-700 mb-1">Fuel (Litres)</label>
                      <input id="fl-fuel" type="number" step="0.5" value={logForm.fuelLitres} onChange={(e) => setLogForm({ ...logForm, fuelLitres: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                    </div>
                    <div>
                      <label htmlFor="fl-fcost" className="block text-xs font-semibold text-slate-700 mb-1">Fuel Cost (₹)</label>
                      <input id="fl-fcost" type="number" step="1" value={logForm.fuelCost} onChange={(e) => setLogForm({ ...logForm, fuelCost: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                    </div>
                    <div className="flex gap-2">
                      <div className="w-1/2">
                        <label htmlFor="fl-orig" className="block text-xs font-semibold text-slate-700 mb-1">Origin</label>
                        <input id="fl-orig" value={logForm.tripOrigin} onChange={(e) => setLogForm({ ...logForm, tripOrigin: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
                      </div>
                      <div className="w-1/2">
                        <label htmlFor="fl-dest" className="block text-xs font-semibold text-slate-700 mb-1">Destination</label>
                        <input id="fl-dest" value={logForm.tripDestination} onChange={(e) => setLogForm({ ...logForm, tripDestination: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="submit" disabled={equipment.length === 0} className="min-h-[44px] px-4 py-2.5 rounded-lg bg-amber-600 text-white text-sm font-bold">
                      Save Equipment Log
                    </button>
                    <button type="button" onClick={handleQueueOfflineLog} className="min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800">
                      Queue Offline
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleBulkLogs} className="space-y-2.5">
                  {bulkLogs.map((row, idx) => (
                    <div key={row.key} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                      <div className="sm:col-span-4">
                        <SearchableSelect
                          label={`Machine #${idx + 1}`}
                          value={row.equipmentId}
                          onChange={(val) => setBulkLogs((p) => p.map((r, i) => (i === idx ? { ...r, equipmentId: val } : r)))}
                          options={equipment.map((eq) => ({ value: eq.id, code: eq.assetCode, label: eq.name }))}
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label htmlFor={`bl-dt-${row.key}`} className="block text-[11px] font-semibold text-slate-700 mb-1">Date</label>
                        <input id={`bl-dt-${row.key}`} type="date" value={row.logDate} onChange={(e) => setBulkLogs((p) => p.map((r, i) => (i === idx ? { ...r, logDate: e.target.value } : r)))} className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs bg-white" />
                      </div>
                      <div className="sm:col-span-2">
                        <label htmlFor={`bl-pr-${row.key}`} className="block text-[11px] font-semibold text-slate-700 mb-1">Prod Hrs</label>
                        <input id={`bl-pr-${row.key}`} type="number" step="0.5" value={row.productiveHours} onChange={(e) => setBulkLogs((p) => p.map((r, i) => (i === idx ? { ...r, productiveHours: e.target.value } : r)))} className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs bg-white" />
                      </div>
                      <div className="sm:col-span-2">
                        <label htmlFor={`bl-fl-${row.key}`} className="block text-[11px] font-semibold text-slate-700 mb-1">Fuel (L)</label>
                        <input id={`bl-fl-${row.key}`} type="number" step="0.5" value={row.fuelLitres} onChange={(e) => setBulkLogs((p) => p.map((r, i) => (i === idx ? { ...r, fuelLitres: e.target.value } : r)))} className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs bg-white" />
                      </div>
                      <div className="sm:col-span-1 flex justify-end">
                        {bulkLogs.length > 1 && (
                          <button type="button" onClick={() => setBulkLogs((p) => p.filter((_, i) => i !== idx))} aria-label="Remove log row" className="min-h-[44px] min-w-[36px] inline-flex items-center justify-center rounded border border-red-200 bg-red-50 text-red-700">
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setBulkLogs((p) => [...p, { key: String(Date.now()), equipmentId: '', logDate: new Date().toISOString().slice(0, 10), productiveHours: '6', idleHours: '1', downtimeHours: '0', fuelLitres: '0' }])} className="min-h-[40px] px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-xs font-bold">+ Row</button>
                    <button type="submit" className="min-h-[44px] px-4 py-2 rounded-lg bg-amber-600 text-white text-xs font-bold">Submit Bulk Usage Logs</button>
                  </div>
                </form>
              )}
            </div>
          )}

          {can('fleet:manage') && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900">
              <span>
                Project equipment is centrally owned and allocated from the Company Resource Pool &amp; Global Master Data catalog.
              </span>
              <div className="flex items-center gap-2">
                <Link to="/pool" className="px-3 py-1.5 rounded-lg bg-amber-600 text-white font-bold hover:bg-amber-500">
                  Open Company Pool
                </Link>
                <Link to="/masters" className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white font-bold text-amber-900 hover:bg-amber-100">
                  Master Data
                </Link>
              </div>
            </div>
          )}

          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-700">
                    <th className="p-3">Date</th>
                    <th className="p-3">Asset</th>
                    <th className="p-3 text-right">Prod / Idle / Down</th>
                    <th className="p-3 text-right">{t('fleet.fuelLabel')}</th>
                    <th className="p-3 text-right">{t('fleet.opCostLabel')}</th>
                    <th className="p-3">Trip Route</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((l) => (
                    <tr key={l.id} className="border-b border-slate-100">
                      <td className="p-3 text-xs">{String(l.logDate).slice(0, 10)}</td>
                      <td className="p-3 font-medium">{l.equipment.assetCode} — {l.equipment.name}</td>
                      <td className="p-3 text-right font-mono text-xs">{l.productiveHours} / {l.idleHours} / {l.downtimeHours} h</td>
                      <td className="p-3 text-right">{l.fuelLitres} L</td>
                      <td className="p-3 text-right">
                        {financialRedacted || l.rentalOrOpCost === null ? 'REDACTED' : `₹${Number(l.rentalOrOpCost).toLocaleString('en-IN')}`}
                      </td>
                      <td className="p-3 text-xs text-slate-600">{l.tripOrigin ? `${l.tripOrigin} → ${l.tripDestination || ''}` : 'Site Work'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'maintenance' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {can('fleet:manage') && (
              <form onSubmit={handleAddMaint} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Wrench className="w-4 h-4 text-slate-700" aria-hidden="true" />
                  <span>Log Service / Breakdown Repair</span>
                </h2>
                <div className="grid grid-cols-2 gap-3">
                  <SearchableSelect
                    id="mt-eq"
                    label="Equipment"
                    value={maintForm.equipmentId}
                    onChange={(val) => {
                      const found = equipment.find((eq) => eq.id === val);
                      setMaintForm({
                        ...maintForm,
                        equipmentId: val,
                        meterHoursAtService: found ? String(found.currentMeterHours) : maintForm.meterHoursAtService,
                      });
                    }}
                    options={equipment.map((eq) => ({ value: eq.id, code: eq.assetCode, label: eq.name, subtitle: eq.status }))}
                  />
                  <div>
                    <label htmlFor="mt-type" className="block text-xs font-semibold text-slate-700 mb-1">Service Type</label>
                    <select id="mt-type" value={maintForm.maintenanceType} onChange={(e) => setMaintForm({ ...maintForm, maintenanceType: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm">
                      <option value="PREVENTIVE">Preventive PM (Active)</option>
                      <option value="BREAKDOWN">Breakdown (Lock Asset)</option>
                      <option value="REPAIR">Major Repair (Restore Active)</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="mt-meter" className="block text-xs font-semibold text-slate-700 mb-1">Meter Hours</label>
                    <input id="mt-meter" type="number" required value={maintForm.meterHoursAtService} onChange={(e) => setMaintForm({ ...maintForm, meterHoursAtService: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="mt-cost" className="block text-xs font-semibold text-slate-700 mb-1">Cost (₹)</label>
                    <input id="mt-cost" type="number" required value={maintForm.cost} onChange={(e) => setMaintForm({ ...maintForm, cost: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                  </div>
                </div>
                <div>
                  <label htmlFor="mt-desc" className="block text-xs font-semibold text-slate-700 mb-1">Work Performed *</label>
                  <input id="mt-desc" required value={maintForm.description} onChange={(e) => setMaintForm({ ...maintForm, description: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                </div>
                <button type="submit" disabled={equipment.length === 0} className="min-h-[44px] px-4 py-2.5 rounded-lg bg-amber-600 text-white text-sm font-bold">
                  Save Service Record
                </button>
              </form>
            )}

            <div className="space-y-4">
              {can('fleet:manage') && (
                <form onSubmit={handleAddPart} className="bg-white rounded-xl border border-slate-200 p-5 grid grid-cols-2 gap-3 items-end">
                  <div>
                    <label htmlFor="sp-code" className="block text-xs font-semibold text-slate-700 mb-1">Part Code *</label>
                    <input id="sp-code" required value={partForm.partCode} onChange={(e) => setPartForm({ ...partForm, partCode: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="sp-name" className="block text-xs font-semibold text-slate-700 mb-1">Spare Name *</label>
                    <input id="sp-name" required value={partForm.name} onChange={(e) => setPartForm({ ...partForm, name: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="sp-qty" className="block text-xs font-semibold text-slate-700 mb-1">Qty</label>
                    <input id="sp-qty" type="number" value={partForm.stockQty} onChange={(e) => setPartForm({ ...partForm, stockQty: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                  </div>
                  <button type="submit" className="min-h-[44px] inline-flex items-center justify-center gap-1 px-4 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-bold">
                    <Plus className="w-4 h-4" aria-hidden="true" />
                    <span>Add Spare Part</span>
                  </button>
                </form>
              )}

              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2">
                <h3 className="font-bold text-slate-900">Spare Parts Inventory</h3>
                {spareParts.map((sp) => (
                  <div key={sp.id} className="flex justify-between items-center text-sm p-2.5 rounded-lg bg-slate-50">
                    <div>
                      <span className="font-mono font-bold text-xs">{sp.partCode}</span> — {sp.name}
                      <div className="text-xs text-slate-500">
                        {financialRedacted || sp.unitCost === null || sp.unitCost === undefined || Number.isNaN(Number(sp.unitCost))
                          ? 'Unit Cost: REDACTED'
                          : `Unit Cost: ₹${Number(sp.unitCost).toLocaleString('en-IN')}`}
                      </div>
                    </div>
                    <StatusBadge label={`${sp.stockQty} ${sp.unit}${sp.lowStock ? ' (LOW)' : ''}`} />
                  </div>
                ))}
              </div>
            </div>
          </div>

          {maintHistory.length > 0 && (
            <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
              <div className="p-3.5 border-b border-slate-200 font-bold text-sm text-slate-900">Maintenance & Breakdown History</div>
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 uppercase text-slate-700">
                    <th className="p-3">Date</th>
                    <th className="p-3">Asset</th>
                    <th className="p-3">Type</th>
                    <th className="p-3">Meter</th>
                    <th className="p-3">Cost</th>
                    <th className="p-3">Description</th>
                  </tr>
                </thead>
                <tbody>
                  {maintHistory.map((m) => (
                    <tr key={m.id} className="border-b border-slate-100">
                      <td className="p-3">{String(m.serviceDate).slice(0, 10)}</td>
                      <td className="p-3 font-semibold">{m.equipment.assetCode} — {m.equipment.name}</td>
                      <td className="p-3"><StatusBadge label={m.maintenanceType} tone={m.maintenanceType === 'BREAKDOWN' ? 'red' : 'emerald'} /></td>
                      <td className="p-3 font-mono">{m.meterHoursAtService}</td>
                      <td className="p-3 font-mono">{financialRedacted || m.cost === null ? 'REDACTED' : `₹${Number(m.cost).toLocaleString('en-IN')}`}</td>
                      <td className="p-3">{m.description}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirmState.open}
        title={confirmState.title}
        message={confirmState.message}
        tone={confirmState.tone}
        onConfirm={() => confirmState.onConfirm()}
        onCancel={() => setConfirmState((s) => ({ ...s, open: false }))}
      />

      <HistoryModal
        open={historyOpen}
        title={historyData ? `${historyData.assetCode} — ${historyData.name}` : 'Asset History'}
        subtitle="Project allocations & maintenance records"
        onClose={() => setHistoryOpen(false)}
      >
        {historyData && (
          <div className="space-y-4 text-xs">
            <div>
              <h4 className="font-bold text-slate-900 mb-2">Assignment History</h4>
              <div className="space-y-1.5">
                {historyData.assignments.map((a) => (
                  <div key={a.id} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex justify-between gap-2">
                    <div>
                      <span className="font-bold">{a.project?.code} — {a.project?.name}</span>
                      {a.releaseReason && <div className="text-slate-600">{a.releaseReason}</div>}
                    </div>
                    <div className="text-right">
                      <StatusBadge label={a.status} />
                      <div className="text-slate-500 mt-0.5">{String(a.assignedFrom).slice(0, 10)} → {a.assignedTo ? String(a.assignedTo).slice(0, 10) : 'Ongoing'}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <h4 className="font-bold text-slate-900 mb-2">Maintenance History</h4>
              <div className="space-y-1.5">
                {historyData.maintenances.map((m) => (
                  <div key={m.id} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex justify-between gap-2">
                    <div>
                      <span className="font-bold">{m.maintenanceType}</span> · {m.description}
                    </div>
                    <div className="text-right font-mono">
                      {financialRedacted || m.cost === null || m.cost === undefined || Number.isNaN(Number(m.cost))
                        ? 'REDACTED'
                        : `₹${Number(m.cost).toLocaleString('en-IN')}`}{' '}
                      ({String(m.serviceDate).slice(0, 10)})
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </HistoryModal>
    </div>
  );
}
