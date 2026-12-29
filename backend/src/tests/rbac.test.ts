import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { UserRole } from '@prisma/client';
import { env } from '../config/env';
import { ALL_PERMISSIONS, hasDefaultPermission, PERMISSIONS } from '../modules/auth/permissions';

// Mock prisma for fast deterministic RBAC & HTTP security testing without an external PG daemon
const mockFindUniqueUser = vi.fn();
const mockFindUniqueRolePerm = vi.fn();
const mockFindUniqueProject = vi.fn();
const mockFindUniqueMember = vi.fn();
const mockFindFirstInvestment = vi.fn();
const mockAuditCreate = vi.fn();
const mockFindManyProjects = vi.fn();
const mockFindManyUsers = vi.fn();

vi.mock('../config/prisma', () => ({
  prisma: {
    user: { findUnique: mockFindUniqueUser, findMany: mockFindManyUsers },
    rolePermission: { findUnique: mockFindUniqueRolePerm, upsert: vi.fn() },
    project: { findUnique: mockFindUniqueProject, findMany: mockFindManyProjects },
    projectMember: { findUnique: mockFindUniqueMember, findMany: vi.fn().mockResolvedValue([]) },
    investment: { findFirst: mockFindFirstInvestment },
    auditLog: { create: mockAuditCreate },
    $connect: vi.fn(),
  },
}));

const { createApp } = await import('../app');
const app = createApp();

function makeToken(userId: string, role: UserRole) {
  return jwt.sign({ sub: userId, role, orgId: '10000000-0000-0000-0000-000000000001' }, env.JWT_SECRET, {
    expiresIn: '15m',
  });
}

