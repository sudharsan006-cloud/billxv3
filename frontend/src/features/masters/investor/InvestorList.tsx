import React from 'react';
import {
  INVESTOR_TYPE_MAP,
  InvestorAddressRecord,
  formatInvestorFileSize,
  summarizeInvestorDocs,
} from './investor.types';

interface Props {
  rows: InvestorAddressRecord[];
  loading: boolean;
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  statusFilter: 'ACTIVE' | 'ALL';
  onStatusFilterChange: (next: 'ACTIVE' | 'ALL') => void;
  selectedPreview: InvestorAddressRecord | null;
  onSelectPreview: (inv: InvestorAddressRecord) => void;
  canUpdate: boolean;
  canDelete: boolean;
  canManageStatus?: boolean;
  onPageChange: (page: number) => void;
  onView: (inv: InvestorAddressRecord) => void;
  onEdit: (inv: InvestorAddressRecord) => void;
  onDelete: (inv: InvestorAddressRecord) => void;
  onToggleStatus?: (inv: InvestorAddressRecord) => void;
  onAddClick?: () => void;
}

export function InvestorList({
  rows,
  loading,
  page,
  pageSize,
  totalCount,
  totalPages,
  statusFilter,
  onStatusFilterChange,
  selectedPreview,
  onSelectPreview,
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
  const previewRecord = selectedPreview && rows.some((r) => r.id === selectedPreview.id)
    ? selectedPreview
    : rows[0] || null;

  return (
    <section
      aria-label="Investor Directory Table"
      className="bg-white rounded-lg border border-[#DCE3EB] shadow-sm overflow-hidden"
    >
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="bg-[#173451] text-white text-[11px] font-bold uppercase tracking-wider">
              <th className="py-3 px-3">NAME OF THE ORGANIZATION</th>
              <th className="py-3 px-2.5">TYPE</th>
              <th className="py-3 px-2.5">PAN NO</th>
              <th className="py-3 px-2.5">GST NO</th>
              <th className="py-3 px-2.5">STATE / COUNTRY</th>
              <th className="py-3 px-2.5">TDS</th>
              <th className="py-3 px-2">DOCS</th>
              <th className="py-3 px-2.5">STATUS</th>
              <th className="py-3 px-3 text-right">ACTIONS</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DCE3EB]">
            {loading ? (
              <tr>
                <td colSpan={9} className="py-10 px-4 text-center text-[#64748B]">
                  Loading investor register...
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={9} className="py-12 px-4 text-center">
                  <div className="text-base font-bold text-[#1E293B]">
                    No Investor Records Match Filters
                  </div>
                  <p className="text-xs text-[#64748B] mt-1 max-w-md mx-auto">
                    Register an Individual, Company, Proprietorship, or Partnership investor with PAN,
                    GSTIN, TDS configuration, and compliance documents.
                  </p>
                  {onAddClick && (
                    <button
                      type="button"
                      onClick={onAddClick}
                      className="mt-4 inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-md bg-[#F4A000] hover:bg-amber-400 text-[#173451] text-xs font-extrabold"
                    >
                      + Add Investor
                    </button>
                  )}
                </td>
              </tr>
            ) : (
              rows.map((inv) => {
                const typeMeta = INVESTOR_TYPE_MAP.get(inv.investorType);
                const isSelected = previewRecord?.id === inv.id;
                const tdsDisplay =
                  inv.tdsApplicable && inv.tdsPercentage !== null
                    ? `Yes (${Number(inv.tdsPercentage).toFixed(2)}%)`
                    : null;
                const docsText = summarizeInvestorDocs(inv.attachments, inv._count?.attachments);

                return (
                  <tr
                    key={inv.id}
                    onClick={() => onSelectPreview(inv)}
                    className={`cursor-pointer transition-colors ${
                      inv.status === 'INACTIVE'
                        ? 'opacity-70 bg-slate-50'
                        : isSelected
                          ? 'bg-sky-50/60'
                          : 'bg-white hover:bg-slate-50/80'
                    }`}
                  >
                    <td className="py-3 px-3 max-w-[190px]">
                      <div className="font-bold text-[#1E293B] flex flex-wrap items-center gap-1.5 leading-snug">
                        <span>{inv.organizationName}</span>
                        {inv.status === 'INACTIVE' && (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-200 text-slate-700 uppercase">
                            Inactive
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[#64748B] mt-0.5">
                        {inv.contactPerson} • {inv.mobileNumber}
                      </div>
                    </td>

                    <td className="py-3 px-2.5 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                          typeMeta?.badgeClass || 'bg-slate-100 text-slate-800'
                        }`}
                      >
                        {typeMeta?.label || inv.investorType}
                      </span>
                    </td>

                    <td className="py-3 px-2.5 font-mono text-xs text-[#1E293B] whitespace-nowrap">
                      {inv.panNumber}
                    </td>

                    <td className="py-3 px-2.5 font-mono text-xs text-[#1E293B] whitespace-nowrap">
                      {inv.gstNumber || <span className="text-[#64748B] font-sans">Unregistered</span>}
                    </td>

                    <td className="py-3 px-2.5 text-xs text-[#1E293B] max-w-[140px]">
                      {inv.state ? `${inv.state}, ${inv.country}` : inv.country}
                    </td>

                    <td className="py-3 px-2.5 text-xs whitespace-nowrap">
                      {tdsDisplay ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 font-bold text-emerald-700">
                          {tdsDisplay}
                        </span>
                      ) : (
                        <span className="text-slate-500">No</span>
                      )}
                    </td>

                    <td className="py-3 px-2 text-xs font-medium text-[#1E293B] whitespace-nowrap">
                      {docsText}
                    </td>

                    <td className="py-3 px-2.5 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold ${
                            inv.status === 'ACTIVE'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {inv.status === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE'}
                        </span>
                        {canManageStatus && onToggleStatus && (
                          <button
                            type="button"
                            onClick={() => onToggleStatus(inv)}
                            aria-label={`Set status for ${inv.organizationName} to ${inv.status === 'ACTIVE' ? 'Inactive' : 'Active'}`}
                            className={`min-h-[32px] px-2 py-0.5 rounded border text-[11px] font-semibold ${
                              inv.status === 'ACTIVE'
                                ? 'border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900'
                                : 'border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {inv.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                          </button>
                        )}
                      </div>
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => onView(inv)}
                          aria-label={`View ${inv.organizationName}`}
                          className="min-h-[36px] px-2 py-1 rounded border border-[#DCE3EB] bg-white hover:bg-slate-100 text-xs font-semibold text-[#1E293B]"
                        >
                          View
                        </button>
                        {canUpdate && (
                          <button
                            type="button"
                            onClick={() => onEdit(inv)}
                            aria-label={`Edit ${inv.organizationName}`}
                            className="min-h-[36px] px-2 py-1 rounded border border-[#DCE3EB] bg-white hover:bg-slate-100 text-xs font-semibold text-[#1E293B]"
                          >
                            Edit
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => onDelete(inv)}
                            aria-label={`Delete ${inv.organizationName}`}
                            className="min-h-[36px] px-2 py-1 rounded border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-semibold text-red-700"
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

      {/* READ-ONLY VIEW DRAWER PREVIEW matching PDF Page 1 */}
      {previewRecord && (
        <div
          aria-label="Read-Only View Drawer Preview"
          className="mx-4 my-3 rounded-lg border border-[#DCE3EB] bg-[#F8FAFC] p-3.5 space-y-1.5 text-xs"
        >
          <div className="font-extrabold text-[#173451] uppercase tracking-wide">
            READ-ONLY VIEW DRAWER PREVIEW — {previewRecord.organizationName.toUpperCase()} (INVESTOR PORTAL &amp; ADMIN VIEW)
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-2 text-[#1E293B]">
            <div>
              <strong className="text-[#173451]">Address:</strong>{' '}
              {[previewRecord.addressLine1, previewRecord.addressLine2City].filter(Boolean).join(', ')}
            </div>
            <div>
              <strong className="text-[#173451]">State / Country:</strong>{' '}
              {previewRecord.state ? `${previewRecord.state}, ${previewRecord.country}` : previewRecord.country}
            </div>
            <div>
              <strong className="text-[#173451]">Email:</strong> {previewRecord.emailAddress}
            </div>
            <div>
              <strong className="text-[#173451]">TDS Applicable:</strong>{' '}
              <span className={previewRecord.tdsApplicable ? 'text-emerald-700 font-bold' : 'text-[#64748B]'}>
                {previewRecord.tdsApplicable && previewRecord.tdsPercentage !== null
                  ? `✓ Checked (${Number(previewRecord.tdsPercentage).toFixed(2)}%)`
                  : 'Not Applicable'}
              </span>
            </div>
          </div>
          <div className="text-[#1E293B] pt-0.5">
            <strong className="text-[#173451]">Comments:</strong>{' '}
            {previewRecord.comments || 'No special comments recorded.'} &nbsp;|&nbsp;{' '}
            <strong className="text-[#173451]">Attachments:</strong>{' '}
            {previewRecord.attachments && previewRecord.attachments.length > 0
              ? previewRecord.attachments
                  .map(
                    (a) =>
                      `${a.documentLabel || a.fileName} (${formatInvestorFileSize(a.fileSize)})`
                  )
                  .join(' • ')
              : 'No documents attached'}
          </div>
        </div>
      )}

      {/* Table Footer matching PDF Page 1 */}
      <div className="px-4 py-3 border-t border-[#DCE3EB] bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-3 text-xs text-[#64748B]">
        <div>
          Role View: <strong className="text-[#1E293B]">Investor</strong> sees own profile (View &amp; Download only);{' '}
          <strong className="text-[#1E293B]">Admin</strong> has Add, Update, Upload &amp; Delete/Deactivate controls.
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1E293B] cursor-pointer">
            <input
              type="checkbox"
              checked={statusFilter === 'ALL'}
              onChange={(e) => onStatusFilterChange(e.target.checked ? 'ALL' : 'ACTIVE')}
              className="rounded border-slate-400"
            />
            <span>Include Inactive</span>
          </label>

          <span>
            Showing <strong className="text-[#1E293B]">{startIdx}–{endIdx}</strong> of{' '}
            <strong className="text-[#1E293B]">{totalCount}</strong> investors
          </span>

          <nav aria-label="Investor Pagination" className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => onPageChange(page - 1)}
              className="min-h-[34px] px-2.5 py-1 rounded border border-[#DCE3EB] bg-white text-[#1E293B] font-semibold disabled:opacity-40"
            >
              ‹ Prev
            </button>
            <span className="min-h-[34px] min-w-[34px] px-2 py-1 rounded bg-[#173451] text-white font-bold inline-flex items-center justify-center">
              {page}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => onPageChange(page + 1)}
              className="min-h-[34px] px-2.5 py-1 rounded border border-[#DCE3EB] bg-white text-[#1E293B] font-semibold disabled:opacity-40"
            >
              Next ›
            </button>
          </nav>
        </div>
      </div>
    </section>
  );
}
