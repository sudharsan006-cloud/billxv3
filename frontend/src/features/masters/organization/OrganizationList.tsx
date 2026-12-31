import React from 'react';
import {
  OrganizationAddressRecord,
  PARTY_TYPE_MAP,
  summarizeDocFormats,
} from './organization.types';

interface Props {
  rows: OrganizationAddressRecord[];
  loading: boolean;
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  roleLabel: string;
  canUpdate: boolean;
  canDelete: boolean;
  canManageStatus?: boolean;
  onPageChange: (page: number) => void;
  onView: (org: OrganizationAddressRecord) => void;
  onEdit: (org: OrganizationAddressRecord) => void;
  onDelete: (org: OrganizationAddressRecord) => void;
  onToggleStatus?: (org: OrganizationAddressRecord) => void;
  onAddClick?: () => void;
}

export function OrganizationList({
  rows,
  loading,
  page,
  pageSize,
  totalCount,
  totalPages,
  roleLabel,
  canUpdate,
  canDelete,
  canManageStatus,
  onPageChange,
  onView,
  onEdit,
  onDelete,
  onToggleStatus,
  onAddClick,
}: Props) {
  const startIdx = totalCount === 0 ? 0 : (page - 1) * pageSize + 1;
  const endIdx = Math.min(totalCount, page * pageSize);

  return (
    <section
      aria-label="Organization Directory Table"
      className="bg-white rounded-lg border border-[#DCE3EB] shadow-sm overflow-hidden"
    >
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="bg-[#173451] text-white text-[11px] font-bold uppercase tracking-wider">
              <th className="py-3 px-4">ORGANIZATION NAME</th>
              <th className="py-3 px-3">TYPE</th>
              <th className="py-3 px-3">PAN NO</th>
              <th className="py-3 px-3">GST NO</th>
              <th className="py-3 px-3">STATE</th>
              <th className="py-3 px-3">RETENTION</th>
              <th className="py-3 px-3">TDS</th>
              <th className="py-3 px-3">DOCS</th>
              <th className="py-3 px-3">STATUS</th>
              <th className="py-3 px-4 text-right">ACTIONS</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DCE3EB]">
            {loading ? (
              <tr>
                <td colSpan={10} className="py-10 px-4 text-center text-[#64748B]">
                  Loading organization address register...
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={10} className="py-12 px-4 text-center">
                  <div className="text-base font-bold text-[#1E293B]">
                    No Organization Records Match Filters
                  </div>
                  <p className="text-xs text-[#64748B] mt-1 max-w-md mx-auto">
                    Add a Customer, Main Contractor, Sub Contractor, Owner, or Consultant to
                    maintain centralized GST, PAN, deduction defaults, and compliance documents.
                  </p>
                  {onAddClick && (
                    <button
                      type="button"
                      onClick={onAddClick}
                      className="mt-4 inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-md bg-[#F4A000] hover:bg-amber-500 text-[#173451] text-xs font-extrabold"
                    >
                      + Add Organization
                    </button>
                  )}
                </td>
              </tr>
            ) : (
              rows.map((org) => {
                const typeMeta = PARTY_TYPE_MAP.get(org.organizationType);
                const isCustomer = org.organizationType === 'CUSTOMER';
                const retentionDisplay =
                  isCustomer && org.isRetention && org.retentionPct !== null
                    ? `Yes (${Number(org.retentionPct).toFixed(2)}%)`
                    : null;
                const tdsDisplay =
                  isCustomer && org.isTds && org.tdsPct !== null
                    ? `${Number(org.tdsPct).toFixed(2)}%`
                    : null;
                const docsText = summarizeDocFormats(org.attachments, org._count?.attachments);

                return (
                  <tr
                    key={org.id}
                    className={`hover:bg-slate-50/80 transition-colors ${
                      org.status === 'INACTIVE' ? 'opacity-70 bg-slate-50' : 'bg-white'
                    }`}
                  >
                    <td className="py-3 px-4">
                      <div className="font-bold text-[#1E293B] flex items-center gap-2">
                        <span>{org.organizationName}</span>
                        {org.status === 'INACTIVE' && (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-200 text-slate-700 uppercase">
                            Inactive
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[#64748B] mt-0.5">
                        {org.contactPerson} • {org.mobileNumber}
                      </div>
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold ${
                          typeMeta?.badgeClass || 'bg-slate-100 text-slate-800'
                        }`}
                      >
                        {typeMeta?.label || org.organizationType}
                      </span>
                    </td>

                    <td className="py-3 px-3 font-mono text-xs text-[#1E293B] whitespace-nowrap">
                      {org.panNumber}
                    </td>

                    <td className="py-3 px-3 font-mono text-xs text-[#1E293B] whitespace-nowrap">
                      {org.gstNumber || <span className="text-[#64748B] font-sans">Unregistered</span>}
                    </td>

                    <td className="py-3 px-3 font-bold text-xs text-[#1E293B] whitespace-nowrap">
                      {org.stateCode}
                    </td>

                    <td className="py-3 px-3 text-xs whitespace-nowrap">
                      {retentionDisplay ? (
                        <span className="font-bold text-emerald-700">{retentionDisplay}</span>
                      ) : (
                        <span className="text-slate-400">N/A</span>
                      )}
                    </td>

                    <td className="py-3 px-3 text-xs whitespace-nowrap">
                      {tdsDisplay ? (
                        <span className="font-bold text-emerald-700">{tdsDisplay}</span>
                      ) : (
                        <span className="text-slate-400">N/A</span>
                      )}
                    </td>

                    <td className="py-3 px-3 text-xs text-[#1E293B] font-medium whitespace-nowrap">
                      {docsText}
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold ${
                            org.status === 'ACTIVE'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {org.status === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE'}
                        </span>
                        {canManageStatus && onToggleStatus && (
                          <button
                            type="button"
                            onClick={() => onToggleStatus(org)}
                            aria-label={`Set status for ${org.organizationName} to ${org.status === 'ACTIVE' ? 'Inactive' : 'Active'}`}
                            className={`min-h-[32px] px-2 py-0.5 rounded border text-[11px] font-semibold ${
                              org.status === 'ACTIVE'
                                ? 'border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900'
                                : 'border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {org.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                          </button>
                        )}
                      </div>
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => onView(org)}
                          aria-label={`View ${org.organizationName}`}
                          className="min-h-[38px] px-2.5 py-1.5 rounded border border-[#DCE3EB] bg-white hover:bg-slate-100 text-xs font-semibold text-[#1E293B]"
                        >
                          View
                        </button>
                        {canUpdate && (
                          <button
                            type="button"
                            onClick={() => onEdit(org)}
                            aria-label={`Edit ${org.organizationName}`}
                            className="min-h-[38px] px-2.5 py-1.5 rounded border border-[#DCE3EB] bg-white hover:bg-slate-100 text-xs font-semibold text-[#1E293B]"
                          >
                            Edit
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => onDelete(org)}
                            aria-label={`Delete ${org.organizationName}`}
                            className="min-h-[38px] px-2.5 py-1.5 rounded border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-semibold text-red-700"
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Table Footer with Role View & Pagination matching PDF Page 1 */}
      <div className="px-4 py-3 border-t border-[#DCE3EB] bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-3 text-xs text-[#64748B]">
        <div>
          Showing <strong className="text-[#1E293B]">{startIdx}–{endIdx}</strong> of{' '}
          <strong className="text-[#1E293B]">{totalCount}</strong> organizations &nbsp;•&nbsp; Role View:{' '}
          <strong className="text-[#1E293B]">{roleLabel}</strong> (Non-Admin roles without write permissions see View &amp; Download only)
        </div>

        <nav aria-label="Organization Pagination" className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
            className="min-h-[36px] px-2.5 py-1 rounded border border-[#DCE3EB] bg-white text-[#1E293B] font-semibold disabled:opacity-40"
          >
            ‹ Prev
          </button>
          <span className="min-h-[36px] min-w-[36px] px-2.5 py-1 rounded bg-[#173451] text-white font-bold inline-flex items-center justify-center">
            {page}
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => onPageChange(page + 1)}
            className="min-h-[36px] px-2.5 py-1 rounded border border-[#DCE3EB] bg-white text-[#1E293B] font-semibold disabled:opacity-40"
          >
            Next ›
          </button>
        </nav>
      </div>
    </section>
  );
}
