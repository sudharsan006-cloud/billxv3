import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Building2, Database, Landmark } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { InventoryMastersPanel } from '../inventory/InventoryMastersPanel';
import { OrganizationAddressDetailPage } from './organization/OrganizationAddressDetailPage';
import { InvestorAddressDetailPage } from './investor/InvestorAddressDetailPage';

type MasterSectionTab = 'inventory' | 'organizations' | 'investors';

export function MasterDataPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const canSeeInventoryMasters =
    can('master:read') ||
    can('inventory:read') ||
    can('supplier:read') ||
    can('machinery:read') ||
    can('fleet:read');
  const canSeeOrgAddress = can('organization:read') || can('supplier:read') || can('master:read');
  const canSeeInvestorAddress = can('investor:read');

  const routeDefaultTab: MasterSectionTab = location.pathname.includes('/investors')
    ? 'investors'
    : location.pathname.includes('/organizations')
      ? 'organizations'
      : canSeeInvestorAddress && !canSeeInventoryMasters && !canSeeOrgAddress
        ? 'investors'
        : canSeeOrgAddress && !canSeeInventoryMasters
          ? 'organizations'
          : 'inventory';

  const [tab, setTab] = useState<MasterSectionTab>(routeDefaultTab);

  useEffect(() => {
    if (location.pathname.includes('/investors')) {
      setTab('investors');
    } else if (location.pathname.includes('/organizations')) {
      setTab('organizations');
    }
  }, [location.pathname]);

  const selectTab = (next: MasterSectionTab) => {
    setTab(next);
    const targetPath =
      next === 'investors'
        ? '/masters/investors'
        : next === 'organizations'
          ? '/masters/organizations'
          : '/masters';
    navigate(targetPath, { replace: true });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2.5">
            <Database className="w-6 h-6 text-amber-600" aria-hidden="true" />
            <span>{t('masters.title')}</span>
          </h1>
          <p className="text-sm text-slate-600 mt-1">{t('masters.subtitle')}</p>
        </div>

        <nav aria-label="Master Data Subsections" className="flex flex-wrap gap-2">
          {canSeeInventoryMasters && (
            <button
              type="button"
              onClick={() => selectTab('inventory')}
              className={`inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg text-xs font-bold border transition-colors ${
                tab === 'inventory'
                  ? 'bg-[#173451] text-white border-[#173451]'
                  : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <Database className="w-4 h-4 text-[#F4A000]" aria-hidden="true" />
              <span>{t('masters.inventoryTab')}</span>
            </button>
          )}
          {canSeeOrgAddress && (
            <button
              type="button"
              onClick={() => selectTab('organizations')}
              className={`inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg text-xs font-bold border transition-colors ${
                tab === 'organizations'
                  ? 'bg-[#173451] text-white border-[#173451]'
                  : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <Building2 className="w-4 h-4 text-[#F4A000]" aria-hidden="true" />
              <span>{t('masters.orgAddressTab')}</span>
            </button>
          )}
          {canSeeInvestorAddress && (
            <button
              type="button"
              onClick={() => selectTab('investors')}
              className={`inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg text-xs font-bold border transition-colors ${
                tab === 'investors'
                  ? 'bg-[#173451] text-white border-[#173451]'
                  : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <Landmark className="w-4 h-4 text-[#F4A000]" aria-hidden="true" />
              <span>{t('masters.investorAddressTab')}</span>
            </button>
          )}
        </nav>
      </div>

      {tab === 'investors' ? (
        <InvestorAddressDetailPage />
      ) : tab === 'organizations' ? (
        <OrganizationAddressDetailPage />
      ) : (
        <InventoryMastersPanel />
      )}
    </div>
  );
}
