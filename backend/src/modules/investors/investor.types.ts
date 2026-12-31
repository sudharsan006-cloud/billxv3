import { InvestorDocumentType } from '@prisma/client';

export const INVESTOR_TYPES = [
  'INDIVIDUAL',
  'COMPANY',
  'PROPRIETORSHIP',
  'PARTNERSHIP',
] as const;

export type InvestorTypeValue = (typeof INVESTOR_TYPES)[number];

export const INVESTOR_TYPE_LABELS: Record<InvestorTypeValue, string> = {
  INDIVIDUAL: 'Individual',
  COMPANY: 'Company',
  PROPRIETORSHIP: 'Proprietorship',
  PARTNERSHIP: 'Partnership',
};

export interface InvestorStateOption {
  name: string;
  abbr: string;
  gstCode?: string;
}

export const INDIA_STATES: InvestorStateOption[] = [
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

export const INDIA_STATE_BY_NAME = new Map<string, InvestorStateOption>(
  INDIA_STATES.map((s) => [s.name.toLowerCase(), s])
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

export const INVESTOR_DOCUMENT_TYPE_LABELS: Record<InvestorDocumentType, string> = {
  COMPANY_PROSPECTUS: 'Company Prospectus',
  MOA: 'MOA',
  AOA: 'AOA',
  COMPANY_REGISTRATION: 'Company Registration',
};
