import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nextProvider } from 'react-i18next';
import axe from 'axe-core';
import i18n from '../i18n';
import { AuthProvider } from '../context/AuthContext';
import { LoginPage } from '../features/auth/LoginPage';
import { ProjectsPage } from '../features/projects/ProjectsPage';
import { BoqPage } from '../features/boq/BoqPage';
import { SiteReportsPage } from '../features/site-reports/SiteReportsPage';
import { MeasurementsPage } from '../features/measurements/MeasurementsPage';
import { BillingPage } from '../features/billing/BillingPage';
import { AdminPage } from '../features/admin/AdminPage';
import { api } from '../api/client';

vi.mock('../api/client', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
    interceptors: {
      request: { use: vi.fn() },
      response: { use: vi.fn() },
    },
  },
}));

const mockedApi = api as unknown as {
  get: ReturnType<typeof vi.fn>;
  post: ReturnType<typeof vi.fn>;
  put: ReturnType<typeof vi.fn>;
};

const adminUser = {
  id: 'u1',
  name: 'Admin User',
  email: 'admin@billxv3.com',
  role: 'ADMIN' as const,
  preferredLanguage: 'en' as const,
  organizationId: 'org1',
  organizationName: 'BillX Infra',
  permissions: [],
};

async function runA11y(container: HTMLElement) {
  const results = await axe.run(container, {
    rules: {
      // jsdom does not compute CSS backgrounds/contrast
      'color-contrast': { enabled: false },
    },
  });
  expect(results.violations).toEqual([]);
}

