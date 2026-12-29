import { NextFunction, Request, Response } from 'express';
import { AuditStatus, UserRole } from '@prisma/client';
import { prisma } from '../config/prisma';
import {
  Permission,
  PROTECTED_ADMIN_PERMISSIONS,
  hasDefaultPermission,
} from '../modules/auth/permissions';
import { recordAuditLog } from './audit';

export async function checkRolePermission(role: UserRole, permission: Permission): Promise<boolean> {
  if (role === UserRole.ADMIN && PROTECTED_ADMIN_PERMISSIONS.has(permission)) {
    return true;
  }
  // Check explicit DB override first; fall back to code-defined matrix (deny-by-default)
  const override = await prisma.rolePermission.findUnique({
    where: { role_permission: { role, permission } },
    select: { allowed: true },
  });
  if (override !== null) {
    return override.allowed;
  }
  return hasDefaultPermission(role, permission);
}

export async function ensurePermission(
  req: Request,
  res: Response,
  permission: Permission
): Promise<boolean> {
  if (!req.auth) {
    res.status(401).json({ success: false, error: 'Unauthenticated' });
    return false;
  }

  const allowed = await checkRolePermission(req.auth.role, permission);
  if (!allowed) {
    const projectIdParam = Array.isArray(req.params.projectId)
      ? req.params.projectId[0]
      : req.params.projectId;
    await recordAuditLog({
      actorId: req.auth.userId,
      actorRole: req.auth.role,
      action: `PERMISSION_DENIED:${permission}`,
      resourceType: 'AUTHZ',
      projectId: projectIdParam || null,
      status: AuditStatus.DENIED,
      req,
      metadata: { path: req.originalUrl, method: req.method },
    });
    res.status(403).json({
      success: false,
      error: `Forbidden: missing permission '${permission}'`,
    });
    return false;
  }

  return true;
}

export function authorize(permission: Permission) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const ok = await ensurePermission(req, res, permission);
    if (ok) next();
  };
}

export async function ensureAnyPermission(
  req: Request,
  res: Response,
  permissions: Permission[]
): Promise<boolean> {
  if (!req.auth) {
    res.status(401).json({ success: false, error: 'Unauthenticated' });
    return false;
  }
  for (const perm of permissions) {
    if (await checkRolePermission(req.auth.role, perm)) {
      return true;
    }
  }
  const primaryPerm = permissions[0];
  const projectIdParam = Array.isArray(req.params.projectId)
    ? req.params.projectId[0]
    : req.params.projectId;
  await recordAuditLog({
    actorId: req.auth.userId,
    actorRole: req.auth.role,
    action: `PERMISSION_DENIED:${primaryPerm}`,
    resourceType: 'AUTHZ',
    projectId: projectIdParam || null,
    status: AuditStatus.DENIED,
    req,
    metadata: { path: req.originalUrl, method: req.method, requiredAnyOf: permissions },
  });
  res.status(403).json({
    success: false,
    error: `Forbidden: missing permission '${primaryPerm}'`,
  });
  return false;
}

export function authorizeAny(...permissions: Permission[]) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const ok = await ensureAnyPermission(req, res, permissions);
    if (ok) next();
  };
}

export async function userHasProjectAccess(
  userId: string,
  role: UserRole,
  projectId: string
): Promise<boolean> {
  if (role === UserRole.ADMIN || role === UserRole.STOREKEEPER || role === UserRole.FINANCIER) {
    return true;
  }

  const membership = await prisma.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId } },
    select: { id: true },
  });
  if (membership) return true;

  if (role === UserRole.INVESTOR) {
    const funded = await prisma.investment.findFirst({
      where: {
        projectId,
        investor: { userId },
      },
      select: { id: true },
    });
    if (funded) return true;
  }

  return false;
}

export function requireProjectScope(paramKey = 'projectId') {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (!req.auth) {
      res.status(401).json({ success: false, error: 'Unauthenticated' });
      return;
    }

    const rawParam = req.params[paramKey];
    const projectId = Array.isArray(rawParam) ? rawParam[0] : rawParam;
    if (!projectId) {
      res.status(400).json({ success: false, error: `Missing project identifier (${paramKey})` });
      return;
    }

    const exists = await prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true },
    });
    if (!exists) {
      res.status(404).json({ success: false, error: 'Project not found' });
      return;
    }

    const allowed = await userHasProjectAccess(req.auth.userId, req.auth.role, projectId);
    if (!allowed) {
      await recordAuditLog({
        actorId: req.auth.userId,
        actorRole: req.auth.role,
        action: 'PROJECT_SCOPE_DENIED',
        resourceType: 'Project',
        resourceId: projectId,
        projectId,
        status: AuditStatus.DENIED,
        req,
        metadata: { path: req.originalUrl, method: req.method },
      });
      res.status(403).json({
        success: false,
        error: 'Forbidden: you are not assigned to this project',
      });
      return;
    }

    next();
  };
}
