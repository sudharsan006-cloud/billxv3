import React, { useEffect, useState } from 'react';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import { api } from '../../api/client';
import { FormAlert } from '../../components/StatusBadge';
import { SearchableSelect } from '../../components/SearchableSelect';

const MATERIAL_REPORTS = [
  { value: 'current-stock', label: 'Current Stock Summary' },
  { value: 'warehouse-stock', label: 'Warehouse-Wise Stock' },
  { value: 'project-stock', label: 'Project-Wise Stock' },
  { value: 'purchase-history', label: 'Material Purchase Register' },
  { value: 'issue-history', label: 'Material Issue & Allocation History' },
  { value: 'consumption', label: 'Material Consumption Report' },
  { value: 'consumption-vs-boq', label: 'Material Consumption vs BOQ' },
  { value: 'returns', label: 'Material Return Report' },
  { value: 'transfers', label: 'Stock Transfer Register' },
  { value: 'reconciliation', label: 'Stock Reconciliation' },
  { value: 'waste', label: 'Material Waste Report' },
  { value: 'low-stock', label: 'Low Stock Report' },
  { value: 'reorder', label: 'Reorder Report' },
  { value: 'valuation', label: 'Stock Valuation Report' },
  { value: 'vendor-purchases', label: 'Supplier Purchase Report' },
  { value: 'purchase-returns', label: 'Purchase Return Register' },
  { value: 'ledger', label: 'Material Stock Ledger' },
];

const PROCUREMENT_REPORTS = [
  { value: 'pr-register', label: 'Purchase Requisition Register' },
  { value: 'pending-pr', label: 'Pending Requisitions' },
  { value: 'po-register', label: 'Purchase Order Register' },
  { value: 'pending-po-vs-grn', label: 'Pending PO vs GRN' },
  { value: 'rate-comparison', label: 'Purchase Rate Comparison' },
  { value: 'purchase-returns', label: 'Purchase Return Register' },
];

const MACHINERY_REPORTS = [
  { value: 'register', label: 'Machinery Asset Register' },
  { value: 'available', label: 'Available Machinery' },
  { value: 'project-allocation', label: 'Project-Wise Machinery Allocation' },
  { value: 'returns', label: 'Machinery Return History' },
  { value: 'usage', label: 'Machinery Usage & Operating Hours' },
  { value: 'utilization', label: 'Machinery Utilization' },
  { value: 'fuel', label: 'Fuel Consumption Report' },
  { value: 'maintenance', label: 'Maintenance History' },
  { value: 'downtime', label: 'Machinery Downtime Report' },
  { value: 'owned-vs-hired', label: 'Owned vs Hired Machinery' },
  { value: 'rental-cost', label: 'Rental Cost Report' },
  { value: 'cost', label: 'Machinery Cost Report' },
];

const CURRENCY_KEYS = new Set([
  'rate',
  'avgUnitRate',
  'standardRate',
  'unitRate',
  'stockValue',
  'taxableAmount',
  'gstAmount',
  'totalAmount',
  'totalCost',
  'totalSpend',
  'fuelCost',
  'opCost',
  'maintenanceCost',
  'rentalCost',
  'hourlyRate',
  'purchaseValue',
  'cost',
  'estimatedValue',
  'value',
]);

function isCurrencyColumn(key: string, header?: string): boolean {
  return CURRENCY_KEYS.has(key) || Boolean(header && header.includes('₹'));
}

