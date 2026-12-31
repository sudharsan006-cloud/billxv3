import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { AuthProvider } from '../context/AuthContext';
import { BillingPage } from '../features/billing/BillingPage';
import { api } from '../api/client';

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

const finUser = {
  id: 'fin-1',
  name: 'Lakshmi Finance',
  email: 'finance@billxv3.com',
  role: 'FINANCIER' as const,
  preferredLanguage: 'en' as const,
  organizationId: 'org-1',
  organizationName: 'BillX Infra',
  permissions: [
    'boq:read',
    'rabill:read',
    'rabill:comment',
    'rabill:finance:approve',
    'rabill:payment:record',
  ],
};

const invUser = {
  id: 'inv-1',
  name: 'Suresh Investor',
  email: 'investor@billxv3.com',
  role: 'INVESTOR' as const,
  preferredLanguage: 'en' as const,
  organizationId: 'org-1',
  organizationName: 'BillX Infra',
  permissions: ['boq:read', 'rabill:read', 'rabill:comment'],
};

const adminUser = {
  id: 'adm-1',
  name: 'Rajesh Admin',
  email: 'admin@billxv3.com',
  role: 'ADMIN' as const,
  preferredLanguage: 'en' as const,
  organizationId: 'org-1',
  organizationName: 'BillX Infra',
  permissions: [
    'boq:read',
    'rabill:read',
    'rabill:create',
    'rabill:submit',
    'rabill:pm:approve',
    'rabill:finance:approve',
    'rabill:comment',
    'rabill:payment:record',
  ],
};

function makeBill(overrides: Record<string, unknown> = {}) {
  return {
    id: 'bill-1',
    raNumber: 1,
    raCode: 'RA-01',
    stage: 'SUBMITTED',
    billPeriodFrom: '2026-12-01',
    billPeriodTo: '2026-12-15',
    submittedAt: '2026-12-15T10:00:00Z',
    basicThisBill: '50000',
    basicUptoDate: '50000',
    escalationAmount: '0',
    extraItemsAmount: '0',
    sgstAmount: '4500',
    cgstAmount: '4500',
    igstAmount: '0',
    grossAmount: '59000',
    retentionAmount: '2950',
    tdsAmount: '1000',
    labourCessAmount: '590',
    totalDeductions: '4540',
    netPayable: '54460',
    certifiedAmount: '0',
    paidAmount: '0',
    approvals: [],
    items: [],
    ...overrides,
  };
}

function setupBillMock(bill: Record<string, unknown>) {
  mockedApi.get.mockImplementation((url: string) => {
    if (url.includes('/boq/projects/')) {
      return Promise.resolve({
        data: {
          success: true,
          data: [
            {
              id: 'boq-1',
              itemCode: 'EW-01',
              description: 'Earthwork Excavation',
              unit: 'CUM',
              unitRate: 500,
              qtyUptoPrev: 0,
              qtyThisPeriod: 100,
            },
          ],
        },
      });
    }
    if (url.includes('/ra-bills/bill-1')) {
      return Promise.resolve({ data: { success: true, data: bill } });
    }
    if (url.includes('/ra-bills')) {
      return Promise.resolve({ data: { success: true, data: [bill] } });
    }
    return Promise.resolve({ data: { success: true, data: [] } });
  });
}

