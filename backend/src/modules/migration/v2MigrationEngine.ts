import crypto from 'crypto';
import fs from 'fs';
import {
  ContractStatus,
  ContractType,
  EquipmentStatus,
  ExpenseType,
  InvestmentStatus,
  MeasurementStatus,
  OrgType,
  OwnershipType,
  PaymentStatus,
  PrismaClient,
  ProjectStatus,
  ProjectType,
  RaBillStage,
  ReturnType,
  StockMovementType,
  UserRole,
} from '@prisma/client';

export interface ParsedV2Dataset {
  organizations: Record<string, unknown[]>;
  rawTables: Record<string, unknown[][]>;
}

/**
 * Deterministic UUID v4-shaped identifier derived from table name + legacy ID
 * so repeated dry-runs/migrations remain idempotent and pass V3 UUID validation.
 */
export function deterministicV3Uuid(table: string, legacyId: string): string {
  const hash = crypto.createHash('sha256').update(`v2:${table}:${legacyId}`).digest('hex');
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    `4${hash.slice(13, 16)}`,
    `8${hash.slice(17, 20)}`,
    hash.slice(20, 32),
  ].join('-');
}

/**
 * Parses MariaDB/MySQL VALUES tuples safely respecting quoted strings, escaped quotes (\'), NULLs, and numbers.
 */
export function parseSqlValuesList(valuesText: string): unknown[][] {
  const rows: unknown[][] = [];
  let i = 0;
  const len = valuesText.length;

  while (i < len) {
    while (i < len && valuesText[i] !== '(') i++;
    if (i >= len) break;
    i++; // skip '('

    const row: unknown[] = [];
    while (i < len) {
      while (i < len && /\s/.test(valuesText[i])) i++;
      if (valuesText[i] === ')') {
        i++;
        break;
      }

      if (valuesText[i] === "'") {
        i++; // skip opening quote
        let str = '';
        while (i < len) {
          const ch = valuesText[i];
          if (ch === '\\' && i + 1 < len) {
            const next = valuesText[i + 1];
            if (next === 'n') str += '\n';
            else if (next === 'r') str += '\r';
            else if (next === 't') str += '\t';
            else str += next;
            i += 2;
            continue;
          }
          if (ch === "'" && valuesText[i + 1] === "'") {
            str += "'";
            i += 2;
            continue;
          }
          if (ch === "'") {
            i++;
            break;
          }
          str += ch;
          i++;
        }
        row.push(str);
      } else {
        let token = '';
        while (i < len && valuesText[i] !== ',' && valuesText[i] !== ')') {
          token += valuesText[i];
          i++;
        }
        token = token.trim();
        if (token.toUpperCase() === 'NULL' || token === '') {
          row.push(null);
        } else {
          const num = Number(token);
          row.push(Number.isFinite(num) ? num : token);
        }
      }

      while (i < len && /\s/.test(valuesText[i])) i++;
      if (valuesText[i] === ',') i++;
      else if (valuesText[i] === ')') {
        i++;
        break;
      }
    }
    rows.push(row);
  }

  return rows;
}

