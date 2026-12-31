import React from 'react';
import { INDIAN_STATES, OrganizationListSummary } from './organization.types';

interface Props {
  summary: OrganizationListSummary;
  hideCustomerMetrics?: boolean;
}

const STATE_GST_MAP = new Map(INDIAN_STATES.map((s) => [s.code, s.gstCode]));

export function OrganizationSummaryCards({ summary, hideCustomerMetrics }: Props) {
  const topStatesLabel =
    summary.statesBreakdown.length > 0
      ? summary.statesBreakdown
          .slice(0, 3)
          .map((s) => `${s.stateCode} (${STATE_GST_MAP.get(s.stateCode) || s.count})`)
          .join(' • ')
      : 'No active state records';

  return (
    <section aria-label="Organization Summary KPIs" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
      <div className="bg-white rounded-lg border border-[#DCE3EB] border-l-4 border-l-[#173451] px-4 py-3.5 shadow-sm">
        <div className="text-2xl font-extrabold text-[#173451] tabular-nums">
          {summary.totalOrganizations}
        </div>
        <div className="text-[11px] font-semibold tracking-wide text-[#64748B] uppercase mt-1">
          TOTAL ORGANIZATIONS
        </div>
      </div>

      <div className="bg-white rounded-lg border border-[#DCE3EB] border-l-4 border-l-[#F4A000] px-4 py-3.5 shadow-sm">
        <div className="text-2xl font-extrabold text-[#173451] tabular-nums">
          {hideCustomerMetrics ? '—' : summary.customerRetentionTdsCount}
        </div>
        <div className="text-[11px] font-semibold tracking-wide text-[#64748B] uppercase mt-1">
          CUSTOMERS (RETENTION &amp; TDS)
        </div>
      </div>

      <div className="bg-white rounded-lg border border-[#DCE3EB] border-l-4 border-l-teal-700 px-4 py-3.5 shadow-sm">
        <div className="text-2xl font-extrabold text-[#173451] tabular-nums">
          {summary.statesCount} {summary.statesCount === 1 ? 'State' : 'States'}
        </div>
        <div className="text-[11px] font-medium text-[#64748B] mt-1 truncate" title={topStatesLabel}>
          {topStatesLabel}
        </div>
      </div>

      <div className="bg-white rounded-lg border border-[#DCE3EB] border-l-4 border-l-slate-500 px-4 py-3.5 shadow-sm">
        <div className="text-2xl font-extrabold text-[#173451] tabular-nums">
          {summary.complianceAttachmentsCount}{' '}
          <span className="text-base font-bold text-[#1E293B]">
            {summary.complianceAttachmentsCount === 1 ? 'Doc' : 'Docs'}
          </span>
        </div>
        <div className="text-[11px] font-semibold tracking-wide text-[#64748B] uppercase mt-1">
          COMPLIANCE ATTACHMENTS
        </div>
      </div>
    </section>
  );
}
