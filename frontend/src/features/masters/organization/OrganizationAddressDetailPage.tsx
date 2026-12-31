import React, { useCallback, useEffect, useState } from 'react';
import { BarChart3, Building2, CheckCircle2, AlertTriangle } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { api } from '../../../api/client';
import { OrganizationAddressRecord, OrganizationListSummary } from './organization.types';
import { OrganizationSummaryCards } from './OrganizationSummaryCards';
import { OrganizationFilters } from './OrganizationFilters';
import { OrganizationList } from './OrganizationList';
import { OrganizationForm, OrganizationFormMode } from './OrganizationForm';
import { OrganizationReportsPanel } from './OrganizationReportsPanel';

const EMPTY_SUMMARY: OrganizationListSummary = {
  totalOrganizations: 0,
  customerRetentionTdsCount: 0,
  statesCount: 0,
  statesBreakdown: [],
  complianceAttachmentsCount: 0,
};

export function OrganizationAddressDetailPage() {
  const { user, can } = useAuth();
  const canCreate = can('organization:create');
  const canUpdate = can('organization:update');
  const canDelete = can('organization:delete');
  const canManageStatus = can('organization:status:manage');
  const canWriteAttachments = can('organization:attachment:write') || canUpdate;
  const canDownloadAttachments = can('organization:attachment:read') || can('organization:read');
  const canManageSuppliers = can('supplier:manage');
  const canViewReports = can('organization:read') || can('report:export');

  const isStorekeeperOnly = user?.role === 'STOREKEEPER' && !canCreate;

  const [rows, setRows] = useState<OrganizationAddressRecord[]>([]);
  const [summary, setSummary] = useState<OrganizationListSummary>(EMPTY_SUMMARY);
  const [page, setPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [organizationType, setOrganizationType] = useState('ALL');
  const [stateCode, setStateCode] = useState('ALL');
  const [status, setStatus] = useState('ACTIVE');

  const [activeView, setActiveView] = useState<'list' | 'form' | 'reports'>('list');
  const [formMode, setFormMode] = useState<OrganizationFormMode>('add');
  const [selectedRecord, setSelectedRecord] = useState<OrganizationAddressRecord | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState('');
  const [bannerError, setBannerError] = useState('');

  const pageSize = 6;

  const loadList = useCallback(async () => {
    setLoading(true);
    setBannerError('');
    try {
      const res = await api.get('/v1/organizations', {
        params: {
          q: search.trim() || undefined,
          organizationType: organizationType !== 'ALL' ? organizationType : undefined,
          stateCode: stateCode !== 'ALL' ? stateCode : undefined,
          status,
          page,
          pageSize,
        },
      });
      setRows(res.data?.data || []);
      setSummary(res.data?.summary || EMPTY_SUMMARY);
      const pag = res.data?.pagination || {};
      setTotalCount(pag.totalCount ?? 0);
      setTotalPages(pag.totalPages ?? 1);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        'Failed to load organization directory.';
      setBannerError(msg);
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [search, organizationType, stateCode, status, page]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadList();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadList]);

  const openRecord = async (org: OrganizationAddressRecord, nextMode: OrganizationFormMode) => {
    setBannerError('');
    setBannerSuccess('');
    try {
      const res = await api.get(`/v1/organizations/${org.id}`);
      setSelectedRecord(res.data?.data || org);
    } catch {
      setSelectedRecord(org);
    }
    setFormMode(nextMode);
    setActiveView('form');
  };

  const refreshRecord = async (id: string) => {
    const res = await api.get(`/v1/organizations/${id}`);
    setSelectedRecord(res.data?.data || null);
    await loadList();
  };

  const handleToggleStatus = async (org: OrganizationAddressRecord) => {
    const nextStatus = org.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    setBannerError('');
    setBannerSuccess('');
    try {
      await api.patch(`/v1/organizations/${org.id}/status`, { status: nextStatus });
      setBannerSuccess(
        `${nextStatus === 'INACTIVE' ? 'Marked' : 'Reactivated'} "${org.organizationName}" as ${nextStatus === 'INACTIVE' ? 'Inactive' : 'Active'}.`
      );
      await loadList();
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        'Failed to update status.';
      setBannerError(msg);
    }
  };

  return (
    <div className="bg-[#F1F4F8] rounded-xl p-4 sm:p-5 pb-16 border border-[#DCE3EB] space-y-4">
      {/* Dark Navy Page Header matching PDF Page 1 (shown in List & Reports views) */}
      {activeView !== 'form' && (
      <header className="bg-[#173451] text-white rounded-lg px-5 py-4 flex flex-wrap items-center justify-between gap-4 shadow-sm">
        <div>
          <h2 className="text-xl font-bold tracking-tight flex items-center gap-2">
            <Building2 className="w-5 h-5 text-[#F4A000]" aria-hidden="true" />
            <span>Organization Address Detail</span>
          </h2>
          <p className="text-xs text-slate-300 mt-1">
            Masters &rsaquo; Organization Address Detail &nbsp;•&nbsp; Construction Billing &amp; GST Party Register
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canViewReports && (
            <button
              type="button"
              onClick={() => setActiveView((v) => (v === 'reports' ? 'list' : 'reports'))}
              className={`inline-flex items-center gap-1.5 min-h-[42px] px-3.5 py-2 rounded-md text-xs font-bold border transition-colors ${
                activeView === 'reports'
                  ? 'bg-white text-[#173451] border-white'
                  : 'bg-[#1F4266] text-white border-slate-500 hover:bg-[#274F79]'
              }`}
            >
              <BarChart3 className="w-4 h-4 text-[#F4A000]" aria-hidden="true" />
              <span>{activeView === 'reports' ? 'Back to Directory' : 'Party Reports'}</span>
            </button>
          )}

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
              + Add Organization
            </button>
          )}
        </div>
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

      {activeView === 'reports' ? (
        <OrganizationReportsPanel />
      ) : activeView === 'form' ? (
        <OrganizationForm
          initialMode={formMode}
          record={selectedRecord}
          canCreate={canCreate}
          canUpdate={canUpdate}
          canDelete={canDelete}
          canManageStatus={canManageStatus}
          canWriteAttachments={canWriteAttachments}
          canDownloadAttachments={canDownloadAttachments}
          canManageSuppliers={canManageSuppliers}
          onModeChange={setFormMode}
          onRefreshRecord={refreshRecord}
          onSaved={async (msg, _savedId, savedStatus) => {
            setBannerSuccess(msg);
            if (savedStatus === 'INACTIVE') {
              setStatus('ALL');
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
          <OrganizationFilters
            search={search}
            onSearchChange={(val) => {
              setSearch(val);
              setPage(1);
            }}
            organizationType={organizationType}
            onTypeChange={(val) => {
              setOrganizationType(val);
              setPage(1);
            }}
            stateCode={stateCode}
            onStateChange={(val) => {
              setStateCode(val);
              setPage(1);
            }}
            status={status}
            onStatusChange={(val) => {
              setStatus(val);
              setPage(1);
            }}
            allowedTypes={isStorekeeperOnly ? ['SUB_CONTRACTOR', 'MAIN_CONTRACTOR'] : undefined}
          />

          <OrganizationSummaryCards summary={summary} hideCustomerMetrics={isStorekeeperOnly} />

          <OrganizationList
            rows={rows}
            loading={loading}
            page={page}
            pageSize={pageSize}
            totalCount={totalCount}
            totalPages={totalPages}
            roleLabel={user?.role ? user.role.replace('_', ' ') : 'User'}
            canUpdate={canUpdate}
            canDelete={canDelete}
            canManageStatus={canManageStatus}
            onPageChange={setPage}
            onView={(org) => openRecord(org, 'view')}
            onEdit={(org) => openRecord(org, 'edit')}
            onDelete={(org) => openRecord(org, 'delete')}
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