describe('RBAC Permission Matrix & Server-Side Enforcement', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFindUniqueRolePerm.mockResolvedValue(null); // use default matrix unless overridden
    mockAuditCreate.mockResolvedValue({});
  });

  it('gives ADMIN every permission in the system', () => {
    for (const perm of ALL_PERMISSIONS) {
      expect(hasDefaultPermission(UserRole.ADMIN, perm)).toBe(true);
    }
  });

  it('restricts SITE_ENGINEER from user management, project creation, and RA bill generation/approval', () => {
    expect(hasDefaultPermission(UserRole.SITE_ENGINEER, PERMISSIONS.DSR_WRITE)).toBe(true);
    expect(hasDefaultPermission(UserRole.SITE_ENGINEER, PERMISSIONS.MEASUREMENT_WRITE)).toBe(true);
    expect(hasDefaultPermission(UserRole.SITE_ENGINEER, PERMISSIONS.ADMIN_USERS_MANAGE)).toBe(false);
    expect(hasDefaultPermission(UserRole.SITE_ENGINEER, PERMISSIONS.PROJECT_CREATE)).toBe(false);
    expect(hasDefaultPermission(UserRole.SITE_ENGINEER, PERMISSIONS.RA_BILL_CREATE)).toBe(false);
    expect(hasDefaultPermission(UserRole.SITE_ENGINEER, PERMISSIONS.RA_BILL_PM_APPROVE)).toBe(false);
    expect(hasDefaultPermission(UserRole.SITE_ENGINEER, PERMISSIONS.RA_BILL_FINANCE_APPROVE)).toBe(false);
  });

  it('restricts INVESTOR to read-only project progress dashboards with zero operational logs or approvals', () => {
    expect(hasDefaultPermission(UserRole.INVESTOR, PERMISSIONS.PROJECT_READ)).toBe(true);
    expect(hasDefaultPermission(UserRole.INVESTOR, PERMISSIONS.ANALYTICS_EVM_READ)).toBe(true);
    expect(hasDefaultPermission(UserRole.INVESTOR, PERMISSIONS.RA_BILL_COMMENT)).toBe(true);
    expect(hasDefaultPermission(UserRole.INVESTOR, PERMISSIONS.RA_BILL_FINANCE_APPROVE)).toBe(false);
    expect(hasDefaultPermission(UserRole.INVESTOR, PERMISSIONS.INVENTORY_READ)).toBe(false);
    expect(hasDefaultPermission(UserRole.INVESTOR, PERMISSIONS.DSR_READ)).toBe(false);
    expect(hasDefaultPermission(UserRole.INVESTOR, PERMISSIONS.DSR_WRITE)).toBe(false);
    expect(hasDefaultPermission(UserRole.INVESTOR, PERMISSIONS.MEASUREMENT_WRITE)).toBe(false);
    expect(hasDefaultPermission(UserRole.INVESTOR, PERMISSIONS.BOQ_WRITE)).toBe(false);
    expect(hasDefaultPermission(UserRole.INVESTOR, PERMISSIONS.PROJECT_CREATE)).toBe(false);
  });

  it('grants STOREKEEPER company pool & maintenance control while blocking budgets, billing, and investor dashboards', () => {
    expect(hasDefaultPermission(UserRole.STOREKEEPER, PERMISSIONS.POOL_READ)).toBe(true);
    expect(hasDefaultPermission(UserRole.STOREKEEPER, PERMISSIONS.POOL_MANAGE)).toBe(true);
    expect(hasDefaultPermission(UserRole.STOREKEEPER, PERMISSIONS.POOL_ALLOCATE)).toBe(true);
    expect(hasDefaultPermission(UserRole.STOREKEEPER, PERMISSIONS.FLEET_MANAGE)).toBe(true);
    expect(hasDefaultPermission(UserRole.STOREKEEPER, PERMISSIONS.INVENTORY_REVERSE)).toBe(true);
    expect(hasDefaultPermission(UserRole.STOREKEEPER, PERMISSIONS.BILLING_CONFIG_MANAGE)).toBe(false);
    expect(hasDefaultPermission(UserRole.STOREKEEPER, PERMISSIONS.RA_BILL_READ)).toBe(false);
    expect(hasDefaultPermission(UserRole.STOREKEEPER, PERMISSIONS.ANALYTICS_EVM_READ)).toBe(false);
    expect(hasDefaultPermission(UserRole.STOREKEEPER, PERMISSIONS.PROJECT_CREATE)).toBe(false);
  });

  it('grants FINANCIER billing/tax settings & financial approval while blocking physical stock & measurements', () => {
    expect(hasDefaultPermission(UserRole.FINANCIER, PERMISSIONS.BILLING_CONFIG_MANAGE)).toBe(true);
    expect(hasDefaultPermission(UserRole.FINANCIER, PERMISSIONS.RA_BILL_FINANCE_APPROVE)).toBe(true);
    expect(hasDefaultPermission(UserRole.FINANCIER, PERMISSIONS.EXPENSE_WRITE)).toBe(true);
    expect(hasDefaultPermission(UserRole.FINANCIER, PERMISSIONS.INVENTORY_READ)).toBe(false);
    expect(hasDefaultPermission(UserRole.FINANCIER, PERMISSIONS.INVENTORY_GRN_ISSUE)).toBe(false);
    expect(hasDefaultPermission(UserRole.FINANCIER, PERMISSIONS.MEASUREMENT_READ)).toBe(false);
    expect(hasDefaultPermission(UserRole.FINANCIER, PERMISSIONS.POOL_ALLOCATE)).toBe(false);
  });

  it('removes PROJECT_CREATE and global pool allocation from PROJECT_MANAGER', () => {
    expect(hasDefaultPermission(UserRole.PROJECT_MANAGER, PERMISSIONS.PROJECT_CREATE)).toBe(false);
    expect(hasDefaultPermission(UserRole.PROJECT_MANAGER, PERMISSIONS.POOL_ALLOCATE)).toBe(false);
    expect(hasDefaultPermission(UserRole.PROJECT_MANAGER, PERMISSIONS.BOQ_WRITE)).toBe(true);
  });

  it('denies unauthenticated requests (deny-by-default)', async () => {
    const res = await request(app).get('/api/projects');
    expect(res.status).toBe(401);
  });

  it('blocks SITE_ENGINEER from creating users and records a DENIED audit log', async () => {
    mockFindUniqueUser.mockResolvedValue({
      id: 'eng-1',
      email: 'eng@billxv3.com',
      name: 'Site Eng',
      role: UserRole.SITE_ENGINEER,
      organizationId: 'org-1',
      preferredLanguage: 'ta',
      isActive: true,
    });

    const token = makeToken('eng-1', UserRole.SITE_ENGINEER);
    const res = await request(app)
      .post('/api/auth/users')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'New User', email: 'x@billxv3.com', password: 'Password@123', role: 'ADMIN', organizationId: '10000000-0000-0000-0000-000000000001' });

    expect(res.status).toBe(403);
    expect(mockAuditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: `PERMISSION_DENIED:${PERMISSIONS.ADMIN_USERS_MANAGE}`,
          status: 'DENIED',
        }),
      })
    );
  });

  it('blocks INVESTOR from submitting Daily Site Reports (403)', async () => {
    mockFindUniqueUser.mockResolvedValue({
      id: 'inv-1',
      email: 'inv@billxv3.com',
      name: 'Investor',
      role: UserRole.INVESTOR,
      organizationId: 'org-2',
      preferredLanguage: 'en',
      isActive: true,
    });

    const token = makeToken('inv-1', UserRole.INVESTOR);
    const res = await request(app)
      .post('/api/site-reports/projects/30000000-0000-0000-0000-000000000001')
      .set('Authorization', `Bearer ${token}`)
      .send({ reportDate: '2026-12-15', workEntries: [] });

    expect(res.status).toBe(403);
  });

  it('enforces project scoping — unassigned PROJECT_MANAGER cannot read another project (403)', async () => {
    mockFindUniqueUser.mockResolvedValue({
      id: 'pm-1',
      email: 'pm@billxv3.com',
      name: 'PM',
      role: UserRole.PROJECT_MANAGER,
      organizationId: 'org-1',
      preferredLanguage: 'en',
      isActive: true,
    });
    mockFindUniqueProject.mockResolvedValue({ id: 'proj-other' });
    mockFindUniqueMember.mockResolvedValue(null); // NOT a member of proj-other

    const token = makeToken('pm-1', UserRole.PROJECT_MANAGER);
    const res = await request(app)
      .get('/api/projects/proj-other')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);
    expect(mockAuditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'PROJECT_SCOPE_DENIED',
          projectId: 'proj-other',
          status: 'DENIED',
        }),
      })
    );
  });

  it('honors Admin DB RolePermission override to dynamically restrict a role', async () => {
    mockFindUniqueUser.mockResolvedValue({
      id: 'pm-1',
      email: 'pm@billxv3.com',
      name: 'PM',
      role: UserRole.PROJECT_MANAGER,
      organizationId: 'org-1',
      preferredLanguage: 'en',
      isActive: true,
    });
    mockFindUniqueRolePerm.mockResolvedValue({ allowed: false }); // Admin revoked PROJECT_CREATE from PM

    const token = makeToken('pm-1', UserRole.PROJECT_MANAGER);
    const res = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${token}`)
      .send({ code: 'P-999', name: 'Blocked Project', contractValue: 100000, plannedProfit: 10000 });

    expect(res.status).toBe(403);
  });

  it('blocks revoking core Admin governance permissions via API (400) and keeps Admin lockout immunity', async () => {
    mockFindUniqueUser.mockResolvedValue({
      id: 'adm-1',
      email: 'admin@billxv3.com',
      name: 'System Admin',
      role: UserRole.ADMIN,
      organizationId: 'org-1',
      preferredLanguage: 'en',
      isActive: true,
    });
    mockFindUniqueRolePerm.mockResolvedValue({ allowed: false });

    const token = makeToken('adm-1', UserRole.ADMIN);

    const denyLockoutRes = await request(app)
      .put('/api/auth/permissions')
      .set('Authorization', `Bearer ${token}`)
      .send({ role: 'ADMIN', permission: PERMISSIONS.ADMIN_USERS_MANAGE, allowed: false });
    expect(denyLockoutRes.status).toBe(400);

    mockFindManyUsers.mockResolvedValueOnce([]);
    const listRes = await request(app)
      .get('/api/auth/users')
      .set('Authorization', `Bearer ${token}`);
    expect(listRes.status).toBe(200);
  });

  it('includes OWASP Helmet security headers on responses', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
  });
});
