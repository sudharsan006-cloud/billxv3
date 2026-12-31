import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nextProvider } from 'react-i18next';
import axe from 'axe-core';
import i18n from '../i18n';
import { AuthProvider } from '../context/AuthContext';
import { SearchableSelect } from '../components/SearchableSelect';
import { CompanyPoolPage } from '../features/pool/CompanyPoolPage';
import { InventoryPage } from '../features/inventory/InventoryPage';
import { MaterialsInPanel } from '../features/inventory/MaterialsInPanel';
import { InventoryMastersPanel } from '../features/inventory/InventoryMastersPanel';
import { InventoryReportsPanel } from '../features/inventory/InventoryReportsPanel';
import { FleetPage } from '../features/fleet/FleetPage';
import { MasterDataPage } from '../features/masters/MasterDataPage';
import { ManpowerPage } from '../features/manpower/ManpowerPage';
import { AppShell } from '../components/AppShell';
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

const storekeeperUser = {
  id: 'sk1',
  name: 'Site Storekeeper',
  email: 'storekeeper@billxv3.com',
  role: 'STOREKEEPER' as const,
  preferredLanguage: 'en' as const,
  organizationId: 'org1',
  organizationName: 'BillX Infra',
  permissions: ['project:read', 'inventory:read', 'inventory:master:manage', 'inventory:req_po', 'inventory:grn_issue', 'fleet:read', 'fleet:manage', 'fleet:log'],
};

async function runA11y(container: HTMLElement) {
  const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
  expect(results.violations).toEqual([]);
}

