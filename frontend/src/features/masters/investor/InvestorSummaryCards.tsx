import React from 'react';
import { InvestorListSummary } from './investor.types';

interface Props {
  summary: InvestorListSummary;
}

export function InvestorSummaryCards({ summary }: Props) {
  const ratesSubtext =
    summary.configuredTdsRates.length > 0
      ? `${summary.configuredTdsRates.slice(0, 3).join(' / ')} CONFIGURED`
      : 'NO TDS RATES CONFIGURED';

  const statesHeading =
    summary.stateCodes.length > 0 ? summary.stateCodes.slice(0, 3).join(' • ') : 'No Regions';

  return (
    <section aria-label="Investor Summary KPIs" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
      <div className="bg-white rounded-lg border border-[#DCE3EB] border-l-4 border-l-[#173451] px-4 py-3.5 shadow-sm">
        <div className="text-2xl font-extrabold text-[#173451] tabular-nums">
          {summary.activeInvestorsCount}
        </div>
        <div className="text-[11px] font-semibold tracking-wide text-[#64748B] uppercase mt-1">
          ACTIVE INVESTORS
        </div>
      </div>

      <div className="bg-white rounded-lg border border-[#DCE3EB] border-l-4 border-l-emerald-600 px-4 py-3.5 shadow-sm">
        <div className="text-2xl font-extrabold text-[#173451] tabular-nums">
          {summary.tdsActiveCount} TDS Active
        </div>
        <div className="text-[11px] font-semibold tracking-wide text-[#64748B] uppercase mt-1 truncate">
          {ratesSubtext}
        </div>
      </div>

      <div className="bg-white rounded-lg border border-[#DCE3EB] border-l-4 border-l-[#F4A000] px-4 py-3.5 shadow-sm">
        <div className="text-2xl font-extrabold text-[#173451] tabular-nums truncate">
          {statesHeading}
        </div>
        <div className="text-[11px] font-semibold tracking-wide text-[#64748B] uppercase mt-1">
          INDIA + NRI / OVERSEAS READY
        </div>
      </div>

      <div className="bg-white rounded-lg border border-[#DCE3EB] border-l-4 border-l-slate-500 px-4 py-3.5 shadow-sm">
        <div className="text-2xl font-extrabold text-[#173451] tabular-nums">
          {summary.documentsCount}{' '}
          <span className="text-base font-bold text-[#1E293B]">
            {summary.documentsCount === 1 ? 'Doc' : 'Docs'}
          </span>
        </div>
        <div className="text-[11px] font-semibold tracking-wide text-[#64748B] uppercase mt-1">
          COMPLIANCE DOCUMENTS
        </div>
      </div>
    </section>
  );
}
