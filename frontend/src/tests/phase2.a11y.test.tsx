import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nextProvider } from 'react-i18next';
import axe from 'axe-core';
import i18n from '../i18n';
import { AuthProvider } from '../context/AuthContext';
import { InventoryPage } from '../features/inventory/InventoryPage';
import { FleetPage } from '../features/fleet/FleetPage';
import { ManpowerPage } from '../features/manpower/ManpowerPage';
import { api } from '../api/client';

vi.mock('../api/client', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } },
  },
}));

const mockedApi = api as unknown as { get: ReturnType<typeof vi.fn> };

const adminUser = {
  id: 'u1',
  name: 'PM User',
  email: 'pm@billxv3.com',
  role: 'ADMIN' as const,
  preferredLanguage: 'en' as const,
  organizationId: 'org1',
  organizationName: 'BillX Infra',
  permissions: [],
};

async function runA11y(container: HTMLElement) {
  const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
  expect(results.violations).toEqual([]);
}

describe('Phase 2 Frontend Inventory, Fleet, Manpower & Accessibility', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    localStorage.setItem('billx_v3_user', JSON.stringify(adminUser));
    localStorage.setItem('billx_v3_token', 'test-token');
    await i18n.changeLanguage('en');

    mockedApi.get.mockImplementation((url: string) => {
      if (url.includes('/materials')) {
        return Promise.resolve({
          data: {
            success: true,
            data: [
              {
                id: 'm1',
                code: 'CEM-53',
                name: 'OPC 53 Cement',
                nameTa: 'சிமெண்ட்',
                category: 'Cement',
                unit: 'BAG',
                standardRate: 410,
                reorderLevel: 50,
                currentStock: 35,
                avgUnitRate: 410,
                issuedQty: 120,
                wastedQty: 5,
                wastePct: 4,
                lowStock: true,
              },
            ],
          },
        });
      }
      if (url.includes('/equipment')) {
        return Promise.resolve({
          data: {
            success: true,
            data: [
              {
                id: 'eq1',
                assetCode: 'EX-01',
                name: 'Hitachi EX200',
                make: 'Hitachi',
                ownership: 'OWNED',
                hourlyRate: 1800,
                currentMeterHours: 260,
                nextServiceHours: 250,
                status: 'ACTIVE',
                serviceDue: true,
                serviceWarning: false,
                hoursRemaining: -10,
                utilization: {
                  totalProductiveHours: 22,
                  totalIdleHours: 2,
                  totalDowntimeHours: 1,
                  utilizationPct: 88,
                  totalFuelLitres: 150,
                  totalOpCost: 39600,
                },
              },
            ],
          },
        });
      }
      if (url.includes('/roles')) {
        return Promise.resolve({
          data: { success: true, data: [{ id: 'r1', name: 'Mason', nameTa: 'கொத்தனார்', dailyWageRate: 900 }] },
        });
      }
      if (url.includes('/expenses/')) {
        return Promise.resolve({
          data: {
            success: true,
            summary: { totalAmount: 45000, paidAmount: 30000, pendingDues: 15000, plannedBudget: 500000, budgetOverrun: 0, isOverBudget: false, vendorDues: [] },
            data: [],
          },
        });
      }
      return Promise.resolve({ data: { success: true, data: [] } });
    });
  });

  it('InventoryPage displays stock alerts and passes axe-core WCAG 2.1 AA', async () => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/projects/proj-1/inventory']}>
            <main>
              <Routes>
                <Route path="/projects/:projectId/inventory" element={<InventoryPage />} />
              </Routes>
            </main>
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('CEM-53')).toBeInTheDocument();
      expect(screen.getByText(/1 Low Stock Alerts/i)).toBeInTheDocument();
    });
    await runA11y(container);
  });

  it('FleetPage renders utilization metrics & service alerts and passes axe-core WCAG 2.1 AA', async () => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/projects/proj-1/fleet']}>
            <main>
              <Routes>
                <Route path="/projects/:projectId/fleet" element={<FleetPage />} />
              </Routes>
            </main>
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('EX-01')).toBeInTheDocument();
      expect(screen.getByText(/1 Preventive Service Due/i)).toBeInTheDocument();
    });
    await runA11y(container);
  });

  it('FleetPage surfaces server error detail when fleet endpoints reject', async () => {
    mockedApi.get.mockRejectedValueOnce({
      response: { data: { error: 'Database schema is out of date.' } },
    });

    render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/projects/proj-1/fleet']}>
            <main>
              <Routes>
                <Route path="/projects/:projectId/fleet" element={<FleetPage />} />
              </Routes>
            </main>
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/Failed to load fleet data: Database schema is out of date\./i)).toBeInTheDocument();
    });
  });

  it('ManpowerPage renders roles & expenses tabs and passes axe-core WCAG 2.1 AA', async () => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/projects/proj-1/manpower']}>
            <main>
              <Routes>
                <Route path="/projects/:projectId/manpower" element={<ManpowerPage />} />
              </Routes>
            </main>
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/Mason/)).toBeInTheDocument();
    });
    await runA11y(container);
  });
});
