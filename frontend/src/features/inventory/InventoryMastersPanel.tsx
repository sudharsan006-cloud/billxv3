import React, { useEffect, useState } from 'react';
import { Edit2, Link2, Plus, Power, Wrench, X } from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { FormAlert, StatusBadge } from '../../components/StatusBadge';
import { SearchableSelect } from '../../components/SearchableSelect';
import { ProjectSummary } from '../../types/project';

interface UnitRow {
  id: string;
  code: string;
  name: string;
  nameTa?: string | null;
  category: string;
  isActive: boolean;
}

interface CategoryRow {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
}

interface GstSlabRow {
  id: string;
  name: string;
  hsnSacCode?: string | null;
  gstPct: string | number;
  isDefault?: boolean;
  isActive: boolean;
}

interface WarehouseRow {
  id: string;
  projectId?: string | null;
  code: string;
  name: string;
  locationType: string;
  addressLine1?: string | null;
  city: string | null;
  district?: string | null;
  state: string | null;
  pinCode?: string | null;
  isActive: boolean;
  project?: { id: string; code: string; name: string } | null;
}

interface MasterMaterial {
  id: string;
  code: string;
  name: string;
  nameTa?: string | null;
  category: string;
  description?: string | null;
  aliases?: string | null;
  unit: string;
  standardRate: number | null;
  gstSlabId?: string | null;
  defaultGstRate: number;
  hsnCode: string | null;
  reorderLevel: number;
  defaultWarehouseId?: string | null;
  isActive: boolean;
  isCompanyPool: boolean;
  defaultWarehouse?: { id: string; code: string; name: string } | null;
}

interface MasterSupplier {
  id: string;
  vendorCode: string | null;
  name: string;
  gstNumber: string | null;
  panNumber?: string | null;
  contactPerson?: string | null;
  phone: string | null;
  alternatePhone?: string | null;
  email?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  district?: string | null;
  state: string | null;
  pinCode?: string | null;
  stateCode?: string | null;
  vendorType: string | null;
  paymentTerms: string | null;
  notes?: string | null;
  manpowerCategory?: string | null;
  skillTier?: string | null;
  workerType?: string | null;
  availableWorkforce?: number | null;
  defaultDailyRate?: number | null;
  serviceLocation?: string | null;
  isActive: boolean;
}

interface MasterEquipment {
  id: string;
  assetCode: string;
  name: string;
  category: string | null;
  brand: string | null;
  model: string | null;
  registrationNumber: string | null;
  serialNumber: string | null;
  capacity?: string | null;
  ownership: 'OWNED' | 'RENTED';
  purchaseDate?: string | null;
  hourlyRate: number | null;
  rentalRateUnit?: string | null;
  dailyRate?: number | null;
  rentalStartDate?: string | null;
  rentalEndDate?: string | null;
  purchaseValue: number | null;
  gstRate?: number | null;
  currentMeterHours: number;
  serviceIntervalHours?: number;
  meterType: string;
  vendorId?: string | null;
  currentWarehouseId?: string | null;
  warrantyExpiry?: string | null;
  insuranceExpiry?: string | null;
  remarks?: string | null;
  status: string;
  isActive: boolean;
  isAvailableForAllocation: boolean;
  unavailableReason: string | null;
  currentWarehouse?: { id: string; code: string; name: string } | null;
  activeAssignment?: { project?: { code: string; name: string } } | null;
}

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

const SUPPLIER_TYPES = [
  { value: 'MATERIAL_SUPPLIER', label: 'Material Supplier' },
  { value: 'MACHINERY_SUPPLIER', label: 'Machinery Supplier' },
  { value: 'MACHINERY_RENTAL_SUPPLIER', label: 'Machinery Rental Supplier' },
  { value: 'MANPOWER_SUPPLIER', label: 'Manpower Supplier' },
  { value: 'GENERAL_SUPPLIER', label: 'General Supplier' },
  { value: 'SUBCONTRACTOR', label: 'Subcontractor' },
];

const WAREHOUSE_TYPES = [
  { value: 'CENTRAL', label: 'Central Warehouse' },
  { value: 'SITE_STORE', label: 'Project Site Warehouse' },
  { value: 'TEMPORARY', label: 'Temporary Storage Location' },
  { value: 'YARD', label: 'Equipment / Material Yard' },
];

const INITIAL_MAT_FORM = {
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
};

const INITIAL_SUP_FORM = {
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
};

