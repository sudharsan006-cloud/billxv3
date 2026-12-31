import React, { useEffect, useState } from 'react';
import { PackageCheck, Plus, Trash2 } from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { FormAlert, StatusBadge } from '../../components/StatusBadge';
import { SearchableOption, SearchableSelect } from '../../components/SearchableSelect';

interface MasterMaterial {
  id: string;
  code: string;
  name: string;
  category: string;
  unit: string;
  defaultGstRate: number;
  suggestedRate: number | null;
  suppliedBySelectedVendor?: boolean;
  mappedVendors?: Array<{
    vendorId: string;
    name: string;
    preferredRate: number | null;
    isPreferred: boolean;
  }>;
}

interface MasterVendor {
  id: string;
  vendorCode: string | null;
  name: string;
  gstNumber: string | null;
  address: string | null;
  state: string | null;
  phone: string | null;
  suppliesSelectedMaterial?: boolean;
  preferredRateForMaterial?: number | null;
}

interface WarehouseItem {
  id: string;
  code: string;
  name: string;
  locationType: string;
  projectId: string | null;
}

interface ProjectOpt {
  id: string;
  code: string;
  name: string;
}

interface PoOpt {
  id: string;
  poNumber: string;
  vendor: { id: string; name: string };
  items: Array<{ materialId: string; orderedQty: string; unitRate: string; gstRate?: string }>;
}

interface InLineItem {
  key: string;
  materialId: string;
  code: string;
  name: string;
  category: string;
  unit: string;
  orderedQty: string;
  deliveredQty: string;
  acceptedQty: string;
  rejectedQty: string;
  unitRate: string;
  gstRate: string;
  batchNo: string;
  remarks: string;
}

interface RecentGrn {
  id: string;
  grnNumber: string;
  receiptType: string;
  status: string;
  receivedDate: string;
  invoiceNumber: string | null;
  taxMode: string;
  taxableAmount: number | null;
  gstAmount: number | null;
  totalAmount: number | null;
  vendor: { name: string };
  project?: { code: string; name: string } | null;
  warehouse?: { code: string; name: string } | null;
  items: Array<{ id: string; material: { code: string; name: string; unit: string }; acceptedQty: string | number; rejectedQty: string | number; qualityStatus: string }>;
}

const makeLine = (): InLineItem => ({
  key: `${Date.now()}-${Math.random().toString(16).slice(2, 7)}`,
  materialId: '',
  code: '',
  name: '',
  category: '',
  unit: '',
  orderedQty: '0',
  deliveredQty: '',
  acceptedQty: '',
  rejectedQty: '0',
  unitRate: '0',
  gstRate: '18',
  batchNo: '',
  remarks: '',
});

