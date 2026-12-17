import { QualityStatus, StockMovementType } from '@prisma/client';

export interface LedgerEntryLike {
  id?: string;
  projectId?: string | null;
  fromProjectId?: string | null;
  toProjectId?: string | null;
  locationId?: string | null;
  batchNo?: string | null;
  movementType: StockMovementType | string;
  quantityDelta: number | string | { toString(): string };
  unitRate?: number | string | { toString(): string };
  totalCost?: number | string | { toString(): string };
  isReversed?: boolean;
}

export interface StockSummary {
  openingQty: number;
  receivedQty: number;
  issuedQty: number;
  returnedQty: number;
  wastedQty: number;
  reconciledDelta: number;
  currentStock: number;
  avgUnitRate: number;
  totalIssuedCost: number;
  totalWastedCost: number;
  wastePct: number;
}

export interface CompanyMaterialPoolSummary {
  companyPurchasedQty: number;
  totalAllocatedOutQty: number;
  returnedToCompanyQty: number;
  companyReconciledDelta: number;
  companyRemainingQty: number;
  avgUnitRate: number;
}

export interface ProjectPoolMaterialSummary {
  allocatedQty: number;
  receivedQty: number;
  consumedQty: number;
  returnedQty: number;
  wastedQty: number;
  reconciledDelta: number;
  remainingQty: number;
  deliveryDiscrepancyQty: number;
  hasDiscrepancyAlert: boolean;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Normalizes movement sign so ledger aggregation is direction-consistent.
 */
export function normalizeLedgerDelta(movementType: StockMovementType, quantity: number): number {
  const abs = Math.abs(quantity);
  switch (movementType) {
    case StockMovementType.OPENING:
    case StockMovementType.GRN_RECEIPT:
    case StockMovementType.ALLOCATE:
    case StockMovementType.SITE_RECEIPT:
    case StockMovementType.RETURN:
      return r3(abs);
    case StockMovementType.SITE_ISSUE:
    case StockMovementType.WASTE:
      return r3(-abs);
    case StockMovementType.TRANSFER:
    case StockMovementType.RECONCILIATION_ADJ:
    case StockMovementType.REVERSAL:
      return r3(quantity);
  }
}

export function computeStockSummary(entries: LedgerEntryLike[]): StockSummary {
  let openingQty = 0;
  let receivedQty = 0;
  let issuedQty = 0;
  let returnedQty = 0;
  let wastedQty = 0;
  let reconciledDelta = 0;
  let currentStock = 0;
  let inboundQty = 0;
  let inboundValue = 0;
  let totalIssuedCost = 0;
  let totalWastedCost = 0;

  for (const e of entries) {
    if (e.isReversed || e.movementType === 'REVERSAL') continue;

    const delta = Number(e.quantityDelta) || 0;
    const rate = Number(e.unitRate || 0);
    const cost = Math.abs(Number(e.totalCost || 0)) || Math.abs(delta) * rate;
    currentStock += delta;

    switch (e.movementType) {
      case 'OPENING':
        openingQty += Math.max(0, delta);
        inboundQty += Math.max(0, delta);
        inboundValue += cost;
        break;
      case 'GRN_RECEIPT':
      case 'SITE_RECEIPT':
        receivedQty += Math.max(0, delta);
        inboundQty += Math.max(0, delta);
        inboundValue += cost;
        break;
      case 'RETURN':
        returnedQty += Math.max(0, delta);
        break;
      case 'SITE_ISSUE':
        issuedQty += Math.abs(delta);
        totalIssuedCost += cost;
        break;
      case 'WASTE':
        wastedQty += Math.abs(delta);
        totalWastedCost += cost;
        break;
      case 'RECONCILIATION_ADJ':
        reconciledDelta += delta;
        break;
    }
  }

  const avgUnitRate = inboundQty > 0 ? r2(inboundValue / inboundQty) : 0;
  const issuedPlusWasted = issuedQty + wastedQty;
  const wastePct = issuedPlusWasted > 0 ? r2((wastedQty / issuedPlusWasted) * 100) : 0;

  return {
    openingQty: r3(openingQty),
    receivedQty: r3(receivedQty),
    issuedQty: r3(issuedQty),
    returnedQty: r3(returnedQty),
    wastedQty: r3(wastedQty),
    reconciledDelta: r3(reconciledDelta),
    currentStock: r3(currentStock),
    avgUnitRate,
    totalIssuedCost: r2(totalIssuedCost),
    totalWastedCost: r2(totalWastedCost),
    wastePct,
  };
}

/**
 * Computes company-global stock pool remaining after project allocations and returns to pool.
 */
export function computeCompanyPoolSummary(entries: LedgerEntryLike[]): CompanyMaterialPoolSummary {
  let purchased = 0;
  let purchasedVal = 0;
  let allocatedOut = 0;
  let returnedToCompany = 0;
  let reconciled = 0;

  for (const e of entries) {
    if (e.isReversed || e.movementType === 'REVERSAL') continue;
    const qty = Math.abs(Number(e.quantityDelta) || 0);
    const rate = Number(e.unitRate || 0);
    const cost = Math.abs(Number(e.totalCost || 0)) || qty * rate;

    if (!e.projectId && (e.movementType === 'OPENING' || e.movementType === 'GRN_RECEIPT')) {
      purchased += qty;
      purchasedVal += cost;
    } else if (e.movementType === 'ALLOCATE') {
      allocatedOut += qty;
    } else if (
      (e.movementType === 'RETURN' || e.movementType === 'TRANSFER') &&
      e.fromProjectId &&
      !e.toProjectId
    ) {
      returnedToCompany += qty;
    } else if (!e.projectId && e.movementType === 'RECONCILIATION_ADJ') {
      reconciled += Number(e.quantityDelta) || 0;
    }
  }

  const companyRemainingQty = r3(purchased - allocatedOut + returnedToCompany + reconciled);
  return {
    companyPurchasedQty: r3(purchased),
    totalAllocatedOutQty: r3(allocatedOut),
    returnedToCompanyQty: r3(returnedToCompany),
    companyReconciledDelta: r3(reconciled),
    companyRemainingQty,
    avgUnitRate: purchased > 0 ? r2(purchasedVal / purchased) : 0,
  };
}

/**
 * Computes exact per-project material metrics including Allocated, Received, Consumed,
 * Returned to Pool, Wasted, Remaining, and delivery discrepancy alert.
 */
export function computeProjectPoolMaterialSummary(
  entries: LedgerEntryLike[],
  projectId: string
): ProjectPoolMaterialSummary {
  let allocatedQty = 0;
  let directReceivedQty = 0;
  let siteReceivedQty = 0;
  let consumedQty = 0;
  let returnedQty = 0;
  let transferredOutQty = 0;
  let wastedQty = 0;
  let reconciledDelta = 0;

  for (const e of entries) {
    if (e.isReversed || e.movementType === 'REVERSAL') continue;
    const matchesProject = e.projectId === projectId || e.toProjectId === projectId || e.fromProjectId === projectId;
    if (!matchesProject) continue;

    const absQty = Math.abs(Number(e.quantityDelta) || 0);
    const signed = Number(e.quantityDelta) || 0;

    switch (e.movementType) {
      case 'ALLOCATE':
        if (e.projectId === projectId || e.toProjectId === projectId) allocatedQty += absQty;
        break;
      case 'SITE_RECEIPT':
        if (e.projectId === projectId) siteReceivedQty += absQty;
        break;
      case 'OPENING':
      case 'GRN_RECEIPT':
        if (e.projectId === projectId) directReceivedQty += absQty;
        break;
      case 'TRANSFER':
        if (e.toProjectId === projectId) {
          directReceivedQty += absQty;
        } else if (e.fromProjectId === projectId) {
          transferredOutQty += absQty;
        }
        break;
      case 'SITE_ISSUE':
        if (e.projectId === projectId) consumedQty += absQty;
        break;
      case 'RETURN':
        if (e.projectId === projectId || e.fromProjectId === projectId) returnedQty += absQty;
        break;
      case 'WASTE':
        if (e.projectId === projectId) wastedQty += absQty;
        break;
      case 'RECONCILIATION_ADJ':
        if (e.projectId === projectId) reconciledDelta += signed;
        break;
    }
  }

  const receivedQty = r3(directReceivedQty + siteReceivedQty);
  const remainingQty = r3(
    receivedQty - consumedQty - returnedQty - transferredOutQty - wastedQty + reconciledDelta
  );
  const deliveryDiscrepancyQty = allocatedQty > 0 ? r3(allocatedQty - siteReceivedQty) : 0;

  return {
    allocatedQty: r3(allocatedQty),
    receivedQty,
    consumedQty: r3(consumedQty),
    returnedQty: r3(returnedQty),
    wastedQty: r3(wastedQty),
    reconciledDelta: r3(reconciledDelta),
    remainingQty,
    deliveryDiscrepancyQty,
    hasDiscrepancyAlert: Math.abs(deliveryDiscrepancyQty) > 0.001,
  };
}

export function determineGrnQualityStatus(
  deliveredQty: number,
  acceptedQty: number,
  rejectedQty: number
): QualityStatus {
  if (acceptedQty + rejectedQty > deliveredQty + 0.0001) {
    throw new Error('Accepted + rejected quantity cannot exceed delivered quantity.');
  }
  if (acceptedQty <= 0 && rejectedQty > 0) return QualityStatus.REJECTED;
  if (rejectedQty > 0 || acceptedQty < deliveredQty) return QualityStatus.PARTIAL;
  return QualityStatus.ACCEPTED;
}

export function computeSparePartStock(
  entries: Array<{ quantityDelta: number | string | { toString(): string } }>,
  fallbackStockQty = 0
): number {
  if (!entries || entries.length === 0) return r2(fallbackStockQty);
  return r2(entries.reduce((sum, e) => sum + (Number(e.quantityDelta) || 0), 0));
}
