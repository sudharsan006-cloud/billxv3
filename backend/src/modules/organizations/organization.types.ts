import { BusinessPartyType, OrganizationDocumentType } from '@prisma/client';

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

export const PARTY_TYPE_LABELS: Record<BusinessPartyType, string> = {
  MAIN_CONTRACTOR: 'Main Contractor',
  SUB_CONTRACTOR: 'Sub Contractor',
  OWNER: 'Owner',
  CONSULTANT: 'Consultant',
  CUSTOMER: 'Customer',
  SUPPLIER: 'Supplier',
};

export const DOCUMENT_TYPE_LABELS: Record<OrganizationDocumentType, string> = {
  COMPANY_PROSPECTUS: 'Company Prospectus',
  MOA: 'MOA',
  AOA: 'AOA',
  COMPANY_REGISTRATION: 'Company Registration',
  PAN_CARD: 'PAN Card',
  GST_CERTIFICATE: 'GST Certificate',
  OTHER: 'Other',
};

export const STOREKEEPER_ALLOWED_PARTY_TYPES: BusinessPartyType[] = [
  BusinessPartyType.SUPPLIER,
  BusinessPartyType.SUB_CONTRACTOR,
  BusinessPartyType.MAIN_CONTRACTOR,
];