export function MaterialsInPanel({
  fixedProjectId,
  pos = [],
  onPosted,
}: {
  fixedProjectId?: string;
  pos?: PoOpt[];
  onPosted?: () => void;
}) {
  const { can } = useAuth();
  const canSeeValuation = can('inventory:valuation:read');

  const [receiptType, setReceiptType] = useState<'CENTRAL_WAREHOUSE' | 'PROJECT_DIRECT'>(
    fixedProjectId ? 'PROJECT_DIRECT' : 'CENTRAL_WAREHOUSE'
  );
  const [targetProjectId, setTargetProjectId] = useState(fixedProjectId || '');
  const [warehouseId, setWarehouseId] = useState('');
  const [vendorId, setVendorId] = useState('');
  const [poId, setPoId] = useState('');
  const [grnNumber, setGrnNumber] = useState(() => `GRN-${Date.now().toString().slice(-6)}`);
  const [receivedDate, setReceivedDate] = useState(new Date().toISOString().slice(0, 10));
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState('');
  const [vehicleNo, setVehicleNo] = useState('');
  const [challanNo, setChallanNo] = useState('');
  const [taxMode, setTaxMode] = useState<'INTRA_STATE' | 'INTER_STATE'>('INTRA_STATE');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<InLineItem[]>([makeLine()]);

  const [materials, setMaterials] = useState<MasterMaterial[]>([]);
  const [vendors, setVendors] = useState<MasterVendor[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseItem[]>([]);
  const [projects, setProjects] = useState<ProjectOpt[]>([]);
  const [recentReceipts, setRecentReceipts] = useState<RecentGrn[]>([]);
  const [matLoading, setMatLoading] = useState(false);
  const [venLoading, setVenLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    if (fixedProjectId) {
      setTargetProjectId(fixedProjectId);
      setReceiptType('PROJECT_DIRECT');
    }
  }, [fixedProjectId]);

  const loadMasters = async () => {
    const [whRes, prRes, recRes] = await Promise.allSettled([
      api.get('/inventory/masters/warehouses'),
      fixedProjectId ? Promise.resolve({ data: { data: [] } }) : api.get('/projects'),
      fixedProjectId ? Promise.resolve({ data: { data: [] } }) : api.get('/pool/materials-in'),
    ]);
    if (whRes.status === 'fulfilled') setWarehouses(whRes.value.data?.data || []);
    if (prRes.status === 'fulfilled') setProjects(prRes.value.data?.data || []);
    if (recRes.status === 'fulfilled') setRecentReceipts(recRes.value.data?.data || []);
  };

  const searchMaterials = async (q = '') => {
    setMatLoading(true);
    try {
      const res = await api.get('/inventory/masters/materials', {
        params: {
          q,
          ...(targetProjectId ? { projectId: targetProjectId } : { scope: 'pool' }),
          ...(vendorId ? { vendorId } : {}),
          limit: 50,
        },
      });
      const fresh: MasterMaterial[] = res.data?.data || [];
      setMaterials((prev) => {
        const selectedIds = new Set(lines.map((l) => l.materialId).filter(Boolean));
        const retained = prev.filter((p) => selectedIds.has(p.id) && !fresh.some((f) => f.id === p.id));
        return [...fresh, ...retained];
      });
    } finally {
      setMatLoading(false);
    }
  };

  const searchVendors = async (q = '') => {
    setVenLoading(true);
    try {
      const activeMatId = lines.find((l) => l.materialId)?.materialId;
      const res = await api.get('/inventory/masters/vendors', {
        params: {
          q,
          ...(targetProjectId ? { projectId: targetProjectId } : {}),
          ...(activeMatId ? { materialId: activeMatId } : {}),
          limit: 50,
        },
      });
      const fresh: MasterVendor[] = res.data?.data || [];
      setVendors((prev) => {
        const retained = vendorId ? prev.filter((v) => v.id === vendorId && !fresh.some((f) => f.id === v.id)) : [];
        return [...fresh, ...retained];
      });
    } finally {
      setVenLoading(false);
    }
  };

  useEffect(() => {
    loadMasters();
    searchMaterials('');
    searchVendors('');
  }, [targetProjectId]);

  useEffect(() => {
    api
      .get('/inventory/masters/materials', {
        params: {
          q: '',
          ...(targetProjectId ? { projectId: targetProjectId } : { scope: 'pool' }),
          ...(vendorId ? { vendorId } : {}),
          limit: 50,
        },
      })
      .then((res) => {
        const fresh: MasterMaterial[] = res.data?.data || [];
        setMaterials((prev) => {
          const map = new Map(fresh.map((m) => [m.id, m]));
          for (const old of prev) {
            if (!map.has(old.id)) map.set(old.id, old);
          }
          return Array.from(map.values());
        });
        if (vendorId) {
          setLines((prevLines) =>
            prevLines.map((row) => {
              if (!row.materialId) return row;
              const matched = fresh.find((m) => m.id === row.materialId);
              if (!matched) return row;
              const mappedRate = matched.mappedVendors?.find((vm) => vm.vendorId === vendorId)?.preferredRate;
              const nextRate = mappedRate ?? matched.suggestedRate;
              if (nextRate === null || nextRate === undefined) return row;
              return { ...row, unitRate: String(nextRate) };
            })
          );
        }
      })
      .catch(() => {});
  }, [vendorId, targetProjectId]);

  const selectedVendor = vendors.find((v) => v.id === vendorId);

  const handlePoChange = (nextPoId: string) => {
    setPoId(nextPoId);
    const po = pos.find((p) => p.id === nextPoId);
    if (!po) return;
    setVendorId(po.vendor.id);
    if (po.items.length > 0) {
      setLines(
        po.items.map((pi) => {
          const mat = materials.find((m) => m.id === pi.materialId);
          return {
            ...makeLine(),
            materialId: pi.materialId,
            code: mat?.code || '',
            name: mat?.name || '',
            category: mat?.category || '',
            unit: mat?.unit || '',
            orderedQty: String(pi.orderedQty),
            deliveredQty: String(pi.orderedQty),
            acceptedQty: String(pi.orderedQty),
            rejectedQty: '0',
            unitRate: String(pi.unitRate || 0),
            gstRate: String(pi.gstRate ?? mat?.defaultGstRate ?? 18),
          };
        })
      );
    }
  };

  const updateLineMaterial = (idx: number, matId: string, opt?: SearchableOption<MasterMaterial>) => {
    const mat = opt?.meta || materials.find((m) => m.id === matId);
    setLines((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        if (!mat) {
          return { ...row, materialId: '', code: '', name: '', category: '', unit: '', unitRate: '0' };
        }
        const vendorMapping = vendorId
          ? mat.mappedVendors?.find((vm) => vm.vendorId === vendorId)
          : undefined;
        const chosenRate =
          vendorMapping?.preferredRate !== null && vendorMapping?.preferredRate !== undefined
            ? vendorMapping.preferredRate
            : mat.suggestedRate;
        return {
          ...row,
          materialId: mat.id,
          code: mat.code,
          name: mat.name,
          category: mat.category,
          unit: mat.unit,
          gstRate: String(mat.defaultGstRate ?? 18),
          unitRate:
            chosenRate !== null && chosenRate !== undefined
              ? String(chosenRate)
              : row.unitRate || '0',
        };
      })
    );
  };

  const calcTotals = lines.reduce(
    (acc, row) => {
      const qty = Number(row.acceptedQty) || 0;
      const rate = Number(row.unitRate) || 0;
      const gst = Number(row.gstRate) || 0;
      const taxable = Math.round(qty * rate * 100) / 100;
      const gstAmt = Math.round(((taxable * gst) / 100) * 100) / 100;
      return {
        taxable: acc.taxable + taxable,
        gst: acc.gst + gstAmt,
        total: acc.total + taxable + gstAmt,
      };
    },
    { taxable: 0, gst: 0, total: 0 }
  );

  const submitMaterialsIn = async (status: 'POSTED' | 'DRAFT') => {
    setError('');
    setSuccess('');
    if (!vendorId) {
      setError('Select a Supplier before submitting.');
      return;
    }
    const validLines = lines.filter((l) => l.materialId && Number(l.deliveredQty) > 0);
    if (validLines.length === 0) {
      setError('Add at least one valid material row with delivered quantity > 0.');
      return;
    }
    for (const l of validLines) {
      const deliv = Number(l.deliveredQty) || 0;
      const acc = Number(l.acceptedQty) || 0;
      const rej = Number(l.rejectedQty) || 0;
      if (acc + rej > deliv + 0.0001) {
        setError(`Quantity mismatch for ${l.name || 'material'}: Accepted (${acc}) + Rejected (${rej}) exceeds Delivered (${deliv}).`);
        return;
      }
    }
    if (receiptType === 'PROJECT_DIRECT' && !targetProjectId) {
      setError('Select a destination project for Direct-to-Project receipt.');
      return;
    }

    setSubmitting(true);
    try {
      const itemsPayload = validLines.map((l) => ({
        materialId: l.materialId,
        orderedQty: Number(l.orderedQty) || 0,
        deliveredQty: Number(l.deliveredQty),
        acceptedQty: Number(l.acceptedQty) || 0,
        rejectedQty: Number(l.rejectedQty) || 0,
        unitRate: Number(l.unitRate) || 0,
        gstRate: Number(l.gstRate) || 0,
        batchNo: l.batchNo || null,
        remarks: l.remarks || null,
      }));

      if (fixedProjectId && receiptType === 'PROJECT_DIRECT') {
        await api.post(`/inventory/projects/${fixedProjectId}/grns`, {
          poId: poId || null,
          warehouseId: warehouseId || null,
          vendorId,
          grnNumber,
          receivedDate,
          invoiceNumber: invoiceNumber || null,
          invoiceDate: invoiceDate || null,
          vehicleNo: vehicleNo || null,
          challanNo: challanNo || null,
          taxMode,
          notes: notes || null,
          items: itemsPayload,
        });
        setSuccess('Project GRN posted and accepted materials added to project ledger.');
      } else {
        await api.post('/pool/materials-in', {
          receiptType,
          projectId: receiptType === 'PROJECT_DIRECT' ? targetProjectId : null,
          warehouseId: warehouseId || null,
          poId: poId || null,
          vendorId,
          grnNumber,
          receivedDate,
          invoiceNumber: invoiceNumber || null,
          invoiceDate: invoiceDate || null,
          vehicleNo: vehicleNo || null,
          challanNo: challanNo || null,
          taxMode,
          status,
          notes: notes || null,
          items: itemsPayload,
        });
        setSuccess(
          status === 'DRAFT'
            ? `Draft receipt ${grnNumber} saved without updating stock.`
            : `Materials IN ${grnNumber} posted cleanly into stock ledger.`
        );
      }

      setGrnNumber(`GRN-${Date.now().toString().slice(-6)}`);
      setInvoiceNumber('');
      setLines([makeLine()]);
      await loadMasters();
      onPosted?.();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Materials IN submission failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePostDraft = async (grnId: string) => {
    setError('');
    setSuccess('');
    try {
      await api.post(`/pool/materials-in/${grnId}/post`);
      setSuccess('Draft Materials IN posted into immutable stock ledger.');
      await loadMasters();
      onPosted?.();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to post draft.');
    }
  };

  const filteredWarehouses = warehouses.filter((w) =>
    receiptType === 'CENTRAL_WAREHOUSE' ? w.locationType === 'CENTRAL' : !targetProjectId || !w.projectId || w.projectId === targetProjectId
  );

  return (
    <div className="space-y-6">
      {error && <FormAlert type="error" message={error} />}
      {success && <FormAlert type="success" message={success} />}

      <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <PackageCheck className="w-5 h-5 text-amber-600" aria-hidden="true" />
            <span>Multi-Line Materials IN / Goods Receipt (GRN)</span>
          </h2>
          <div className="flex gap-2 text-xs">
            {!fixedProjectId && (
              <>
                <button
                  type="button"
                  onClick={() => setReceiptType('CENTRAL_WAREHOUSE')}
                  className={`min-h-[44px] px-3 py-1.5 rounded-lg font-bold ${receiptType === 'CENTRAL_WAREHOUSE' ? 'bg-slate-900 text-white' : 'border border-slate-300 text-slate-700'}`}
                >
                  Central Warehouse Receipt
                </button>
                <button
                  type="button"
                  onClick={() => setReceiptType('PROJECT_DIRECT')}
                  className={`min-h-[44px] px-3 py-1.5 rounded-lg font-bold ${receiptType === 'PROJECT_DIRECT' ? 'bg-slate-900 text-white' : 'border border-slate-300 text-slate-700'}`}
                >
                  Direct-to-Project Receipt
                </button>
              </>
            )}
          </div>
        </div>

        {/* Header Fields */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label htmlFor="min-grn" className="block text-xs font-bold text-slate-700 mb-1">GRN Number *</label>
            <input id="min-grn" required value={grnNumber} onChange={(e) => setGrnNumber(e.target.value)} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono" />
          </div>
          <div>
            <label htmlFor="min-date" className="block text-xs font-bold text-slate-700 mb-1">Receipt Date *</label>
            <input id="min-date" type="date" required value={receivedDate} onChange={(e) => setReceivedDate(e.target.value)} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs" />
          </div>
          <div>
            <label htmlFor="min-inv" className="block text-xs font-bold text-slate-700 mb-1">Supplier Invoice #</label>
            <input id="min-inv" value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} placeholder="INV-2026-001" className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs" />
          </div>
          <div>
            <label htmlFor="min-inv-dt" className="block text-xs font-bold text-slate-700 mb-1">Invoice Date</label>
            <input id="min-inv-dt" type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs" />
          </div>

          <SearchableSelect
            label="Supplier"
            required
            placeholder="Search supplier name, GSTIN, code..."
            value={vendorId}
            onChange={(val) => setVendorId(val)}
            onSearch={searchVendors}
            loading={venLoading}
            options={vendors.map((v) => ({
              value: v.id,
              code: v.vendorCode || undefined,
              label: v.name,
              subtitle: [
                v.suppliesSelectedMaterial ? 'Preferred for selected item' : '',
                v.gstNumber ? `GST: ${v.gstNumber}` : '',
                v.state || '',
              ]
                .filter(Boolean)
                .join(' · '),
              meta: v,
            }))}
          />

          <div>
            <label htmlFor="min-wh" className="block text-xs font-bold text-slate-700 mb-1">
              Destination Warehouse / Store
            </label>
            <select id="min-wh" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs">
              <option value="">Default Store</option>
              {filteredWarehouses.map((w) => (
                <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
              ))}
            </select>
          </div>

          {!fixedProjectId && receiptType === 'PROJECT_DIRECT' && (
            <div>
              <label htmlFor="min-proj" className="block text-xs font-bold text-slate-700 mb-1">Destination Project *</label>
              <select id="min-proj" value={targetProjectId} onChange={(e) => setTargetProjectId(e.target.value)} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs">
                <option value="">Select Project...</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>{p.code} — {p.name}</option>
                ))}
              </select>
            </div>
          )}

          {pos.length > 0 && (
            <div>
              <label htmlFor="min-po" className="block text-xs font-bold text-slate-700 mb-1">Link Purchase Order</label>
              <select id="min-po" value={poId} onChange={(e) => handlePoChange(e.target.value)} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs">
                <option value="">Direct Purchase (No PO)</option>
                {pos.map((p) => (
                  <option key={p.id} value={p.id}>{p.poNumber} — {p.vendor.name}</option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label htmlFor="min-taxmode" className="block text-xs font-bold text-slate-700 mb-1">GST Tax Mode</label>
            <select id="min-taxmode" value={taxMode} onChange={(e) => setTaxMode(e.target.value as 'INTRA_STATE' | 'INTER_STATE')} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs">
              <option value="INTRA_STATE">Intra-State (CGST + SGST)</option>
              <option value="INTER_STATE">Inter-State (IGST)</option>
            </select>
          </div>
          <div>
            <label htmlFor="min-challan" className="block text-xs font-bold text-slate-700 mb-1">Challan / DC #</label>
            <input id="min-challan" placeholder="DC-101" value={challanNo} onChange={(e) => setChallanNo(e.target.value)} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs" />
          </div>
          <div>
            <label htmlFor="min-vehicle" className="block text-xs font-bold text-slate-700 mb-1">Vehicle Number</label>
            <input id="min-vehicle" placeholder="TN-45-AB-1234" value={vehicleNo} onChange={(e) => setVehicleNo(e.target.value)} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs" />
          </div>
        </div>

        {selectedVendor && (
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 flex flex-wrap gap-4">
            <span><strong>Supplier:</strong> {selectedVendor.name}</span>
            {selectedVendor.gstNumber && <span><strong>GSTIN:</strong> <span className="font-mono">{selectedVendor.gstNumber}</span></span>}
            {selectedVendor.state && <span><strong>State:</strong> {selectedVendor.state}</span>}
            {selectedVendor.phone && <span><strong>Phone:</strong> {selectedVendor.phone}</span>}
          </div>
        )}

        {/* Multi-Row Material Table */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="text-xs font-bold uppercase text-slate-700">Material Line Items</div>
            <button
              type="button"
              onClick={() => setLines((prev) => [...prev, makeLine()])}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-xs font-bold hover:bg-amber-100"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Add Material Row</span>
            </button>
          </div>

          <div className="space-y-3">
            {lines.map((row, idx) => {
              const deliv = Number(row.deliveredQty) || 0;
              const qty = Number(row.acceptedQty) || 0;
              const rej = Number(row.rejectedQty) || 0;
              const qtyMismatch = deliv > 0 && qty + rej > deliv + 0.0001;
              const rate = Number(row.unitRate) || 0;
              const gst = Number(row.gstRate) || 0;
              const taxable = Math.round(qty * rate * 100) / 100;
              const gstAmt = Math.round(((taxable * gst) / 100) * 100) / 100;
              const rowTotal = Math.round((taxable + gstAmt) * 100) / 100;
              return (
                <div key={row.key} className={`p-3.5 rounded-xl border space-y-3 ${qtyMismatch ? 'border-red-300 bg-red-50/40' : 'border-slate-200 bg-slate-50/70'}`}>
                  {lines.length > 1 && (
                    <div className="flex items-center justify-between text-xs border-b border-slate-200/80 pb-2">
                      <span className="font-bold text-slate-700">Item Line #{idx + 1}</span>
                      <button
                        type="button"
                        onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                        aria-label={`Remove row ${idx + 1}`}
                        className="billx-compact-btn h-8 px-2.5 inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 font-semibold"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Remove</span>
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-end">
                    <div className="lg:col-span-4">
                      <SearchableSelect
                        label={`Row ${idx + 1} Material`}
                        placeholder="Type code/name (e.g. cem, STL-12)..."
                        value={row.materialId}
                        onChange={(val, opt) => updateLineMaterial(idx, val, opt as SearchableOption<MasterMaterial>)}
                        onSearch={searchMaterials}
                        loading={matLoading}
                        options={materials.map((m) => {
                          const mappedV = vendorId ? m.mappedVendors?.find((vm) => vm.vendorId === vendorId) : undefined;
                          const displayRate = mappedV?.preferredRate ?? m.suggestedRate;
                          return {
                            value: m.id,
                            code: m.code,
                            label: m.name,
                            subtitle: [
                              m.category,
                              m.unit,
                              m.suppliedBySelectedVendor ? 'Mapped to Supplier' : '',
                              canSeeValuation && displayRate ? `₹${displayRate}/${m.unit}` : '',
                            ]
                              .filter(Boolean)
                              .join(' · '),
                            meta: m,
                          };
                        })}
                      />
                    </div>
                    <div className="lg:col-span-2">
                      <label className="block text-xs font-semibold text-slate-600 mb-1">Unit / Cat</label>
                      <div className="min-h-[44px] h-[44px] px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs flex items-center justify-between">
                        <span className="font-bold">{row.unit || '—'}</span>
                        <span className="text-slate-500 truncate ml-1">{row.category || ''}</span>
                      </div>
                    </div>
                    <div className="lg:col-span-2">
                      <label htmlFor={`min-dlv-${row.key}`} className="block text-xs font-semibold text-slate-700 mb-1">Delivered *</label>
                      <input
                        id={`min-dlv-${row.key}`}
                        type="number"
                        step="0.001"
                        value={row.deliveredQty}
                        onChange={(e) => {
                          const val = e.target.value;
                          setLines((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, deliveredQty: val, acceptedQty: val, rejectedQty: '0' } : r
                            )
                          );
                        }}
                        className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs"
                      />
                    </div>
                    <div className="lg:col-span-2">
                      <label htmlFor={`min-acc-${row.key}`} className="block text-xs font-semibold text-emerald-700 mb-1">Accepted *</label>
                      <input
                        id={`min-acc-${row.key}`}
                        type="number"
                        step="0.001"
                        value={row.acceptedQty}
                        onChange={(e) => {
                          const nextAccStr = e.target.value;
                          setLines((prev) =>
                            prev.map((r, i) => {
                              if (i !== idx) return r;
                              const d = Number(r.deliveredQty) || 0;
                              const a = Number(nextAccStr) || 0;
                              const nextRej = d > 0 && nextAccStr !== '' && a <= d ? String(Math.round((d - a) * 1000) / 1000) : r.rejectedQty;
                              return { ...r, acceptedQty: nextAccStr, rejectedQty: nextRej };
                            })
                          );
                        }}
                        className={`w-full min-h-[44px] px-2.5 py-2 rounded-lg border bg-white text-xs ${qtyMismatch ? 'border-red-500' : 'border-slate-300'}`}
                      />
                    </div>
                    <div className="lg:col-span-2">
                      <label htmlFor={`min-rej-${row.key}`} className="block text-xs font-semibold text-red-700 mb-1">Rejected</label>
                      <input
                        id={`min-rej-${row.key}`}
                        type="number"
                        step="0.001"
                        value={row.rejectedQty}
                        onChange={(e) =>
                          setLines((prev) => prev.map((r, i) => (i === idx ? { ...r, rejectedQty: e.target.value } : r)))
                        }
                        className={`w-full min-h-[44px] px-2.5 py-2 rounded-lg border bg-white text-xs ${qtyMismatch ? 'border-red-500' : 'border-slate-300'}`}
                      />
                    </div>
                  </div>
                  {qtyMismatch && (
                    <div className="text-xs font-semibold text-red-700">
                      Accepted ({qty}) + Rejected ({rej}) cannot exceed Delivered quantity ({deliv}).
                    </div>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 items-end text-xs">
                    <div>
                      <label htmlFor={`min-rate-${row.key}`} className="block text-[11px] font-semibold text-slate-600 mb-1">Rate (₹)</label>
                      {canSeeValuation ? (
                        <input
                          id={`min-rate-${row.key}`}
                          type="number"
                          step="0.01"
                          value={row.unitRate}
                          onChange={(e) =>
                            setLines((prev) => prev.map((r, i) => (i === idx ? { ...r, unitRate: e.target.value } : r)))
                          }
                          className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs"
                        />
                      ) : (
                        <div
                          id={`min-rate-${row.key}`}
                          className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-200 bg-slate-100 text-xs font-mono text-slate-600 flex items-center"
                        >
                          REDACTED
                        </div>
                      )}
                    </div>
                    <div>
                      <label htmlFor={`min-gst-${row.key}`} className="block text-[11px] font-semibold text-slate-600 mb-1">GST %</label>
                      <select
                        id={`min-gst-${row.key}`}
                        value={row.gstRate}
                        onChange={(e) =>
                          setLines((prev) => prev.map((r, i) => (i === idx ? { ...r, gstRate: e.target.value } : r)))
                        }
                        className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs"
                      >
                        <option value="0">0%</option>
                        <option value="5">5%</option>
                        <option value="12">12%</option>
                        <option value="18">18%</option>
                        <option value="28">28%</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor={`min-batch-${row.key}`} className="block text-[11px] font-semibold text-slate-600 mb-1">Batch #</label>
                      <input
                        id={`min-batch-${row.key}`}
                        value={row.batchNo}
                        onChange={(e) =>
                          setLines((prev) => prev.map((r, i) => (i === idx ? { ...r, batchNo: e.target.value } : r)))
                        }
                        placeholder="Optional"
                        className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs"
                      />
                    </div>
                    <div className="col-span-2 min-h-[44px] h-[44px] bg-white border border-slate-200 rounded-lg px-3 flex justify-between items-center">
                      {canSeeValuation ? (
                        <>
                          <span className="text-slate-600 truncate">Taxable: ₹{taxable.toLocaleString('en-IN')} · GST: ₹{gstAmt.toLocaleString('en-IN')}</span>
                          <span className="font-bold text-slate-900 ml-2 shrink-0">₹{rowTotal.toLocaleString('en-IN')}</span>
                        </>
                      ) : (
                        <span className="text-slate-600 font-mono">REDACTED</span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Invoice Summary & Actions */}
        <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-slate-200">
          {canSeeValuation ? (
            <div className="text-xs space-y-1">
              <div>
                Taxable Value: <strong className="font-mono">₹{calcTotals.taxable.toLocaleString('en-IN')}</strong> ·{' '}
                {taxMode === 'INTRA_STATE' ? (
                  <>
                    CGST: <strong className="font-mono">₹{(calcTotals.gst / 2).toLocaleString('en-IN')}</strong> · SGST:{' '}
                    <strong className="font-mono">₹{(calcTotals.gst / 2).toLocaleString('en-IN')}</strong>
                  </>
                ) : (
                  <>
                    IGST: <strong className="font-mono">₹{calcTotals.gst.toLocaleString('en-IN')}</strong>
                  </>
                )}
              </div>
              <div className="text-sm font-bold text-slate-900">
                Total Invoice Value: ₹{calcTotals.total.toLocaleString('en-IN')}
              </div>
            </div>
          ) : (
            <div className="text-sm font-mono font-bold text-slate-700">
              Total Invoice Value: REDACTED
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {!fixedProjectId && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => submitMaterialsIn('DRAFT')}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold"
              >
                Save Draft
              </button>
            )}
            <button
              type="button"
              disabled={submitting}
              onClick={() => submitMaterialsIn('POSTED')}
              className="min-h-[44px] px-5 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold"
            >
              {submitting ? 'Posting...' : 'Post Materials IN & Update Stock'}
            </button>
          </div>
        </div>
      </div>

      {/* Recent Pool / Central Materials IN List */}
      {!fixedProjectId && recentReceipts.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="p-3.5 border-b border-slate-200 font-bold text-sm text-slate-900">
            Recent Materials IN & Draft Receipts
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 uppercase text-slate-700">
                  <th className="p-3">GRN #</th>
                  <th className="p-3">Date</th>
                  <th className="p-3">Supplier</th>
                  <th className="p-3">Destination</th>
                  <th className="p-3">Items</th>
                  <th className="p-3 text-right">Total Invoice</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Action</th>
                </tr>
              </thead>
              <tbody>
                {recentReceipts.map((g) => (
                  <tr key={g.id} className="border-b border-slate-100">
                    <td className="p-3 font-mono font-bold">{g.grnNumber}</td>
                    <td className="p-3">{String(g.receivedDate).slice(0, 10)}</td>
                    <td className="p-3 font-medium">{g.vendor.name}</td>
                    <td className="p-3">{g.project ? g.project.code : g.warehouse?.name || 'Central Pool'}</td>
                    <td className="p-3">
                      {g.items.map((it) => `${it.material.code}: ${it.acceptedQty} ${it.material.unit}`).join(', ')}
                    </td>
                    <td className="p-3 text-right font-mono">
                      {g.totalAmount === null ? 'REDACTED' : `₹${Number(g.totalAmount).toLocaleString('en-IN')}`}
                    </td>
                    <td className="p-3">
                      <StatusBadge label={g.status} tone={g.status === 'POSTED' ? 'emerald' : g.status === 'DRAFT' ? 'amber' : 'red'} />
                    </td>
                    <td className="p-3">
                      {g.status === 'DRAFT' && (
                        <button
                          type="button"
                          onClick={() => handlePostDraft(g.id)}
                          className="min-h-[36px] px-3 py-1 rounded bg-slate-900 text-white text-xs font-bold"
                        >
                          Post Draft
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