describe('BillX V3 Inventory Management Enhancement Frontend & A11y Tests', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    localStorage.setItem('billx_v3_user', JSON.stringify(adminUser));
    localStorage.setItem('billx_v3_token', 'test-token');
    await i18n.changeLanguage('en');

    mockedApi.post.mockResolvedValue({ data: { success: true } });
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/projects') {
        return Promise.resolve({
          data: { success: true, data: [{ id: 'proj-a', code: 'NH-45', name: 'NH-45 Bypass' }] },
        });
      }
      if (url === '/pool/materials') {
        return Promise.resolve({
          data: {
            success: true,
            data: [
              {
                id: 'mat-1',
                code: 'CEM-OPC53',
                name: 'OPC 53 Cement',
                nameTa: null,
                category: 'Cement',
                unit: 'BAG',
                standardRate: 400,
                reorderLevel: 50,
                companyPurchasedQty: 500,
                totalAllocatedOutQty: 400,
                returnedToCompanyQty: 0,
                companyRemainingQty: 100,
                avgUnitRate: 400,
                lowStock: false,
              },
            ],
          },
        });
      }
      if (url === '/inventory/masters/materials') {
        return Promise.resolve({
          data: {
            success: true,
            data: [
              {
                id: 'mat-1',
                code: 'CEM-OPC53',
                name: 'OPC 53 Cement',
                category: 'Cement',
                unit: 'BAG',
                defaultGstRate: 28,
                suggestedRate: 400,
                standardRate: 400,
                reorderLevel: 50,
                isActive: true,
                suppliedBySelectedVendor: true,
              },
            ],
          },
        });
      }
      if (url === '/inventory/masters/vendors') {
        return Promise.resolve({
          data: {
            success: true,
            data: [
              {
                id: 'ven-1',
                vendorCode: 'VND-001',
                name: 'ABC Cement Suppliers',
                gstNumber: '33AAACA1234F1Z5',
                state: 'Tamil Nadu',
                phone: '9876543210',
              },
            ],
          },
        });
      }
      if (url === '/inventory/masters/warehouses') {
        return Promise.resolve({
          data: { success: true, data: [{ id: 'wh-1', code: 'WH-MAIN', name: 'Main Warehouse', locationType: 'CENTRAL', projectId: null }] },
        });
      }
      if (url.includes('/inventory/projects/proj-a/materials')) {
        return Promise.resolve({
          data: {
            success: true,
            financialRedacted: true,
            data: [
              {
                id: 'mat-1',
                code: 'CEM-OPC53',
                name: 'OPC 53 Cement',
                nameTa: null,
                category: 'Cement',
                unit: 'BAG',
                standardRate: null,
                reorderLevel: 50,
                currentStock: 100,
                allocatedQty: 100,
                receivedQty: 100,
                consumedQty: 0,
                returnedQty: 0,
                wastedQty: 0,
                remainingQty: 100,
                avgUnitRate: null,
                issuedQty: 0,
                wastePct: 0,
                lowStock: false,
                isCompanyPool: true,
              },
            ],
          },
        });
      }
      if (url.includes('/inventory/projects/proj-a/ledger')) {
        return Promise.resolve({
          data: {
            success: true,
            data: [
              {
                id: 'tx-1',
                movementType: 'GRN_RECEIPT',
                quantityDelta: '100',
                unitRate: null,
                totalCost: null,
                voucherNumber: 'GRN-01',
                remarks: 'Received',
                occurredAt: '2026-12-19T10:00:00Z',
                material: { code: 'CEM-OPC53', name: 'OPC 53 Cement', unit: 'BAG' },
              },
            ],
          },
        });
      }
      if (url.includes('/fleet/projects/proj-a/equipment')) {
        return Promise.resolve({
          data: {
            success: true,
            data: [
              {
                id: 'eq-1',
                assetCode: 'EXC-01',
                name: 'JCB 3DX Excavator',
                make: 'JCB',
                ownership: 'OWNED',
                isCompanyPool: true,
                hourlyRate: 1800,
                currentMeterHours: 120,
                nextServiceHours: 250,
                status: 'ACTIVE',
                serviceDue: false,
                serviceWarning: false,
                hoursRemaining: 130,
                utilization: {
                  totalProductiveHours: 20,
                  totalIdleHours: 2,
                  totalDowntimeHours: 0,
                  utilizationPct: 90,
                  totalFuelLitres: 100,
                  totalOpCost: 36000,
                },
              },
            ],
          },
        });
      }
      return Promise.resolve({ data: { success: true, data: [] } });
    });
  });

  it('supports keyboard navigation, selection, and clear in SearchableSelect', async () => {
    const onChange = vi.fn();
    render(
      <SearchableSelect
        label="Material"
        placeholder="Search material..."
        value=""
        onChange={onChange}
        options={[
          { value: 'm1', code: 'CEM-OPC53', label: 'OPC 53 Cement', subtitle: 'BAG' },
          { value: 'm2', code: 'STL-12', label: 'TMT Steel 12mm', subtitle: 'KG' },
        ]}
      />
    );
    const input = screen.getByRole('combobox', { name: /Material/i });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'steel' } });
    expect(screen.getByText('TMT Steel 12mm')).toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('m2', expect.objectContaining({ label: 'TMT Steel 12mm' }));
  });

  it('auto-populates material details & GST calculation in Central Materials IN and passes axe-core', async () => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/pool']}>
            <CompanyPoolPage />
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    await waitFor(() => expect(screen.getAllByText('CEM-OPC53').length).toBeGreaterThan(0));
    fireEvent.click(screen.getByRole('button', { name: /Central Materials IN/i }));

    await waitFor(() => expect(screen.getByText(/Multi-Line Materials IN/i)).toBeInTheDocument());

    const vendorInput = screen.getByRole('combobox', { name: /Supplier/i });
    fireEvent.focus(vendorInput);
    await waitFor(() => expect(screen.getAllByText('ABC Cement Suppliers').length).toBeGreaterThan(0));
    fireEvent.click(screen.getAllByText('ABC Cement Suppliers')[0]);

    const rowMatInput = screen.getByRole('combobox', { name: /Row 1 Material/i });
    fireEvent.focus(rowMatInput);
    await waitFor(() => expect(screen.getAllByText('OPC 53 Cement').length).toBeGreaterThan(0));
    fireEvent.click(screen.getAllByText('OPC 53 Cement')[0]);

    await waitFor(() => expect(screen.getAllByText('BAG').length).toBeGreaterThan(0));
    const deliv = screen.getByLabelText(/Delivered \*/i);
    fireEvent.change(deliv, { target: { value: '10' } });

    // 10 * 400 = 4000 taxable + 28% GST (1120) = 5120 total
    await waitFor(() => expect(screen.getAllByText(/5,120/).length).toBeGreaterThan(0));
    await runA11y(container);
  });

  it('redacts financial costs for STOREKEEPER on InventoryPage and passes axe-core', async () => {
    localStorage.setItem('billx_v3_user', JSON.stringify(storekeeperUser));
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/projects/proj-a/inventory']}>
            <Routes>
              <Route path="/projects/:projectId/inventory" element={<InventoryPage />} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    await waitFor(() => expect(screen.getByText(/Financial costs & valuation hidden for Storekeeper role/i)).toBeInTheDocument());
    expect(screen.getByText(/Rate REDACTED/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Stock Movement/i }));
    await waitFor(() => expect(screen.getByText('REDACTED')).toBeInTheDocument());
    await runA11y(container);
  });

  it('supports Returning pool machinery directly from FleetPage', async () => {
    render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/projects/proj-a/fleet']}>
            <Routes>
              <Route path="/projects/:projectId/fleet" element={<FleetPage />} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    await waitFor(() => expect(screen.getByRole('button', { name: /Return to Pool/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Return to Pool/i }));
    await waitFor(() =>
      expect(mockedApi.post).toHaveBeenCalledWith(
        '/pool/equipment/eq-1/return',
        expect.objectContaining({ returnCondition: 'GOOD' })
      )
    );
  });

  it('auto-fills mapped preferredRate, auto-computes rejected qty, and guards Accepted + Rejected > Delivered in MaterialsInPanel', async () => {
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/projects') {
        return Promise.resolve({ data: { success: true, data: [{ id: 'proj-a', code: 'NH-45', name: 'NH-45 Bypass' }] } });
      }
      if (url === '/inventory/masters/warehouses') {
        return Promise.resolve({ data: { success: true, data: [{ id: 'wh-1', code: 'WH-MAIN', name: 'Main Warehouse', locationType: 'CENTRAL', projectId: null }] } });
      }
      if (url === '/inventory/masters/vendors') {
        return Promise.resolve({
          data: {
            success: true,
            data: [{ id: 'ven-1', vendorCode: 'VND-001', name: 'ABC Cement Suppliers', gstNumber: '33AAACA1234F1Z5', state: 'Tamil Nadu', phone: '9876543210' }],
          },
        });
      }
      if (url === '/inventory/masters/materials') {
        return Promise.resolve({
          data: {
            success: true,
            data: [
              {
                id: 'mat-1',
                code: 'CEM-OPC53',
                name: 'OPC 53 Cement',
                category: 'Cement',
                unit: 'BAG',
                defaultGstRate: 28,
                suggestedRate: 400,
                standardRate: 400,
                reorderLevel: 50,
                isActive: true,
                suppliedBySelectedVendor: true,
                mappedVendors: [{ vendorId: 'ven-1', name: 'ABC Cement Suppliers', preferredRate: 395, isPreferred: true }],
              },
            ],
          },
        });
      }
      return Promise.resolve({ data: { success: true, data: [] } });
    });

    render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MaterialsInPanel fixedProjectId="proj-a" />
        </AuthProvider>
      </I18nextProvider>
    );

    const vendorInput = screen.getByRole('combobox', { name: /Supplier/i });
    fireEvent.focus(vendorInput);
    await waitFor(() => expect(screen.getAllByText('ABC Cement Suppliers').length).toBeGreaterThan(0));
    fireEvent.click(screen.getAllByText('ABC Cement Suppliers')[0]);

    const rowMatInput = screen.getByRole('combobox', { name: /Row 1 Material/i });
    fireEvent.focus(rowMatInput);
    await waitFor(() => expect(screen.getAllByText('OPC 53 Cement').length).toBeGreaterThan(0));
    fireEvent.click(screen.getAllByText('OPC 53 Cement')[0]);

    const rateInput = screen.getByLabelText(/Rate \(₹\)/i) as HTMLInputElement;
    await waitFor(() => expect(rateInput.value).toBe('395'));

    const deliv = screen.getByLabelText(/Delivered \*/i) as HTMLInputElement;
    const acc = screen.getByLabelText(/Accepted \*/i) as HTMLInputElement;
    const rej = screen.getByLabelText(/^Rejected$/i) as HTMLInputElement;

    fireEvent.change(deliv, { target: { value: '10' } });
    fireEvent.change(acc, { target: { value: '8' } });
    expect(rej.value).toBe('2');

    fireEvent.change(rej, { target: { value: '5' } });
    expect(screen.getByText(/Accepted \(8\) \+ Rejected \(5\) cannot exceed Delivered quantity \(10\)\./i)).toBeInTheDocument();
  });

  it('adds GST Tax Slabs lookup card in InventoryMastersPanel and formats currency columns in InventoryReportsPanel', async () => {
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/inventory/masters/gst-slabs') {
        return Promise.resolve({ data: { success: true, data: [{ id: 'g-18', name: 'GST 18%', gstPct: 18 }] } });
      }
      if (url === '/inventory/reports/materials') {
        return Promise.resolve({
          data: {
            success: true,
            title: 'Current Stock Summary',
            headers: ['Code', 'Avg Rate', 'Stock Value'],
            keys: ['code', 'avgUnitRate', 'stockValue'],
            data: [
              { code: 'CEM-OPC53', avgUnitRate: 400, stockValue: 12000 },
              { code: 'STL-12', avgUnitRate: 'REDACTED', stockValue: 'REDACTED' },
            ],
          },
        });
      }
      return Promise.resolve({ data: { success: true, data: [] } });
    });

    const { unmount } = render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <InventoryMastersPanel fixedProjectId="proj-a" />
        </AuthProvider>
      </I18nextProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: /Units, Categories, GST & Warehouses/i }));
    await waitFor(() => expect(screen.getByText(/GST Tax Slabs/i)).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText(/GST Slab Name/i), { target: { value: 'GST 5%' } });
    fireEvent.change(screen.getByLabelText(/GST Rate Percentage/i), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: /Add Slab/i }));

    await waitFor(() =>
      expect(mockedApi.post).toHaveBeenCalledWith(
        '/inventory/masters/gst-slabs',
        expect.objectContaining({ name: 'GST 5%', gstPct: 5 })
      )
    );
    unmount();

    render(<InventoryReportsPanel fixedProjectId="proj-a" />);
    await waitFor(() => expect(screen.getByText('Current Stock Summary')).toBeInTheDocument());
    expect(screen.getByText('₹400.00')).toBeInTheDocument();
    expect(screen.getByText('₹12,000.00')).toBeInTheDocument();
    expect(screen.getAllByText('REDACTED')).toHaveLength(2);
    expect(screen.getByRole('button', { name: /Procurement Reports/i })).toBeInTheDocument();
  });

  it('renders independent Master Data sidebar route with 5 ordered sections, Supplier Manpower fields & 7 Inventory operational tabs', async () => {
    const { container, unmount } = render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/masters']}>
            <AppShell>
              <MasterDataPage />
            </AppShell>
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );

    await waitFor(() => expect(screen.getAllByRole('link', { name: /Master Data/i }).length).toBeGreaterThan(0));
    const navLinks = Array.from(container.querySelectorAll('aside nav a')).map((a) => a.textContent?.trim());
    const invIdx = navLinks.indexOf('Inventory');
    const mdIdx = navLinks.indexOf('Master Data');
    expect(invIdx).toBeGreaterThan(-1);
    expect(mdIdx).toBe(invIdx + 1);
    expect(screen.getByRole('button', { name: /1\. Units, Categories, GST & Warehouses/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /2\. Materials Master/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /3\. Material–Supplier Mapping/i })).toBeInTheDocument();
    const supBtn = screen.getByRole('button', { name: /4\. Supplier Master/i });
    expect(supBtn).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /5\. Machinery Master/i })).toBeInTheDocument();

    fireEvent.click(supBtn);
    await waitFor(() => expect(screen.getByRole('button', { name: /\+ Add Supplier/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /\+ Add Supplier/i }));
    await waitFor(() => expect(screen.getByLabelText(/Supplier Type/i)).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText(/Supplier Type/i), { target: { value: 'MANPOWER_SUPPLIER' } });
    expect(screen.getByLabelText(/Manpower Category/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Workforce$/i)).toBeInTheDocument();
    await runA11y(container);
    unmount();

    const invRender = render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/projects/proj-a/inventory']}>
            <Routes>
              <Route path="/projects/:projectId/inventory" element={<InventoryPage />} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );
    await waitFor(() => expect(screen.getByRole('button', { name: /Inventory Dashboard/i })).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /Materials Inventory/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Machinery Inventory/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Procurement/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Stock Movement/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Project Allocation/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Inventory Reports/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add Material/i })).not.toBeInTheDocument();
    invRender.unmount();

    const mpRender = render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/projects/proj-a/manpower']}>
            <Routes>
              <Route path="/projects/:projectId/manpower" element={<ManpowerPage />} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </I18nextProvider>
    );
    await waitFor(() => expect(screen.getByRole('combobox', { name: /Manpower Supplier/i })).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /Direct Expenses & Supplier Dues/i })).toBeInTheDocument();
    mpRender.unmount();
  });
});