export function extractV2DumpTables(sqlContent: string): Record<string, unknown[][]> {
  const tables: Record<string, unknown[][]> = {};
  const lines = sqlContent.split(/\r?\n/);

  for (const line of lines) {
    const match = line.match(/^INSERT INTO `([^`]+)` VALUES (.+);$/);
    if (!match) continue;
    const tableName = match[1];
    const parsed = parseSqlValuesList(match[2]);
    if (!tables[tableName]) tables[tableName] = [];
    tables[tableName].push(...parsed);
  }

  return tables;
}

export function mapV2Role(role: string): UserRole {
  switch (String(role).toLowerCase()) {
    case 'super_admin':
    case 'admin':
      return UserRole.ADMIN;
    case 'manager':
      return UserRole.PROJECT_MANAGER;
    case 'engineer':
      return UserRole.SITE_ENGINEER;
    case 'investor':
      return UserRole.INVESTOR;
    default:
      return UserRole.FINANCIER;
  }
}

export function mapV2OrgType(orgType: string): OrgType {
  switch (String(orgType).toLowerCase()) {
    case 'main_contractor':
      return OrgType.MAIN_CONTRACTOR;
    case 'subcontractor':
      return OrgType.SUBCONTRACTOR;
    case 'owner':
      return OrgType.OWNER;
    default:
      return OrgType.CONSULTANT;
  }
}

export function mapV2ProjectStatus(status: string): ProjectStatus {
  switch (String(status).toLowerCase()) {
    case 'planned':
      return ProjectStatus.PLANNED;
    case 'on_hold':
      return ProjectStatus.ON_HOLD;
    case 'completed':
      return ProjectStatus.COMPLETED;
    case 'cancelled':
      return ProjectStatus.CANCELLED;
    default:
      return ProjectStatus.ONGOING;
  }
}

export function mapV2RaStage(stage: string): RaBillStage {
  switch (String(stage).toLowerCase()) {
    case 'draft':
      return RaBillStage.BILLABLE;
    case 'submitted':
    case 'under_review':
      return RaBillStage.SUBMITTED;
    case 'certified':
      return RaBillStage.APPROVED;
    case 'paid':
      return RaBillStage.PAID;
    case 'partially_paid':
      return RaBillStage.PARTIALLY_PAID;
    default:
      return RaBillStage.BILLABLE;
  }
}

export function mapV2ExpenseType(cat: string): ExpenseType {
  switch (String(cat).toLowerCase()) {
    case 'labour':
      return ExpenseType.MANPOWER;
    case 'material':
      return ExpenseType.MATERIAL;
    case 'equipment':
      return ExpenseType.MACHINERY;
    case 'transport':
      return ExpenseType.MOVEMENT;
    case 'overhead':
      return ExpenseType.CAMP_OVERHEAD;
    default:
      return ExpenseType.MISC;
  }
}

export interface TransformedV2Data {
  organizations: Array<{
    id: string;
    legacyId: string;
    name: string;
    orgType: OrgType;
    panNumber: string | null;
    gstNumber: string | null;
    contactPerson: string | null;
    contactPhone: string | null;
    contactEmail: string | null;
    isActive: boolean;
  }>;
  users: Array<{
    id: string;
    legacyId: string;
    organizationId: string;
    name: string;
    email: string;
    passwordHash: string;
    role: UserRole;
    isActive: boolean;
  }>;
  projects: Array<{
    id: string;
    legacyId: string;
    code: string;
    name: string;
    location: string | null;
    clientName: string | null;
    workOrderNumber: string | null;
    contractValue: number;
    plannedBudget: number;
    plannedProfit: number;
    projectType: ProjectType;
    status: ProjectStatus;
    description: string | null;
    startDate: Date | null;
    endDate: Date | null;
    createdById: string | null;
  }>;
  contracts: Array<{
    id: string;
    projectId: string;
    organizationId: string;
    contractType: ContractType;
    contractNumber: string | null;
    contractValue: number;
    scopeDescription: string | null;
    status: ContractStatus;
  }>;
  boqVersions: Array<{ id: string; projectId: string }>;
  boqItems: Array<{
    id: string;
    legacyId: string;
    projectId: string;
    versionId: string;
    contractId: string | null;
    itemCode: string;
    itemNo: number | null;
    description: string;
    unit: string;
    plannedQuantity: number;
    unitRate: number;
    plannedAmount: number;
    isNonBoq: boolean;
  }>;
  raBills: Array<{
    id: string;
    legacyId: string;
    projectId: string;
    versionId: string;
    contractId: string;
    raNumber: number;
    raCode: string;
    billPeriodFrom: Date;
    billPeriodTo: Date;
    basicUptoPrev: number;
    basicThisBill: number;
    basicUptoDate: number;
    sgstPct: number;
    cgstPct: number;
    sgstAmount: number;
    cgstAmount: number;
    grossAmount: number;
    retentionAmount: number;
    tdsAmount: number;
    labourCessAmount: number;
    totalDeductions: number;
    netPayable: number;
    stage: RaBillStage;
    certifiedAmount: number;
    paidAmount: number;
  }>;
  raBillItems: Array<{
    id: string;
    projectId: string;
    raBillId: string;
    boqItemId: string;
    qtyUptoPrev: number;
    qtyThisBill: number;
    qtyUptoDate: number;
    amtUptoPrev: number;
    amtThisBill: number;
    amtUptoDate: number;
    unitRate: number;
    isNonBoq: boolean;
  }>;
  measurements: Array<{
    id: string;
    projectId: string;
    boqItemId: string;
    raBillId: string;
    serialNo: number | null;
    measurementDate: Date;
    rfiNumber: string | null;
    description: string | null;
    locationFrom: number | null;
    locationTo: number | null;
    side: string | null;
    nos: number | null;
    length: number | null;
    breadth: number | null;
    depth: number | null;
    quantity: number;
    status: MeasurementStatus;
  }>;
  investors: Array<{
    id: string;
    name: string;
    investorType: string;
    contactPhone: string | null;
    contactEmail: string | null;
    panNumber: string | null;
    userId: string | null;
  }>;
  investments: Array<{
    id: string;
    projectId: string;
    investorId: string;
    amount: number;
    investmentDate: Date;
    returnType: ReturnType;
    expectedReturn: number;
    returnPct: number;
    repaidAmount: number;
    status: InvestmentStatus;
  }>;
  expenses: Array<{
    id: string;
    projectId: string;
    expenseType: ExpenseType;
    category: string;
    description: string | null;
    amount: number;
    expenseDate: Date;
    invoiceNumber: string | null;
    paymentStatus: PaymentStatus;
  }>;
  poolMaterials: Array<{
    id: string;
    code: string;
    name: string;
    category: string;
    unit: string;
    standardRate: number;
  }>;
  stockLedgerEntries: Array<{
    id: string;
    projectId: string | null;
    fromProjectId: string | null;
    toProjectId: string | null;
    materialId: string;
    movementType: StockMovementType;
    quantityDelta: number;
    unitRate: number;
    totalCost: number;
    referenceType: string;
    referenceId: string;
    remarks: string;
    occurredAt: Date;
  }>;
  poolEquipment: Array<{
    id: string;
    assetCode: string;
    assetType: string;
    name: string;
    ownership: OwnershipType;
    status: EquipmentStatus;
  }>;
}

export function transformV2Dump(sqlContent: string): TransformedV2Data {
  const tables = extractV2DumpTables(sqlContent);
  const projectMap = new Map<string, string>();
  const raBillProjectMap = new Map<string, string>();

  const organizations = (tables.organizations || []).map((r) => ({
    id: deterministicV3Uuid('org', String(r[0])),
    legacyId: String(r[0]),
    name: String(r[1]),
    orgType: mapV2OrgType(String(r[2])),
    panNumber: r[3] ? String(r[3]) : null,
    gstNumber: r[4] ? String(r[4]) : null,
    contactPerson: r[6] ? String(r[6]) : null,
    contactPhone: r[7] ? String(r[7]) : null,
    contactEmail: r[8] ? String(r[8]) : null,
    isActive: Number(r[9] ?? 1) === 1,
  }));

  const users = (tables.users || []).map((r) => ({
    id: deterministicV3Uuid('user', String(r[0])),
    legacyId: String(r[0]),
    organizationId: deterministicV3Uuid('org', String(r[1])),
    name: String(r[2]),
    email: String(r[3]),
    passwordHash: String(r[4]),
    role: mapV2Role(String(r[5])),
    isActive: Number(r[6] ?? 1) === 1,
  }));

  const projects = (tables.projects || []).map((r) => {
    const legacyId = String(r[0]);
    const id = deterministicV3Uuid('project', legacyId);
    projectMap.set(legacyId, id);
    const cv = Number(r[7] || 0);
    return {
      id,
      legacyId,
      code: String(r[1]),
      name: String(r[2]),
      location: r[3] ? String(r[3]) : null,
      clientName: r[4] ? String(r[4]) : null,
      workOrderNumber: r[5] ? String(r[5]) : null,
      contractValue: cv,
      plannedBudget: Math.round(cv * 0.9 * 100) / 100,
      plannedProfit: Math.round(cv * 0.1 * 100) / 100,
      projectType: String(r[2]).toLowerCase().includes('road') || String(r[1]).includes('TKTR')
        ? ProjectType.ROADS
        : ProjectType.OTHER,
      status: mapV2ProjectStatus(String(r[10] || 'ongoing')),
      description: r[11] ? String(r[11]) : null,
      startDate: r[8] ? new Date(String(r[8])) : null,
      endDate: r[9] ? new Date(String(r[9])) : null,
      createdById: r[12] ? deterministicV3Uuid('user', String(r[12])) : null,
    };
  });

  const contracts = (tables.project_contracts || []).map((r) => ({
    id: deterministicV3Uuid('contract', String(r[0])),
    projectId: deterministicV3Uuid('project', String(r[1])),
    organizationId: deterministicV3Uuid('org', String(r[2])),
    contractType: String(r[3]).toLowerCase() === 'subcontract' ? ContractType.SUBCONTRACT : ContractType.MAIN,
    contractNumber: r[4] ? String(r[4]) : null,
    contractValue: Number(r[5] || 0),
    scopeDescription: r[6] ? String(r[6]) : null,
    status: String(r[9] || 'active').toLowerCase() === 'completed' ? ContractStatus.COMPLETED : ContractStatus.ACTIVE,
  }));

  const boqVersions = projects.map((p) => ({
    id: deterministicV3Uuid('boq_version', p.legacyId),
    projectId: p.id,
  }));

  const boqItems = (tables.boq_items || []).map((r) => {
    const legacyProj = String(r[1]);
    return {
      id: deterministicV3Uuid('boq_item', String(r[0])),
      legacyId: String(r[0]),
      projectId: deterministicV3Uuid('project', legacyProj),
      versionId: deterministicV3Uuid('boq_version', legacyProj),
      contractId: r[2] ? deterministicV3Uuid('contract', String(r[2])) : null,
      itemCode: String(r[3]),
      itemNo: r[4] !== null ? Number(r[4]) : null,
      description: String(r[5]),
      unit: String(r[6]).slice(0, 30),
      plannedQuantity: Number(r[7] || 0),
      unitRate: Number(r[8] || 0),
      plannedAmount: Number(r[9] || 0),
      isNonBoq: Number(r[12] ?? 0) === 1,
    };
  });

  const raBills = (tables.ra_bills || []).map((r) => {
    const legacyId = String(r[0]);
    const legacyProj = String(r[1]);
    const v3Id = deterministicV3Uuid('ra_bill', legacyId);
    const v3ProjId = deterministicV3Uuid('project', legacyProj);
    raBillProjectMap.set(legacyId, v3ProjId);

    return {
      id: v3Id,
      legacyId,
      projectId: v3ProjId,
      versionId: deterministicV3Uuid('boq_version', legacyProj),
      contractId: deterministicV3Uuid('contract', String(r[2])),
      raNumber: Number(r[3]),
      raCode: r[4] ? String(r[4]) : `RA-${r[3]}`,
      billPeriodFrom: new Date(String(r[5])),
      billPeriodTo: new Date(String(r[6])),
      basicUptoDate: Number(r[7] || 0),
      basicUptoPrev: Number(r[8] || 0),
      basicThisBill: Number(r[9] || 0),
      sgstPct: Number(r[10] || 9),
      cgstPct: Number(r[11] || 9),
      sgstAmount: Number(r[12] || 0),
      cgstAmount: Number(r[13] || 0),
      retentionAmount: Number(r[15] || 0),
      tdsAmount: Number(r[17] || 0),
      labourCessAmount: Number(r[19] || 0),
      grossAmount: Number(r[21] || 0),
      totalDeductions: Number(r[22] || 0),
      netPayable: Number(r[23] || 0),
      stage: mapV2RaStage(String(r[24] || 'draft')),
      certifiedAmount: Number(r[27] || 0),
      paidAmount: Number(r[28] || 0),
    };
  });

  const seenBillItemPairs = new Set<string>();
  const raBillItems: TransformedV2Data['raBillItems'] = [];
  for (const r of tables.ra_bill_items || []) {
    const legacyBill = String(r[1]);
    const legacyBoq = String(r[2]);
    const raBillId = deterministicV3Uuid('ra_bill', legacyBill);
    const boqItemId = deterministicV3Uuid('boq_item', legacyBoq);
    const pairKey = `${raBillId}:${boqItemId}`;
    if (seenBillItemPairs.has(pairKey)) continue;
    seenBillItemPairs.add(pairKey);

    raBillItems.push({
      id: deterministicV3Uuid('ra_item', String(r[0])),
      projectId: raBillProjectMap.get(legacyBill) || '',
      raBillId,
      boqItemId,
      qtyUptoDate: Number(r[3] || 0),
      qtyUptoPrev: Number(r[4] || 0),
      qtyThisBill: Number(r[5] || 0),
      amtUptoDate: Number(r[6] || 0),
      amtUptoPrev: Number(r[7] || 0),
      amtThisBill: Number(r[8] || 0),
      unitRate: Number(r[11] || 0),
      isNonBoq: Number(r[12] ?? 0) === 1,
    });
  }

  const measurements = (tables.measurements || []).map((r) => {
    const legacyBill = String(r[3]);
    return {
      id: deterministicV3Uuid('measurement', String(r[0])),
      projectId: raBillProjectMap.get(legacyBill) || '',
      boqItemId: deterministicV3Uuid('boq_item', String(r[2])),
      raBillId: deterministicV3Uuid('ra_bill', legacyBill),
      serialNo: r[4] !== null ? Number(r[4]) : null,
      measurementDate: r[5] ? new Date(String(r[5])) : new Date(),
      rfiNumber: r[6] ? String(r[6]) : null,
      description: r[7] ? String(r[7]) : null,
      locationFrom: r[8] !== null ? Number(r[8]) : null,
      locationTo: r[9] !== null ? Number(r[9]) : null,
      side: r[10] ? String(r[10]) : null,
      nos: r[11] !== null ? Number(r[11]) : null,
      length: r[12] !== null ? Number(r[12]) : null,
      breadth: r[13] !== null ? Number(r[13]) : null,
      depth: r[14] !== null ? Number(r[14]) : null,
      quantity: Number(r[15] || 0),
      status: MeasurementStatus.BILLED,
    };
  });

  const investors = (tables.investors || []).map((r) => ({
    id: deterministicV3Uuid('investor', String(r[0])),
    name: String(r[1]),
    investorType: String(r[2] || 'INDIVIDUAL').toUpperCase(),
    contactPhone: r[3] ? String(r[3]) : null,
    contactEmail: r[4] ? String(r[4]) : null,
    panNumber: r[5] ? String(r[5]) : null,
    userId: r[7] ? deterministicV3Uuid('user', String(r[7])) : null,
  }));

  const investments = (tables.investments || []).map((r) => ({
    id: deterministicV3Uuid('investment', String(r[0])),
    projectId: deterministicV3Uuid('project', String(r[1])),
    investorId: deterministicV3Uuid('investor', String(r[2])),
    amount: Number(r[3] || 0),
    investmentDate: new Date(String(r[4])),
    returnType: String(r[5]).toLowerCase() === 'profit_share' ? ReturnType.PROFIT_SHARE : ReturnType.FIXED_RETURN,
    expectedReturn: Number(r[6] || 0),
    returnPct: Number(r[7] || 0),
    repaidAmount: Number(r[9] || 0),
    status: String(r[11]).toLowerCase() === 'partially_repaid'
      ? InvestmentStatus.PARTIALLY_REPAID
      : String(r[11]).toLowerCase() === 'fully_repaid'
        ? InvestmentStatus.FULLY_REPAID
        : InvestmentStatus.ACTIVE,
  }));

  const expenses = (tables.project_expenses || []).map((r) => ({
    id: deterministicV3Uuid('expense', String(r[0])),
    projectId: deterministicV3Uuid('project', String(r[1])),
    expenseType: mapV2ExpenseType(String(r[3] || 'other')),
    category: String(r[4] || 'General'),
    description: r[5] ? String(r[5]) : null,
    amount: Number(r[6] || 0),
    expenseDate: new Date(String(r[7])),
    invoiceNumber: r[9] ? String(r[9]) : null,
    paymentStatus: String(r[10] || 'pending').toLowerCase() === 'paid'
      ? PaymentStatus.PAID
      : PaymentStatus.PENDING,
  }));

  // Derive unified Company Pool materials, immutable ledger entries, and equipment from V2 expenses
  const poolMaterialMap = new Map<string, TransformedV2Data['poolMaterials'][number]>();
  const stockLedgerEntries: TransformedV2Data['stockLedgerEntries'] = [];
  const poolEquipmentMap = new Map<string, TransformedV2Data['poolEquipment'][number]>();

  for (const exp of expenses) {
    if (exp.expenseType === ExpenseType.MATERIAL) {
      const slug = exp.category.toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 30) || 'GENERAL';
      const code = `V2-${slug}`;
      const matId = deterministicV3Uuid('pool_material', code);
      if (!poolMaterialMap.has(code)) {
        poolMaterialMap.set(code, {
          id: matId,
          code,
          name: exp.category,
          category: 'V2 Migrated Material',
          unit: 'LOT',
          standardRate: exp.amount,
        });
      }
      const ref = exp.id;
      const dt = exp.expenseDate;
      // Company opening + project allocate + site receipt + site issue so net project remaining = 0 and consumed cost = exp.amount
      stockLedgerEntries.push(
        {
          id: deterministicV3Uuid('ledger_open', ref),
          projectId: null,
          fromProjectId: null,
          toProjectId: null,
          materialId: matId,
          movementType: StockMovementType.OPENING,
          quantityDelta: 1,
          unitRate: exp.amount,
          totalCost: exp.amount,
          referenceType: 'V2_MIGRATION',
          referenceId: ref,
          remarks: `V2 opening for ${exp.description || exp.category}`,
          occurredAt: dt,
        },
        {
          id: deterministicV3Uuid('ledger_alloc', ref),
          projectId: exp.projectId,
          fromProjectId: null,
          toProjectId: exp.projectId,
          materialId: matId,
          movementType: StockMovementType.ALLOCATE,
          quantityDelta: 1,
          unitRate: exp.amount,
          totalCost: exp.amount,
          referenceType: 'V2_MIGRATION',
          referenceId: ref,
          remarks: `V2 allocate: ${exp.description || exp.category}`,
          occurredAt: dt,
        },
        {
          id: deterministicV3Uuid('ledger_receipt', ref),
          projectId: exp.projectId,
          fromProjectId: null,
          toProjectId: null,
          materialId: matId,
          movementType: StockMovementType.SITE_RECEIPT,
          quantityDelta: 1,
          unitRate: exp.amount,
          totalCost: exp.amount,
          referenceType: 'V2_MIGRATION',
          referenceId: ref,
          remarks: `V2 receipt: ${exp.description || exp.category}`,
          occurredAt: dt,
        },
        {
          id: deterministicV3Uuid('ledger_issue', ref),
          projectId: exp.projectId,
          fromProjectId: null,
          toProjectId: null,
          materialId: matId,
          movementType: StockMovementType.SITE_ISSUE,
          quantityDelta: -1,
          unitRate: exp.amount,
          totalCost: exp.amount,
          referenceType: 'V2_MIGRATION',
          referenceId: ref,
          remarks: `V2 issue: ${exp.description || exp.category}`,
          occurredAt: dt,
        }
      );
    } else if (exp.expenseType === ExpenseType.MACHINERY) {
      const slug = exp.category.toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 30) || 'EQUIP';
      const assetCode = `V2-${slug}`;
      if (!poolEquipmentMap.has(assetCode)) {
        poolEquipmentMap.set(assetCode, {
          id: deterministicV3Uuid('pool_equipment', assetCode),
          assetCode,
          assetType: 'MACHINERY',
          name: exp.category,
          ownership: OwnershipType.RENTED,
          status: EquipmentStatus.ACTIVE,
        });
      }
    }
  }

  return {
    organizations,
    users,
    projects,
    contracts,
    boqVersions,
    boqItems,
    raBills,
    raBillItems,
    measurements,
    investors,
    investments,
    expenses,
    poolMaterials: Array.from(poolMaterialMap.values()),
    stockLedgerEntries,
    poolEquipment: Array.from(poolEquipmentMap.values()),
  };
}

export async function runV2ToV3Migration(options: {
  prisma: PrismaClient;
  sqlFilePath: string;
  dryRun?: boolean;
}) {
  const sqlContent = fs.readFileSync(options.sqlFilePath, 'utf-8');
  const data = transformV2Dump(sqlContent);

  const counts = {
    organizations: data.organizations.length,
    users: data.users.length,
    projects: data.projects.length,
    contracts: data.contracts.length,
    boqItems: data.boqItems.length,
    raBills: data.raBills.length,
    raBillItems: data.raBillItems.length,
    measurements: data.measurements.length,
    investors: data.investors.length,
    investments: data.investments.length,
    expenses: data.expenses.length,
    poolMaterials: data.poolMaterials.length,
    stockLedgerEntries: data.stockLedgerEntries.length,
    poolEquipment: data.poolEquipment.length,
  };

  if (options.dryRun) {
    return {
      dryRun: true,
      batchId: null,
      counts,
      data,
    };
  }

  const batch = await options.prisma.migrationBatch.create({
    data: {
      sourceSystem: 'BILLX_V2_SQL',
      status: 'IN_PROGRESS',
      summary: { counts },
    },
  });

  await options.prisma.$transaction(async (tx) => {
    for (const o of data.organizations) {
      await tx.organization.upsert({
        where: { id: o.id },
        update: {},
        create: {
          id: o.id,
          name: o.name,
          orgType: o.orgType,
          panNumber: o.panNumber,
          gstNumber: o.gstNumber,
          contactPerson: o.contactPerson,
          contactPhone: o.contactPhone,
          contactEmail: o.contactEmail,
          isActive: o.isActive,
        },
      });
    }

    for (const u of data.users) {
      await tx.user.upsert({
        where: { email: u.email },
        update: {},
        create: {
          id: u.id,
          organizationId: u.organizationId,
          name: u.name,
          email: u.email,
          passwordHash: u.passwordHash,
          role: u.role,
          isActive: u.isActive,
        },
      });
    }

    for (const p of data.projects) {
      await tx.project.upsert({
        where: { code: p.code },
        update: {},
        create: {
          id: p.id,
          code: p.code,
          name: p.name,
          location: p.location,
          clientName: p.clientName,
          workOrderNumber: p.workOrderNumber,
          contractValue: p.contractValue,
          plannedBudget: p.plannedBudget,
          plannedProfit: p.plannedProfit,
          projectType: p.projectType,
          status: p.status,
          description: p.description,
          startDate: p.startDate,
          endDate: p.endDate,
          createdById: p.createdById,
          migrationBatchId: batch.id,
          billingConfig: { create: {} },
        },
      });
    }

    for (const c of data.contracts) {
      await tx.projectContract.upsert({
        where: { id: c.id },
        update: {},
        create: c,
      });
    }

    for (const v of data.boqVersions) {
      await tx.boqVersion.upsert({
        where: { projectId_versionNumber: { projectId: v.projectId, versionNumber: 1 } },
        update: {},
        create: {
          id: v.id,
          projectId: v.projectId,
          versionNumber: 1,
          label: 'V2 Migrated Baseline',
          isBaseline: true,
          isActive: true,
        },
      });
    }

    for (const b of data.boqItems) {
      const { legacyId: _legacyId, ...boqData } = b;
      await tx.boqItem.upsert({
        where: { versionId_itemCode: { versionId: b.versionId, itemCode: b.itemCode } },
        update: {},
        create: boqData,
      });
    }

    for (const rb of data.raBills) {
      const { legacyId: _legacyId, versionId, ...raBillData } = rb;
      await tx.raBill.upsert({
        where: { projectId_contractId_raNumber: { projectId: rb.projectId, contractId: rb.contractId, raNumber: rb.raNumber } },
        update: {},
        create: {
          ...raBillData,
          boqVersionId: versionId,
        },
      });
    }

    for (const rbi of data.raBillItems) {
      await tx.raBillItem.upsert({
        where: { raBillId_boqItemId: { raBillId: rbi.raBillId, boqItemId: rbi.boqItemId } },
        update: {},
        create: rbi,
      });
    }

    for (const m of data.measurements) {
      if (!m.projectId) continue;
      await tx.measurementEntry.upsert({
        where: { id: m.id },
        update: {},
        create: m,
      });
    }

    for (const inv of data.investors) {
      await tx.investor.upsert({ where: { id: inv.id }, update: {}, create: inv });
    }

    for (const invst of data.investments) {
      await tx.investment.upsert({ where: { id: invst.id }, update: {}, create: invst });
    }

    for (const exp of data.expenses) {
      await tx.projectExpense.upsert({ where: { id: exp.id }, update: {}, create: exp });
    }

    for (const pm of data.poolMaterials) {
      const existingMat = await tx.material.findFirst({ where: { projectId: null, code: pm.code } });
      if (!existingMat) {
        await tx.material.create({
          data: {
            id: pm.id,
            projectId: null,
            code: pm.code,
            name: pm.name,
            category: pm.category,
            unit: pm.unit,
            standardRate: pm.standardRate,
          },
        });
      }
    }

    for (const le of data.stockLedgerEntries) {
      await tx.materialStockLedger.upsert({
        where: { id: le.id },
        update: {},
        create: le,
      });
    }

    for (const pe of data.poolEquipment) {
      const existingEq = await tx.equipment.findFirst({ where: { projectId: null, assetCode: pe.assetCode } });
      if (!existingEq) {
        await tx.equipment.create({
          data: {
            id: pe.id,
            projectId: null,
            assetCode: pe.assetCode,
            assetType: pe.assetType,
            name: pe.name,
            ownership: pe.ownership,
            status: pe.status,
          },
        });
      }
    }
  }, { maxWait: 10000, timeout: 30000 });

  await options.prisma.migrationBatch.update({
    where: { id: batch.id },
    data: {
      status: 'COMPLETED',
      completedAt: new Date(),
      summary: {
        counts,
        projectIds: data.projects.map((p) => p.id),
        organizationIds: data.organizations.map((o) => o.id),
      },
    },
  });

  return { dryRun: false, batchId: batch.id, counts };
}

export async function rollbackMigrationBatch(prisma: PrismaClient, batchId: string) {
  const batch = await prisma.migrationBatch.findUnique({ where: { id: batchId } });
  if (!batch) throw new Error(`Migration batch ${batchId} not found.`);
  if (batch.status === 'ROLLED_BACK') throw new Error(`Batch ${batchId} already rolled back.`);

  const summary = (batch.summary as { projectIds?: string[] }) || {};
  const projectIds = summary.projectIds || [];

  await prisma.$transaction(async (tx) => {
    if (projectIds.length > 0) {
      await tx.project.deleteMany({ where: { id: { in: projectIds } } });
    }
    await tx.migrationBatch.update({
      where: { id: batchId },
      data: { status: 'ROLLED_BACK', rolledBackAt: new Date() },
    });
  });

  return { batchId, rolledBackProjects: projectIds.length };
}
