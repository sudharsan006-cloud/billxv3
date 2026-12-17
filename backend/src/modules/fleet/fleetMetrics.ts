export interface EquipmentLogLike {
  productiveHours: number | string | { toString(): string };
  idleHours: number | string | { toString(): string };
  downtimeHours: number | string | { toString(): string };
  fuelLitres: number | string | { toString(): string };
  fuelCost: number | string | { toString(): string };
  rentalOrOpCost: number | string | { toString(): string };
}

export interface FleetUtilizationSummary {
  totalProductiveHours: number;
  totalIdleHours: number;
  totalDowntimeHours: number;
  totalHours: number;
  utilizationPct: number;
  downtimePct: number;
  totalFuelLitres: number;
  totalFuelCost: number;
  totalOpCost: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function computeEquipmentUtilization(logs: EquipmentLogLike[]): FleetUtilizationSummary {
  let prod = 0;
  let idle = 0;
  let down = 0;
  let fuelL = 0;
  let fuelCost = 0;
  let opCost = 0;

  for (const log of logs) {
    prod += Number(log.productiveHours) || 0;
    idle += Number(log.idleHours) || 0;
    down += Number(log.downtimeHours) || 0;
    fuelL += Number(log.fuelLitres) || 0;
    fuelCost += Number(log.fuelCost) || 0;
    opCost += Number(log.rentalOrOpCost) || 0;
  }

  const totalHours = prod + idle + down;
  return {
    totalProductiveHours: r2(prod),
    totalIdleHours: r2(idle),
    totalDowntimeHours: r2(down),
    totalHours: r2(totalHours),
    utilizationPct: totalHours > 0 ? r2((prod / totalHours) * 100) : 0,
    downtimePct: totalHours > 0 ? r2((down / totalHours) * 100) : 0,
    totalFuelLitres: r2(fuelL),
    totalFuelCost: r2(fuelCost),
    totalOpCost: r2(opCost),
  };
}

export function isServiceDue(currentMeterHours: number, nextServiceHours: number): {
  serviceDue: boolean;
  serviceWarning: boolean;
  hoursRemaining: number;
} {
  const remaining = r2(nextServiceHours - currentMeterHours);
  return {
    serviceDue: remaining <= 0,
    serviceWarning: remaining > 0 && remaining <= 25,
    hoursRemaining: remaining,
  };
}

export interface CompanyEquipmentSummary {
  totalCount: number;
  allocatedCount: number;
  maintenanceCount: number;
  brokenCount: number;
  idleCount: number;
  retiredCount: number;
  unallocatedCount: number;
  availableCount: number;
}

/**
 * Computes company fleet availability according to:
 * TotalOwned = Assigned + Available + UnderMaintenance + Broken (+ Idle / Retired)
 * Assets in MAINTENANCE, BROKEN, IDLE, or RETIRED never count as Available or Assigned.
 */
export function computeCompanyEquipmentSummary(
  items: Array<{ status: string; assignments?: Array<{ status?: string }> }>
): CompanyEquipmentSummary {
  let totalCount = 0;
  let allocatedCount = 0;
  let maintenanceCount = 0;
  let brokenCount = 0;
  let idleCount = 0;
  let retiredCount = 0;
  let availableCount = 0;

  for (const eq of items) {
    if (eq.status === 'RETIRED') {
      retiredCount++;
      continue;
    }
    totalCount++;
    const hasActiveAlloc = (eq.assignments || []).some((a) => !a.status || a.status === 'ACTIVE');
    if (eq.status === 'MAINTENANCE') {
      maintenanceCount++;
    } else if (eq.status === 'BROKEN') {
      brokenCount++;
    } else if (eq.status === 'IDLE') {
      idleCount++;
    } else if (hasActiveAlloc) {
      allocatedCount++;
    } else {
      availableCount++;
    }
  }

  return {
    totalCount,
    allocatedCount,
    maintenanceCount,
    brokenCount,
    idleCount,
    retiredCount,
    unallocatedCount: Math.max(0, totalCount - allocatedCount),
    availableCount,
  };
}
