import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { StockMovementType } from '@prisma/client';
import {
  computeStockSummary,
  determineGrnQualityStatus,
  normalizeLedgerDelta,
} from '../modules/inventory/inventoryLedger';
import {
  computeEquipmentUtilization,
  isServiceDue,
} from '../modules/fleet/fleetMetrics';
import { env } from '../config/env';

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    user: { findUnique: vi.fn() },
    rolePermission: { findUnique: vi.fn() },
    project: { findUnique: vi.fn() },
    projectMember: { findUnique: vi.fn() },
    investment: { findFirst: vi.fn() },
    auditLog: { create: vi.fn() },
    vendor: { findMany: vi.fn(), create: vi.fn() },
    material: { findMany: vi.fn(), findFirst: vi.fn() },
    materialStockLedger: { create: vi.fn(), findUnique: vi.fn() },
    equipment: { findMany: vi.fn() },
  },
}));

vi.mock('../config/prisma', () => ({ prisma: prismaMock }));

import { createApp } from '../app';

function makeToken(userId: string, role = 'SITE_ENGINEER') {
  return jwt.sign({ sub: userId, role, orgId: 'org-1' }, env.JWT_SECRET, { expiresIn: '1h' });
}

describe('Phase 2 Inventory Ledger, Fleet Metrics & API RBAC', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.rolePermission.findUnique.mockResolvedValue(null);
    prismaMock.project.findUnique.mockResolvedValue({ id: '11111111-1111-1111-1111-111111111111' });
    prismaMock.investment.findFirst.mockResolvedValue(null);
    prismaMock.auditLog.create.mockResolvedValue({});
  });

  it('computes stock balance, avg unit rate, and waste % accurately from immutable ledger', () => {
    const entries = [
      {
        movementType: 'OPENING',
        quantityDelta: normalizeLedgerDelta(StockMovementType.OPENING, 100),
        unitRate: 400,
        totalCost: 40000,
      },
      {
        movementType: 'GRN_RECEIPT',
        quantityDelta: normalizeLedgerDelta(StockMovementType.GRN_RECEIPT, 200),
        unitRate: 430,
        totalCost: 86000,
      },
      {
        movementType: 'SITE_ISSUE',
        quantityDelta: normalizeLedgerDelta(StockMovementType.SITE_ISSUE, 180),
        unitRate: 420,
        totalCost: 75600,
      },
      {
        movementType: 'WASTE',
        quantityDelta: normalizeLedgerDelta(StockMovementType.WASTE, 20),
        unitRate: 420,
        totalCost: 8400,
      },
      {
        movementType: 'RETURN',
        quantityDelta: normalizeLedgerDelta(StockMovementType.RETURN, 10),
        unitRate: 420,
        totalCost: 4200,
      },
      {
        movementType: 'RECONCILIATION_ADJ',
        quantityDelta: normalizeLedgerDelta(StockMovementType.RECONCILIATION_ADJ, -5),
        unitRate: 420,
        totalCost: 2100,
      },
    ];

    const summary = computeStockSummary(entries);
    // 100 + 200 - 180 - 20 + 10 - 5 = 105
    expect(summary.currentStock).toBe(105);
    expect(summary.openingQty).toBe(100);
    expect(summary.receivedQty).toBe(200);
    expect(summary.issuedQty).toBe(180);
    expect(summary.wastedQty).toBe(20);
    expect(summary.returnedQty).toBe(10);
    expect(summary.reconciledDelta).toBe(-5);
    // (40000 + 86000) / 300 = 420
    expect(summary.avgUnitRate).toBe(420);
    // Waste / (Issued + Wasted) = 20 / 200 = 10%
    expect(summary.wastePct).toBe(10);
  });

  it('validates GRN quality status transitions and rejects over-verification', () => {
    expect(determineGrnQualityStatus(100, 100, 0)).toBe('ACCEPTED');
    expect(determineGrnQualityStatus(100, 80, 20)).toBe('PARTIAL');
    expect(determineGrnQualityStatus(100, 0, 100)).toBe('REJECTED');
    expect(() => determineGrnQualityStatus(100, 90, 20)).toThrow();
  });

  it('computes fleet utilization %, downtime %, fuel, and service due alerts', () => {
    const util = computeEquipmentUtilization([
      {
        productiveHours: 6,
        idleHours: 1,
        downtimeHours: 1,
        fuelLitres: 45,
        fuelCost: 4200,
        rentalOrOpCost: 12000,
      },
      {
        productiveHours: 8,
        idleHours: 0,
        downtimeHours: 0,
        fuelLitres: 55,
        fuelCost: 5100,
        rentalOrOpCost: 16000,
      },
    ]);

    expect(util.totalProductiveHours).toBe(14);
    expect(util.totalHours).toBe(16);
    expect(util.utilizationPct).toBe(87.5);
    expect(util.downtimePct).toBe(6.25);
    expect(util.totalFuelLitres).toBe(100);
    expect(util.totalOpCost).toBe(28000);

    expect(isServiceDue(260, 250)).toEqual({
      serviceDue: true,
      serviceWarning: false,
      hoursRemaining: -10,
    });
    expect(isServiceDue(235, 250)).toEqual({
      serviceDue: false,
      serviceWarning: true,
      hoursRemaining: 15,
    });
  });

  it('enforces RBAC & project scoping on Phase 2 Inventory routes', async () => {
    const app = createApp();
    const projId = '11111111-1111-1111-1111-111111111111';

    prismaMock.user.findUnique.mockResolvedValue({
      id: 'eng-1',
      email: 'eng@billxv3.com',
      name: 'Site Eng',
      role: 'SITE_ENGINEER',
      organizationId: 'org-1',
      isActive: true,
    });

    // Site Engineer lacks INVENTORY_REQ_PO permission -> 403
    const deniedRes = await request(app)
      .post(`/api/inventory/projects/${projId}/vendors`)
      .set('Authorization', `Bearer ${makeToken('eng-1')}`)
      .send({ name: 'Sri Balaji Aggregates' });
    expect(deniedRes.status).toBe(403);

    // PM has INVENTORY_REQ_PO, but not assigned to project -> 403
    prismaMock.user.findUnique.mockResolvedValue({
      id: 'pm-1',
      email: 'pm@billxv3.com',
      name: 'PM',
      role: 'PROJECT_MANAGER',
      organizationId: 'org-1',
      isActive: true,
    });
    prismaMock.projectMember.findUnique.mockResolvedValue(null);

    const outOfScopeRes = await request(app)
      .post(`/api/inventory/projects/${projId}/vendors`)
      .set('Authorization', `Bearer ${makeToken('pm-1')}`)
      .send({ name: 'Sri Balaji Aggregates' });
    expect(outOfScopeRes.status).toBe(403);

    // Assigned PM creates vendor -> 201
    prismaMock.projectMember.findUnique.mockResolvedValue({ id: 'pmem-1' });
    prismaMock.vendor.create.mockResolvedValue({ id: 'v1', name: 'Sri Balaji Aggregates' });

    const okRes = await request(app)
      .post(`/api/inventory/projects/${projId}/vendors`)
      .set('Authorization', `Bearer ${makeToken('pm-1')}`)
      .send({ name: 'Sri Balaji Aggregates' });
    expect(okRes.status).toBe(201);
    expect(okRes.body.data.name).toBe('Sri Balaji Aggregates');
  });

  it('returns actionable schema-mismatch message when DB migration columns are missing', async () => {
    const app = createApp();
    const projId = '11111111-1111-1111-1111-111111111111';

    prismaMock.user.findUnique.mockResolvedValue({
      id: 'admin-1',
      email: 'admin@billxv3.com',
      name: 'System Admin',
      role: 'ADMIN',
      organizationId: 'org-1',
      isActive: true,
    });
    const schemaErr = Object.assign(new Error('The column `Equipment.assetType` does not exist in the current database.'), {
      code: 'P2022',
    });
    prismaMock.equipment.findMany.mockRejectedValue(schemaErr);

    const res = await request(app)
      .get(`/api/fleet/projects/${projId}/equipment`)
      .set('Authorization', `Bearer ${makeToken('admin-1', 'ADMIN')}`);

    expect(res.status).toBe(500);
    expect(res.body.error).toContain('Database schema is out of date');
  });
});
