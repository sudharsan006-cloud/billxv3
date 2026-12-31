import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nextProvider } from 'react-i18next';
import axe from 'axe-core';
import i18n from '../i18n';
import { AuthProvider } from '../context/AuthContext';
import { MasterDataPage } from '../features/masters/MasterDataPage';
import { api } from '../api/client';

vi.mock('../api/client', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } },
  },
}));

const mockedApi = api as unknown as {
  get: ReturnType<typeof vi.fn>;
  post: ReturnType<typeof vi.fn>;
  put: ReturnType<typeof vi.fn>;
  patch: ReturnType<typeof vi.fn>;
  delete: ReturnType<typeof vi.fn>;
};

const adminUser = {
  id: 'u-admin',
  name: 'System Admin',
  email: 'admin@billxv3.com',
  role: 'ADMIN' as const,
  preferredLanguage: 'en' as const,
  organizationId: 'org-1',
  organizationName: 'BillX Infra',
  permissions: [],
};

const sampleCustomer = {
  id: 'org-cust-1',
  tenantOrganizationId: 'org-1',
  organizationName: 'Vaigai Infra Developers Pvt Ltd',
  organizationType: 'CUSTOMER',
  panNumber: 'AABCV4512K',
  gstNumber: '33AABCV4512K1Z5',
  contactPerson: 'Senthil Nathan',
  mobileNumber: '+91 9842156780',
  email: 'billing@vaigaiinfra.in',
  addressLine1: '42 Bypass Road',
  addressLine2: 'Vandiyur',
  city: 'Madurai',
  pincode: '625020',
  stateCode: 'TN',
  isRetention: true,
  retentionPct: 5,
  isTds: true,
  tdsPct: 2,
  comments: '5% retention held until 12-month DLP closes.',
  status: 'ACTIVE',
  createdById: 'u-admin',
  updatedById: 'u-admin',
  createdAt: '2026-04-01T00:00:00.000Z',
  updatedAt: '2026-12-16T00:00:00.000Z',
  createdBy: { id: 'u-admin', name: 'System Admin', role: 'ADMIN' },
  updatedBy: { id: 'u-admin', name: 'System Admin', role: 'ADMIN' },
  attachments: [
    {
      id: 'att-1',
      documentType: 'COMPANY_PROSPECTUS',
      fileName: 'vaigai-company-prospectus.pdf',
      mimeType: 'application/pdf',
      fileSizeBytes: 2453600,
      storageKey: 'organizations/org-1/org-cust-1/vaigai.pdf',
      uploadedAt: '2026-12-16T00:00:00.000Z',
    },
  ],
  references: {
    projectsCount: 1,
    contractsCount: 1,
    raBillsCount: 2,
    vendorsCount: 0,
    purchaseOrdersCount: 0,
    grnsCount: 0,
    expensesCount: 0,
    equipmentCount: 0,
    workersCount: 0,
    manpowerLogsCount: 0,
    totalReferences: 4,
    hasFinancialTransactions: true,
  },
};

const sampleSupplier = {
  ...sampleCustomer,
  id: 'org-sup-1',
  organizationName: 'Deccan ReadyMix Suppliers',
  organizationType: 'SUPPLIER',
  panNumber: 'AABCD3310M',
  gstNumber: '29AABCD3310M1Z9',
  contactPerson: 'Raghavendra Rao',
  mobileNumber: '+91 9845099887',
  stateCode: 'KA',
  city: 'Bengaluru',
  pincode: '560058',
  isRetention: false,
  retentionPct: null,
  isTds: false,
  tdsPct: null,
  attachments: [],
};

async function runA11y(container: HTMLElement) {
  const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
  expect(results.violations).toEqual([]);
}

