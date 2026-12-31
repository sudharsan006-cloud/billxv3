import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { AuthProvider } from '../context/AuthContext';
import { FleetPage } from '../features/fleet/FleetPage';
import { AppShell } from '../components/AppShell';
import { api } from '../api/client';
import { offlineDb, OfflineMutationRecord } from '../offline/db';
import { queueOfflineMutation, resolveConflictMutation } from '../offline/syncService';

const store = vi.hoisted(() => new Map<string, OfflineMutationRecord>());

vi.mock('../api/client', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } },
  },
}));

vi.mock('../offline/db', () => ({
  offlineDb: {
    mutations: {
      put: vi.fn(async (rec: OfflineMutationRecord) => {
        store.set(rec.clientSyncId, { ...rec });
        return rec.clientSyncId;
      }),
      get: vi.fn(async (id: string) => store.get(id)),
      delete: vi.fn(async (id: string) => {
        store.delete(id);
      }),
      update: vi.fn(async (id: string, patch: Partial<OfflineMutationRecord>) => {
        const cur = store.get(id);
        if (!cur) return 0;
        store.set(id, { ...cur, ...patch });
        return 1;
      }),
      toArray: vi.fn(async () => Array.from(store.values())),
      where: vi.fn((criteria: string | Record<string, unknown>) => ({
        equals: (val: string) => ({
          toArray: async () =>
            Array.from(store.values()).filter((r) => (criteria === 'projectId' ? r.projectId === val : true)),
        }),
        toArray: async () => {
          if (typeof criteria === 'string') return Array.from(store.values());
          return Array.from(store.values()).filter((r) =>
            Object.entries(criteria).every(([k, v]) => (r as unknown as Record<string, unknown>)[k] === v)
          );
        },
      })),
    },
    bootstrap: {
      put: vi.fn(),
      get: vi.fn(),
    },
  },
}));

const mockedApi = api as unknown as {
  get: ReturnType<typeof vi.fn>;
  post: ReturnType<typeof vi.fn>;
};

const engineerUser = {
  id: 'eng-1',
  name: 'Site Eng',
  email: 'eng@billxv3.com',
  role: 'SITE_ENGINEER' as const,
  preferredLanguage: 'en' as const,
  organizationId: 'org-1',
  organizationName: 'BillX Infra',
  permissions: ['fleet:read', 'fleet:log', 'dsr:read', 'dsr:write', 'inventory:read'],
};

