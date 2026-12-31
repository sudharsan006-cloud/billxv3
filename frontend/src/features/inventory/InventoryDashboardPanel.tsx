import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ArrowDownLeft, ArrowRightLeft, ArrowUpRight, Filter, Lock, Package, Truck } from 'lucide-react';
import { api } from '../../api/client';
import { FormAlert, StatusBadge } from '../../components/StatusBadge';
import { SearchableSelect } from '../../components/SearchableSelect';

interface DashboardData {
  kpis: {
    totalMaterialItems: number;
    totalMaterialStockQty: number;
    totalAllocatedStockQty?: number;
    totalMaterialStockValue: number | null;
    totalMachineryAssets: number;
    availableMachinery: number;
    allocatedMachinery: number;
    maintenanceMachinery: number;
    lowStockAlertsCount: number;
    pendingRequisitionsCount: number;
    pendingPurchaseOrdersCount?: number;
    pendingGrnsCount?: number;
  };
  lowStockAlerts: Array<{
    materialId: string;
    code: string;
    name: string;
    unit: string;
    projectCode: string;
    remainingQty: number;
    reorderLevel: number;
  }>;
  pendingRequisitions: Array<{
    id: string;
    reqNumber: string;
    status: string;
    project?: { code: string; name: string };
    items: Array<{ id: string; quantity: string | number; material: { code: string; name: string; unit: string } }>;
  }>;
  recentInTransactions: LedgerTx[];
  recentOutTransactions: LedgerTx[];
  recentReturns: LedgerTx[];
  recentTransfers: LedgerTx[];
}

interface LedgerTx {
  id: string;
  movementType: string;
  quantityDelta: number;
  unitRate: number | null;
  totalCost: number | null;
  occurredAt: string;
  remarks: string | null;
  material: { code: string; name: string; unit: string };
  project?: { code: string; name: string } | null;
  warehouse?: { code: string; name: string } | null;
}

interface WarehouseOpt {
  id: string;
  code: string;
  name: string;
}

interface MaterialOpt {
  id: string;
  code: string;
  name: string;
}

interface ProjectOpt {
  id: string;
  code: string;
  name: string;
}

