import { QualityStatus, StockMovementType } from '@prisma/client';

export interface LedgerEntryLike {
  id?: string;
  projectId?: string | null;
  fromProjectId?: string | null;
  toProjectId?: string | null;
  locationId?: string | null;
  batchNo?: string | null;
  warehouseId?: string | null;
  sourceWarehouseId?: string | null;
  destinationWarehouseId?: string | null;
  movementType: StockMovementType | string;
  quantityDelta: number | string | { toString(): string };
  unitRate?: number | string | { toString(): string };
  totalCost?: number | string | { toString(): string };
  condition?: string | null;
  isReversed?: boolean;
}

export interface StockSummary {
  openingQty: number;
  receivedQty: number;
  issuedQty: number;
  actualConsumedQty: number;
  returnedQty: number;
  purchaseReturnQty: number;
  wastedQty: number;
  transferredInQty: number;
  transferredOutQty: number;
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
  purchaseReturnQty: number;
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

export function computeTaxBreakdown(
  quantity: number,
  unitRate: number,
  gstRate: number,
  taxMode: 'INTRA_STATE' | 'INTER_STATE' = 'INTRA_STATE'
) {
  const taxableAmount = r2(Math.max(0, quantity) * Math.max(0, unitRate));
  const gstAmount = r2((taxableAmount * Math.max(0, gstRate)) / 100);
  const cgstAmount = taxMode === 'INTRA_STATE' ? r2(gstAmount / 2) : 0;
  const sgstAmount = taxMode === 'INTRA_STATE' ? r2(gstAmount - cgstAmount) : 0;
  const igstAmount = taxMode === 'INTER_STATE' ? gstAmount : 0;
  const totalAmount = r2(taxableAmount + gstAmount);
  return { taxableAmount, gstAmount, cgstAmount, sgstAmount, igstAmount, totalAmount };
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
    case StockMovementType.CONSUMPTION:
    case StockMovementType.PURCHASE_RETURN:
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
  let actualConsumedQty = 0;
  let returnedQty = 0;
  let purchaseReturnQty = 0;
  let wastedQty = 0;
  let transferredInQty = 0;
  let transferredOutQty = 0;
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
      case 'PURCHASE_RETURN':
        purchaseReturnQty += Math.abs(delta);
        break;
      case 'SITE_ISSUE':
        issuedQty += Math.abs(delta);
        totalIssuedCost += cost;
        break;
      case 'CONSUMPTION':
        actualConsumedQty += Math.abs(delta);
        totalIssuedCost += cost;
        break;
      case 'WASTE':
        wastedQty += Math.abs(delta);
        totalWastedCost += cost;
        break;
      case 'TRANSFER':
        if (delta >= 0) {
          transferredInQty += delta;
          inboundQty += delta;
          inboundValue += cost;
        } else {
          transferredOutQty += Math.abs(delta);
        }
        break;
      case 'RECONCILIATION_ADJ':
        reconciledDelta += delta;
        break;
    }
  }

  const avgUnitRate = inboundQty > 0 ? r2(inboundValue / inboundQty) : 0;
  const issuedPlusWasted = issuedQty + actualConsumedQty + wastedQty;
  const wastePct = issuedPlusWasted > 0 ? r2((wastedQty / issuedPlusWasted) * 100) : 0;

  return {
    openingQty: r3(openingQty),
    receivedQty: r3(receivedQty),
    issuedQty: r3(issuedQty),
    actualConsumedQty: r3(actualConsumedQty),
    returnedQty: r3(returnedQty),
    purchaseReturnQty: r3(purchaseReturnQty),
    wastedQty: r3(wastedQty),
    transferredInQty: r3(transferredInQty),
    transferredOutQty: r3(transferredOutQty),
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
  let purchaseReturnQty = 0;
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
    } else if (e.movementType === 'RETURN' && e.fromProjectId && !e.toProjectId) {
      const cond = (e.condition || '').toUpperCase();
      if (cond !== 'DAMAGED' && cond !== 'REJECTED') {
        returnedToCompany += qty;
      }
    } else if (!e.projectId && e.movementType === 'PURCHASE_RETURN') {
      purchaseReturnQty += qty;
    } else if (e.movementType === 'TRANSFER') {
      if (!e.fromProjectId && e.toProjectId) allocatedOut += qty;
      else if (e.fromProjectId && !e.toProjectId) returnedToCompany += qty;
    } else if (!e.projectId && e.movementType === 'RECONCILIATION_ADJ') {
      reconciled += Number(e.quantityDelta) || 0;
    }
  }

  const companyRemainingQty = r3(purchased - allocatedOut + returnedToCompany - purchaseReturnQty + reconciled);
  return {
    companyPurchasedQty: r3(purchased),
    totalAllocatedOutQty: r3(allocatedOut),
    returnedToCompanyQty: r3(returnedToCompany),
    purchaseReturnQty: r3(purchaseReturnQty),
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
  let purchaseReturnQty = 0;
  let wastedQty = 0;
  let transferredInQty = 0;
  let transferredOutQty = 0;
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
      case 'SITE_ISSUE':
      case 'CONSUMPTION':
        if (e.projectId === projectId) consumedQty += absQty;
        break;
      case 'RETURN':
        if (e.projectId === projectId || e.fromProjectId === projectId) returnedQty += absQty;
        break;
      case 'PURCHASE_RETURN':
        if (e.projectId === projectId) purchaseReturnQty += absQty;
        break;
      case 'WASTE':
        if (e.projectId === projectId) wastedQty += absQty;
        break;
      case 'TRANSFER':
        if (e.toProjectId === projectId) transferredInQty += absQty;
        if (e.fromProjectId === projectId) transferredOutQty += absQty;
        break;
      case 'RECONCILIATION_ADJ':
        if (e.projectId === projectId) reconciledDelta += signed;
        break;
    }
  }

  const receivedQty = r3(directReceivedQty + siteReceivedQty);
  const remainingQty = r3(
    receivedQty +
      transferredInQty -
      consumedQty -
      returnedQty -
      purchaseReturnQty -
      wastedQty -
      transferredOutQty +
      reconciledDelta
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

/**
 * Computes physical stock balance for a single warehouse without inverting central allocations.
 */
export function computeWarehouseStock(
  entries: LedgerEntryLike[],
  warehouseId: string,
  defaultWarehouseId?: string | null
): number {
  let whBalance = 0;

  for (const e of entries) {
    if (e.isReversed || e.movementType === 'REVERSAL') continue;

    const delta = Number(e.quantityDelta) || 0;
    const abs = Math.abs(delta);
    const poolFallbackWh = !e.projectId ? defaultWarehouseId || null : null;
    const allocSourceWh =
      e.sourceWarehouseId ||
      e.warehouseId ||
      (!e.fromProjectId ? defaultWarehouseId || null : null);
    const effectiveSourceWh = e.warehouseId || poolFallbackWh;

    switch (e.movementType) {
      case 'OPENING':
      case 'GRN_RECEIPT':
        if (effectiveSourceWh === warehouseId) whBalance += abs;
        break;
      case 'SITE_RECEIPT':
        if ((e.destinationWarehouseId || e.warehouseId) === warehouseId) whBalance += abs;
        break;
      case 'ALLOCATE':
        if (allocSourceWh === warehouseId) whBalance -= abs;
        break;
      case 'RETURN': {
        const cond = (e.condition || '').toUpperCase();
        const isUsableReturn = cond !== 'DAMAGED' && cond !== 'REJECTED';
        const targetWh = e.destinationWarehouseId || (!e.toProjectId ? defaultWarehouseId || null : null);
        if (isUsableReturn && targetWh === warehouseId) {
          whBalance += abs;
        } else if (e.warehouseId === warehouseId && e.destinationWarehouseId !== warehouseId && e.projectId) {
          whBalance -= abs;
        }
        break;
      }
      case 'TRANSFER':
        if (e.destinationWarehouseId === warehouseId) whBalance += abs;
        if (allocSourceWh === warehouseId) whBalance -= abs;
        break;
      case 'SITE_ISSUE':
      case 'CONSUMPTION':
      case 'PURCHASE_RETURN':
      case 'WASTE':
        if (effectiveSourceWh === warehouseId) whBalance -= abs;
        break;
      case 'RECONCILIATION_ADJ':
        if (effectiveSourceWh === warehouseId) whBalance += delta;
        break;
    }
  }

  return r3(whBalance);
}

export function computeProjectTransferTotals(entries: LedgerEntryLike[], projectId: string) {
  let transferredInQty = 0;
  let transferredOutQty = 0;
  for (const e of entries) {
    if (e.isReversed || e.movementType !== 'TRANSFER') continue;
    const absQty = Math.abs(Number(e.quantityDelta) || 0);
    if (e.toProjectId === projectId) transferredInQty += absQty;
    if (e.fromProjectId === projectId) transferredOutQty += absQty;
  }
  return {
    transferredInQty: r3(transferredInQty),
    transferredOutQty: r3(transferredOutQty),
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

/**
 * Computes the weighted average unit rate of non-reversed pool ALLOCATE entries
 * targeting the given project so SITE_RECEIPT preserves the allocated valuation.
 */
export function resolveAllocatedUnitRate(
  entries: LedgerEntryLike[],
  projectId: string
): number {
  let allocatedQty = 0;
  let allocatedVal = 0;
  for (const e of entries) {
    if (e.isReversed || e.movementType === 'REVERSAL') continue;
    if (e.movementType !== 'ALLOCATE') continue;
    if (e.projectId !== projectId && e.toProjectId !== projectId) continue;
    const qty = Math.abs(Number(e.quantityDelta) || 0);
    const rate = Number(e.unitRate || 0);
    const cost = Math.abs(Number(e.totalCost || 0)) || qty * rate;
    if (qty > 0 && cost > 0) {
      allocatedQty += qty;
      allocatedVal += cost;
    }
  }
  return allocatedQty > 0 ? r2(allocatedVal / allocatedQty) : 0;
}
