import React from 'react';
import { useTranslation } from 'react-i18next';
import { Database } from 'lucide-react';
import { InventoryMastersPanel } from '../inventory/InventoryMastersPanel';

export function MasterDataPage() {
  const { t } = useTranslation();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2.5">
            <Database className="w-6 h-6 text-amber-600" aria-hidden="true" />
            <span>{t('masters.title')}</span>
          </h1>
          <p className="text-sm text-slate-600 mt-1">{t('masters.subtitle')}</p>
        </div>
      </div>

      <InventoryMastersPanel />
    </div>
  );
}
