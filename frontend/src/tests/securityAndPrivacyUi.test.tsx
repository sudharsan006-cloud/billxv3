import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { AuthProvider } from '../context/AuthContext';
import { CompanyPoolPage } from '../features/pool/CompanyPoolPage';
import { InventoryPage } from '../features/inventory/InventoryPage';
import { FleetPage } from '../features/fleet/FleetPage';
import { AssistantDrawer } from '../features/assistant/AssistantDrawer';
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

const storekeeperNoVal = {
  id: 'sk-1',
  name: 'Site Storekeeper',
  email: 'sk@billxv3.com',
  role: 'STOREKEEPER' as const,
  preferredLanguage: 'en' as const,
  organizationId: 'org-1',
  organizationName: 'BillX Infra',
  permissions: [
    'project:read',
    'pool:read',
    'inventory:read',
    'fleet:read',
    'fleet:manage',
  ],
};

describe('Security & Privacy UI Rules (REDACTED Displays + External AI Disclosure)', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    localStorage.clear();
    localStorage.setItem('billx_v3_user', JSON.stringify(storekeeperNoVal));
    localStorage.setItem('billx_v3_token', 'tok-sk');
    await i18n.changeLanguage('en');

    Element.prototype.scrollIntoView = vi.fn();
  });

  it('Step 3: displays REDACTED (never ₹0 or NaN) on pool/project material history, spare parts, and maintenance when redacted', async () => {
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/projects') {
        return Promise.resolve({
          data: { success: true, data: [{ id: 'p1', code: 'P-01', name: 'Highway' }] },
        });
      }
      if (url === '/pool/materials') {
        return Promise.resolve({
          data: {
            success: true,
            valuationRedacted: true,
            data: [
              {
                id: 'pm-1',
                code: 'CEM-01',
                name: 'Cement',
                nameTa: null,
                category: 'Cement',
                unit: 'BAG',
                standardRate: null,
                reorderLevel: 10,
                companyPurchasedQty: 50,
                totalAllocatedOutQty: 0,
                returnedToCompanyQty: 0,
                companyRemainingQty: 50,
                avgUnitRate: null,
                stockValue: null,
                lowStock: false,
              },
            ],
          },
        });
      }
      if (url === '/pool/materials/pm-1/history') {
        return Promise.resolve({
          data: {
            success: true,
            financialRedacted: true,
            data: {
              material: {
                id: 'pm-1',
                code: 'CEM-01',
                name: 'Cement',
                nameTa: null,
                category: 'Cement',
                unit: 'BAG',
                standardRate: null,
                reorderLevel: 10,
              },
              summary: {
                companyPurchasedQty: 50,
                totalAllocatedOutQty: 0,
                returnedToCompanyQty: 0,
                purchaseReturnQty: 0,
                companyReconciledDelta: 0,
                companyRemainingQty: 50,
                avgUnitRate: null,
              },
              allocations: [],
              ledger: [
                {
                  id: 'pl-1',
                  movementType: 'OPENING',
                  quantityDelta: '50',
                  unitRate: null,
                  taxableAmount: null,
                  gstAmount: null,
                  totalCost: null,
                  remarks: 'Opening',
                  occurredAt: '2026-06-01T00:00:00Z',
                  material: { code: 'CEM-01', name: 'Cement', unit: 'BAG' },
                },
              ],
            },
          },
        });
      }
      if (url === '/pool/maintenance') {
        return Promise.resolve({
          data: {
            success: true,
            data: [
              {
                id: 'pmt-1',
                maintenanceType: 'PREVENTIVE',
                status: 'COMPLETED',
                serviceDate: '2026-06-01',
                description: 'Oil filter replacement',
                cost: null,
                equipment: { assetCode: 'EX-01', name: 'Excavator' },
              },
            ],
          },
        });
      }
      if (url === '/inventory/projects/p1/materials') {
        return Promise.resolve({
          data: {
            success: true,
            financialRedacted: true,
            data: [
              {
                id: 'mat-p1',
                code: 'AGG-01',
                name: 'Aggregate',
                nameTa: null,
                category: 'Aggregates',
                unit: 'CUM',
                standardRate: null,
                reorderLevel: 10,
                currentStock: 25,
                avgUnitRate: null,
                issuedQty: 5,
                wastePct: 0,
                lowStock: false,
              },
            ],
          },
        });
      }
      if (url === '/inventory/projects/p1/materials/mat-p1/history') {
        return Promise.resolve({
          data: {
            success: true,
            financialRedacted: true,
            data: {
              material: { id: 'mat-p1', code: 'AGG-01', name: 'Aggregate', unit: 'CUM', isCompanyPool: false },
              summary: { avgUnitRate: null, totalIssuedCost: null, totalWastedCost: null },
              ledger: [
                {
                  id: 'l-p1',
                  movementType: 'SITE_ISSUE',
                  quantityDelta: '-5',
                  unitRate: null,
                  totalCost: null,
                  remarks: 'Road base',
                  occurredAt: '2026-06-02T00:00:00Z',
                },
              ],
            },
          },
        });
      }
      if (url === '/fleet/projects/p1/spare-parts') {
        return Promise.resolve({
          data: {
            success: true,
            financialRedacted: true,
            data: [{ id: 'sp-1', partCode: 'SP-01', name: 'Air Filter', unit: 'NOS', stockQty: 4, unitCost: null, lowStock: false }],
          },
        });
      }
      return Promise.resolve({ data: { success: true, data: [] } });
    });

    // 1. CompanyPoolPage: History modal & Maintenance cost show REDACTED, never ₹0 or NaN
    const poolView = render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/pool']}>
            <CompanyPoolPage />
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    await waitFor(() => expect(screen.getByText('CEM-01')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /^History$/i }));
    await waitFor(() => {
      const dialog = screen.getByRole('dialog');
      expect(dialog.textContent).toContain('REDACTED');
      expect(dialog.textContent).not.toMatch(/₹0\b|NaN/);
    });
    fireEvent.click(screen.getByRole('button', { name: /Close/i }));

    fireEvent.click(screen.getByRole('button', { name: /Maintenance/i }));
    await waitFor(() => expect(screen.getByText('Oil filter replacement')).toBeInTheDocument());
    expect(screen.queryByText('₹0')).not.toBeInTheDocument();
    expect(screen.getAllByText('REDACTED').length).toBeGreaterThan(0);
    poolView.unmount();

    // 2. InventoryPage: Project Material History modal shows REDACTED, never ₹0 or NaN
    const invView = render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/projects/p1/inventory']}>
            <Routes>
              <Route path="/projects/:projectId/inventory" element={<InventoryPage />} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    await waitFor(() => expect(screen.getByText('AGG-01')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /^History$/i }));
    await waitFor(() => {
      const dialog = screen.getByRole('dialog');
      expect(dialog.textContent).toContain('REDACTED');
      expect(dialog.textContent).not.toMatch(/₹0\b|NaN/);
    });
    invView.unmount();

    // 3. FleetPage: Spare parts unitCost shows REDACTED, never ₹0 or NaN
    render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/projects/p1/fleet']}>
            <Routes>
              <Route path="/projects/:projectId/fleet" element={<FleetPage />} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: /Maintenance & Spares/i }));
    await waitFor(() => expect(screen.getByText('SP-01')).toBeInTheDocument());
    const fleetBodyText = document.body.textContent || '';
    expect(fleetBodyText).toContain('REDACTED');
    expect(fleetBodyText).not.toMatch(/₹0\b|NaN/);
  });

  it('Step 4: AssistantDrawer shows external AI service notice in en and ta ONLY when AI mode is active', async () => {
    // 1. Direct DB Mode (aiEnabled: false) -> notice MUST NOT show
    mockedApi.get.mockResolvedValueOnce({
      data: { success: true, data: { aiEnabled: false, providersConfigured: [] } },
    });

    const directRender = render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter>
            <AssistantDrawer activeProjectId="p1" activeProjectCode="P-01" />
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: /Open BillX Assistant/i }));
    await waitFor(() => expect(screen.getByText(/Direct DB Mode/i)).toBeInTheDocument());
    expect(
      screen.queryByText(/Your question is sent to an external AI service/i)
    ).not.toBeInTheDocument();
    directRender.unmount();

    // 2. AI Mode (aiEnabled: true) in English -> notice MUST show
    mockedApi.get.mockResolvedValueOnce({
      data: { success: true, data: { aiEnabled: true, providersConfigured: ['groq'] } },
    });
    const aiEnRender = render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter>
            <AssistantDrawer activeProjectId="p1" activeProjectCode="P-01" />
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: /Open BillX Assistant/i }));
    await waitFor(() =>
      expect(
        screen.getByText(/Your question is sent to an external AI service/i)
      ).toBeInTheDocument()
    );
    aiEnRender.unmount();

    // 3. AI Mode (aiEnabled: true) in Tamil -> Tamil notice MUST show
    localStorage.setItem(
      'billx_v3_user',
      JSON.stringify({ ...storekeeperNoVal, preferredLanguage: 'ta' })
    );
    await i18n.changeLanguage('ta');
    mockedApi.get.mockResolvedValueOnce({
      data: { success: true, data: { aiEnabled: true, providersConfigured: ['gemini'] } },
    });
    render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter>
            <AssistantDrawer activeProjectId="p1" activeProjectCode="P-01" />
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: /BillX உதவியாளரைத் திற/i }));
    await waitFor(() =>
      expect(screen.getByText(/வெளிப்புற AI சேவைக்கு அனுப்பப்படும்/i)).toBeInTheDocument()
    );
  });
});
