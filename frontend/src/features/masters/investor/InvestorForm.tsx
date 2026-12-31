import React, { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { api } from '../../../api/client';
import {
  GST_REGEX,
  INDIA_STATES,
  INDIA_STATE_GST_MAP,
  INVESTOR_COUNTRIES,
  INVESTOR_TYPE_MAP,
  INVESTOR_TYPE_OPTIONS,
  InvestorAddressRecord,
  InvestorTypeValue,
  OVERSEAS_STATES_BY_COUNTRY,
  PAN_REGEX,
  isValidInvestorMobile,
} from './investor.types';
import { InvestorAttachmentManager, PendingInvestorFile } from './InvestorAttachmentManager';

export type InvestorFormMode = 'add' | 'edit' | 'view' | 'delete';

interface FormState {
  organizationName: string;
  investorType: InvestorTypeValue;
  panNumber: string;
  gstNumber: string;
  contactPerson: string;
  mobileNumber: string;
  emailAddress: string;
  addressLine1: string;
  addressLine2City: string;
  state: string;
  country: string;
  tdsApplicable: boolean;
  tdsPercentage: string;
  comments: string;
  status: 'ACTIVE' | 'INACTIVE';
}

const EMPTY_FORM: FormState = {
  organizationName: '',
  investorType: 'COMPANY',
  panNumber: '',
  gstNumber: '',
  contactPerson: '',
  mobileNumber: '',
  emailAddress: '',
  addressLine1: '',
  addressLine2City: '',
  state: 'Tamil Nadu',
  country: 'India',
  tdsApplicable: false,
  tdsPercentage: '',
  comments: '',
  status: 'ACTIVE',
};

function recordToForm(record: InvestorAddressRecord): FormState {
  return {
    organizationName: record.organizationName,
    investorType: record.investorType || 'COMPANY',
    panNumber: record.panNumber || '',
    gstNumber: record.gstNumber || '',
    contactPerson: record.contactPerson || '',
    mobileNumber: record.mobileNumber || '',
    emailAddress: record.emailAddress || '',
    addressLine1: record.addressLine1 || '',
    addressLine2City: record.addressLine2City || '',
    state: record.state || 'Tamil Nadu',
    country: record.country || 'India',
    tdsApplicable: Boolean(record.tdsApplicable),
    tdsPercentage:
      record.tdsApplicable && record.tdsPercentage !== null && record.tdsPercentage !== undefined
        ? Number(record.tdsPercentage).toFixed(2)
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
  initialMode: InvestorFormMode;
  record: InvestorAddressRecord | null;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  canManageStatus: boolean;
  canWriteAttachments: boolean;
  canDownloadAttachments: boolean;
  onModeChange: (mode: InvestorFormMode) => void;
  onRefreshRecord: (id: string) => Promise<void>;
  onSaved: (message: string, savedStatus?: 'ACTIVE' | 'INACTIVE') => Promise<void>;
  onDeleted: (message: string) => Promise<void>;
  onCancel: () => void;
}

export function InvestorForm({
  initialMode,
  record,
  canCreate,
  canUpdate,
  canDelete,
  canManageStatus,
  canWriteAttachments,
  canDownloadAttachments,
  onModeChange,
  onRefreshRecord,
  onSaved,
  onDeleted,
  onCancel,
}: Props) {
  const [mode, setMode] = useState<InvestorFormMode>(initialMode);
  const [form, setForm] = useState<FormState>(() => (record ? recordToForm(record) : EMPTY_FORM));
  const [pendingFiles, setPendingFiles] = useState<PendingInvestorFile[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [referencedDeleteBlocked, setReferencedDeleteBlocked] = useState(false);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    setError('');
    setReferencedDeleteBlocked(false);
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
  const typeLabel = INVESTOR_TYPE_MAP.get(form.investorType)?.label || form.investorType;

  const stateOptionsForCountry =
    form.country === 'India'
      ? INDIA_STATES.map((s) => s.name)
      : OVERSEAS_STATES_BY_COUNTRY[form.country] || ['Overseas Jurisdiction'];

  const handleCountryChange = (nextCountry: string) => {
    const nextStates =
      nextCountry === 'India'
        ? INDIA_STATES.map((s) => s.name)
        : OVERSEAS_STATES_BY_COUNTRY[nextCountry] || ['Overseas Jurisdiction'];
    setForm((prev) => ({
      ...prev,
      country: nextCountry,
      state: nextStates[0] || '',
    }));
  };

  const switchMode = (next: InvestorFormMode) => {
    if (next === 'add' && !canCreate) return;
    if (next === 'edit' && (!canUpdate || !record)) return;
    if (next === 'delete' && (!canDelete || !record)) return;
    if (next === 'view' && !record) return;
    setError('');
    setReferencedDeleteBlocked(false);
    setMode(next);
    onModeChange(next);
  };

  const validateClientForm = (): string | null => {
    if (form.organizationName.trim().length < 2 || form.organizationName.trim().length > 150) {
      return 'Name of the Organization must be between 2 and 150 characters.';
    }
    const cleanPan = form.panNumber.trim().toUpperCase();
    if (!PAN_REGEX.test(cleanPan)) {
      return 'PAN No must follow exact 10-character Indian PAN format (e.g. AABCP8912K).';
    }
    const cleanGst = form.gstNumber.trim().toUpperCase();
    if (cleanGst) {
      if (!GST_REGEX.test(cleanGst)) {
        return 'GST No must be 15 valid uppercase alphanumeric characters (e.g. 33AABCP8912K1Z4).';
      }
      if (cleanGst.slice(2, 12) !== cleanPan) {
        return `PAN inside GSTIN (${cleanGst.slice(2, 12)}) must match PAN No (${cleanPan}).`;
      }
      if (form.country === 'India') {
        const expectedGstCode = INDIA_STATE_GST_MAP.get(form.state.trim().toLowerCase());
        if (expectedGstCode && cleanGst.slice(0, 2) !== expectedGstCode) {
          return `GSTIN state code (${cleanGst.slice(0, 2)}) must match ${form.state} (GST ${expectedGstCode}).`;
        }
      }
    }
    if (form.contactPerson.trim().length < 2 || form.contactPerson.trim().length > 100) {
      return 'Contact Person is required (2–100 characters).';
    }
    if (!isValidInvestorMobile(form.mobileNumber.trim(), form.country)) {
      return form.country === 'India'
        ? 'Enter a valid 10-digit Indian mobile number (optional +91 prefix).'
        : 'Enter a valid international contact number (8–15 digits).';
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.emailAddress.trim()) || form.emailAddress.trim().length > 120) {
      return 'Enter a valid Email Address (max 120 characters).';
    }
    if (form.addressLine1.trim().length < 2) {
      return 'Address Line 1 is required.';
    }
    if (form.addressLine2City.trim().length < 2) {
      return 'Address Line 2 & City is required.';
    }
    if (form.state.trim().length < 2) {
      return 'State is required.';
    }
    if (form.country.trim().length < 2) {
      return 'Country is required.';
    }
    if (form.tdsApplicable) {
      const val = Number(form.tdsPercentage);
      if (!Number.isFinite(val) || val < 0.01 || val > 100) {
        return 'TDS % is required and must be between 0.01% and 100.00% when TDS Applicable is checked.';
      }
    }
    return null;
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isReadOnly) return;
    setError('');

    const validationErr = validateClientForm();
    if (validationErr) {
      setError(validationErr);
      return;
    }

    const payload = {
      organizationName: form.organizationName.trim(),
      investorType: form.investorType,
      panNumber: form.panNumber.trim().toUpperCase(),
      gstNumber: form.gstNumber.trim().toUpperCase() || null,
      contactPerson: form.contactPerson.trim(),
      mobileNumber: form.mobileNumber.trim(),
      emailAddress: form.emailAddress.trim().toLowerCase(),
      addressLine1: form.addressLine1.trim(),
      addressLine2City: form.addressLine2City.trim(),
      state: form.state.trim(),
      country: form.country.trim(),
      tdsApplicable: form.tdsApplicable,
      tdsPercentage: form.tdsApplicable ? Number(Number(form.tdsPercentage).toFixed(2)) : null,
      comments: form.comments.trim() || null,
      status: form.status,
    };

    setSaving(true);
    try {
      if (isEditMode && record) {
        await api.put(`/v1/investors/${record.id}`, payload);
        await onSaved(`Updated investor "${payload.organizationName}" successfully.`, form.status);
      } else {
        const res = await api.post('/v1/investors', payload);
        const createdId = res.data?.data?.id as string | undefined;

        if (createdId && pendingFiles.length > 0) {
          const fd = new FormData();
          pendingFiles.forEach((p) => {
            fd.append('attachments', p.file);
            fd.append('documentLabels', p.documentLabel || '');
          });
          try {
            await api.post(`/v1/investors/${createdId}/attachments`, fd, {
              headers: { 'Content-Type': 'multipart/form-data' },
            });
          } catch (uploadErr: unknown) {
            const msg =
              (uploadErr as { response?: { data?: { error?: string } } })?.response?.data?.error ||
              'Attachment upload failed.';
            await onSaved(
              `Investor "${payload.organizationName}" created, but attachment upload failed: ${msg}`,
              form.status
            );
            return;
          }
        }

        await onSaved(`Added "${payload.organizationName}" to Investor Address Detail.`, form.status);
      }
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        'Failed to save investor record.';
      setError(msg);
    } finally {
      setSaving(false);
    }
  };

  const handlePermanentDelete = async () => {
    if (!record) return;
    setError('');
    setReferencedDeleteBlocked(false);
    setSaving(true);
    try {
      await api.delete(`/v1/investors/${record.id}`);
      await onDeleted(`Permanently deleted "${record.organizationName}".`);
    } catch (err: unknown) {
      const data = (err as {
        response?: { status?: number; data?: { error?: string; code?: string } };
      })?.response?.data;
      if (data?.code === 'REFERENCED_IN_INVESTMENTS') {
        setReferencedDeleteBlocked(true);
      }
      setError(data?.error || 'Unable to delete investor record.');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (nextStatus: 'ACTIVE' | 'INACTIVE') => {
    if (!record) return;
    setError('');
    setSaving(true);
    try {
      await api.patch(`/v1/investors/${record.id}/status`, { status: nextStatus });
      setReferencedDeleteBlocked(false);
      await onSaved(
        `${nextStatus === 'INACTIVE' ? 'Deactivated' : 'Reactivated'} "${record.organizationName}".`
      );
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        'Failed to update investor status.';
      setError(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-white rounded-lg border border-[#DCE3EB] shadow-sm overflow-hidden">
      {/* Dark Navy Header */}
      <div className="bg-[#173451] text-white px-5 py-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold tracking-tight">
            Investor Address Detail —{' '}
            {mode === 'add'
              ? 'Add New Investor'
              : mode === 'edit'
                ? 'Update Record'
                : mode === 'delete'
                  ? 'Delete Record'
                  : 'View Read-Only'}
          </h2>
          <p className="text-xs text-slate-300 mt-1">
            Masters &rsaquo; Investor Address Detail &nbsp;•&nbsp; Equity &amp; Project Finance Investor Register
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
          <span className="px-3.5 py-1.5 rounded-full bg-sky-100 text-[#173451] text-xs font-bold">
            Type: {typeLabel} • {form.tdsApplicable ? 'TDS Applicable Enabled' : 'TDS Not Applicable'}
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
            {referencedDeleteBlocked && (
              <div className="pl-6 text-[11px] text-red-800">
                Project investment records exist for this investor, so it cannot be permanently deleted. Mark its Status as <strong>Inactive</strong> instead.
              </div>
            )}
          </div>
        )}

        {mode === 'delete' && record && (
          <div className="p-4 rounded-lg border border-red-300 bg-red-50/70 space-y-3">
            <div className="text-sm font-bold text-red-900">
              Delete "{record.organizationName}"
            </div>
            <p className="text-xs text-red-800">
              Confirm permanent deletion of this Investor Address Detail record. Records referenced in
              project investments cannot be deleted.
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

        {/* Row 1: Name of the Organization *, Type *, PAN No *, Status * */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          <div className="md:col-span-4">
            <label htmlFor="inv-name" className="block text-xs font-bold text-[#1E293B] mb-1">
              Name of the Organization <span className="text-red-600">*</span>
            </label>
            <input
              id="inv-name"
              required
              maxLength={150}
              disabled={isReadOnly}
              value={form.organizationName}
              onChange={(e) => setForm({ ...form, organizationName: e.target.value })}
              placeholder="e.g. Pandiyan Capital Holdings Pvt Ltd"
              className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
            />
          </div>

          <div className="md:col-span-3">
            <label htmlFor="inv-type" className="block text-xs font-bold text-[#1E293B] mb-1">
              Type <span className="text-red-600">*</span>
            </label>
            <select
              id="inv-type"
              disabled={isReadOnly}
              value={form.investorType}
              onChange={(e) => setForm({ ...form, investorType: e.target.value as InvestorTypeValue })}
              className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
            >
              {INVESTOR_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <label htmlFor="inv-pan" className="block text-xs font-bold text-[#1E293B] mb-1">
              PAN No <span className="text-red-600">*</span>
            </label>
            <input
              id="inv-pan"
              required
              maxLength={10}
              disabled={isReadOnly}
              value={form.panNumber}
              onChange={(e) => setForm({ ...form, panNumber: e.target.value.toUpperCase() })}
              placeholder="AABCP8912K"
              className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white font-mono text-sm uppercase text-[#1E293B] disabled:bg-slate-50"
            />
          </div>

          <div className="md:col-span-2">
            <label htmlFor="inv-status" className="block text-xs font-bold text-[#1E293B] mb-1">
              Status <span className="text-red-600">*</span>
            </label>
            <select
              id="inv-status"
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

        {/* Row 2: GST No, Contact Person *, Mobile# *, Email Address * */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          <div className="md:col-span-3">
            <label htmlFor="inv-gst" className="block text-xs font-bold text-[#1E293B] mb-1">
              GST No
            </label>
            <input
              id="inv-gst"
              maxLength={15}
              disabled={isReadOnly}
              value={form.gstNumber}
              onChange={(e) => setForm({ ...form, gstNumber: e.target.value.toUpperCase() })}
              placeholder="33AABCP8912K1Z4"
              className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white font-mono text-sm uppercase text-[#1E293B] disabled:bg-slate-50"
            />
          </div>

          <div className="md:col-span-3">
            <label htmlFor="inv-contact" className="block text-xs font-bold text-[#1E293B] mb-1">
              Contact Person <span className="text-red-600">*</span>
            </label>
            <input
              id="inv-contact"
              required
              maxLength={100}
              disabled={isReadOnly}
              value={form.contactPerson}
              onChange={(e) => setForm({ ...form, contactPerson: e.target.value })}
              placeholder="Subramanian R"
              className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
            />
          </div>

          <div className="md:col-span-3">
            <label htmlFor="inv-mobile" className="block text-xs font-bold text-[#1E293B] mb-1">
              Mobile# <span className="text-red-600">*</span>
            </label>
            <input
              id="inv-mobile"
              required
              type="tel"
              disabled={isReadOnly}
              value={form.mobileNumber}
              onChange={(e) => setForm({ ...form, mobileNumber: e.target.value })}
              placeholder="+91 9842104455"
              className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
            />
          </div>

          <div className="md:col-span-3">
            <label htmlFor="inv-email" className="block text-xs font-bold text-[#1E293B] mb-1">
              Email Address <span className="text-red-600">*</span>
            </label>
            <input
              id="inv-email"
              required
              type="email"
              maxLength={120}
              disabled={isReadOnly}
              value={form.emailAddress}
              onChange={(e) => setForm({ ...form, emailAddress: e.target.value })}
              placeholder="treasury@pandiyancapital.in"
              className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
            />
          </div>
        </div>

        {/* Row 3: Address Line 1 *, Address Line 2 & City *, State *, Country * */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          <div className="md:col-span-3">
            <label htmlFor="inv-addr1" className="block text-xs font-bold text-[#1E293B] mb-1">
              Address Line 1 <span className="text-red-600">*</span>
            </label>
            <input
              id="inv-addr1"
              required
              maxLength={250}
              disabled={isReadOnly}
              value={form.addressLine1}
              onChange={(e) => setForm({ ...form, addressLine1: e.target.value })}
              placeholder="14 Anna Nagar Main Road"
              className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
            />
          </div>

          <div className="md:col-span-3">
            <label htmlFor="inv-addr2" className="block text-xs font-bold text-[#1E293B] mb-1">
              Address Line 2 &amp; City <span className="text-red-600">*</span>
            </label>
            <input
              id="inv-addr2"
              required
              maxLength={250}
              disabled={isReadOnly}
              value={form.addressLine2City}
              onChange={(e) => setForm({ ...form, addressLine2City: e.target.value })}
              placeholder="Vandiyur, Madurai – 625020"
              className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
            />
          </div>

          <div className="md:col-span-3">
            <label htmlFor="inv-state" className="block text-xs font-bold text-[#1E293B] mb-1">
              State <span className="text-red-600">*</span>
            </label>
            <select
              id="inv-state"
              disabled={isReadOnly}
              value={stateOptionsForCountry.includes(form.state) ? form.state : stateOptionsForCountry[0]}
              onChange={(e) => setForm({ ...form, state: e.target.value })}
              className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
            >
              {stateOptionsForCountry.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <label htmlFor="inv-country" className="block text-xs font-bold text-[#1E293B] mb-1">
              Country <span className="text-red-600">*</span>
            </label>
            <select
              id="inv-country"
              disabled={isReadOnly}
              value={form.country}
              onChange={(e) => handleCountryChange(e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
            >
              {INVESTOR_COUNTRIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* TAX DEDUCTION AT SOURCE (TDS) CONFIGURATION matching PDF Page 2 */}
        <div className="rounded-lg border-2 border-[#F4A000] bg-[#FFFBEB] p-4 space-y-2.5">
          <div className="text-xs font-extrabold tracking-wide text-[#92400E] uppercase">
            TAX DEDUCTION AT SOURCE (TDS) CONFIGURATION
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 text-sm font-bold text-[#1E293B] cursor-pointer">
              <input
                id="inv-tds-applicable"
                type="checkbox"
                disabled={isReadOnly}
                checked={form.tdsApplicable}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    tdsApplicable: e.target.checked,
                    tdsPercentage: e.target.checked ? prev.tdsPercentage : '',
                  }))
                }
                className="w-4 h-4 rounded border-slate-400 text-[#173451] focus:ring-[#F4A000]"
              />
              <span>TDS Applicable</span>
            </label>

            {form.tdsApplicable && (
              <div className="inline-flex items-center gap-2">
                <span className="text-xs text-[#64748B]" aria-hidden="true">→</span>
                <label htmlFor="inv-tds-pct" className="text-xs font-semibold text-[#1E293B]">
                  TDS %
                </label>
                <input
                  id="inv-tds-pct"
                  type="number"
                  step="0.01"
                  min="0.01"
                  max="100"
                  required
                  disabled={isReadOnly}
                  value={form.tdsPercentage}
                  onChange={(e) => setForm({ ...form, tdsPercentage: e.target.value })}
                  placeholder="10.00"
                  className="w-24 min-h-[40px] px-2.5 py-1.5 rounded border border-[#F4A000] bg-white font-bold text-sm text-[#1E293B] text-right disabled:bg-slate-50"
                />
                <span className="text-xs font-bold text-[#64748B]">%</span>
              </div>
            )}

            <span className="text-xs text-[#64748B]">
              (Shown and required only when TDS Applicable checkbox is checked; range 0.01% to 100.00%)
            </span>
          </div>
        </div>

        {/* Comments (Long Description) */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <label htmlFor="inv-comments" className="block text-xs font-bold text-[#1E293B]">
              Comments (Long Description)
            </label>
            <span className="text-[11px] text-[#64748B]">{form.comments.length} / 4000</span>
          </div>
          <textarea
            id="inv-comments"
            rows={3}
            maxLength={4000}
            disabled={isReadOnly}
            value={form.comments}
            onChange={(e) => setForm({ ...form, comments: e.target.value })}
            placeholder="Tranche details, Form 16A instructions, statutory notes..."
            className="w-full px-3 py-2.5 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] disabled:bg-slate-50"
          />
        </div>

        {/* Attachments matching PDF Page 2 */}
        <InvestorAttachmentManager
          investorId={mode === 'add' ? null : record?.id}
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

        {/* Audit Footer & Bottom Action Buttons matching PDF Page 2 */}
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
              <span>New investor record — audit timestamp recorded automatically on save.</span>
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
                className="min-h-[42px] px-5 py-2 rounded-md bg-[#F4A000] hover:bg-amber-400 text-[#173451] text-xs font-extrabold disabled:opacity-50"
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
