import { Router } from 'express';
import { z } from 'zod';
import {
  MeasurementStatus,
  RaApprovalAction,
  RaBillStage,
  SchedulePeriodType,
  StockMovementType,
} from '@prisma/client';
import { prisma } from '../../config/prisma';
import { authenticate } from '../../middleware/authenticate';
import { authorize, requireProjectScope } from '../../middleware/rbac';
import { validateBoqItemsInProject } from '../../middleware/projectScopeValidation';
import { validate } from '../../middleware/validate';
import { PERMISSIONS } from '../auth/permissions';
import { computeEvmMetrics } from './analyticsEngine';
import { computeProjectPoolMaterialSummary, computeStockSummary } from '../inventory/inventoryLedger';
import { computeEquipmentUtilization, isServiceDue } from '../fleet/fleetMetrics';

const router = Router();
const r2 = (n: number) => Math.round(n * 100) / 100;

const scheduleSchema = z.object({
  boqItemId: z.string().uuid(),
  periodType: z.enum(['WEEKLY', 'MONTHLY', 'MILESTONE']).default('MONTHLY'),
  periodStart: z.string(),
  periodEnd: z.string(),
  plannedQty: z.coerce.number().min(0),
  plannedAmount: z.coerce.number().min(0),
});

// POST /api/analytics/projects/:projectId/schedules
router.post(
  '/projects/:projectId/schedules',
  authenticate,
  authorize(PERMISSIONS.BOQ_WRITE),
  requireProjectScope('projectId'),
  validate({ body: scheduleSchema }),
  async (req, res) => {
    const projectId = req.params.projectId;
    const body = req.body as z.infer<typeof scheduleSchema>;
    const boqCheck = await validateBoqItemsInProject(projectId, [body.boqItemId]);
    if (!boqCheck.valid) {
      res.status(400).json({ success: false, error: boqCheck.error });
      return;
    }
    const start = new Date(body.periodStart);
    const end = new Date(body.periodEnd);

    const row = await prisma.boqSchedule.upsert({
      where: {
        boqItemId_periodStart: {
          boqItemId: body.boqItemId,
          periodStart: start,
        },
      },
      create: {
        projectId,
        boqItemId: body.boqItemId,
        periodType: body.periodType as SchedulePeriodType,
        periodStart: start,
        periodEnd: end,
        plannedQty: body.plannedQty,
        plannedAmount: body.plannedAmount,
      },
      update: {
        periodType: body.periodType as SchedulePeriodType,
        periodEnd: end,
        plannedQty: body.plannedQty,
        plannedAmount: body.plannedAmount,
      },
    });
    res.status(201).json({ success: true, data: row });
  }
);

