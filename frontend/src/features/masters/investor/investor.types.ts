export type InvestorTypeValue =
  | 'INDIVIDUAL'
  | 'COMPANY'
  | 'PROPRIETORSHIP'
  | 'PARTNERSHIP';

export type InvestorDocumentType =
  | 'COMPANY_PROSPECTUS'
  | 'MOA'
  | 'AOA'
  | 'COMPANY_REGISTRATION';

export const INVESTOR_TYPE_OPTIONS: Array<{
  value: InvestorTypeValue;
  label: string;
  badgeClass: string;
}> = [
  {
    value: 'COMPANY',
    label: 'Company',
    badgeClass: 'bg-sky-100 text-sky-800 border border-sky-200',
  },
  {
    value: 'INDIVIDUAL',
    label: 'Individual',
    badgeClass: 'bg-amber-100 text-amber-900 border border-amber-300',
  },
  {
    value: 'PROPRIETORSHIP',
    label: 'Proprietorship',
    badgeClass: 'bg-cyan-100 text-cyan-800 border border-cyan-200',
  },
  {
    value: 'PARTNERSHIP',
    label: 'Partnership',
    badgeClass: 'bg-purple-100 text-purple-800 border border-purple-200',
  },
];

export const INVESTOR_TYPE_MAP = new Map(INVESTOR_TYPE_OPTIONS.map((t) => [t.value, t]));

export const INDIA_STATES: Array<{ name: string; abbr: string; gstCode: string }> = [
  { name: 'Tamil Nadu', abbr: 'TN', gstCode: '33' },
  { name: 'Kerala', abbr: 'KL', gstCode: '32' },
  { name: 'Karnataka', abbr: 'KA', gstCode: '29' },
  { name: 'Andhra Pradesh', abbr: 'AP', gstCode: '37' },
  { name: 'Telangana', abbr: 'TS', gstCode: '36' },
  { name: 'Maharashtra', abbr: 'MH', gstCode: '27' },
  { name: 'Delhi', abbr: 'DL', gstCode: '07' },
  { name: 'Gujarat', abbr: 'GJ', gstCode: '24' },
  { name: 'Rajasthan', abbr: 'RJ', gstCode: '08' },
  { name: 'Uttar Pradesh', abbr: 'UP', gstCode: '09' },
  { name: 'West Bengal', abbr: 'WB', gstCode: '19' },
  { name: 'Madhya Pradesh', abbr: 'MP', gstCode: '23' },
  { name: 'Punjab', abbr: 'PB', gstCode: '03' },
  { name: 'Haryana', abbr: 'HR', gstCode: '06' },
  { name: 'Odisha', abbr: 'OD', gstCode: '21' },
  { name: 'Goa', abbr: 'GA', gstCode: '30' },
  { name: 'Puducherry', abbr: 'PY', gstCode: '34' },
];

export const INDIA_STATE_GST_MAP = new Map(
  INDIA_STATES.map((s) => [s.name.toLowerCase(), s.gstCode])
);

export const INVESTOR_COUNTRIES = [
  'India',
  'Singapore',
  'United Arab Emirates',
  'United Kingdom',
  'United States',
  'Malaysia',
  'NRI / Overseas',
] as const;

export const OVERSEAS_STATES_BY_COUNTRY: Record<string, string[]> = {
  Singapore: ['Central Region (Singapore)', 'East Region (Singapore)', 'West Region (Singapore)'],
  'United Arab Emirates': ['Dubai', 'Abu Dhabi', 'Sharjah'],
  'United Kingdom': ['Greater London', 'England', 'Scotland'],
  'United States': ['California', 'New York', 'Texas', 'New Jersey'],
  Malaysia: ['Kuala Lumpur', 'Selangor', 'Penang'],
  'NRI / Overseas': ['Overseas Jurisdiction'],
};

export const INVESTOR_DOCUMENT_OPTIONS: Array<{
  value: InvestorDocumentType;
  label: string;
}> = [
  { value: 'COMPANY_PROSPECTUS', label: 'Company Prospectus' },
  { value: 'MOA', label: 'MOA' },
  { value: 'AOA', label: 'AOA' },
  { value: 'COMPANY_REGISTRATION', label: 'Company Registration' },
];

export const INVESTOR_DOCUMENT_LABELS = new Map(
  INVESTOR_DOCUMENT_OPTIONS.map((d) => [d.value, d.label])
);

export interface InvestorAttachment {
  id: string;
  investorId: string;
  documentType: InvestorDocumentType;
  documentLabel?: string | null;
  fileName: string;
  mimeType: string;
  fileSize: number;
  storageKey: string;
  uploadedById?: string | null;
  uploadedAt: string;
  uploadedBy?: { id: string; name: string; role: string } | null;
}

export interface InvestorAddressRecord {
  id: string;
  tenantOrganizationId?: string | null;
  organizationName: string;
  investorType: InvestorTypeValue;
  panNumber: string;
  gstNumber: string | null;
  contactPerson: string;
  mobileNumber: string;
  emailAddress: string;
  addressLine1: string;
  addressLine2City: string;
  state: string;
  country: string;
  tdsApplicable: boolean;
  tdsPercentage: number | null;
  comments: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  createdById?: string | null;
  updatedById?: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy?: { id: string; name: string; role: string } | null;
  updatedBy?: { id: string; name: string; role: string } | null;
  attachments?: InvestorAttachment[];
  _count?: {
    attachments?: number;
    investments?: number;
  };
}

export interface InvestorListSummary {
  activeInvestorsCount: number;
  tdsActiveCount: number;
  configuredTdsRates: string[];
  stateCodes: string[];
  hasOverseas: boolean;
  documentsCount: number;
}

export const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const GST_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export function isValidInvestorMobile(raw: string, country: string): boolean {
  const digits = raw.replace(/[\s()-]/g, '');
  if (/^(\+91|91)?[6-9]\d{9}$/.test(digits)) return true;
  if (country.toLowerCase() !== 'india' && /^\+?[1-9]\d{7,14}$/.test(digits)) return true;
  return false;
}

export function formatInvestorFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function summarizeInvestorDocs(attachments?: InvestorAttachment[], count?: number): string {
  const total = attachments?.length ?? count ?? 0;
  if (total === 0) return '0';
  if (!attachments || attachments.length === 0) return String(total);
  const exts = Array.from(
    new Set(
      attachments.map((a) => {
        const idx = a.fileName.lastIndexOf('.');
        return idx >= 0 ? a.fileName.slice(idx + 1).toUpperCase() : 'DOC';
      })
    )
  );
  return `${total} ${exts.join('/')}`;
}
