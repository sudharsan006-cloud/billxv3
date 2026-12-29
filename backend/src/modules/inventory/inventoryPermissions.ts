import { UserRole } from '@prisma/client';
import { checkRolePermission } from '../../middleware/rbac';
import { PERMISSIONS } from '../auth/permissions';

export async function canViewInventoryValuation(role: UserRole): Promise<boolean> {
  if (role === UserRole.ADMIN) return true;
  return checkRolePermission(role, PERMISSIONS.INVENTORY_VALUATION_READ);
}

export function isStorekeeperFinancialRedacted(role: UserRole, canViewValuation: boolean): boolean {
  return role === UserRole.STOREKEEPER && !canViewValuation;
}
