import React, { useMemo, useState } from 'react';
import { Package } from 'lucide-react';
import {
  CategoryRow,
  GstSlabRow,
  MasterMaterial,
  MasterScreenMode,
  MaterialFormState,
  UnitRow,
  WarehouseRow,
} from './masterTypes';

interface Props {
  materials: MasterMaterial[];
  activeUnits: UnitRow[];
  activeCategories: CategoryRow[];
  activeSlabs: GstSlabRow[];
  activeWarehouses: WarehouseRow[];
  canManage: boolean;
  canSeeVal: boolean;
  editingMaterialId: string | null;
  matForm: MaterialFormState;
  setMatForm: React.Dispatch<React.SetStateAction<MaterialFormState>>;
  onStartCreate: () => void;
  onStartEdit: (m: MasterMaterial) => void;
  onCancelForm: () => void;
  onSubmitForm: (e: React.FormEvent) => Promise<boolean>;
  onToggleActive: (m: MasterMaterial) => Promise<void>;
  onDelete?: (m: MasterMaterial) => Promise<void>;
}

const PAGE_SIZE = 8;

export function MaterialsMasterView({
  materials,
  activeUnits,
  activeCategories,
  activeSlabs,
  activeWarehouses,
  canManage,
  canSeeVal,
  editingMaterialId,
  matForm,
  setMatForm,
  onStartCreate,
  onStartEdit,
  onCancelForm,
  onSubmitForm,
  onToggleActive,
  onDelete,
}: Props) {
  const [mode, setMode] = useState<MasterScreenMode>('list');
  const [viewingRecord, setViewingRecord] = useState<MasterMaterial | null>(null);
  const [confirmToggle, setConfirmToggle] = useState<MasterMaterial | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<MasterMaterial | null>(null);
  const [saving, setSaving] = useState(false);

  const [searchQ, setSearchQ] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ACTIVE');
  const [page, setPage] = useState(1);

  const categoryChoices = useMemo(() => {
    const names = new Set<string>(materials.map((m) => m.category).filter(Boolean));
    return Array.from(names).sort();
  }, [materials]);

  const filtered = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return materials.filter((m) => {
      if (statusFilter === 'ACTIVE' && !m.isActive) return false;
      if (statusFilter === 'INACTIVE' && m.isActive) return false;
      if (categoryFilter !== 'ALL' && m.category.toLowerCase() !== categoryFilter.toLowerCase()) {
        return false;
      }
      if (!q) return true;
      return (
        m.code.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        (m.nameTa || '').toLowerCase().includes(q) ||
        (m.aliases || '').toLowerCase().includes(q) ||
        (m.hsnCode || '').toLowerCase().includes(q)
      );
    });
  }, [materials, searchQ, categoryFilter, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const startIdx = filtered.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const endIdx = Math.min(filtered.length, safePage * PAGE_SIZE);

  const activeCount = materials.filter((m) => m.isActive).length;
  const inactiveCount = materials.length - activeCount;

  const openAdd = () => {
    onStartCreate();
    setViewingRecord(null);
    setConfirmToggle(null);
    setMode('add');
  };

  const openEdit = (m: MasterMaterial) => {
    onStartEdit(m);
    setViewingRecord(m);
    setConfirmToggle(null);
    setMode('edit');
  };

  const openView = (m: MasterMaterial) => {
    onStartEdit(m);
    setViewingRecord(m);
    setConfirmToggle(null);
    setMode('view');
  };

  const handleCloseForm = () => {
    onCancelForm();
    setViewingRecord(null);
    setConfirmToggle(null);
    setMode('list');
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    if (mode === 'view') {
      e.preventDefault();
      return;
    }
    setSaving(true);
    try {
      const savedStatus = matForm.isActive;
      const ok = await onSubmitForm(e);
      if (ok) {
        if (!savedStatus) setStatusFilter('ALL');
        setViewingRecord(null);
        setMode('list');
      }
    } finally {
      setSaving(false);
    }
  };

  const isReadOnly = mode === 'view';

  if (mode !== 'list') {
    return (
      <div className="bg-[#F1F4F8] rounded-xl p-4 sm:p-5 pb-16 border border-[#DCE3EB] space-y-4">
        <div className="bg-white rounded-lg border border-[#DCE3EB] shadow-sm overflow-hidden">
          <div className="bg-[#173451] text-white px-5 py-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold tracking-tight">
                Materials Master —{' '}
                {mode === 'add' ? 'Registration Screen' : mode === 'edit' ? 'Update Screen' : 'View Read-Only'}
              </h2>
              <p className="text-xs text-slate-300 mt-1">
                Master Data &rsaquo; Materials Master &nbsp;•&nbsp; Centralized Construction Material Catalog
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`px-3 py-1 rounded-full text-xs font-bold ${
                  matForm.isActive ? 'bg-emerald-100 text-emerald-900' : 'bg-red-100 text-red-900'
                }`}
              >
                {matForm.isActive ? 'ACTIVE' : 'INACTIVE'}
              </span>
              <span className="px-3.5 py-1.5 rounded-full bg-sky-100 text-[#173451] text-xs font-bold">
                {matForm.category || 'Material Catalog'} • {matForm.unit}
              </span>
            </div>
          </div>

          <form onSubmit={handleFormSubmit} className="p-5 space-y-5">
            {/* Section 1: Material Identification */}
            <div className="space-y-3">
              <div className="text-xs font-extrabold uppercase tracking-wide text-[#173451] border-b border-[#DCE3EB] pb-1.5">
                Material Identification
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="mmat-code" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Material Code <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="mmat-code"
                    required
                    disabled={isReadOnly}
                    value={matForm.code}
                    onChange={(e) => setMatForm({ ...matForm, code: e.target.value })}
                    placeholder="MAT-001"
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white font-mono text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                <div>
                  <label htmlFor="mmat-name" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Material Name <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="mmat-name"
                    required
                    disabled={isReadOnly}
                    value={matForm.name}
                    onChange={(e) => setMatForm({ ...matForm, name: e.target.value })}
                    placeholder="OPC 53 Cement"
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                <div>
                  <label htmlFor="mmat-unit" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Unit of Measurement <span className="text-red-600">*</span>
                  </label>
                  <select
                    id="mmat-unit"
                    disabled={isReadOnly}
                    value={matForm.unit}
                    onChange={(e) => setMatForm({ ...matForm, unit: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  >
                    {activeUnits.map((u) => (
                      <option key={u.id} value={u.code}>
                        {u.code} — {u.name}
                      </option>
                    ))}
                    {!activeUnits.some((u) => u.code === matForm.unit) && (
                      <option value={matForm.unit}>{matForm.unit}</option>
                    )}
                  </select>
                </div>

                <div>
                  <label htmlFor="mmat-cat" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Category <span className="text-red-600">*</span>
                  </label>
                  <select
                    id="mmat-cat"
                    disabled={isReadOnly}
                    value={matForm.category}
                    onChange={(e) => setMatForm({ ...matForm, category: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  >
                    {activeCategories.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                    {!activeCategories.some((c) => c.name.toLowerCase() === matForm.category.toLowerCase()) && (
                      <option value={matForm.category}>{matForm.category}</option>
                    )}
                  </select>
                </div>

                <div>
                  <label htmlFor="mmat-nameta" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Tamil Name <span className="text-xs font-normal text-[#64748B]">(Optional)</span>
                  </label>
                  <input
                    id="mmat-nameta"
                    disabled={isReadOnly}
                    value={matForm.nameTa}
                    onChange={(e) => setMatForm({ ...matForm, nameTa: e.target.value })}
                    placeholder="சிமெண்ட்"
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                <div>
                  <label htmlFor="mmat-aliases" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Alternative Names / Aliases <span className="text-xs font-normal text-[#64748B]">(Optional)</span>
                  </label>
                  <input
                    id="mmat-aliases"
                    disabled={isReadOnly}
                    value={matForm.aliases}
                    onChange={(e) => setMatForm({ ...matForm, aliases: e.target.value })}
                    placeholder="portland cement, grey cement"
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                <div>
                  <label htmlFor="mmat-active" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Status <span className="text-red-600">*</span>
                  </label>
                  <select
                    id="mmat-active"
                    disabled={isReadOnly}
                    value={matForm.isActive ? 'ACTIVE' : 'INACTIVE'}
                    onChange={(e) => setMatForm({ ...matForm, isActive: e.target.value === 'ACTIVE' })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm font-semibold text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  >
                    <option value="ACTIVE">Active</option>
                    <option value="INACTIVE">Inactive</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Section 2: Tax, Pricing & Inventory Defaults */}
            <div className="space-y-3">
              <div className="text-xs font-extrabold uppercase tracking-wide text-[#173451] border-b border-[#DCE3EB] pb-1.5">
                Taxation, Valuation &amp; Stock Control
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="mmat-gst" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Default GST Slab
                  </label>
                  <select
                    id="mmat-gst"
                    disabled={isReadOnly}
                    value={matForm.gstSlabId || matForm.defaultGstRate}
                    onChange={(e) => {
                      const slab = activeSlabs.find((s) => s.id === e.target.value);
                      if (slab) {
                        setMatForm({
                          ...matForm,
                          gstSlabId: slab.id,
                          defaultGstRate: String(slab.gstPct),
                          hsnCode: matForm.hsnCode || slab.hsnSacCode || '',
                        });
                      } else {
                        setMatForm({ ...matForm, gstSlabId: '', defaultGstRate: e.target.value });
                      }
                    }}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  >
                    {activeSlabs.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name.includes('%') ? g.name : `${g.name} (${g.gstPct}%)`}
                      </option>
                    ))}
                    {activeSlabs.length === 0 && <option value="18">GST 18%</option>}
                  </select>
                </div>

                <div>
                  <label htmlFor="mmat-hsn" className="block text-xs font-bold text-[#1E293B] mb-1">
                    HSN Code <span className="text-xs font-normal text-[#64748B]">(Optional)</span>
                  </label>
                  <input
                    id="mmat-hsn"
                    disabled={isReadOnly}
                    value={matForm.hsnCode}
                    onChange={(e) => setMatForm({ ...matForm, hsnCode: e.target.value })}
                    placeholder="2523"
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white font-mono text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                {canSeeVal && (
                  <div>
                    <label htmlFor="mmat-rate" className="block text-xs font-bold text-[#1E293B] mb-1">
                      Std Rate ₹
                    </label>
                    <input
                      id="mmat-rate"
                      type="number"
                      step="0.01"
                      disabled={isReadOnly}
                      value={matForm.standardRate}
                      onChange={(e) => setMatForm({ ...matForm, standardRate: e.target.value })}
                      className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                    />
                  </div>
                )}

                <div>
                  <label htmlFor="mmat-reord" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Reorder Lvl
                  </label>
                  <input
                    id="mmat-reord"
                    type="number"
                    disabled={isReadOnly}
                    value={matForm.reorderLevel}
                    onChange={(e) => setMatForm({ ...matForm, reorderLevel: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                <div>
                  <label htmlFor="mmat-wh" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Default Warehouse <span className="text-xs font-normal text-[#64748B]">(Optional)</span>
                  </label>
                  <select
                    id="mmat-wh"
                    disabled={isReadOnly}
                    value={matForm.defaultWarehouseId}
                    onChange={(e) => setMatForm({ ...matForm, defaultWarehouseId: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  >
                    <option value="">None</option>
                    {activeWarehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.code} — {w.name}
                      </option>
                    ))}
                  </select>
                </div>

                {!editingMaterialId && (
                  <div>
                    <label htmlFor="mmat-open" className="block text-xs font-bold text-[#1E293B] mb-1">
                      Opening Stock
                    </label>
                    <input
                      id="mmat-open"
                      type="number"
                      step="0.001"
                      disabled={isReadOnly}
                      value={matForm.openingStock}
                      onChange={(e) => setMatForm({ ...matForm, openingStock: e.target.value })}
                      className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                    />
                  </div>
                )}

                <div className="md:col-span-2 lg:col-span-3">
                  <label htmlFor="mmat-desc" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Description <span className="text-xs font-normal text-[#64748B]">(Optional)</span>
                  </label>
                  <input
                    id="mmat-desc"
                    disabled={isReadOnly}
                    value={matForm.description}
                    onChange={(e) => setMatForm({ ...matForm, description: e.target.value })}
                    placeholder="Specification or grade details"
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>
              </div>
            </div>

            {/* Footer Actions */}
            <div className="pt-4 border-t border-[#DCE3EB] flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-[#64748B]">
                {viewingRecord
                  ? `Status: ${viewingRecord.isActive ? 'ACTIVE' : 'INACTIVE'} • Company Catalog Item`
                  : 'All fields marked * are required.'}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {mode === 'add' && canManage && (
                  <button
                    type="submit"
                    disabled={saving}
                    className="min-h-[42px] px-5 py-2 rounded-md bg-[#F4A000] hover:bg-amber-400 text-[#173451] text-xs font-extrabold disabled:opacity-50"
                  >
                    {saving ? 'Saving...' : 'Save Material Master'}
                  </button>
                )}

                {mode === 'edit' && canManage && (
                  <button
                    type="submit"
                    disabled={saving}
                    className="min-h-[42px] px-5 py-2 rounded-md bg-[#F4A000] hover:bg-amber-400 text-[#173451] text-xs font-extrabold disabled:opacity-50"
                  >
                    {saving ? 'Updating...' : 'Update Material Master'}
                  </button>
                )}

                {mode === 'view' && canManage && viewingRecord && (
                  <button
                    type="button"
                    onClick={() => openEdit(viewingRecord)}
                    className="min-h-[42px] px-5 py-2 rounded-md bg-[#173451] hover:bg-slate-800 text-white text-xs font-bold"
                  >
                    Edit Record
                  </button>
                )}

                {mode === 'edit' && canManage && viewingRecord && onDelete && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = viewingRecord;
                      handleCloseForm();
                      setConfirmDelete(target);
                    }}
                    className="min-h-[42px] px-4 py-2 rounded-md border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-bold"
                  >
                    Delete
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleCloseForm}
                  className="min-h-[42px] px-4 py-2 rounded-md border border-[#DCE3EB] bg-white hover:bg-slate-100 text-[#1E293B] text-xs font-bold"
                >
                  Cancel
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full min-w-0 bg-[#F1F4F8] rounded-xl p-4 sm:p-5 pb-16 border border-[#DCE3EB] space-y-4">
      {/* Dark Navy Page Header */}
      <header className="bg-[#173451] text-white rounded-lg px-5 py-4 flex flex-wrap items-center justify-between gap-4 shadow-sm">
        <div>
          <h2 className="text-xl font-bold tracking-tight flex items-center gap-2">
            <Package className="w-5 h-5 text-[#F4A000]" aria-hidden="true" />
            <span>Materials Master</span>
          </h2>
          <p className="text-xs text-slate-300 mt-1">
            Master Data &rsaquo; Materials Master &nbsp;•&nbsp; Centralized Construction Material Catalog &amp; GST Controls
          </p>
        </div>

        {canManage && (
          <button
            type="button"
            onClick={openAdd}
            className="min-h-[42px] px-4 py-2 rounded-md bg-[#F4A000] hover:bg-amber-400 text-[#173451] text-xs font-extrabold shadow-sm"
          >
            + Add Material
          </button>
        )}
      </header>

      {/* Search & Filters Card */}
      <section
        aria-label="Materials Master Search and Filters"
        className="bg-white rounded-lg border border-[#DCE3EB] p-3.5 shadow-sm grid grid-cols-1 md:grid-cols-12 gap-3"
      >
        <div className="md:col-span-6">
          <label
            htmlFor="mmat-filter-search"
            className="block text-[11px] font-bold tracking-wide text-[#64748B] uppercase mb-1"
          >
            SEARCH
          </label>
          <input
            id="mmat-filter-search"
            type="search"
            aria-label="Filter materials"
            placeholder="Filter code, name or alias..."
            value={searchQ}
            onChange={(e) => {
              setSearchQ(e.target.value);
              setPage(1);
            }}
            className="w-full h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#173451]"
          />
        </div>

        <div className="md:col-span-3">
          <label
            htmlFor="mmat-filter-cat"
            className="block text-[11px] font-bold tracking-wide text-[#64748B] uppercase mb-1"
          >
            CATEGORY
          </label>
          <select
            id="mmat-filter-cat"
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setPage(1);
            }}
            className="w-full h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] focus:outline-none focus:ring-2 focus:ring-[#173451]"
          >
            <option value="ALL">All Categories</option>
            {categoryChoices.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-3">
          <label
            htmlFor="mmat-filter-status"
            className="block text-[11px] font-bold tracking-wide text-[#64748B] uppercase mb-1"
          >
            STATUS
          </label>
          <select
            id="mmat-filter-status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE');
              setPage(1);
            }}
            className="w-full h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] focus:outline-none focus:ring-2 focus:ring-[#173451]"
          >
            <option value="ACTIVE">Active Only</option>
            <option value="INACTIVE">Inactive Only</option>
            <option value="ALL">All Materials</option>
          </select>
        </div>
      </section>

      {/* Summary Cards derived purely from loaded materials */}
      <section aria-label="Materials Summary KPIs" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white rounded-lg border border-[#DCE3EB] border-l-4 border-l-[#173451] px-4 py-3.5 shadow-sm">
          <div className="text-2xl font-extrabold text-[#173451] tabular-nums">{materials.length}</div>
          <div className="text-[11px] font-semibold tracking-wide text-[#64748B] uppercase mt-1">
            REGISTERED MATERIALS
          </div>
        </div>
        <div className="bg-white rounded-lg border border-[#DCE3EB] border-l-4 border-l-emerald-600 px-4 py-3.5 shadow-sm">
          <div className="text-2xl font-extrabold text-[#173451] tabular-nums">{activeCount}</div>
          <div className="text-[11px] font-semibold tracking-wide text-[#64748B] uppercase mt-1">
            ACTIVE CATALOG ITEMS
          </div>
        </div>
        <div className="bg-white rounded-lg border border-[#DCE3EB] border-l-4 border-l-[#F4A000] px-4 py-3.5 shadow-sm">
          <div className="text-2xl font-extrabold text-[#173451] tabular-nums">{categoryChoices.length}</div>
          <div className="text-[11px] font-semibold tracking-wide text-[#64748B] uppercase mt-1">
            MATERIAL CATEGORIES
          </div>
        </div>
        <div className="bg-white rounded-lg border border-[#DCE3EB] border-l-4 border-l-slate-500 px-4 py-3.5 shadow-sm">
          <div className="text-2xl font-extrabold text-[#173451] tabular-nums">{inactiveCount}</div>
          <div className="text-[11px] font-semibold tracking-wide text-[#64748B] uppercase mt-1">
            INACTIVE ITEMS
          </div>
        </div>
      </section>

      {/* Confirmation prompt before Activate / Deactivate toggle */}
      {confirmToggle && (
        <div role="alertdialog" aria-label="Confirm Material Status Change" className="bg-white rounded-lg border-2 border-[#F4A000] p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-[#1E293B]">
            {confirmToggle.isActive ? 'Deactivate' : 'Reactivate'} material{' '}
            <strong className="font-mono">{confirmToggle.code}</strong> ({confirmToggle.name})?
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                const target = confirmToggle;
                setConfirmToggle(null);
                await onToggleActive(target);
              }}
              className="min-h-[38px] px-3.5 py-1.5 rounded bg-[#173451] text-white text-xs font-bold"
            >
              Confirm {confirmToggle.isActive ? 'Deactivate' : 'Activate'}
            </button>
            <button
              type="button"
              onClick={() => setConfirmToggle(null)}
              className="min-h-[38px] px-3.5 py-1.5 rounded border border-[#DCE3EB] bg-white text-[#1E293B] text-xs font-semibold"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Standalone Delete Confirmation */}
      {confirmDelete && onDelete && (
        <div role="alertdialog" aria-label="Confirm Delete Material" className="bg-white rounded-lg border-2 border-red-400 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-[#1E293B]">
            Delete material <strong className="font-mono">{confirmDelete.code}</strong> ({confirmDelete.name}) permanently?
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                const target = confirmDelete;
                setConfirmDelete(null);
                await onDelete(target);
              }}
              className="min-h-[38px] px-3.5 py-1.5 rounded bg-red-700 hover:bg-red-800 text-white text-xs font-bold"
            >
              Confirm Delete
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete(null)}
              className="min-h-[38px] px-3.5 py-1.5 rounded border border-[#DCE3EB] bg-white text-[#1E293B] text-xs font-semibold"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Registered Materials Table */}
      <section
        aria-label="Registered Materials Table"
        className="bg-white rounded-lg border border-[#DCE3EB] shadow-sm overflow-hidden"
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-[#173451] text-white text-[11px] font-bold uppercase tracking-wider">
                <th className="py-3 px-3">CODE</th>
                <th className="py-3 px-3">MATERIAL NAME</th>
                <th className="py-3 px-2.5">CATEGORY</th>
                <th className="py-3 px-2.5">UNIT</th>
                <th className="py-3 px-2.5">HSN / GST</th>
                <th className="py-3 px-2.5">WAREHOUSE</th>
                {canSeeVal && <th className="py-3 px-2.5 text-right">STD RATE</th>}
                <th className="py-3 px-2.5">STATUS</th>
                <th className="py-3 px-3 text-right">ACTIONS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE3EB]">
              {pageRows.length === 0 ? (
                <tr>
                  <td colSpan={canSeeVal ? 9 : 8} className="py-10 px-4 text-center">
                    <div className="text-sm font-bold text-[#1E293B]">No Materials Match Current Filters</div>
                    <p className="text-xs text-[#64748B] mt-1">
                      Register construction materials with HSN codes, default GST slabs, and reorder levels.
                    </p>
                  </td>
                </tr>
              ) : (
                pageRows.map((m) => (
                  <tr key={m.id} className={m.isActive ? 'hover:bg-slate-50/80' : 'bg-slate-50 opacity-75'}>
                    <td className="py-3 px-3 font-mono text-xs font-bold text-[#173451] whitespace-nowrap">
                      {m.code}
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-bold text-[#1E293B]">
                        {m.name} {m.nameTa ? <span className="font-normal text-[#64748B]">({m.nameTa})</span> : null}
                      </div>
                      {m.aliases && <div className="text-xs text-[#64748B]">Aliases: {m.aliases}</div>}
                    </td>
                    <td className="py-3 px-2.5 text-xs text-[#1E293B] whitespace-nowrap">{m.category}</td>
                    <td className="py-3 px-2.5 font-mono text-xs font-semibold text-[#1E293B] whitespace-nowrap">
                      {m.unit}
                    </td>
                    <td className="py-3 px-2.5 font-mono text-xs text-[#1E293B] whitespace-nowrap">
                      {m.hsnCode || '—'} / {m.defaultGstRate}%
                    </td>
                    <td className="py-3 px-2.5 text-xs text-[#64748B]">
                      {m.defaultWarehouse ? `${m.defaultWarehouse.code} — ${m.defaultWarehouse.name}` : '—'}
                    </td>
                    {canSeeVal && (
                      <td className="py-3 px-2.5 text-right font-mono text-xs font-semibold text-[#1E293B] whitespace-nowrap">
                        ₹{m.standardRate ?? 0}
                      </td>
                    )}
                    <td className="py-3 px-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold ${
                            m.isActive
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {m.isActive ? 'ACTIVE' : 'INACTIVE'}
                        </span>
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDelete(null);
                              setConfirmToggle(m);
                            }}
                            aria-label={`Toggle material ${m.code}`}
                            className={`min-h-[32px] px-2 py-0.5 rounded border text-[11px] font-semibold ${
                              m.isActive
                                ? 'border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900'
                                : 'border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {m.isActive ? 'Deactivate' : 'Activate'}
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => openView(m)}
                          aria-label={`View material ${m.code}`}
                          className="min-h-[36px] px-2.5 py-1 rounded border border-[#DCE3EB] bg-white hover:bg-slate-100 text-xs font-semibold text-[#1E293B]"
                        >
                          View
                        </button>
                        {canManage && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEdit(m)}
                              aria-label={`Edit material ${m.code}`}
                              className="min-h-[36px] px-2.5 py-1 rounded border border-[#DCE3EB] bg-white hover:bg-slate-100 text-xs font-semibold text-[#1E293B]"
                            >
                              Edit
                            </button>
                            {onDelete && (
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmToggle(null);
                                  setConfirmDelete(m);
                                }}
                                aria-label={`Delete material ${m.code}`}
                                className="min-h-[36px] px-2.5 py-1 rounded border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-semibold text-red-700"
                              >
                                Delete
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Footer & Pagination */}
        <div className="px-4 py-3 border-t border-[#DCE3EB] bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-3 text-xs text-[#64748B]">
          <div>
            Showing <strong className="text-[#1E293B]">{startIdx}–{endIdx}</strong> of{' '}
            <strong className="text-[#1E293B]">{filtered.length}</strong> materials
          </div>

          <nav aria-label="Materials Pagination" className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="min-h-[34px] px-2.5 py-1 rounded border border-[#DCE3EB] bg-white text-[#1E293B] font-semibold disabled:opacity-40"
            >
              ‹ Prev
            </button>
            <span className="min-h-[34px] min-w-[34px] px-2 py-1 rounded bg-[#173451] text-white font-bold inline-flex items-center justify-center">
              {safePage}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="min-h-[34px] px-2.5 py-1 rounded border border-[#DCE3EB] bg-white text-[#1E293B] font-semibold disabled:opacity-40"
            >
              Next ›
            </button>
          </nav>
        </div>
      </section>
    </div>
  );
}
