import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { z } from 'zod';
import { AuditStatus, OrgType, UserRole } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { env } from '../../config/env';
import { authenticate } from '../../middleware/authenticate';
import { authorize, checkRolePermission } from '../../middleware/rbac';
import { recordAuditLog } from '../../middleware/audit';
import { validate } from '../../middleware/validate';
import { authRateLimiter, verifyCsrfDoubleSubmit } from '../../middleware/security';
import {
  ALL_PERMISSIONS,
  Permission,
  PERMISSIONS,
  PROTECTED_ADMIN_PERMISSIONS,
} from './permissions';

const router = Router();

const loginSchema = z.object({
  email: z.string().email().max(160),
  password: z.string().min(1).max(200),
});

const createUserSchema = z.object({
  name: z.string().min(2).max(120),
  email: z.string().email().max(160),
  password: z.string().min(8).max(200),
  role: z.nativeEnum(UserRole),
  organizationId: z.string().uuid(),
  preferredLanguage: z.enum(['en', 'ta']).default('en'),
});

const updateUserSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  role: z.nativeEnum(UserRole).optional(),
  organizationId: z.string().uuid().optional(),
  isActive: z.boolean().optional(),
  preferredLanguage: z.enum(['en', 'ta']).optional(),
});

const updatePermissionSchema = z.object({
  role: z.nativeEnum(UserRole),
  permission: z.enum(ALL_PERMISSIONS as [Permission, ...Permission[]]),
  allowed: z.boolean(),
});

const createOrgSchema = z.object({
  name: z.string().min(2).max(200),
  orgType: z.nativeEnum(OrgType),
  panNumber: z.string().max(20).optional().nullable(),
  gstNumber: z.string().max(20).optional().nullable(),
  address: z.string().max(500).optional().nullable(),
  contactPerson: z.string().max(150).optional().nullable(),
  contactPhone: z.string().max(20).optional().nullable(),
  contactEmail: z.string().email().max(150).optional().nullable().or(z.literal('')),
});

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function signAccessToken(user: { id: string; role: UserRole; organizationId: string }): string {
  return jwt.sign({ sub: user.id, role: user.role, orgId: user.organizationId }, env.JWT_SECRET, {
    expiresIn: '30m',
  });
}

function getAuthCookieOptions(httpOnly: boolean, expires?: Date) {
  const sameSite = env.COOKIE_SAME_SITE;
  return {
    httpOnly,
    sameSite,
    secure: env.NODE_ENV === 'production' || sameSite === 'none',
    path: '/api/auth',
    ...(expires ? { expires } : {}),
  };
}

async function getEffectivePermissions(role: UserRole): Promise<string[]> {
  const results: string[] = [];
  for (const perm of ALL_PERMISSIONS) {
    if (await checkRolePermission(role, perm)) {
      results.push(perm);
    }
  }
  return results;
}

// POST /api/auth/login
router.post('/login', authRateLimiter, validate({ body: loginSchema }), async (req, res) => {
  const { email, password } = req.body;
  const user = await prisma.user.findUnique({
    where: { email: email.toLowerCase().trim() },
    include: { organization: true },
  });

  if (!user || !user.isActive) {
    await recordAuditLog({
      action: 'AUTH_LOGIN_FAILED',
      resourceType: 'User',
      status: AuditStatus.FAILURE,
      req,
      metadata: { email },
    });
    res.status(401).json({ success: false, error: 'Invalid credentials' });
    return;
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    await recordAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: 'AUTH_LOGIN_FAILED',
      resourceType: 'User',
      resourceId: user.id,
      status: AuditStatus.FAILURE,
      req,
    });
    res.status(401).json({ success: false, error: 'Invalid credentials' });
    return;
  }

  const accessToken = signAccessToken(user);
  const rawRefresh = crypto.randomBytes(40).toString('hex');
  const csrfToken = crypto.randomBytes(24).toString('hex');
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    }),
    prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(rawRefresh),
        expiresAt,
      },
    }),
  ]);

  await recordAuditLog({
    actorId: user.id,
    actorRole: user.role,
    action: 'AUTH_LOGIN_SUCCESS',
    resourceType: 'User',
    resourceId: user.id,
    status: AuditStatus.SUCCESS,
    req,
  });

  const permissions = await getEffectivePermissions(user.role);

  res.cookie('billx_refresh', rawRefresh, getAuthCookieOptions(true, expiresAt));
  res.cookie('billx_csrf', csrfToken, getAuthCookieOptions(false, expiresAt));

  res.json({
    success: true,
    accessToken,
    csrfToken,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      preferredLanguage: user.preferredLanguage,
      organizationId: user.organizationId,
      organizationName: user.organization.name,
      permissions,
    },
  });
});

