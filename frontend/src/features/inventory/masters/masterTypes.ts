export interface UnitRow {
  id: string;
  code: string;
  name: string;
  nameTa?: string | null;
  category: string;
  isActive: boolean;
}

export interface CategoryRow {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
}

export interface GstSlabRow {
  id: string;
  name: string;
  hsnSacCode?: string | null;
  gstPct: string | number;
  isDefault?: boolean;
  isActive: boolean;
}

export interface WarehouseRow {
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

export interface MasterMaterial {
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

export interface MasterSupplier {
  id: string;
  organizationAddressDetailId?: string | null;
  organizationAddressDetail?: { organizationName?: string } | null;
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

export interface MasterEquipment {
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

export interface MaterialFormState {
  code: string;
  name: string;
  nameTa: string;
  category: string;
  unit: string;
  standardRate: string;
  gstSlabId: string;
  defaultGstRate: string;
  hsnCode: string;
  reorderLevel: string;
  defaultWarehouseId: string;
  openingStock: string;
  aliases: string;
  description: string;
  isActive: boolean;
}

export interface SupplierFormState {
  organizationAddressDetailId: string;
  organizationAddressLabel: string;
  vendorCode: string;
  name: string;
  vendorType: string;
  contactPerson: string;
  phone: string;
  alternatePhone: string;
  email: string;
  gstNumber: string;
  panNumber: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  district: string;
  state: string;
  pinCode: string;
  stateCode: string;
  paymentTerms: string;
  notes: string;
  manpowerCategory: string;
  skillTier: string;
  workerType: string;
  availableWorkforce: string;
  defaultDailyRate: string;
  serviceLocation: string;
  isActive: boolean;
}

export interface EquipmentFormState {
  assetCode: string;
  name: string;
  category: string;
  brand: string;
  model: string;
  registrationNumber: string;
  serialNumber: string;
  capacity: string;
  ownership: 'OWNED' | 'RENTED';
  hourlyRate: string;
  rentalRateUnit: 'HOUR' | 'DAY' | 'MONTH';
  dailyRate: string;
  rentalStartDate: string;
  rentalEndDate: string;
  purchaseDate: string;
  purchaseValue: string;
  gstRate: string;
  currentWarehouseId: string;
  vendorId: string;
  meterType: 'HOURS' | 'KM' | 'DAYS';
  serviceIntervalHours: string;
  currentMeterHours: string;
  status: 'ACTIVE' | 'MAINTENANCE' | 'IDLE' | 'RETIRED';
  warrantyExpiry: string;
  insuranceExpiry: string;
  remarks: string;
  isActive: boolean;
}

export const SUPPLIER_TYPES = [
  { value: 'MATERIAL_SUPPLIER', label: 'Material Supplier' },
  { value: 'MACHINERY_SUPPLIER', label: 'Machinery Supplier' },
  { value: 'MACHINERY_RENTAL_SUPPLIER', label: 'Machinery Rental Supplier' },
  { value: 'MANPOWER_SUPPLIER', label: 'Manpower Supplier' },
  { value: 'GENERAL_SUPPLIER', label: 'General Supplier' },
  { value: 'SUBCONTRACTOR', label: 'Subcontractor' },
];

export type MasterScreenMode = 'list' | 'add' | 'edit' | 'view';
