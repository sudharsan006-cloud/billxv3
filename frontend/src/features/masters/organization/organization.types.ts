export type BusinessPartyType =
  | 'MAIN_CONTRACTOR'
  | 'SUB_CONTRACTOR'
  | 'OWNER'
  | 'CONSULTANT'
  | 'CUSTOMER'
  | 'SUPPLIER';

export type BusinessPartyStatus = 'ACTIVE' | 'INACTIVE';

export type OrganizationDocumentType =
  | 'COMPANY_PROSPECTUS'
  | 'MOA'
  | 'AOA'
  | 'COMPANY_REGISTRATION'
  | 'PAN_CARD'
  | 'GST_CERTIFICATE'
  | 'OTHER';

export interface IndianStateOption {
  code: string;
  name: string;
  gstCode: string;
  isPrimaryFilter?: boolean;
}

export const INDIAN_STATES: IndianStateOption[] = [
  { code: 'TN', name: 'Tamil Nadu', gstCode: '33', isPrimaryFilter: true },
  { code: 'KL', name: 'Kerala', gstCode: '32', isPrimaryFilter: true },
  { code: 'KA', name: 'Karnataka', gstCode: '29', isPrimaryFilter: true },
  { code: 'AP', name: 'Andhra Pradesh', gstCode: '37', isPrimaryFilter: true },
  { code: 'TS', name: 'Telangana', gstCode: '36', isPrimaryFilter: true },
  { code: 'MH', name: 'Maharashtra', gstCode: '27', isPrimaryFilter: true },
  { code: 'DL', name: 'Delhi', gstCode: '07' },
  { code: 'GJ', name: 'Gujarat', gstCode: '24' },
  { code: 'RJ', name: 'Rajasthan', gstCode: '08' },
  { code: 'UP', name: 'Uttar Pradesh', gstCode: '09' },
  { code: 'MP', name: 'Madhya Pradesh', gstCode: '23' },
  { code: 'WB', name: 'West Bengal', gstCode: '19' },
  { code: 'OD', name: 'Odisha', gstCode: '21' },
  { code: 'HR', name: 'Haryana', gstCode: '06' },
  { code: 'PB', name: 'Punjab', gstCode: '03' },
  { code: 'GA', name: 'Goa', gstCode: '30' },
  { code: 'PY', name: 'Puducherry', gstCode: '34' },
  { code: 'BR', name: 'Bihar', gstCode: '10' },
  { code: 'JH', name: 'Jharkhand', gstCode: '20' },
  { code: 'CG', name: 'Chhattisgarh', gstCode: '22' },
  { code: 'AS', name: 'Assam', gstCode: '18' },
  { code: 'UK', name: 'Uttarakhand', gstCode: '05' },
  { code: 'HP', name: 'Himachal Pradesh', gstCode: '02' },
  { code: 'JK', name: 'Jammu & Kashmir', gstCode: '01' },
  { code: 'CH', name: 'Chandigarh', gstCode: '04' },
];

export const STATE_BY_CODE = new Map<string, IndianStateOption>(
  INDIAN_STATES.map((s) => [s.code, s])
);

export const PARTY_TYPE_OPTIONS: Array<{
  value: BusinessPartyType;
  label: string;
  badgeClass: string;
}> = [
  {
    value: 'MAIN_CONTRACTOR',
    label: 'Main Contractor',
    badgeClass: 'bg-indigo-100 text-indigo-800 border border-indigo-200',
  },
  {
    value: 'SUB_CONTRACTOR',
    label: 'Sub Contractor',
    badgeClass: 'bg-sky-100 text-sky-800 border border-sky-200',
  },
  {
    value: 'OWNER',
    label: 'Owner',
    badgeClass: 'bg-purple-100 text-purple-800 border border-purple-200',
  },
  {
    value: 'CONSULTANT',
    label: 'Consultant',
    badgeClass: 'bg-rose-100 text-rose-800 border border-rose-200',
  },
  {
    value: 'CUSTOMER',
    label: 'Customer',
    badgeClass: 'bg-amber-100 text-amber-900 border border-amber-300',
  },
];

// Retain lookup badge styling only for displaying any legacy Supplier records already in DB
export const PARTY_TYPE_MAP = new Map<
  BusinessPartyType,
  { value: BusinessPartyType; label: string; badgeClass: string }
>([
  ...PARTY_TYPE_OPTIONS.map((t) => [t.value, t] as const),
  [
    'SUPPLIER',
    {
      value: 'SUPPLIER',
      label: 'Supplier',
      badgeClass: 'bg-emerald-100 text-emerald-800 border border-emerald-200',
    },
  ],
]);