// POST /api/auth/refresh
router.post('/refresh', authRateLimiter, verifyCsrfDoubleSubmit, async (req, res) => {
  const rawRefresh = req.cookies?.billx_refresh || req.body?.refreshToken;
  if (!rawRefresh || typeof rawRefresh !== 'string') {
    res.status(401).json({ success: false, error: 'Missing refresh token' });
    return;
  }

  const tokenRecord = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashToken(rawRefresh) },
    include: { user: { include: { organization: true } } },
  });

  if (
    !tokenRecord ||
    tokenRecord.revokedAt ||
    tokenRecord.expiresAt < new Date() ||
    !tokenRecord.user.isActive
  ) {
    res.status(401).json({ success: false, error: 'Refresh token invalid or expired' });
    return;
  }

  const newRawRefresh = crypto.randomBytes(40).toString('hex');
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  await prisma.$transaction([
    prisma.refreshToken.update({
      where: { id: tokenRecord.id },
      data: { revokedAt: new Date() },
    }),
    prisma.refreshToken.create({
      data: {
        userId: tokenRecord.userId,
        tokenHash: hashToken(newRawRefresh),
        expiresAt,
      },
    }),
  ]);

  const accessToken = signAccessToken(tokenRecord.user);
  res.cookie('billx_refresh', newRawRefresh, getAuthCookieOptions(true, expiresAt));

  res.json({ success: true, accessToken });
});

// POST /api/auth/logout
router.post('/logout', verifyCsrfDoubleSubmit, async (req, res) => {
  const rawRefresh = req.cookies?.billx_refresh;
  if (rawRefresh && typeof rawRefresh === 'string') {
    await prisma.refreshToken.updateMany({
      where: { tokenHash: hashToken(rawRefresh), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
  res.clearCookie('billx_refresh', getAuthCookieOptions(true));
  res.clearCookie('billx_csrf', getAuthCookieOptions(false));
  res.json({ success: true });
});

// GET /api/auth/me
router.get('/me', authenticate, async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.auth!.userId },
    include: {
      organization: true,
      projectMembers: { select: { projectId: true, roleInProject: true } },
    },
  });
  if (!user) {
    res.status(404).json({ success: false, error: 'User not found' });
    return;
  }
  const permissions = await getEffectivePermissions(user.role);
  res.json({
    success: true,
    data: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      preferredLanguage: user.preferredLanguage,
      organizationId: user.organizationId,
      organizationName: user.organization.name,
      permissions,
      projectMemberships: user.projectMembers,
    },
  });
});

// PATCH /api/auth/me/preferences
router.patch(
  '/me/preferences',
  authenticate,
  validate({ body: z.object({ preferredLanguage: z.enum(['en', 'ta']) }) }),
  async (req, res) => {
    const updated = await prisma.user.update({
      where: { id: req.auth!.userId },
      data: { preferredLanguage: req.body.preferredLanguage },
      select: { id: true, preferredLanguage: true },
    });
    res.json({ success: true, data: updated });
  }
);

// GET /api/auth/users (Admin only)
router.get(
  '/users',
  authenticate,
  authorize(PERMISSIONS.ADMIN_USERS_MANAGE),
  async (_req, res) => {
    const users = await prisma.user.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        preferredLanguage: true,
        isActive: true,
        lastLoginAt: true,
        createdAt: true,
        organization: { select: { id: true, name: true, orgType: true } },
        projectMembers: {
          select: { project: { select: { id: true, code: true, name: true } } },
        },
      },
    });
    res.json({ success: true, data: users });
  }
);