function renderMasterOrganizations() {
  return render(
    <I18nextProvider i18n={i18n}>
      <AuthProvider>
        <MemoryRouter initialEntries={['/masters/organizations']}>
          <Routes>
            <Route path="/masters/organizations" element={<MasterDataPage />} />
            <Route path="/masters" element={<MasterDataPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </I18nextProvider>
  );
}

describe('Organization Address Detail — PDF Layout, Conditional Deductions, Delete Protection & A11y', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    localStorage.setItem('billx_v3_user', JSON.stringify(adminUser));
    localStorage.setItem('billx_v3_token', 'test-token');
    await i18n.changeLanguage('en');

    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/v1/organizations/reports/summary') {
        return Promise.resolve({
          data: {
            success: true,
            data: {
              customerBillingSummary: [],
              supplierPurchaseSummary: [],
              contractorSummary: [],
            },
          },
        });
      }
      if (url.startsWith('/v1/organizations/org-cust-1')) {
        return Promise.resolve({ data: { success: true, data: sampleCustomer } });
      }
      if (url === '/v1/organizations') {
        return Promise.resolve({
          data: {
            success: true,
            data: [sampleCustomer, sampleSupplier],
            pagination: { page: 1, pageSize: 6, totalCount: 2, totalPages: 1 },
            summary: {
              totalOrganizations: 2,
              customerRetentionTdsCount: 1,
              statesCount: 2,
              statesBreakdown: [
                { stateCode: 'TN', count: 1 },
                { stateCode: 'KA', count: 1 },
              ],
              complianceAttachmentsCount: 1,
            },
          },
        });
      }
      return Promise.resolve({ data: { success: true, data: [] } });
    });
  });

  it('renders Page 1 Directory matching PDF design with KPIs, 9-column table, and passes axe-core A11y', async () => {
    const { container } = renderMasterOrganizations();

    await waitFor(() => {
      expect(screen.getByText('Vaigai Infra Developers Pvt Ltd')).toBeInTheDocument();
    });

    expect(screen.getByText('TOTAL ORGANIZATIONS')).toBeInTheDocument();
    expect(screen.getByText('CUSTOMERS (RETENTION & TDS)')).toBeInTheDocument();
    expect(screen.getByText('COMPLIANCE ATTACHMENTS')).toBeInTheDocument();
    expect(screen.getByText('Yes (5.00%)')).toBeInTheDocument();
    expect(screen.getByText('2.00%')).toBeInTheDocument();
    expect(screen.getByText('Deccan ReadyMix Suppliers')).toBeInTheDocument();

    await runA11y(container);
  });

  it('shows Customer Billing Deductions ONLY for Type=Customer and prompts confirmation when switching Type away from Customer', async () => {
    const { container } = renderMasterOrganizations();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '+ Add Organization' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '+ Add Organization' }));

    // Customer Billing Deductions callout is visible by default because Type defaults to CUSTOMER
    expect(
      screen.getByText(/CUSTOMER BILLING DEDUCTIONS \(DISPLAYED ONLY WHEN TYPE = CUSTOMER\)/i)
    ).toBeInTheDocument();

    // Check Retention and enter 5.00
    const retCheckbox = screen.getByLabelText('Retention');
    fireEvent.click(retCheckbox);
    const retInput = screen.getByLabelText('Retention %');
    fireEvent.change(retInput, { target: { value: '5.00' } });

    // Supplier option is excluded from Organization Address Detail, Status * field & blank Document Label (no Document Type) are shown
    const typeSelect = screen.getByLabelText(/Type \*/i) as HTMLSelectElement;
    expect(Array.from(typeSelect.options).map((o) => o.value)).not.toContain('SUPPLIER');
    expect(screen.getByLabelText(/Status \*/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Document Type/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Mode Switcher/i)).not.toBeInTheDocument();

    // Switching Type from CUSTOMER -> MAIN_CONTRACTOR shows confirmation dialog before clearing values
    fireEvent.change(typeSelect, { target: { value: 'MAIN_CONTRACTOR' } });

    expect(
      screen.getByText(/Changing Organization Type away from Customer will clear/i)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Confirm Change & Clear Deductions/i }));

    expect(
      screen.queryByText(/CUSTOMER BILLING DEDUCTIONS \(DISPLAYED ONLY WHEN TYPE = CUSTOMER\)/i)
    ).not.toBeInTheDocument();

    await runA11y(container);
  });

  it('keeps Delete standalone from Active/Inactive status toggle across list and form', async () => {
    mockedApi.delete.mockRejectedValueOnce({
      response: {
        status: 409,
        data: {
          code: 'REFERENCED_IN_TRANSACTIONS',
          canDeactivate: true,
          references: sampleCustomer.references,
          error: 'Cannot delete referenced organization. Mark it Inactive instead.',
        },
      },
    });
    mockedApi.patch.mockResolvedValueOnce({
      data: { success: true, data: { ...sampleCustomer, status: 'INACTIVE' } },
    });

    renderMasterOrganizations();

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Delete Vaigai Infra Developers Pvt Ltd' })
      ).toBeInTheDocument();
    });

    // Separate Status toggle sits on the status side
    fireEvent.click(
      screen.getByRole('button', { name: /Set status for Vaigai Infra Developers Pvt Ltd to Inactive/i })
    );
    await waitFor(() => {
      expect(mockedApi.patch).toHaveBeenCalledWith(
        '/v1/organizations/org-cust-1/status',
        { status: 'INACTIVE' }
      );
    });

    // Delete stands alone without Deactivate buttons mixed in
    fireEvent.click(
      screen.getByRole('button', { name: 'Delete Vaigai Infra Developers Pvt Ltd' })
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Confirm Delete' })).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /Deactivate Record/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Mode Switcher/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));

    await waitFor(() => {
      expect(
        screen.getByText(/Cannot delete referenced organization/i)
      ).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /Deactivate Instead/i })).not.toBeInTheDocument();
  });
});
