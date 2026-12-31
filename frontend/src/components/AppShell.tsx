import React, { useEffect, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  FolderKanban,
  Boxes,
  Database,
  FileSpreadsheet,
  ClipboardCheck,
  Ruler,
  Receipt,
  ShieldCheck,
  Package,
  Truck,
  Users,
  BarChart3,
  LogOut,
  Languages,
  Wifi,
  WifiOff,
  Menu,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { api } from '../api/client';
import {
  flushOfflineQueue,
  listQueuedMutations,
  resolveConflictMutation,
} from '../offline/syncService';
import { OfflineMutationRecord } from '../offline/db';
import { AssistantDrawer } from '../features/assistant/AssistantDrawer';
import { PROJECTS_UPDATED_EVENT, ProjectSummary } from '../types/project';

type WorkspaceProjectSummary = Pick<
  ProjectSummary,
  'id' | 'code' | 'name' | 'projectType' | 'location' | 'contractNumber' | 'projectLead' | 'contactMobile' | 'contactEmail'
> & {
  contractValue?: string | number;
};

export function AppShell({ children }: { children: React.ReactNode }) {
  const { t, i18n } = useTranslation();
  const { user, activeProjectId, setActiveProjectId, logout, can } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [online, setOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [queued, setQueued] = useState<OfflineMutationRecord[]>([]);
  const [conflictError, setConflictError] = useState('');
  const [projectsList, setProjectsList] = useState<WorkspaceProjectSummary[]>([]);

  const urlProjectMatch = location.pathname.match(/^\/projects\/([^/]+)/);
  const urlProjectId = urlProjectMatch ? urlProjectMatch[1] : null;

  useEffect(() => {
    if (urlProjectId && urlProjectId !== activeProjectId) {
      setActiveProjectId(urlProjectId);
    }
  }, [urlProjectId, activeProjectId, setActiveProjectId]);

  useEffect(() => {
    let cancelled = false;
    const fetchWorkspaceProjects = () => {
      api
        .get('/projects')
        .then((res) => {
          if (cancelled) return;
          const list: WorkspaceProjectSummary[] = Array.isArray(res.data?.data) ? res.data.data : [];
          setProjectsList(list);
          if (!urlProjectId && list.length > 0 && (!activeProjectId || !list.some((p) => p.id === activeProjectId))) {
            setActiveProjectId(list[0].id);
          }
        })
        .catch(() => {});
    };
    fetchWorkspaceProjects();
    window.addEventListener(PROJECTS_UPDATED_EVENT, fetchWorkspaceProjects);
    return () => {
      cancelled = true;
      window.removeEventListener(PROJECTS_UPDATED_EVENT, fetchWorkspaceProjects);
    };
  }, [urlProjectId]);

  const effectiveProjectId = urlProjectId || activeProjectId;
  const selectedProject = projectsList.find((p) => p.id === effectiveProjectId) || null;

  const handleProjectSwitch = (nextProjectId: string) => {
    setActiveProjectId(nextProjectId);
    if (!nextProjectId) return;
    const scopedMatch = location.pathname.match(/^\/projects\/[^/]+\/(.+)$/);
    if (scopedMatch) {
      navigate(`/projects/${nextProjectId}/${scopedMatch[1]}`);
    }
  };

  const refreshQueue = () => {
    listQueuedMutations(effectiveProjectId || undefined)
      .then(setQueued)
      .catch(() => {});
  };

  const triggerSync = async () => {
    if (!effectiveProjectId) return;
    try {
      setConflictError('');
      await flushOfflineQueue(effectiveProjectId);
      refreshQueue();
    } catch {
      // Remain queued until reachable
    }
  };

  const handleResolveConflict = async (
    clientSyncId: string,
    resolution: 'CLIENT_WINS' | 'SERVER_WINS'
  ) => {
    setConflictError('');
    const result = await resolveConflictMutation(clientSyncId, resolution);
    if (!result.resolved && result.reason) {
      setConflictError(result.reason);
    }
    refreshQueue();
  };

  useEffect(() => {
    refreshQueue();
    const up = () => {
      setOnline(true);
      triggerSync();
    };
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, [effectiveProjectId]);

  const toggleLanguage = async () => {
    const next = i18n.language === 'en' ? 'ta' : 'en';
    await i18n.changeLanguage(next);
    localStorage.setItem('billx_v3_lang', next);
    try {
      await api.patch('/auth/me/preferences', { preferredLanguage: next });
    } catch {
      // Offline safe
    }
  };

  const navLinks = [
    { to: '/projects', label: t('nav.projects'), icon: FolderKanban, show: true },
    {
      to: '/pool',
      label: t('nav.companyPool'),
      icon: Boxes,
      show: can('pool:read'),
    },
    {
      to: effectiveProjectId ? `/projects/${effectiveProjectId}/boq` : '/projects',
      label: t('nav.boq'),
      icon: FileSpreadsheet,
      show: can('boq:read'),
    },
    {
      to: effectiveProjectId ? `/projects/${effectiveProjectId}/site-reports` : '/projects',
      label: t('nav.siteReports'),
      icon: ClipboardCheck,
      show: can('dsr:read'),
    },
    {
      to: effectiveProjectId ? `/projects/${effectiveProjectId}/measurements` : '/projects',
      label: t('nav.measurements'),
      icon: Ruler,
      show: can('measurement:read'),
    },
    {
      to: effectiveProjectId ? `/projects/${effectiveProjectId}/billing` : '/projects',
      label: t('nav.billing'),
      icon: Receipt,
      show: can('rabill:read'),
    },
    {
      to: effectiveProjectId ? `/projects/${effectiveProjectId}/inventory` : '/projects',
      label: t('nav.inventory'),
      icon: Package,
      show: can('inventory:read'),
    },
    {
      to: '/masters',
      label: t('nav.masterData'),
      icon: Database,
      show:
        can('master:read') ||
        can('organization:read') ||
        can('investor:read') ||
        can('inventory:read') ||
        can('supplier:read') ||
        can('machinery:read') ||
        can('fleet:read'),
    },
    {
      to: effectiveProjectId ? `/projects/${effectiveProjectId}/fleet` : '/projects',
      label: t('nav.fleet'),
      icon: Truck,
      show: can('fleet:read'),
    },
    {
      to: effectiveProjectId ? `/projects/${effectiveProjectId}/manpower` : '/projects',
      label: t('nav.manpower'),
      icon: Users,
      show: can('manpower:read') || can('expense:read'),
    },
    {
      to: effectiveProjectId ? `/projects/${effectiveProjectId}/analytics` : '/projects',
      label: t('nav.analytics'),
      icon: BarChart3,
      show: can('analytics:4m:read') || can('analytics:evm:read') || can('report:export'),
    },
    {
      to: '/admin',
      label: t('nav.admin'),
      icon: ShieldCheck,
      show: can('admin:users:manage') || can('audit:read'),
    },
  ].filter((item) => item.show);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col md:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-64 md:flex-col md:fixed md:inset-y-0 md:z-40 bg-slate-900 text-slate-100 border-r border-slate-800">
        <div className="p-5 border-b border-slate-800">
          <div className="text-xl font-bold tracking-tight text-amber-400">{t('app.name')}</div>
          <div className="text-xs text-slate-300 mt-0.5">{t('app.subtitle')}</div>
        </div>

        <nav aria-label="Main Navigation" className="flex-1 p-3 space-y-1.5 overflow-y-auto">
          {navLinks.map((item) => (
            <NavLink
              key={item.label}
              to={item.to}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-amber-600 text-white'
                    : 'text-slate-200 hover:bg-slate-800 hover:text-white'
                }`
              }
            >
              <item.icon className="w-5 h-5 shrink-0" aria-hidden="true" />
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="p-3 border-t border-slate-800 space-y-2">
          <div className="px-3 py-2 rounded-lg bg-slate-800/80">
            <div className="text-sm font-semibold text-white truncate">{user?.name}</div>
            <div className="text-xs text-amber-300 font-medium">
              {user ? t(`roles.${user.role}`) : ''}
            </div>
          </div>

          <button
            type="button"
            onClick={toggleLanguage}
            className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-sm font-semibold"
          >
            <Languages className="w-4 h-4" aria-hidden="true" />
            <span>{t('app.switchLang')}</span>
          </button>

          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg bg-red-900/60 hover:bg-red-800 text-white text-sm font-semibold"
          >
            <LogOut className="w-4 h-4" aria-hidden="true" />
            <span>{t('app.logout')}</span>
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 min-w-0 md:pl-64 flex flex-col min-h-screen pb-20 md:pb-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-40 bg-white border-b border-slate-200 px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="md:hidden inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-sm font-semibold"
              aria-label="Toggle Menu"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
              <span>Menu</span>
            </button>
            <span className="md:hidden text-lg font-bold text-slate-900">{t('app.name')}</span>

            {projectsList.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="workspace-project-select" className="sr-only">
                  {t('workspace.activeProject')}
                </label>
                <select
                  id="workspace-project-select"
                  value={effectiveProjectId || ''}
                  onChange={(e) => handleProjectSwitch(e.target.value)}
                  className="max-w-[260px] px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-bold text-slate-900"
                >
                  {projectsList.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.name}
                    </option>
                  ))}
                </select>
                {selectedProject && (
                  <div className="hidden lg:flex items-center gap-2 text-xs text-slate-600 bg-slate-100 px-2.5 py-1 rounded-md border border-slate-200">
                    <span className="font-semibold text-slate-800">{selectedProject.projectType}</span>
                    {selectedProject.contractValue !== undefined && (
                      <span>· ₹{Number(selectedProject.contractValue).toLocaleString('en-IN')}</span>
                    )}
                    {selectedProject.contractNumber && (
                      <span className="hidden xl:inline font-mono text-slate-700">
                        · {selectedProject.contractNumber}
                      </span>
                    )}
                    {selectedProject.projectLead && (
                      <span className="hidden 2xl:inline text-slate-700">
                        · {selectedProject.projectLead}
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2.5 ml-auto">
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border ${
                online
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-amber-50 text-amber-900 border-amber-300'
              }`}
            >
              {online ? <Wifi className="w-3.5 h-3.5" aria-hidden="true" /> : <WifiOff className="w-3.5 h-3.5" aria-hidden="true" />}
              <span>{online ? t('app.online') : t('app.offline')}</span>
            </span>

            <button
              type="button"
              onClick={toggleLanguage}
              className="md:hidden inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-semibold"
            >
              <Languages className="w-4 h-4" aria-hidden="true" />
              <span>{t('app.switchLang')}</span>
            </button>
          </div>
        </header>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden bg-slate-900 text-white p-4 space-y-2 border-b border-slate-800">
            {navLinks.map((item) => (
              <NavLink
                key={item.label}
                to={item.to}
                onClick={() => setMobileMenuOpen(false)}
                className="flex items-center gap-3 px-4 py-3 rounded-lg bg-slate-800 text-white font-medium"
              >
                <item.icon className="w-5 h-5" aria-hidden="true" />
                <span>{item.label}</span>
              </NavLink>
            ))}
            <button
              type="button"
              onClick={handleLogout}
              className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-red-800 text-white font-semibold"
            >
              <LogOut className="w-5 h-5" aria-hidden="true" />
              <span>{t('app.logout')}</span>
            </button>
          </div>
        )}

        <main className="flex-1 p-4 md:p-6 max-w-7xl w-full mx-auto">
          {/* Active Context Breadcrumb */}
          <nav aria-label="Breadcrumb" className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 bg-white px-3.5 py-2 rounded-lg border border-slate-200">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-bold text-slate-900">{t('app.name')}</span>
              <span aria-hidden="true">/</span>
              {location.pathname === '/pool' ? (
                <span className="font-semibold text-amber-700">{t('nav.companyPool')}</span>
              ) : location.pathname === '/admin' ? (
                <span className="font-semibold text-amber-700">{t('nav.admin')}</span>
              ) : urlProjectId && selectedProject ? (
                <>
                  <NavLink to="/projects" className="hover:underline">{t('nav.projects')}</NavLink>
                  <span aria-hidden="true">/</span>
                  <span className="font-semibold text-slate-900">{selectedProject.code} — {selectedProject.name}</span>
                  <span aria-hidden="true">/</span>
                  <span className="font-semibold text-amber-700">
                    {navLinks.find((n) => location.pathname.endsWith(n.to.replace(`/projects/${effectiveProjectId}`, '')))?.label || t('workspace.activeProject')}
                  </span>
                </>
              ) : (
                <span className="font-semibold text-amber-700">{t('nav.projects')}</span>
              )}
            </div>
            <span className="inline-flex items-center px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
              {location.pathname === '/pool' ? t('workspace.companyContext') : t('workspace.projectContext')}
            </span>
          </nav>

          {queued.filter((q) => q.status === 'CONFLICT').length > 0 && (
            <div className="mb-4 p-4 rounded-xl bg-amber-50 border border-amber-300 space-y-2">
              <div className="font-bold text-amber-900 text-sm">
                Offline Sync Conflicts Detected ({queued.filter((q) => q.status === 'CONFLICT').length})
              </div>
              {conflictError && (
                <div
                  role="alert"
                  className="p-2.5 rounded-lg bg-red-50 border border-red-300 text-red-900 text-xs font-medium"
                >
                  {conflictError}
                </div>
              )}
              {queued
                .filter((q) => q.status === 'CONFLICT')
                .map((c) => (
                  <div key={c.clientSyncId} className="flex flex-wrap items-center justify-between gap-2 text-xs bg-white p-2.5 rounded-lg border border-amber-200">
                    <div>
                      <span className="font-bold">{c.entityType}</span>: {c.conflictReason || 'Server modified more recently'}
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => handleResolveConflict(c.clientSyncId, 'CLIENT_WINS')}
                        className="px-2.5 py-1 rounded bg-amber-600 text-white font-semibold"
                      >
                        Keep Local
                      </button>
                      <button
                        type="button"
                        onClick={() => handleResolveConflict(c.clientSyncId, 'SERVER_WINS')}
                        className="px-2.5 py-1 rounded bg-slate-200 text-slate-900 font-semibold"
                      >
                        Use Server
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          )}
          {queued.filter((q) => q.status === 'PENDING').length > 0 && (
            <div className="mb-4 p-3 rounded-xl bg-slate-900 text-white flex items-center justify-between text-xs">
              <span>{queued.filter((q) => q.status === 'PENDING').length} offline entries waiting to sync.</span>
              {online && (
                <button type="button" onClick={triggerSync} className="px-3 py-1 rounded bg-amber-500 text-slate-950 font-bold">
                  Sync Now
                </button>
              )}
            </div>
          )}
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation (Large >= 44px touch targets with visible labels) */}
      <nav
        aria-label="Mobile Navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white border-t border-slate-200 grid grid-cols-4 gap-1 p-1.5"
      >
        {navLinks.slice(0, 4).map((item) => (
          <NavLink
            key={item.label}
            to={item.to}
            className={({ isActive }) =>
              `flex flex-col items-center justify-center py-1.5 px-1 rounded-lg text-[11px] font-semibold min-h-[50px] ${
                isActive ? 'bg-amber-50 text-amber-800' : 'text-slate-700'
              }`
            }
          >
            <item.icon className="w-5 h-5 mb-0.5" aria-hidden="true" />
            <span className="truncate max-w-full">{item.label}</span>
          </NavLink>
        ))}
      </nav>

      <AssistantDrawer
        activeProjectId={effectiveProjectId || null}
        activeProjectCode={selectedProject?.code || null}
      />
    </div>
  );
}
