import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { AuthProvider } from '../context/AuthContext';
import { SiteReportsPage } from '../features/site-reports/SiteReportsPage';
import { MeasurementsPage } from '../features/measurements/MeasurementsPage';
import { BillingPage } from '../features/billing/BillingPage';
import { api } from '../api/client';
import * as syncService from '../offline/syncService';

vi.mock('../api/client', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } },
  },
}));

const mockedApi = api as unknown as {
  get: ReturnType<typeof vi.fn>;
  post: ReturnType<typeof vi.fn>;
  patch: ReturnType<typeof vi.fn>;
};

const engineerUser = {
  id: 'eng-1',
  name: 'Raja Engineer',
  email: 'engineer@billxv3.com',
  role: 'SITE_ENGINEER' as const,
  preferredLanguage: 'en' as const,
  organizationId: 'org-1',
  organizationName: 'BillX Infra',
  permissions: ['dsr:read', 'dsr:write', 'measurement:read', 'measurement:write', 'boq:read'],
};

const pmUser = {
  id: 'pm-1',
  name: 'Karthik PM',
  email: 'pm@billxv3.com',
  role: 'PROJECT_MANAGER' as const,
  preferredLanguage: 'en' as const,
  organizationId: 'org-1',
  organizationName: 'BillX Infra',
  permissions: [
    'boq:read',
    'rabill:read',
    'rabill:create',
    'rabill:submit',
    'rabill:pm:approve',
  ],
};

describe('End-to-End Field & Billing Workflows (Site Engineer -> PM)', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await i18n.changeLanguage('en');

    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/site-reports/phrases') {
        return Promise.resolve({
          data: {
            success: true,
            data: [{ id: 'concrete_done', en: 'Concrete pouring completed', ta: 'கான்கிரீட் முடிந்தது' }],
          },
        });
      }
      if (url.includes('/boq/projects/') && url.includes('/items')) {
        return Promise.resolve({
          data: {
            success: true,
            data: [
              {
                id: 'b1',
                itemCode: 'EW-01',
                description: 'Earthwork Excavation',
                unit: 'CUM',
                unitRate: 250,
                qtyUptoPrev: 100,
                qtyThisPeriod: 150,
              },
            ],
          },
        });
      }
      if (url.includes('/ra-bills/bill-1')) {
        return Promise.resolve({
          data: {
            success: true,
            data: {
              id: 'bill-1',
              raNumber: 1,
              raCode: 'RA-01',
              stage: 'SUBMITTED',
              billPeriodFrom: '2026-12-01',
              billPeriodTo: '2026-12-15',
              basicThisBill: '37500',
              basicUptoDate: '62500',
              escalationAmount: '0',
              extraItemsAmount: '0',
              sgstAmount: '3375',
              cgstAmount: '3375',
              igstAmount: '0',
              grossAmount: '44250',
              retentionAmount: '2212.5',
              tdsAmount: '750',
              labourCessAmount: '442.5',
              totalDeductions: '3405',
              netPayable: '40845',
              certifiedAmount: '0',
              paidAmount: '0',
              approvals: [],
              items: [],
            },
          },
        });
      }
      if (url.includes('/ra-bills')) {
        return Promise.resolve({
          data: {
            success: true,
            data: [
              {
                id: 'bill-1',
                raNumber: 1,
                raCode: 'RA-01',
                stage: 'SUBMITTED',
                billPeriodFrom: '2026-12-01',
                billPeriodTo: '2026-12-15',
                basicThisBill: '37500',
                grossAmount: '44250',
                netPayable: '40845',
                paidAmount: '0',
              },
            ],
          },
        });
      }
      return Promise.resolve({ data: { success: true, data: [] } });
    });
  });

  it('Site Engineer offline DSR submission queues safely into IndexedDB queue service', async () => {
    localStorage.setItem('billx_v3_user', JSON.stringify(engineerUser));
    const queueSpy = vi.spyOn(syncService, 'queueOfflineMutation').mockResolvedValue({
      clientSyncId: 'sync-1',
      projectId: 'proj-1',
      entityType: 'DSR',
      clientUpdatedAt: new Date().toISOString(),
      payload: {},
      status: 'PENDING',
    });

    const onlineGetter = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);

    render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/projects/proj-1/site-reports']}>
            <Routes>
              <Route path="/projects/:projectId/site-reports" element={<SiteReportsPage />} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Concrete pouring completed')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Concrete pouring completed/i }));
    fireEvent.click(screen.getByRole('button', { name: /Submit Report/i }));

    await waitFor(() => {
      expect(queueSpy).toHaveBeenCalledWith(
        'proj-1',
        'DSR',
        expect.objectContaining({ status: 'SUBMITTED' })
      );
      expect(screen.getByText(/Saved to offline queue/i)).toBeInTheDocument();
    });

    onlineGetter.mockRestore();
    queueSpy.mockRestore();
  });

  it('Measurement Book auto-calculates Nos * L * B * D and posts to API', async () => {
    localStorage.setItem('billx_v3_user', JSON.stringify(engineerUser));
    mockedApi.post.mockResolvedValue({ data: { success: true } });

    render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/projects/proj-1/measurements']}>
            <Routes>
              <Route path="/projects/:projectId/measurements" element={<MeasurementsPage />} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    await waitFor(() => {
      expect(screen.getByLabelText(/BOQ Item/i)).toHaveValue('b1');
    });

    fireEvent.change(screen.getByLabelText(/Nos/i), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText(/Length/i), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText(/Breadth/i), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText(/Depth/i), { target: { value: '1.5' } });

    expect(screen.getByLabelText(/Computed Qty/i)).toHaveValue(150);

    fireEvent.click(screen.getByRole('button', { name: /Add Measurement/i }));
    await waitFor(() => {
      expect(mockedApi.post).toHaveBeenCalledWith(
        '/measurements/projects/proj-1',
        expect.objectContaining({ boqItemId: 'b1', quantity: 150 })
      );
    });
  });

  it('PM approves SUBMITTED RA Bill on BillingPage', async () => {
    localStorage.setItem('billx_v3_user', JSON.stringify(pmUser));
    mockedApi.post.mockResolvedValue({ data: { success: true } });

    render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/projects/proj-1/billing']}>
            <Routes>
              <Route path="/projects/:projectId/billing" element={<BillingPage />} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('RA-01')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /PM Approve/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /PM Approve/i }));

    await waitFor(() => {
      expect(mockedApi.post).toHaveBeenCalledWith(
        '/billing/projects/proj-1/ra-bills/bill-1/approve',
        expect.any(Object)
      );
    });
  });
});