function renderBilling() {
  return render(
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
}

describe('Step 3: RA Billing Screen Two-Step Approvals & Visibility', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await i18n.changeLanguage('en');
  });

  it('shows Submit only for BILLABLE (never REJECTED), and renders wizard without rate input', async () => {
    localStorage.setItem('billx_v3_user', JSON.stringify(pmUser));
    setupBillMock(makeBill({ stage: 'REJECTED' }));
    renderBilling();

    await waitFor(() => expect(screen.getByText('RA-01')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /Submit for Approval/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Return \/ Reject/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Create RA Bill/i }));
    await waitFor(() => expect(screen.getByText('EW-01')).toBeInTheDocument());
    expect(screen.queryByLabelText(/rate/i)).not.toBeInTheDocument();
  });

  it('shows PM Approve on SUBMITTED before PM approval, and Finance Approve after PM approval', async () => {
    localStorage.setItem('billx_v3_user', JSON.stringify(adminUser));
    setupBillMock(makeBill({ stage: 'SUBMITTED', approvals: [] }));
    const view = renderBilling();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^PM Approve$/i })).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /^Finance Approve$/i })).not.toBeInTheDocument();
    view.unmount();

    localStorage.setItem('billx_v3_user', JSON.stringify(finUser));
    setupBillMock(
      makeBill({
        stage: 'SUBMITTED',
        submittedAt: '2026-12-15T10:00:00Z',
        approvals: [
          {
            id: 'ap-pm',
            action: 'PM_APPROVE',
            actorRole: 'PROJECT_MANAGER',
            comment: 'PM checked',
            createdAt: '2026-12-15T11:00:00Z',
          },
        ],
      })
    );
    renderBilling();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Finance Approve$/i })).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /^PM Approve$/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Return \/ Reject/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Record Payment/i })).not.toBeInTheDocument();
  });

  it('blocks Investor from seeing Reject button and shows Payment only for APPROVED / PARTIALLY_PAID', async () => {
    localStorage.setItem('billx_v3_user', JSON.stringify(invUser));
    setupBillMock(makeBill({ stage: 'SUBMITTED', approvals: [] }));
    const view = renderBilling();

    await waitFor(() => expect(screen.getByRole('button', { name: /Add Review Comment/i })).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /Return \/ Reject/i })).not.toBeInTheDocument();
    view.unmount();

    localStorage.setItem('billx_v3_user', JSON.stringify(finUser));
    setupBillMock(makeBill({ stage: 'PARTIALLY_PAID', paidAmount: '10000' }));
    renderBilling();

    await waitFor(() => expect(screen.getByRole('button', { name: /Record Payment/i })).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /Return \/ Reject/i })).not.toBeInTheDocument();
  });

  it('surfaces initial load and action errors from the server', async () => {
    localStorage.setItem('billx_v3_user', JSON.stringify(pmUser));
    mockedApi.get.mockRejectedValueOnce({
      response: { data: { error: 'Database unavailable for RA bills' } },
    });
    mockedApi.get.mockResolvedValueOnce({ data: { success: true, data: [] } });
    renderBilling();

    await waitFor(() => {
      expect(screen.getByText(/Database unavailable for RA bills/i)).toBeInTheDocument();
    });
  });

  it('does not send certifiedAmount of 0 when Finance approves without entering an amount', async () => {
    localStorage.setItem('billx_v3_user', JSON.stringify(finUser));
    mockedApi.post.mockResolvedValueOnce({ data: { success: true } });
    setupBillMock(
      makeBill({
        stage: 'SUBMITTED',
        submittedAt: '2026-12-15T10:00:00Z',
        approvals: [
          {
            id: 'ap-pm',
            action: 'PM_APPROVE',
            actorRole: 'PROJECT_MANAGER',
            comment: 'PM checked',
            createdAt: '2026-12-15T11:00:00Z',
          },
        ],
      })
    );
    renderBilling();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Finance Approve$/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /^Finance Approve$/i }));

    await waitFor(() => {
      expect(mockedApi.post).toHaveBeenCalledWith(
        '/billing/projects/proj-1/ra-bills/bill-1/approve',
        expect.not.objectContaining({ certifiedAmount: 0 })
      );
    });
  });

  it('links selected verified measurementIds when creating an RA Bill from the wizard', async () => {
    localStorage.setItem(
      'billx_v3_user',
      JSON.stringify({
        ...pmUser,
        permissions: [...pmUser.permissions, 'measurement:read'],
      })
    );
    mockedApi.post.mockResolvedValueOnce({ data: { success: true, data: { id: 'bill-new' } } });
    mockedApi.get.mockImplementation((url: string) => {
      if (url.includes('/boq/projects/')) {
        return Promise.resolve({
          data: {
            success: true,
            data: [
              {
                id: 'boq-1',
                lineageId: 'lin-1',
                itemCode: 'DSR-16.1',
                description: 'Subgrade preparation',
                unit: 'SQM',
                unitRate: 45,
                qtyUptoPrev: 0,
                qtyThisPeriod: 10,
              },
            ],
          },
        });
      }
      if (url.includes('/measurements/projects/')) {
        return Promise.resolve({
          data: {
            success: true,
            data: [
              {
                id: 'meas-1',
                boqItemId: 'boq-1',
                raBillId: null,
                rfiNumber: 'RFI-001',
                measurementDate: '2026-12-20',
                quantity: '10',
                status: 'VERIFIED',
                boqItem: { id: 'boq-1', itemCode: 'DSR-16.1', unit: 'SQM', lineageId: 'lin-1' },
              },
            ],
          },
        });
      }
      if (url.includes('/ra-bills')) {
        return Promise.resolve({ data: { success: true, data: [] } });
      }
      return Promise.resolve({ data: { success: true, data: [] } });
    });

    renderBilling();
    fireEvent.click(await screen.findByRole('button', { name: /Create RA Bill/i }));
    await waitFor(() => expect(screen.getByText(/RFI-001/i)).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /Generate RA Bill/i }));

    await waitFor(() => {
      expect(mockedApi.post).toHaveBeenCalledWith(
        '/billing/projects/proj-1/ra-bills',
        expect.objectContaining({
          items: [
            expect.objectContaining({
              boqItemId: 'boq-1',
              qtyThisBill: 10,
              measurementIds: ['meas-1'],
            }),
          ],
        })
      );
    });
  });
});
