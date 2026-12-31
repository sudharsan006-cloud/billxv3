import React, { useMemo, useState } from 'react';
import { Wrench } from 'lucide-react';
import { SearchableSelect } from '../../../components/SearchableSelect';
import {
  EquipmentFormState,
  MasterEquipment,
  MasterScreenMode,
  MasterSupplier,
  WarehouseRow,
} from './masterTypes';

interface Props {
  machinery: MasterEquipment[];
  activeSuppliers: MasterSupplier[];
  activeWarehouses: WarehouseRow[];
  canFleet: boolean;
  canSeeVal: boolean;
  editingEquipmentId: string | null;
  eqForm: EquipmentFormState;
  setEqForm: React.Dispatch<React.SetStateAction<EquipmentFormState>>;
  onStartCreate: () => void;
  onStartEdit: (eq: MasterEquipment) => void;
  onCancelForm: () => void;
  onSubmitForm: (e: React.FormEvent) => Promise<boolean>;
  onToggleActive: (eq: MasterEquipment) => Promise<void>;
  onDelete?: (eq: MasterEquipment) => Promise<void>;
}

const PAGE_SIZE = 8;

export function MachineryMasterView({
  machinery,
  activeSuppliers,
  activeWarehouses,
  canFleet,
  canSeeVal,
  editingEquipmentId,
  eqForm,
  setEqForm,
  onStartCreate,
  onStartEdit,
  onCancelForm,
  onSubmitForm,
  onToggleActive,
  onDelete,
}: Props) {
  const [mode, setMode] = useState<MasterScreenMode>('list');
  const [viewingRecord, setViewingRecord] = useState<MasterEquipment | null>(null);
  const [confirmToggle, setConfirmToggle] = useState<MasterEquipment | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<MasterEquipment | null>(null);
  const [saving, setSaving] = useState(false);

  const [searchQ, setSearchQ] = useState('');
  const [ownershipFilter, setOwnershipFilter] = useState<'ALL' | 'OWNED' | 'RENTED'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ACTIVE');
  const [page, setPage] = useState(1);

  const filtered = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return machinery.filter((eq) => {
      if (statusFilter === 'ACTIVE' && !eq.isActive) return false;
      if (statusFilter === 'INACTIVE' && eq.isActive) return false;
      if (ownershipFilter !== 'ALL' && eq.ownership !== ownershipFilter) return false;
      if (!q) return true;
      return (
        eq.assetCode.toLowerCase().includes(q) ||
        eq.name.toLowerCase().includes(q) ||
        (eq.category || '').toLowerCase().includes(q) ||
        (eq.brand || '').toLowerCase().includes(q) ||
        (eq.model || '').toLowerCase().includes(q) ||
        (eq.registrationNumber || '').toLowerCase().includes(q) ||
        (eq.serialNumber || '').toLowerCase().includes(q)
      );
    });
  }, [machinery, searchQ, ownershipFilter, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const startIdx = filtered.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const endIdx = Math.min(filtered.length, safePage * PAGE_SIZE);

  const ownedCount = machinery.filter((e) => e.ownership === 'OWNED').length;
  const rentedCount = machinery.filter((e) => e.ownership === 'RENTED').length;
  const availableCount = machinery.filter((e) => e.isActive && e.isAvailableForAllocation).length;

  const openAdd = () => {
    onStartCreate();
    setViewingRecord(null);
    setConfirmToggle(null);
    setMode('add');
  };

  const openEdit = (eq: MasterEquipment) => {
    onStartEdit(eq);
    setViewingRecord(eq);
    setConfirmToggle(null);
    setMode('edit');
  };

  const openView = (eq: MasterEquipment) => {
    onStartEdit(eq);
    setViewingRecord(eq);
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
      const savedStatus = eqForm.isActive;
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
                Machinery Master —{' '}
                {mode === 'add' ? 'Registration Screen' : mode === 'edit' ? 'Update Screen' : 'View Read-Only'}
              </h2>
              <p className="text-xs text-slate-300 mt-1">
                Master Data &rsaquo; Machinery Master &nbsp;•&nbsp; Owned &amp; Rented Plant, Fleet &amp; Equipment Assets
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`px-3 py-1 rounded-full text-xs font-bold ${
                  eqForm.isActive ? 'bg-emerald-100 text-emerald-900' : 'bg-red-100 text-red-900'
                }`}
              >
                {eqForm.isActive ? 'ACTIVE' : 'INACTIVE'}
              </span>
              <span className="px-3.5 py-1.5 rounded-full bg-sky-100 text-[#173451] text-xs font-bold">
                {eqForm.ownership} • {eqForm.meterType}
              </span>
            </div>
          </div>

          <form onSubmit={handleFormSubmit} className="p-5 space-y-5">
            {/* Section 1: Asset Identification & Specifications */}
            <div className="space-y-3">
              <div className="text-xs font-extrabold uppercase tracking-wide text-[#173451] border-b border-[#DCE3EB] pb-1.5">
                Asset Identification &amp; Specifications
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="meq-code" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Asset Code <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="meq-code"
                    required
                    disabled={isReadOnly}
                    value={eqForm.assetCode}
                    onChange={(e) => setEqForm({ ...eqForm, assetCode: e.target.value })}
                    placeholder="EXC-01"
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white font-mono text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                <div>
                  <label htmlFor="meq-name" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Machinery Name <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="meq-name"
                    required
                    disabled={isReadOnly}
                    value={eqForm.name}
                    onChange={(e) => setEqForm({ ...eqForm, name: e.target.value })}
                    placeholder="JCB 3DX Excavator"
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                <div>
                  <label htmlFor="meq-own" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Ownership <span className="text-red-600">*</span>
                  </label>
                  <select
                    id="meq-own"
                    disabled={isReadOnly}
                    value={eqForm.ownership}
                    onChange={(e) => setEqForm({ ...eqForm, ownership: e.target.value as 'OWNED' | 'RENTED' })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  >
                    <option value="OWNED">OWNED — Company Owned</option>
                    <option value="RENTED">RENTED — Hired</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="meq-cat" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Category
                  </label>
                  <input
                    id="meq-cat"
                    disabled={isReadOnly}
                    value={eqForm.category}
                    onChange={(e) => setEqForm({ ...eqForm, category: e.target.value })}
                    placeholder="Earthmoving / Concrete"
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                <div>
                  <label htmlFor="meq-brand" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Make / Brand
                  </label>
                  <input
                    id="meq-brand"
                    disabled={isReadOnly}
                    value={eqForm.brand}
                    onChange={(e) => setEqForm({ ...eqForm, brand: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                <div>
                  <label htmlFor="meq-model" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Model
                  </label>
                  <input
                    id="meq-model"
                    disabled={isReadOnly}
                    value={eqForm.model}
                    onChange={(e) => setEqForm({ ...eqForm, model: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                <div>
                  <label htmlFor="meq-cap" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Capacity
                  </label>
                  <input
                    id="meq-cap"
                    disabled={isReadOnly}
                    value={eqForm.capacity}
                    onChange={(e) => setEqForm({ ...eqForm, capacity: e.target.value })}
                    placeholder="1.2 Cum"
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                <div>
                  <label htmlFor="meq-reg" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Reg Number
                  </label>
                  <input
                    id="meq-reg"
                    disabled={isReadOnly}
                    value={eqForm.registrationNumber}
                    onChange={(e) => setEqForm({ ...eqForm, registrationNumber: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white font-mono text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                <div>
                  <label htmlFor="meq-ser" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Serial #
                  </label>
                  <input
                    id="meq-ser"
                    disabled={isReadOnly}
                    value={eqForm.serialNumber}
                    onChange={(e) => setEqForm({ ...eqForm, serialNumber: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white font-mono text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                <div>
                  <label htmlFor="meq-active" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Status <span className="text-red-600">*</span>
                  </label>
                  <select
                    id="meq-active"
                    disabled={isReadOnly}
                    value={eqForm.isActive ? 'ACTIVE' : 'INACTIVE'}
                    onChange={(e) => setEqForm({ ...eqForm, isActive: e.target.value === 'ACTIVE' })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm font-semibold text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  >
                    <option value="ACTIVE">Active</option>
                    <option value="INACTIVE">Inactive</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Section 2: Metering, Assignment & Operational Defaults */}
            <div className="space-y-3">
              <div className="text-xs font-extrabold uppercase tracking-wide text-[#173451] border-b border-[#DCE3EB] pb-1.5">
                Metering, Rate &amp; Assignment
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="meq-mtype" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Meter Type
                  </label>
                  <select
                    id="meq-mtype"
                    disabled={isReadOnly}
                    value={eqForm.meterType}
                    onChange={(e) => setEqForm({ ...eqForm, meterType: e.target.value as 'HOURS' | 'KM' | 'DAYS' })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  >
                    <option value="HOURS">HOURS</option>
                    <option value="KM">KM</option>
                    <option value="DAYS">DAYS</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="meq-minit" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Meter Reading
                  </label>
                  <input
                    id="meq-minit"
                    type="number"
                    disabled={isReadOnly}
                    value={eqForm.currentMeterHours}
                    onChange={(e) => setEqForm({ ...eqForm, currentMeterHours: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                <div>
                  <label htmlFor="meq-sint" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Service Interval (Hrs)
                  </label>
                  <input
                    id="meq-sint"
                    type="number"
                    disabled={isReadOnly}
                    value={eqForm.serviceIntervalHours}
                    onChange={(e) => setEqForm({ ...eqForm, serviceIntervalHours: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                {canSeeVal && (
                  <div>
                    <label htmlFor="meq-hr" className="block text-xs font-bold text-[#1E293B] mb-1">
                      Hr Rate ₹
                    </label>
                    <input
                      id="meq-hr"
                      type="number"
                      disabled={isReadOnly}
                      value={eqForm.hourlyRate}
                      onChange={(e) => setEqForm({ ...eqForm, hourlyRate: e.target.value })}
                      className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                    />
                  </div>
                )}

                <div>
                  <label htmlFor="meq-wh" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Current Warehouse
                  </label>
                  <select
                    id="meq-wh"
                    disabled={isReadOnly}
                    value={eqForm.currentWarehouseId}
                    onChange={(e) => setEqForm({ ...eqForm, currentWarehouseId: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  >
                    <option value="">Central Yard</option>
                    {activeWarehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.code} — {w.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <SearchableSelect
                    label="Supplier"
                    placeholder="Select machinery supplier..."
                    disabled={isReadOnly}
                    value={eqForm.vendorId}
                    onChange={(val) => setEqForm({ ...eqForm, vendorId: val })}
                    options={activeSuppliers.map((s) => ({
                      value: s.id,
                      code: s.vendorCode || undefined,
                      label: s.name,
                      subtitle: s.vendorType || undefined,
                    }))}
                  />
                </div>

                {editingEquipmentId && (
                  <div>
                    <label htmlFor="meq-stat" className="block text-xs font-bold text-[#1E293B] mb-1">
                      Asset Status
                    </label>
                    <select
                      id="meq-stat"
                      disabled={isReadOnly}
                      value={eqForm.status}
                      onChange={(e) => setEqForm({ ...eqForm, status: e.target.value as EquipmentFormState['status'] })}
                      className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                    >
                      <option value="ACTIVE">ACTIVE</option>
                      <option value="MAINTENANCE">MAINTENANCE</option>
                      <option value="IDLE">IDLE</option>
                      <option value="RETIRED">RETIRED</option>
                    </select>
                  </div>
                )}
              </div>
            </div>

            {/* Section 3: Ownership-specific Terms (OWNED vs RENTED) */}
            {eqForm.ownership === 'RENTED' ? (
              <div className="rounded-lg border-2 border-[#F4A000] bg-[#FFFBEB] p-4 space-y-3">
                <div className="text-xs font-extrabold uppercase tracking-wide text-[#92400E]">
                  Rented Machinery Commercial Terms
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  <div>
                    <label htmlFor="meq-runit" className="block text-xs font-bold text-[#1E293B] mb-1">
                      Rental Unit
                    </label>
                    <select
                      id="meq-runit"
                      disabled={isReadOnly}
                      value={eqForm.rentalRateUnit}
                      onChange={(e) =>
                        setEqForm({ ...eqForm, rentalRateUnit: e.target.value as 'HOUR' | 'DAY' | 'MONTH' })
                      }
                      className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
                    >
                      <option value="HOUR">Per Hour</option>
                      <option value="DAY">Per Day</option>
                      <option value="MONTH">Per Month</option>
                    </select>
                  </div>

                  {canSeeVal && (
                    <div>
                      <label htmlFor="meq-drate" className="block text-xs font-bold text-[#1E293B] mb-1">
                        Daily Rental ₹
                      </label>
                      <input
                        id="meq-drate"
                        type="number"
                        disabled={isReadOnly}
                        value={eqForm.dailyRate}
                        onChange={(e) => setEqForm({ ...eqForm, dailyRate: e.target.value })}
                        className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
                      />
                    </div>
                  )}

                  <div>
                    <label htmlFor="meq-rstart" className="block text-xs font-bold text-[#1E293B] mb-1">
                      Rental From
                    </label>
                    <input
                      id="meq-rstart"
                      type="date"
                      disabled={isReadOnly}
                      value={eqForm.rentalStartDate}
                      onChange={(e) => setEqForm({ ...eqForm, rentalStartDate: e.target.value })}
                      className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <label htmlFor="meq-rend" className="block text-xs font-bold text-[#1E293B] mb-1">
                      Rental To
                    </label>
                    <input
                      id="meq-rend"
                      type="date"
                      disabled={isReadOnly}
                      value={eqForm.rentalEndDate}
                      onChange={(e) => setEqForm({ ...eqForm, rentalEndDate: e.target.value })}
                      className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="text-xs font-extrabold uppercase tracking-wide text-[#173451] border-b border-[#DCE3EB] pb-1.5">
                  Owned Asset Capitalization
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  <div>
                    <label htmlFor="meq-pdate" className="block text-xs font-bold text-[#1E293B] mb-1">
                      Purchase Date
                    </label>
                    <input
                      id="meq-pdate"
                      type="date"
                      disabled={isReadOnly}
                      value={eqForm.purchaseDate}
                      onChange={(e) => setEqForm({ ...eqForm, purchaseDate: e.target.value })}
                      className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
                    />
                  </div>

                  {canSeeVal && (
                    <div>
                      <label htmlFor="meq-pval" className="block text-xs font-bold text-[#1E293B] mb-1">
                        Value ₹
                      </label>
                      <input
                        id="meq-pval"
                        type="number"
                        disabled={isReadOnly}
                        value={eqForm.purchaseValue}
                        onChange={(e) => setEqForm({ ...eqForm, purchaseValue: e.target.value })}
                        className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
                      />
                    </div>
                  )}

                  <div>
                    <label htmlFor="meq-gst" className="block text-xs font-bold text-[#1E293B] mb-1">
                      GST %
                    </label>
                    <input
                      id="meq-gst"
                      type="number"
                      disabled={isReadOnly}
                      value={eqForm.gstRate}
                      onChange={(e) => setEqForm({ ...eqForm, gstRate: e.target.value })}
                      className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Section 4: Warranty, Insurance & Remarks */}
            <div className="space-y-3">
              <div className="text-xs font-extrabold uppercase tracking-wide text-[#173451] border-b border-[#DCE3EB] pb-1.5">
                Compliance Dates &amp; Remarks
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="meq-war" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Warranty Expiry
                  </label>
                  <input
                    id="meq-war"
                    type="date"
                    disabled={isReadOnly}
                    value={eqForm.warrantyExpiry}
                    onChange={(e) => setEqForm({ ...eqForm, warrantyExpiry: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
                  />
                </div>

                <div>
                  <label htmlFor="meq-ins" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Insurance Expiry
                  </label>
                  <input
                    id="meq-ins"
                    type="date"
                    disabled={isReadOnly}
                    value={eqForm.insuranceExpiry}
                    onChange={(e) => setEqForm({ ...eqForm, insuranceExpiry: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
                  />
                </div>

                <div>
                  <label htmlFor="meq-remarks" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Remarks <span className="text-xs font-normal text-[#64748B]">(Optional)</span>
                  </label>
                  <input
                    id="meq-remarks"
                    disabled={isReadOnly}
                    value={eqForm.remarks}
                    onChange={(e) => setEqForm({ ...eqForm, remarks: e.target.value })}
                    placeholder="Service history or operator notes"
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
                  />
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-[#DCE3EB] flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-[#64748B]">
                {viewingRecord
                  ? `Asset Status: ${viewingRecord.status} • ${viewingRecord.isActive ? 'ACTIVE' : 'INACTIVE'}`
                  : 'Required fields are marked with *.'}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {mode === 'add' && canFleet && (
                  <button
                    type="submit"
                    disabled={saving}
                    className="min-h-[42px] px-5 py-2 rounded-md bg-[#F4A000] hover:bg-amber-400 text-[#173451] text-xs font-extrabold disabled:opacity-50"
                  >
                    {saving ? 'Saving...' : 'Register Machinery Asset'}
                  </button>
                )}

                {mode === 'edit' && canFleet && (
                  <button
                    type="submit"
                    disabled={saving}
                    className="min-h-[42px] px-5 py-2 rounded-md bg-[#F4A000] hover:bg-amber-400 text-[#173451] text-xs font-extrabold disabled:opacity-50"
                  >
                    {saving ? 'Updating...' : 'Update Machinery Asset'}
                  </button>
                )}

                {mode === 'view' && canFleet && viewingRecord && (
                  <button
                    type="button"
                    onClick={() => openEdit(viewingRecord)}
                    className="min-h-[42px] px-5 py-2 rounded-md bg-[#173451] hover:bg-slate-800 text-white text-xs font-bold"
                  >
                    Edit Record
                  </button>
                )}

                {mode === 'edit' && canFleet && viewingRecord && onDelete && (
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
      <header className="bg-[#173451] text-white rounded-lg px-5 py-4 flex flex-wrap items-center justify-between gap-4 shadow-sm">
        <div>
          <h2 className="text-xl font-bold tracking-tight flex items-center gap-2">
            <Wrench className="w-5 h-5 text-[#F4A000]" aria-hidden="true" />
            <span>Machinery Master</span>
          </h2>
          <p className="text-xs text-slate-300 mt-1">
            Master Data &rsaquo; Machinery Master &nbsp;•&nbsp; Owned &amp; Rented Plant, Fleet &amp; Equipment Assets
          </p>
        </div>

        {canFleet && (
          <button
            type="button"
            onClick={openAdd}
            className="min-h-[42px] px-4 py-2 rounded-md bg-[#F4A000] hover:bg-amber-400 text-[#173451] text-xs font-extrabold shadow-sm"
          >
            + Add Machinery
          </button>
        )}
      </header>

      <section
        aria-label="Machinery Master Search and Filters"
        className="bg-white rounded-lg border border-[#DCE3EB] p-3.5 shadow-sm grid grid-cols-1 md:grid-cols-12 gap-3"
      >
        <div className="md:col-span-6">
          <label
            htmlFor="meq-filter-search"
            className="block text-[11px] font-bold tracking-wide text-[#64748B] uppercase mb-1"
          >
            SEARCH
          </label>
          <input
            id="meq-filter-search"
            type="search"
            aria-label="Filter machinery"
            placeholder="Search asset code, name, make, model, reg..."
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
            htmlFor="meq-filter-own"
            className="block text-[11px] font-bold tracking-wide text-[#64748B] uppercase mb-1"
          >
            OWNERSHIP
          </label>
          <select
            id="meq-filter-own"
            value={ownershipFilter}
            onChange={(e) => {
              setOwnershipFilter(e.target.value as 'ALL' | 'OWNED' | 'RENTED');
              setPage(1);
            }}
            className="w-full h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] focus:outline-none focus:ring-2 focus:ring-[#173451]"
          >
            <option value="ALL">All Ownership</option>
            <option value="OWNED">OWNED</option>
            <option value="RENTED">RENTED</option>
          </select>
        </div>

        <div className="md:col-span-3">
          <label
            htmlFor="meq-filter-status"
            className="block text-[11px] font-bold tracking-wide text-[#64748B] uppercase mb-1"
          >
            STATUS
          </label>
          <select
            id="meq-filter-status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE');
              setPage(1);
            }}
            className="w-full h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] focus:outline-none focus:ring-2 focus:ring-[#173451]"
          >
            <option value="ACTIVE">Active Only</option>
            <option value="INACTIVE">Inactive Only</option>
            <option value="ALL">All Assets</option>
          </select>
        </div>
      </section>

      <section aria-label="Machinery Summary KPIs" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white rounded-lg border border-[#DCE3EB] border-l-4 border-l-[#173451] px-4 py-3.5 shadow-sm">
          <div className="text-2xl font-extrabold text-[#173451] tabular-nums">{machinery.length}</div>
          <div className="text-[11px] font-semibold tracking-wide text-[#64748B] uppercase mt-1">
            TOTAL ASSETS
          </div>
        </div>
        <div className="bg-white rounded-lg border border-[#DCE3EB] border-l-4 border-l-sky-600 px-4 py-3.5 shadow-sm">
          <div className="text-2xl font-extrabold text-[#173451] tabular-nums">{ownedCount}</div>
          <div className="text-[11px] font-semibold tracking-wide text-[#64748B] uppercase mt-1">
            COMPANY OWNED
          </div>
        </div>
        <div className="bg-white rounded-lg border border-[#DCE3EB] border-l-4 border-l-[#F4A000] px-4 py-3.5 shadow-sm">
          <div className="text-2xl font-extrabold text-[#173451] tabular-nums">{rentedCount}</div>
          <div className="text-[11px] font-semibold tracking-wide text-[#64748B] uppercase mt-1">
            RENTED / HIRED
          </div>
        </div>
        <div className="bg-white rounded-lg border border-[#DCE3EB] border-l-4 border-l-emerald-600 px-4 py-3.5 shadow-sm">
          <div className="text-2xl font-extrabold text-[#173451] tabular-nums">{availableCount}</div>
          <div className="text-[11px] font-semibold tracking-wide text-[#64748B] uppercase mt-1">
            AVAILABLE FOR ALLOCATION
          </div>
        </div>
      </section>

      {confirmToggle && (
        <div role="alertdialog" aria-label="Confirm Machinery Status Change" className="bg-white rounded-lg border-2 border-[#F4A000] p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-[#1E293B]">
            {confirmToggle.isActive ? 'Deactivate' : 'Reactivate'} machinery asset{' '}
            <strong className="font-mono">{confirmToggle.assetCode}</strong> ({confirmToggle.name})?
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

      {confirmDelete && onDelete && (
        <div role="alertdialog" aria-label="Confirm Delete Machinery" className="bg-white rounded-lg border-2 border-red-400 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-[#1E293B]">
            Delete machinery <strong className="font-mono">{confirmDelete.assetCode}</strong> ({confirmDelete.name}) permanently?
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

      <section
        aria-label="Registered Machinery Table"
        className="bg-white rounded-lg border border-[#DCE3EB] shadow-sm overflow-hidden"
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-[#173451] text-white text-[11px] font-bold uppercase tracking-wider">
                <th className="py-3 px-3">ASSET CODE</th>
                <th className="py-3 px-3">MACHINERY</th>
                <th className="py-3 px-2.5">REG / SERIAL</th>
                <th className="py-3 px-2.5">OWNERSHIP</th>
                <th className="py-3 px-2.5">LOCATION / METER</th>
                <th className="py-3 px-2.5">STATUS</th>
                <th className="py-3 px-3 text-right">ACTIONS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE3EB]">
              {pageRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 px-4 text-center">
                    <div className="text-sm font-bold text-[#1E293B]">No Machinery Assets Match Filters</div>
                    <p className="text-xs text-[#64748B] mt-1">
                      Register owned or hired machinery with service intervals, meter types, and warehouse assignments.
                    </p>
                  </td>
                </tr>
              ) : (
                pageRows.map((eq) => (
                  <tr key={eq.id} className={eq.isActive ? 'hover:bg-slate-50/80' : 'bg-slate-50 opacity-75'}>
                    <td className="py-3 px-3 font-mono text-xs font-bold text-[#173451] whitespace-nowrap">
                      {eq.assetCode}
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-bold text-[#1E293B]">{eq.name}</div>
                      <div className="text-xs text-[#64748B]">
                        {[eq.category, eq.brand, eq.model].filter(Boolean).join(' • ') || '—'}
                      </div>
                    </td>
                    <td className="py-3 px-2.5 font-mono text-xs text-[#1E293B]">
                      {eq.registrationNumber || eq.serialNumber || '—'}
                    </td>
                    <td className="py-3 px-2.5 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                          eq.ownership === 'OWNED'
                            ? 'bg-sky-100 text-sky-800 border border-sky-200'
                            : 'bg-amber-100 text-amber-900 border border-amber-300'
                        }`}
                      >
                        {eq.ownership}
                      </span>
                    </td>
                    <td className="py-3 px-2.5 text-xs">
                      <div className="font-semibold text-[#1E293B]">
                        {eq.activeAssignment?.project?.code || eq.currentWarehouse?.name || 'Central Yard'}
                      </div>
                      <div className="font-mono text-[#64748B]">
                        {eq.currentMeterHours} {eq.meterType}
                      </div>
                    </td>
                    <td className="py-3 px-2.5 max-w-[200px]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold leading-snug ${
                            eq.isActive && eq.isAvailableForAllocation
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : !eq.isActive
                                ? 'bg-slate-200 text-slate-700'
                                : 'bg-amber-50 text-amber-800 border border-amber-200'
                          }`}
                        >
                          {!eq.isActive
                            ? 'INACTIVE'
                            : eq.isAvailableForAllocation
                              ? 'AVAILABLE'
                              : eq.unavailableReason || eq.status}
                        </span>
                        {canFleet && (
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDelete(null);
                              setConfirmToggle(eq);
                            }}
                            aria-label={`Toggle machinery ${eq.assetCode}`}
                            className={`min-h-[32px] px-2 py-0.5 rounded border text-[11px] font-semibold ${
                              eq.isActive
                                ? 'border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900'
                                : 'border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {eq.isActive ? 'Deactivate' : 'Activate'}
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-2.5 whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => openView(eq)}
                          aria-label={`View machinery ${eq.assetCode}`}
                          className="min-h-[36px] px-2 py-1 rounded border border-[#DCE3EB] bg-white hover:bg-slate-100 text-xs font-semibold text-[#1E293B]"
                        >
                          View
                        </button>
                        {canFleet && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEdit(eq)}
                              aria-label={`Edit machinery ${eq.assetCode}`}
                              className="min-h-[36px] px-2 py-1 rounded border border-[#DCE3EB] bg-white hover:bg-slate-100 text-xs font-semibold text-[#1E293B]"
                            >
                              Edit
                            </button>
                            {onDelete && (
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmToggle(null);
                                  setConfirmDelete(eq);
                                }}
                                aria-label={`Delete machinery ${eq.assetCode}`}
                                className="min-h-[36px] px-2 py-1 rounded border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-semibold text-red-700"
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

        <div className="px-4 py-3 border-t border-[#DCE3EB] bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-3 text-xs text-[#64748B]">
          <div>
            Showing <strong className="text-[#1E293B]">{startIdx}–{endIdx}</strong> of{' '}
            <strong className="text-[#1E293B]">{filtered.length}</strong> assets
          </div>

          <nav aria-label="Machinery Pagination" className="flex items-center gap-1.5">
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
