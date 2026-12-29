import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Truck, Wrench, AlertTriangle, Plus, Lock, RotateCcw, Trash2 } from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { FormAlert, StatusBadge } from '../../components/StatusBadge';
import { SearchableSelect } from '../../components/SearchableSelect';
import { queueOfflineMutation } from '../../offline/syncService';

interface EquipmentRow {
  id: string;
  assetCode: string;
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
  unitCost: number;
  lowStock: boolean;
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

  const [eqForm, setEqForm] = useState({
    assetCode: '',
    name: '',
    category: 'Earthmoving',
    brand: '',
    registrationNumber: '',
    meterType: 'HOURS',
    ownership: 'OWNED',
    vendorId: '',
    hourlyRate: '1800',
    serviceIntervalHours: '250',
  });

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

    if (list.length > 0) {
      if (!logForm.equipmentId) setLogForm((f) => ({ ...f, equipmentId: list[0].id }));
      if (!maintForm.equipmentId) {
        setMaintForm((f) => ({
          ...f,
          equipmentId: list[0].id,
          meterHoursAtService: String(list[0].currentMeterHours),
        }));
      }
    }
  };

  useEffect(() => {
    loadAll().catch(() => setError('Failed to load fleet data.'));
  }, [projectId]);

  const handleAddEquipment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) return;
    setError('');
    setSuccess('');
    try {
      await api.post(`/fleet/projects/${projectId}/equipment`, {
        ...eqForm,
        brand: eqForm.brand || null,
        registrationNumber: eqForm.registrationNumber || null,
        vendorId: eqForm.vendorId || null,
        hourlyRate: Number(eqForm.hourlyRate) || 0,
        serviceIntervalHours: Number(eqForm.serviceIntervalHours) || 250,
      });
      setSuccess('Equipment added to fleet register.');
      setEqForm({
        assetCode: '',
        name: '',
        category: 'Earthmoving',
        brand: '',
        registrationNumber: '',
        meterType: 'HOURS',
        ownership: 'OWNED',
        vendorId: '',
        hourlyRate: '1800',
        serviceIntervalHours: '250',
      });
      await loadAll();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to add equipment.');
    }
  };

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
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to log hours.');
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
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Maintenance save failed.');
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
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to add spare part.');
    }
  };

  const serviceDueCount = equipment.filter((e) => e.serviceDue).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('fleet.title')}</h1>
          <p className="text-sm text-slate-600">
            Machinery hours, trip & fuel logs, preventive maintenance alerts & spare parts
          </p>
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
          <div key={eq.id} className="bg-white rounded-xl border border-slate-200 p-4 space-y-2">
            <div className="flex justify-between items-start">
              <div>
                <div className="font-mono text-xs font-bold text-amber-700 flex items-center gap-1.5">
                  <span>{eq.assetCode}</span>
                  {eq.isCompanyPool && <StatusBadge label="POOL" tone="blue" />}
                </div>
                <div className="font-bold text-slate-900">{eq.name}</div>
                {eq.registrationNumber && <div className="text-[11px] font-mono text-slate-500">Reg: {eq.registrationNumber}</div>}
              </div>
              <StatusBadge label={eq.serviceDue ? 'SERVICE DUE' : eq.serviceWarning ? 'DUE SOON' : eq.status} />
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
                <div className="text-slate-500">Fuel</div>
                <div className="font-bold">{eq.utilization.totalFuelLitres} L</div>
              </div>
            </div>
            {eq.isCompanyPool && can('fleet:manage') && (
              <div className="pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => handleReturnPoolEquipment(eq)}
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-800"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Return to Pool</span>
                </button>
              </div>
            )}
          </div>
        ))}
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
                  <span>Log Daily Hours, Fuel & Trips</span>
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
            <form onSubmit={handleAddEquipment} className="bg-white rounded-xl border border-slate-200 p-5 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3 items-end">
              <div>
                <label htmlFor="eq-code" className="block text-xs font-semibold text-slate-700 mb-1">Asset Code *</label>
                <input id="eq-code" required value={eqForm.assetCode} onChange={(e) => setEqForm({ ...eqForm, assetCode: e.target.value })} placeholder="EX-01" className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs font-mono" />
              </div>
              <div>
                <label htmlFor="eq-name" className="block text-xs font-semibold text-slate-700 mb-1">Machine Name *</label>
                <input id="eq-name" required value={eqForm.name} onChange={(e) => setEqForm({ ...eqForm, name: e.target.value })} placeholder="Hitachi EX200" className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
              </div>
              <div>
                <label htmlFor="eq-brand" className="block text-xs font-semibold text-slate-700 mb-1">Brand</label>
                <input id="eq-brand" value={eqForm.brand} onChange={(e) => setEqForm({ ...eqForm, brand: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
              </div>
              <div>
                <label htmlFor="eq-reg" className="block text-xs font-semibold text-slate-700 mb-1">Reg Number</label>
                <input id="eq-reg" value={eqForm.registrationNumber} onChange={(e) => setEqForm({ ...eqForm, registrationNumber: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs font-mono" />
              </div>
              <div>
                <label htmlFor="eq-own" className="block text-xs font-semibold text-slate-700 mb-1">Ownership</label>
                <select id="eq-own" value={eqForm.ownership} onChange={(e) => setEqForm({ ...eqForm, ownership: e.target.value })} className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs">
                  <option value="OWNED">Owned</option>
                  <option value="RENTED">Rented / Hired</option>
                </select>
              </div>
              <SearchableSelect
                id="eq-sup"
                label="Supplier"
                placeholder="Optional supplier..."
                value={eqForm.vendorId}
                onChange={(val) => setEqForm({ ...eqForm, vendorId: val })}
                options={suppliers.map((s) => ({
                  value: s.id,
                  code: s.vendorCode || undefined,
                  label: s.name,
                  subtitle: s.supplierType?.replace(/_/g, ' ') || undefined,
                }))}
              />
              <div>
                <label htmlFor="eq-rate" className="block text-xs font-semibold text-slate-700 mb-1">Hourly Rate (₹)</label>
                <input id="eq-rate" type="number" value={eqForm.hourlyRate} onChange={(e) => setEqForm({ ...eqForm, hourlyRate: e.target.value })} className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs" />
              </div>
              <div>
                <label htmlFor="eq-int" className="block text-xs font-semibold text-slate-700 mb-1">Service Int (h)</label>
                <input id="eq-int" type="number" value={eqForm.serviceIntervalHours} onChange={(e) => setEqForm({ ...eqForm, serviceIntervalHours: e.target.value })} className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs" />
              </div>
              <button type="submit" className="min-h-[44px] inline-flex items-center justify-center gap-1 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold">
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>Add Asset</span>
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
                    <th className="p-3 text-right">Prod / Idle / Down</th>
                    <th className="p-3 text-right">Fuel (L)</th>
                    <th className="p-3 text-right">Op Cost</th>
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
                  <button type="submit" className="min-h-[44px] px-4 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-bold">
                    Add Spare Part
                  </button>
                </form>
              )}

              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2">
                <h3 className="font-bold text-slate-900">Spare Parts Inventory</h3>
                {spareParts.map((sp) => (
                  <div key={sp.id} className="flex justify-between items-center text-sm p-2.5 rounded-lg bg-slate-50">
                    <div>
                      <span className="font-mono font-bold text-xs">{sp.partCode}</span> — {sp.name}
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
    </div>
  );
}