// GET /api/analytics/projects/:projectId/4m
router.get(
  '/projects/:projectId/4m',
  authenticate,
  authorize(PERMISSIONS.ANALYTICS_4M_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const projectId = req.params.projectId;

    const [
      materials,
      manpowerLogs,
      equipment,
      workEntries,
      measurements,
      raBills,
      approvals,
      dsrCount,
    ] = await Promise.all([
      prisma.material.findMany({
        where: {
          OR: [
            { projectId },
            {
              projectId: null,
              stockLedger: {
                some: { OR: [{ projectId }, { toProjectId: projectId }, { fromProjectId: projectId }] },
              },
            },
          ],
        },
        include: {
          boqItem: { select: { itemCode: true, description: true, plannedAmount: true } },
          stockLedger: {
            where: { OR: [{ projectId }, { toProjectId: projectId }, { fromProjectId: projectId }] },
            select: {
              projectId: true,
              fromProjectId: true,
              toProjectId: true,
              movementType: true,
              quantityDelta: true,
              unitRate: true,
              totalCost: true,
              isReversed: true,
            },
          },
        },
      }),
      prisma.manpowerLog.findMany({
        where: { projectId },
        include: {
          workerRole: { select: { name: true, nameTa: true } },
          boqItem: { select: { itemCode: true } },
        },
      }),
      prisma.equipment.findMany({
        where: {
          OR: [
            { projectId },
            { assignments: { some: { projectId, status: 'ACTIVE' } } },
            { logs: { some: { projectId } } },
          ],
        },
        include: {
          logs: {
            where: { projectId },
            select: {
              productiveHours: true,
              idleHours: true,
              downtimeHours: true,
              fuelLitres: true,
              fuelCost: true,
              rentalOrOpCost: true,
            },
          },
          maintenances: {
            where: { projectId },
            select: { cost: true },
          },
        },
      }),
      prisma.dailyWorkEntry.findMany({
        where: { projectId },
        select: { quantityDone: true, cycleMinutes: true, boqItemId: true, createdAt: true },
      }),
      prisma.measurementEntry.findMany({
        where: { projectId },
        select: { status: true, quantity: true, boqItemId: true },
      }),
      prisma.raBill.findMany({
        where: { projectId },
        select: { id: true, stage: true, basicThisBill: true },
      }),
      prisma.raBillApproval.findMany({
        where: { projectId, action: RaApprovalAction.REJECT },
        select: { id: true },
      }),
      prisma.dailySiteReport.count({ where: { projectId } }),
    ]);

    // 1. MATERIAL
    let totalIssuedCost = 0;
    let totalWastedCost = 0;
    let totalIssuedQty = 0;
    let totalWastedQty = 0;
    let lowStockCount = 0;
    const materialItems = materials.map((m) => {
      const s = computeStockSummary(m.stockLedger);
      const poolS = m.projectId === null ? computeProjectPoolMaterialSummary(m.stockLedger, projectId) : null;
      const effectiveRemaining = poolS ? poolS.remainingQty : s.currentStock;
      const effectiveIssued = poolS ? poolS.consumedQty : s.issuedQty;
      const effectiveWasted = poolS ? poolS.wastedQty : s.wastedQty;
      totalIssuedCost += s.totalIssuedCost;
      totalWastedCost += s.totalWastedCost;
      totalIssuedQty += effectiveIssued;
      totalWastedQty += effectiveWasted;
      if (effectiveRemaining <= Number(m.reorderLevel)) lowStockCount++;
      return {
        code: m.code,
        name: m.name,
        unit: m.unit,
        issuedQty: effectiveIssued,
        wastedQty: effectiveWasted,
        wastePct: s.wastePct,
        issuedCost: s.totalIssuedCost,
        wastedCost: s.totalWastedCost,
        boqCode: m.boqItem?.itemCode || null,
      };
    });
    const overallWastePct =
      totalIssuedQty + totalWastedQty > 0
        ? r2((totalWastedQty / (totalIssuedQty + totalWastedQty)) * 100)
        : 0;

    // 2. MANPOWER
    let totalManHours = 0;
    let totalOvertimeHours = 0;
    let totalWageCost = 0;
    const byTradeMap = new Map<string, { role: string; manHours: number; wageCost: number; headcountDays: number }>();
    for (const ml of manpowerLogs) {
      const mh = ml.workerCount * Number(ml.hoursWorked);
      const ot = ml.workerCount * Number(ml.overtimeHours);
      const wc = Number(ml.wageCost);
      totalManHours += mh;
      totalOvertimeHours += ot;
      totalWageCost += wc;
      const prev = byTradeMap.get(ml.workerRole.name) || {
        role: ml.workerRole.name,
        manHours: 0,
        wageCost: 0,
        headcountDays: 0,
      };
      prev.manHours = r2(prev.manHours + mh);
      prev.wageCost = r2(prev.wageCost + wc);
      prev.headcountDays += ml.workerCount;
      byTradeMap.set(ml.workerRole.name, prev);
    }

    // 3. MACHINE
    let fleetProdHrs = 0;
    let fleetIdleHrs = 0;
    let fleetDownHrs = 0;
    let fleetFuelLitres = 0;
    let fleetFuelCost = 0;
    let fleetOpCost = 0;
    let fleetMaintCost = 0;
    let serviceDueCount = 0;

    const fleetBreakdown = equipment.map((eq) => {
      const util = computeEquipmentUtilization(eq.logs);
      const maintCost = eq.maintenances.reduce((s, x) => s + Number(x.cost), 0);
      const sd = isServiceDue(Number(eq.currentMeterHours), Number(eq.nextServiceHours));
      if (sd.serviceDue) serviceDueCount++;
      fleetProdHrs += util.totalProductiveHours;
      fleetIdleHrs += util.totalIdleHours;
      fleetDownHrs += util.totalDowntimeHours;
      fleetFuelLitres += util.totalFuelLitres;
      fleetFuelCost += util.totalFuelCost;
      fleetOpCost += util.totalOpCost;
      fleetMaintCost += maintCost;
      return {
        assetCode: eq.assetCode,
        name: eq.name,
        utilizationPct: util.utilizationPct,
        productiveHours: util.totalProductiveHours,
        downtimeHours: util.totalDowntimeHours,
        fuelLitres: util.totalFuelLitres,
        opCost: util.totalOpCost,
        maintCost: r2(maintCost),
        serviceDue: sd.serviceDue,
      };
    });

    const fleetTotalHrs = fleetProdHrs + fleetIdleHrs + fleetDownHrs;
    const fleetUtilizationPct = fleetTotalHrs > 0 ? r2((fleetProdHrs / fleetTotalHrs) * 100) : 0;

    // 4. METHOD
    const cycles = workEntries.map((w) => w.cycleMinutes).filter((c): c is number => c !== null && c > 0);
    const avgCycleMinutes =
      cycles.length > 0 ? r2(cycles.reduce((a, b) => a + b, 0) / cycles.length) : 0;
    const totalWorkUnitsExecuted = r2(
      measurements
        .filter((m) => m.status !== MeasurementStatus.DRAFT)
        .reduce((s, m) => s + Number(m.quantity), 0)
    );
    const verifiedCount = measurements.filter((m) => m.status !== MeasurementStatus.DRAFT).length;
    const measurementVerificationRate =
      measurements.length > 0 ? r2((verifiedCount / measurements.length) * 100) : 0;
    const billRejectionRate =
      raBills.length > 0 ? r2((approvals.length / raBills.length) * 100) : 0;
    const manHoursPerUnit =
      totalWorkUnitsExecuted > 0 ? r2(totalManHours / totalWorkUnitsExecuted) : 0;

    res.json({
      success: true,
      data: {
        material: {
          totalIssuedCost: r2(totalIssuedCost),
          totalWastedCost: r2(totalWastedCost),
          overallWastePct,
          lowStockCount,
          items: materialItems,
        },
        manpower: {
          totalManHours: r2(totalManHours),
          totalOvertimeHours: r2(totalOvertimeHours),
          totalWageCost: r2(totalWageCost),
          manHoursPerUnit,
          byTrade: Array.from(byTradeMap.values()),
        },
        machine: {
          equipmentCount: equipment.length,
          fleetUtilizationPct,
          productiveHours: r2(fleetProdHrs),
          idleHours: r2(fleetIdleHrs),
          downtimeHours: r2(fleetDownHrs),
          totalFuelLitres: r2(fleetFuelLitres),
          totalFuelCost: r2(fleetFuelCost),
          totalOpCost: r2(fleetOpCost),
          totalMaintCost: r2(fleetMaintCost),
          serviceDueCount,
          assets: fleetBreakdown,
        },
        method: {
          dsrCount,
          workEntriesCount: workEntries.length,
          avgCycleMinutes,
          measurementCount: measurements.length,
          measurementVerificationRate,
          raBillCount: raBills.length,
          billRejectionRate,
        },
        dataLineage: {
          material: `${materials.length} Materials via immutable MaterialStockLedger`,
          manpower: `${manpowerLogs.length} ManpowerLogs across ${byTradeMap.size} WorkerRoles`,
          machine: `${equipment.length} Equipment assets, daily EquipmentLogs & EquipmentMaintenance`,
          method: `${dsrCount} DailySiteReports, ${measurements.length} MeasurementEntries, ${raBills.length} RaBills`,
        },
      },
    });
  }
);