export function InventoryDashboardPanel({ fixedProjectId }: { fixedProjectId?: string }) {
  const { t } = useTranslation();
  const [data, setData] = useState<DashboardData | null>(null);
  const [redacted, setRedacted] = useState(false);
  const [warehouses, setWarehouses] = useState<WarehouseOpt[]>([]);
  const [materials, setMaterials] = useState<MaterialOpt[]>([]);
  const [categories, setCategories] = useState<Array<{ id: string; name: string }>>([]);
  const [projects, setProjects] = useState<ProjectOpt[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const [filters, setFilters] = useState({
    projectId: fixedProjectId || '',
    warehouseId: '',
    materialId: '',
    category: '',
    movementType: '',
    status: '',
    fromDate: '',
    toDate: '',
  });

  useEffect(() => {
    setFilters((f) => ({ ...f, projectId: fixedProjectId || '' }));
  }, [fixedProjectId]);

  useEffect(() => {
    Promise.allSettled([
      api.get('/inventory/masters/warehouses'),
      api.get('/inventory/masters/materials', { params: { limit: 100, ...(fixedProjectId ? { projectId: fixedProjectId } : {}) } }),
      fixedProjectId ? Promise.resolve({ data: { data: [] } }) : api.get('/projects'),
      api.get('/inventory/masters/categories'),
    ]).then(([wRes, mRes, pRes, cRes]) => {
      if (wRes.status === 'fulfilled') setWarehouses(wRes.value.data?.data || []);
      if (mRes.status === 'fulfilled') setMaterials(mRes.value.data?.data || []);
      if (pRes.status === 'fulfilled') setProjects(pRes.value.data?.data || []);
      if (cRes.status === 'fulfilled') setCategories(cRes.value.data?.data || []);
    });
  }, [fixedProjectId]);

  const loadDashboard = async () => {
    setLoading(true);
    setError('');
    try {
      const params: Record<string, string> = {};
      if (filters.projectId) params.projectId = filters.projectId;
      if (filters.warehouseId) params.warehouseId = filters.warehouseId;
      if (filters.materialId) params.materialId = filters.materialId;
      if (filters.category) params.category = filters.category;
      if (filters.movementType) params.movementType = filters.movementType;
      if (filters.status) params.status = filters.status;
      if (filters.fromDate) params.fromDate = filters.fromDate;
      if (filters.toDate) params.toDate = filters.toDate;
      const res = await api.get('/inventory/reports/dashboard', { params });
      setData(res.data?.data || null);
      setRedacted(Boolean(res.data?.financialRedacted));
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to load inventory dashboard.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
  }, [filters.projectId, filters.warehouseId, filters.materialId, filters.category, filters.movementType, filters.status, filters.fromDate, filters.toDate]);

  return (
    <div className="space-y-6">
      {redacted && (
        <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-300 text-xs font-semibold text-amber-900">
          <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('inventory.redactedNotice')}</span>
        </div>
      )}

      {error && <FormAlert type="error" message={error} />}

      {/* Filter Bar */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
        <div className="text-xs font-bold uppercase text-slate-600 flex items-center gap-1.5">
          <Filter className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
          <span>Dashboard Filters</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3">
          {!fixedProjectId && (
            <div>
              <label htmlFor="dash-proj" className="block text-xs font-semibold text-slate-700 mb-1">Project</label>
              <select
                id="dash-proj"
                value={filters.projectId}
                onChange={(e) => setFilters((f) => ({ ...f, projectId: e.target.value }))}
                className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs"
              >
                <option value="">All Accessible Projects & Pool</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>{p.code} — {p.name}</option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label htmlFor="dash-wh" className="block text-xs font-semibold text-slate-700 mb-1">Warehouse</label>
            <select
              id="dash-wh"
              value={filters.warehouseId}
              onChange={(e) => setFilters((f) => ({ ...f, warehouseId: e.target.value }))}
              className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs"
            >
              <option value="">All Locations</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
              ))}
            </select>
          </div>
          <SearchableSelect
            label="Material"
            placeholder="All materials..."
            value={filters.materialId}
            onChange={(val) => setFilters((f) => ({ ...f, materialId: val }))}
            options={materials.map((m) => ({ value: m.id, code: m.code, label: m.name }))}
          />
          <div>
            <label htmlFor="dash-cat" className="block text-xs font-semibold text-slate-700 mb-1">Category</label>
            <select
              id="dash-cat"
              value={filters.category}
              onChange={(e) => setFilters((f) => ({ ...f, category: e.target.value }))}
              className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs"
            >
              <option value="">All Categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.name}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="dash-type" className="block text-xs font-semibold text-slate-700 mb-1">Transaction Type</label>
            <select
              id="dash-type"
              value={filters.movementType}
              onChange={(e) => setFilters((f) => ({ ...f, movementType: e.target.value }))}
              className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs"
            >
              <option value="">All Types</option>
              <option value="OPENING">Opening</option>
              <option value="GRN_RECEIPT">GRN Receipt</option>
              <option value="ALLOCATE">Allocate to Project</option>
              <option value="SITE_RECEIPT">Site Receipt</option>
              <option value="SITE_ISSUE">Site Consumption</option>
              <option value="TRANSFER">Transfer</option>
              <option value="RETURN">Return</option>
              <option value="WASTE">Waste</option>
            </select>
          </div>
          <div>
            <label htmlFor="dash-from" className="block text-xs font-semibold text-slate-700 mb-1">From Date</label>
            <input
              id="dash-from"
              type="date"
              value={filters.fromDate}
              onChange={(e) => setFilters((f) => ({ ...f, fromDate: e.target.value }))}
              className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs"
            />
          </div>
          <div>
            <label htmlFor="dash-to" className="block text-xs font-semibold text-slate-700 mb-1">To Date</label>
            <input
              id="dash-to"
              type="date"
              value={filters.toDate}
              onChange={(e) => setFilters((f) => ({ ...f, toDate: e.target.value }))}
              className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs"
            />
          </div>
        </div>
      </div>

      {/* KPI Strip */}
      {loading && !data ? (
        <div className="p-8 text-center text-sm text-slate-500">Loading real-time inventory metrics...</div>
      ) : data ? (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <div className="text-xs font-semibold text-slate-500 flex items-center gap-1">
                <Package className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
                <span>Material Items</span>
              </div>
              <div className="text-2xl font-bold text-slate-900 mt-1">{data.kpis.totalMaterialItems}</div>
              <div className="text-xs text-slate-500 mt-0.5">
                Avail: {data.kpis.totalMaterialStockQty.toLocaleString('en-IN')} · Alloc: {(data.kpis.totalAllocatedStockQty ?? 0).toLocaleString('en-IN')}
              </div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <div className="text-xs font-semibold text-slate-500">Total Stock Value</div>
              <div className="text-2xl font-bold text-slate-900 mt-1">
                {redacted ||
                data.kpis.totalMaterialStockValue === null ||
                data.kpis.totalMaterialStockValue === undefined ||
                Number.isNaN(Number(data.kpis.totalMaterialStockValue))
                  ? 'REDACTED'
                  : `₹${data.kpis.totalMaterialStockValue.toLocaleString('en-IN')}`}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">Excl. input GST</div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <div className="text-xs font-semibold text-slate-500 flex items-center gap-1">
                <Truck className="w-3.5 h-3.5 text-slate-700" aria-hidden="true" />
                <span>Machinery Assets</span>
              </div>
              <div className="text-2xl font-bold text-slate-900 mt-1">{data.kpis.totalMachineryAssets}</div>
              <div className="text-xs text-emerald-700 font-semibold mt-0.5">
                {data.kpis.availableMachinery} Avail · {data.kpis.allocatedMachinery} Alloc · {data.kpis.maintenanceMachinery} Maint
              </div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <div className="text-xs font-semibold text-slate-500 flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5 text-red-600" aria-hidden="true" />
                <span>Low Stock Alerts</span>
              </div>
              <div className={`text-2xl font-bold mt-1 ${data.kpis.lowStockAlertsCount > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                {data.kpis.lowStockAlertsCount}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">Below reorder threshold</div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <div className="text-xs font-semibold text-slate-500">Pending Procurement</div>
              <div className="text-2xl font-bold text-amber-700 mt-1">{data.kpis.pendingRequisitionsCount}</div>
              <div className="text-xs text-slate-500 mt-0.5">
                PRs · {data.kpis.pendingPurchaseOrdersCount ?? 0} POs · {data.kpis.pendingGrnsCount ?? 0} GRNs
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Low Stock & Pending Requisitions */}
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Low Stock Alerts</h3>
              {data.lowStockAlerts.length === 0 ? (
                <p className="text-xs text-slate-500">All tracked materials are above reorder levels.</p>
              ) : (
                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {data.lowStockAlerts.map((a) => (
                    <div key={`${a.materialId}-${a.projectCode}`} className="flex items-center justify-between p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs">
                      <div>
                        <span className="font-mono font-bold text-red-900 mr-1.5">{a.code}</span>
                        <span className="font-semibold">{a.name}</span>
                        <span className="text-slate-600 ml-2">({a.projectCode})</span>
                      </div>
                      <div className="font-bold text-red-800">
                        {a.remainingQty} / min {a.reorderLevel} {a.unit}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <h3 className="text-sm font-bold text-slate-900 pt-2 border-t border-slate-100">Pending Requisitions</h3>
              {data.pendingRequisitions.length === 0 ? (
                <p className="text-xs text-slate-500">No pending requisitions.</p>
              ) : (
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {data.pendingRequisitions.map((req) => (
                    <div key={req.id} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs flex justify-between gap-2">
                      <div>
                        <span className="font-mono font-bold">{req.reqNumber}</span>
                        {req.project && <span className="ml-2 text-slate-600">({req.project.code})</span>}
                        <div className="text-slate-600 mt-0.5">
                          {req.items.map((i) => `${i.material.code}: ${i.quantity} ${i.material.unit}`).join(', ')}
                        </div>
                      </div>
                      <StatusBadge label={req.status} tone="amber" />
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Recent IN / OUT / Returns / Transfers */}
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Recent Stock Activity</h3>
              <div className="space-y-2 max-h-[380px] overflow-y-auto">
                {[
                  ...data.recentInTransactions.slice(0, 5),
                  ...data.recentOutTransactions.slice(0, 5),
                  ...data.recentReturns.slice(0, 4),
                  ...data.recentTransfers.slice(0, 4),
                ]
                  .sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime())
                  .slice(0, 14)
                  .map((tx) => {
                    const isPositive = Number(tx.quantityDelta) >= 0;
                    const Icon = tx.movementType === 'TRANSFER' ? ArrowRightLeft : isPositive ? ArrowDownLeft : ArrowUpRight;
                    return (
                      <div key={tx.id} className="flex items-center justify-between p-2.5 rounded-lg border border-slate-100 hover:bg-slate-50 text-xs gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <Icon className={`w-4 h-4 shrink-0 ${isPositive ? 'text-emerald-700' : 'text-amber-700'}`} aria-hidden="true" />
                          <div className="min-w-0">
                            <div className="font-semibold truncate">
                              {tx.material.code} — {tx.material.name}
                            </div>
                            <div className="text-slate-500 truncate">
                              {String(tx.occurredAt).slice(0, 10)} · {tx.project?.code || tx.warehouse?.name || 'Central Pool'}
                              {tx.remarks ? ` · ${tx.remarks}` : ''}
                            </div>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className={`font-mono font-bold ${isPositive ? 'text-emerald-700' : 'text-red-700'}`}>
                            {isPositive ? `+${tx.quantityDelta}` : tx.quantityDelta} {tx.material.unit}
                          </div>
                          <StatusBadge label={tx.movementType} />
                        </div>
                      </div>
                    );
                  })}
                {data.recentInTransactions.length === 0 &&
                  data.recentOutTransactions.length === 0 &&
                  data.recentReturns.length === 0 &&
                  data.recentTransfers.length === 0 && (
                    <p className="text-xs text-slate-500 py-4 text-center">No transactions match current filters.</p>
                  )}
              </div>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
