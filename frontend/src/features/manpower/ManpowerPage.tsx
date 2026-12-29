import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Users, Wallet, Plus, AlertTriangle } from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { FormAlert, StatusBadge } from '../../components/StatusBadge';
import { SearchableSelect } from '../../components/SearchableSelect';

interface WorkerRoleRow {
  id: string;
  name: string;
  nameTa: string | null;
  dailyWageRate: string | number;
}

interface SupplierOpt {
  id: string;
  vendorCode?: string | null;
  name: string;
  supplierType?: string | null;
  manpowerCategory?: string | null;
  dailyRate?: number | string | null;
  gstNumber?: string | null;
}

interface MaterialOpt {
  id: string;
  code: string;
  name: string;
  unit: string;
}

interface ManpowerLogRow {
  id: string;
  logDate: string;
  workerCount: number;
  hoursWorked: string;
  overtimeHours: string;
  wageCost: string;
  workerRole: { name: string; nameTa: string | null };
  vendor?: { id: string; name: string } | null;
  boqItem?: { itemCode: string } | null;
}

interface ExpenseRow {
  id: string;
  expenseType: string;
  category: string;
  description: string | null;
  amount: string | number;
  expenseDate: string;
  invoiceNumber: string | null;
  paymentStatus: string;
  vendor?: { id: string; name: string } | null;
  boqItem?: { itemCode: string } | null;
}

interface ExpenseSummary {
  totalAmount: number;
  paidAmount: number;
  pendingDues: number;
  plannedBudget: number;
  budgetOverrun: number;
  isOverBudget: boolean;
  vendorDues: Array<{ vendorId: string; vendorName: string; pendingAmount: number }>;
}