// GET /api/analytics/projects/:projectId/evm
router.get(
  '/projects/:projectId/evm',
  authenticate,
  authorize(PERMISSIONS.ANALYTICS_EVM_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const projectId = req.params.projectId;
    const now = new Date();

    const [
      project,
      boqItems,
      schedules,
      raBills,
      unbilledMeasurements,
      expenses,
      materialIssues,
      manpowerLogs,
      equipmentLogs,
    ] = await Promise.all([
      prisma.project.findUnique({
        where: { id: projectId },
        select: { id: true, code: true, name: true, contractValue: true, plannedBudget: true, startDate: true, endDate: true },
      }),
      prisma.boqItem.findMany({
        where: { projectId, version: { isActive: true } },
        select: { id: true, plannedAmount: true, unitRate: true, raBillItems: { select: { amtThisBill: true, raBill: { select: { stage: true } } } } },
      }),
      prisma.boqSchedule.findMany({
        where: {
          projectId,
          boqItem: { version: { isActive: true } },
        },
        orderBy: { periodStart: 'asc' },
      }),
      prisma.raBill.findMany({
        where: { projectId, stage: { not: RaBillStage.REJECTED } },
        orderBy: { billPeriodTo: 'asc' },
        select: { raCode: true, billPeriodTo: true, basicThisBill: true, grossAmount: true, paidAmount: true },
      }),
      prisma.measurementEntry.findMany({
        where: { projectId, status: MeasurementStatus.VERIFIED, raBillId: null },
        include: { boqItem: { select: { unitRate: true } } },
      }),
      prisma.projectExpense.findMany({
        where: { projectId },
        select: { amount: true, expenseDate: true },
      }),
      prisma.materialStockLedger.findMany({
        where: {
          projectId,
          isReversed: false,
          movementType: {
            in: [
              StockMovementType.SITE_ISSUE,
              StockMovementType.CONSUMPTION,
              StockMovementType.WASTE,
            ],
          },
        },
        select: { totalCost: true, occurredAt: true, referenceType: true, referenceId: true },
      }),
      prisma.manpowerLog.findMany({
        where: { projectId },
        select: { wageCost: true, logDate: true },
      }),
      prisma.equipmentLog.findMany({
        where: { projectId },
        select: { id: true, rentalOrOpCost: true, fuelCost: true, logDate: true },
      }),
    ]);

    const boqTotalAmount = boqItems.reduce((s, i) => s + Number(i.plannedAmount), 0);
    const bac = boqTotalAmount > 0 ? boqTotalAmount : Number(project?.plannedBudget || project?.contractValue || 0);

    // PV: sum BoqSchedule up to today; fallback to time-proportioned BAC if no schedule entered
    let pv = schedules
      .filter((s) => new Date(s.periodEnd) <= now)
      .reduce((sum, s) => sum + Number(s.plannedAmount), 0);

    if (schedules.length === 0 && project?.startDate && project?.endDate) {
      const start = new Date(project.startDate).getTime();
      const end = new Date(project.endDate).getTime();
      const elapsed = Math.min(1, Math.max(0, (now.getTime() - start) / Math.max(1, end - start)));
      pv = bac * elapsed;
    }

    // EV: billed non-rejected RA amounts + verified unbilled measurements at BOQ unitRate
    const billedEv = raBills.reduce((s, b) => s + Number(b.basicThisBill), 0);
    const unbilledEv = unbilledMeasurements.reduce(
      (s, m) => s + Number(m.quantity) * Number(m.boqItem.unitRate),
      0
    );
    const ev = billedEv + unbilledEv;

    // AC: sum of direct expenses + material issues/waste + manpower wages + machine op/fuel
    const expTotal = expenses.reduce((s, e) => s + Number(e.amount), 0);
    const eqFuelCostById = new Map(equipmentLogs.map((el) => [el.id, Number(el.fuelCost)]));
    const filteredMaterialIssues = materialIssues.filter(
      (m) =>
        !(
          m.referenceType === 'EQUIPMENT_FUEL' &&
          m.referenceId &&
          (eqFuelCostById.get(m.referenceId) ?? 0) > 0
        )
    );
    const matTotal = filteredMaterialIssues.reduce((s, m) => s + Math.abs(Number(m.totalCost)), 0);
    const mpTotal = manpowerLogs.reduce((s, m) => s + Number(m.wageCost), 0);
    const eqTotal = equipmentLogs.reduce((s, e) => s + Number(e.rentalOrOpCost) + Number(e.fuelCost), 0);
    const ac = expTotal + matTotal + mpTotal + eqTotal;

    const evm = computeEvmMetrics({ bac, pv, ev, ac });

    // Monthly S-Curve Timeline
    const monthBuckets = new Map<string, { pv: number; ev: number; ac: number; cashIn: number }>();
    const addMonth = (date: Date, field: 'pv' | 'ev' | 'ac' | 'cashIn', val: number) => {
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      const row = monthBuckets.get(key) || { pv: 0, ev: 0, ac: 0, cashIn: 0 };
      row[field] += val;
      monthBuckets.set(key, row);
    };

    for (const s of schedules) addMonth(new Date(s.periodEnd), 'pv', Number(s.plannedAmount));
    for (const b of raBills) {
      addMonth(new Date(b.billPeriodTo), 'ev', Number(b.basicThisBill));
      addMonth(new Date(b.billPeriodTo), 'cashIn', Number(b.paidAmount));
    }
    for (const e of expenses) addMonth(new Date(e.expenseDate), 'ac', Number(e.amount));
    for (const m of filteredMaterialIssues) addMonth(new Date(m.occurredAt), 'ac', Math.abs(Number(m.totalCost)));
    for (const ml of manpowerLogs) addMonth(new Date(ml.logDate), 'ac', Number(ml.wageCost));
    for (const el of equipmentLogs) addMonth(new Date(el.logDate), 'ac', Number(el.rentalOrOpCost) + Number(el.fuelCost));

    const sortedMonths = Array.from(monthBuckets.keys()).sort();
    let cumPv = 0;
    let cumEv = 0;
    let cumAc = 0;
    let cumCash = 0;
    const sCurve = sortedMonths.map((month) => {
      const b = monthBuckets.get(month)!;
      cumPv += b.pv;
      cumEv += b.ev;
      cumAc += b.ac;
      cumCash += b.cashIn;
      return {
        month,
        pvCumulative: r2(cumPv),
        evCumulative: r2(cumEv),
        acCumulative: r2(cumAc),
        cashInCumulative: r2(cumCash),
      };
    });

    res.json({
      success: true,
      data: {
        evm,
        sCurve,
        costBreakdown: {
          directExpenses: r2(expTotal),
          materialIssuesAndWaste: r2(matTotal),
          manpowerWages: r2(mpTotal),
          equipmentAndFuel: r2(eqTotal),
        },
        lineage: {
          bacSource: `${boqItems.length} active BoqItems (fallback Project.plannedBudget)`,
          pvSource: schedules.length > 0 ? `${schedules.length} BoqSchedule periods` : 'Pro-rated project dates',
          evSource: `${raBills.length} RA Bills + ${unbilledMeasurements.length} unbilled VERIFIED Measurements`,
          acSource: 'Expenses + Material Ledger Issues + Manpower Wages + Fleet Op & Fuel',
        },
      },
    });
  }
);

export default router;