describe('Offline Sync Frontend Payload & Conflict Resolution Rules', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    store.clear();
    localStorage.clear();
    localStorage.setItem('billx_v3_user', JSON.stringify(engineerUser));
    localStorage.setItem('billx_v3_token', 'tok-1');
    localStorage.setItem('billx_v3_project', 'proj-1');
    await i18n.changeLanguage('en');

    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/projects') {
        return Promise.resolve({
          data: {
            success: true,
            data: [{ id: 'proj-1', code: 'NH-45', name: 'NH-45 Bypass', projectType: 'ROADS' }],
          },
        });
      }
      if (url === '/fleet/projects/proj-1/equipment') {
        return Promise.resolve({
          data: {
            success: true,
            data: [
              {
                id: 'eq-1',
                assetCode: 'EX-01',
                name: 'Hitachi Excavator',
                ownership: 'OWNED',
                hourlyRate: 1200,
                currentMeterHours: 100,
                nextServiceHours: 250,
                status: 'ACTIVE',
                serviceDue: false,
                serviceWarning: false,
                hoursRemaining: 150,
                utilization: {
                  totalProductiveHours: 0,
                  totalIdleHours: 0,
                  totalDowntimeHours: 0,
                  utilizationPct: 0,
                  totalFuelLitres: 0,
                  totalOpCost: 0,
                },
              },
            ],
          },
        });
      }
      if (url === '/inventory/projects/proj-1/materials') {
        return Promise.resolve({
          data: {
            success: true,
            data: [{ id: 'mat-diesel', code: 'HSD-01', name: 'Diesel', unit: 'L', currentStock: 120 }],
          },
        });
      }
      return Promise.resolve({ data: { success: true, data: [] } });
    });
  });

  it('Step 5 UI: FleetPage queues fuelMaterialId in EQUIPMENT_LOG offline payload', async () => {
    render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/projects/proj-1/fleet']}>
            <Routes>
              <Route path="/projects/:projectId/fleet" element={<FleetPage />} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    await waitFor(() => {
      expect(screen.getByLabelText(/Deduct Fuel from Store/i)).toBeInTheDocument();
    });

    fireEvent.focus(screen.getByLabelText(/Deduct Fuel from Store/i));
    fireEvent.click(await screen.findByRole('option', { name: /Diesel/i }));

    fireEvent.click(screen.getByRole('button', { name: /Queue Offline/i }));

    await waitFor(() => {
      expect(offlineDb.mutations.put).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'EQUIPMENT_LOG',
          payload: expect.objectContaining({
            equipmentId: 'eq-1',
            fuelMaterialId: 'mat-diesel',
            fuelLitres: 40,
          }),
        })
      );
    });
  });

  it('Step 6 service: resolveConflictMutation keeps local record and saves reason when server returns error/conflict, and deletes only when applied or deduplicated', async () => {
    await queueOfflineMutation('proj-1', 'DSR', { summaryEn: 'Eng local edit' });
    const [rec] = await offlineDb.mutations.toArray();
    const id = rec.clientSyncId;

    // 1) Server returns error inside batch 200 -> MUST NOT delete local record; must save reason
    mockedApi.post.mockResolvedValueOnce({
      data: {
        success: true,
        applied: [],
        deduplicated: [],
        conflicts: [],
        errors: [{ clientSyncId: id, error: 'Approved Daily Site Reports cannot be modified.' }],
      },
    });
    const resErr = await resolveConflictMutation(id, 'CLIENT_WINS');
    expect(resErr).toEqual(
      expect.objectContaining({ resolved: false, reason: 'Approved Daily Site Reports cannot be modified.' })
    );
    expect(offlineDb.mutations.delete).not.toHaveBeenCalled();
    const keptAfterErr = await offlineDb.mutations.get(id);
    expect(keptAfterErr).toBeDefined();
    expect(keptAfterErr?.status).toBe('CONFLICT');
    expect(keptAfterErr?.conflictReason).toBe('Approved Daily Site Reports cannot be modified.');

    // 2) Server returns conflict -> MUST NOT delete local record; must save conflict reason
    mockedApi.post.mockResolvedValueOnce({
      data: {
        success: true,
        applied: [],
        deduplicated: [],
        conflicts: [
          {
            clientSyncId: id,
            entityType: 'DSR',
            reason: 'A submitted or approved report already exists for 2026-06-01.',
            serverRecord: { id: 'srv-dsr-9' },
          },
        ],
        errors: [],
      },
    });
    await resolveConflictMutation(id, 'CLIENT_WINS');
    expect(offlineDb.mutations.delete).not.toHaveBeenCalled();
    const keptAfterConflict = await offlineDb.mutations.get(id);
    expect(keptAfterConflict?.conflictReason).toBe(
      'A submitted or approved report already exists for 2026-06-01.'
    );

    // 3) Server returns deduplicated -> deletes local record
    mockedApi.post.mockResolvedValueOnce({
      data: {
        success: true,
        applied: [],
        deduplicated: [{ clientSyncId: id, id: 'srv-dsr-1' }],
        conflicts: [],
        errors: [],
      },
    });
    const resDedup = await resolveConflictMutation(id, 'CLIENT_WINS');
    expect(resDedup).toEqual({ resolved: true });
    expect(offlineDb.mutations.delete).toHaveBeenCalledWith(id);
    expect(await offlineDb.mutations.get(id)).toBeUndefined();

    // 4) Server returns applied -> deletes local record
    const appliedRec = await queueOfflineMutation('proj-1', 'DSR', { summaryEn: 'Fresh apply' });
    mockedApi.post.mockResolvedValueOnce({
      data: {
        success: true,
        applied: [{ clientSyncId: appliedRec.clientSyncId, id: 'srv-dsr-2' }],
        deduplicated: [],
        conflicts: [],
        errors: [],
      },
    });
    const resApplied = await resolveConflictMutation(appliedRec.clientSyncId, 'CLIENT_WINS');
    expect(resApplied).toEqual({ resolved: true });
    expect(offlineDb.mutations.delete).toHaveBeenCalledWith(appliedRec.clientSyncId);
    expect(await offlineDb.mutations.get(appliedRec.clientSyncId)).toBeUndefined();
  });

  it('Step 6 UI: AppShell retains failed conflict mutation on Keep Local and displays server reason on screen', async () => {
    store.set('c-sync-1', {
      clientSyncId: 'c-sync-1',
      projectId: 'proj-1',
      entityType: 'DSR',
      clientUpdatedAt: '2026-06-01T10:00:00.000Z',
      payload: { reportDate: '2026-06-01', summaryEn: 'Edited offline' },
      status: 'CONFLICT',
      conflictReason: 'Server record was updated more recently by another user.',
    });

    mockedApi.post.mockResolvedValueOnce({
      data: {
        success: true,
        applied: [],
        deduplicated: [],
        conflicts: [],
        errors: [
          {
            clientSyncId: 'c-sync-1',
            error: 'Submitted reports can only be edited by a PM or Admin.',
          },
        ],
      },
    });

    render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/projects/proj-1/fleet']}>
            <AppShell>
              <div>Child Content</div>
            </AppShell>
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Keep Local/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Keep Local/i }));

    await waitFor(() => {
      expect(
        screen.getAllByText(/Submitted reports can only be edited by a PM or Admin\./i).length
      ).toBeGreaterThan(0);
    });
    expect(offlineDb.mutations.delete).not.toHaveBeenCalled();
    expect(store.get('c-sync-1')).toBeDefined();
  });
});
