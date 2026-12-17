import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nextProvider } from 'react-i18next';
import axe from 'axe-core';
import i18n from '../i18n';
import { AuthProvider } from '../context/AuthContext';
import { AppShell } from '../components/AppShell';
import { CompanyPoolPage } from '../features/pool/CompanyPoolPage';
import { InventoryPage } from '../features/inventory/InventoryPage';
import { BoqPage } from '../features/boq/BoqPage';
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
  patch: ReturnType<typeof vi.fn>;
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
  const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
  expect(results.violations).toEqual([]);
}

describe('BillX V3.1 Frontend Pool, Project Selector, Manual BOQ & Test B Inventory Accessibility', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    localStorage.setItem('billx_v3_user', JSON.stringify(adminUser));
    localStorage.setItem('billx_v3_token', 'test-token');
    localStorage.setItem('billx_v3_project', 'proj-x');
    await i18n.changeLanguage('en');

    mockedApi.post.mockResolvedValue({ data: { success: true } });
    mockedApi.patch.mockResolvedValue({ data: { success: true } });
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/projects' || url.startsWith('/projects?')) {
        return Promise.resolve({
          data: {
            success: true,
            data: [
              { id: 'proj-x', code: 'NH-45', name: 'NH-45 Bypass', projectType: 'ROADS', contractValue: 50000000 },
              { id: 'proj-y', code: 'BLD-02', name: 'Hospital Annex', projectType: 'BUILDINGS', contractValue: 25000000 },
            ],
          },
        });
      }
      if (url === '/projects/proj-x') {
        return Promise.resolve({
          data: { success: true, data: { id: 'proj-x', code: 'NH-45', name: 'NH-45 Bypass', projectType: 'ROADS' } },
        });
      }
      if (url === '/pool/materials') {
        return Promise.resolve({
          data: {
            success: true,
            data: [
              {
                id: 'pm-1',
                code: 'CEM-OPC',
                name: 'OPC 53 Cement',
                nameTa: null,
                category: 'Cement',
                unit: 'BAG',
                standardRate: 400,
                reorderLevel: 50,
                companyPurchasedQty: 1000,
                totalAllocatedOutQty: 700,
                returnedToCompanyQty: 50,
                companyRemainingQty: 350,
                avgUnitRate: 400,
                lowStock: false,
              },
            ],
          },
        });
      }
      if (url === '/pool/equipment') {
        return Promise.resolve({
          data: {
            success: true,
            summary: { totalCount: 10, allocatedCount: 9, maintenanceCount: 0, brokenCount: 0, unallocatedCount: 1, availableCount: 1 },
            data: [
              {
                id: 'eq-1',
                assetCode: 'LOR-001',
                name: 'Tipper Lorry 1',
                make: 'Tata',
                model: 'Prima',
                capacity: '16 Cum',
                ownership: 'OWNED',
                hourlyRate: 1800,
                status: 'ACTIVE',
                activeAllocation: { id: 'a1', projectId: 'proj-x', assignedFrom: '2026-12-01', assignedTo: null, project: { id: 'proj-x', code: 'NH-45', name: 'NH-45 Bypass' } },
              },
            ],
          },
        });
      }
      if (url === '/pool/workers') {
        return Promise.resolve({
          data: {
            success: true,
            data: [
              { id: 'w1', employeeCode: 'WRK-01', name: 'Senthil Kumar', nameTa: null, skill: 'Mason', dailyWageRate: 950, phone: '9876543210', status: 'ASSIGNED', allocations: [] },
            ],
          },
        });
      }
      if (url === '/pool/transactions') {
        return Promise.resolve({
          data: {
            success: true,
            data: [
              {
                id: 'tx-1',
                movementType: 'SITE_ISSUE',
                quantityDelta: '-200',
                totalCost: '80000',
                isReversed: false,
                remarks: 'Footing PCC',
                occurredAt: '2026-12-10T10:00:00Z',
                material: { code: 'CEM-OPC', name: 'OPC 53 Cement', unit: 'BAG' },
                project: { code: 'NH-45', name: 'NH-45 Bypass' },
              },
            ],
          },
        });
      }
      if (url.includes('/inventory/projects/proj-x/materials')) {
        return Promise.resolve({
          data: {
            success: true,
            data: [
              {
                id: 'pm-1',
                code: 'CEM-OPC',
                name: 'OPC 53 Cement',
                nameTa: null,
                category: 'Cement',
                unit: 'BAG',
                isCompanyPool: true,
                standardRate: 400,
                reorderLevel: 50,
                allocatedQty: 400,
                receivedQty: 350,
                consumedQty: 200,
                returnedQty: 50,
                wastedQty: 10,
                remainingQty: 90,
                currentStock: 90,
                avgUnitRate: 400,
                issuedQty: 200,
                wastePct: 4.76,
                deliveryDiscrepancyQty: 50,
                hasDiscrepancyAlert: true,
                lowStock: false,
              },
            ],
          },
        });
      }
      if (url.includes('/inventory/projects/proj-x/ledger')) {
        return Promise.resolve({
          data: {
            success: true,
            data: [
              {
                id: 'tx-1',
                movementType: 'SITE_ISSUE',
                quantityDelta: '-200',
                unitRate: '400',
                totalCost: '80000',
                isReversed: false,
                remarks: 'Accidental double entry',
                occurredAt: '2026-12-10T10:00:00Z',
                material: { code: 'CEM-OPC', name: 'OPC 53 Cement', unit: 'BAG' },
              },
            ],
          },
        });
      }
      if (url.startsWith('/boq/default-sections/')) {
        return Promise.resolve({
          data: {
            success: true,
            data: [
              { code: 'RD-01', title: '1. Site Clearing & Earthwork', titleTa: 'மண் வேலை' },
              { code: 'RD-03', title: '3. Bituminous Courses (DBM & BC)', titleTa: 'தார் சாலை' },
            ],
          },
        });
      }
      if (url.includes('/boq/projects/proj-x/items')) {
        return Promise.resolve({ data: { success: true, version: null, data: [] } });
      }
      if (url.includes('/boq/projects/proj-x/versions')) {
        return Promise.resolve({ data: { success: true, data: [] } });
      }
      return Promise.resolve({ data: { success: true, data: [] } });
    });
  });

  it('renders AppShell sticky project selector and Company Pool nav link without a11y violations', async () => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/pool']}>
            <AppShell>
              <CompanyPoolPage />
            </AppShell>
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    await waitFor(() => expect(screen.getByLabelText(/Active Project/i)).toBeInTheDocument());
    expect(screen.getAllByText(/Company Pool/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/CEM-OPC/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/350 BAG/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: /Fleet & Lorries/i }));
    await waitFor(() => expect(screen.getAllByText(/LOR-001/).length).toBeGreaterThan(0));

    await runA11y(container);
  });

  it('renders InventoryPage Test B breakdown columns, Discrepancy badge, and Undo reversal button without a11y violations', async () => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/projects/proj-x/inventory']}>
            <Routes>
              <Route path="/projects/:projectId/inventory" element={<InventoryPage />} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    await waitFor(() => expect(screen.getByText('90 BAG')).toBeInTheDocument());
    expect(screen.getByText('400')).toBeInTheDocument();
    expect(screen.getByText('350')).toBeInTheDocument();
    expect(screen.getByText('Discrepancy: 50')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Vendors & Ledger/i }));
    await waitFor(() => expect(screen.getByRole('button', { name: /Undo/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Undo/i }));
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Confirm/i }));
    await waitFor(() => expect(mockedApi.post).toHaveBeenCalledWith('/pool/transactions/tx-1/reverse', undefined));

    await runA11y(container);
  });

  it('supports BoqPage Manual BOQ Editor with project-type default sections without file upload or a11y violations', async () => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/projects/proj-x/boq']}>
            <Routes>
              <Route path="/projects/:projectId/boq" element={<BoqPage />} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    await waitFor(() => expect(screen.getByRole('button', { name: /Manual BOQ Editor/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Manual BOQ Editor/i }));

    await waitFor(() => expect(screen.getByDisplayValue('1. Site Clearing & Earthwork')).toBeInTheDocument());
    const descInputs = screen.getAllByPlaceholderText(/Enter work description/i);
    fireEvent.change(descInputs[0], { target: { value: 'Roadway excavation in ordinary soil' } });

    fireEvent.click(screen.getByRole('button', { name: /Save Manual BOQ/i }));
    await waitFor(() =>
      expect(mockedApi.post).toHaveBeenCalledWith(
        '/boq/projects/proj-x/manual-save',
        expect.objectContaining({ makeBaseline: true })
      )
    );

    await runA11y(container);
  });
});
