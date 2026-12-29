import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UserPlus, Shield } from 'lucide-react';
import { api } from '../../api/client';
import { useAuth, UserRole } from '../../context/AuthContext';
import { FormAlert, StatusBadge } from '../../components/StatusBadge';

interface AdminUserRow {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  organization: { id: string; name: string };
}

interface AuditRow {
  id: string;
  action: string;
  resourceType: string;
  status: 'SUCCESS' | 'DENIED' | 'FAILURE';
  createdAt: string;
  actor?: { name: string; role: string };
  project?: { code: string };
}

const PROTECTED_ADMIN_PERMS = new Set([
  'admin:users:manage',
  'admin:roles:manage',
  'admin:orgs:manage',
]);

export function AdminPage() {
  const { t } = useTranslation();
  const { can } = useAuth();

  const [tab, setTab] = useState<'users' | 'matrix' | 'audit'>('users');
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [orgs, setOrgs] = useState<Array<{ id: string; name: string }>>([]);
  const [matrixData, setMatrixData] = useState<{
    permissions: string[];
    matrix: Record<string, Record<string, boolean>>;
  } | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditRow[]>([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [newUser, setNewUser] = useState({
    name: '',
    email: '',
    password: '',
    role: 'SITE_ENGINEER' as UserRole,
    organizationId: '',
  });

  const loadAll = async () => {
    const tasks: Array<Promise<void>> = [];

    if (can('admin:users:manage')) {
      tasks.push(
        Promise.allSettled([api.get('/auth/users'), api.get('/auth/organizations')]).then(
          ([uRes, oRes]) => {
            if (uRes.status === 'fulfilled') {
              setUsers(uRes.value.data?.data || []);
            } else {
              const msg = (uRes.reason as { response?: { data?: { error?: string } } })?.response?.data?.error;
              if (msg) setError(msg);
            }
            if (oRes.status === 'fulfilled') {
              const orgList = oRes.value.data?.data || [];
              setOrgs(orgList);
              setNewUser((f) =>
                !f.organizationId && orgList.length > 0 ? { ...f, organizationId: orgList[0].id } : f
              );
            }
          }
        )
      );
    }

    if (can('admin:roles:manage')) {
      tasks.push(
        api
          .get('/auth/permissions')
          .then((mRes) => setMatrixData(mRes.data?.data || null))
          .catch((err: unknown) => {
            const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
            if (msg) setError(msg);
          })
      );
    }

    if (can('audit:read')) {
      tasks.push(
        api
          .get('/audit')
          .then((aRes) => setAuditLogs(aRes.data?.data || []))
          .catch(() => {})
      );
    }

    await Promise.all(tasks);
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    if (!newUser.organizationId) {
      setError('Select an organization before creating a user.');
      return;
    }
    try {
      await api.post('/auth/users', newUser);
      setSuccess(`User ${newUser.email} created.`);
      setNewUser((f) => ({ ...f, name: '', email: '', password: '' }));
      loadAll();
    } catch (err: unknown) {
      setError(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
          'Failed to create user'
      );
    }
  };

  const handleTogglePerm = async (role: string, permission: string, current: boolean) => {
    if (role === 'ADMIN' && current && PROTECTED_ADMIN_PERMS.has(permission)) {
      setError(`Core Admin permission '${permission}' cannot be disabled.`);
      return;
    }
    setError('');
    setSuccess('');
    try {
      await api.put('/auth/permissions', { role, permission, allowed: !current });
      setSuccess(`Updated ${role} permission '${permission}' to ${!current ? 'Allow' : 'Deny'}.`);
      loadAll();
    } catch (err: unknown) {
      setError(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
          'Failed to update permission'
      );
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">{t('admin.title')}</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Server-side RBAC policy management and security audit trail
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {can('admin:users:manage') && (
          <button
            type="button"
            onClick={() => setTab('users')}
            className={`px-4 py-2 rounded-lg text-sm font-semibold ${
              tab === 'users' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300'
            }`}
          >
            {t('admin.users')}
          </button>
        )}
        {can('admin:roles:manage') && (
          <button
            type="button"
            onClick={() => setTab('matrix')}
            className={`px-4 py-2 rounded-lg text-sm font-semibold ${
              tab === 'matrix' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300'
            }`}
          >
            {t('admin.matrix')}
          </button>
        )}
        {can('audit:read') && (
          <button
            type="button"
            onClick={() => setTab('audit')}
            className={`px-4 py-2 rounded-lg text-sm font-semibold ${
              tab === 'audit' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300'
            }`}
          >
            {t('admin.audit')}
          </button>
        )}
      </div>

      {error && <FormAlert type="error" message={error} />}
      {success && <FormAlert type="success" message={success} />}

      {tab === 'users' && can('admin:users:manage') && (
        <div className="space-y-6">
          <form onSubmit={handleCreateUser} className="bg-white rounded-xl border border-slate-200 p-5 grid grid-cols-1 sm:grid-cols-5 gap-3 items-end">
            <div>
              <label htmlFor="admin-user-name" className="block text-xs font-semibold text-slate-700 mb-1">Full Name *</label>
              <input
                id="admin-user-name"
                required
                value={newUser.name}
                onChange={(e) => setNewUser({ ...newUser, name: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label htmlFor="admin-user-email" className="block text-xs font-semibold text-slate-700 mb-1">Email *</label>
              <input
                id="admin-user-email"
                type="email"
                required
                value={newUser.email}
                onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label htmlFor="admin-user-password" className="block text-xs font-semibold text-slate-700 mb-1">Password (min 8) *</label>
              <input
                id="admin-user-password"
                type="password"
                minLength={8}
                required
                value={newUser.password}
                onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label htmlFor="admin-user-role" className="block text-xs font-semibold text-slate-700 mb-1">Role *</label>
              <select
                id="admin-user-role"
                value={newUser.role}
                onChange={(e) => setNewUser({ ...newUser, role: e.target.value as UserRole })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              >
                <option value="ADMIN">Admin</option>
                <option value="STOREKEEPER">Storekeeper / Fleet Manager</option>
                <option value="PROJECT_MANAGER">Project Manager</option>
                <option value="SITE_ENGINEER">Site Engineer</option>
                <option value="FINANCIER">Financier</option>
                <option value="INVESTOR">Investor</option>
              </select>
            </div>
            <div>
              <label htmlFor="admin-user-org" className="block text-xs font-semibold text-slate-700 mb-1">Organization</label>
              <select
                id="admin-user-org"
                value={newUser.organizationId}
                onChange={(e) => setNewUser({ ...newUser, organizationId: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              >
                {orgs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              className="sm:col-span-5 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-amber-600 text-white text-sm font-bold"
            >
              <UserPlus className="w-4 h-4" aria-hidden="true" />
              <span>{t('admin.createUser')}</span>
            </button>
          </form>

          <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase">
                <tr>
                  <th className="p-3">Name</th>
                  <th className="p-3">Email</th>
                  <th className="p-3">Role</th>
                  <th className="p-3">Organization</th>
                  <th className="p-3">Status</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id} className="border-b border-slate-100">
                    <td className="p-3 font-semibold">{u.name}</td>
                    <td className="p-3 font-mono text-xs">{u.email}</td>
                    <td className="p-3">
                      <StatusBadge label={t(`roles.${u.role}`)} tone="blue" />
                    </td>
                    <td className="p-3 text-slate-600">{u.organization.name}</td>
                    <td className="p-3">
                      <StatusBadge label={u.isActive ? 'Active' : 'Inactive'} tone={u.isActive ? 'emerald' : 'red'} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'matrix' && matrixData && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="p-3 font-bold">Permission</th>
                {Object.keys(matrixData.matrix).map((role) => (
                  <th key={role} className="p-3 text-center font-bold">
                    {t(`roles.${role}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {matrixData.permissions.map((perm) => (
                <tr key={perm} className="border-b border-slate-100">
                  <td className="p-2.5 font-mono text-slate-800">{perm}</td>
                  {Object.keys(matrixData.matrix).map((role) => {
                    const allowed = matrixData.matrix[role][perm];
                    const isLockedAdminPerm = role === 'ADMIN' && PROTECTED_ADMIN_PERMS.has(perm);
                    return (
                      <td key={role} className="p-2.5 text-center">
                        <button
                          type="button"
                          disabled={isLockedAdminPerm}
                          title={isLockedAdminPerm ? 'Core Admin permission cannot be disabled' : undefined}
                          onClick={() => handleTogglePerm(role, perm, allowed)}
                          className={`px-2.5 py-1 rounded text-xs font-bold border ${
                            isLockedAdminPerm
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800 cursor-not-allowed opacity-85'
                              : allowed
                              ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                              : 'bg-slate-100 border-slate-300 text-slate-600'
                          }`}
                        >
                          {isLockedAdminPerm ? 'Required' : allowed ? 'Allow' : 'Deny'}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'audit' && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 uppercase">
              <tr>
                <th className="p-3">Timestamp</th>
                <th className="p-3">Actor</th>
                <th className="p-3">Action</th>
                <th className="p-3">Resource</th>
                <th className="p-3">Project</th>
                <th className="p-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {auditLogs.map((log) => (
                <tr key={log.id} className="border-b border-slate-100">
                  <td className="p-3">{new Date(log.createdAt).toLocaleString()}</td>
                  <td className="p-3">{log.actor ? `${log.actor.name} (${log.actor.role})` : 'System'}</td>
                  <td className="p-3 font-mono font-semibold">{log.action}</td>
                  <td className="p-3">{log.resourceType}</td>
                  <td className="p-3 font-mono">{log.project?.code || '—'}</td>
                  <td className="p-3">
                    <StatusBadge
                      label={log.status}
                      tone={log.status === 'SUCCESS' ? 'emerald' : 'red'}
                    />
                  </td>
                </tr>
              ))}
              {auditLogs.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-slate-600">
                    <Shield className="w-6 h-6 mx-auto mb-2 text-slate-400" />
                    No audit records found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
