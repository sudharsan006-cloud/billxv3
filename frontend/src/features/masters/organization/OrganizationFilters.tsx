import React from 'react';
import { INDIAN_STATES, PARTY_TYPE_OPTIONS } from './organization.types';

interface Props {
  search: string;
  onSearchChange: (val: string) => void;
  organizationType: string;
  onTypeChange: (val: string) => void;
  stateCode: string;
  onStateChange: (val: string) => void;
  status: string;
  onStatusChange: (val: string) => void;
  allowedTypes?: string[];
}

export function OrganizationFilters({
  search,
  onSearchChange,
  organizationType,
  onTypeChange,
  stateCode,
  onStateChange,
  status,
  onStatusChange,
  allowedTypes,
}: Props) {
  const typeOptions = allowedTypes
    ? PARTY_TYPE_OPTIONS.filter((t) => allowedTypes.includes(t.value))
    : PARTY_TYPE_OPTIONS;

  return (
    <section
      aria-label="Organization Search and Filters"
      className="bg-white rounded-lg border border-[#DCE3EB] p-3.5 shadow-sm grid grid-cols-1 md:grid-cols-12 gap-3"
    >
      <div className="md:col-span-5">
        <label
          htmlFor="org-filter-search"
          className="block text-[11px] font-bold tracking-wide text-[#64748B] uppercase mb-1"
        >
          SEARCH
        </label>
        <input
          id="org-filter-search"
          type="search"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search by Organization Name, PAN No, or GST No..."
          className="w-full h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#173451]"
        />
      </div>

      <div className="md:col-span-3">
        <label
          htmlFor="org-filter-type"
          className="block text-[11px] font-bold tracking-wide text-[#64748B] uppercase mb-1"
        >
          ORGANIZATION TYPE
        </label>
        <select
          id="org-filter-type"
          value={organizationType}
          onChange={(e) => onTypeChange(e.target.value)}
          className="w-full h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] truncate focus:outline-none focus:ring-2 focus:ring-[#173451]"
        >
          <option value="ALL">All Types</option>
          {typeOptions.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      <div className="md:col-span-2">
        <label
          htmlFor="org-filter-state"
          className="block text-[11px] font-bold tracking-wide text-[#64748B] uppercase mb-1"
        >
          STATE CODE
        </label>
        <select
          id="org-filter-state"
          value={stateCode}
          onChange={(e) => onStateChange(e.target.value)}
          className="w-full h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] focus:outline-none focus:ring-2 focus:ring-[#173451]"
        >
          <option value="ALL">All States (TN, KL, KA...)</option>
          {INDIAN_STATES.map((st) => (
            <option key={st.code} value={st.code}>
              {st.code} — {st.name} (GST {st.gstCode})
            </option>
          ))}
        </select>
      </div>

      <div className="md:col-span-2">
        <label
          htmlFor="org-filter-status"
          className="block text-[11px] font-bold tracking-wide text-[#64748B] uppercase mb-1"
        >
          STATUS
        </label>
        <select
          id="org-filter-status"
          value={status}
          onChange={(e) => onStatusChange(e.target.value)}
          className="w-full h-[44px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-sm text-[#1E293B] focus:outline-none focus:ring-2 focus:ring-[#173451]"
        >
          <option value="ACTIVE">Active Only</option>
          <option value="INACTIVE">Inactive Only</option>
          <option value="ALL">All Statuses</option>
        </select>
      </div>
    </section>
  );
}