export function ManpowerPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { t, i18n } = useTranslation();
  const { can } = useAuth();

  const [tab, setTab] = useState<'manpower' | 'expenses'>('manpower');
  const [roles, setRoles] = useState<WorkerRoleRow[]>([]);
  const [logs, setLogs] = useState<ManpowerLogRow[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRow[]>([]);
  const [summary, setSummary] = useState<ExpenseSummary | null>(null);
  const [boqItems, setBoqItems] = useState<Array<{ id: string; itemCode: string }>>([]);
  const [vendors, setVendors] = useState<SupplierOpt[]>([]);
  const [manpowerSuppliers, setManpowerSuppliers] = useState<SupplierOpt[]>([]);
  const [materials, setMaterials] = useState<MaterialOpt[]>([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [logForm, setLogForm] = useState({
    workerRoleId: '',
    vendorId: '',
    boqItemId: '',
    logDate: new Date().toISOString().slice(0, 10),
    workerCount: '5',
    hoursWorked: '8',
    overtimeHours: '0',
    notes: '',
  });

  const [roleForm, setRoleForm] = useState({
    name: '',
    nameTa: '',
    dailyWageRate: '850',
  });

  const [expForm, setExpForm] = useState({
    expenseType: 'LABOUR',
    category: 'Mason Labour Gang',
    vendorId: '',
    boqItemId: '',
    materialId: '',
    quantity: '',
    unit: '',
    amount: '',
    expenseDate: new Date().toISOString().slice(0, 10),
    invoiceNumber: '',
    paymentStatus: 'PENDING',
    description: '',
  });

  const loadAll = async () => {
    if (!projectId) return;
    const [rRes, lRes, eRes, bRes, vRes, mvRes, mRes] = await Promise.allSettled([
      api.get(`/manpower/projects/${projectId}/roles`),
      api.get(`/manpower/projects/${projectId}/logs`),
      api.get(`/expenses/projects/${projectId}`),
      api.get(`/boq/projects/${projectId}/items`),
      api.get(`/inventory/masters/vendors`, { params: { activeOnly: true, limit: 100 } }),
      api.get(`/manpower/projects/${projectId}/suppliers`),
      api.get(`/inventory/masters/materials`, { params: { projectId, activeOnly: true, limit: 100 } }),
    ]);

    const rList: WorkerRoleRow[] = rRes.status === 'fulfilled' ? rRes.value.data?.data || [] : [];
    setRoles(rList);
    setLogs(lRes.status === 'fulfilled' ? lRes.value.data?.data || [] : []);
    if (eRes.status === 'fulfilled') {
      setExpenses(eRes.value.data?.data || []);
      setSummary(eRes.value.data?.summary || null);
    }
    setBoqItems(bRes.status === 'fulfilled' ? bRes.value.data?.data || [] : []);

    let activeVendors: SupplierOpt[] = vRes.status === 'fulfilled' ? vRes.value.data?.data || [] : [];
    if (activeVendors.length === 0) {
      const legacyVen = await api.get(`/inventory/projects/${projectId}/vendors`).catch(() => ({ data: { data: [] } }));
      activeVendors = legacyVen.data?.data || [];
    }
    setVendors(activeVendors);
    const mpSups: SupplierOpt[] = mvRes.status === 'fulfilled' ? mvRes.value.data?.data || [] : [];
    setManpowerSuppliers(
      mpSups.length > 0
        ? mpSups
        : activeVendors.filter((v) => v.supplierType === 'MANPOWER_SUPPLIER' || v.supplierType === 'SUBCONTRACTOR')
    );
    setMaterials(mRes.status === 'fulfilled' ? mRes.value.data?.data || [] : []);

    if (rList.length > 0 && !logForm.workerRoleId) {
      setLogForm((f) => ({ ...f, workerRoleId: rList[0].id }));
    }
  };

  useEffect(() => {
    loadAll().catch(() => setError('Failed to load manpower and expenses.'));
  }, [projectId]);

  const handleLogManpower = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) return;
    setError('');
    setSuccess('');
    try {
      await api.post(`/manpower/projects/${projectId}/logs`, {
        ...logForm,
        vendorId: logForm.vendorId || null,
        boqItemId: logForm.boqItemId || null,
        workerCount: Number(logForm.workerCount),
        hoursWorked: Number(logForm.hoursWorked),
        overtimeHours: Number(logForm.overtimeHours) || 0,
      });
      setSuccess('Manpower attendance recorded.');
      await loadAll();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Manpower log failed.');
    }
  };

  const handleCreateRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) return;
    setError('');
    setSuccess('');
    try {
      await api.post(`/manpower/projects/${projectId}/roles`, {
        ...roleForm,
        dailyWageRate: Number(roleForm.dailyWageRate) || 0,
      });
      setSuccess('Worker trade role created.');
      setRoleForm({ name: '', nameTa: '', dailyWageRate: '850' });
      await loadAll();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Role creation failed.');
    }
  };

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) return;
    setError('');
    setSuccess('');
    try {
      await api.post(`/expenses/projects/${projectId}`, {
        expenseType: expForm.expenseType === 'LABOUR' ? 'MANPOWER' : expForm.expenseType,
        category: expForm.category,
        vendorId: expForm.vendorId || null,
        boqItemId: expForm.boqItemId || null,
        materialId: expForm.expenseType === 'MATERIAL' && expForm.materialId ? expForm.materialId : null,
        quantity: expForm.expenseType === 'MATERIAL' && expForm.quantity ? Number(expForm.quantity) : null,
        unit: expForm.expenseType === 'MATERIAL' && expForm.unit ? expForm.unit : null,
        amount: Number(expForm.amount),
        expenseDate: expForm.expenseDate,
        invoiceNumber: expForm.invoiceNumber || null,
        paymentStatus: expForm.paymentStatus,
        description: expForm.description || null,
      });
      setSuccess('Expense recorded.');
      setExpForm((f) => ({ ...f, amount: '', quantity: '', invoiceNumber: '', description: '' }));
      await loadAll();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Expense save failed.');
    }
  };

  const markPaid = async (expenseId: string) => {
    if (!projectId) return;
    await api.patch(`/expenses/projects/${projectId}/${expenseId}/payment`, { paymentStatus: 'PAID' });
    await loadAll();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('manpower.title')}</h1>
          <p className="text-sm text-slate-600">
            Trade attendance, overtime wages, direct site expenses & supplier dues
          </p>
        </div>
        {summary?.isOverBudget && (
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-red-100 text-red-900 text-xs font-bold">
            <AlertTriangle className="w-4 h-4" aria-hidden="true" />
            <span>Budget Overrun: ₹{summary.budgetOverrun.toLocaleString('en-IN')}</span>
          </div>
        )}
      </div>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setTab('manpower')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold ${tab === 'manpower' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300'}`}
        >
          Manpower Attendance
        </button>
        <button
          type="button"
          onClick={() => setTab('expenses')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold ${tab === 'expenses' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300'}`}
        >
          Direct Expenses & Supplier Dues
        </button>
      </div>

      {error && <FormAlert type="error" message={error} />}
      {success && <FormAlert type="success" message={success} />}

      {tab === 'manpower' && (
        <div className="space-y-6">
          {can('manpower:log') && (
            <form onSubmit={handleLogManpower} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Users className="w-4 h-4 text-amber-600" aria-hidden="true" />
                <span>Log Daily Crew Attendance</span>
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
                <div>
                  <label htmlFor="mp-role" className="block text-xs font-semibold text-slate-700 mb-1">Trade Role *</label>
                  <select id="mp-role" required value={logForm.workerRoleId} onChange={(e) => setLogForm({ ...logForm, workerRoleId: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm">
                    {roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {i18n.language === 'ta' && r.nameTa ? r.nameTa : r.name} (₹{r.dailyWageRate}/d)
                      </option>
                    ))}
                  </select>
                </div>
                <SearchableSelect
                  id="mp-sup"
                  label="Manpower Supplier"
                  placeholder="Direct / Company crew..."
                  value={logForm.vendorId}
                  onChange={(val) => setLogForm({ ...logForm, vendorId: val })}
                  options={manpowerSuppliers.map((s) => ({
                    value: s.id,
                    code: s.vendorCode || undefined,
                    label: s.name,
                    subtitle: [s.manpowerCategory, s.dailyRate ? `₹${s.dailyRate}/d` : ''].filter(Boolean).join(' · '),
                  }))}
                />
                <div>
                  <label htmlFor="mp-date" className="block text-xs font-semibold text-slate-700 mb-1">Date *</label>
                  <input id="mp-date" type="date" required value={logForm.logDate} onChange={(e) => setLogForm({ ...logForm, logDate: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                </div>
                <div>
                  <label htmlFor="mp-cnt" className="block text-xs font-semibold text-slate-700 mb-1">Workers *</label>
                  <input id="mp-cnt" type="number" min={1} required value={logForm.workerCount} onChange={(e) => setLogForm({ ...logForm, workerCount: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                </div>
                <div>
                  <label htmlFor="mp-hrs" className="block text-xs font-semibold text-slate-700 mb-1">Hours / Worker</label>
                  <input id="mp-hrs" type="number" step="0.5" value={logForm.hoursWorked} onChange={(e) => setLogForm({ ...logForm, hoursWorked: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                </div>
                <div>
                  <label htmlFor="mp-boq" className="block text-xs font-semibold text-slate-700 mb-1">BOQ Item</label>
                  <select id="mp-boq" value={logForm.boqItemId} onChange={(e) => setLogForm({ ...logForm, boqItemId: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm">
                    <option value="">General Crew</option>
                    {boqItems.map((b) => <option key={b.id} value={b.id}>{b.itemCode}</option>)}
                  </select>
                </div>
              </div>
              <button type="submit" disabled={roles.length === 0} className="min-h-[44px] px-4 py-2.5 rounded-lg bg-amber-600 text-white text-sm font-bold">
                Save Attendance Log
              </button>
            </form>
          )}

          {can('manpower:log') && (
            <form onSubmit={handleCreateRole} className="bg-white rounded-xl border border-slate-200 p-5 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <div>
                <label htmlFor="wr-name" className="block text-xs font-semibold text-slate-700 mb-1">Trade Name (EN) *</label>
                <input id="wr-name" required value={roleForm.name} onChange={(e) => setRoleForm({ ...roleForm, name: e.target.value })} placeholder="Mason" className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
              </div>
              <div>
                <label htmlFor="wr-ta" className="block text-xs font-semibold text-slate-700 mb-1">Trade Name (Tamil)</label>
                <input id="wr-ta" value={roleForm.nameTa} onChange={(e) => setRoleForm({ ...roleForm, nameTa: e.target.value })} placeholder="கொத்தனார்" className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
              </div>
              <div>
                <label htmlFor="wr-wage" className="block text-xs font-semibold text-slate-700 mb-1">Daily Wage (₹) *</label>
                <input id="wr-wage" type="number" required value={roleForm.dailyWageRate} onChange={(e) => setRoleForm({ ...roleForm, dailyWageRate: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
              </div>
              <button type="submit" className="inline-flex items-center justify-center gap-1 px-4 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-bold">
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>Add Role</span>
              </button>
            </form>
          )}

          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-700">
                    <th className="p-3">Date</th>
                    <th className="p-3">Trade</th>
                    <th className="p-3">Supplier / Crew</th>
                    <th className="p-3 text-right">Headcount</th>
                    <th className="p-3 text-right">Man-Hours</th>
                    <th className="p-3 text-right">Wage Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((l) => (
                    <tr key={l.id} className="border-b border-slate-100">
                      <td className="p-3 text-xs">{String(l.logDate).slice(0, 10)}</td>
                      <td className="p-3 font-medium">
                        {i18n.language === 'ta' && l.workerRole.nameTa ? l.workerRole.nameTa : l.workerRole.name}
                      </td>
                      <td className="p-3 text-xs text-slate-600">{l.vendor?.name || 'Direct Crew'}</td>
                      <td className="p-3 text-right">{l.workerCount}</td>
                      <td className="p-3 text-right font-mono">{(l.workerCount * Number(l.hoursWorked)).toFixed(1)} h</td>
                      <td className="p-3 text-right font-bold">₹{Number(l.wageCost).toLocaleString('en-IN')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'expenses' && (
        <div className="space-y-6">
          {summary && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div className="bg-white p-4 rounded-xl border border-slate-200">
                <div className="text-xs text-slate-500">Total Expenses</div>
                <div className="text-lg font-bold">₹{summary.totalAmount.toLocaleString('en-IN')}</div>
              </div>
              <div className="bg-white p-4 rounded-xl border border-slate-200">
                <div className="text-xs text-slate-500">Paid</div>
                <div className="text-lg font-bold text-emerald-700">₹{summary.paidAmount.toLocaleString('en-IN')}</div>
              </div>
              <div className="bg-white p-4 rounded-xl border border-slate-200">
                <div className="text-xs text-slate-500">Pending Dues</div>
                <div className="text-lg font-bold text-amber-700">₹{summary.pendingDues.toLocaleString('en-IN')}</div>
              </div>
              <div className="bg-white p-4 rounded-xl border border-slate-200">
                <div className="text-xs text-slate-500">Planned Budget</div>
                <div className="text-lg font-bold">₹{summary.plannedBudget.toLocaleString('en-IN')}</div>
              </div>
            </div>
          )}

          {can('expense:write') && (
            <form onSubmit={handleAddExpense} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Wallet className="w-4 h-4 text-emerald-700" aria-hidden="true" />
                <span>Record Direct Site Expense / Labour Bill</span>
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label htmlFor="ex-type" className="block text-xs font-semibold text-slate-700 mb-1">Type</label>
                  <select id="ex-type" value={expForm.expenseType} onChange={(e) => setExpForm({ ...expForm, expenseType: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm">
                    <option value="MANPOWER">Manpower / Labour Bill</option>
                    <option value="MATERIAL">Material Cash Purchase</option>
                    <option value="MACHINERY">Machinery Hire / Diesel</option>
                    <option value="SUBCONTRACT">Subcontractor Bill</option>
                    <option value="LAB_TESTING">Lab / QA Testing</option>
                    <option value="MISC">Site Overhead / Misc</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="ex-cat" className="block text-xs font-semibold text-slate-700 mb-1">Category *</label>
                  <input id="ex-cat" required value={expForm.category} onChange={(e) => setExpForm({ ...expForm, category: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                </div>
                <div>
                  <label htmlFor="ex-amt" className="block text-xs font-semibold text-slate-700 mb-1">Amount (₹) *</label>
                  <input id="ex-amt" type="number" step="0.01" required value={expForm.amount} onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                </div>
                <SearchableSelect
                  id="ex-ven"
                  label="Supplier"
                  placeholder="Direct / Petty Cash..."
                  value={expForm.vendorId}
                  onChange={(val) => setExpForm({ ...expForm, vendorId: val })}
                  options={vendors.map((v) => ({
                    value: v.id,
                    code: v.vendorCode || undefined,
                    label: v.name,
                    subtitle: [v.supplierType?.replace(/_/g, ' '), v.gstNumber ? `GST: ${v.gstNumber}` : ''].filter(Boolean).join(' · '),
                  }))}
                />
                {expForm.expenseType === 'MATERIAL' && (
                  <>
                    <SearchableSelect
                      id="ex-mat"
                      label="Material (Master Catalogue)"
                      placeholder="Select material..."
                      value={expForm.materialId}
                      onChange={(val) => {
                        const mat = materials.find((m) => m.id === val);
                        setExpForm((f) => ({ ...f, materialId: val, unit: mat?.unit || f.unit }));
                      }}
                      options={materials.map((m) => ({ value: m.id, code: m.code, label: m.name, subtitle: m.unit }))}
                    />
                    <div className="flex gap-2">
                      <div className="w-2/3">
                        <label htmlFor="ex-qty" className="block text-xs font-semibold text-slate-700 mb-1">Qty</label>
                        <input id="ex-qty" type="number" step="0.001" value={expForm.quantity} onChange={(e) => setExpForm({ ...expForm, quantity: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-sm" />
                      </div>
                      <div className="w-1/3">
                        <label htmlFor="ex-unit" className="block text-xs font-semibold text-slate-700 mb-1">Unit</label>
                        <input id="ex-unit" value={expForm.unit} onChange={(e) => setExpForm({ ...expForm, unit: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-sm" />
                      </div>
                    </div>
                  </>
                )}
                <div>
                  <label htmlFor="ex-boq" className="block text-xs font-semibold text-slate-700 mb-1">BOQ Item</label>
                  <select id="ex-boq" value={expForm.boqItemId} onChange={(e) => setExpForm({ ...expForm, boqItemId: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm">
                    <option value="">General Site Overhead</option>
                    {boqItems.map((b) => <option key={b.id} value={b.id}>{b.itemCode}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="ex-inv" className="block text-xs font-semibold text-slate-700 mb-1">Bill / Invoice #</label>
                  <input id="ex-inv" value={expForm.invoiceNumber} onChange={(e) => setExpForm({ ...expForm, invoiceNumber: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                </div>
              </div>
              <button type="submit" className="min-h-[44px] px-4 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-bold">
                Add Expense Entry
              </button>
            </form>
          )}

          {summary && summary.vendorDues && summary.vendorDues.length > 0 && (
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2">
              <h3 className="text-sm font-bold text-slate-900">Supplier Dues Summary</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {summary.vendorDues.map((vd) => (
                  <div key={vd.vendorId} className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800">{vd.vendorName}</span>
                    <span className="font-bold text-amber-900 font-mono">₹{Number(vd.pendingAmount).toLocaleString('en-IN')}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-700">
                    <th className="p-3">Date</th>
                    <th className="p-3">Type / Category</th>
                    <th className="p-3">Supplier</th>
                    <th className="p-3 text-right">Amount</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {expenses.map((e) => (
                    <tr key={e.id} className="border-b border-slate-100">
                      <td className="p-3 text-xs">{String(e.expenseDate).slice(0, 10)}</td>
                      <td className="p-3 font-medium">{e.expenseType} — {e.category}</td>
                      <td className="p-3 text-xs">{e.vendor?.name || 'Direct'}</td>
                      <td className="p-3 text-right font-bold">₹{Number(e.amount).toLocaleString('en-IN')}</td>
                      <td className="p-3"><StatusBadge label={e.paymentStatus} /></td>
                      <td className="p-3">
                        {e.paymentStatus !== 'PAID' && can('expense:write') && (
                          <button type="button" onClick={() => markPaid(e.id)} className="px-2.5 py-1 rounded bg-emerald-700 text-white text-xs font-semibold">
                            Mark Paid
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
