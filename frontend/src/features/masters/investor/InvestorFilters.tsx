import React from 'react';
import { INDIA_STATES, INVESTOR_TYPE_OPTIONS } from './investor.types';

interface Props {
  search: string;
  onSearchChange: (val: string) => void;
  investorType: string;
  onTypeChange: (val: string) => void;
  stateCountry: string;
  onStateCountryChange: (val: string) => void;
  tdsFilter: string;
  onTdsFilterChange: (val: string) => void;
}

export function InvestorFilters({
  search,
  onSearchChange,
  investorType,
  onTypeChange,
  stateCountry,
  onStateCountryChange,
  tdsFilter,
  onTdsFilterChange,
}: Props) {
  return (
    <section
      aria-label="Investor Search and Filters"
      className="bg-white rounded-lg border border-[#DCE3EB] p-3.5 shadow-sm grid grid-cols-1 md:grid-cols-12 gap-3"
    >
      <div className="md:col-span-5">
        <label
          htmlFor="inv-filter-search"
          className="block text-[11px] font-bold tracking-wide text-[#64748B] uppercase mb-1"
        >
          SEARCH
        </label>
        <input
          id="inv-filter-search"
          type="search"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search by Organization Name, PAN No, or GST No..."
          className="w-full h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#173451]"
        />
      </div>

      <div className="md:col-span-3">
        <label
          htmlFor="inv-filter-type"
          className="block text-[11px] font-bold tracking-wide text-[#64748B] uppercase mb-1"
        >
          INVESTOR TYPE
        </label>
        <select
          id="inv-filter-type"
          value={investorType}
          onChange={(e) => onTypeChange(e.target.value)}
          className="w-full h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] truncate focus:outline-none focus:ring-2 focus:ring-[#173451]"
        >
          <option value="ALL">All (Ind / Co / Prop / Part)</option>
          {INVESTOR_TYPE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      <div className="md:col-span-2">
        <label
          htmlFor="inv-filter-state"
          className="block text-[11px] font-bold tracking-wide text-[#64748B] uppercase mb-1"
        >
          STATE &amp; COUNTRY
        </label>
        <select
          id="inv-filter-state"
          value={stateCountry}
          onChange={(e) => onStateCountryChange(e.target.value)}
          className="w-full h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] truncate focus:outline-none focus:ring-2 focus:ring-[#173451]"
        >
          <option value="ALL">All States • India / Singapore</option>
          <option value="India">India (All States)</option>
          <option value="Singapore">Singapore</option>
          <option value="OVERSEAS">NRI / Overseas</option>
          {INDIA_STATES.map((st) => (
            <option key={st.name} value={st.name}>
              {st.name}, India
            </option>
          ))}
        </select>
      </div>

      <div className="md:col-span-2">
        <label
          htmlFor="inv-filter-tds"
          className="block text-[11px] font-bold tracking-wide text-[#64748B] uppercase mb-1"
        >
          TDS FILTER
        </label>
        <select
          id="inv-filter-tds"
          value={tdsFilter}
          onChange={(e) => onTdsFilterChange(e.target.value)}
          className="w-full h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] focus:outline-none focus:ring-2 focus:ring-[#173451]"
        >
          <option value="ALL">All Records</option>
          <option value="TDS_APPLICABLE">TDS Applicable</option>
          <option value="TDS_NOT_APPLICABLE">TDS Not Applicable</option>
        </select>
      </div>
    </section>
  );
}
