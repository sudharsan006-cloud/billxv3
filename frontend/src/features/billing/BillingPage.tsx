import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Plus,
  Download,
  FileText,
  Send,
  CheckCircle2,
  XCircle,
  MessageSquare,
  IndianRupee,
} from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { OrganizationAddressRecord } from '../masters/organization/organization.types';
import { FormAlert, StatusBadge } from '../../components/StatusBadge';

interface BoqBillItem {
  id: string;
  itemCode: string;
  description: string;
  unit: string;
  unitRate: number;
  qtyUptoPrev: number;
  qtyThisPeriod: number;
}

interface RaBillRow {
  id: string;
  raNumber: number;
  raCode: string;
  stage: string;
  billPeriodFrom: string;
  billPeriodTo: string;
  basicThisBill: string;
  basicUptoDate: string;
  escalationAmount: string;
  extraItemsAmount: string;
  sgstAmount: string;
  cgstAmount: string;
  igstAmount: string;
  grossAmount: string;
  retentionAmount: string;
  tdsAmount: string;
  labourCessAmount: string;
  totalDeductions: string;
  netPayable: string;
  certifiedAmount: string;
  paidAmount: string;
  project?: {
    code: string;
    name: string;
    clientName: string | null;
    contractNumber?: string | null;
    projectLead?: string | null;
    contactMobile?: string | null;
    contactEmail?: string | null;
  };
  approvals?: Array<{
    id: string;
    actorRole: string;
    action: string;
    comment: string | null;
    createdAt: string;
    actor?: { name: string };
  }>;
  items?: Array<{
    id: string;
    qtyUptoPrev: string;
    qtyThisBill: string;
    qtyUptoDate: string;
    qtyBalance: string;
    amtThisBill: string;
    boqItem: { itemCode: string; description: string; unit: string };
  }>;
}

