import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nextProvider } from 'react-i18next';
import axe from 'axe-core';
import i18n from '../i18n';
import { AuthProvider } from '../context/AuthContext';
import { InventoryMastersPanel } from '../features/inventory/InventoryMastersPanel';
import { api } from '../api/client';

vi.mock('../api/client', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } },
  },
}));

const mockedApi = api as unknown as {
  get: ReturnType<typeof vi.fn>;
  post: ReturnType<typeof vi.fn>;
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

const mockMaterial = {
  id: 'mat-1',
  code: 'MAT-001',
  name: 'OPC 53 Cement',
  nameTa: 'சிமெண்ட்',
  category: 'Cement',
  description: 'Grade 53 Ordinary Portland Cement',
  aliases: 'portland cement',
  unit: 'BAG',
  standardRate: 410,
  gstSlabId: 'slab-28',
  defaultGstRate: 28,
  hsnCode: '2523',
  reorderLevel: 50,
  defaultWarehouseId: 'wh-1',
  isActive: true,
  isCompanyPool: true,
  defaultWarehouse: { id: 'wh-1', code: 'WH-01', name: 'Central Yard' },
};

const mockSupplier = {
  id: 'sup-1',
  vendorCode: 'SUP-001',
  name: 'Sri Sakthi Builders & Traders',
  vendorType: 'MATERIAL_SUPPLIER',
  contactPerson: 'Senthil Kumar',
  phone: '9842100001',
  alternatePhone: '',
  email: 'sales@sakthi.in',
  gstNumber: '33AAACS1111A1Z5',
  panNumber: 'AAACS1111A',
  addressLine1: '12 Bypass Road',
  addressLine2: 'Madurai South',
  city: 'Madurai',
  district: 'Madurai',
  state: 'Tamil Nadu',
  pinCode: '625001',
  stateCode: '33',
  paymentTerms: 'Net 30 Days',
  notes: 'Mainline cement vendor',
  isActive: true,
};

const mockEquipment = {
  id: 'eq-1',
  assetCode: 'EXC-01',
  name: 'JCB 3DX Excavator',
  category: 'Earthmoving',
  brand: 'JCB',
  model: '3DX Eco',
  registrationNumber: 'TN58Z1234',
  serialNumber: 'JCB-2026-88',
  capacity: '1.2 Cum',
  ownership: 'OWNED' as const,
  purchaseDate: '2026-01-10T00:00:00.000Z',
  hourlyRate: 1800,
  purchaseValue: 3200000,
  gstRate: 18,
  currentMeterHours: 140,
  serviceIntervalHours: 250,
  meterType: 'HOURS',
  vendorId: 'sup-1',
  currentWarehouseId: 'wh-1',
  warrantyExpiry: '2028-01-10T00:00:00.000Z',
  insuranceExpiry: '2027-01-10T00:00:00.000Z',
  remarks: 'Ready for trench excavation',
  status: 'ACTIVE',
  isActive: true,
  isAvailableForAllocation: true,
  unavailableReason: null,
  currentWarehouse: { id: 'wh-1', code: 'WH-01', name: 'Central Yard' },
  activeAssignment: null,
};

async function runA11y(container: HTMLElement) {
  const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
  expect(results.violations).toEqual([]);
}

function renderPanel() {
  return render(
    <I18nextProvider i18n={i18n}>
      <AuthProvider>
        <MemoryRouter>
          <InventoryMastersPanel />
        </MemoryRouter>
      </AuthProvider>
    </I18nextProvider>
  );
}

describe('Master Data UI/UX Redesign — Materials, Supplier & Machinery Masters', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    localStorage.setItem('billx_v3_user', JSON.stringify(adminUser));
    localStorage.setItem('billx_v3_token', 'test-token');
    await i18n.changeLanguage('en');

    mockedApi.post.mockResolvedValue({ data: { success: true, data: {} } });
    mockedApi.patch.mockResolvedValue({ data: { success: true, data: {} } });
    mockedApi.delete.mockResolvedValue({ data: { success: true } });
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/inventory/masters/materials') return Promise.resolve({ data: { success: true, data: [mockMaterial] } });
      if (url === '/inventory/masters/vendors') return Promise.resolve({ data: { success: true, data: [mockSupplier] } });
      if (url === '/inventory/masters/equipment') return Promise.resolve({ data: { success: true, data: [mockEquipment] } });
      if (url === '/inventory/masters/units') return Promise.resolve({ data: { success: true, data: [{ id: 'u1', code: 'BAG', name: 'Bag', category: 'COUNT', isActive: true }] } });
      if (url === '/inventory/masters/categories') return Promise.resolve({ data: { success: true, data: [{ id: 'c1', code: 'CEM', name: 'Cement', isActive: true }] } });
      if (url === '/inventory/masters/gst-slabs') return Promise.resolve({ data: { success: true, data: [{ id: 'slab-28', name: 'GST 28%', hsnSacCode: '2523', gstPct: 28, isActive: true }] } });
      if (url === '/inventory/masters/warehouses') return Promise.resolve({ data: { success: true, data: [{ id: 'wh-1', code: 'WH-01', name: 'Central Yard', locationType: 'CENTRAL', isActive: true }] } });
      return Promise.resolve({ data: { success: true, data: [] } });
    });
  });

  it('Materials Master: supports Listing Screen, 3-column Add Form, View Read-Only, Edit, Deactivate confirmation & A11y', async () => {
    const { container } = renderPanel();

    fireEvent.click(screen.getByRole('button', { name: /2\. Materials Master/i }));
    await waitFor(() => expect(screen.getByText('OPC 53 Cement')).toBeInTheDocument());
    expect(screen.getByText('REGISTERED MATERIALS')).toBeInTheDocument();
    await runA11y(container);

    // View Read-Only mode disables inputs & hides Mode Switcher text
    fireEvent.click(screen.getByRole('button', { name: 'View material MAT-001' }));
    expect(screen.queryByText(/Mode Switcher/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Status \*/i)).toBeDisabled();
    expect(screen.getByLabelText(/Material Code \*/i)).toBeDisabled();
    expect(screen.getByLabelText(/HSN Code/i)).toBeDisabled();
    await runA11y(container);

    // Switch to Update mode & save
    fireEvent.click(screen.getByRole('button', { name: /Edit Record/i }));
    const matName = screen.getByLabelText(/Material Name \*/i) as HTMLInputElement;
    expect(matName).not.toBeDisabled();
    fireEvent.change(matName, { target: { value: 'OPC 53 Grade Cement Updated' } });
    fireEvent.click(screen.getByRole('button', { name: /Update Material Master/i }));

    await waitFor(() =>
      expect(mockedApi.patch).toHaveBeenCalledWith(
        '/inventory/masters/materials/mat-1',
        expect.objectContaining({ code: 'MAT-001', name: 'OPC 53 Grade Cement Updated', hsnCode: '2523', isActive: true })
      )
    );

    // Status Active/Inactive confirmation workflow on Status side
    fireEvent.click(screen.getByRole('button', { name: 'Toggle material MAT-001' }));
    expect(screen.getByRole('button', { name: /Confirm Deactivate/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Confirm Deactivate/i }));
    await waitFor(() =>
      expect(mockedApi.patch).toHaveBeenCalledWith('/inventory/masters/materials/mat-1', { isActive: false })
    );

    // Standalone Delete confirmation workflow
    fireEvent.click(screen.getByRole('button', { name: 'Delete material MAT-001' }));
    expect(screen.getByRole('button', { name: 'Confirm Delete' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));
    await waitFor(() =>
      expect(mockedApi.delete).toHaveBeenCalledWith('/inventory/masters/materials/mat-1')
    );
  });

  it('Supplier Master: supports Listing Screen, 3-column Add/View/Edit screens, conditional Manpower section & A11y', async () => {
    const { container } = renderPanel();

    fireEvent.click(screen.getByRole('button', { name: /4\. Supplier Master/i }));
    await waitFor(() => expect(screen.getByText('Sri Sakthi Builders & Traders')).toBeInTheDocument());
    expect(screen.getByText('REGISTERED SUPPLIERS')).toBeInTheDocument();
    await runA11y(container);

    // Open Add Supplier 3-column form
    fireEvent.click(screen.getByRole('button', { name: /\+ Add Supplier/i }));
    fireEvent.change(screen.getByLabelText(/Supplier Type \*/i), { target: { value: 'MANPOWER_SUPPLIER' } });
    expect(screen.getByText('Manpower Supplier Profile')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Supplier Name \*/i), { target: { value: 'Kaveri Civil Gang' } });
    fireEvent.change(screen.getByLabelText(/Manpower Category/i), { target: { value: 'Bar Bending' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Supplier Master/i }));

    await waitFor(() =>
      expect(mockedApi.post).toHaveBeenCalledWith(
        '/inventory/masters/vendors',
        expect.objectContaining({
          name: 'Kaveri Civil Gang',
          vendorType: 'MANPOWER_SUPPLIER',
          manpowerCategory: 'Bar Bending',
        })
      )
    );

    // View mode disables fields
    await waitFor(() => expect(screen.getByRole('button', { name: /View supplier Sri Sakthi Builders/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /View supplier Sri Sakthi Builders/i }));
    expect(screen.getByLabelText(/Supplier Name \*/i)).toBeDisabled();
    await runA11y(container);
  });

  it('Machinery Master: supports Listing Screen, 3-column Add/View/Edit screens, OWNED/RENTED toggle & A11y', async () => {
    const { container } = renderPanel();

    fireEvent.click(screen.getByRole('button', { name: /5\. Machinery Master/i }));
    await waitFor(() => expect(screen.getByText('JCB 3DX Excavator')).toBeInTheDocument());
    expect(screen.getByText('COMPANY OWNED')).toBeInTheDocument();
    await runA11y(container);

    // Open Add Machinery 3-column form
    fireEvent.click(screen.getByRole('button', { name: /\+ Add Machinery/i }));
    expect(screen.getByLabelText(/Purchase Date/i)).toBeInTheDocument();

    // Switch Ownership to RENTED -> switches commercial fields conditionally
    fireEvent.change(screen.getByLabelText(/Ownership \*/i), { target: { value: 'RENTED' } });
    expect(screen.getByLabelText(/Rental Unit/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Purchase Date/i)).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Asset Code \*/i), { target: { value: 'CRN-02' } });
    fireEvent.change(screen.getByLabelText(/Machinery Name \*/i), { target: { value: 'ACE 14T Hydra Crane' } });
    fireEvent.change(screen.getByLabelText(/Remarks/i), { target: { value: 'Monthly rental term' } });
    fireEvent.click(screen.getByRole('button', { name: /Register Machinery Asset/i }));

    await waitFor(() =>
      expect(mockedApi.post).toHaveBeenCalledWith(
        '/inventory/masters/equipment',
        expect.objectContaining({
          assetCode: 'CRN-02',
          name: 'ACE 14T Hydra Crane',
          ownership: 'RENTED',
          remarks: 'Monthly rental term',
        })
      )
    );
  });
});