function formatReportCell(key: string, value: unknown, header?: string): string {
  if (value === null || value === undefined || value === '') return '—';
  if (value === 'REDACTED') return 'REDACTED';
  if (isCurrencyColumn(key, header)) {
    const num = Number(value);
    if (Number.isFinite(num)) {
      return `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }
  }
  return String(value);
}

export function InventoryReportsPanel({ fixedProjectId }: { fixedProjectId?: string }) {
  const [domain, setDomain] = useState<'materials' | 'procurement' | 'machinery'>('materials');
  const [reportType, setReportType] = useState('current-stock');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [materialId, setMaterialId] = useState('');
  const [vendorId, setVendorId] = useState('');
  const [warehouses, setWarehouses] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [materials, setMaterials] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [vendors, setVendors] = useState<Array<{ id: string; vendorCode?: string | null; name: string }>>([]);
  const [title, setTitle] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [keys, setKeys] = useState<string[]>([]);
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.allSettled([
      api.get('/inventory/masters/warehouses'),
      api.get('/inventory/masters/materials', { params: { limit: 100, ...(fixedProjectId ? { projectId: fixedProjectId } : {}) } }),
      api.get('/inventory/masters/vendors', { params: { limit: 100 } }),
    ]).then(([wRes, mRes, vRes]) => {
      if (wRes.status === 'fulfilled') setWarehouses(wRes.value.data?.data || []);
      if (mRes.status === 'fulfilled') setMaterials(mRes.value.data?.data || []);
      if (vRes.status === 'fulfilled') setVendors(vRes.value.data?.data || []);
    });
  }, [fixedProjectId]);

  useEffect(() => {
    const first =
      domain === 'materials'
        ? MATERIAL_REPORTS[0].value
        : domain === 'procurement'
          ? PROCUREMENT_REPORTS[0].value
          : MACHINERY_REPORTS[0].value;
    setReportType(first);
  }, [domain]);

  const getEndpoint = () =>
    domain === 'materials'
      ? '/inventory/reports/materials'
      : domain === 'procurement'
        ? '/inventory/reports/procurement'
        : '/inventory/reports/machinery';

  const buildParams = (format: string) => {
    const p: Record<string, string> = { reportType, format };
    if (fixedProjectId) p.projectId = fixedProjectId;
    if (warehouseId) p.warehouseId = warehouseId;
    if (materialId) p.materialId = materialId;
    if (vendorId) p.vendorId = vendorId;
    if (fromDate) p.fromDate = fromDate;
    if (toDate) p.toDate = toDate;
    return p;
  };

  const loadReport = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get(getEndpoint(), { params: buildParams('json') });
      setTitle(res.data?.title || '');
      setHeaders(res.data?.headers || []);
      setKeys(res.data?.keys || []);
      setRows(res.data?.data || []);
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to generate report.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadReport();
  }, [domain, reportType, fixedProjectId, warehouseId, materialId, vendorId, fromDate, toDate]);

  const handleDownload = async (format: 'csv' | 'xlsx' | 'pdf') => {
    setError('');
    try {
      const res = await api.get(getEndpoint(), {
        params: buildParams(format),
        responseType: 'blob',
      });
      const blob = new Blob([res.data]);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `BillX_${domain}_${reportType}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setError(`Export to ${format.toUpperCase()} failed.`);
    }
  };

  const options =
    domain === 'materials'
      ? MATERIAL_REPORTS
      : domain === 'procurement'
        ? PROCUREMENT_REPORTS
        : MACHINERY_REPORTS;

  return (
    <div className="space-y-5">
      <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setDomain('materials')}
              className={`min-h-[44px] px-4 py-2 rounded-lg text-sm font-bold ${domain === 'materials' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-800'}`}
            >
              Materials Reports
            </button>
            <button
              type="button"
              onClick={() => setDomain('procurement')}
              className={`min-h-[44px] px-4 py-2 rounded-lg text-sm font-bold ${domain === 'procurement' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-800'}`}
            >
              Procurement Reports
            </button>
            <button
              type="button"
              onClick={() => setDomain('machinery')}
              className={`min-h-[44px] px-4 py-2 rounded-lg text-sm font-bold ${domain === 'machinery' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-800'}`}
            >
              Machinery Reports
            </button>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => handleDownload('csv')}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800"
            >
              <Download className="w-4 h-4" aria-hidden="true" />
              <span>CSV</span>
            </button>
            <button
              type="button"
              onClick={() => handleDownload('xlsx')}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-xs font-bold text-emerald-900"
            >
              <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
              <span>Excel (.xlsx)</span>
            </button>
            <button
              type="button"
              onClick={() => handleDownload('pdf')}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-red-300 bg-red-50 hover:bg-red-100 text-xs font-bold text-red-900"
            >
              <FileText className="w-4 h-4" aria-hidden="true" />
              <span>PDF</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <div>
            <label htmlFor="rep-type" className="block text-xs font-semibold text-slate-700 mb-1">Report Type</label>
            <select
              id="rep-type"
              value={reportType}
              onChange={(e) => setReportType(e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs font-semibold"
            >
              {options.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </div>
          {domain === 'materials' && (
            <div>
              <label htmlFor="rep-wh" className="block text-xs font-semibold text-slate-700 mb-1">Warehouse</label>
              <select
                id="rep-wh"
                value={warehouseId}
                onChange={(e) => setWarehouseId(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs"
              >
                <option value="">All Warehouses</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
                ))}
              </select>
            </div>
          )}
          {domain !== 'machinery' && (
            <SearchableSelect
              label="Material"
              placeholder="All materials..."
              value={materialId}
              onChange={setMaterialId}
              options={materials.map((m) => ({ value: m.id, code: m.code, label: m.name }))}
            />
          )}
          {domain !== 'machinery' && (
            <SearchableSelect
              label="Supplier"
              placeholder="All suppliers..."
              value={vendorId}
              onChange={setVendorId}
              options={vendors.map((v) => ({ value: v.id, code: v.vendorCode || undefined, label: v.name }))}
            />
          )}
          <div>
            <label htmlFor="rep-from" className="block text-xs font-semibold text-slate-700 mb-1">From Date</label>
            <input
              id="rep-from"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs"
            />
          </div>
          <div>
            <label htmlFor="rep-to" className="block text-xs font-semibold text-slate-700 mb-1">To Date</label>
            <input
              id="rep-to"
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs"
            />
          </div>
        </div>
      </div>

      {error && <FormAlert type="error" message={error} />}

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="p-3.5 border-b border-slate-200 flex items-center justify-between text-sm font-bold text-slate-900">
          <span>{title || 'Inventory Report Preview'}</span>
          <span className="text-xs font-normal text-slate-500">{rows.length} rows</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 uppercase text-slate-700">
                {headers.map((h, i) => (
                  <th key={h} className={`p-3 whitespace-nowrap ${isCurrencyColumn(keys[i] ?? '', h) ? 'text-right' : ''}`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={Math.max(1, headers.length)} className="p-6 text-center text-slate-500">Generating report...</td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={Math.max(1, headers.length)} className="p-6 text-center text-slate-500">No records match these report filters.</td>
                </tr>
              ) : (
                rows.map((r, idx) => (
                  <tr key={idx} className="border-b border-slate-100 hover:bg-slate-50">
                    {keys.map((k, i) => {
                      const isCurrency = isCurrencyColumn(k, headers[i]);
                      return (
                        <td key={k} className={`p-3 whitespace-nowrap ${isCurrency ? 'text-right font-mono tabular-nums' : ''}`}>
                          {formatReportCell(k, r[k], headers[i])}
                        </td>
                      );
                    })}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
