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

const sampleCompanyInvestor = {
  id: 'inv-1',
  tenantOrganizationId: 'org-1',
  organizationName: 'Pandiyan Capital Holdings Pvt Ltd',
  investorType: 'COMPANY',
  panNumber: 'AABCP8912K',
  gstNumber: '33AABCP8912K1Z4',
  contactPerson: 'Subramanian R',
  mobileNumber: '+91 9842104455',
  emailAddress: 'treasury@pandiyancapital.in',
  addressLine1: '14 Anna Nagar Main Road',
  addressLine2City: 'Vandiyur, Madurai – 625020',
  state: 'Tamil Nadu',
  country: 'India',
  tdsApplicable: true,
  tdsPercentage: 10,
  comments: 'Tranche-1 equity partner for Madurai commercial complex.',
  status: 'ACTIVE',
  createdAt: '2026-04-01T00:00:00.000Z',
  updatedAt: '2026-12-16T00:00:00.000Z',
  createdBy: { id: 'u-admin', name: 'System Admin', role: 'ADMIN' },
  updatedBy: { id: 'u-admin', name: 'System Admin', role: 'ADMIN' },
  attachments: [
    {
      id: 'att-inv-1',
      investorId: 'inv-1',
      documentType: 'COMPANY_PROSPECTUS',
      fileName: 'pandiyan-company-prospectus.pdf',
      mimeType: 'application/pdf',
      fileSize: 2202009,
      storageKey: 'investor-attachments/org-1/inv-1/prospectus.pdf',
      uploadedAt: '2026-12-16T00:00:00.000Z',
    },
  ],
  _count: { attachments: 1, investments: 1 },
};

const sampleIndividualInvestor = {
  ...sampleCompanyInvestor,
  id: 'inv-2',
  organizationName: 'Anand Krishnan (HNI)',
  investorType: 'INDIVIDUAL',
  panNumber: 'AFZPK4410D',
  gstNumber: null,
  contactPerson: 'Anand Krishnan',
  mobileNumber: '+91 9447123980',
  emailAddress: 'anand@hni.in',
  state: 'Kerala',
  country: 'India',
  tdsApplicable: false,
  tdsPercentage: null,
  attachments: [],
  _count: { attachments: 0, investments: 0 },
};

async function runA11y(container: HTMLElement) {
  const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
  expect(results.violations).toEqual([]);
}

