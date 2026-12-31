import React, { useEffect, useState } from 'react';
import { AlertTriangle, Building2, CheckCircle2, Link2, Lock } from 'lucide-react';
import { api } from '../../../api/client';
import {
  BusinessPartyType,
  GST_REGEX,
  INDIAN_STATES,
  OrganizationAddressRecord,
  OrganizationReferenceSummary,
  PAN_REGEX,
  PARTY_TYPE_MAP,
  PARTY_TYPE_OPTIONS,
  PINCODE_REGEX,
  STATE_BY_CODE,
  isValidIndianMobile,
} from './organization.types';
import {
  OrganizationAttachmentManager,
  PendingOrganizationFile,
} from './OrganizationAttachmentManager';

export type OrganizationFormMode = 'add' | 'edit' | 'view' | 'delete';

interface FormState {
  organizationName: string;
  organizationType: BusinessPartyType;
  stateCode: string;
  panNumber: string;
  gstNumber: string;
  contactPerson: string;
  mobileNumber: string;
  email: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  pincode: string;
  isRetention: boolean;
  retentionPct: string;
  isTds: boolean;
  tdsPct: string;
  comments: string;
  status: 'ACTIVE' | 'INACTIVE';
}

const EMPTY_FORM: FormState = {
  organizationName: '',
  organizationType: 'CUSTOMER',
  stateCode: 'TN',
  panNumber: '',
  gstNumber: '',
  contactPerson: '',
  mobileNumber: '',
  email: '',
  addressLine1: '',
  addressLine2: '',
  city: '',
  pincode: '',
  isRetention: false,
  retentionPct: '',
  isTds: false,
  tdsPct: '',
  comments: '',
  status: 'ACTIVE',
};

function recordToForm(record: OrganizationAddressRecord): FormState {
  return {
    organizationName: record.organizationName,
    organizationType: record.organizationType,
    stateCode: record.stateCode,
    panNumber: record.panNumber,
    gstNumber: record.gstNumber || '',
    contactPerson: record.contactPerson,
    mobileNumber: record.mobileNumber,
    email: record.email,
    addressLine1: record.addressLine1,
    addressLine2: record.addressLine2 || '',
    city: record.city,
    pincode: record.pincode,
    isRetention: record.organizationType === 'CUSTOMER' && record.isRetention,
    retentionPct:
      record.organizationType === 'CUSTOMER' &&
      record.isRetention &&
      record.retentionPct !== null
        ? Number(record.retentionPct).toFixed(2)
        : '',
    isTds: record.organizationType === 'CUSTOMER' && record.isTds,
    tdsPct:
      record.organizationType === 'CUSTOMER' && record.isTds && record.tdsPct !== null
        ? Number(record.tdsPct).toFixed(2)
        : '',
    comments: record.comments || '',
    status: record.status || 'ACTIVE',
  };
}

function formatAuditDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

interface Props {
  initialMode: OrganizationFormMode;
  record: OrganizationAddressRecord | null;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  canManageStatus: boolean;
  canWriteAttachments: boolean;
  canDownloadAttachments: boolean;
  canManageSuppliers: boolean;
  onModeChange: (mode: OrganizationFormMode) => void;
  onRefreshRecord: (id: string) => Promise<void>;
  onSaved: (message: string, savedId?: string, savedStatus?: 'ACTIVE' | 'INACTIVE') => Promise<void>;
  onDeleted: (message: string) => Promise<void>;
  onCancel: () => void;
}

