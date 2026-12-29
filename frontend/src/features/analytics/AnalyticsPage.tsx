import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { Download, Info, TrendingUp, Layers } from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { FormAlert, StatusBadge } from '../../components/StatusBadge';

interface FourMData {
  material: {
    totalIssuedCost: number;
    totalWastedCost: number;
    overallWastePct: number;
    lowStockCount: number;
    items: Array<{ code: string; name: string; issuedCost: number; wastedCost: number; wastePct: number }>;
  };
  manpower: {
    totalManHours: number;
    totalOvertimeHours: number;
    totalWageCost: number;
    manHoursPerUnit: number;
    byTrade: Array<{ role: string; manHours: number; wageCost: number }>;
  };
  machine: {
    equipmentCount: number;
    fleetUtilizationPct: number;
    productiveHours: number;
    downtimeHours: number;
    totalFuelLitres: number;
    totalOpCost: number;
    totalMaintCost: number;
    serviceDueCount: number;
    assets: Array<{ assetCode: string; name: string; utilizationPct: number; opCost: number }>;
  };
  method: {
    dsrCount: number;
    workEntriesCount: number;
    avgCycleMinutes: number;
    measurementCount: number;
    measurementVerificationRate: number;
    raBillCount: number;
    billRejectionRate: number;
  };
  dataLineage: Record<string, string>;
}

interface EvmData {
  evm: {
    bac: number;
    pv: number;
    ev: number;
    ac: number;
    sv: number;
    cv: number;
    spi: number;
    cpi: number;
    eac: number;
    etc: number;
    vac: number;
    percentComplete: number;
    statusFlag: string;
  };
  sCurve: Array<{
    month: string;
    pvCumulative: number;
    evCumulative: number;
    acCumulative: number;
    cashInCumulative: number;
  }>;
  lineage: Record<string, string>;
}

interface SummaryData {
  kpis: {
    completionPct: number;
    billedGross: number;
    totalReceived: number;
    pendingReceivables: number;
    totalExpenses: number;
    vendorDues: number;
    costOverrun: number;
    openPoCommitments: number;
    overdueMaintenanceCount: number;
  };
}

