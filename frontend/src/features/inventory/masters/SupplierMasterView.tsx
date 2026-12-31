import React, { useMemo, useState } from 'react';
import { Truck } from 'lucide-react';
import { OrganizationSelector } from '../../masters/organization/OrganizationSelector';
import { OrganizationAddressRecord, STATE_BY_CODE } from '../../masters/organization/organization.types';
import {
  MasterScreenMode,
  MasterSupplier,
  SUPPLIER_TYPES,
  SupplierFormState,
} from './masterTypes';

interface Props {
  suppliers: MasterSupplier[];
  canManageSuppliers: boolean;
  canSeeVal: boolean;
  editingSupplierId: string | null;
  supForm: SupplierFormState;
  setSupForm: React.Dispatch<React.SetStateAction<SupplierFormState>>;
  onStartCreate: () => void;
  onStartEdit: (s: MasterSupplier) => void;
  onCancelForm: () => void;
  onSubmitForm: (e: React.FormEvent) => Promise<boolean>;
  onToggleActive: (s: MasterSupplier) => Promise<void>;
  onDelete?: (s: MasterSupplier) => Promise<void>;
}

const PAGE_SIZE = 8;

const SUPPLIER_TYPE_LABEL = new Map(SUPPLIER_TYPES.map((t) => [t.value, t.label]));