function renderMasterInvestors() {
  return render(
    <I18nextProvider i18n={i18n}>
      <AuthProvider>
        <MemoryRouter initialEntries={['/masters/investors']}>
          <Routes>
            <Route path="/masters/investors" element={<MasterDataPage />} />
            <Route path="/masters" element={<MasterDataPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </I18nextProvider>
  );
}

describe('Investor Address Detail — PDF Screen Match, Filters, TDS Conditional Config, Delete/Deactivate & A11y', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    localStorage.setItem('billx_v3_user', JSON.stringify(adminUser));
    localStorage.setItem('billx_v3_token', 'test-token');
    await i18n.changeLanguage('en');

    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/v1/investors/inv-1') {
        return Promise.resolve({ data: { success: true, data: sampleCompanyInvestor } });
      }
      if (url === '/v1/investors') {
        return Promise.resolve({
          data: {
            success: true,
            data: [sampleCompanyInvestor, sampleIndividualInvestor],
            pagination: { page: 1, pageSize: 6, totalCount: 2, totalPages: 1 },
            summary: {
              activeInvestorsCount: 2,
              tdsActiveCount: 1,
              configuredTdsRates: ['10.00%'],
              stateCodes: ['TN', 'KL'],
              hasOverseas: false,
              documentsCount: 1,
            },
          },
        });
      }
      return Promise.resolve({ data: { success: true, data: [] } });
    });
  });

  it('renders Page 1 Investor Directory matching PDF design with summary cards, 8-column table, read-only preview, and passes axe-core A11y', async () => {
    const { container } = renderMasterInvestors();

    await waitFor(() => {
      expect(screen.getByText('Pandiyan Capital Holdings Pvt Ltd')).toBeInTheDocument();
    });

    expect(screen.getByText('ACTIVE INVESTORS')).toBeInTheDocument();
    expect(screen.getByText('COMPLIANCE DOCUMENTS')).toBeInTheDocument();
    expect(screen.getByText('Yes (10.00%)')).toBeInTheDocument();
    expect(screen.getByText('Anand Krishnan (HNI)')).toBeInTheDocument();
    expect(screen.getByText('Unregistered')).toBeInTheDocument();
    expect(
      screen.getByText(/READ-ONLY VIEW DRAWER PREVIEW — PANDIYAN CAPITAL HOLDINGS PVT LTD/i)
    ).toBeInTheDocument();

    await runA11y(container);
  });

  it('renders Page 2 Add / Update Screen with TDS % conditional input, Country -> State selection, and 0 A11y violations', async () => {
    const { container } = renderMasterInvestors();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '+ Add Investor' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '+ Add Investor' }));

    expect(
      screen.getByText(/TAX DEDUCTION AT SOURCE \(TDS\) CONFIGURATION/i)
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('TDS %')).not.toBeInTheDocument();

    // Check TDS Applicable -> shows TDS % input
    fireEvent.click(screen.getByLabelText('TDS Applicable'));
    const tdsPctInput = screen.getByLabelText('TDS %') as HTMLInputElement;
    expect(tdsPctInput).toBeInTheDocument();
    fireEvent.change(tdsPctInput, { target: { value: '10.00' } });
    expect(tdsPctInput.value).toBe('10.00');

    // Unchecking clears & hides TDS % input
    fireEvent.click(screen.getByLabelText('TDS Applicable'));
    expect(screen.queryByLabelText('TDS %')).not.toBeInTheDocument();

    // Verify BillX prefix is removed from inside headings and Status select is present on form
    expect(screen.queryByText(/BillX\s*\|/i)).not.toBeInTheDocument();
    const statusSelect = screen.getByLabelText(/Status \*/i) as HTMLSelectElement;
    expect(statusSelect.value).toBe('ACTIVE');
    fireEvent.change(statusSelect, { target: { value: 'INACTIVE' } });
    expect(statusSelect.value).toBe('INACTIVE');

    // Switching Country to Singapore adapts State options cleanly
    fireEvent.change(screen.getByLabelText(/Country \*/i), { target: { value: 'Singapore' } });
    expect(
      (screen.getByLabelText(/State \*/i) as HTMLSelectElement).value
    ).toContain('Singapore');

    await runA11y(container);
  });

  it('allows setting Investor Status to Inactive directly during Edit and sends status payload', async () => {
    mockedApi.put.mockResolvedValueOnce({
      data: { success: true, data: { ...sampleCompanyInvestor, status: 'INACTIVE' } },
    });

    renderMasterInvestors();

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Edit Pandiyan Capital Holdings Pvt Ltd' })
      ).toBeInTheDocument();
    });

    fireEvent.click(
      screen.getByRole('button', { name: 'Edit Pandiyan Capital Holdings Pvt Ltd' })
    );

    await waitFor(() => {
      expect(screen.getByLabelText(/Status \*/i)).toBeInTheDocument();
    });

    expect(screen.queryByText(/Investor Address Detail — View Screen/i)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Status \*/i), { target: { value: 'INACTIVE' } });
    fireEvent.click(screen.getByRole('button', { name: 'Update' }));

    await waitFor(() => {
      expect(mockedApi.put).toHaveBeenCalledWith(
        '/v1/investors/inv-1',
        expect.objectContaining({ status: 'INACTIVE' })
      );
    });
  });

  it('keeps Delete standalone from Active/Inactive status toggle across list and form without Mode Switcher', async () => {
    mockedApi.delete.mockRejectedValueOnce({
      response: {
        status: 409,
        data: {
          code: 'REFERENCED_IN_INVESTMENTS',
          canDeactivate: true,
          error: 'Cannot permanently delete because project investment records reference this investor.',
        },
      },
    });
    mockedApi.patch.mockResolvedValueOnce({
      data: { success: true, data: { ...sampleCompanyInvestor, status: 'INACTIVE' } },
    });

    renderMasterInvestors();

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Delete Pandiyan Capital Holdings Pvt Ltd' })
      ).toBeInTheDocument();
    });

    // Mode Switcher wording is removed; Active/Inactive toggle sits on Status side separately from Delete
    expect(screen.queryByText(/Mode Switcher/i)).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: /Set status for Pandiyan Capital Holdings Pvt Ltd to Inactive/i })
    );
    await waitFor(() => {
      expect(mockedApi.patch).toHaveBeenCalledWith(
        '/v1/investors/inv-1/status',
        { status: 'INACTIVE' }
      );
    });

    // Delete opens standalone Confirm Delete without mixed Deactivate button
    fireEvent.click(
      screen.getByRole('button', { name: 'Delete Pandiyan Capital Holdings Pvt Ltd' })
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Confirm Delete' })).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /Deactivate Record/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Mode Switcher/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));

    await waitFor(() => {
      expect(screen.getByText(/Cannot permanently delete because project investment records/i)).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /Deactivate Instead/i })).not.toBeInTheDocument();
  });

  it('renders blank manual Document Label without Document Type dropdown and stores custom entered label', async () => {
    renderMasterInvestors();

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Edit Pandiyan Capital Holdings Pvt Ltd' })
      ).toBeInTheDocument();
    });

    fireEvent.click(
      screen.getByRole('button', { name: 'Edit Pandiyan Capital Holdings Pvt Ltd' })
    );

    await waitFor(() => {
      expect(
        screen.getByLabelText(/Document Label \(What This File Is About\)/i)
      ).toBeInTheDocument();
    });

    expect(screen.queryByLabelText(/Document Type/i)).not.toBeInTheDocument();

    const labelInput = screen.getByLabelText(
      /Document Label \(What This File Is About\)/i
    ) as HTMLInputElement;
    expect(labelInput.value).toBe('');

    fireEvent.change(labelInput, { target: { value: 'Signed Tranche-1 Investor Deed' } });
    expect(labelInput.value).toBe('Signed Tranche-1 Investor Deed');

    const fileInput = screen.getByLabelText('Upload investor compliance documents') as HTMLInputElement;
    const pdfFile = new File(['%PDF-1.4 dummy'], 'deed.pdf', { type: 'application/pdf' });
    mockedApi.post.mockResolvedValueOnce({ data: { success: true, data: [] } });

    fireEvent.change(fileInput, { target: { files: [pdfFile] } });

    await waitFor(() => {
      expect(mockedApi.post).toHaveBeenCalledWith(
        '/v1/investors/inv-1/attachments',
        expect.any(FormData),
        expect.objectContaining({ headers: { 'Content-Type': 'multipart/form-data' } })
      );
    });

    const sentForm = mockedApi.post.mock.calls.find(
      (c) => c[0] === '/v1/investors/inv-1/attachments'
    )?.[1] as FormData;
    expect(sentForm.get('documentLabels')).toBe('Signed Tranche-1 Investor Deed');
    expect(sentForm.get('documentTypes')).toBeNull();
    expect(labelInput.value).toBe('');
  });
});
