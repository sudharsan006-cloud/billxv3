import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Landmark } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { api } from '../../../api/client';
import { InvestorAddressRecord, InvestorListSummary } from './investor.types';
import { InvestorFilters } from './InvestorFilters';
import { InvestorSummaryCards } from './InvestorSummaryCards';
import { InvestorList } from './InvestorList';
import { InvestorForm, InvestorFormMode } from './InvestorForm';

const EMPTY_SUMMARY: InvestorListSummary = {
  activeInvestorsCount: 0,
  tdsActiveCount: 0,
  configuredTdsRates: [],
  stateCodes: [],
  hasOverseas: false,
  documentsCount: 0,
};

export function InvestorAddressDetailPage() {
  const { can } = useAuth();
  const canCreate = can('investor:create');
  const canUpdate = can('investor:update');
  const canDelete = can('investor:delete');
  const canManageStatus = can('investor:status:manage');
  const canWriteAttachments = can('investor:attachment:write') || canUpdate;
  const canDownloadAttachments = can('investor:attachment:read') || can('investor:read');

  const [rows, setRows] = useState<InvestorAddressRecord[]>([]);
  const [summary, setSummary] = useState<InvestorListSummary>(EMPTY_SUMMARY);
  const [page, setPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [investorType, setInvestorType] = useState('ALL');
  const [stateCountry, setStateCountry] = useState('ALL');
  const [tdsFilter, setTdsFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'ALL'>('ACTIVE');

  const [activeView, setActiveView] = useState<'list' | 'form'>('list');
  const [formMode, setFormMode] = useState<InvestorFormMode>('add');
  const [selectedRecord, setSelectedRecord] = useState<InvestorAddressRecord | null>(null);
  const [previewRecord, setPreviewRecord] = useState<InvestorAddressRecord | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState('');
  const [bannerError, setBannerError] = useState('');

  const pageSize = 6;

  const loadList = useCallback(async () => {
    setLoading(true);
    setBannerError('');
    try {
      const res = await api.get('/v1/investors', {
        params: {
          q: search.trim() || undefined,
          investorType: investorType !== 'ALL' ? investorType : undefined,
          stateCountry: stateCountry !== 'ALL' ? stateCountry : undefined,
          tdsFilter,
          status: statusFilter,
          page,
          pageSize,
        },
      });
      const data: InvestorAddressRecord[] = res.data?.data || [];
      setRows(data);
      setSummary(res.data?.summary || EMPTY_SUMMARY);
      const pag = res.data?.pagination || {};
      setTotalCount(pag.totalCount ?? 0);
      setTotalPages(pag.totalPages ?? 1);
      if (data.length > 0) {
        setPreviewRecord((prev) =>
          prev ? data.find((d) => d.id === prev.id) || data[0] : data[0]
        );
      } else {
        setPreviewRecord(null);
      }
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        'Failed to load investor register.';
      setBannerError(msg);
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [search, investorType, stateCountry, tdsFilter, statusFilter, page]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadList();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadList]);

  const openRecord = async (inv: InvestorAddressRecord, nextMode: InvestorFormMode) => {
    setBannerError('');
    setBannerSuccess('');
    try {
      const res = await api.get(`/v1/investors/${inv.id}`);
      setSelectedRecord(res.data?.data || inv);
    } catch {
      setSelectedRecord(inv);
    }
    setFormMode(nextMode);
    setActiveView('form');
  };

  const refreshRecord = async (id: string) => {
    const res = await api.get(`/v1/investors/${id}`);
    setSelectedRecord(res.data?.data || null);
    await loadList();
  };

  const handleToggleStatus = async (inv: InvestorAddressRecord) => {
    const nextStatus = inv.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    setBannerError('');
    setBannerSuccess('');
    try {
      await api.patch(`/v1/investors/${inv.id}/status`, { status: nextStatus });
      setBannerSuccess(
        `${nextStatus === 'INACTIVE' ? 'Marked' : 'Reactivated'} "${inv.organizationName}" as ${nextStatus === 'INACTIVE' ? 'Inactive' : 'Active'}.`
      );
      if (nextStatus === 'INACTIVE') {
        setStatusFilter('ALL');
      }
      await loadList();
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        'Failed to update investor status.';
      setBannerError(msg);
    }
  };

  return (
    <div className="w-full min-w-0 bg-[#F1F4F8] rounded-xl p-4 sm:p-5 pb-16 border border-[#DCE3EB] space-y-4">
      {/* Dark Navy Page Header matching PDF Page 1 (shown in List view) */}
      {activeView !== 'form' && (
      <header className="bg-[#173451] text-white rounded-lg px-5 py-4 flex flex-wrap items-center justify-between gap-4 shadow-sm">
        <div>
          <h2 className="text-xl font-bold tracking-tight flex items-center gap-2">
            <Landmark className="w-5 h-5 text-[#F4A000]" aria-hidden="true" />
            <span>Investor Address Detail — View Screen</span>
          </h2>
          <p className="text-xs text-slate-300 mt-1">
            Masters &rsaquo; Investor Address Detail &nbsp;•&nbsp; Equity &amp; Project Finance Investor Register (View Mode)
          </p>
        </div>

        {canCreate && (
          <button
            type="button"
            onClick={() => {
              setBannerError('');
              setBannerSuccess('');
              setSelectedRecord(null);
              setFormMode('add');
              setActiveView('form');
            }}
            className="min-h-[42px] px-4 py-2 rounded-md bg-[#F4A000] hover:bg-amber-400 text-[#173451] text-xs font-extrabold shadow-sm"
          >
            + Add Investor
          </button>
        )}
      </header>
      )}

      {bannerSuccess && (
        <div role="status" className="px-4 py-3 rounded-lg border border-emerald-300 bg-emerald-50 text-xs font-semibold text-emerald-900 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700" aria-hidden="true" />
            {bannerSuccess}
          </span>
          <button
            type="button"
            onClick={() => setBannerSuccess('')}
            className="text-emerald-800 hover:underline font-bold"
          >
            Dismiss
          </button>
        </div>
      )}

      {bannerError && activeView !== 'form' && (
        <div role="alert" className="px-4 py-3 rounded-lg border border-red-300 bg-red-50 text-xs font-semibold text-red-900 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-red-700" aria-hidden="true" />
          <span>{bannerError}</span>
        </div>
      )}

      {activeView === 'form' ? (
        <InvestorForm
          initialMode={formMode}
          record={selectedRecord}
          canCreate={canCreate}
          canUpdate={canUpdate}
          canDelete={canDelete}
          canManageStatus={canManageStatus}
          canWriteAttachments={canWriteAttachments}
          canDownloadAttachments={canDownloadAttachments}
          onModeChange={setFormMode}
          onRefreshRecord={refreshRecord}
          onSaved={async (msg, savedStatus) => {
            setBannerSuccess(msg);
            if (savedStatus === 'INACTIVE') {
              setStatusFilter('ALL');
            }
            setActiveView('list');
            setSelectedRecord(null);
            await loadList();
          }}
          onDeleted={async (msg) => {
            setBannerSuccess(msg);
            setActiveView('list');
            setSelectedRecord(null);
            await loadList();
          }}
          onCancel={() => {
            setActiveView('list');
            setSelectedRecord(null);
          }}
        />
      ) : (
        <>
          <InvestorFilters
            search={search}
            onSearchChange={(val) => {
              setSearch(val);
              setPage(1);
            }}
            investorType={investorType}
            onTypeChange={(val) => {
              setInvestorType(val);
              setPage(1);
            }}
            stateCountry={stateCountry}
            onStateCountryChange={(val) => {
              setStateCountry(val);
              setPage(1);
            }}
            tdsFilter={tdsFilter}
            onTdsFilterChange={(val) => {
              setTdsFilter(val);
              setPage(1);
            }}
          />

          <InvestorSummaryCards summary={summary} />

          <InvestorList
            rows={rows}
            loading={loading}
            page={page}
            pageSize={pageSize}
            totalCount={totalCount}
            totalPages={totalPages}
            statusFilter={statusFilter}
            onStatusFilterChange={(next) => {
              setStatusFilter(next);
              setPage(1);
            }}
            selectedPreview={previewRecord}
            onSelectPreview={setPreviewRecord}
            canUpdate={canUpdate}
            canDelete={canDelete}
            canManageStatus={canManageStatus}
            onPageChange={setPage}
            onView={(inv) => openRecord(inv, 'view')}
            onEdit={(inv) => openRecord(inv, 'edit')}
            onDelete={(inv) => openRecord(inv, 'delete')}
            onToggleStatus={handleToggleStatus}
            onAddClick={
              canCreate
                ? () => {
                    setSelectedRecord(null);
                    setFormMode('add');
                    setActiveView('form');
                  }
                : undefined
            }
          />
        </>
      )}
    </div>
  );
}