// POST /api/auth/users (Admin only)
router.post(
  '/users',
  authenticate,
  authorize(PERMISSIONS.ADMIN_USERS_MANAGE),
  validate({ body: createUserSchema }),
  async (req, res) => {
    const existing = await prisma.user.findUnique({
      where: { email: req.body.email.toLowerCase().trim() },
    });
    if (existing) {
      res.status(409).json({ success: false, error: 'Email already exists' });
      return;
    }

    const passwordHash = await bcrypt.hash(req.body.password, 12);
    const created = await prisma.user.create({
      data: {
        name: req.body.name,
        email: req.body.email.toLowerCase().trim(),
        passwordHash,
        role: req.body.role,
        organizationId: req.body.organizationId,
        preferredLanguage: req.body.preferredLanguage,
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        organizationId: true,
        preferredLanguage: true,
        isActive: true,
      },
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'USER_CREATED',
      resourceType: 'User',
      resourceId: created.id,
      afterState: created,
      req,
    });

    res.status(201).json({ success: true, data: created });
  }
);

// PATCH /api/auth/users/:userId (Admin only)
router.patch(
  '/users/:userId',
  authenticate,
  authorize(PERMISSIONS.ADMIN_USERS_MANAGE),
  validate({
    params: z.object({ userId: z.string().uuid() }),
    body: updateUserSchema,
  }),
  async (req, res) => {
    const before = await prisma.user.findUnique({
      where: { id: req.params.userId },
      select: { id: true, name: true, role: true, organizationId: true, isActive: true, preferredLanguage: true },
    });
    if (!before) {
      res.status(404).json({ success: false, error: 'User not found' });
      return;
    }

    const updated = await prisma.user.update({
      where: { id: req.params.userId },
      data: req.body,
      select: { id: true, name: true, email: true, role: true, organizationId: true, isActive: true, preferredLanguage: true },
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: before.role !== updated.role ? 'USER_ROLE_CHANGED' : 'USER_UPDATED',
      resourceType: 'User',
      resourceId: updated.id,
      beforeState: before,
      afterState: updated,
      req,
    });

    res.json({ success: true, data: updated });
  }
);

// GET /api/auth/permissions (Admin only)
router.get(
  '/permissions',
  authenticate,
  authorize(PERMISSIONS.ADMIN_ROLES_MANAGE),
  async (_req, res) => {
    const matrix: Record<string, Record<string, boolean>> = {};
    for (const role of Object.values(UserRole)) {
      matrix[role] = {};
      for (const perm of ALL_PERMISSIONS) {
        matrix[role][perm] = await checkRolePermission(role, perm);
      }
    }
    res.json({ success: true, data: { permissions: ALL_PERMISSIONS, matrix } });
  }
);

// PUT /api/auth/permissions (Admin only)
router.put(
  '/permissions',
  authenticate,
  authorize(PERMISSIONS.ADMIN_ROLES_MANAGE),
  validate({ body: updatePermissionSchema }),
  async (req, res) => {
    const { role, permission, allowed } = req.body;
    if (
      role === UserRole.ADMIN &&
      !allowed &&
      PROTECTED_ADMIN_PERMISSIONS.has(permission as Permission)
    ) {
      res.status(400).json({
        success: false,
        error: `Cannot revoke core Admin permission '${permission}' to prevent Admin lockout.`,
      });
      return;
    }

    const saved = await prisma.rolePermission.upsert({
      where: { role_permission: { role, permission } },
      update: { allowed },
      create: { role, permission, allowed },
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'PERMISSION_MATRIX_UPDATED',
      resourceType: 'RolePermission',
      resourceId: saved.id,
      afterState: saved,
      req,
    });

    res.json({ success: true, data: saved });
  }
);

// GET /api/auth/organizations
router.get('/organizations', authenticate, async (_req, res) => {
  const orgs = await prisma.organization.findMany({
    where: { isActive: true },
    orderBy: { name: 'asc' },
  });
  res.json({ success: true, data: orgs });
});

// POST /api/auth/organizations (Admin only)
router.post(
  '/organizations',
  authenticate,
  authorize(PERMISSIONS.ADMIN_ORGS_MANAGE),
  validate({ body: createOrgSchema }),
  async (req, res) => {
    const org = await prisma.organization.create({
      data: {
        name: req.body.name,
        orgType: req.body.orgType,
        panNumber: req.body.panNumber || null,
        gstNumber: req.body.gstNumber || null,
        address: req.body.address || null,
        contactPerson: req.body.contactPerson || null,
        contactPhone: req.body.contactPhone || null,
        contactEmail: req.body.contactEmail || null,
      },
    });
    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'ORGANIZATION_CREATED',
      resourceType: 'Organization',
      resourceId: org.id,
      afterState: org,
      req,
    });
    res.status(201).json({ success: true, data: org });
  }
);

export default router;
