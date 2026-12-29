export const PROJECTS_UPDATED_EVENT = 'billx:projects-updated';

export interface ProjectBillingConfig {
  taxMode: 'INTRA_STATE' | 'INTER_STATE' | string;
  sgstPct: string | number;
  cgstPct: string | number;
  igstPct: string | number;
  retentionPct: string | number;
  retentionBase: 'GROSS' | 'BASIC' | string;
  tdsPct: string | number;
  labourCessPct: string | number;
  escalationEnabled?: boolean;
  advanceRecoveryPct?: string | number;
}

export interface ProjectSummary {
  id: string;
  code: string;
  name: string;
  projectType: string;
  location: string | null;
  clientName: string | null;
  contractNumber?: string | null;
  projectLead?: string | null;
  contactMobile?: string | null;
  contactEmail?: string | null;
  workOrderNumber?: string | null;
  workOrderDate?: string | null;
  description?: string | null;
  contractValue: number;
  plannedProfit: number;
  plannedBudget: number;
  startDate?: string | null;
  endDate?: string | null;
  status: string;
  billingConfig?: ProjectBillingConfig | null;
  totalReceived: number;
  totalCertified?: number;
  totalExpenses?: number;
  budgetUsedPct: number;
  counts: { boqItems: number; raBills: number; siteReports?: number };
}