export function BillingPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { t } = useTranslation();
  const { can } = useAuth();

  const [bills, setBills] = useState<RaBillRow[]>([]);
  const [selectedBill, setSelectedBill] = useState<RaBillRow | null>(null);
  const [boqItems, setBoqItems] = useState<BoqBillItem[]>([]);
  const [showWizard, setShowWizard] = useState(false);
  const [periodFrom, setPeriodFrom] = useState(new Date().toISOString().slice(0, 10));
  const [periodTo, setPeriodTo] = useState(new Date().toISOString().slice(0, 10));
  const [qtyInputs, setQtyInputs] = useState<Record<string, string>>({});
  const [escalation, setEscalation] = useState('0');
  const [extraItems, setExtraItems] = useState('0');
  const [commentText, setCommentText] = useState('');
  const [paymentAmt, setPaymentAmt] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const loadAll = async () => {
    if (!projectId) return;
    const [bRes, boqRes] = await Promise.all([
      api.get(`/billing/projects/${projectId}/ra-bills`),
      api.get(`/boq/projects/${projectId}/items`),
    ]);
    const list: RaBillRow[] = bRes.data?.data || [];
    setBills(list);
    setBoqItems(boqRes.data?.data || []);

    // Pre-populate unbilled verified measurements as suggested quantities
    const defaults: Record<string, string> = {};
    for (const item of boqRes.data?.data || []) {
      if (item.qtyThisPeriod > 0) defaults[item.id] = String(item.qtyThisPeriod);
    }
    setQtyInputs(defaults);

    if (list.length > 0 && !selectedBill) {
      openDetail(list[list.length - 1].id);
    }
  };

  const openDetail = async (raBillId: string) => {
    if (!projectId) return;
    const res = await api.get(`/billing/projects/${projectId}/ra-bills/${raBillId}`);
    setSelectedBill(res.data?.data || null);
  };

  useEffect(() => {
    loadAll().catch(() => {});
  }, [projectId]);

  const downloadBlob = async (url: string, filename: string) => {
    const res = await api.get(url, { responseType: 'blob' });
    const blobUrl = window.URL.createObjectURL(res.data);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.URL.revokeObjectURL(blobUrl);
  };

  const handleCreateBill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) return;
    setError('');
    setSuccess('');

    const items = Object.entries(qtyInputs)
      .filter(([, q]) => Number(q) > 0)
      .map(([boqItemId, q]) => ({ boqItemId, qtyThisBill: Number(q) }));

    if (items.length === 0) {
      setError('Enter non-zero quantity for at least one BOQ item.');
      return;
    }

    try {
      const res = await api.post(`/billing/projects/${projectId}/ra-bills`, {
        billPeriodFrom: periodFrom,
        billPeriodTo: periodTo,
        escalationAmount: Number(escalation) || 0,
        extraItemsAmount: Number(extraItems) || 0,
        customerOrgAddressId: projectCustomerOrg?.id || undefined,
        items,
      });
      setShowWizard(false);
      setSuccess('RA Bill generated cleanly with statutory taxes & deductions.');
      await loadAll();
      if (res.data?.data?.id) await openDetail(res.data.data.id);
    } catch (err: unknown) {
      setError(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
          'Failed to create RA Bill'
      );
    }
  };

  const triggerStageAction = async (
    action: 'submit' | 'approve' | 'reject' | 'comment' | 'payment'
  ) => {
    if (!projectId || !selectedBill) return;
    setError('');
    setSuccess('');
    try {
      if (action === 'submit') {
        await api.post(`/billing/projects/${projectId}/ra-bills/${selectedBill.id}/submit`);
      } else if (action === 'approve') {
        await api.post(`/billing/projects/${projectId}/ra-bills/${selectedBill.id}/approve`, {
          comment: commentText || undefined,
        });
      } else if (action === 'reject') {
        await api.post(`/billing/projects/${projectId}/ra-bills/${selectedBill.id}/reject`, {
          comment: commentText || 'Returned for correction',
        });
      } else if (action === 'comment') {
        if (!commentText.trim()) return;
        await api.post(`/billing/projects/${projectId}/ra-bills/${selectedBill.id}/comment`, {
          comment: commentText,
        });
      } else if (action === 'payment') {
        await api.post(`/billing/projects/${projectId}/ra-bills/${selectedBill.id}/payment`, {
          paymentAmount: Number(paymentAmt) || Number(selectedBill.netPayable),
          comment: commentText || undefined,
        });
      }
      setCommentText('');
      setPaymentAmt('');
      setSuccess(`Action "${action}" completed.`);
      await loadAll();
      await openDetail(selectedBill.id);
    } catch (err: unknown) {
      setError(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
          'Action failed'
      );
    }
  };

  const [projectCustomerOrg, setProjectCustomerOrg] = useState<OrganizationAddressRecord | null>(null);
  const [applyingCustomerDefaults, setApplyingCustomerDefaults] = useState(false);

  useEffect(() => {
    if (!projectId) {
      setProjectCustomerOrg(null);
      return;
    }
    api
      .get(`/projects/${projectId}`)
      .then((res) => {
        setProjectCustomerOrg(res.data?.data?.customerOrgAddress || null);
      })
      .catch(() => setProjectCustomerOrg(null));
  }, [projectId]);

  const applyCustomerBillingDefaults = async () => {
    if (!projectId || !projectCustomerOrg) return;
    setError('');
    setSuccess('');
    setApplyingCustomerDefaults(true);
    try {
      await api.put(`/projects/${projectId}/billing-config`, {
        ...(projectCustomerOrg.isRetention && projectCustomerOrg.retentionPct !== null
          ? { retentionPct: Number(projectCustomerOrg.retentionPct) }
          : {}),
        ...(projectCustomerOrg.isTds && projectCustomerOrg.tdsPct !== null
          ? { tdsPct: Number(projectCustomerOrg.tdsPct) }
          : {}),
      });
      setSuccess(
        `Applied Customer suggested deductions from "${projectCustomerOrg.organizationName}" to Project Billing Config.`
      );
      await loadAll();
    } catch (err: unknown) {
      setError(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
          'Failed to apply customer billing defaults.'
      );
    } finally {
      setApplyingCustomerDefaults(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('billing.title')}</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            BILLABLE → SUBMITTED → APPROVED → PAID workflow with automated GST, Retention, TDS & Labour Cess
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() =>
              downloadBlob('/billing/abstract-template', 'BillX_V3_RA_Abstract_Template.xlsx')
            }
            className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-sm font-semibold"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>{t('billing.abstractTemplate')}</span>
          </button>

          {can('rabill:create') && (
            <button
              type="button"
              onClick={() => setShowWizard((v) => !v)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>{t('billing.createBill')}</span>
            </button>
          )}
        </div>
      </div>

      {error && <FormAlert type="error" message={error} />}
      {success && <FormAlert type="success" message={success} />}

      {projectCustomerOrg && (
        <div className="bg-white rounded-xl border border-[#DCE3EB] p-4 flex flex-wrap items-center justify-between gap-3 shadow-sm">
          <div className="space-y-0.5 text-xs">
            <div className="font-bold text-[#173451]">
              Customer Billing Party: {projectCustomerOrg.organizationName}
            </div>
            <div className="text-[#64748B]">
              PAN: <strong className="font-mono text-[#1E293B]">{projectCustomerOrg.panNumber}</strong>
              {projectCustomerOrg.gstNumber ? (
                <>
                  {' '}
                  • GSTIN: <strong className="font-mono text-[#1E293B]">{projectCustomerOrg.gstNumber}</strong>
                </>
              ) : null}{' '}
              • {projectCustomerOrg.city}, {projectCustomerOrg.stateCode}
            </div>
            <div className="text-emerald-800 font-semibold">
              Suggested Customer Defaults:{' '}
              {projectCustomerOrg.isRetention && projectCustomerOrg.retentionPct !== null
                ? `Retention ${Number(projectCustomerOrg.retentionPct).toFixed(2)}%`
                : 'Retention N/A'}{' '}
              •{' '}
              {projectCustomerOrg.isTds && projectCustomerOrg.tdsPct !== null
                ? `TDS ${Number(projectCustomerOrg.tdsPct).toFixed(2)}%`
                : 'TDS N/A'}
            </div>
          </div>

          {can('billing:config:manage') && (
            <button
              type="button"
              disabled={applyingCustomerDefaults}
              onClick={applyCustomerBillingDefaults}
              className="min-h-[40px] px-3.5 py-2 rounded-lg border border-[#F4A000] bg-amber-50 hover:bg-amber-100 text-[#173451] text-xs font-bold"
            >
              {applyingCustomerDefaults ? 'Applying...' : 'Apply Customer Suggested Defaults'}
            </button>
          )}
        </div>
      )}

      {/* Guided RA Bill Creation Wizard */}
      {showWizard && (
        <form onSubmit={handleCreateBill} className="bg-white rounded-xl border-2 border-amber-500 p-5 space-y-4">
          <h2 className="text-lg font-bold text-slate-900">{t('billing.createBill')}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">{t('billing.periodFrom')}</label>
              <input
                type="date"
                value={periodFrom}
                onChange={(e) => setPeriodFrom(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">{t('billing.periodTo')}</label>
              <input
                type="date"
                value={periodTo}
                onChange={(e) => setPeriodTo(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Escalation (₹)</label>
              <input
                type="number"
                min="0"
                value={escalation}
                onChange={(e) => setEscalation(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Extra Items (₹)</label>
              <input
                type="number"
                min="0"
                value={extraItems}
                onChange={(e) => setExtraItems(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
          </div>

          <div className="overflow-x-auto max-h-72 border border-slate-200 rounded-lg">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs">
                <tr>
                  <th className="p-2.5">Code</th>
                  <th className="p-2.5">Description</th>
                  <th className="p-2.5 text-right">Prev Qty</th>
                  <th className="p-2.5 text-right">Verified Unbilled</th>
                  <th className="p-2.5 text-right">Qty This Bill</th>
                </tr>
              </thead>
              <tbody>
                {boqItems.map((b) => (
                  <tr key={b.id} className="border-b border-slate-100">
                    <td className="p-2.5 font-mono text-xs font-bold">{b.itemCode}</td>
                    <td className="p-2.5 text-xs">{b.description}</td>
                    <td className="p-2.5 text-right font-mono text-xs">{b.qtyUptoPrev}</td>
                    <td className="p-2.5 text-right font-mono text-xs text-emerald-800">{b.qtyThisPeriod}</td>
                    <td className="p-2.5 text-right">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={qtyInputs[b.id] || ''}
                        onChange={(e) => setQtyInputs({ ...qtyInputs, [b.id]: e.target.value })}
                        className="w-28 px-2 py-1 rounded border border-slate-300 text-right font-mono text-sm"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex gap-3">
            <button type="submit" className="px-5 py-2.5 rounded-lg bg-slate-900 text-white font-bold text-sm">
              Generate RA Bill
            </button>
            <button
              type="button"
              onClick={() => setShowWizard(false)}
              className="px-4 py-2.5 rounded-lg border border-slate-300 text-sm font-semibold"
            >
              {t('app.cancel')}
            </button>
          </div>
        </form>
      )}

      {/* Bills List + Selected Abstract View */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2 h-fit">
          <h2 className="font-bold text-slate-900 mb-2">RA Bills ({bills.length})</h2>
          {bills.map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => openDetail(b.id)}
              className={`w-full text-left p-3.5 rounded-lg border transition-colors ${
                selectedBill?.id === b.id
                  ? 'border-amber-600 bg-amber-50'
                  : 'border-slate-200 hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold text-slate-900">{b.raCode}</span>
                <StatusBadge
                  label={b.stage}
                  tone={
                    b.stage === 'PAID' || b.stage === 'APPROVED'
                      ? 'emerald'
                      : b.stage === 'REJECTED'
                        ? 'red'
                        : 'amber'
                  }
                />
              </div>
              <div className="text-xs text-slate-600 mt-1">
                Net Payable: <strong className="text-slate-900">₹{Number(b.netPayable).toLocaleString('en-IN')}</strong>
              </div>
            </button>
          ))}
          {bills.length === 0 && <div className="text-sm text-slate-600">No RA bills created yet.</div>}
        </div>

        {selectedBill && (
          <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
              <div>
                <h2 className="text-xl font-bold text-slate-900">
                  {selectedBill.raCode} — Abstract Summary
                </h2>
                <p className="text-xs text-slate-600">
                  {String(selectedBill.billPeriodFrom).slice(0, 10)} to{' '}
                  {String(selectedBill.billPeriodTo).slice(0, 10)}
                </p>
                {(selectedBill as unknown as {
                  customerOrgAddress?: { organizationName: string; panNumber: string; gstNumber?: string | null } | null;
                }).customerOrgAddress && (
                  <p className="text-xs text-[#173451] font-semibold mt-1">
                    Customer: {(selectedBill as unknown as { customerOrgAddress: { organizationName: string } }).customerOrgAddress.organizationName}
                    {(selectedBill as unknown as { customerOrgAddress: { gstNumber?: string | null; panNumber: string } }).customerOrgAddress.gstNumber
                      ? ` • GSTIN: ${(selectedBill as unknown as { customerOrgAddress: { gstNumber: string } }).customerOrgAddress.gstNumber}`
                      : ` • PAN: ${(selectedBill as unknown as { customerOrgAddress: { panNumber: string } }).customerOrgAddress.panNumber}`}
                  </p>
                )}
                {selectedBill.project &&
                  (selectedBill.project.contractNumber ||
                    selectedBill.project.projectLead ||
                    selectedBill.project.contactMobile ||
                    selectedBill.project.contactEmail) && (
                    <p className="text-xs text-slate-500 mt-1">
                      {[
                        selectedBill.project.contractNumber
                          ? `Contract: ${selectedBill.project.contractNumber}`
                          : null,
                        selectedBill.project.projectLead
                          ? `Lead: ${selectedBill.project.projectLead}`
                          : null,
                        selectedBill.project.contactMobile || null,
                        selectedBill.project.contactEmail || null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  )}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    downloadBlob(
                      `/billing/projects/${projectId}/ra-bills/${selectedBill.id}/export/excel`,
                      `${selectedBill.raCode}.xlsx`
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 text-xs font-semibold"
                >
                  <Download className="w-4 h-4" aria-hidden="true" />
                  <span>{t('billing.exportExcel')}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadBlob(
                      `/billing/projects/${projectId}/ra-bills/${selectedBill.id}/export/pdf`,
                      `${selectedBill.raCode}.pdf`
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold"
                >
                  <FileText className="w-4 h-4" aria-hidden="true" />
                  <span>{t('billing.exportPdf')}</span>
                </button>
              </div>
            </div>

            {/* Abstract Breakdown */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                <div className="text-xs text-slate-600">Basic (This Bill)</div>
                <div className="font-bold text-slate-900">₹{Number(selectedBill.basicThisBill).toLocaleString('en-IN')}</div>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                <div className="text-xs text-slate-600">Gross (+GST)</div>
                <div className="font-bold text-blue-900">₹{Number(selectedBill.grossAmount).toLocaleString('en-IN')}</div>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                <div className="text-xs text-slate-600">Total Deductions</div>
                <div className="font-bold text-red-800">- ₹{Number(selectedBill.totalDeductions).toLocaleString('en-IN')}</div>
              </div>
              <div className="p-3 bg-emerald-50 rounded-lg border border-emerald-200">
                <div className="text-xs text-emerald-800 font-semibold">Net Payable</div>
                <div className="font-bold text-emerald-900 text-base">₹{Number(selectedBill.netPayable).toLocaleString('en-IN')}</div>
              </div>
            </div>

            {/* Workflow Actions */}
            <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-3">
              <label htmlFor="bill-comment" className="block text-xs font-semibold text-slate-700">
                Reviewer / Investor Comment or Rejection Reason
              </label>
              <input
                id="bill-comment"
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder="Enter review remarks..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
              />

              <div className="flex flex-wrap gap-2">
                {(selectedBill.stage === 'BILLABLE' || selectedBill.stage === 'REJECTED') &&
                  can('rabill:submit') && (
                    <button
                      type="button"
                      onClick={() => triggerStageAction('submit')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-600 text-white text-xs font-bold"
                    >
                      <Send className="w-4 h-4" />
                      <span>{t('billing.submit')}</span>
                    </button>
                  )}

                {selectedBill.stage === 'SUBMITTED' &&
                  (can('rabill:pm:approve') || can('rabill:finance:approve')) && (
                    <>
                      <button
                        type="button"
                        onClick={() => triggerStageAction('approve')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 text-white text-xs font-bold"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>{t('billing.approve')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => triggerStageAction('reject')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-700 text-white text-xs font-bold"
                      >
                        <XCircle className="w-4 h-4" />
                        <span>{t('billing.reject')}</span>
                      </button>
                    </>
                  )}

                {can('rabill:comment') && (
                  <button
                    type="button"
                    onClick={() => triggerStageAction('comment')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-semibold"
                  >
                    <MessageSquare className="w-4 h-4" />
                    <span>{t('billing.comment')}</span>
                  </button>
                )}

                {(selectedBill.stage === 'APPROVED' || selectedBill.stage === 'PARTIALLY_PAID') &&
                  can('rabill:payment:record') && (
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        placeholder="Paid INR"
                        value={paymentAmt}
                        onChange={(e) => setPaymentAmt(e.target.value)}
                        className="w-32 px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => triggerStageAction('payment')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold"
                      >
                        <IndianRupee className="w-4 h-4" />
                        <span>{t('billing.recordPayment')}</span>
                      </button>
                    </div>
                  )}
              </div>
            </div>

            {/* Approval History */}
            {selectedBill.approvals && selectedBill.approvals.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-sm font-bold text-slate-900">Approval & Comment Trail</h3>
                <div className="space-y-1.5">
                  {selectedBill.approvals.map((ap) => (
                    <div key={ap.id} className="text-xs p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex justify-between gap-2">
                      <div>
                        <strong>{ap.actor?.name || ap.actorRole}</strong> ({ap.action})
                        {ap.comment ? ` — "${ap.comment}"` : ''}
                      </div>
                      <span className="text-slate-500">{new Date(ap.createdAt).toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