const INITIAL_EQ_FORM = {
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

  const [searchQ, setSearchQ] = useState('');
  const [supplierSearchQ, setSupplierSearchQ] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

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

  const handleSaveMaterial = async (e: React.FormEvent) => {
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
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to save material.');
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

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    const isManpower = supForm.vendorType === 'MANPOWER_SUPPLIER';
    const payload = {
      projectId: null,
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
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to save supplier.');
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

  const handleSaveEquipment = async (e: React.FormEvent) => {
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
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to save machinery.');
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
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {canManage && (
            <form onSubmit={handleSaveMaterial} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Plus className="w-4 h-4 text-amber-600" aria-hidden="true" />
                  <span>{editingMaterialId ? 'Edit Material Master' : 'Register Material Master'}</span>
                </h2>
                {editingMaterialId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingMaterialId(null);
                      setMatForm(INITIAL_MAT_FORM);
                    }}
                    className="text-xs font-semibold text-slate-600 hover:text-slate-900 flex items-center gap-1"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Cancel</span>
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="mmat-code" className="block text-xs font-semibold text-slate-700 mb-1">Material Code *</label>
                  <input id="mmat-code" required value={matForm.code} onChange={(e) => setMatForm({ ...matForm, code: e.target.value })} placeholder="MAT-001" className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs font-mono" />
                </div>
                <div>
                  <label htmlFor="mmat-unit" className="block text-xs font-semibold text-slate-700 mb-1">Unit of Measurement *</label>
                  <select id="mmat-unit" value={matForm.unit} onChange={(e) => setMatForm({ ...matForm, unit: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs">
                    {activeUnits.map((u) => <option key={u.id} value={u.code}>{u.code} — {u.name}</option>)}
                    {!activeUnits.some((u) => u.code === matForm.unit) && <option value={matForm.unit}>{matForm.unit}</option>}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="mmat-name" className="block text-xs font-semibold text-slate-700 mb-1">Material Name *</label>
                  <input id="mmat-name" required value={matForm.name} onChange={(e) => setMatForm({ ...matForm, name: e.target.value })} placeholder="OPC 53 Cement" className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
                </div>
                <div>
                  <label htmlFor="mmat-nameta" className="block text-xs font-semibold text-slate-700 mb-1">Tamil Name (Optional)</label>
                  <input id="mmat-nameta" value={matForm.nameTa} onChange={(e) => setMatForm({ ...matForm, nameTa: e.target.value })} placeholder="சிமெண்ட்" className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
                </div>
              </div>
              <div>
                <label htmlFor="mmat-aliases" className="block text-xs font-semibold text-slate-700 mb-1">Alternative Names / Aliases</label>
                <input id="mmat-aliases" value={matForm.aliases} onChange={(e) => setMatForm({ ...matForm, aliases: e.target.value })} placeholder="portland cement, grey cement" className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="mmat-cat" className="block text-xs font-semibold text-slate-700 mb-1">Category *</label>
                  <select id="mmat-cat" value={matForm.category} onChange={(e) => setMatForm({ ...matForm, category: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs bg-white">
                    {activeCategories.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
                    {!activeCategories.some((c) => c.name.toLowerCase() === matForm.category.toLowerCase()) && <option value={matForm.category}>{matForm.category}</option>}
                  </select>
                </div>
                <div>
                  <label htmlFor="mmat-gst" className="block text-xs font-semibold text-slate-700 mb-1">Default GST Slab</label>
                  <select
                    id="mmat-gst"
                    value={matForm.gstSlabId || matForm.defaultGstRate}
                    onChange={(e) => {
                      const slab = activeSlabs.find((s) => s.id === e.target.value);
                      if (slab) {
                        setMatForm({
                          ...matForm,
                          gstSlabId: slab.id,
                          defaultGstRate: String(slab.gstPct),
                          hsnCode: matForm.hsnCode || slab.hsnSacCode || '',
                        });
                      } else {
                        setMatForm({ ...matForm, gstSlabId: '', defaultGstRate: e.target.value });
                      }
                    }}
                    className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    {activeSlabs.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name.includes('%') ? g.name : `${g.name} (${g.gstPct}%)`}
                      </option>
                    ))}
                    {activeSlabs.length === 0 && <option value="18">GST 18%</option>}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {canSeeVal && (
                  <div>
                    <label htmlFor="mmat-rate" className="block text-xs font-semibold text-slate-700 mb-1">Std Rate ₹</label>
                    <input id="mmat-rate" type="number" step="0.01" value={matForm.standardRate} onChange={(e) => setMatForm({ ...matForm, standardRate: e.target.value })} className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs" />
                  </div>
                )}
                <div>
                  <label htmlFor="mmat-reord" className="block text-xs font-semibold text-slate-700 mb-1">Reorder Lvl</label>
                  <input id="mmat-reord" type="number" value={matForm.reorderLevel} onChange={(e) => setMatForm({ ...matForm, reorderLevel: e.target.value })} className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs" />
                </div>
                <div>
                  <label htmlFor="mmat-hsn" className="block text-xs font-semibold text-slate-700 mb-1">HSN Code</label>
                  <input id="mmat-hsn" value={matForm.hsnCode} onChange={(e) => setMatForm({ ...matForm, hsnCode: e.target.value })} placeholder="2523" className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs font-mono" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="mmat-wh" className="block text-xs font-semibold text-slate-700 mb-1">Default Warehouse</label>
                  <select id="mmat-wh" value={matForm.defaultWarehouseId} onChange={(e) => setMatForm({ ...matForm, defaultWarehouseId: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs">
                    <option value="">None</option>
                    {activeWarehouses.map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
                  </select>
                </div>
                {!editingMaterialId && (
                  <div>
                    <label htmlFor="mmat-open" className="block text-xs font-semibold text-slate-700 mb-1">Opening Stock</label>
                    <input id="mmat-open" type="number" step="0.001" value={matForm.openingStock} onChange={(e) => setMatForm({ ...matForm, openingStock: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
                  </div>
                )}
              </div>
              <div>
                <label htmlFor="mmat-desc" className="block text-xs font-semibold text-slate-700 mb-1">Description</label>
                <input id="mmat-desc" value={matForm.description} onChange={(e) => setMatForm({ ...matForm, description: e.target.value })} placeholder="Specification or grade details" className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
              </div>
              <button type="submit" className="w-full min-h-[44px] px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold">
                {editingMaterialId ? 'Update Material Master' : 'Save Material Master'}
              </button>
            </form>
          )}

          <div className={canManage ? 'lg:col-span-2 bg-white rounded-xl border border-slate-200 overflow-hidden' : 'lg:col-span-3 bg-white rounded-xl border border-slate-200 overflow-hidden'}>
            <div className="p-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-sm text-slate-900">Registered Materials ({materials.length})</span>
              <input
                aria-label="Filter materials"
                placeholder="Filter code, name or alias..."
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div className="overflow-x-auto max-h-[540px] overflow-y-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 uppercase text-slate-700">
                    <th className="p-2.5">Code</th>
                    <th className="p-2.5">Name</th>
                    <th className="p-2.5">Category</th>
                    <th className="p-2.5">Unit</th>
                    <th className="p-2.5">HSN / GST</th>
                    {canSeeVal && <th className="p-2.5 text-right">Std Rate</th>}
                    <th className="p-2.5">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {materials
                    .filter((m) =>
                      !searchQ ||
                      m.name.toLowerCase().includes(searchQ.toLowerCase()) ||
                      m.code.toLowerCase().includes(searchQ.toLowerCase()) ||
                      (m.aliases || '').toLowerCase().includes(searchQ.toLowerCase())
                    )
                    .map((m) => (
                      <tr key={m.id} className="border-b border-slate-100">
                        <td className="p-2.5 font-mono font-bold">{m.code}</td>
                        <td className="p-2.5">
                          <div className="font-semibold">{m.name}</div>
                          {m.aliases && <div className="text-[10px] text-slate-500">Aliases: {m.aliases}</div>}
                        </td>
                        <td className="p-2.5">{m.category}</td>
                        <td className="p-2.5">{m.unit}</td>
                        <td className="p-2.5 font-mono">{m.hsnCode || '—'} / {m.defaultGstRate}%</td>
                        {canSeeVal && <td className="p-2.5 text-right font-mono">₹{m.standardRate ?? 0}</td>}
                        <td className="p-2.5">
                          <div className="flex items-center gap-1.5">
                            <StatusBadge label={m.isActive ? 'ACTIVE' : 'INACTIVE'} tone={m.isActive ? 'emerald' : 'slate'} />
                            {canManage && (
                              <>
                                <button
                                  type="button"
                                  aria-label={`Edit material ${m.code}`}
                                  onClick={() => {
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
                                    });
                                  }}
                                  className="p-1.5 rounded border border-slate-200 hover:bg-slate-100"
                                >
                                  <Edit2 className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Toggle material ${m.code}`}
                                  onClick={() => handleToggleMaterialActive(m)}
                                  title="Toggle active status"
                                  className="p-1.5 rounded border border-slate-200 hover:bg-slate-100"
                                >
                                  <Power className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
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
        </div>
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
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {canManageSuppliers && (
            <form onSubmit={handleSaveSupplier} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900">
                  {editingSupplierId ? 'Edit Supplier Master' : 'Register Supplier Master'}
                </h2>
                {editingSupplierId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingSupplierId(null);
                      setSupForm(INITIAL_SUP_FORM);
                    }}
                    className="text-xs font-semibold text-slate-600 hover:text-slate-900 flex items-center gap-1"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Cancel</span>
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="mven-code" className="block text-xs font-semibold text-slate-700 mb-1">Supplier Code</label>
                  <input id="mven-code" value={supForm.vendorCode} onChange={(e) => setSupForm({ ...supForm, vendorCode: e.target.value })} placeholder="SUP-001" className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs font-mono" />
                </div>
                <div>
                  <label htmlFor="mven-type" className="block text-xs font-semibold text-slate-700 mb-1">Supplier Type *</label>
                  <select id="mven-type" value={supForm.vendorType} onChange={(e) => setSupForm({ ...supForm, vendorType: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs bg-white">
                    {SUPPLIER_TYPES.map((st) => (
                      <option key={st.value} value={st.value}>{st.label}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="mven-name" className="block text-xs font-semibold text-slate-700 mb-1">Supplier Name *</label>
                <input id="mven-name" required value={supForm.name} onChange={(e) => setSupForm({ ...supForm, name: e.target.value })} placeholder="Sri Sakthi Builders & Traders" className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="mven-contact" className="block text-xs font-semibold text-slate-700 mb-1">Contact Person</label>
                  <input id="mven-contact" value={supForm.contactPerson} onChange={(e) => setSupForm({ ...supForm, contactPerson: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
                </div>
                <div>
                  <label htmlFor="mven-email" className="block text-xs font-semibold text-slate-700 mb-1">Email</label>
                  <input id="mven-email" type="email" value={supForm.email} onChange={(e) => setSupForm({ ...supForm, email: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="mven-phone" className="block text-xs font-semibold text-slate-700 mb-1">Primary Phone</label>
                  <input id="mven-phone" value={supForm.phone} onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
                </div>
                <div>
                  <label htmlFor="mven-altphone" className="block text-xs font-semibold text-slate-700 mb-1">Alternate Phone</label>
                  <input id="mven-altphone" value={supForm.alternatePhone} onChange={(e) => setSupForm({ ...supForm, alternatePhone: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="mven-gst" className="block text-xs font-semibold text-slate-700 mb-1">GST Number</label>
                  <input id="mven-gst" value={supForm.gstNumber} onChange={(e) => setSupForm({ ...supForm, gstNumber: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs font-mono" />
                </div>
                <div>
                  <label htmlFor="mven-pan" className="block text-xs font-semibold text-slate-700 mb-1">PAN Number</label>
                  <input id="mven-pan" value={supForm.panNumber} onChange={(e) => setSupForm({ ...supForm, panNumber: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs font-mono" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="mven-addr1" className="block text-xs font-semibold text-slate-700 mb-1">Address Line 1</label>
                  <input id="mven-addr1" value={supForm.addressLine1} onChange={(e) => setSupForm({ ...supForm, addressLine1: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
                </div>
                <div>
                  <label htmlFor="mven-addr2" className="block text-xs font-semibold text-slate-700 mb-1">Address Line 2</label>
                  <input id="mven-addr2" value={supForm.addressLine2} onChange={(e) => setSupForm({ ...supForm, addressLine2: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label htmlFor="mven-city" className="block text-xs font-semibold text-slate-700 mb-1">City</label>
                  <input id="mven-city" value={supForm.city} onChange={(e) => setSupForm({ ...supForm, city: e.target.value })} className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs" />
                </div>
                <div>
                  <label htmlFor="mven-dist" className="block text-xs font-semibold text-slate-700 mb-1">District</label>
                  <input id="mven-dist" value={supForm.district} onChange={(e) => setSupForm({ ...supForm, district: e.target.value })} className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs" />
                </div>
                <div>
                  <label htmlFor="mven-pin" className="block text-xs font-semibold text-slate-700 mb-1">PIN Code</label>
                  <input id="mven-pin" value={supForm.pinCode} onChange={(e) => setSupForm({ ...supForm, pinCode: e.target.value })} className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs font-mono" />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label htmlFor="mven-state" className="block text-xs font-semibold text-slate-700 mb-1">State</label>
                  <input id="mven-state" value={supForm.state} onChange={(e) => setSupForm({ ...supForm, state: e.target.value })} className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs" />
                </div>
                <div>
                  <label htmlFor="mven-scode" className="block text-xs font-semibold text-slate-700 mb-1">State Code</label>
                  <input id="mven-scode" value={supForm.stateCode} onChange={(e) => setSupForm({ ...supForm, stateCode: e.target.value })} className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs font-mono" />
                </div>
                <div>
                  <label htmlFor="mven-terms" className="block text-xs font-semibold text-slate-700 mb-1">Payment Terms</label>
                  <input id="mven-terms" value={supForm.paymentTerms} onChange={(e) => setSupForm({ ...supForm, paymentTerms: e.target.value })} className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs" />
                </div>
              </div>

              {supForm.vendorType === 'MANPOWER_SUPPLIER' && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 space-y-2.5">
                  <div className="text-xs font-bold text-amber-900 uppercase">Manpower Supplier Profile</div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="mven-mpcat" className="block text-xs font-semibold text-slate-700 mb-1">Manpower Category</label>
                      <input id="mven-mpcat" value={supForm.manpowerCategory} onChange={(e) => setSupForm({ ...supForm, manpowerCategory: e.target.value })} placeholder="Civil Masonry / Bar Bending" className="w-full min-h-[44px] px-2 py-2 rounded border border-slate-300 text-xs bg-white" />
                    </div>
                    <div>
                      <label htmlFor="mven-skill" className="block text-xs font-semibold text-slate-700 mb-1">Skill Tier</label>
                      <select id="mven-skill" value={supForm.skillTier} onChange={(e) => setSupForm({ ...supForm, skillTier: e.target.value })} className="w-full min-h-[44px] px-2 py-2 rounded border border-slate-300 text-xs bg-white">
                        <option value="SKILLED">Skilled</option>
                        <option value="SEMI_SKILLED">Semi-skilled</option>
                        <option value="UNSKILLED">Unskilled</option>
                        <option value="MIXED">Mixed Gang</option>
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label htmlFor="mven-wtype" className="block text-xs font-semibold text-slate-700 mb-1">Worker Type</label>
                      <input id="mven-wtype" value={supForm.workerType} onChange={(e) => setSupForm({ ...supForm, workerType: e.target.value })} placeholder="Mason / Welder" className="w-full min-h-[44px] px-2 py-2 rounded border border-slate-300 text-xs bg-white" />
                    </div>
                    <div>
                      <label htmlFor="mven-wf" className="block text-xs font-semibold text-slate-700 mb-1">Workforce</label>
                      <input id="mven-wf" type="number" value={supForm.availableWorkforce} onChange={(e) => setSupForm({ ...supForm, availableWorkforce: e.target.value })} placeholder="25" className="w-full min-h-[44px] px-2 py-2 rounded border border-slate-300 text-xs bg-white" />
                    </div>
                    {canSeeVal && (
                      <div>
                        <label htmlFor="mven-drate" className="block text-xs font-semibold text-slate-700 mb-1">Daily Rate ₹</label>
                        <input id="mven-drate" type="number" step="0.01" value={supForm.defaultDailyRate} onChange={(e) => setSupForm({ ...supForm, defaultDailyRate: e.target.value })} placeholder="850" className="w-full min-h-[44px] px-2 py-2 rounded border border-slate-300 text-xs bg-white" />
                      </div>
                    )}
                  </div>
                  <div>
                    <label htmlFor="mven-sloc" className="block text-xs font-semibold text-slate-700 mb-1">Service Location</label>
                    <input id="mven-sloc" value={supForm.serviceLocation} onChange={(e) => setSupForm({ ...supForm, serviceLocation: e.target.value })} placeholder="Chennai / Trichy / Statewide" className="w-full min-h-[44px] px-2 py-2 rounded border border-slate-300 text-xs bg-white" />
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="mven-notes" className="block text-xs font-semibold text-slate-700 mb-1">Notes</label>
                <input id="mven-notes" value={supForm.notes} onChange={(e) => setSupForm({ ...supForm, notes: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
              </div>

              <button type="submit" className="w-full min-h-[44px] px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold">
                {editingSupplierId ? 'Update Supplier Master' : 'Save Supplier Master'}
              </button>
            </form>
          )}

          <div className={canManageSuppliers ? 'lg:col-span-2 bg-white rounded-xl border border-slate-200 overflow-hidden' : 'lg:col-span-3 bg-white rounded-xl border border-slate-200 overflow-hidden'}>
            <div className="p-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-sm text-slate-900">Registered Suppliers ({suppliers.length})</span>
              <input
                aria-label="Filter suppliers"
                placeholder="Search supplier code, name, GSTIN, city..."
                value={supplierSearchQ}
                onChange={(e) => setSupplierSearchQ(e.target.value)}
                className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div className="overflow-x-auto max-h-[580px] overflow-y-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 uppercase text-slate-700">
                    <th className="p-3">Code</th>
                    <th className="p-3">Supplier Name</th>
                    <th className="p-3">Type</th>
                    <th className="p-3">GSTIN</th>
                    <th className="p-3">Location / Phone</th>
                    <th className="p-3">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {suppliers
                    .filter((s) =>
                      !supplierSearchQ ||
                      s.name.toLowerCase().includes(supplierSearchQ.toLowerCase()) ||
                      (s.vendorCode || '').toLowerCase().includes(supplierSearchQ.toLowerCase()) ||
                      (s.gstNumber || '').toLowerCase().includes(supplierSearchQ.toLowerCase()) ||
                      (s.city || '').toLowerCase().includes(supplierSearchQ.toLowerCase())
                    )
                    .map((s) => (
                      <tr key={s.id} className="border-b border-slate-100">
                        <td className="p-3 font-mono font-bold">{s.vendorCode || '—'}</td>
                        <td className="p-3">
                          <div className="font-semibold">{s.name}</div>
                          {s.vendorType === 'MANPOWER_SUPPLIER' && (
                            <div className="text-[11px] text-amber-800">
                              {[s.manpowerCategory, s.skillTier, s.workerType].filter(Boolean).join(' • ')}
                            </div>
                          )}
                        </td>
                        <td className="p-3 text-[11px]">{SUPPLIER_TYPES.find((t) => t.value === s.vendorType)?.label || s.vendorType || 'General Supplier'}</td>
                        <td className="p-3 font-mono">{s.gstNumber || '—'}</td>
                        <td className="p-3">
                          <div>{s.phone || '—'}</div>
                          <div className="text-[11px] text-slate-500">{[s.city, s.state].filter(Boolean).join(', ')}</div>
                        </td>
                        <td className="p-3">
                          <div className="flex items-center gap-1.5">
                            <StatusBadge label={s.isActive ? 'ACTIVE' : 'INACTIVE'} tone={s.isActive ? 'emerald' : 'slate'} />
                            {canManageSuppliers && (
                              <>
                                <button
                                  type="button"
                                  aria-label={`Edit supplier ${s.name}`}
                                  onClick={() => {
                                    setEditingSupplierId(s.id);
                                    setSupForm({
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
                                    });
                                  }}
                                  className="p-1.5 rounded border border-slate-200 hover:bg-slate-100"
                                >
                                  <Edit2 className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Toggle supplier ${s.name}`}
                                  onClick={() => handleToggleSupplierActive(s)}
                                  className="p-1.5 rounded border border-slate-200 hover:bg-slate-100"
                                >
                                  <Power className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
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
        </div>
      )}

      {/* SECTION 5: MACHINERY MASTER */}
      {subTab === 'machinery' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {canFleet && (
            <form onSubmit={handleSaveEquipment} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Wrench className="w-4 h-4 text-amber-600" aria-hidden="true" />
                  <span>{editingEquipmentId ? 'Edit Machinery Asset' : 'Machinery IN / Asset Registration'}</span>
                </h2>
                {editingEquipmentId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingEquipmentId(null);
                      setEqForm(INITIAL_EQ_FORM);
                    }}
                    className="text-xs font-semibold text-slate-600 hover:text-slate-900 flex items-center gap-1"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Cancel</span>
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="meq-code" className="block text-xs font-semibold text-slate-700 mb-1">Asset Code *</label>
                  <input id="meq-code" required value={eqForm.assetCode} onChange={(e) => setEqForm({ ...eqForm, assetCode: e.target.value })} placeholder="EXC-01" className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs font-mono" />
                </div>
                <div>
                  <label htmlFor="meq-own" className="block text-xs font-semibold text-slate-700 mb-1">Ownership *</label>
                  <select id="meq-own" value={eqForm.ownership} onChange={(e) => setEqForm({ ...eqForm, ownership: e.target.value as 'OWNED' | 'RENTED' })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs bg-white">
                    <option value="OWNED">OWNED — Company Owned</option>
                    <option value="RENTED">RENTED — Hired</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="meq-name" className="block text-xs font-semibold text-slate-700 mb-1">Machinery Name *</label>
                  <input id="meq-name" required value={eqForm.name} onChange={(e) => setEqForm({ ...eqForm, name: e.target.value })} placeholder="JCB 3DX Excavator" className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
                </div>
                <div>
                  <label htmlFor="meq-cat" className="block text-xs font-semibold text-slate-700 mb-1">Category</label>
                  <input id="meq-cat" value={eqForm.category} onChange={(e) => setEqForm({ ...eqForm, category: e.target.value })} placeholder="Earthmoving / Concrete" className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label htmlFor="meq-brand" className="block text-xs font-semibold text-slate-700 mb-1">Make / Brand</label>
                  <input id="meq-brand" value={eqForm.brand} onChange={(e) => setEqForm({ ...eqForm, brand: e.target.value })} className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs" />
                </div>
                <div>
                  <label htmlFor="meq-model" className="block text-xs font-semibold text-slate-700 mb-1">Model</label>
                  <input id="meq-model" value={eqForm.model} onChange={(e) => setEqForm({ ...eqForm, model: e.target.value })} className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs" />
                </div>
                <div>
                  <label htmlFor="meq-cap" className="block text-xs font-semibold text-slate-700 mb-1">Capacity</label>
                  <input id="meq-cap" value={eqForm.capacity} onChange={(e) => setEqForm({ ...eqForm, capacity: e.target.value })} placeholder="1.2 Cum" className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="meq-reg" className="block text-xs font-semibold text-slate-700 mb-1">Reg Number</label>
                  <input id="meq-reg" value={eqForm.registrationNumber} onChange={(e) => setEqForm({ ...eqForm, registrationNumber: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs font-mono" />
                </div>
                <div>
                  <label htmlFor="meq-ser" className="block text-xs font-semibold text-slate-700 mb-1">Serial #</label>
                  <input id="meq-ser" value={eqForm.serialNumber} onChange={(e) => setEqForm({ ...eqForm, serialNumber: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs font-mono" />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label htmlFor="meq-mtype" className="block text-xs font-semibold text-slate-700 mb-1">Meter Type</label>
                  <select id="meq-mtype" value={eqForm.meterType} onChange={(e) => setEqForm({ ...eqForm, meterType: e.target.value as 'HOURS' | 'KM' | 'DAYS' })} className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs bg-white">
                    <option value="HOURS">HOURS</option>
                    <option value="KM">KM</option>
                    <option value="DAYS">DAYS</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="meq-minit" className="block text-xs font-semibold text-slate-700 mb-1">Meter Reading</label>
                  <input id="meq-minit" type="number" value={eqForm.currentMeterHours} onChange={(e) => setEqForm({ ...eqForm, currentMeterHours: e.target.value })} className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs" />
                </div>
                {canSeeVal && (
                  <div>
                    <label htmlFor="meq-hr" className="block text-xs font-semibold text-slate-700 mb-1">Hr Rate ₹</label>
                    <input id="meq-hr" type="number" value={eqForm.hourlyRate} onChange={(e) => setEqForm({ ...eqForm, hourlyRate: e.target.value })} className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs" />
                  </div>
                )}
              </div>

              {eqForm.ownership === 'RENTED' ? (
                <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="meq-runit" className="block text-xs font-semibold text-slate-700 mb-1">Rental Unit</label>
                    <select id="meq-runit" value={eqForm.rentalRateUnit} onChange={(e) => setEqForm({ ...eqForm, rentalRateUnit: e.target.value as 'HOUR' | 'DAY' | 'MONTH' })} className="w-full min-h-[40px] px-2 rounded border border-slate-300 text-xs bg-white">
                      <option value="HOUR">Per Hour</option>
                      <option value="DAY">Per Day</option>
                      <option value="MONTH">Per Month</option>
                    </select>
                  </div>
                  {canSeeVal && (
                    <div>
                      <label htmlFor="meq-drate" className="block text-xs font-semibold text-slate-700 mb-1">Daily Rental ₹</label>
                      <input id="meq-drate" type="number" value={eqForm.dailyRate} onChange={(e) => setEqForm({ ...eqForm, dailyRate: e.target.value })} className="w-full min-h-[40px] px-2 rounded border border-slate-300 text-xs bg-white" />
                    </div>
                  )}
                  <div>
                    <label htmlFor="meq-rstart" className="block text-xs font-semibold text-slate-700 mb-1">Rental From</label>
                    <input id="meq-rstart" type="date" value={eqForm.rentalStartDate} onChange={(e) => setEqForm({ ...eqForm, rentalStartDate: e.target.value })} className="w-full min-h-[40px] px-2 rounded border border-slate-300 text-xs bg-white" />
                  </div>
                  <div>
                    <label htmlFor="meq-rend" className="block text-xs font-semibold text-slate-700 mb-1">Rental To</label>
                    <input id="meq-rend" type="date" value={eqForm.rentalEndDate} onChange={(e) => setEqForm({ ...eqForm, rentalEndDate: e.target.value })} className="w-full min-h-[40px] px-2 rounded border border-slate-300 text-xs bg-white" />
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label htmlFor="meq-pdate" className="block text-xs font-semibold text-slate-700 mb-1">Purchase Date</label>
                    <input id="meq-pdate" type="date" value={eqForm.purchaseDate} onChange={(e) => setEqForm({ ...eqForm, purchaseDate: e.target.value })} className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs" />
                  </div>
                  {canSeeVal && (
                    <div>
                      <label htmlFor="meq-pval" className="block text-xs font-semibold text-slate-700 mb-1">Value ₹</label>
                      <input id="meq-pval" type="number" value={eqForm.purchaseValue} onChange={(e) => setEqForm({ ...eqForm, purchaseValue: e.target.value })} className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs" />
                    </div>
                  )}
                  <div>
                    <label htmlFor="meq-gst" className="block text-xs font-semibold text-slate-700 mb-1">GST %</label>
                    <input id="meq-gst" type="number" value={eqForm.gstRate} onChange={(e) => setEqForm({ ...eqForm, gstRate: e.target.value })} className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs" />
                  </div>
                </div>
              )}

              <SearchableSelect
                label="Supplier"
                placeholder="Select machinery supplier..."
                value={eqForm.vendorId}
                onChange={(val) => setEqForm({ ...eqForm, vendorId: val })}
                options={activeSuppliers.map((s) => ({ value: s.id, code: s.vendorCode || undefined, label: s.name, subtitle: s.vendorType || undefined }))}
              />

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="meq-wh" className="block text-xs font-semibold text-slate-700 mb-1">Current Warehouse</label>
                  <select id="meq-wh" value={eqForm.currentWarehouseId} onChange={(e) => setEqForm({ ...eqForm, currentWarehouseId: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs bg-white">
                    <option value="">Central Yard</option>
                    {activeWarehouses.map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
                  </select>
                </div>
                {editingEquipmentId && (
                  <div>
                    <label htmlFor="meq-stat" className="block text-xs font-semibold text-slate-700 mb-1">Asset Status</label>
                    <select id="meq-stat" value={eqForm.status} onChange={(e) => setEqForm({ ...eqForm, status: e.target.value as typeof eqForm.status })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs bg-white">
                      <option value="ACTIVE">ACTIVE</option>
                      <option value="MAINTENANCE">MAINTENANCE</option>
                      <option value="IDLE">IDLE</option>
                      <option value="RETIRED">RETIRED</option>
                    </select>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="meq-war" className="block text-xs font-semibold text-slate-700 mb-1">Warranty Expiry</label>
                  <input id="meq-war" type="date" value={eqForm.warrantyExpiry} onChange={(e) => setEqForm({ ...eqForm, warrantyExpiry: e.target.value })} className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs" />
                </div>
                <div>
                  <label htmlFor="meq-ins" className="block text-xs font-semibold text-slate-700 mb-1">Insurance Expiry</label>
                  <input id="meq-ins" type="date" value={eqForm.insuranceExpiry} onChange={(e) => setEqForm({ ...eqForm, insuranceExpiry: e.target.value })} className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs" />
                </div>
              </div>

              <button type="submit" className="w-full min-h-[44px] px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold">
                {editingEquipmentId ? 'Update Machinery Asset' : 'Register Machinery Asset'}
              </button>
            </form>
          )}

          <div className={canFleet ? 'lg:col-span-2 bg-white rounded-xl border border-slate-200 overflow-x-auto' : 'lg:col-span-3 bg-white rounded-xl border border-slate-200 overflow-x-auto'}>
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 uppercase text-slate-700">
                  <th className="p-3">Asset Code</th>
                  <th className="p-3">Machinery</th>
                  <th className="p-3">Reg / Serial</th>
                  <th className="p-3">Ownership</th>
                  <th className="p-3">Location / Meter</th>
                  <th className="p-3">Status & Actions</th>
                </tr>
              </thead>
              <tbody>
                {machinery.map((eq) => (
                  <tr key={eq.id} className="border-b border-slate-100">
                    <td className="p-3 font-mono font-bold">{eq.assetCode}</td>
                    <td className="p-3">
                      <div className="font-semibold">{eq.name}</div>
                      <div className="text-[11px] text-slate-500">{[eq.category, eq.brand, eq.model].filter(Boolean).join(' • ')}</div>
                    </td>
                    <td className="p-3 font-mono text-[11px]">{eq.registrationNumber || eq.serialNumber || '—'}</td>
                    <td className="p-3"><StatusBadge label={eq.ownership} tone={eq.ownership === 'OWNED' ? 'blue' : 'amber'} /></td>
                    <td className="p-3">
                      <div className="text-[11px] font-semibold">
                        {eq.activeAssignment?.project?.code || eq.currentWarehouse?.name || 'Central Yard'}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">{eq.currentMeterHours} {eq.meterType}</div>
                    </td>
                    <td className="p-3">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <StatusBadge
                          label={eq.isAvailableForAllocation ? 'AVAILABLE' : eq.unavailableReason || eq.status}
                          tone={eq.isAvailableForAllocation ? 'emerald' : 'amber'}
                        />
                        {canFleet && (
                          <>
                            <button
                              type="button"
                              aria-label={`Edit machinery ${eq.assetCode}`}
                              onClick={() => {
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
                                });
                              }}
                              className="p-1.5 rounded border border-slate-200 hover:bg-slate-100"
                            >
                              <Edit2 className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Toggle machinery ${eq.assetCode}`}
                              onClick={async () => {
                                await api.patch(`/inventory/masters/equipment/${eq.id}`, { isActive: !eq.isActive });
                                await loadAll();
                              }}
                              className="p-1.5 rounded border border-slate-200 hover:bg-slate-100"
                            >
                              <Power className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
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
    </div>
  );
}