export function SupplierMasterView({
  suppliers,
  canManageSuppliers,
  canSeeVal,
  supForm,
  setSupForm,
  onStartCreate,
  onStartEdit,
  onCancelForm,
  onSubmitForm,
  onToggleActive,
  onDelete,
}: Props) {
  const [mode, setMode] = useState<MasterScreenMode>('list');
  const [viewingRecord, setViewingRecord] = useState<MasterSupplier | null>(null);
  const [confirmToggle, setConfirmToggle] = useState<MasterSupplier | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<MasterSupplier | null>(null);
  const [saving, setSaving] = useState(false);

  const [supplierSearchQ, setSupplierSearchQ] = useState('');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ACTIVE');
  const [page, setPage] = useState(1);

  const filtered = useMemo(() => {
    const q = supplierSearchQ.trim().toLowerCase();
    return suppliers.filter((s) => {
      if (statusFilter === 'ACTIVE' && !s.isActive) return false;
      if (statusFilter === 'INACTIVE' && s.isActive) return false;
      if (typeFilter !== 'ALL' && (s.vendorType || 'GENERAL_SUPPLIER') !== typeFilter) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        (s.vendorCode || '').toLowerCase().includes(q) ||
        (s.gstNumber || '').toLowerCase().includes(q) ||
        (s.panNumber || '').toLowerCase().includes(q) ||
        (s.city || '').toLowerCase().includes(q)
      );
    });
  }, [suppliers, supplierSearchQ, typeFilter, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const startIdx = filtered.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const endIdx = Math.min(filtered.length, safePage * PAGE_SIZE);

  const activeCount = suppliers.filter((s) => s.isActive).length;
  const manpowerCount = suppliers.filter((s) => s.vendorType === 'MANPOWER_SUPPLIER').length;
  const gstRegisteredCount = suppliers.filter((s) => Boolean(s.gstNumber)).length;

  const openAdd = () => {
    onStartCreate();
    setViewingRecord(null);
    setConfirmToggle(null);
    setMode('add');
  };

  const openEdit = (s: MasterSupplier) => {
    onStartEdit(s);
    setViewingRecord(s);
    setConfirmToggle(null);
    setMode('edit');
  };

  const openView = (s: MasterSupplier) => {
    onStartEdit(s);
    setViewingRecord(s);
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
      const savedStatus = supForm.isActive;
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
                Supplier Master —{' '}
                {mode === 'add' ? 'Registration Screen' : mode === 'edit' ? 'Update Screen' : 'View Read-Only'}
              </h2>
              <p className="text-xs text-slate-300 mt-1">
                Master Data &rsaquo; Supplier Master &nbsp;•&nbsp; Material, Machinery, Manpower &amp; Subcontractor Directory
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`px-3 py-1 rounded-full text-xs font-bold ${
                  supForm.isActive ? 'bg-emerald-100 text-emerald-900' : 'bg-red-100 text-red-900'
                }`}
              >
                {supForm.isActive ? 'ACTIVE' : 'INACTIVE'}
              </span>
              <span className="px-3.5 py-1.5 rounded-full bg-sky-100 text-[#173451] text-xs font-bold">
                {SUPPLIER_TYPE_LABEL.get(supForm.vendorType) || supForm.vendorType}
              </span>
            </div>
          </div>

          <form onSubmit={handleFormSubmit} className="p-5 space-y-5">
            {/* Existing Optional Global Organization Address Link */}
            <div className="p-3.5 rounded-lg bg-[#F1F4F8] border border-[#DCE3EB]">
              <OrganizationSelector
                label="Link Organization Address Detail (Optional)"
                placeholder="Search Contractor / Organization from Master Directory..."
                filterTypes={['SUB_CONTRACTOR', 'MAIN_CONTRACTOR']}
                disabled={isReadOnly}
                valueId={supForm.organizationAddressDetailId}
                selectedLabel={supForm.organizationAddressLabel}
                onSelect={(org: OrganizationAddressRecord | null) => {
                  if (!org) {
                    setSupForm((prev) => ({
                      ...prev,
                      organizationAddressDetailId: '',
                      organizationAddressLabel: '',
                    }));
                    return;
                  }
                  const stMeta = STATE_BY_CODE.get(org.stateCode);
                  setSupForm((prev) => ({
                    ...prev,
                    organizationAddressDetailId: org.id,
                    organizationAddressLabel: org.organizationName,
                    name: org.organizationName,
                    contactPerson: org.contactPerson || prev.contactPerson,
                    phone: org.mobileNumber || prev.phone,
                    email: org.email || prev.email,
                    gstNumber: org.gstNumber || prev.gstNumber,
                    panNumber: org.panNumber || prev.panNumber,
                    addressLine1: org.addressLine1 || prev.addressLine1,
                    addressLine2: org.addressLine2 || prev.addressLine2,
                    city: org.city || prev.city,
                    pinCode: org.pincode || prev.pinCode,
                    stateCode: stMeta?.gstCode || org.stateCode,
                    state: stMeta?.name || prev.state,
                    vendorType:
                      org.organizationType === 'SUB_CONTRACTOR'
                        ? 'SUBCONTRACTOR'
                        : prev.vendorType || 'MATERIAL_SUPPLIER',
                  }));
                }}
              />
            </div>

            {/* Section 1: Supplier Identification & Classification */}
            <div className="space-y-3">
              <div className="text-xs font-extrabold uppercase tracking-wide text-[#173451] border-b border-[#DCE3EB] pb-1.5">
                Supplier Identification &amp; Commercial Terms
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="mven-code" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Supplier Code <span className="text-xs font-normal text-[#64748B]">(Optional)</span>
                  </label>
                  <input
                    id="mven-code"
                    disabled={isReadOnly}
                    value={supForm.vendorCode}
                    onChange={(e) => setSupForm({ ...supForm, vendorCode: e.target.value })}
                    placeholder="SUP-001"
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white font-mono text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                <div>
                  <label htmlFor="mven-name" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Supplier Name <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="mven-name"
                    required
                    disabled={isReadOnly}
                    value={supForm.name}
                    onChange={(e) => setSupForm({ ...supForm, name: e.target.value })}
                    placeholder="Sri Sakthi Builders & Traders"
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                <div>
                  <label htmlFor="mven-type" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Supplier Type <span className="text-red-600">*</span>
                  </label>
                  <select
                    id="mven-type"
                    disabled={isReadOnly}
                    value={supForm.vendorType}
                    onChange={(e) => setSupForm({ ...supForm, vendorType: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  >
                    {SUPPLIER_TYPES.map((st) => (
                      <option key={st.value} value={st.value}>
                        {st.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="mven-terms" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Payment Terms
                  </label>
                  <input
                    id="mven-terms"
                    disabled={isReadOnly}
                    value={supForm.paymentTerms}
                    onChange={(e) => setSupForm({ ...supForm, paymentTerms: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                <div>
                  <label htmlFor="mven-active" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Status <span className="text-red-600">*</span>
                  </label>
                  <select
                    id="mven-active"
                    disabled={isReadOnly}
                    value={supForm.isActive ? 'ACTIVE' : 'INACTIVE'}
                    onChange={(e) => setSupForm({ ...supForm, isActive: e.target.value === 'ACTIVE' })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm font-semibold text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  >
                    <option value="ACTIVE">Active</option>
                    <option value="INACTIVE">Inactive</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="mven-notes" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Notes <span className="text-xs font-normal text-[#64748B]">(Optional)</span>
                  </label>
                  <input
                    id="mven-notes"
                    disabled={isReadOnly}
                    value={supForm.notes}
                    onChange={(e) => setSupForm({ ...supForm, notes: e.target.value })}
                    placeholder="Supply terms, credit limits, dispatch preferences..."
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>
              </div>
            </div>

            {/* Section 2: Contact & Tax Registration */}
            <div className="space-y-3">
              <div className="text-xs font-extrabold uppercase tracking-wide text-[#173451] border-b border-[#DCE3EB] pb-1.5">
                Contact &amp; Tax Registration
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="mven-contact" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Contact Person
                  </label>
                  <input
                    id="mven-contact"
                    disabled={isReadOnly}
                    value={supForm.contactPerson}
                    onChange={(e) => setSupForm({ ...supForm, contactPerson: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                <div>
                  <label htmlFor="mven-phone" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Primary Phone
                  </label>
                  <input
                    id="mven-phone"
                    disabled={isReadOnly}
                    value={supForm.phone}
                    onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                <div>
                  <label htmlFor="mven-altphone" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Alternate Phone
                  </label>
                  <input
                    id="mven-altphone"
                    disabled={isReadOnly}
                    value={supForm.alternatePhone}
                    onChange={(e) => setSupForm({ ...supForm, alternatePhone: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                <div>
                  <label htmlFor="mven-email" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Email
                  </label>
                  <input
                    id="mven-email"
                    type="email"
                    disabled={isReadOnly}
                    value={supForm.email}
                    onChange={(e) => setSupForm({ ...supForm, email: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                <div>
                  <label htmlFor="mven-gst" className="block text-xs font-bold text-[#1E293B] mb-1">
                    GST Number
                  </label>
                  <input
                    id="mven-gst"
                    disabled={isReadOnly}
                    value={supForm.gstNumber}
                    onChange={(e) => setSupForm({ ...supForm, gstNumber: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white font-mono text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                <div>
                  <label htmlFor="mven-pan" className="block text-xs font-bold text-[#1E293B] mb-1">
                    PAN Number
                  </label>
                  <input
                    id="mven-pan"
                    disabled={isReadOnly}
                    value={supForm.panNumber}
                    onChange={(e) => setSupForm({ ...supForm, panNumber: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white font-mono text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>
              </div>
            </div>

            {/* Section 3: Address Information */}
            <div className="space-y-3">
              <div className="text-xs font-extrabold uppercase tracking-wide text-[#173451] border-b border-[#DCE3EB] pb-1.5">
                Address &amp; Location Details
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="mven-addr1" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Address Line 1
                  </label>
                  <input
                    id="mven-addr1"
                    disabled={isReadOnly}
                    value={supForm.addressLine1}
                    onChange={(e) => setSupForm({ ...supForm, addressLine1: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                <div>
                  <label htmlFor="mven-addr2" className="block text-xs font-bold text-[#1E293B] mb-1">
                    Address Line 2
                  </label>
                  <input
                    id="mven-addr2"
                    disabled={isReadOnly}
                    value={supForm.addressLine2}
                    onChange={(e) => setSupForm({ ...supForm, addressLine2: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                <div>
                  <label htmlFor="mven-city" className="block text-xs font-bold text-[#1E293B] mb-1">
                    City
                  </label>
                  <input
                    id="mven-city"
                    disabled={isReadOnly}
                    value={supForm.city}
                    onChange={(e) => setSupForm({ ...supForm, city: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                <div>
                  <label htmlFor="mven-dist" className="block text-xs font-bold text-[#1E293B] mb-1">
                    District
                  </label>
                  <input
                    id="mven-dist"
                    disabled={isReadOnly}
                    value={supForm.district}
                    onChange={(e) => setSupForm({ ...supForm, district: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                <div>
                  <label htmlFor="mven-state" className="block text-xs font-bold text-[#1E293B] mb-1">
                    State
                  </label>
                  <input
                    id="mven-state"
                    disabled={isReadOnly}
                    value={supForm.state}
                    onChange={(e) => setSupForm({ ...supForm, state: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="mven-pin" className="block text-xs font-bold text-[#1E293B] mb-1">
                      PIN Code
                    </label>
                    <input
                      id="mven-pin"
                      disabled={isReadOnly}
                      value={supForm.pinCode}
                      onChange={(e) => setSupForm({ ...supForm, pinCode: e.target.value })}
                      className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white font-mono text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                    />
                  </div>
                  <div>
                    <label htmlFor="mven-scode" className="block text-xs font-bold text-[#1E293B] mb-1">
                      State Code
                    </label>
                    <input
                      id="mven-scode"
                      disabled={isReadOnly}
                      value={supForm.stateCode}
                      onChange={(e) => setSupForm({ ...supForm, stateCode: e.target.value })}
                      className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white font-mono text-sm text-[#1E293B] disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#173451]"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Section 4: Manpower Supplier Profile (Conditional) */}
            {supForm.vendorType === 'MANPOWER_SUPPLIER' && (
              <div className="rounded-lg border-2 border-[#F4A000] bg-[#FFFBEB] p-4 space-y-3">
                <div className="text-xs font-extrabold uppercase tracking-wide text-[#92400E]">
                  Manpower Supplier Profile
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  <div>
                    <label htmlFor="mven-mpcat" className="block text-xs font-bold text-[#1E293B] mb-1">
                      Manpower Category
                    </label>
                    <input
                      id="mven-mpcat"
                      disabled={isReadOnly}
                      value={supForm.manpowerCategory}
                      onChange={(e) => setSupForm({ ...supForm, manpowerCategory: e.target.value })}
                      placeholder="Civil Masonry / Bar Bending"
                      className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <label htmlFor="mven-skill" className="block text-xs font-bold text-[#1E293B] mb-1">
                      Skill Tier
                    </label>
                    <select
                      id="mven-skill"
                      disabled={isReadOnly}
                      value={supForm.skillTier}
                      onChange={(e) => setSupForm({ ...supForm, skillTier: e.target.value })}
                      className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
                    >
                      <option value="SKILLED">Skilled</option>
                      <option value="SEMI_SKILLED">Semi-skilled</option>
                      <option value="UNSKILLED">Unskilled</option>
                      <option value="MIXED">Mixed Gang</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="mven-wtype" className="block text-xs font-bold text-[#1E293B] mb-1">
                      Worker Type
                    </label>
                    <input
                      id="mven-wtype"
                      disabled={isReadOnly}
                      value={supForm.workerType}
                      onChange={(e) => setSupForm({ ...supForm, workerType: e.target.value })}
                      placeholder="Mason / Welder"
                      className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <label htmlFor="mven-wf" className="block text-xs font-bold text-[#1E293B] mb-1">
                      Workforce
                    </label>
                    <input
                      id="mven-wf"
                      type="number"
                      disabled={isReadOnly}
                      value={supForm.availableWorkforce}
                      onChange={(e) => setSupForm({ ...supForm, availableWorkforce: e.target.value })}
                      placeholder="25"
                      className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
                    />
                  </div>

                  {canSeeVal && (
                    <div>
                      <label htmlFor="mven-drate" className="block text-xs font-bold text-[#1E293B] mb-1">
                        Daily Rate ₹
                      </label>
                      <input
                        id="mven-drate"
                        type="number"
                        step="0.01"
                        disabled={isReadOnly}
                        value={supForm.defaultDailyRate}
                        onChange={(e) => setSupForm({ ...supForm, defaultDailyRate: e.target.value })}
                        placeholder="850"
                        className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
                      />
                    </div>
                  )}

                  <div>
                    <label htmlFor="mven-sloc" className="block text-xs font-bold text-[#1E293B] mb-1">
                      Service Location
                    </label>
                    <input
                      id="mven-sloc"
                      disabled={isReadOnly}
                      value={supForm.serviceLocation}
                      onChange={(e) => setSupForm({ ...supForm, serviceLocation: e.target.value })}
                      placeholder="Chennai / Trichy / Statewide"
                      className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Footer */}
            <div className="pt-4 border-t border-[#DCE3EB] flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-[#64748B]">
                {viewingRecord
                  ? `Status: ${viewingRecord.isActive ? 'ACTIVE' : 'INACTIVE'} • ${SUPPLIER_TYPE_LABEL.get(viewingRecord.vendorType || '') || 'Supplier'}`
                  : 'Required fields are marked with *.'}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {mode === 'add' && canManageSuppliers && (
                  <button
                    type="submit"
                    disabled={saving}
                    className="min-h-[42px] px-5 py-2 rounded-md bg-[#F4A000] hover:bg-amber-400 text-[#173451] text-xs font-extrabold disabled:opacity-50"
                  >
                    {saving ? 'Saving...' : 'Save Supplier Master'}
                  </button>
                )}

                {mode === 'edit' && canManageSuppliers && (
                  <button
                    type="submit"
                    disabled={saving}
                    className="min-h-[42px] px-5 py-2 rounded-md bg-[#F4A000] hover:bg-amber-400 text-[#173451] text-xs font-extrabold disabled:opacity-50"
                  >
                    {saving ? 'Updating...' : 'Update Supplier Master'}
                  </button>
                )}

                {mode === 'view' && canManageSuppliers && viewingRecord && (
                  <button
                    type="button"
                    onClick={() => openEdit(viewingRecord)}
                    className="min-h-[42px] px-5 py-2 rounded-md bg-[#173451] hover:bg-slate-800 text-white text-xs font-bold"
                  >
                    Edit Record
                  </button>
                )}

                {mode === 'edit' && canManageSuppliers && viewingRecord && onDelete && (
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
            <Truck className="w-5 h-5 text-[#F4A000]" aria-hidden="true" />
            <span>Supplier Master</span>
          </h2>
          <p className="text-xs text-slate-300 mt-1">
            Master Data &rsaquo; Supplier Master &nbsp;•&nbsp; Material, Machinery, Manpower &amp; Subcontractor Directory
          </p>
        </div>

        {canManageSuppliers && (
          <button
            type="button"
            onClick={openAdd}
            className="min-h-[42px] px-4 py-2 rounded-md bg-[#F4A000] hover:bg-amber-400 text-[#173451] text-xs font-extrabold shadow-sm"
          >
            + Add Supplier
          </button>
        )}
      </header>

      <section
        aria-label="Supplier Master Search and Filters"
        className="bg-white rounded-lg border border-[#DCE3EB] p-3.5 shadow-sm grid grid-cols-1 md:grid-cols-12 gap-3"
      >
        <div className="md:col-span-6">
          <label
            htmlFor="mven-filter-search"
            className="block text-[11px] font-bold tracking-wide text-[#64748B] uppercase mb-1"
          >
            SEARCH
          </label>
          <input
            id="mven-filter-search"
            type="search"
            aria-label="Filter suppliers"
            placeholder="Search supplier code, name, GSTIN, city..."
            value={supplierSearchQ}
            onChange={(e) => {
              setSupplierSearchQ(e.target.value);
              setPage(1);
            }}
            className="w-full h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#173451]"
          />
        </div>

        <div className="md:col-span-3">
          <label
            htmlFor="mven-filter-type"
            className="block text-[11px] font-bold tracking-wide text-[#64748B] uppercase mb-1"
          >
            SUPPLIER TYPE
          </label>
          <select
            id="mven-filter-type"
            value={typeFilter}
            onChange={(e) => {
              setTypeFilter(e.target.value);
              setPage(1);
            }}
            className="w-full h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] focus:outline-none focus:ring-2 focus:ring-[#173451]"
          >
            <option value="ALL">All Supplier Types</option>
            {SUPPLIER_TYPES.map((st) => (
              <option key={st.value} value={st.value}>
                {st.label}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-3">
          <label
            htmlFor="mven-filter-status"
            className="block text-[11px] font-bold tracking-wide text-[#64748B] uppercase mb-1"
          >
            STATUS
          </label>
          <select
            id="mven-filter-status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE');
              setPage(1);
            }}
            className="w-full h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] focus:outline-none focus:ring-2 focus:ring-[#173451]"
          >
            <option value="ACTIVE">Active Only</option>
            <option value="INACTIVE">Inactive Only</option>
            <option value="ALL">All Suppliers</option>
          </select>
        </div>
      </section>

      <section aria-label="Supplier Summary KPIs" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white rounded-lg border border-[#DCE3EB] border-l-4 border-l-[#173451] px-4 py-3.5 shadow-sm">
          <div className="text-2xl font-extrabold text-[#173451] tabular-nums">{suppliers.length}</div>
          <div className="text-[11px] font-semibold tracking-wide text-[#64748B] uppercase mt-1">
            REGISTERED SUPPLIERS
          </div>
        </div>
        <div className="bg-white rounded-lg border border-[#DCE3EB] border-l-4 border-l-emerald-600 px-4 py-3.5 shadow-sm">
          <div className="text-2xl font-extrabold text-[#173451] tabular-nums">{activeCount}</div>
          <div className="text-[11px] font-semibold tracking-wide text-[#64748B] uppercase mt-1">
            ACTIVE SUPPLIERS
          </div>
        </div>
        <div className="bg-white rounded-lg border border-[#DCE3EB] border-l-4 border-l-[#F4A000] px-4 py-3.5 shadow-sm">
          <div className="text-2xl font-extrabold text-[#173451] tabular-nums">{gstRegisteredCount}</div>
          <div className="text-[11px] font-semibold tracking-wide text-[#64748B] uppercase mt-1">
            GSTIN REGISTERED
          </div>
        </div>
        <div className="bg-white rounded-lg border border-[#DCE3EB] border-l-4 border-l-slate-500 px-4 py-3.5 shadow-sm">
          <div className="text-2xl font-extrabold text-[#173451] tabular-nums">{manpowerCount}</div>
          <div className="text-[11px] font-semibold tracking-wide text-[#64748B] uppercase mt-1">
            MANPOWER SUPPLIERS
          </div>
        </div>
      </section>

      {confirmToggle && (
        <div role="alertdialog" aria-label="Confirm Supplier Status Change" className="bg-white rounded-lg border-2 border-[#F4A000] p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-[#1E293B]">
            {confirmToggle.isActive ? 'Deactivate' : 'Reactivate'} supplier{' '}
            <strong>{confirmToggle.name}</strong>?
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
        <div role="alertdialog" aria-label="Confirm Delete Supplier" className="bg-white rounded-lg border-2 border-red-400 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-[#1E293B]">
            Delete supplier <strong>{confirmDelete.name}</strong> permanently?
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
        aria-label="Registered Suppliers Table"
        className="bg-white rounded-lg border border-[#DCE3EB] shadow-sm overflow-hidden"
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-[#173451] text-white text-[11px] font-bold uppercase tracking-wider">
                <th className="py-3 px-3">CODE</th>
                <th className="py-3 px-3">SUPPLIER NAME</th>
                <th className="py-3 px-2.5">TYPE</th>
                <th className="py-3 px-2.5">GSTIN</th>
                <th className="py-3 px-2.5">LOCATION / PHONE</th>
                <th className="py-3 px-2.5">STATUS</th>
                <th className="py-3 px-3 text-right">ACTIONS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE3EB]">
              {pageRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 px-4 text-center">
                    <div className="text-sm font-bold text-[#1E293B]">No Suppliers Match Current Filters</div>
                    <p className="text-xs text-[#64748B] mt-1">
                      Register material, machinery, rental, or manpower suppliers for PO and GRN selection.
                    </p>
                  </td>
                </tr>
              ) : (
                pageRows.map((s) => (
                  <tr key={s.id} className={s.isActive ? 'hover:bg-slate-50/80' : 'bg-slate-50 opacity-75'}>
                    <td className="py-3 px-3 font-mono text-xs font-bold text-[#173451] whitespace-nowrap">
                      {s.vendorCode || '—'}
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-bold text-[#1E293B]">{s.name}</div>
                      {s.vendorType === 'MANPOWER_SUPPLIER' && (
                        <div className="text-xs text-amber-800">
                          {[s.manpowerCategory, s.skillTier, s.workerType].filter(Boolean).join(' • ')}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-2.5 text-xs text-[#1E293B]">
                      {SUPPLIER_TYPE_LABEL.get(s.vendorType || '') || s.vendorType || 'General Supplier'}
                    </td>
                    <td className="py-3 px-2.5 font-mono text-xs text-[#1E293B] whitespace-nowrap">
                      {s.gstNumber || '—'}
                    </td>
                    <td className="py-3 px-2.5 text-xs text-[#1E293B]">
                      <div>{s.phone || '—'}</div>
                      <div className="text-[#64748B]">{[s.city, s.state].filter(Boolean).join(', ')}</div>
                    </td>
                    <td className="py-3 px-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold ${
                            s.isActive
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {s.isActive ? 'ACTIVE' : 'INACTIVE'}
                        </span>
                        {canManageSuppliers && (
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDelete(null);
                              setConfirmToggle(s);
                            }}
                            aria-label={`Toggle supplier ${s.name}`}
                            className={`min-h-[32px] px-2 py-0.5 rounded border text-[11px] font-semibold ${
                              s.isActive
                                ? 'border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900'
                                : 'border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {s.isActive ? 'Deactivate' : 'Activate'}
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => openView(s)}
                          aria-label={`View supplier ${s.name}`}
                          className="min-h-[36px] px-2.5 py-1 rounded border border-[#DCE3EB] bg-white hover:bg-slate-100 text-xs font-semibold text-[#1E293B]"
                        >
                          View
                        </button>
                        {canManageSuppliers && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEdit(s)}
                              aria-label={`Edit supplier ${s.name}`}
                              className="min-h-[36px] px-2.5 py-1 rounded border border-[#DCE3EB] bg-white hover:bg-slate-100 text-xs font-semibold text-[#1E293B]"
                            >
                              Edit
                            </button>
                            {onDelete && (
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmToggle(null);
                                  setConfirmDelete(s);
                                }}
                                aria-label={`Delete supplier ${s.name}`}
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

        <div className="px-4 py-3 border-t border-[#DCE3EB] bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-3 text-xs text-[#64748B]">
          <div>
            Showing <strong className="text-[#1E293B]">{startIdx}–{endIdx}</strong> of{' '}
            <strong className="text-[#1E293B]">{filtered.length}</strong> suppliers
          </div>

          <nav aria-label="Supplier Pagination" className="flex items-center gap-1.5">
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