export function OrganizationForm({
  initialMode,
  record,
  canCreate,
  canUpdate,
  canDelete,
  canManageStatus,
  canWriteAttachments,
  canDownloadAttachments,
  canManageSuppliers,
  onModeChange,
  onRefreshRecord,
  onSaved,
  onDeleted,
  onCancel,
}: Props) {
  const [mode, setMode] = useState<OrganizationFormMode>(initialMode);
  const [form, setForm] = useState<FormState>(() => (record ? recordToForm(record) : EMPTY_FORM));
  const [pendingFiles, setPendingFiles] = useState<PendingOrganizationFile[]>([]);
  const [pendingTypeSwitch, setPendingTypeSwitch] = useState<BusinessPartyType | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [blockedRefs, setBlockedRefs] = useState<OrganizationReferenceSummary | null>(null);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    setError('');
    setBlockedRefs(null);
    setPendingTypeSwitch(null);
    if (record && mode !== 'add') {
      setForm(recordToForm(record));
      setPendingFiles([]);
    } else if (mode === 'add') {
      setForm(EMPTY_FORM);
      setPendingFiles([]);
    }
  }, [record, mode]);

  const isReadOnly = mode === 'view' || mode === 'delete';
  const isEditMode = mode === 'edit' && Boolean(record);
  const isCustomer = form.organizationType === 'CUSTOMER';
  const panGstLocked = Boolean(isEditMode && record?.references?.hasFinancialTransactions);

  const selectedTypeMeta = PARTY_TYPE_MAP.get(form.organizationType);

  const switchMode = (next: OrganizationFormMode) => {
    if (next === 'add' && !canCreate) return;
    if (next === 'edit' && (!canUpdate || !record)) return;
    if (next === 'delete' && (!canDelete || !record)) return;
    if (next === 'view' && !record) return;
    setError('');
    setInfoMsg('');
    setBlockedRefs(null);
    setMode(next);
    onModeChange(next);
  };

  const handleTypeSelect = (nextType: BusinessPartyType) => {
    if (isReadOnly) return;
    const hasDeductions =
      form.organizationType === 'CUSTOMER' &&
      nextType !== 'CUSTOMER' &&
      (form.isRetention || form.isTds || form.retentionPct.trim() !== '' || form.tdsPct.trim() !== '');

    if (hasDeductions) {
      setPendingTypeSwitch(nextType);
      return;
    }

    setForm((prev) => ({
      ...prev,
      organizationType: nextType,
      ...(nextType !== 'CUSTOMER'
        ? { isRetention: false, retentionPct: '', isTds: false, tdsPct: '' }
        : {}),
    }));
  };

  const confirmTypeSwitch = () => {
    if (!pendingTypeSwitch) return;
    const target = pendingTypeSwitch;
    setPendingTypeSwitch(null);
    setForm((prev) => ({
      ...prev,
      organizationType: target,
      isRetention: false,
      retentionPct: '',
      isTds: false,
      tdsPct: '',
    }));
  };

  const validateClientForm = (): string | null => {
    if (form.organizationName.trim().length < 2 || form.organizationName.trim().length > 150) {
      return 'Organization name must be between 2 and 150 characters.';
    }
    const cleanPan = form.panNumber.trim().toUpperCase();
    if (!PAN_REGEX.test(cleanPan)) {
      return 'PAN No must follow exact 10-character Indian PAN format (e.g. AABCV4512K).';
    }
    const cleanGst = form.gstNumber.trim().toUpperCase();
    const state = STATE_BY_CODE.get(form.stateCode);
    if (cleanGst) {
      if (!GST_REGEX.test(cleanGst)) {
        return 'GSTIN must be 15 valid uppercase alphanumeric characters (e.g. 33AABCV4512K1Z5).';
      }
      if (state && cleanGst.slice(0, 2) !== state.gstCode) {
        return `GSTIN state prefix (${cleanGst.slice(0, 2)}) must match selected State ${state.code} (GST ${state.gstCode}).`;
      }
      if (cleanGst.slice(2, 12) !== cleanPan) {
        return `PAN portion of GSTIN (${cleanGst.slice(2, 12)}) must match PAN No (${cleanPan}).`;
      }
    }
    if (form.contactPerson.trim().length < 2 || form.contactPerson.trim().length > 100) {
      return 'Contact Person is required (2–100 characters).';
    }
    if (!isValidIndianMobile(form.mobileNumber.trim())) {
      return 'Enter a valid 10-digit Indian mobile number (optional +91 prefix).';
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim()) || form.email.trim().length > 120) {
      return 'Enter a valid email address (max 120 characters).';
    }
    if (form.addressLine1.trim().length < 2) {
      return 'Address Line 1 is required.';
    }
    if (form.city.trim().length < 2) {
      return 'City is required.';
    }
    if (!PINCODE_REGEX.test(form.pincode.trim())) {
      return 'PIN Code must be a valid 6-digit Indian postal code.';
    }
    if (form.organizationType === 'CUSTOMER') {
      if (form.isRetention) {
        const val = Number(form.retentionPct);
        if (!Number.isFinite(val) || val <= 0 || val > 100) {
          return 'Retention % must be greater than 0 and up to 100 when Retention is enabled.';
        }
      }
      if (form.isTds) {
        const val = Number(form.tdsPct);
        if (!Number.isFinite(val) || val <= 0 || val > 100) {
          return 'TDS % must be greater than 0 and up to 100 when TDS Applicable is checked.';
        }
      }
    }
    if (form.comments.length > 4000) {
      return 'Comments cannot exceed 4,000 characters.';
    }
    return null;
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isReadOnly) return;
    setError('');
    setInfoMsg('');

    const validationErr = validateClientForm();
    if (validationErr) {
      setError(validationErr);
      return;
    }

    const cleanCustomer = form.organizationType === 'CUSTOMER';
    const payload = {
      organizationName: form.organizationName.trim(),
      organizationType: form.organizationType,
      stateCode: form.stateCode,
      panNumber: form.panNumber.trim().toUpperCase(),
      gstNumber: form.gstNumber.trim().toUpperCase() || null,
      contactPerson: form.contactPerson.trim(),
      mobileNumber: form.mobileNumber.trim(),
      email: form.email.trim().toLowerCase(),
      addressLine1: form.addressLine1.trim(),
      addressLine2: form.addressLine2.trim() || null,
      city: form.city.trim(),
      pincode: form.pincode.trim(),
      isRetention: cleanCustomer ? form.isRetention : false,
      retentionPct: cleanCustomer && form.isRetention ? Number(Number(form.retentionPct).toFixed(2)) : null,
      isTds: cleanCustomer ? form.isTds : false,
      tdsPct: cleanCustomer && form.isTds ? Number(Number(form.tdsPct).toFixed(2)) : null,
      comments: form.comments.trim() || null,
      status: form.status,
    };

    setSaving(true);
    try {
      if (isEditMode && record) {
        await api.put(`/v1/organizations/${record.id}`, payload);
        await onSaved(`Updated "${payload.organizationName}" successfully.`, record.id, form.status);
      } else {
        const res = await api.post('/v1/organizations', payload);
        const createdId = res.data?.data?.id as string | undefined;

        if (createdId && pendingFiles.length > 0) {
          const fd = new FormData();
          pendingFiles.forEach((p) => {
            fd.append('attachments', p.file);
            fd.append('documentLabels', p.documentLabel || '');
          });
          try {
            await api.post(`/v1/organizations/${createdId}/attachments`, fd, {
              headers: { 'Content-Type': 'multipart/form-data' },
            });
          } catch (uploadErr: unknown) {
            const msg =
              (uploadErr as { response?: { data?: { error?: string } } })?.response?.data?.error ||
              'Attachment upload failed.';
            await onSaved(
              `Organization "${payload.organizationName}" created, but queued attachment upload failed: ${msg}`,
              createdId,
              form.status
            );
            return;
          }
        }

        await onSaved(`Added "${payload.organizationName}" to Organization Address Detail.`, createdId, form.status);
      }
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        'Failed to save organization record.';
      setError(msg);
    } finally {
      setSaving(false);
    }
  };

  const handlePermanentDelete = async () => {
    if (!record) return;
    setError('');
    setBlockedRefs(null);
    setSaving(true);
    try {
      await api.delete(`/v1/organizations/${record.id}`);
      await onDeleted(`Permanently deleted "${record.organizationName}".`);
    } catch (err: unknown) {
      const data = (err as {
        response?: {
          status?: number;
          data?: { error?: string; code?: string; references?: OrganizationReferenceSummary };
        };
      })?.response?.data;
      if (data?.code === 'REFERENCED_IN_TRANSACTIONS' && data.references) {
        setBlockedRefs(data.references);
      }
      setError(data?.error || 'Unable to delete organization record.');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (nextStatus: 'ACTIVE' | 'INACTIVE') => {
    if (!record) return;
    setError('');
    setSaving(true);
    try {
      await api.patch(`/v1/organizations/${record.id}/status`, { status: nextStatus });
      setBlockedRefs(null);
      await onSaved(
        `${nextStatus === 'INACTIVE' ? 'Deactivated' : 'Reactivated'} "${record.organizationName}".`,
        record.id
      );
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        'Failed to update status.';
      setError(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleSyncToVendor = async () => {
    if (!record) return;
    setError('');
    setInfoMsg('');
    setSaving(true);
    try {
      await api.post(`/v1/organizations/${record.id}/link-vendor`, { projectId: null });
      await onRefreshRecord(record.id);
      setInfoMsg(`Linked "${record.organizationName}" to Operational Supplier Master.`);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        'Failed to sync supplier link.';
      setError(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-white rounded-lg border border-[#DCE3EB] shadow-sm overflow-hidden">
      {/* Dark Navy Form Header */}
      <div className="bg-[#173451] text-white px-5 py-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold tracking-tight">
            Organization Address Detail —{' '}
            {mode === 'add'
              ? 'Add New Organization'
              : mode === 'edit'
                ? 'Update Record'
                : mode === 'delete'
                  ? 'Delete Record'
                  : 'View Read-Only'}
          </h2>
          <p className="text-xs text-slate-300 mt-1">
            Masters &rsaquo; Organization Address Detail &nbsp;•&nbsp; Construction Billing &amp; GST Party Register
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`px-3 py-1 rounded-full text-xs font-bold ${
              form.status === 'INACTIVE'
                ? 'bg-red-100 text-red-900'
                : 'bg-emerald-100 text-emerald-900'
            }`}
          >
            {form.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE'}
          </span>
          <span className="px-3.5 py-1.5 rounded-full bg-[#332B1A] border border-[#F4A000] text-[#FCD34D] text-xs font-bold">
            Type: {selectedTypeMeta?.label || form.organizationType}{' '}
            {isCustomer ? '(Conditional Fields Active)' : '(Standard Fields)'}
          </span>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="p-5 space-y-5">
        {error && (
          <div role="alert" className="p-3.5 rounded-lg border border-red-300 bg-red-50 text-xs text-red-900 space-y-1">
            <div className="flex items-start gap-2 font-semibold">
              <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
            {blockedRefs && (
              <div className="pl-6 text-[11px] text-red-800">
                Historical transactions exist for this record, so it cannot be permanently deleted. You can mark it <strong>Inactive</strong> via Status instead.
              </div>
            )}
          </div>
        )}

        {infoMsg && (
          <div role="status" className="p-3 rounded-lg border border-emerald-300 bg-emerald-50 text-xs font-semibold text-emerald-900 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
            <span>{infoMsg}</span>
          </div>
        )}

        {/* Confirmation Modal/Callout when switching away from Customer with Deductions entered */}
        {pendingTypeSwitch && (
          <div role="alertdialog" aria-label="Confirm Organization Type Change" className="p-4 rounded-lg border-2 border-[#F4A000] bg-amber-50 space-y-2">
            <div className="text-xs font-bold text-[#173451]">
              Changing Organization Type away from Customer will clear your entered Retention &amp; TDS settings.
            </div>
            <p className="text-xs text-[#64748B]">
              Non-customer parties do not carry customer billing deductions. Confirm to switch to{' '}
              <strong>{PARTY_TYPE_MAP.get(pendingTypeSwitch)?.label}</strong> and clear Retention/TDS values?
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={confirmTypeSwitch}
                className="min-h-[38px] px-3 py-1.5 rounded bg-[#173451] text-white text-xs font-bold"
              >
                Confirm Change &amp; Clear Deductions
              </button>
              <button
                type="button"
                onClick={() => setPendingTypeSwitch(null)}
                className="min-h-[38px] px-3 py-1.5 rounded border border-[#DCE3EB] bg-white text-[#1E293B] text-xs font-semibold"
              >
                Keep Customer Type
              </button>
            </div>
          </div>
        )}

        {/* Standalone Delete Confirmation Panel */}
        {mode === 'delete' && record && (
          <div className="p-4 rounded-lg border border-red-300 bg-red-50/70 space-y-3">
            <div className="text-sm font-bold text-red-900">
              Delete "{record.organizationName}"
            </div>
            <p className="text-xs text-red-800">
              Confirm permanent deletion of this Organization Address Detail record. Records referenced
              in Projects, Contracts, or Bills cannot be deleted.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={handlePermanentDelete}
                className="min-h-[40px] px-4 py-2 rounded bg-red-700 hover:bg-red-800 text-white text-xs font-bold"
              >
                Confirm Delete
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={onCancel}
                className="min-h-[40px] px-4 py-2 rounded border border-[#DCE3EB] bg-white hover:bg-slate-100 text-[#1E293B] text-xs font-bold"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Row 1: Name of Organization, Type, State Code, Status */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          <div className="md:col-span-4">
            <label htmlFor="org-name" className="block text-xs font-bold text-[#1E293B] mb-1">
              Name of the Organization <span className="text-red-600">*</span>
            </label>
            <input
              id="org-name"
              required
              maxLength={150}
              disabled={isReadOnly}
              value={form.organizationName}
              onChange={(e) => setForm({ ...form, organizationName: e.target.value })}
              placeholder="e.g. Vaigai Infra Developers Pvt Ltd"
              className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
            />
          </div>

          <div className="md:col-span-3">
            <label htmlFor="org-type" className="block text-xs font-bold text-[#1E293B] mb-1">
              Type <span className="text-red-600">*</span>
            </label>
            <select
              id="org-type"
              disabled={isReadOnly}
              value={form.organizationType}
              onChange={(e) => handleTypeSelect(e.target.value as BusinessPartyType)}
              className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
            >
              {PARTY_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
              {form.organizationType === 'SUPPLIER' && (
                <option value="SUPPLIER">Supplier (Legacy)</option>
              )}
            </select>
          </div>

          <div className="md:col-span-3">
            <label htmlFor="org-state" className="block text-xs font-bold text-[#1E293B] mb-1">
              State Code <span className="text-red-600">*</span>
            </label>
            <select
              id="org-state"
              disabled={isReadOnly}
              value={form.stateCode}
              onChange={(e) => setForm({ ...form, stateCode: e.target.value })}
              className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
            >
              {INDIAN_STATES.map((st) => (
                <option key={st.code} value={st.code}>
                  {st.code} — {st.name} (GST {st.gstCode})
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <label htmlFor="org-status" className="block text-xs font-bold text-[#1E293B] mb-1">
              Status <span className="text-red-600">*</span>
            </label>
            <select
              id="org-status"
              disabled={isReadOnly}
              value={form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value as 'ACTIVE' | 'INACTIVE' })}
              className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm font-semibold text-[#1E293B] disabled:bg-slate-50"
            >
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
            </select>
          </div>
        </div>

        {/* Row 2: PAN No, GST No, Contact Person, Mobile# */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          <div className="md:col-span-3">
            <label htmlFor="org-pan" className="flex items-center justify-between text-xs font-bold text-[#1E293B] mb-1">
              <span>
                PAN No <span className="text-red-600">*</span>
              </span>
              {panGstLocked && (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-800">
                  <Lock className="w-3 h-3" aria-hidden="true" /> Locked
                </span>
              )}
            </label>
            <input
              id="org-pan"
              required
              maxLength={10}
              disabled={isReadOnly || panGstLocked}
              value={form.panNumber}
              onChange={(e) => setForm({ ...form, panNumber: e.target.value.toUpperCase() })}
              placeholder="AABCV4512K"
              className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white font-mono text-sm uppercase text-[#1E293B] disabled:bg-slate-50"
            />
          </div>

          <div className="md:col-span-3">
            <label htmlFor="org-gst" className="block text-xs font-bold text-[#1E293B] mb-1">
              GST No
            </label>
            <input
              id="org-gst"
              maxLength={15}
              disabled={isReadOnly || panGstLocked}
              value={form.gstNumber}
              onChange={(e) => setForm({ ...form, gstNumber: e.target.value.toUpperCase() })}
              placeholder="33AABCV4512K1Z5"
              className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white font-mono text-sm uppercase text-[#1E293B] disabled:bg-slate-50"
            />
          </div>

          <div className="md:col-span-3">
            <label htmlFor="org-contact" className="block text-xs font-bold text-[#1E293B] mb-1">
              Contact Person <span className="text-red-600">*</span>
            </label>
            <input
              id="org-contact"
              required
              maxLength={100}
              disabled={isReadOnly}
              value={form.contactPerson}
              onChange={(e) => setForm({ ...form, contactPerson: e.target.value })}
              placeholder="Senthil Nathan"
              className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
            />
          </div>

          <div className="md:col-span-3">
            <label htmlFor="org-mobile" className="block text-xs font-bold text-[#1E293B] mb-1">
              Mobile# <span className="text-red-600">*</span>
            </label>
            <input
              id="org-mobile"
              required
              type="tel"
              disabled={isReadOnly}
              value={form.mobileNumber}
              onChange={(e) => setForm({ ...form, mobileNumber: e.target.value })}
              placeholder="+91 9842156780"
              className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
            />
          </div>
        </div>

        {/* Row 3: Email Address, Address Line 1, Address Line 2, City & PIN Code */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          <div className="md:col-span-3">
            <label htmlFor="org-email" className="block text-xs font-bold text-[#1E293B] mb-1">
              Email Address <span className="text-red-600">*</span>
            </label>
            <input
              id="org-email"
              required
              type="email"
              maxLength={120}
              disabled={isReadOnly}
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              placeholder="billing@vaigaiinfra.in"
              className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
            />
          </div>

          <div className="md:col-span-3">
            <label htmlFor="org-addr1" className="block text-xs font-bold text-[#1E293B] mb-1">
              Address Line 1 <span className="text-red-600">*</span>
            </label>
            <input
              id="org-addr1"
              required
              maxLength={250}
              disabled={isReadOnly}
              value={form.addressLine1}
              onChange={(e) => setForm({ ...form, addressLine1: e.target.value })}
              placeholder="42 Bypass Road"
              className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
            />
          </div>

          <div className="md:col-span-3">
            <label htmlFor="org-addr2" className="block text-xs font-bold text-[#1E293B] mb-1">
              Address Line 2
            </label>
            <input
              id="org-addr2"
              maxLength={250}
              disabled={isReadOnly}
              value={form.addressLine2}
              onChange={(e) => setForm({ ...form, addressLine2: e.target.value })}
              placeholder="Vandiyur"
              className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
            />
          </div>

          <div className="md:col-span-3 grid grid-cols-5 gap-2">
            <div className="col-span-3">
              <label htmlFor="org-city" className="block text-xs font-bold text-[#1E293B] mb-1">
                City <span className="text-red-600">*</span>
              </label>
              <input
                id="org-city"
                required
                maxLength={100}
                disabled={isReadOnly}
                value={form.city}
                onChange={(e) => setForm({ ...form, city: e.target.value })}
                placeholder="Madurai"
                className="w-full min-h-[44px] px-2.5 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
              />
            </div>
            <div className="col-span-2">
              <label htmlFor="org-pincode" className="block text-xs font-bold text-[#1E293B] mb-1">
                PIN Code <span className="text-red-600">*</span>
              </label>
              <input
                id="org-pincode"
                required
                maxLength={6}
                disabled={isReadOnly}
                value={form.pincode}
                onChange={(e) => setForm({ ...form, pincode: e.target.value.replace(/\D/g, '') })}
                placeholder="625020"
                className="w-full min-h-[44px] px-2.5 py-2 rounded-md border border-[#DCE3EB] bg-white font-mono text-sm text-[#1E293B] disabled:bg-slate-50"
              />
            </div>
          </div>
        </div>

        {/* Conditional Customer Billing Deductions Amber Box matching PDF Page 2 */}
        {isCustomer && (
          <div className="rounded-lg border-2 border-[#F4A000] bg-[#FFFBEB] p-4 space-y-3">
            <div className="text-xs font-extrabold tracking-wide text-[#92400E] uppercase">
              CUSTOMER BILLING DEDUCTIONS (DISPLAYED ONLY WHEN TYPE = CUSTOMER)
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-2 text-sm font-bold text-[#1E293B] cursor-pointer">
                  <input
                    id="org-is-retention"
                    type="checkbox"
                    disabled={isReadOnly}
                    checked={form.isRetention}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        isRetention: e.target.checked,
                        retentionPct: e.target.checked ? prev.retentionPct : '',
                      }))
                    }
                    className="w-4 h-4 rounded border-slate-400 text-[#173451] focus:ring-[#F4A000]"
                  />
                  <span>Retention</span>
                </label>

                {form.isRetention && (
                  <div className="inline-flex items-center gap-2">
                    <span className="text-xs text-[#64748B]" aria-hidden="true">→</span>
                    <label htmlFor="org-retention-pct" className="text-xs font-semibold text-[#1E293B]">
                      Retention %
                    </label>
                    <input
                      id="org-retention-pct"
                      type="number"
                      step="0.01"
                      min="0.01"
                      max="100"
                      required
                      disabled={isReadOnly}
                      value={form.retentionPct}
                      onChange={(e) => setForm({ ...form, retentionPct: e.target.value })}
                      placeholder="5.00"
                      className="w-24 min-h-[40px] px-2.5 py-1.5 rounded border border-[#F4A000] bg-white font-bold text-sm text-[#1E293B] text-right disabled:bg-slate-50"
                    />
                    <span className="text-xs font-bold text-[#64748B]">%</span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-2 text-sm font-bold text-[#1E293B] cursor-pointer">
                  <input
                    id="org-is-tds"
                    type="checkbox"
                    disabled={isReadOnly}
                    checked={form.isTds}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        isTds: e.target.checked,
                        tdsPct: e.target.checked ? prev.tdsPct : '',
                      }))
                    }
                    className="w-4 h-4 rounded border-slate-400 text-[#173451] focus:ring-[#F4A000]"
                  />
                  <span>TDS Applicable</span>
                </label>

                {form.isTds && (
                  <div className="inline-flex items-center gap-2">
                    <span className="text-xs text-[#64748B]" aria-hidden="true">→</span>
                    <label htmlFor="org-tds-pct" className="text-xs font-semibold text-[#1E293B]">
                      TDS %
                    </label>
                    <input
                      id="org-tds-pct"
                      type="number"
                      step="0.01"
                      min="0.01"
                      max="100"
                      required
                      disabled={isReadOnly}
                      value={form.tdsPct}
                      onChange={(e) => setForm({ ...form, tdsPct: e.target.value })}
                      placeholder="2.00"
                      className="w-24 min-h-[40px] px-2.5 py-1.5 rounded border border-[#F4A000] bg-white font-bold text-sm text-[#1E293B] text-right disabled:bg-slate-50"
                    />
                    <span className="text-xs font-bold text-[#64748B]">%</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Comments (Long Description) */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <label htmlFor="org-comments" className="block text-xs font-bold text-[#1E293B]">
              Comments (Long Description)
            </label>
            <span className="text-[11px] text-[#64748B]">{form.comments.length} / 4000</span>
          </div>
          <textarea
            id="org-comments"
            rows={3}
            maxLength={4000}
            disabled={isReadOnly}
            value={form.comments}
            onChange={(e) => setForm({ ...form, comments: e.target.value })}
            placeholder="Credit terms, billing instructions, defect liability retention rules, site contact notes..."
            className="w-full px-3 py-2.5 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
          />
        </div>

        {/* Document Attachments matching PDF Page 2 */}
        <OrganizationAttachmentManager
          organizationId={mode === 'add' ? null : record?.id}
          attachments={mode === 'add' ? [] : record?.attachments || []}
          pendingFiles={pendingFiles}
          onAddPendingFiles={(items) => setPendingFiles((prev) => [...prev, ...items])}
          onRemovePendingFile={(tempId) =>
            setPendingFiles((prev) => prev.filter((item) => item.tempId !== tempId))
          }
          onUploaded={async () => {
            if (record) await onRefreshRecord(record.id);
          }}
          onDeleted={async () => {
            if (record) await onRefreshRecord(record.id);
          }}
          readOnly={isReadOnly}
          canWriteAttachments={canWriteAttachments}
          canDownload={canDownloadAttachments}
        />

        {/* Linked BillX Transaction Usage & Quick Supplier Sync (when existing record is loaded) */}
        {record && mode !== 'add' && (
          <div className="rounded-lg border border-[#DCE3EB] bg-[#F8FAFC] p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs">
              <Building2 className="w-4 h-4 text-[#173451] shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <div className="font-bold text-[#173451]">Cross-Module BillX Usage</div>
                <div className="text-[#64748B] mt-0.5">
                  Projects: <strong>{record.references?.projectsCount ?? 0}</strong> &nbsp;•&nbsp; Contracts:{' '}
                  <strong>{record.references?.contractsCount ?? 0}</strong> &nbsp;•&nbsp; RA Bills:{' '}
                  <strong>{record.references?.raBillsCount ?? 0}</strong> &nbsp;•&nbsp; Supplier Profiles:{' '}
                  <strong>{record.references?.vendorsCount ?? 0}</strong> &nbsp;•&nbsp; PO/GRN/Expenses:{' '}
                  <strong>
                    {(record.references?.purchaseOrdersCount ?? 0) +
                      (record.references?.grnsCount ?? 0) +
                      (record.references?.expensesCount ?? 0)}
                  </strong>
                </div>
              </div>
            </div>

            {record.organizationType === 'SUB_CONTRACTOR' &&
              canManageSuppliers && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSyncToVendor}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded border border-[#173451] bg-white hover:bg-slate-100 text-xs font-bold text-[#173451]"
                >
                  <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {(record.vendors?.length || 0) > 0
                      ? 'Sync Updated Details to Supplier Master'
                      : 'Link to Operational Supplier Master'}
                  </span>
                </button>
              )}
          </div>
        )}

        {/* Audit & Bottom Action Footer matching PDF Page 2 */}
        <div className="pt-3 border-t border-[#DCE3EB] flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-[#64748B]">
            {record && mode !== 'add' ? (
              <>
                Created by <strong className="text-[#1E293B]">{record.createdBy?.name || 'system'}</strong> on{' '}
                {formatAuditDate(record.createdAt)} &nbsp;|&nbsp; Last updated by{' '}
                <strong className="text-[#1E293B]">{record.updatedBy?.name || 'system'}</strong> on{' '}
                {formatAuditDate(record.updatedAt)}
              </>
            ) : (
              <span>New compliance record — audit timestamp recorded automatically on save.</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {mode === 'add' && canCreate && (
              <button
                type="submit"
                disabled={saving}
                className="min-h-[42px] px-5 py-2 rounded-md bg-[#173451] hover:bg-slate-800 text-white text-xs font-bold disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save (Add)'}
              </button>
            )}

            {mode === 'edit' && canUpdate && (
              <button
                type="submit"
                disabled={saving}
                className="min-h-[42px] px-5 py-2 rounded-md bg-[#F4A000] hover:bg-amber-500 text-[#173451] text-xs font-extrabold disabled:opacity-50"
              >
                {saving ? 'Updating...' : 'Update'}
              </button>
            )}

            {record && mode !== 'delete' && canDelete && (
              <button
                type="button"
                onClick={() => switchMode('delete')}
                className="min-h-[42px] px-4 py-2 rounded-md border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-bold"
              >
                Delete
              </button>
            )}

            <button
              type="button"
              onClick={onCancel}
              className="min-h-[42px] px-4 py-2 rounded-md border border-[#DCE3EB] bg-white hover:bg-slate-100 text-[#1E293B] text-xs font-bold"
            >
              Cancel
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