describe('Phase 1 Frontend Components, i18n & WCAG 2.1 AA Accessibility', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    localStorage.clear();
    localStorage.setItem('billx_v3_user', JSON.stringify(adminUser));
    localStorage.setItem('billx_v3_token', 'test-token');
    localStorage.setItem('billx_v3_project', 'proj-1');
    await i18n.changeLanguage('en');

    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/projects') {
        return Promise.resolve({
          data: {
            success: true,
            data: [
              {
                id: 'proj-1',
                code: 'NH-45',
                name: 'NH-45 Bypass',
                projectType: 'ROADS',
                location: 'Trichy',
                clientName: 'NHAI',
                contractNumber: 'CON-NH45-01',
                projectLead: 'Arun PM',
                contactMobile: '+91 98765 43210',
                contactEmail: 'arun@billxv3.com',
                contractValue: 50000000,
                plannedProfit: 5000000,
                plannedBudget: 45000000,
                status: 'ACTIVE',
                totalReceived: 10000000,
                budgetUsedPct: 22,
                counts: { boqItems: 4, raBills: 1, siteReports: 2 },
              },
            ],
          },
        });
      }
      if (url.includes('/boq/projects/') && url.endsWith('/versions')) {
        return Promise.resolve({
          data: {
            success: true,
            data: [{ id: 'v1', versionNumber: 1, label: 'Baseline BOQ', isBaseline: true }],
          },
        });
      }
      if (url.includes('/boq/projects/') && url.includes('/items')) {
        return Promise.resolve({
          data: {
            success: true,
            version: { id: 'v1', versionNumber: 1, label: 'Baseline BOQ', isBaseline: true },
            data: [
              {
                id: 'b1',
                itemNo: 1,
                itemCode: 'EW-01',
                dsrCode: 'DSR-2.8.1',
                description: 'Earthwork excavation',
                unit: 'CUM',
                section: 'Earthwork',
                plannedQuantity: 1000,
                unitRate: 450,
                plannedAmount: 450000,
                qtyUptoPrev: 200,
                qtyThisPeriod: 100,
                qtyUptoDate: 300,
                qtyBalance: 700,
                amtUptoDate: 135000,
                completionPct: 30,
              },
            ],
          },
        });
      }
      if (url === '/site-reports/phrases') {
        return Promise.resolve({
          data: {
            success: true,
            data: [{ id: 'concrete_done', en: 'Concreting completed', ta: 'கான்கிரீட் பணி முடிந்தது' }],
          },
        });
      }
      if (url.includes('/site-reports/projects/')) {
        return Promise.resolve({ data: { success: true, data: [] } });
      }
      if (url.includes('/measurements/projects/')) {
        return Promise.resolve({ data: { success: true, data: [] } });
      }
      if (url.includes('/billing/projects/')) {
        return Promise.resolve({ data: { success: true, data: [] } });
      }
      if (url === '/auth/users') {
        return Promise.resolve({
          data: {
            success: true,
            data: [
              {
                id: 'u1',
                name: 'Admin User',
                email: 'admin@billxv3.com',
                role: 'ADMIN',
                isActive: true,
                organization: { id: 'org1', name: 'BillX Infra' },
              },
            ],
          },
        });
      }
      if (url === '/auth/organizations') {
        return Promise.resolve({ data: { success: true, data: [{ id: 'org1', name: 'BillX Infra' }] } });
      }
      if (url === '/auth/permissions/matrix') {
        return Promise.resolve({
          data: { success: true, permissions: ['project:read'], matrix: { ADMIN: { 'project:read': true } } },
        });
      }
      if (url === '/audit') {
        return Promise.resolve({ data: { success: true, data: [] } });
      }
      return Promise.resolve({ data: { success: true, data: [] } });
    });
  });

  it('LoginPage renders cleanly, toggles English <-> Tamil, and passes axe-core a11y', async () => {
    localStorage.removeItem('billx_v3_user');
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter>
            <main>
              <LoginPage />
            </main>
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    expect(screen.getByRole('button', { name: /Sign In/i })).toBeInTheDocument();
    const langBtn = screen.getByRole('button', { name: /தமிழ்/i });
    fireEvent.click(langBtn);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /உள்நுழைக/i })).toBeInTheDocument();
    });

    await i18n.changeLanguage('en');
    await runA11y(container);
  });

  it('ProjectsPage displays projects and passes axe-core a11y', async () => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter>
            <main>
              <ProjectsPage />
            </main>
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('NH-45 Bypass')).toBeInTheDocument();
    });
    await runA11y(container);
  });

  it('supports Contract Number, Project Lead, Contact Mobile, Email id and click-to-edit existing project with axe-core a11y', async () => {
    mockedApi.put.mockResolvedValue({ data: { success: true, data: { id: 'proj-1' } } });
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter>
            <main>
              <ProjectsPage />
            </main>
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('NH-45 Bypass')).toBeInTheDocument();
    });

    // Click existing project card to open editable mode
    fireEvent.click(screen.getByRole('button', { name: /Edit details for NH-45 Bypass/i }));

    await waitFor(() => {
      expect(screen.getByText(/Edit Project — NH-45/i)).toBeInTheDocument();
    });

    const contractInput = screen.getByLabelText(/Contract Number/i) as HTMLInputElement;
    const leadInput = screen.getByLabelText(/Project Lead/i) as HTMLInputElement;
    const mobileInput = screen.getByLabelText(/Contact Mobile Number/i) as HTMLInputElement;
    const emailInput = screen.getByLabelText(/Email id/i) as HTMLInputElement;

    expect(contractInput.value).toBe('CON-NH45-01');
    expect(leadInput.value).toBe('Arun PM');
    expect(mobileInput.value).toBe('+91 98765 43210');
    expect(emailInput.value).toBe('arun@billxv3.com');

    fireEvent.change(contractInput, { target: { value: 'CON-NH45-REV2' } });
    fireEvent.change(leadInput, { target: { value: 'Karthik Lead' } });
    fireEvent.change(mobileInput, { target: { value: '+91 99999 11111' } });
    fireEvent.change(emailInput, { target: { value: 'karthik@billxv3.com' } });

    await runA11y(container);

    fireEvent.click(screen.getByRole('button', { name: /Save Changes/i }));

    await waitFor(() => {
      expect(mockedApi.put).toHaveBeenCalledWith(
        '/projects/proj-1',
        expect.objectContaining({
          code: 'NH-45',
          contractNumber: 'CON-NH45-REV2',
          projectLead: 'Karthik Lead',
          contactMobile: '+91 99999 11111',
          contactEmail: 'karthik@billxv3.com',
        })
      );
    });
  });

  it('BoqPage renders baseline BOQ table and passes axe-core a11y', async () => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/projects/proj-1/boq']}>
            <main>
              <Routes>
                <Route path="/projects/:projectId/boq" element={<BoqPage />} />
              </Routes>
            </main>
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('EW-01')).toBeInTheDocument();
    });
    await runA11y(container);
  });

  it('SiteReportsPage renders bilingual quick phrases and passes axe-core a11y', async () => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/projects/proj-1/site-reports']}>
            <main>
              <Routes>
                <Route path="/projects/:projectId/site-reports" element={<SiteReportsPage />} />
              </Routes>
            </main>
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Concreting completed')).toBeInTheDocument();
    });
    await runA11y(container);
  });

  it('MeasurementsPage renders measurement book form and passes axe-core a11y', async () => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/projects/proj-1/measurements']}>
            <main>
              <Routes>
                <Route path="/projects/:projectId/measurements" element={<MeasurementsPage />} />
              </Routes>
            </main>
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    await waitFor(() => {
      expect(mockedApi.get).toHaveBeenCalledWith('/measurements/projects/proj-1');
    });
    await runA11y(container);
  });

  it('BillingPage renders RA billing view and passes axe-core a11y', async () => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/projects/proj-1/billing']}>
            <main>
              <Routes>
                <Route path="/projects/:projectId/billing" element={<BillingPage />} />
              </Routes>
            </main>
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    await waitFor(() => {
      expect(mockedApi.get).toHaveBeenCalledWith('/billing/projects/proj-1/ra-bills');
    });
    await runA11y(container);
  });

  it('AdminPage renders RBAC tabs and passes axe-core a11y', async () => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter>
            <main>
              <AdminPage />
            </main>
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('admin@billxv3.com')).toBeInTheDocument();
    });
    await runA11y(container);
  });
});
