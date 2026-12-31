import React, { useEffect, useState } from 'react';
import { Link2, Power, Trash2 } from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { FormAlert, StatusBadge } from '../../components/StatusBadge';
import { SearchableSelect } from '../../components/SearchableSelect';
import { ProjectSummary } from '../../types/project';
import {
  CategoryRow,
  EquipmentFormState,
  GstSlabRow,
  MasterEquipment,
  MasterMaterial,
  MasterSupplier,
  MaterialFormState,
  SupplierFormState,
  UnitRow,
  WarehouseRow,
} from './masters/masterTypes';
import { MaterialsMasterView } from './masters/MaterialsMasterView';
import { SupplierMasterView } from './masters/SupplierMasterView';
import { MachineryMasterView } from './masters/MachineryMasterView';

interface MappingRow {
  id: string;
  materialId: string;
  vendorId: string;
  vendorMaterialCode?: string | null;
  preferredRate: number | null;
  leadTimeDays: number | null;
  minOrderQty?: number | null;
  isPreferred: boolean;
  isActive: boolean;
  notes?: string | null;
  material: { code: string; name: string; unit: string };
  vendor: { vendorCode: string | null; name: string };
}

const WAREHOUSE_TYPES = [
  { value: 'CENTRAL', label: 'Central Warehouse' },
  { value: 'SITE_STORE', label: 'Project Site Warehouse' },
  { value: 'TEMPORARY', label: 'Temporary Storage Location' },
  { value: 'YARD', label: 'Equipment / Material Yard' },
];

const INITIAL_MAT_FORM: MaterialFormState = {
  code: '',
  name: '',
  nameTa: '',
  category: 'Cement',
  unit: 'BAG',
  standardRate: '0',
  gstSlabId: '',
  defaultGstRate: '18',
  hsnCode: '',
  reorderLevel: '20',
  defaultWarehouseId: '',
  openingStock: '0',
  aliases: '',
  description: '',
  isActive: true,
};

const INITIAL_SUP_FORM: SupplierFormState = {
  organizationAddressDetailId: '',
  organizationAddressLabel: '',
  vendorCode: '',
  name: '',
  vendorType: 'MATERIAL_SUPPLIER',
  contactPerson: '',
  phone: '',
  alternatePhone: '',
  email: '',
  gstNumber: '',
  panNumber: '',
  addressLine1: '',
  addressLine2: '',
  city: '',
  district: '',
  state: 'Tamil Nadu',
  pinCode: '',
  stateCode: '33',
  paymentTerms: 'Net 30 Days',
  notes: '',
  manpowerCategory: '',
  skillTier: 'SKILLED',
  workerType: '',
  availableWorkforce: '',
  defaultDailyRate: '',
  serviceLocation: '',
  isActive: true,
};

const INITIAL_EQ_FORM: EquipmentFormState = {
  assetCode: '',
  name: '',
  category: 'Earthmoving',
  brand: '',
  model: '',
  registrationNumber: '',
  serialNumber: '',
  capacity: '',
  ownership: 'OWNED' as 'OWNED' | 'RENTED',
  hourlyRate: '1800',
  rentalRateUnit: 'DAY' as 'HOUR' | 'DAY' | 'MONTH',
  dailyRate: '0',
  rentalStartDate: '',
  rentalEndDate: '',
  purchaseDate: '',
  purchaseValue: '',
  gstRate: '18',
  currentWarehouseId: '',
  vendorId: '',
  meterType: 'HOURS' as 'HOURS' | 'KM' | 'DAYS',
  serviceIntervalHours: '250',
  currentMeterHours: '0',
  status: 'ACTIVE' as 'ACTIVE' | 'MAINTENANCE' | 'IDLE' | 'RETIRED',
  warrantyExpiry: '',
  insuranceExpiry: '',
  remarks: '',
  isActive: true,
};