export const DOCUMENT_TYPE_OPTIONS: Array<{ value: OrganizationDocumentType; label: string }> = [
  { value: 'COMPANY_PROSPECTUS', label: 'Company Prospectus' },
  { value: 'MOA', label: 'MOA' },
  { value: 'AOA', label: 'AOA' },
  { value: 'COMPANY_REGISTRATION', label: 'Company Registration' },
  { value: 'PAN_CARD', label: 'PAN Card' },
  { value: 'GST_CERTIFICATE', label: 'GST Certificate' },
  { value: 'OTHER', label: 'Other' },
];

export const DOCUMENT_TYPE_LABELS = new Map(DOCUMENT_TYPE_OPTIONS.map((d) => [d.value, d.label]));

export interface OrganizationAttachment {
  id: string;
  organizationAddressDetailId?: string;
  documentType: OrganizationDocumentType;
  documentLabel?: string | null;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  storageKey: string;
  uploadedById?: string | null;
  uploadedAt: string;
  uploadedBy?: { id: string; name: string; role: string } | null;
}

export interface OrganizationReferenceSummary {
  projectsCount: number;
  contractsCount: number;
  raBillsCount: number;
  vendorsCount: number;
  purchaseOrdersCount: number;
  grnsCount: number;
  expensesCount: number;
  equipmentCount: number;
  workersCount: number;
  manpowerLogsCount: number;
  totalReferences: number;
  hasFinancialTransactions: boolean;
}

export interface OrganizationAddressRecord {
  id: string;
  tenantOrganizationId: string;
  organizationName: string;
  organizationType: BusinessPartyType;
  panNumber: string;
  gstNumber: string | null;
  contactPerson: string;
  mobileNumber: string;
  email: string;
  addressLine1: string;
  addressLine2: string | null;
  city: string;
  pincode: string;
  stateCode: string;
  isRetention: boolean;
  retentionPct: number | null;
  isTds: boolean;
  tdsPct: number | null;
  comments: string | null;
  status: BusinessPartyStatus;
  createdById: string | null;
  updatedById: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy?: { id: string; name: string; role: string } | null;
  updatedBy?: { id: string; name: string; role: string } | null;
  attachments?: OrganizationAttachment[];
  references?: OrganizationReferenceSummary;
  vendors?: Array<{ id: string; vendorCode: string | null; name: string; vendorType: string | null }>;
  customerProjects?: Array<{ id: string; code: string; name: string; status: string }>;
  ownerProjects?: Array<{ id: string; code: string; name: string; status: string }>;
  contractorProjects?: Array<{ id: string; code: string; name: string; status: string }>;
  _count?: {
    attachments?: number;
    customerProjects?: number;
    ownerProjects?: number;
    contractorProjects?: number;
    contracts?: number;
    raBills?: number;
    vendors?: number;
  };
}

export interface OrganizationListSummary {
  totalOrganizations: number;
  customerRetentionTdsCount: number;
  statesCount: number;
  statesBreakdown: Array<{ stateCode: string; count: number }>;
  complianceAttachmentsCount: number;
}

export interface OrganizationReportsSummary {
  customerBillingSummary: Array<{
    organizationId: string;
    organizationName: string;
    panNumber: string;
    gstNumber: string | null;
    stateCode: string;
    isRetention: boolean;
    retentionPct: number | null;
    isTds: boolean;
    tdsPct: number | null;
    projectsCount: number;
    raBillsCount: number;
    billedGross: number;
    totalPaid: number;
    totalRetention: number;
    totalTds: number;
  }>;
  supplierPurchaseSummary: Array<{
    organizationId: string;
    organizationName: string;
    organizationType: BusinessPartyType;
    panNumber: string;
    gstNumber: string | null;
    linkedVendorsCount: number;
    poCount: number;
    grnCount: number;
    totalPoValue: number;
    totalGrnValue: number;
    pendingExpenseDues: number;
  }>;
  contractorSummary: Array<{
    organizationId: string;
    organizationName: string;
    organizationType: BusinessPartyType;
    panNumber: string;
    stateCode: string;
    associatedProjectsCount: number;
    contractsCount: number;
    totalContractValue: number;
  }>;
}

export const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const GST_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const PINCODE_REGEX = /^[1-9][0-9]{5}$/;

export function isValidIndianMobile(raw: string): boolean {
  const digits = raw.replace(/[\s()-]/g, '');
  return /^(\+91|91)?[6-9]\d{9}$/.test(digits);
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function summarizeDocFormats(attachments?: OrganizationAttachment[], count?: number): string {
  const total = attachments?.length ?? count ?? 0;
  if (total === 0) return '0';
  if (!attachments || attachments.length === 0) return String(total);
  const exts = Array.from(
    new Set(
      attachments.map((a) => {
        const idx = a.fileName.lastIndexOf('.');
        return idx >= 0 ? a.fileName.slice(idx + 1).toUpperCase() : 'FILE';
      })
    )
  );
  return `${total} ${exts.join('/')}`;
}
