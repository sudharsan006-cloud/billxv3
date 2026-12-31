import React, { useEffect, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import { api } from '../../../api/client';
import { OrganizationReportsSummary, PARTY_TYPE_MAP } from './organization.types';

export function OrganizationReportsPanel() {
  const [data, setData] = useState<OrganizationReportsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .get('/v1/organizations/reports/summary')
      .then((res) => {
        if (!active) return;
        setData(res.data?.data || null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        const msg =
          (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
          'Unable to load organization summary reports.';
        setError(msg);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="bg-white rounded-lg border border-[#DCE3EB] p-6 text-center text-xs text-[#64748B]">
        Calculating organization-wise billing, procurement, and contract reports...
      </div>
    );
  }

  if (error || !data) {
    return (
      <div role="alert" className="bg-white rounded-lg border border-red-200 p-4 text-xs text-red-700">
        {error || 'No report data available.'}
      </div>
    );
  }

  return (
    <section aria-label="Organization-wise Billing and Procurement Reports" className="space-y-4">
      <div className="bg-white rounded-lg border border-[#DCE3EB] overflow-hidden shadow-sm">
        <div className="bg-[#173451] text-white px-4 py-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wide">
          <BarChart3 className="w-4 h-4 text-[#F4A000]" aria-hidden="true" />
          <span>Customer-wise Billing, Retention &amp; TDS Summary</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#F1F4F8] border-b border-[#DCE3EB] text-[#64748B] font-bold uppercase">
                <th className="py-2.5 px-3">Customer</th>
                <th className="py-2.5 px-3">PAN / GSTIN</th>
                <th className="py-2.5 px-3">Default Rules</th>
                <th className="py-2.5 px-3 text-right">Projects</th>
                <th className="py-2.5 px-3 text-right">RA Bills</th>
                <th className="py-2.5 px-3 text-right">Billed Gross (₹)</th>
                <th className="py-2.5 px-3 text-right">Retention Held (₹)</th>
                <th className="py-2.5 px-3 text-right">TDS Deducted (₹)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE3EB]">
              {data.customerBillingSummary.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-6 px-3 text-center text-[#64748B]">
                    No Customer organizations registered yet.
                  </td>
                </tr>
              ) : (
                data.customerBillingSummary.map((row) => (
                  <tr key={row.organizationId}>
                    <td className="py-2.5 px-3 font-bold text-[#1E293B]">{row.organizationName}</td>
                    <td className="py-2.5 px-3 font-mono text-[#64748B]">
                      {row.panNumber} {row.gstNumber ? `/ ${row.gstNumber}` : ''}
                    </td>
                    <td className="py-2.5 px-3">
                      {row.isRetention ? `Ret ${row.retentionPct?.toFixed(2)}%` : 'No Ret'} •{' '}
                      {row.isTds ? `TDS ${row.tdsPct?.toFixed(2)}%` : 'No TDS'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-semibold">{row.projectsCount}</td>
                    <td className="py-2.5 px-3 text-right font-semibold">{row.raBillsCount}</td>
                    <td className="py-2.5 px-3 text-right font-bold">₹{row.billedGross.toLocaleString('en-IN')}</td>
                    <td className="py-2.5 px-3 text-right text-amber-800">₹{row.totalRetention.toLocaleString('en-IN')}</td>
                    <td className="py-2.5 px-3 text-right text-emerald-800">₹{row.totalTds.toLocaleString('en-IN')}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white rounded-lg border border-[#DCE3EB] overflow-hidden shadow-sm">
          <div className="bg-[#173451] text-white px-4 py-3 text-xs font-bold uppercase tracking-wide">
            Supplier-wise Purchase &amp; Dues Summary
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#F1F4F8] border-b border-[#DCE3EB] text-[#64748B] font-bold uppercase">
                  <th className="py-2.5 px-3">Supplier</th>
                  <th className="py-2.5 px-3 text-right">POs / GRNs</th>
                  <th className="py-2.5 px-3 text-right">PO Value (₹)</th>
                  <th className="py-2.5 px-3 text-right">Pending Dues (₹)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE3EB]">
                {data.supplierPurchaseSummary.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 px-3 text-center text-[#64748B]">
                      No Supplier organizations registered yet.
                    </td>
                  </tr>
                ) : (
                  data.supplierPurchaseSummary.map((row) => (
                    <tr key={row.organizationId}>
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-[#1E293B]">{row.organizationName}</div>
                        <div className="text-[11px] text-[#64748B] font-mono">{row.panNumber}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right">{row.poCount} / {row.grnCount}</td>
                      <td className="py-2.5 px-3 text-right font-bold">₹{row.totalPoValue.toLocaleString('en-IN')}</td>
                      <td className="py-2.5 px-3 text-right text-amber-800">₹{row.pendingExpenseDues.toLocaleString('en-IN')}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white rounded-lg border border-[#DCE3EB] overflow-hidden shadow-sm">
          <div className="bg-[#173451] text-white px-4 py-3 text-xs font-bold uppercase tracking-wide">
            Contractor &amp; Owner Project Association Summary
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#F1F4F8] border-b border-[#DCE3EB] text-[#64748B] font-bold uppercase">
                  <th className="py-2.5 px-3">Organization</th>
                  <th className="py-2.5 px-3">Role Type</th>
                  <th className="py-2.5 px-3 text-right">Projects</th>
                  <th className="py-2.5 px-3 text-right">Contracts</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE3EB]">
                {data.contractorSummary.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 px-3 text-center text-[#64748B]">
                      No Contractor or Owner organizations registered yet.
                    </td>
                  </tr>
                ) : (
                  data.contractorSummary.map((row) => (
                    <tr key={row.organizationId}>
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-[#1E293B]">{row.organizationName}</div>
                        <div className="text-[11px] text-[#64748B]">{row.panNumber} • {row.stateCode}</div>
                      </td>
                      <td className="py-2.5 px-3">{PARTY_TYPE_MAP.get(row.organizationType)?.label || row.organizationType}</td>
                      <td className="py-2.5 px-3 text-right font-semibold">{row.associatedProjectsCount}</td>
                      <td className="py-2.5 px-3 text-right font-semibold">{row.contractsCount}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}