export function AnalyticsPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { t } = useTranslation();
  const { can } = useAuth();

  const [tab, setTab] = useState<'evm' | '4m' | 'summary'>('evm');
  const [fourM, setFourM] = useState<FourMData | null>(null);
  const [evmData, setEvmData] = useState<EvmData | null>(null);
  const [summary, setSummary] = useState<SummaryData | null>(null);
  const [showLineage, setShowLineage] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!projectId) return;
    Promise.all([
      can('analytics:4m:read') ? api.get(`/analytics/projects/${projectId}/4m`) : Promise.resolve({ data: null }),
      can('analytics:evm:read') ? api.get(`/analytics/projects/${projectId}/evm`) : Promise.resolve({ data: null }),
      can('report:export') ? api.get(`/reports/projects/${projectId}/summary`) : Promise.resolve({ data: null }),
    ])
      .then(([m4Res, evmRes, sumRes]) => {
        if (m4Res.data?.data) setFourM(m4Res.data.data);
        if (evmRes.data?.data) setEvmData(evmRes.data.data);
        if (sumRes.data?.data) setSummary(sumRes.data.data);
      })
      .catch(() => setError('Failed to load analytics dashboards.'));
  }, [projectId]);

  const exportReport = async (format: 'csv' | 'xlsx' | 'pdf') => {
    if (!projectId) return;
    const res = await api.get(`/reports/projects/${projectId}/export?format=${format}`, {
      responseType: 'blob',
    });
    const url = window.URL.createObjectURL(res.data);
    const a = document.createElement('a');
    a.href = url;
    a.download = `BillX_V3_Summary.${format}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('analytics.title')}</h1>
          <p className="text-sm text-slate-600">
            {t('analytics.projectScopeLabel')} · Earned Value (PV / EV / AC), 4M Operational Insights & Executive Cashflow Reports
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowLineage((s) => !s)}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-semibold"
        >
          <Info className="w-4 h-4 text-slate-700" aria-hidden="true" />
          <span>{showLineage ? 'Hide Data Lineage' : 'Show Data Lineage'}</span>
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        {can('analytics:evm:read') && (
          <button
            type="button"
            onClick={() => setTab('evm')}
            className={`px-4 py-2 rounded-lg text-sm font-semibold ${tab === 'evm' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300'}`}
          >
            EVM & S-Curve
          </button>
        )}
        {can('analytics:4m:read') && (
          <button
            type="button"
            onClick={() => setTab('4m')}
            className={`px-4 py-2 rounded-lg text-sm font-semibold ${tab === '4m' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300'}`}
          >
            4M Breakdown
          </button>
        )}
        {can('report:export') && (
          <button
            type="button"
            onClick={() => setTab('summary')}
            className={`px-4 py-2 rounded-lg text-sm font-semibold ${tab === 'summary' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300'}`}
          >
            Summary & Exports
          </button>
        )}
      </div>

      {error && <FormAlert type="error" message={error} />}

      {showLineage && (evmData?.lineage || fourM?.dataLineage) && (
        <section className="bg-slate-900 text-slate-100 rounded-xl p-4 text-xs space-y-1.5">
          <div className="font-bold text-amber-400 uppercase tracking-wide flex items-center gap-2">
            <Layers className="w-4 h-4" aria-hidden="true" />
            <span>Metric Data Lineage & Audit Backing</span>
          </div>
          {evmData?.lineage && Object.entries(evmData.lineage).map(([k, v]) => (
            <div key={k}><span className="font-mono text-amber-300">{k}:</span> {v}</div>
          ))}
          {fourM?.dataLineage && Object.entries(fourM.dataLineage).map(([k, v]) => (
            <div key={k}><span className="font-mono text-emerald-300">4M.{k}:</span> {v}</div>
          ))}
        </section>
      )}

      {tab === 'evm' && evmData && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <div className="text-xs text-slate-500">SPI (Schedule Performance)</div>
              <div className={`text-2xl font-bold ${evmData.evm.spi >= 1 ? 'text-emerald-700' : 'text-amber-700'}`}>
                {evmData.evm.spi}
              </div>
              <div className="text-xs text-slate-500">SV: ₹{evmData.evm.sv.toLocaleString('en-IN')}</div>
            </div>
            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <div className="text-xs text-slate-500">CPI (Cost Performance)</div>
              <div className={`text-2xl font-bold ${evmData.evm.cpi >= 1 ? 'text-emerald-700' : 'text-red-700'}`}>
                {evmData.evm.cpi}
              </div>
              <div className="text-xs text-slate-500">CV: ₹{evmData.evm.cv.toLocaleString('en-IN')}</div>
            </div>
            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <div className="text-xs text-slate-500">Earned Value (EV)</div>
              <div className="text-xl font-bold text-slate-900">₹{evmData.evm.ev.toLocaleString('en-IN')}</div>
              <div className="text-xs text-slate-500">{evmData.evm.percentComplete}% Complete</div>
            </div>
            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <div className="text-xs text-slate-500">Forecast EAC</div>
              <div className="text-xl font-bold text-slate-900">₹{evmData.evm.eac.toLocaleString('en-IN')}</div>
              <StatusBadge label={evmData.evm.statusFlag} />
            </div>
          </div>

          <section className="bg-white rounded-xl border border-slate-200 p-5">
            <h2 className="text-base font-bold text-slate-900 mb-1 flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-slate-700" aria-hidden="true" />
              <span>Earned Value S-Curve (PV vs EV vs AC vs Cash Received)</span>
            </h2>
            <p className="text-xs text-slate-500 mb-4">Tufte minimalist time-series of cumulative value in INR</p>
            {evmData.sCurve.length > 0 ? (
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={evmData.sCurve} margin={{ top: 8, right: 16, bottom: 8, left: 8 }}>
                    <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#334155' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#334155' }} />
                    <Tooltip />
                    <Line type="monotone" dataKey="pvCumulative" name="Planned (PV)" stroke="#64748B" strokeWidth={2} dot={false} />
                    <Line type="monotone" dataKey="evCumulative" name="Earned (EV)" stroke="#059669" strokeWidth={2.5} dot={false} />
                    <Line type="monotone" dataKey="acCumulative" name="Actual Cost (AC)" stroke="#D97706" strokeWidth={2} dot={false} />
                    <Line type="monotone" dataKey="cashInCumulative" name="Cash Paid" stroke="#0F172A" strokeDasharray="4 4" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="p-8 text-center text-sm text-slate-500">
                Add BOQ schedules, bills, or site expenses to populate the S-Curve.
              </div>
            )}
          </section>
        </div>
      )}

      {tab === '4m' && fourM && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1">
              <div className="text-xs font-bold uppercase text-amber-700">1. Material (This Project)</div>
              <div className="text-xl font-bold">₹{fourM.material.totalIssuedCost.toLocaleString('en-IN')}</div>
              <div className="text-xs text-slate-600">Waste: {fourM.material.overallWastePct}% · Low stock: {fourM.material.lowStockCount}</div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1">
              <div className="text-xs font-bold uppercase text-blue-700">2. Manpower (This Project)</div>
              <div className="text-xl font-bold">{fourM.manpower.totalManHours} hrs</div>
              <div className="text-xs text-slate-600">Wages: ₹{fourM.manpower.totalWageCost.toLocaleString('en-IN')} · {fourM.manpower.manHoursPerUnit} mh/unit</div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1">
              <div className="text-xs font-bold uppercase text-emerald-700">3. Machine (This Project)</div>
              <div className="text-xl font-bold">{fourM.machine.fleetUtilizationPct}% util</div>
              <div className="text-xs text-slate-600">Fuel Usage (This Project): {fourM.machine.totalFuelLitres} L · Service due: {fourM.machine.serviceDueCount}</div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1">
              <div className="text-xs font-bold uppercase text-slate-700">4. Method (This Project)</div>
              <div className="text-xl font-bold">{fourM.method.measurementVerificationRate}% verified</div>
              <div className="text-xs text-slate-600">Avg cycle: {fourM.method.avgCycleMinutes} min · Reject rate: {fourM.method.billRejectionRate}%</div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white rounded-xl border border-slate-200 p-5">
              <h2 className="text-sm font-bold text-slate-900 mb-3">Manpower Hours by Trade</h2>
              {fourM.manpower.byTrade.length > 0 ? (
                <div className="h-60">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={fourM.manpower.byTrade}>
                      <CartesianGrid stroke="#E2E8F0" vertical={false} />
                      <XAxis dataKey="role" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="manHours" name="Man-Hours" fill="#0F172A" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="text-sm text-slate-500">No manpower logs recorded yet.</p>
              )}
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-5">
              <h2 className="text-sm font-bold text-slate-900 mb-3">Machine Utilization (%)</h2>
              {fourM.machine.assets.length > 0 ? (
                <div className="h-60">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={fourM.machine.assets}>
                      <CartesianGrid stroke="#E2E8F0" vertical={false} />
                      <XAxis dataKey="assetCode" tick={{ fontSize: 11 }} />
                      <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="utilizationPct" name="Utilization %" fill="#059669" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="text-sm text-slate-500">No fleet utilization logs recorded yet.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'summary' && summary && (
        <div className="space-y-6">
          <div className="flex flex-wrap gap-3">
            <button type="button" onClick={() => exportReport('csv')} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-semibold">
              <Download className="w-4 h-4" aria-hidden="true" />
              <span>Export CSV</span>
            </button>
            <button type="button" onClick={() => exportReport('xlsx')} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-700 text-white text-sm font-semibold">
              <Download className="w-4 h-4" aria-hidden="true" />
              <span>Export Excel</span>
            </button>
            <button type="button" onClick={() => exportReport('pdf')} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-amber-600 text-white text-sm font-semibold">
              <Download className="w-4 h-4" aria-hidden="true" />
              <span>Export PDF</span>
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <div className="text-xs text-slate-500">Completion %</div>
              <div className="text-xl font-bold">{summary.kpis.completionPct}%</div>
            </div>
            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <div className="text-xs text-slate-500">Pending Receivables</div>
              <div className="text-xl font-bold text-amber-700">₹{summary.kpis.pendingReceivables.toLocaleString('en-IN')}</div>
            </div>
            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <div className="text-xs text-slate-500">Pending Supplier Dues</div>
              <div className="text-xl font-bold text-red-700">₹{summary.kpis.vendorDues.toLocaleString('en-IN')}</div>
            </div>
            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <div className="text-xs text-slate-500">Open PO Commitments</div>
              <div className="text-xl font-bold">₹{summary.kpis.openPoCommitments.toLocaleString('en-IN')}</div>
            </div>
            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <div className="text-xs text-slate-500">Cost Overrun vs Budget</div>
              <div className="text-xl font-bold text-red-700">₹{summary.kpis.costOverrun.toLocaleString('en-IN')}</div>
            </div>
            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <div className="text-xs text-slate-500">Overdue Maint Alerts</div>
              <div className="text-xl font-bold">{summary.kpis.overdueMaintenanceCount}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
