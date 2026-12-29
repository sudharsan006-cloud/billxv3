import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Boxes,
  Truck,
  Users,
  RotateCcw,
  Wrench,
  CheckCircle2,
  ArrowRightLeft,
  LayoutDashboard,
  PackageCheck,
  Database,
  BarChart3,
  Lock,
} from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { FormAlert, StatusBadge } from '../../components/StatusBadge';
import { SearchableSelect } from '../../components/SearchableSelect';
import { InventoryDashboardPanel } from '../inventory/InventoryDashboardPanel';
import { MaterialsInPanel } from '../inventory/MaterialsInPanel';
import { InventoryReportsPanel } from '../inventory/InventoryReportsPanel';
import { PoolMachineryActionsPanel, PoolTransfersPanel } from './PoolSubPanels';

interface PoolMaterialRow {
  id: string;
  code: string;
  name: string;
  nameTa: string | null;
  category: string;
  unit: string;
  standardRate: number | null;
  reorderLevel: number;
  companyPurchasedQty: number;
  totalAllocatedOutQty: number;
  returnedToCompanyQty: number;
  companyRemainingQty: number;
  avgUnitRate: number | null;
  lowStock: boolean;
}

interface PoolEquipmentRow {
  id: string;
  assetCode: string;
  name: string;
  make: string | null;
  model: string | null;
  capacity: string | null;
  ownership: string;
  hourlyRate: number | null;
  currentMeterHours?: number;
  status: string;
  activeAllocation?: {
    id: string;
    projectId: string;
    assignedFrom: string;
    assignedTo: string | null;
    project?: { id: string; code: string; name: string };
  } | null;
}

interface PoolEquipmentSummary {
  totalCount: number;
  allocatedCount: number;
  maintenanceCount: number;
  unallocatedCount: number;
  availableCount: number;
}

interface PoolWorkerRow {
  id: string;
  employeeCode: string;
  name: string;
  nameTa: string | null;
  skill: string;
  dailyWageRate: number;
  phone: string | null;
  status: string;
  allocations?: Array<{
    id: string;
    projectId: string;
    fromDate: string;
    toDate: string | null;
    assignedTask: string | null;
    project?: { id: string; code: string; name: string };
  }>;
}

interface PoolLedgerRow {
  id: string;
  movementType: string;
  quantityDelta: string | number;
  totalCost: string | number;
  isReversed?: boolean;
  reversedTransactionId?: string | null;
  remarks: string | null;
  occurredAt: string;
  material: { code: string; name: string; unit: string };
  project?: { code: string; name: string } | null;
}

interface ProjectOption {
  id: string;
  code: string;
  name: string;
}