export function InventoryMastersPanel({
  fixedProjectId,
  onChanged,
}: {
  fixedProjectId?: string;
  onChanged?: () => void;
}) {
  const { can } = useAuth();
  const canManage = can('master:manage') || can('inventory:master:manage');
  const canManageSuppliers = canManage || can('supplier:manage');
  const canFleet = canManage || can('machinery:manage') || can('fleet:manage');
  const canSeeVal = can('inventory:valuation:read');

  // Strict Section Order: 1. Units/Categories/GST/Warehouses -> 2. Materials -> 3. Material-Supplier Mapping -> 4. Supplier -> 5. Machinery
  const [subTab, setSubTab] = useState<'lookups' | 'materials' | 'mappings' | 'vendors' | 'machinery'>('lookups');

  const [materials, setMaterials] = useState<MasterMaterial[]>([]);
  const [suppliers, setSuppliers] = useState<MasterSupplier[]>([]);
  const [mappings, setMappings] = useState<MappingRow[]>([]);
  const [machinery, setMachinery] = useState<MasterEquipment[]>([]);
  const [units, setUnits] = useState<UnitRow[]>([]);
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [gstSlabs, setGstSlabs] = useState<GstSlabRow[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseRow[]>([]);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);

  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [confirmLookupDelete, setConfirmLookupDelete] = useState<{
    endpoint: string;
    label: string;
  } | null>(null);

  const [editingMaterialId, setEditingMaterialId] = useState<string | null>(null);
  const [matForm, setMatForm] = useState(INITIAL_MAT_FORM);

  const [editingSupplierId, setEditingSupplierId] = useState<string | null>(null);
  const [supForm, setSupForm] = useState(INITIAL_SUP_FORM);

  const [mapForm, setMapForm] = useState({
    materialId: '',
    vendorId: '',
    vendorMaterialCode: '',
    preferredRate: '',
    leadTimeDays: '2',
    minOrderQty: '',
    isPreferred: true,
    notes: '',
  });

  const [editingEquipmentId, setEditingEquipmentId] = useState<string | null>(null);
  const [eqForm, setEqForm] = useState(INITIAL_EQ_FORM);

  const [uomForm, setUomForm] = useState({ code: '', name: '', nameTa: '', category: 'COUNT' });
  const [catForm, setCatForm] = useState({ code: '', name: '' });
  const [gstForm, setGstForm] = useState({ name: '', gstPct: '18', hsnSacCode: '', isDefault: false });
  const [whForm, setWhForm] = useState({
    code: '',
    name: '',
    locationType: 'CENTRAL',
    projectId: '',
    addressLine1: '',
    city: '',
    district: '',
    state: 'Tamil Nadu',
    pinCode: '',
  });

  const uniqueCategories = Array.from(
    categories
      .reduce((acc, c) => {
        const key = c.name.trim().toLowerCase();
        if (!acc.has(key)) acc.set(key, c);
        return acc;
      }, new Map<string, CategoryRow>())
      .values()
  );

  const loadAll = async () => {
    const [mRes, vRes, mpRes, eqRes, uRes, cRes, gRes, wRes, pRes] = await Promise.allSettled([
      api.get('/inventory/masters/materials', {
        params: { activeOnly: 'false', limit: 100, ...(fixedProjectId ? { projectId: fixedProjectId } : {}) },
      }),
      api.get('/inventory/masters/vendors', { params: { activeOnly: 'false', limit: 100 } }),
      api.get('/inventory/masters/mappings', { params: { activeOnly: 'false' } }),
      api.get('/inventory/masters/equipment', { params: { activeOnly: 'false', limit: 100 } }),
      api.get('/inventory/masters/units', { params: { activeOnly: 'false' } }),
      api.get('/inventory/masters/categories', { params: { activeOnly: 'false' } }),
      api.get('/inventory/masters/gst-slabs', { params: { activeOnly: 'false' } }),
      api.get('/inventory/masters/warehouses', { params: { activeOnly: 'false' } }),
      api.get('/projects'),
    ]);
    if (mRes.status === 'fulfilled') setMaterials(mRes.value.data?.data || []);
    if (vRes.status === 'fulfilled') setSuppliers(vRes.value.data?.data || []);
    if (mpRes.status === 'fulfilled') setMappings(mpRes.value.data?.data || []);
    if (eqRes.status === 'fulfilled') setMachinery(eqRes.value.data?.data || []);
    if (uRes.status === 'fulfilled') setUnits(uRes.value.data?.data || []);
    if (cRes.status === 'fulfilled') setCategories(cRes.value.data?.data || []);
    if (gRes.status === 'fulfilled') setGstSlabs(gRes.value.data?.data || []);
    if (wRes.status === 'fulfilled') setWarehouses(wRes.value.data?.data || []);
    if (pRes.status === 'fulfilled') setProjects(pRes.value.data?.data || []);
  };

  useEffect(() => {
    loadAll();
  }, [fixedProjectId]);

  const handleSaveMaterial = async (e: React.FormEvent): Promise<boolean> => {
    e.preventDefault();
    setError('');
    setSuccess('');
    const payload = {
      projectId: fixedProjectId || null,
      code: matForm.code.trim(),
      name: matForm.name.trim(),
      nameTa: matForm.nameTa.trim() || null,
      category: matForm.category,
      unit: matForm.unit,
      standardRate: Number(matForm.standardRate) || 0,
      gstSlabId: matForm.gstSlabId || null,
      defaultGstRate: Number(matForm.defaultGstRate) || 0,
      hsnCode: matForm.hsnCode.trim() || null,
      reorderLevel: Number(matForm.reorderLevel) || 0,
      defaultWarehouseId: matForm.defaultWarehouseId || null,
      openingStock: editingMaterialId ? undefined : Number(matForm.openingStock) || 0,
      aliases: matForm.aliases.trim() || null,
      description: matForm.description.trim() || null,
      isActive: matForm.isActive,
    };
    try {
      if (editingMaterialId) {
        await api.patch(`/inventory/masters/materials/${editingMaterialId}`, payload);
        setSuccess(`Material ${matForm.code.toUpperCase()} updated.`);
      } else {
        await api.post('/inventory/masters/materials', payload);
        setSuccess(`Material ${matForm.code.toUpperCase()} registered cleanly.`);
      }
      setEditingMaterialId(null);
      setMatForm(INITIAL_MAT_FORM);
      await loadAll();
      onChanged?.();
      return true;
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to save material.');
      return false;
    }
  };

  const handleToggleMaterialActive = async (m: MasterMaterial) => {
    try {
      await api.patch(`/inventory/masters/materials/${m.id}`, { isActive: !m.isActive });
      await loadAll();
      onChanged?.();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Status update failed.');
    }
  };

  const handleSaveSupplier = async (e: React.FormEvent): Promise<boolean> => {
    e.preventDefault();
    setError('');
    setSuccess('');
    const isManpower = supForm.vendorType === 'MANPOWER_SUPPLIER';
    const payload = {
      projectId: null,
      organizationAddressDetailId: supForm.organizationAddressDetailId || null,
      vendorCode: supForm.vendorCode.trim() || null,
      name: supForm.name.trim(),
      vendorType: supForm.vendorType,
      contactPerson: supForm.contactPerson.trim() || null,
      phone: supForm.phone.trim() || null,
      alternatePhone: supForm.alternatePhone.trim() || null,
      email: supForm.email.trim() || null,
      gstNumber: supForm.gstNumber.trim() || null,
      panNumber: supForm.panNumber.trim() || null,
      addressLine1: supForm.addressLine1.trim() || null,
      addressLine2: supForm.addressLine2.trim() || null,
      city: supForm.city.trim() || null,
      district: supForm.district.trim() || null,
      state: supForm.state.trim() || null,
      pinCode: supForm.pinCode.trim() || null,
      stateCode: supForm.stateCode.trim() || null,
      paymentTerms: supForm.paymentTerms.trim() || null,
      notes: supForm.notes.trim() || null,
      manpowerCategory: isManpower ? supForm.manpowerCategory.trim() || null : null,
      skillTier: isManpower ? supForm.skillTier || null : null,
      workerType: isManpower ? supForm.workerType.trim() || null : null,
      availableWorkforce: isManpower && supForm.availableWorkforce ? Number(supForm.availableWorkforce) : null,
      defaultDailyRate: isManpower && supForm.defaultDailyRate ? Number(supForm.defaultDailyRate) : null,
      serviceLocation: isManpower ? supForm.serviceLocation.trim() || null : null,
      isActive: supForm.isActive,
    };
    try {
      if (editingSupplierId) {
        await api.patch(`/inventory/masters/vendors/${editingSupplierId}`, payload);
        setSuccess(`Supplier ${supForm.name} updated.`);
      } else {
        await api.post('/inventory/masters/vendors', payload);
        setSuccess(`Supplier ${supForm.name} saved.`);
      }
      setEditingSupplierId(null);
      setSupForm(INITIAL_SUP_FORM);
      await loadAll();
      onChanged?.();
      return true;
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to save supplier.');
      return false;
    }
  };

  const handleToggleSupplierActive = async (s: MasterSupplier) => {
    try {
      await api.patch(`/inventory/masters/vendors/${s.id}`, { isActive: !s.isActive });
      await loadAll();
      onChanged?.();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to update supplier status.');
    }
  };

  const handleSaveMapping = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    if (!mapForm.materialId || !mapForm.vendorId) {
      setError('Select both Material and Supplier to create mapping.');
      return;
    }
    try {
      await api.post('/inventory/masters/mappings', {
        materialId: mapForm.materialId,
        vendorId: mapForm.vendorId,
        vendorMaterialCode: mapForm.vendorMaterialCode.trim() || null,
        preferredRate: mapForm.preferredRate ? Number(mapForm.preferredRate) : null,
        leadTimeDays: mapForm.leadTimeDays ? Number(mapForm.leadTimeDays) : null,
        minOrderQty: mapForm.minOrderQty ? Number(mapForm.minOrderQty) : null,
        isPreferred: mapForm.isPreferred,
        notes: mapForm.notes.trim() || null,
      });
      setSuccess('Material–Supplier mapping saved.');
      setMapForm({ ...mapForm, vendorMaterialCode: '', preferredRate: '', minOrderQty: '', notes: '' });
      await loadAll();
      onChanged?.();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Mapping failed.');
    }
  };

  const handleSaveEquipment = async (e: React.FormEvent): Promise<boolean> => {
    e.preventDefault();
    setError('');
    setSuccess('');
    const payload = {
      projectId: null,
      assetCode: eqForm.assetCode.trim(),
      name: eqForm.name.trim(),
      category: eqForm.category || null,
      brand: eqForm.brand.trim() || null,
      model: eqForm.model.trim() || null,
      registrationNumber: eqForm.registrationNumber.trim() || null,
      serialNumber: eqForm.serialNumber.trim() || null,
      capacity: eqForm.capacity.trim() || null,
      ownership: eqForm.ownership,
      hourlyRate: Number(eqForm.hourlyRate) || 0,
      rentalRateUnit: eqForm.ownership === 'RENTED' ? eqForm.rentalRateUnit : undefined,
      dailyRate: eqForm.ownership === 'RENTED' ? Number(eqForm.dailyRate) || 0 : undefined,
      rentalStartDate: eqForm.ownership === 'RENTED' ? eqForm.rentalStartDate || null : null,
      rentalEndDate: eqForm.ownership === 'RENTED' ? eqForm.rentalEndDate || null : null,
      purchaseDate: eqForm.purchaseDate || null,
      purchaseValue: Number(eqForm.purchaseValue) || 0,
      gstRate: Number(eqForm.gstRate) || 18,
      currentWarehouseId: eqForm.currentWarehouseId || null,
      vendorId: eqForm.vendorId || null,
      meterType: eqForm.meterType,
      serviceIntervalHours: Number(eqForm.serviceIntervalHours) || 250,
      currentMeterHours: Number(eqForm.currentMeterHours) || 0,
      ...(editingEquipmentId ? { status: eqForm.status } : {}),
      warrantyExpiry: eqForm.warrantyExpiry || null,
      insuranceExpiry: eqForm.insuranceExpiry || null,
      remarks: eqForm.remarks.trim() || null,
      isActive: eqForm.isActive,
    };
    try {
      if (editingEquipmentId) {
        await api.patch(`/inventory/masters/equipment/${editingEquipmentId}`, payload);
        setSuccess(`Machinery ${eqForm.assetCode.toUpperCase()} updated.`);
      } else {
        await api.post('/inventory/masters/equipment', payload);
        setSuccess(`Machinery ${eqForm.assetCode.toUpperCase()} added to Asset Master.`);
      }
      setEditingEquipmentId(null);
      setEqForm(INITIAL_EQ_FORM);
      await loadAll();
      onChanged?.();
      return true;
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to save machinery.');
      return false;
    }
  };

  const handleDeleteLookup = async (endpoint: string, label: string) => {
    setError('');
    setSuccess('');
    try {
      await api.delete(endpoint);
      setSuccess(`Deleted ${label}.`);
      setConfirmLookupDelete(null);
      await loadAll();
      onChanged?.();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || `Failed to delete ${label}.`);
      setConfirmLookupDelete(null);
    }
  };

  const activeUnits = units.filter((u) => u.isActive);
  const activeCategories = uniqueCategories.filter((c) => c.isActive);
  const activeSlabs = gstSlabs.filter((g) => g.isActive);
  const activeWarehouses = warehouses.filter((w) => w.isActive);
  const activeMaterials = materials.filter((m) => m.isActive);
  const activeSuppliers = suppliers.filter((s) => s.isActive);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'lookups', label: '1. Units, Categories, GST & Warehouses' },
          { id: 'materials', label: '2. Materials Master' },
          { id: 'mappings', label: '3. Material–Supplier Mapping' },
          { id: 'vendors', label: '4. Supplier Master' },
          { id: 'machinery', label: '5. Machinery Master' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id as typeof subTab)}
            className={`min-h-[44px] px-3.5 py-2 rounded-lg text-xs font-bold ${
              subTab === t.id ? 'bg-amber-600 text-white' : 'bg-white border border-slate-300 text-slate-800 hover:bg-slate-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && <FormAlert type="error" message={error} />}
      {success && <FormAlert type="success" message={success} />}

      {confirmLookupDelete && (
        <div
          role="alertdialog"
          aria-label="Confirm Master Record Deletion"
          className="bg-white rounded-lg border-2 border-red-400 p-4 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="text-xs text-[#1E293B]">
            Delete <strong>{confirmLookupDelete.label}</strong> permanently?
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleDeleteLookup(confirmLookupDelete.endpoint, confirmLookupDelete.label)}
              className="min-h-[38px] px-3.5 py-1.5 rounded bg-red-700 hover:bg-red-800 text-white text-xs font-bold"
            >
              Confirm Delete
            </button>
            <button
              type="button"
              onClick={() => setConfirmLookupDelete(null)}
              className="min-h-[38px] px-3.5 py-1.5 rounded border border-[#DCE3EB] bg-white text-[#1E293B] text-xs font-semibold"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* SECTION 1: UNITS, CATEGORIES, GST & WAREHOUSES */}
      {subTab === 'lookups' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Units of Measurement */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">Units of Measurement ({units.length})</h2>
            {canManage && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setError('');
                  setSuccess('');
                  try {
                    await api.post('/inventory/masters/units', {
                      code: uomForm.code,
                      name: uomForm.name,
                      nameTa: uomForm.nameTa || null,
                      category: uomForm.category,
                    });
                    setUomForm({ code: '', name: '', nameTa: '', category: 'COUNT' });
                    setSuccess('Unit added.');
                    await loadAll();
                  } catch (err: unknown) {
                    setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to add unit.');
                  }
                }}
                className="space-y-1.5"
              >
                <div className="flex items-center gap-1.5">
                  <input aria-label="Unit Code" required placeholder="Code (BAG)" value={uomForm.code} onChange={(e) => setUomForm({ ...uomForm, code: e.target.value })} className="w-24 h-[44px] min-h-[44px] px-2 rounded border border-slate-300 text-xs font-mono" />
                  <input aria-label="Unit Name" required placeholder="Unit Name" value={uomForm.name} onChange={(e) => setUomForm({ ...uomForm, name: e.target.value })} className="flex-1 h-[44px] min-h-[44px] px-2 rounded border border-slate-300 text-xs" />
                  <select aria-label="Unit Category" value={uomForm.category} onChange={(e) => setUomForm({ ...uomForm, category: e.target.value })} className="h-[44px] min-h-[44px] px-2 rounded border border-slate-300 text-xs bg-white">
                    {['COUNT', 'WEIGHT', 'VOLUME', 'AREA', 'LENGTH', 'TIME', 'GENERAL'].map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center gap-1.5">
                  <input aria-label="Unit Tamil Name" placeholder="Tamil Name (optional)" value={uomForm.nameTa} onChange={(e) => setUomForm({ ...uomForm, nameTa: e.target.value })} className="flex-1 h-[44px] min-h-[44px] px-2 rounded border border-slate-300 text-xs" />
                  <button type="submit" className="h-[44px] min-h-[44px] px-3 rounded bg-slate-900 text-white text-xs font-bold">Add Unit</button>
                </div>
              </form>
            )}
            <div className="max-h-52 overflow-y-auto space-y-1 text-xs">
              {units.map((u) => (
                <div key={u.id} className="flex items-center justify-between px-2.5 py-1.5 rounded bg-slate-50 gap-2">
                  <div>
                    <span className="font-mono font-bold mr-1.5">{u.code}</span>
                    <span className="text-slate-700">{u.name}</span>
                    {u.nameTa ? <span className="text-slate-500 ml-1">({u.nameTa})</span> : null}
                    <span className="ml-2 text-[10px] text-slate-400 uppercase">{u.category}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <StatusBadge label={u.isActive ? 'ACTIVE' : 'INACTIVE'} tone={u.isActive ? 'emerald' : 'slate'} />
                    {canManage && (
                      <>
                        <button
                          type="button"
                          aria-label={`Toggle unit ${u.code}`}
                          onClick={async () => {
                            await api.patch(`/inventory/masters/units/${u.id}`, { isActive: !u.isActive });
                            await loadAll();
                          }}
                          className="p-1 rounded border border-slate-200 hover:bg-slate-200"
                        >
                          <Power className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete unit ${u.code}`}
                          onClick={() =>
                            setConfirmLookupDelete({
                              endpoint: `/inventory/masters/units/${u.id}`,
                              label: `unit ${u.code} (${u.name})`,
                            })
                          }
                          className="p-1 rounded border border-red-200 bg-red-50 hover:bg-red-100 text-red-700"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Material Categories */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">Material Categories ({uniqueCategories.length})</h2>
            {canManage && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setError('');
                  setSuccess('');
                  try {
                    await api.post('/inventory/masters/categories', catForm);
                    setCatForm({ code: '', name: '' });
                    setSuccess('Category added.');
                    await loadAll();
                  } catch (err: unknown) {
                    setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to add category.');
                  }
                }}
                className="flex items-center gap-1.5"
              >
                <input aria-label="Category Code" required placeholder="Code" value={catForm.code} onChange={(e) => setCatForm({ ...catForm, code: e.target.value })} className="w-24 h-[44px] min-h-[44px] px-2 rounded border border-slate-300 text-xs font-mono" />
                <input aria-label="Category Name" required placeholder="Category Name" value={catForm.name} onChange={(e) => setCatForm({ ...catForm, name: e.target.value })} className="flex-1 h-[44px] min-h-[44px] px-2 rounded border border-slate-300 text-xs" />
                <button type="submit" className="h-[44px] min-h-[44px] px-3 rounded bg-slate-900 text-white text-xs font-bold">Add Category</button>
              </form>
            )}
            <div className="max-h-52 overflow-y-auto space-y-1 text-xs">
              {uniqueCategories.map((c) => (
                <div key={c.id} className="flex items-center justify-between px-2.5 py-1.5 rounded bg-slate-50 gap-2">
                  <div>
                    <span className="font-mono font-bold mr-1.5">{c.code}</span>
                    <span className="text-slate-700">{c.name}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <StatusBadge label={c.isActive ? 'ACTIVE' : 'INACTIVE'} tone={c.isActive ? 'emerald' : 'slate'} />
                    {canManage && (
                      <>
                        <button
                          type="button"
                          aria-label={`Toggle category ${c.name}`}
                          onClick={async () => {
                            await api.patch(`/inventory/masters/categories/${c.id}`, { isActive: !c.isActive });
                            await loadAll();
                          }}
                          className="p-1 rounded border border-slate-200 hover:bg-slate-200"
                        >
                          <Power className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete category ${c.name}`}
                          onClick={() =>
                            setConfirmLookupDelete({
                              endpoint: `/inventory/masters/categories/${c.id}`,
                              label: `category ${c.name}`,
                            })
                          }
                          className="p-1 rounded border border-red-200 bg-red-50 hover:bg-red-100 text-red-700"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* GST Tax Slabs */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">GST Tax Slabs ({gstSlabs.length})</h2>
            {canManage && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setError('');
                  setSuccess('');
                  try {
                    await api.post('/inventory/masters/gst-slabs', {
                      name: gstForm.name,
                      gstPct: Number(gstForm.gstPct) || 0,
                      hsnSacCode: gstForm.hsnSacCode || null,
                      isDefault: gstForm.isDefault,
                    });
                    setGstForm({ name: '', gstPct: '18', hsnSacCode: '', isDefault: false });
                    setSuccess('GST tax slab added.');
                    await loadAll();
                  } catch (err: unknown) {
                    setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to add GST slab.');
                  }
                }}
                className="space-y-1.5"
              >
                <div className="flex items-center gap-1.5">
                  <input aria-label="GST Slab Name" required placeholder="Name (GST 18%)" value={gstForm.name} onChange={(e) => setGstForm({ ...gstForm, name: e.target.value })} className="flex-1 h-[44px] min-h-[44px] px-2 rounded border border-slate-300 text-xs" />
                  <input aria-label="GST Rate Percentage" required type="number" step="0.01" placeholder="%" value={gstForm.gstPct} onChange={(e) => setGstForm({ ...gstForm, gstPct: e.target.value })} className="w-20 h-[44px] min-h-[44px] px-2 rounded border border-slate-300 text-xs" />
                  <input aria-label="HSN Code" placeholder="HSN" value={gstForm.hsnSacCode} onChange={(e) => setGstForm({ ...gstForm, hsnSacCode: e.target.value })} className="w-24 h-[44px] min-h-[44px] px-2 rounded border border-slate-300 text-xs font-mono" />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                    <input type="checkbox" checked={gstForm.isDefault} onChange={(e) => setGstForm({ ...gstForm, isDefault: e.target.checked })} className="w-4 h-4 accent-amber-600" />
                    <span>Set as company default GST</span>
                  </label>
                  <button type="submit" className="h-[44px] min-h-[44px] px-3 rounded bg-slate-900 text-white text-xs font-bold">Add Slab</button>
                </div>
              </form>
            )}
            <div className="max-h-48 overflow-y-auto space-y-1 text-xs">
              {gstSlabs.map((g) => (
                <div key={g.id} className="flex items-center justify-between px-2.5 py-1.5 rounded bg-slate-50 gap-2">
                  <div>
                    <span className="font-semibold">{g.name}</span>
                    {g.hsnSacCode ? <span className="ml-1.5 font-mono text-[11px] text-slate-500">HSN {g.hsnSacCode}</span> : null}
                    <div className="font-mono text-[11px] text-slate-600">
                      CGST {Number(g.gstPct) / 2}% + SGST {Number(g.gstPct) / 2}% / IGST {g.gstPct}%
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {g.isDefault && <StatusBadge label="DEFAULT" tone="amber" />}
                    <StatusBadge label={g.isActive ? 'ACTIVE' : 'INACTIVE'} tone={g.isActive ? 'emerald' : 'slate'} />
                    {canManage && !g.isDefault && (
                      <button
                        type="button"
                        onClick={async () => {
                          await api.patch(`/inventory/masters/gst-slabs/${g.id}`, { isDefault: true });
                          await loadAll();
                        }}
                        className="px-2 py-1 rounded border border-amber-300 bg-amber-50 text-amber-800 text-[10px] font-bold hover:bg-amber-100"
                      >
                        Set Default
                      </button>
                    )}
                    {canManage && (
                      <>
                        <button
                          type="button"
                          aria-label={`Toggle GST slab ${g.name}`}
                          onClick={async () => {
                            await api.patch(`/inventory/masters/gst-slabs/${g.id}`, { isActive: !g.isActive });
                            await loadAll();
                          }}
                          className="p-1 rounded border border-slate-200 hover:bg-slate-200"
                        >
                          <Power className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete GST slab ${g.name}`}
                          onClick={() =>
                            setConfirmLookupDelete({
                              endpoint: `/inventory/masters/gst-slabs/${g.id}`,
                              label: `GST slab ${g.name}`,
                            })
                          }
                          className="p-1 rounded border border-red-200 bg-red-50 hover:bg-red-100 text-red-700"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Warehouses & Locations */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">Warehouses & Locations ({warehouses.length})</h2>
            {canManage && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setError('');
                  setSuccess('');
                  try {
                    await api.post('/inventory/masters/warehouses', {
                      ...whForm,
                      projectId: whForm.locationType === 'SITE_STORE' ? whForm.projectId || null : null,
                    });
                    setWhForm({
                      code: '',
                      name: '',
                      locationType: 'CENTRAL',
                      projectId: '',
                      addressLine1: '',
                      city: '',
                      district: '',
                      state: 'Tamil Nadu',
                      pinCode: '',
                    });
                    setSuccess('Warehouse location added.');
                    await loadAll();
                  } catch (err: unknown) {
                    setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to add warehouse.');
                  }
                }}
                className="space-y-2"
              >
                <div className="flex items-center gap-1.5">
                  <input aria-label="Warehouse Code" required placeholder="Code (WH-01)" value={whForm.code} onChange={(e) => setWhForm({ ...whForm, code: e.target.value })} className="w-28 h-[44px] min-h-[44px] px-2 rounded border border-slate-300 text-xs font-mono" />
                  <input aria-label="Warehouse Name" required placeholder="Warehouse / Store Name" value={whForm.name} onChange={(e) => setWhForm({ ...whForm, name: e.target.value })} className="flex-1 h-[44px] min-h-[44px] px-2 rounded border border-slate-300 text-xs" />
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <select aria-label="Warehouse Location Type" value={whForm.locationType} onChange={(e) => setWhForm({ ...whForm, locationType: e.target.value })} className="min-h-[44px] px-2.5 py-2 rounded border border-slate-300 text-xs bg-white">
                    {WAREHOUSE_TYPES.map((wt) => (
                      <option key={wt.value} value={wt.value}>{wt.label}</option>
                    ))}
                  </select>
                  {whForm.locationType === 'SITE_STORE' ? (
                    <select aria-label="Linked Project" value={whForm.projectId} onChange={(e) => setWhForm({ ...whForm, projectId: e.target.value })} className="min-h-[44px] px-2.5 py-2 rounded border border-slate-300 text-xs bg-white">
                      <option value="">Select Project Store...</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>{p.code} — {p.name}</option>
                      ))}
                    </select>
                  ) : (
                    <input aria-label="Warehouse City" placeholder="City (e.g. Madurai)" value={whForm.city} onChange={(e) => setWhForm({ ...whForm, city: e.target.value })} className="h-[44px] min-h-[44px] px-2 rounded border border-slate-300 text-xs" />
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <input aria-label="Warehouse Address" placeholder="Address Line 1" value={whForm.addressLine1} onChange={(e) => setWhForm({ ...whForm, addressLine1: e.target.value })} className="flex-1 h-[44px] min-h-[44px] px-2 rounded border border-slate-300 text-xs" />
                  <input aria-label="Warehouse State" placeholder="State" value={whForm.state} onChange={(e) => setWhForm({ ...whForm, state: e.target.value })} className="w-28 h-[44px] min-h-[44px] px-2 rounded border border-slate-300 text-xs" />
                  <button type="submit" className="h-[44px] min-h-[44px] px-3 rounded bg-slate-900 text-white text-xs font-bold">Add</button>
                </div>
              </form>
            )}
            <div className="max-h-48 overflow-y-auto space-y-1 text-xs">
              {warehouses.map((w) => (
                <div key={w.id} className="flex items-center justify-between px-2.5 py-1.5 rounded bg-slate-50 gap-2">
                  <div>
                    <span className="font-mono font-bold mr-1.5">{w.code}</span>
                    <span className="text-slate-700 font-semibold">{w.name}</span>
                    <span className="ml-1.5 text-[11px] text-slate-500">({w.locationType}{w.project ? ` • ${w.project.code}` : ''})</span>
                    {(w.city || w.state) && (
                      <div className="text-[11px] text-slate-500">{[w.addressLine1, w.city, w.state, w.pinCode].filter(Boolean).join(', ')}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <StatusBadge label={w.isActive ? 'ACTIVE' : 'INACTIVE'} tone={w.isActive ? 'emerald' : 'slate'} />
                    {canManage && (
                      <>
                        <button
                          type="button"
                          aria-label={`Toggle warehouse ${w.code}`}
                          onClick={async () => {
                            await api.patch(`/inventory/masters/warehouses/${w.id}`, { isActive: !w.isActive });
                            await loadAll();
                          }}
                          className="p-1 rounded border border-slate-200 hover:bg-slate-200"
                        >
                          <Power className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete warehouse ${w.code}`}
                          onClick={() =>
                            setConfirmLookupDelete({
                              endpoint: `/inventory/masters/warehouses/${w.id}`,
                              label: `warehouse ${w.code} (${w.name})`,
                            })
                          }
                          className="p-1 rounded border border-red-200 bg-red-50 hover:bg-red-100 text-red-700"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* SECTION 2: MATERIALS MASTER */}
      {subTab === 'materials' && (
        <MaterialsMasterView
          materials={materials}
          activeUnits={activeUnits}
          activeCategories={activeCategories}
          activeSlabs={activeSlabs}
          activeWarehouses={activeWarehouses}
          canManage={canManage}
          canSeeVal={canSeeVal}
          editingMaterialId={editingMaterialId}
          matForm={matForm}
          setMatForm={setMatForm}
          onStartCreate={() => {
            setEditingMaterialId(null);
            setMatForm(INITIAL_MAT_FORM);
          }}
          onStartEdit={(m) => {
            setEditingMaterialId(m.id);
            setMatForm({
              code: m.code,
              name: m.name,
              nameTa: m.nameTa || '',
              category: m.category,
              unit: m.unit,
              standardRate: String(m.standardRate ?? 0),
              gstSlabId: m.gstSlabId || '',
              defaultGstRate: String(m.defaultGstRate),
              hsnCode: m.hsnCode || '',
              reorderLevel: String(m.reorderLevel),
              defaultWarehouseId: m.defaultWarehouseId || '',
              openingStock: '0',
              aliases: m.aliases || '',
              description: m.description || '',
              isActive: m.isActive,
            });
          }}
          onCancelForm={() => {
            setEditingMaterialId(null);
            setMatForm(INITIAL_MAT_FORM);
          }}
          onSubmitForm={handleSaveMaterial}
          onToggleActive={handleToggleMaterialActive}
          onDelete={async (m) => {
            await handleDeleteLookup(`/inventory/masters/materials/${m.id}`, `material ${m.code}`);
          }}
        />
      )}

      {/* SECTION 3: MATERIAL-SUPPLIER MAPPING */}
      {subTab === 'mappings' && (
        <div className="space-y-4">
          {canManageSuppliers && (
            <form onSubmit={handleSaveMapping} className="bg-white rounded-xl border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-6 gap-3 items-end">
              <div className="sm:col-span-2">
                <SearchableSelect
                  label="Material"
                  value={mapForm.materialId}
                  onChange={(val) => setMapForm({ ...mapForm, materialId: val })}
                  options={activeMaterials.map((m) => ({ value: m.id, code: m.code, label: m.name, subtitle: `${m.category} • ${m.unit}` }))}
                />
              </div>
              <div className="sm:col-span-2">
                <SearchableSelect
                  label="Supplier"
                  value={mapForm.vendorId}
                  onChange={(val) => setMapForm({ ...mapForm, vendorId: val })}
                  options={activeSuppliers.map((v) => ({ value: v.id, code: v.vendorCode || undefined, label: v.name, subtitle: v.vendorType || undefined }))}
                />
              </div>
              <div>
                <label htmlFor="mmap-scode" className="block text-xs font-semibold text-slate-700 mb-1">Supplier Mat Code</label>
                <input id="mmap-scode" value={mapForm.vendorMaterialCode} onChange={(e) => setMapForm({ ...mapForm, vendorMaterialCode: e.target.value })} placeholder="SUP-SKU" className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs font-mono" />
              </div>
              <div>
                <label htmlFor="mmap-rate" className="block text-xs font-semibold text-slate-700 mb-1">Preferred Rate (₹)</label>
                <input id="mmap-rate" type="number" step="0.01" value={mapForm.preferredRate} onChange={(e) => setMapForm({ ...mapForm, preferredRate: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
              </div>
              <div>
                <label htmlFor="mmap-lead" className="block text-xs font-semibold text-slate-700 mb-1">Lead Time (Days)</label>
                <input id="mmap-lead" type="number" value={mapForm.leadTimeDays} onChange={(e) => setMapForm({ ...mapForm, leadTimeDays: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
              </div>
              <div>
                <label htmlFor="mmap-moq" className="block text-xs font-semibold text-slate-700 mb-1">Min Order Qty</label>
                <input id="mmap-moq" type="number" step="0.01" value={mapForm.minOrderQty} onChange={(e) => setMapForm({ ...mapForm, minOrderQty: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="mmap-notes" className="block text-xs font-semibold text-slate-700 mb-1">Notes</label>
                <input id="mmap-notes" value={mapForm.notes} onChange={(e) => setMapForm({ ...mapForm, notes: e.target.value })} placeholder="Credit terms or delivery terms" className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 min-h-[44px]">
                <input type="checkbox" checked={mapForm.isPreferred} onChange={(e) => setMapForm({ ...mapForm, isPreferred: e.target.checked })} className="w-4 h-4 accent-amber-600" />
                <span>Preferred Supplier</span>
              </label>
              <button type="submit" className="min-h-[44px] px-4 py-2 rounded-lg bg-amber-600 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5">
                <Link2 className="w-4 h-4" aria-hidden="true" />
                <span>Map Supplier</span>
              </button>
            </form>
          )}

          <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 uppercase text-slate-700">
                  <th className="p-3">Material</th>
                  <th className="p-3">Supplier</th>
                  <th className="p-3">Supplier Code</th>
                  <th className="p-3 text-right">Preferred Rate</th>
                  <th className="p-3 text-right">Lead / MOQ</th>
                  <th className="p-3">Status</th>
                </tr>
              </thead>
              <tbody>
                {mappings.map((mp) => (
                  <tr key={mp.id} className="border-b border-slate-100">
                    <td className="p-3 font-semibold">{mp.material.code} — {mp.material.name} ({mp.material.unit})</td>
                    <td className="p-3">{mp.vendor.name}</td>
                    <td className="p-3 font-mono">{mp.vendorMaterialCode || '—'}</td>
                    <td className="p-3 text-right font-mono">{mp.preferredRate === null ? 'REDACTED' : `₹${mp.preferredRate}`}</td>
                    <td className="p-3 text-right">
                      {mp.leadTimeDays === null || mp.leadTimeDays === undefined
                        ? '—'
                        : `${mp.leadTimeDays} ${Number(mp.leadTimeDays) === 1 ? 'day' : 'days'}`}
                      {mp.minOrderQty ? ` / MOQ ${mp.minOrderQty}` : ''}
                    </td>
                    <td className="p-3">
                      <div className="flex items-center gap-1.5">
                        <StatusBadge label={mp.isPreferred ? 'PREFERRED' : 'APPROVED'} tone={mp.isPreferred ? 'emerald' : 'slate'} />
                        {!mp.isActive && <StatusBadge label="INACTIVE" tone="slate" />}
                        {canManageSuppliers && (
                          <>
                            <button
                              type="button"
                              aria-label={`Toggle mapping ${mp.material.code} ${mp.vendor.name}`}
                              onClick={async () => {
                                await api.patch(`/inventory/masters/mappings/${mp.id}`, { isActive: !mp.isActive });
                                await loadAll();
                              }}
                              className="p-1 rounded border border-slate-200 hover:bg-slate-100"
                            >
                              <Power className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Delete mapping ${mp.material.code} ${mp.vendor.name}`}
                              onClick={() =>
                                setConfirmLookupDelete({
                                  endpoint: `/inventory/masters/mappings/${mp.id}`,
                                  label: `mapping ${mp.material.code} — ${mp.vendor.name}`,
                                })
                              }
                              className="p-1 rounded border border-red-200 bg-red-50 hover:bg-red-100 text-red-700"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SECTION 4: SUPPLIER MASTER */}
      {subTab === 'vendors' && (
        <SupplierMasterView
          suppliers={suppliers}
          canManageSuppliers={canManageSuppliers}
          canSeeVal={canSeeVal}
          editingSupplierId={editingSupplierId}
          supForm={supForm}
          setSupForm={setSupForm}
          onStartCreate={() => {
            setEditingSupplierId(null);
            setSupForm(INITIAL_SUP_FORM);
          }}
          onStartEdit={(s) => {
            setEditingSupplierId(s.id);
            setSupForm({
              organizationAddressDetailId: s.organizationAddressDetailId || '',
              organizationAddressLabel: s.organizationAddressDetail?.organizationName || '',
              vendorCode: s.vendorCode || '',
              name: s.name,
              vendorType: s.vendorType || 'MATERIAL_SUPPLIER',
              contactPerson: s.contactPerson || '',
              phone: s.phone || '',
              alternatePhone: s.alternatePhone || '',
              email: s.email || '',
              gstNumber: s.gstNumber || '',
              panNumber: s.panNumber || '',
              addressLine1: s.addressLine1 || '',
              addressLine2: s.addressLine2 || '',
              city: s.city || '',
              district: s.district || '',
              state: s.state || 'Tamil Nadu',
              pinCode: s.pinCode || '',
              stateCode: s.stateCode || '33',
              paymentTerms: s.paymentTerms || 'Net 30 Days',
              notes: s.notes || '',
              manpowerCategory: s.manpowerCategory || '',
              skillTier: s.skillTier || 'SKILLED',
              workerType: s.workerType || '',
              availableWorkforce: s.availableWorkforce ? String(s.availableWorkforce) : '',
              defaultDailyRate: s.defaultDailyRate ? String(s.defaultDailyRate) : '',
              serviceLocation: s.serviceLocation || '',
              isActive: s.isActive,
            });
          }}
          onCancelForm={() => {
            setEditingSupplierId(null);
            setSupForm(INITIAL_SUP_FORM);
          }}
          onSubmitForm={handleSaveSupplier}
          onToggleActive={handleToggleSupplierActive}
          onDelete={async (s) => {
            await handleDeleteLookup(`/inventory/masters/vendors/${s.id}`, `supplier ${s.name}`);
          }}
        />
      )}

      {/* SECTION 5: MACHINERY MASTER */}
      {subTab === 'machinery' && (
        <MachineryMasterView
          machinery={machinery}
          activeSuppliers={activeSuppliers}
          activeWarehouses={activeWarehouses}
          canFleet={canFleet}
          canSeeVal={canSeeVal}
          editingEquipmentId={editingEquipmentId}
          eqForm={eqForm}
          setEqForm={setEqForm}
          onStartCreate={() => {
            setEditingEquipmentId(null);
            setEqForm(INITIAL_EQ_FORM);
          }}
          onStartEdit={(eq) => {
            setEditingEquipmentId(eq.id);
            setEqForm({
              assetCode: eq.assetCode,
              name: eq.name,
              category: eq.category || 'Earthmoving',
              brand: eq.brand || '',
              model: eq.model || '',
              registrationNumber: eq.registrationNumber || '',
              serialNumber: eq.serialNumber || '',
              capacity: eq.capacity || '',
              ownership: eq.ownership,
              hourlyRate: String(eq.hourlyRate ?? 0),
              rentalRateUnit: (eq.rentalRateUnit as 'HOUR' | 'DAY' | 'MONTH') || 'DAY',
              dailyRate: String(eq.dailyRate ?? 0),
              rentalStartDate: eq.rentalStartDate ? eq.rentalStartDate.slice(0, 10) : '',
              rentalEndDate: eq.rentalEndDate ? eq.rentalEndDate.slice(0, 10) : '',
              purchaseDate: eq.purchaseDate ? eq.purchaseDate.slice(0, 10) : '',
              purchaseValue: String(eq.purchaseValue ?? 0),
              gstRate: String(eq.gstRate ?? 18),
              currentWarehouseId: eq.currentWarehouseId || '',
              vendorId: eq.vendorId || '',
              meterType: (eq.meterType as 'HOURS' | 'KM' | 'DAYS') || 'HOURS',
              serviceIntervalHours: String(eq.serviceIntervalHours ?? 250),
              currentMeterHours: String(eq.currentMeterHours ?? 0),
              status: (eq.status as 'ACTIVE' | 'MAINTENANCE' | 'IDLE' | 'RETIRED') || 'ACTIVE',
              warrantyExpiry: eq.warrantyExpiry ? eq.warrantyExpiry.slice(0, 10) : '',
              insuranceExpiry: eq.insuranceExpiry ? eq.insuranceExpiry.slice(0, 10) : '',
              remarks: eq.remarks || '',
              isActive: eq.isActive,
            });
          }}
          onCancelForm={() => {
            setEditingEquipmentId(null);
            setEqForm(INITIAL_EQ_FORM);
          }}
          onSubmitForm={handleSaveEquipment}
          onToggleActive={async (eq) => {
            await api.patch(`/inventory/masters/equipment/${eq.id}`, { isActive: !eq.isActive });
            await loadAll();
          }}
          onDelete={async (eq) => {
            await handleDeleteLookup(`/inventory/masters/equipment/${eq.id}`, `machinery ${eq.assetCode}`);
          }}
        />
      )}
    </div>
  );
}