export function CompanyPoolPage() {
  const { t, i18n } = useTranslation();
  const { can, user } = useAuth();
  const financialRedacted = user?.role === 'STOREKEEPER' && !can('inventory:valuation:read');

  const [tab, setTab] = useState<
    'dashboard' | 'materials' | 'materials-in' | 'transfers' | 'fleet' | 'workers' | 'ledger' | 'reports'
  >('materials');
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [materials, setMaterials] = useState<PoolMaterialRow[]>([]);
  const [equipment, setEquipment] = useState<PoolEquipmentRow[]>([]);
  const [eqSummary, setEqSummary] = useState<PoolEquipmentSummary>({
    totalCount: 0,
    allocatedCount: 0,
    maintenanceCount: 0,
    unallocatedCount: 0,
    availableCount: 0,
  });
  const [workers, setWorkers] = useState<PoolWorkerRow[]>([]);
  const [ledger, setLedger] = useState<PoolLedgerRow[]>([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [receiptForm, setReceiptForm] = useState({
    materialId: '',
    quantity: '',
    unitRate: '',
    remarks: '',
  });

  const [allocMatForm, setAllocMatForm] = useState({
    materialId: '',
    projectId: '',
    quantity: '',
    remarks: '',
  });

  const [eqForm, setEqForm] = useState({
    assetCode: '',
    name: '',
    capacity: '16 Cum',
    ownership: 'OWNED',
    hourlyRate: '1800',
  });

  const [allocEqForm, setAllocEqForm] = useState({
    equipmentId: '',
    projectId: '',
    assignedFrom: new Date().toISOString().slice(0, 10),
    assignedTo: '',
    operatorName: '',
  });

  const [workerForm, setWorkerForm] = useState({
    employeeCode: '',
    name: '',
    skill: 'Mason',
    dailyWageRate: '950',
    phone: '',
  });

  const [allocWorkerForm, setAllocWorkerForm] = useState({
    workerId: '',
    projectId: '',
    fromDate: new Date().toISOString().slice(0, 10),
    toDate: '',
    assignedTask: '',
  });

  const loadAll = async () => {
    const [pRes, mRes, eRes, wRes, tRes] = await Promise.allSettled([
      api.get('/projects'),
      api.get('/pool/materials'),
      api.get('/pool/equipment'),
      api.get('/pool/workers'),
      api.get('/pool/transactions'),
    ]);

    const projs: ProjectOption[] = pRes.status === 'fulfilled' ? pRes.value.data?.data || [] : [];
    setProjects(projs);

    const mats: PoolMaterialRow[] = mRes.status === 'fulfilled' ? mRes.value.data?.data || [] : [];
    setMaterials(mats);

    if (eRes.status === 'fulfilled') {
      const eqList: PoolEquipmentRow[] = eRes.value.data?.data || [];
      setEquipment(eqList);
      if (eRes.value.data?.summary) setEqSummary(eRes.value.data.summary);
      if (eqList.length > 0 && !allocEqForm.equipmentId) {
        setAllocEqForm((f) => ({ ...f, equipmentId: eqList[0].id }));
      }
    }

    if (wRes.status === 'fulfilled') {
      const wList: PoolWorkerRow[] = wRes.value.data?.data || [];
      setWorkers(wList);
      if (wList.length > 0 && !allocWorkerForm.workerId) {
        setAllocWorkerForm((f) => ({ ...f, workerId: wList[0].id }));
      }
    }

    if (tRes.status === 'fulfilled') {
      setLedger(tRes.value.data?.data || []);
    }

    if (projs.length > 0) {
      if (!allocMatForm.projectId) setAllocMatForm((f) => ({ ...f, projectId: projs[0].id }));
      if (!allocEqForm.projectId) setAllocEqForm((f) => ({ ...f, projectId: projs[0].id }));
      if (!allocWorkerForm.projectId) setAllocWorkerForm((f) => ({ ...f, projectId: projs[0].id }));
    }
    if (mats.length > 0) {
      if (!receiptForm.materialId) setReceiptForm((f) => ({ ...f, materialId: mats[0].id }));
      if (!allocMatForm.materialId) setAllocMatForm((f) => ({ ...f, materialId: mats[0].id }));
    }
  };

  useEffect(() => {
    loadAll().catch(() => setError('Failed to load Company Pool data.'));
  }, []);

  const handleReceivePool = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      await api.post('/pool/materials/receipt', {
        materialId: receiptForm.materialId,
        quantity: Number(receiptForm.quantity),
        unitRate: receiptForm.unitRate ? Number(receiptForm.unitRate) : undefined,
        remarks: receiptForm.remarks || null,
      });
      setSuccess('Purchase stock received into Company Pool.');
      setReceiptForm((f) => ({ ...f, quantity: '', remarks: '' }));
      await loadAll();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Pool receipt failed.');
    }
  };

  const handleAllocateMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      await api.post('/pool/materials/allocate', {
        materialId: allocMatForm.materialId,
        projectId: allocMatForm.projectId,
        quantity: Number(allocMatForm.quantity),
        remarks: allocMatForm.remarks || null,
      });
      setSuccess('Material allocated from Company Pool to Project.');
      setAllocMatForm((f) => ({ ...f, quantity: '', remarks: '' }));
      await loadAll();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Material allocation failed.');
    }
  };

  const handleCreateEquipment = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      await api.post('/pool/equipment', {
        ...eqForm,
        hourlyRate: Number(eqForm.hourlyRate) || 0,
      });
      setSuccess('Company equipment added to central fleet.');
      setEqForm({ assetCode: '', name: '', capacity: '16 Cum', ownership: 'OWNED', hourlyRate: '1800' });
      await loadAll();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to register asset.');
    }
  };

  const handleAllocateEquipment = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      await api.post(`/pool/equipment/${allocEqForm.equipmentId}/allocate`, {
        projectId: allocEqForm.projectId,
        assignedFrom: allocEqForm.assignedFrom,
        assignedTo: allocEqForm.assignedTo || null,
        operatorName: allocEqForm.operatorName || null,
      });
      setSuccess('Equipment allocated cleanly to project.');
      setAllocEqForm((f) => ({ ...f, operatorName: '' }));
      await loadAll();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Allocation blocked.');
    }
  };

  const handleToggleEquipmentStatus = async (equipmentId: string, nextStatus: 'ACTIVE' | 'MAINTENANCE') => {
    setError('');
    setSuccess('');
    try {
      await api.patch(`/pool/equipment/${equipmentId}/status`, { status: nextStatus });
      setSuccess(
        nextStatus === 'MAINTENANCE'
          ? 'Equipment moved to MAINTENANCE and released from active project allocation.'
          : 'Equipment marked ACTIVE and ready in Company Pool.'
      );
      await loadAll();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Status update failed.');
    }
  };

  const handleCreateWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      await api.post('/pool/workers', {
        ...workerForm,
        dailyWageRate: Number(workerForm.dailyWageRate) || 0,
      });
      setSuccess('Worker added to Company Manpower Pool.');
      setWorkerForm({ employeeCode: '', name: '', skill: 'Mason', dailyWageRate: '950', phone: '' });
      await loadAll();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to add worker.');
    }
  };

  const handleAllocateWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      await api.post(`/pool/workers/${allocWorkerForm.workerId}/allocate`, {
        projectId: allocWorkerForm.projectId,
        fromDate: allocWorkerForm.fromDate,
        toDate: allocWorkerForm.toDate || null,
        assignedTask: allocWorkerForm.assignedTask || null,
      });
      setSuccess('Worker assigned to project.');
      setAllocWorkerForm((f) => ({ ...f, assignedTask: '' }));
      await loadAll();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Worker assignment failed.');
    }
  };

  const handleReleaseWorker = async (workerId: string) => {
    setError('');
    setSuccess('');
    try {
      await api.post(`/pool/workers/${workerId}/release`);
      setSuccess('Worker released back to Company Manpower Pool.');
      await loadAll();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to release worker.');
    }
  };

  const handleReverseTransaction = async (txId: string) => {
    setError('');
    setSuccess('');
    try {
      await api.post(`/pool/transactions/${txId}/reverse`);
      setSuccess('Ledger transaction undone via compensating REVERSAL entry.');
      await loadAll();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Reversal failed.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('pool.title')}</h1>
          <p className="text-sm text-slate-600 mt-0.5">{t('pool.subtitle')}</p>
        </div>
        {(can('master:read') || can('inventory:read')) && (
          <Link
            to="/masters"
            className="min-h-[44px] inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs sm:text-sm font-semibold text-slate-800"
          >
            <Database className="w-4 h-4 text-amber-600" aria-hidden="true" />
            <span>{t('nav.masterData')}</span>
          </Link>
        )}
      </div>

      {financialRedacted && (
        <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-300 text-xs font-semibold text-amber-900">
          <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('inventory.redactedNotice')}</span>
        </div>
      )}

      {/* Fleet Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-3.5">
          <div className="text-xs font-semibold text-slate-500 uppercase">Total Assets</div>
          <div className="text-xl font-bold text-slate-900 mt-0.5">{eqSummary.totalCount}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3.5">
          <div className="text-xs font-semibold text-slate-500 uppercase">Allocated</div>
          <div className="text-xl font-bold text-amber-700 mt-0.5">{eqSummary.allocatedCount}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3.5">
          <div className="text-xs font-semibold text-slate-500 uppercase">Available Pool</div>
          <div className="text-xl font-bold text-emerald-700 mt-0.5">{eqSummary.availableCount}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3.5">
          <div className="text-xs font-semibold text-slate-500 uppercase">Maintenance</div>
          <div className="text-xl font-bold text-red-700 mt-0.5">{eqSummary.maintenanceCount}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3.5">
          <div className="text-xs font-semibold text-slate-500 uppercase">Workers</div>
          <div className="text-xl font-bold text-slate-900 mt-0.5">{workers.length}</div>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setTab('dashboard')}
          className={`min-h-[44px] inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold ${tab === 'dashboard' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-800'}`}
        >
          <LayoutDashboard className="w-4 h-4" aria-hidden="true" />
          <span>{t('inventory.dashboardTab')}</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('materials')}
          className={`min-h-[44px] inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold ${tab === 'materials' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-800'}`}
        >
          <Boxes className="w-4 h-4" aria-hidden="true" />
          <span>{t('pool.materialsTab')}</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('materials-in')}
          className={`min-h-[44px] inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold ${tab === 'materials-in' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-800'}`}
        >
          <PackageCheck className="w-4 h-4" aria-hidden="true" />
          <span>{t('pool.materialsInTab')}</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('transfers')}
          className={`min-h-[44px] inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold ${tab === 'transfers' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-800'}`}
        >
          <ArrowRightLeft className="w-4 h-4" aria-hidden="true" />
          <span>{t('pool.transfersTab')}</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('fleet')}
          className={`min-h-[44px] inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold ${tab === 'fleet' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-800'}`}
        >
          <Truck className="w-4 h-4" aria-hidden="true" />
          <span>{t('pool.fleetTab')}</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('workers')}
          className={`min-h-[44px] inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold ${tab === 'workers' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-800'}`}
        >
          <Users className="w-4 h-4" aria-hidden="true" />
          <span>{t('pool.workersTab')}</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('ledger')}
          className={`min-h-[44px] inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold ${tab === 'ledger' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-800'}`}
        >
          <RotateCcw className="w-4 h-4" aria-hidden="true" />
          <span>{t('pool.ledgerTab')}</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('reports')}
          className={`min-h-[44px] inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold ${tab === 'reports' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-800'}`}
        >
          <BarChart3 className="w-4 h-4" aria-hidden="true" />
          <span>{t('pool.reportsTab')}</span>
        </button>
      </div>

      {error && <FormAlert type="error" message={error} />}
      {success && <FormAlert type="success" message={success} />}

      {tab === 'dashboard' && <InventoryDashboardPanel />}
      {tab === 'materials-in' && <MaterialsInPanel onPosted={loadAll} />}
      {tab === 'transfers' && <PoolTransfersPanel materials={materials} projects={projects} onCompleted={loadAll} />}
      {tab === 'reports' && <InventoryReportsPanel />}

      {tab === 'materials' && (
        <div className="space-y-6">
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-700">
                    <th className="p-3">Code</th>
                    <th className="p-3">Material</th>
                    <th className="p-3 text-right">Company Purchased</th>
                    <th className="p-3 text-right">Allocated Out</th>
                    <th className="p-3 text-right">Returned</th>
                    <th className="p-3 text-right">Company Remaining</th>
                    <th className="p-3">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {materials.map((m) => (
                    <tr key={m.id} className="border-b border-slate-100">
                      <td className="p-3 font-mono text-xs font-bold">{m.code}</td>
                      <td className="p-3 font-semibold text-slate-900">
                        {i18n.language === 'ta' && m.nameTa ? m.nameTa : m.name}
                        <div className="text-xs text-slate-500 font-normal">{m.category}</div>
                      </td>
                      <td className="p-3 text-right font-mono">{m.companyPurchasedQty} {m.unit}</td>
                      <td className="p-3 text-right font-mono text-amber-800">{m.totalAllocatedOutQty}</td>
                      <td className="p-3 text-right font-mono text-emerald-700">{m.returnedToCompanyQty}</td>
                      <td className="p-3 text-right font-mono font-bold text-slate-900">{m.companyRemainingQty} {m.unit}</td>
                      <td className="p-3">
                        <StatusBadge label={m.lowStock ? 'LOW STOCK' : 'AVAILABLE'} tone={m.lowStock ? 'red' : 'emerald'} />
                      </td>
                    </tr>
                  ))}
                  {materials.length === 0 && (
                    <tr>
                      <td colSpan={7} className="p-6 text-center text-slate-500">No company pool materials registered yet.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {can('inventory:req_po') && (
              <form onSubmit={handleAllocateMaterial} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <ArrowRightLeft className="w-4 h-4 text-amber-600" aria-hidden="true" />
                  <span>Allocate Material to Project</span>
                </h2>
                <div className="grid grid-cols-2 gap-3">
                  <SearchableSelect
                    id="pool-alloc-mat"
                    label="Pool Material"
                    placeholder="Search pool material..."
                    value={allocMatForm.materialId}
                    onChange={(val) => setAllocMatForm({ ...allocMatForm, materialId: val })}
                    options={materials.map((m) => ({
                      value: m.id,
                      code: m.code,
                      label: m.name,
                      subtitle: `Rem: ${m.companyRemainingQty} ${m.unit}`,
                    }))}
                  />
                  <div>
                    <label htmlFor="pool-alloc-proj" className="block text-xs font-semibold text-slate-700 mb-1">Target Project</label>
                    <select id="pool-alloc-proj" value={allocMatForm.projectId} onChange={(e) => setAllocMatForm({ ...allocMatForm, projectId: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm">
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>{p.code} — {p.name}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="pool-alloc-qty" className="block text-xs font-semibold text-slate-700 mb-1">Quantity *</label>
                    <input id="pool-alloc-qty" type="number" step="0.001" required value={allocMatForm.quantity} onChange={(e) => setAllocMatForm({ ...allocMatForm, quantity: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="pool-alloc-rem" className="block text-xs font-semibold text-slate-700 mb-1">Challan / Remarks</label>
                    <input id="pool-alloc-rem" value={allocMatForm.remarks} onChange={(e) => setAllocMatForm({ ...allocMatForm, remarks: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                  </div>
                </div>
                <button type="submit" className="px-4 py-2.5 rounded-lg bg-amber-600 text-white text-sm font-bold">Allocate to Site</button>
              </form>
            )}

            {can('inventory:grn_issue') && (
              <form onSubmit={handleReceivePool} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" aria-hidden="true" />
                  <span>Company Warehouse Purchase Receipt</span>
                </h2>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="pool-rec-mat" className="block text-xs font-semibold text-slate-700 mb-1">Material</label>
                    <select id="pool-rec-mat" value={receiptForm.materialId} onChange={(e) => setReceiptForm({ ...receiptForm, materialId: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm">
                      {materials.map((m) => <option key={m.id} value={m.id}>{m.code}</option>)}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="pool-rec-qty" className="block text-xs font-semibold text-slate-700 mb-1">Qty *</label>
                    <input id="pool-rec-qty" type="number" step="0.001" required value={receiptForm.quantity} onChange={(e) => setReceiptForm({ ...receiptForm, quantity: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="pool-rec-rate" className="block text-xs font-semibold text-slate-700 mb-1">Unit Rate (₹)</label>
                    <input id="pool-rec-rate" type="number" step="0.01" value={receiptForm.unitRate} onChange={(e) => setReceiptForm({ ...receiptForm, unitRate: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                  </div>
                </div>
                <div>
                  <label htmlFor="pool-rec-rem" className="block text-xs font-semibold text-slate-700 mb-1">Supplier Invoice Ref</label>
                  <input id="pool-rec-rem" value={receiptForm.remarks} onChange={(e) => setReceiptForm({ ...receiptForm, remarks: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                </div>
                <button type="submit" className="px-4 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-bold">Receive Into Company Pool</button>
              </form>
            )}
          </div>

          {can('inventory:req_po') && (
            <div className="bg-slate-50 rounded-xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs sm:text-sm text-slate-700">
                <span className="font-bold text-slate-900">Need a new Material, Supplier, Unit, GST Slab, or Warehouse?</span>{' '}
                Register reusable items once in Global Master Data so they sync across all projects.
              </div>
              <Link
                to="/masters"
                className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs sm:text-sm font-bold"
              >
                <Database className="w-4 h-4" aria-hidden="true" />
                <span>Open {t('nav.masterData')}</span>
              </Link>
            </div>
          )}
        </div>
      )}

      {tab === 'fleet' && (
        <div className="space-y-6">
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-700">
                    <th className="p-3">Asset Code</th>
                    <th className="p-3">Equipment / Lorry</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Active Project Allocation</th>
                    <th className="p-3">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {equipment.map((eq) => (
                    <tr key={eq.id} className="border-b border-slate-100">
                      <td className="p-3 font-mono text-xs font-bold">{eq.assetCode}</td>
                      <td className="p-3">
                        <div className="font-semibold text-slate-900">{eq.name}</div>
                        <div className="text-xs text-slate-500">
                          {eq.capacity || eq.ownership} · {financialRedacted || eq.hourlyRate === null ? 'Rate REDACTED' : `₹${eq.hourlyRate}/hr`}
                        </div>
                      </td>
                      <td className="p-3">
                        <StatusBadge
                          label={eq.status}
                          tone={eq.status === 'MAINTENANCE' ? 'red' : eq.activeAllocation ? 'amber' : 'emerald'}
                        />
                      </td>
                      <td className="p-3 text-xs">
                        {eq.activeAllocation?.project ? (
                          <span className="font-semibold text-slate-800">
                            {eq.activeAllocation.project.code} — {eq.activeAllocation.project.name}
                          </span>
                        ) : (
                          <span className="text-slate-500">Unassigned (Company Pool)</span>
                        )}
                      </td>
                      <td className="p-3">
                        {can('fleet:manage') && (
                          <button
                            type="button"
                            onClick={() =>
                              handleToggleEquipmentStatus(
                                eq.id,
                                eq.status === 'MAINTENANCE' ? 'ACTIVE' : 'MAINTENANCE'
                              )
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800"
                          >
                            <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{eq.status === 'MAINTENANCE' ? 'Mark Active' : 'Set Maintenance'}</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {equipment.length === 0 && (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-slate-500">No fleet assets in Company Pool yet.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {can('fleet:manage') && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <form onSubmit={handleAllocateEquipment} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
                <h2 className="text-base font-bold text-slate-900">Allocate Fleet Asset to Project</h2>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="eq-alloc-id" className="block text-xs font-semibold text-slate-700 mb-1">Asset</label>
                    <select id="eq-alloc-id" value={allocEqForm.equipmentId} onChange={(e) => setAllocEqForm({ ...allocEqForm, equipmentId: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm">
                      {equipment.map((eq) => <option key={eq.id} value={eq.id}>{eq.assetCode} — {eq.name} ({eq.status})</option>)}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="eq-alloc-proj" className="block text-xs font-semibold text-slate-700 mb-1">Target Project</label>
                    <select id="eq-alloc-proj" value={allocEqForm.projectId} onChange={(e) => setAllocEqForm({ ...allocEqForm, projectId: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm">
                      {projects.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="eq-alloc-from" className="block text-xs font-semibold text-slate-700 mb-1">From *</label>
                    <input id="eq-alloc-from" type="date" required value={allocEqForm.assignedFrom} onChange={(e) => setAllocEqForm({ ...allocEqForm, assignedFrom: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="eq-alloc-to" className="block text-xs font-semibold text-slate-700 mb-1">To</label>
                    <input id="eq-alloc-to" type="date" value={allocEqForm.assignedTo} onChange={(e) => setAllocEqForm({ ...allocEqForm, assignedTo: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="eq-alloc-op" className="block text-xs font-semibold text-slate-700 mb-1">Driver / Operator</label>
                    <input id="eq-alloc-op" value={allocEqForm.operatorName} onChange={(e) => setAllocEqForm({ ...allocEqForm, operatorName: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                  </div>
                </div>
                <button type="submit" className="px-4 py-2.5 rounded-lg bg-amber-600 text-white text-sm font-bold">Allocate Asset</button>
              </form>

              <form onSubmit={handleCreateEquipment} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
                <h2 className="text-base font-bold text-slate-900">Add Lorry / Machinery to Company Pool</h2>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="eq-new-code" className="block text-xs font-semibold text-slate-700 mb-1">Asset Code *</label>
                    <input id="eq-new-code" required value={eqForm.assetCode} onChange={(e) => setEqForm({ ...eqForm, assetCode: e.target.value })} placeholder="LOR-001" className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="eq-new-name" className="block text-xs font-semibold text-slate-700 mb-1">Name *</label>
                    <input id="eq-new-name" required value={eqForm.name} onChange={(e) => setEqForm({ ...eqForm, name: e.target.value })} placeholder="Tipper Lorry" className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="eq-new-cap" className="block text-xs font-semibold text-slate-700 mb-1">Capacity</label>
                    <input id="eq-new-cap" value={eqForm.capacity} onChange={(e) => setEqForm({ ...eqForm, capacity: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="eq-new-own" className="block text-xs font-semibold text-slate-700 mb-1">Ownership</label>
                    <select id="eq-new-own" value={eqForm.ownership} onChange={(e) => setEqForm({ ...eqForm, ownership: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm">
                      <option value="OWNED">OWNED</option>
                      <option value="RENTED">RENTED</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="eq-new-rate" className="block text-xs font-semibold text-slate-700 mb-1">Hourly Rate (₹)</label>
                    <input id="eq-new-rate" type="number" value={eqForm.hourlyRate} onChange={(e) => setEqForm({ ...eqForm, hourlyRate: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                  </div>
                </div>
                <button type="submit" className="px-4 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-bold">Register Pool Asset</button>
              </form>
            </div>
          )}

          {can('fleet:manage') && (
            <PoolMachineryActionsPanel equipment={equipment} onCompleted={loadAll} />
          )}
        </div>
      )}

      {tab === 'workers' && (
        <div className="space-y-6">
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-700">
                    <th className="p-3">Emp Code</th>
                    <th className="p-3">Name</th>
                    <th className="p-3">Skill Trade</th>
                    <th className="p-3 text-right">Daily Wage</th>
                    <th className="p-3">Assigned Project</th>
                  </tr>
                </thead>
                <tbody>
                  {workers.map((w) => (
                    <tr key={w.id} className="border-b border-slate-100">
                      <td className="p-3 font-mono text-xs font-bold">{w.employeeCode}</td>
                      <td className="p-3 font-semibold text-slate-900">{w.name}</td>
                      <td className="p-3">{w.skill}</td>
                      <td className="p-3 text-right font-mono">₹{Number(w.dailyWageRate).toLocaleString('en-IN')}</td>
                      <td className="p-3 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          {w.allocations?.[0]?.project ? (
                            <>
                              <StatusBadge label={`${w.allocations[0].project.code} (${w.allocations[0].assignedTask || 'Active'})`} tone="amber" />
                              {can('manpower:log') && (
                                <button
                                  type="button"
                                  onClick={() => handleReleaseWorker(w.id)}
                                  className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800"
                                >
                                  Release
                                </button>
                              )}
                            </>
                          ) : (
                            <StatusBadge label={w.status} tone="emerald" />
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {workers.length === 0 && (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-slate-500">No workers added to company pool yet.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {can('manpower:log') && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <form onSubmit={handleAllocateWorker} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
                <h2 className="text-base font-bold text-slate-900">Assign Worker to Project</h2>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="w-alloc-id" className="block text-xs font-semibold text-slate-700 mb-1">Worker</label>
                    <select id="w-alloc-id" value={allocWorkerForm.workerId} onChange={(e) => setAllocWorkerForm({ ...allocWorkerForm, workerId: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm">
                      {workers.map((w) => <option key={w.id} value={w.id}>{w.employeeCode} — {w.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="w-alloc-proj" className="block text-xs font-semibold text-slate-700 mb-1">Project</label>
                    <select id="w-alloc-proj" value={allocWorkerForm.projectId} onChange={(e) => setAllocWorkerForm({ ...allocWorkerForm, projectId: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm">
                      {projects.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="w-alloc-from" className="block text-xs font-semibold text-slate-700 mb-1">From *</label>
                    <input id="w-alloc-from" type="date" required value={allocWorkerForm.fromDate} onChange={(e) => setAllocWorkerForm({ ...allocWorkerForm, fromDate: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="w-alloc-to" className="block text-xs font-semibold text-slate-700 mb-1">To</label>
                    <input id="w-alloc-to" type="date" value={allocWorkerForm.toDate} onChange={(e) => setAllocWorkerForm({ ...allocWorkerForm, toDate: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="w-alloc-task" className="block text-xs font-semibold text-slate-700 mb-1">Task / Trade</label>
                    <input id="w-alloc-task" value={allocWorkerForm.assignedTask} onChange={(e) => setAllocWorkerForm({ ...allocWorkerForm, assignedTask: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                  </div>
                </div>
                <button type="submit" className="px-4 py-2.5 rounded-lg bg-amber-600 text-white text-sm font-bold">Allocate Worker</button>
              </form>

              <form onSubmit={handleCreateWorker} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
                <h2 className="text-base font-bold text-slate-900">Register Company Worker</h2>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="w-code" className="block text-xs font-semibold text-slate-700 mb-1">Emp Code *</label>
                    <input id="w-code" required value={workerForm.employeeCode} onChange={(e) => setWorkerForm({ ...workerForm, employeeCode: e.target.value })} placeholder="WRK-01" className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="w-name" className="block text-xs font-semibold text-slate-700 mb-1">Full Name *</label>
                    <input id="w-name" required value={workerForm.name} onChange={(e) => setWorkerForm({ ...workerForm, name: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="w-skill" className="block text-xs font-semibold text-slate-700 mb-1">Skill *</label>
                    <input id="w-skill" required value={workerForm.skill} onChange={(e) => setWorkerForm({ ...workerForm, skill: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="w-wage" className="block text-xs font-semibold text-slate-700 mb-1">Daily Wage (₹)</label>
                    <input id="w-wage" type="number" value={workerForm.dailyWageRate} onChange={(e) => setWorkerForm({ ...workerForm, dailyWageRate: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="w-phone" className="block text-xs font-semibold text-slate-700 mb-1">Phone</label>
                    <input id="w-phone" value={workerForm.phone} onChange={(e) => setWorkerForm({ ...workerForm, phone: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                  </div>
                </div>
                <button type="submit" className="px-4 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-bold">Add Worker</button>
              </form>
            </div>
          )}
        </div>
      )}

      {tab === 'ledger' && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="p-4 border-b border-slate-200 font-bold text-slate-900">
            Global Stock Movements & Reversals (Undo)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-700">
                  <th className="p-3">Time</th>
                  <th className="p-3">Project</th>
                  <th className="p-3">Material</th>
                  <th className="p-3">Movement</th>
                  <th className="p-3 text-right">Delta</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Action</th>
                </tr>
              </thead>
              <tbody>
                {ledger.map((row) => (
                  <tr key={row.id} className="border-b border-slate-100">
                    <td className="p-3 text-xs">{String(row.occurredAt).slice(0, 10)}</td>
                    <td className="p-3 text-xs font-semibold">{row.project ? row.project.code : 'COMPANY POOL'}</td>
                    <td className="p-3">{row.material.code} — {row.material.name}</td>
                    <td className="p-3"><StatusBadge label={row.movementType} /></td>
                    <td className={`p-3 text-right font-mono font-bold ${Number(row.quantityDelta) >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                      {Number(row.quantityDelta) > 0 ? `+${row.quantityDelta}` : row.quantityDelta}
                    </td>
                    <td className="p-3">
                      {row.isReversed ? (
                        <StatusBadge label={t('inventory.reversed')} tone="slate" />
                      ) : row.movementType === 'REVERSAL' ? (
                        <StatusBadge label="COMPENSATING" tone="blue" />
                      ) : (
                        <StatusBadge label="POSTED" tone="emerald" />
                      )}
                    </td>
                    <td className="p-3">
                      {can('inventory:grn_issue') && !row.isReversed && row.movementType !== 'REVERSAL' && (
                        <button
                          type="button"
                          onClick={() => handleReverseTransaction(row.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-300 bg-red-50 hover:bg-red-100 text-red-900 text-xs font-semibold"
                        >
                          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{t('inventory.undo')}</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
