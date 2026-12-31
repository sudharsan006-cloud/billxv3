import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { Readable } from 'stream';
import {
  BusinessPartyStatus,
  BusinessPartyType,
  OrganizationDocumentType,
  UserRole,
} from '@prisma/client';
import { env } from '../config/env';

const ORG_TENANT = '11111111-1111-4111-8111-111111111111';
const ORG_OTHER = '22222222-2222-4222-8222-222222222222';
const ORG_ADDR_1 = '33333333-3333-4333-8333-333333333333';
const ORG_ADDR_SUP = '44444444-4444-4444-8444-444444444444';
const PROJ_1 = '55555555-5555-4555-8555-555555555555';
const ATT_1 = '66666666-6666-4666-8666-666666666666';

const { prismaMock, storageMap } = vi.hoisted(() => {
  const sMap = new Map<string, { buffer: Buffer; contentType: string }>();
  const m: Record<string, any> = {
    user: { findUnique: vi.fn() },
    rolePermission: { findUnique: vi.fn() },
    auditLog: { create: vi.fn() },
    organizationAddressDetail: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    organizationAddressAttachment: {
      count: vi.fn(),
      create: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      delete: vi.fn(),
    },
    project: {
      count: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    projectContract: { count: vi.fn(), create: vi.fn(), findMany: vi.fn() },
    raBill: { count: vi.fn() },
    vendor: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    purchaseOrder: { count: vi.fn() },
    goodsReceiptNote: { count: vi.fn() },
    projectExpense: { count: vi.fn() },
    equipment: { count: vi.fn() },
    worker: { count: vi.fn() },
    manpowerLog: { count: vi.fn() },
    projectMember: { findUnique: vi.fn() },
    investment: { findFirst: vi.fn() },
    projectBillingConfig: { upsert: vi.fn() },
    workerRole: { createMany: vi.fn() },
    $transaction: vi.fn(async (cb: (tx: any) => Promise<any>) => cb(m)),
  };
  return { prismaMock: m, storageMap: sMap };
});

vi.mock('../config/prisma', () => ({ prisma: prismaMock }));
vi.mock('../config/storage', () => ({
  getStorageMode: () => 'local',
  putObject: vi.fn(async (opts: { key: string; body: Buffer; contentType: string }) => {
    storageMap.set(opts.key, { buffer: opts.body, contentType: opts.contentType });
    return { key: opts.key };
  }),
  getObjectStream: vi.fn(async (key: string) => {
    const item = storageMap.get(key);
    if (!item) return null;
    return { stream: Readable.from(item.buffer), contentType: item.contentType };
  }),
  deleteObject: vi.fn(async (key: string) => {
    storageMap.delete(key);
  }),
}));

const { createApp } = await import('../app');
const app = createApp();

function makeToken(userId: string, role: UserRole, organizationId = ORG_TENANT) {
  return jwt.sign({ sub: userId, role, orgId: organizationId }, env.JWT_SECRET, { expiresIn: '1h' });
}

function zeroReferences() {
  prismaMock.project.count.mockResolvedValue(0);
  prismaMock.projectContract.count.mockResolvedValue(0);
  prismaMock.raBill.count.mockResolvedValue(0);
  prismaMock.vendor.findMany.mockResolvedValue([]);
  prismaMock.purchaseOrder.count.mockResolvedValue(0);
  prismaMock.goodsReceiptNote.count.mockResolvedValue(0);
  prismaMock.projectExpense.count.mockResolvedValue(0);
  prismaMock.equipment.count.mockResolvedValue(0);
  prismaMock.worker.count.mockResolvedValue(0);
  prismaMock.manpowerLog.count.mockResolvedValue(0);
}

describe('Organization Address Detail — API, Validation, Attachments, RBAC & Cross-Module Integrations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    storageMap.clear();
    prismaMock.user.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => ({
      id: where.id,
      email: `${where.id}@billxv3.com`,
      name: `User ${where.id}`,
      role:
        where.id === 'store-1'
          ? UserRole.STOREKEEPER
          : where.id === 'pm-1'
            ? UserRole.PROJECT_MANAGER
            : where.id === 'fin-1'
              ? UserRole.FINANCIER
              : UserRole.ADMIN,
      organizationId: where.id === 'other-admin' ? ORG_OTHER : ORG_TENANT,
      preferredLanguage: 'en',
      isActive: true,
    }));
    prismaMock.rolePermission.findUnique.mockResolvedValue(null);
    prismaMock.auditLog.create.mockResolvedValue({});
    zeroReferences();
  });

  it('Tests 1 & 2: creates Customer with valid PAN/GST/Mobile/PIN and Retention/TDS, and rejects invalid PAN/GST combinations', async () => {
    const token = makeToken('admin-1', UserRole.ADMIN);
    prismaMock.organizationAddressDetail.findFirst.mockResolvedValueOnce(null);
    prismaMock.organizationAddressDetail.create.mockImplementationOnce(async ({ data }: any) => ({
      id: ORG_ADDR_1,
      ...data,
      createdBy: { id: 'admin-1', name: 'User admin-1', role: UserRole.ADMIN },
      updatedBy: { id: 'admin-1', name: 'User admin-1', role: UserRole.ADMIN },
      attachments: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    }));

    const validRes = await request(app)
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({
        organizationName: 'Vaigai Infra Developers Pvt Ltd',
        organizationType: BusinessPartyType.CUSTOMER,
        stateCode: 'TN',
        panNumber: 'aabcv4512k',
        gstNumber: '33aabcv4512k1z5',
        contactPerson: 'Senthil Nathan',
        mobileNumber: '9842156780',
        email: 'Billing@VaigaiInfra.in',
        addressLine1: '42 Bypass Road',
        addressLine2: 'Vandiyur',
        city: 'Madurai',
        pincode: '625020',
        isRetention: true,
        retentionPct: 5,
        isTds: true,
        tdsPct: 2,
        comments: '5% retention held until DLP closes.',
      });

    expect(validRes.status).toBe(201);
    expect(validRes.body.data.panNumber).toBe('AABCV4512K');
    expect(validRes.body.data.gstNumber).toBe('33AABCV4512K1Z5');
    expect(validRes.body.data.mobileNumber).toBe('+91 9842156780');
    expect(validRes.body.data.retentionPct).toBe(5);
    expect(validRes.body.data.tdsPct).toBe(2);

    // Reject GST state code mismatch (32 = KL when TN = 33 selected)
    const badStateRes = await request(app)
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({
        organizationName: 'Bad GST State Corp',
        organizationType: BusinessPartyType.CUSTOMER,
        stateCode: 'TN',
        panNumber: 'AABCV4512K',
        gstNumber: '32AABCV4512K1Z5',
        contactPerson: 'Senthil',
        mobileNumber: '9842156780',
        email: 'a@b.in',
        addressLine1: 'Street 1',
        city: 'Madurai',
        pincode: '625020',
      });
    expect(badStateRes.status).toBe(400);

    // Reject PAN mismatch inside GSTIN
    const badPanGstRes = await request(app)
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({
        organizationName: 'Bad PAN inside GST',
        organizationType: BusinessPartyType.CUSTOMER,
        stateCode: 'TN',
        panNumber: 'AABCV4512K',
        gstNumber: '33ZZZZZ9999Z1Z5',
        contactPerson: 'Senthil',
        mobileNumber: '9842156780',
        email: 'a@b.in',
        addressLine1: 'Street 1',
        city: 'Madurai',
        pincode: '625020',
      });
    expect(badPanGstRes.status).toBe(400);

    // Reject missing Retention % when isRetention=true
    const badRetentionRes = await request(app)
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({
        organizationName: 'Missing Ret % Corp',
        organizationType: BusinessPartyType.CUSTOMER,
        stateCode: 'TN',
        panNumber: 'AABCV4512K',
        contactPerson: 'Senthil',
        mobileNumber: '9842156780',
        email: 'a@b.in',
        addressLine1: 'Street 1',
        city: 'Madurai',
        pincode: '625020',
        isRetention: true,
        retentionPct: null,
      });
    expect(badRetentionRes.status).toBe(400);
  });

  it('Test 3: switching Organization Type away from CUSTOMER clears Retention and TDS deductions on update', async () => {
    const token = makeToken('admin-1', UserRole.ADMIN);
    prismaMock.organizationAddressDetail.findFirst
      .mockResolvedValueOnce({
        id: ORG_ADDR_1,
        tenantOrganizationId: ORG_TENANT,
        organizationType: BusinessPartyType.CUSTOMER,
        panNumber: 'AABCV4512K',
        gstNumber: '33AABCV4512K1Z5',
        isRetention: true,
        retentionPct: 5,
        isTds: true,
        tdsPct: 2,
      })
      .mockResolvedValueOnce(null);

    prismaMock.organizationAddressDetail.update.mockImplementationOnce(async ({ data }: any) => ({
      id: ORG_ADDR_1,
      tenantOrganizationId: ORG_TENANT,
      ...data,
      createdBy: { id: 'admin-1', name: 'User admin-1', role: UserRole.ADMIN },
      updatedBy: { id: 'admin-1', name: 'User admin-1', role: UserRole.ADMIN },
      attachments: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    }));

    const updateRes = await request(app)
      .put(`/api/v1/organizations/${ORG_ADDR_1}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        organizationName: 'Vaigai Infra Developers Pvt Ltd',
        organizationType: BusinessPartyType.MAIN_CONTRACTOR,
        stateCode: 'TN',
        panNumber: 'AABCV4512K',
        gstNumber: '33AABCV4512K1Z5',
        contactPerson: 'Senthil Nathan',
        mobileNumber: '9842156780',
        email: 'billing@vaigaiinfra.in',
        addressLine1: '42 Bypass Road',
        city: 'Madurai',
        pincode: '625020',
        isRetention: true,
        retentionPct: 5,
        isTds: true,
        tdsPct: 2,
      });

    expect(updateRes.status).toBe(200);
    expect(updateRes.body.data.organizationType).toBe(BusinessPartyType.MAIN_CONTRACTOR);
    expect(updateRes.body.data.isRetention).toBe(false);
    expect(updateRes.body.data.retentionPct).toBeNull();
    expect(updateRes.body.data.isTds).toBe(false);
    expect(updateRes.body.data.tdsPct).toBeNull();
  });

  it('Tests 5 & 6: validates magic bytes on PDF/PNG attachment upload, rejects spoofed binaries, streams download securely, and deletes files', async () => {
    const token = makeToken('admin-1', UserRole.ADMIN);
    prismaMock.organizationAddressDetail.findFirst.mockResolvedValue({
      id: ORG_ADDR_1,
      tenantOrganizationId: ORG_TENANT,
      organizationType: BusinessPartyType.CUSTOMER,
    });
    prismaMock.organizationAddressAttachment.count.mockResolvedValue(0);
    prismaMock.organizationAddressAttachment.create.mockImplementation(async ({ data }: any) => ({
      id: ATT_1,
      ...data,
      uploadedAt: new Date(),
      uploadedBy: { id: 'admin-1', name: 'User admin-1', role: UserRole.ADMIN },
    }));

    const validPdfBuffer = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n');
    const uploadRes = await request(app)
      .post(`/api/v1/organizations/${ORG_ADDR_1}/attachments`)
      .set('Authorization', `Bearer ${token}`)
      .field('documentTypes', OrganizationDocumentType.COMPANY_PROSPECTUS)
      .attach('attachments', validPdfBuffer, {
        filename: 'vaigai-prospectus.pdf',
        contentType: 'application/pdf',
      });

    expect(uploadRes.status).toBe(201);
    expect(uploadRes.body.data).toHaveLength(1);
    const savedStorageKey = uploadRes.body.data[0].storageKey;
    expect(storageMap.has(savedStorageKey)).toBe(true);

    // Reject spoofed .pdf containing Windows PE executable bytes ("MZ")
    const fakePdfRes = await request(app)
      .post(`/api/v1/organizations/${ORG_ADDR_1}/attachments`)
      .set('Authorization', `Bearer ${token}`)
      .field('documentTypes', OrganizationDocumentType.OTHER)
      .attach('attachments', Buffer.from('MZ\x90\x00not-really-a-pdf'), {
        filename: 'malware.pdf',
        contentType: 'application/pdf',
      });
    expect(fakePdfRes.status).toBe(400);
    expect(fakePdfRes.body.error).toMatch(/File signature mismatch/i);

    // Download streams safely
    prismaMock.organizationAddressAttachment.findFirst.mockResolvedValueOnce({
      id: ATT_1,
      organizationAddressDetailId: ORG_ADDR_1,
      fileName: 'vaigai-prospectus.pdf',
      mimeType: 'application/pdf',
      storageKey: savedStorageKey,
    });
    const dlRes = await request(app)
      .get(`/api/v1/organizations/${ORG_ADDR_1}/attachments/${ATT_1}/download`)
      .set('Authorization', `Bearer ${token}`);
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers['x-content-type-options']).toBe('nosniff');
    expect(dlRes.headers['content-disposition']).toContain('vaigai-prospectus.pdf');

    // Delete removes DB record and file from storage
    prismaMock.organizationAddressAttachment.findFirst.mockResolvedValueOnce({
      id: ATT_1,
      organizationAddressDetailId: ORG_ADDR_1,
      fileName: 'vaigai-prospectus.pdf',
      storageKey: savedStorageKey,
      organizationAddressDetail: { tenantOrganizationId: ORG_TENANT },
    });
    prismaMock.organizationAddressAttachment.delete.mockResolvedValueOnce({ id: ATT_1 });
    const delAttRes = await request(app)
      .delete(`/api/v1/organizations/${ORG_ADDR_1}/attachments/${ATT_1}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delAttRes.status).toBe(200);
    expect(storageMap.has(savedStorageKey)).toBe(false);
  });

  it('Tests 8, 12 & 13: links Supplier to Vendor, blocks hard delete when referenced in transactions (409), locks PAN/GST after financial tx, and allows Deactivate', async () => {
    const token = makeToken('admin-1', UserRole.ADMIN);

    // Link supplier to Vendor master
    prismaMock.organizationAddressDetail.findFirst.mockResolvedValueOnce({
      id: ORG_ADDR_SUP,
      tenantOrganizationId: ORG_TENANT,
      organizationName: 'Deccan ReadyMix Suppliers',
      organizationType: BusinessPartyType.SUPPLIER,
      panNumber: 'AABCD3310M',
      gstNumber: '29AABCD3310M1Z9',
      contactPerson: 'Raghavendra Rao',
      mobileNumber: '+91 9845099887',
      email: 'sales@deccanrmx.in',
      addressLine1: 'Plot 12 Industrial Estate',
      addressLine2: null,
      city: 'Bengaluru',
      pincode: '560058',
      stateCode: 'KA',
      status: BusinessPartyStatus.ACTIVE,
    });
    prismaMock.vendor.findFirst.mockResolvedValueOnce(null);
    prismaMock.vendor.create.mockResolvedValueOnce({
      id: 'ven-1',
      name: 'Deccan ReadyMix Suppliers',
      organizationAddressDetailId: ORG_ADDR_SUP,
    });

    const linkRes = await request(app)
      .post(`/api/v1/organizations/${ORG_ADDR_SUP}/link-vendor`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(linkRes.status).toBe(201);
    expect(linkRes.body.data.organizationAddressDetailId).toBe(ORG_ADDR_SUP);

    // Simulate referenced party (1 RA Bill + 1 Project) -> DELETE returns 409 REFERENCED_IN_TRANSACTIONS
    prismaMock.organizationAddressDetail.findFirst.mockResolvedValueOnce({
      id: ORG_ADDR_1,
      tenantOrganizationId: ORG_TENANT,
      organizationName: 'Vaigai Infra Developers Pvt Ltd',
      organizationType: BusinessPartyType.CUSTOMER,
      panNumber: 'AABCV4512K',
      gstNumber: '33AABCV4512K1Z5',
    });
    prismaMock.project.count.mockResolvedValueOnce(1);
    prismaMock.raBill.count.mockResolvedValueOnce(1);

    const delBlockedRes = await request(app)
      .delete(`/api/v1/organizations/${ORG_ADDR_1}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delBlockedRes.status).toBe(409);
    expect(delBlockedRes.body.code).toBe('REFERENCED_IN_TRANSACTIONS');
    expect(delBlockedRes.body.canDeactivate).toBe(true);

    // Lock PAN change after financial transactions
    prismaMock.organizationAddressDetail.findFirst.mockResolvedValueOnce({
      id: ORG_ADDR_1,
      tenantOrganizationId: ORG_TENANT,
      organizationName: 'Vaigai Infra Developers Pvt Ltd',
      organizationType: BusinessPartyType.CUSTOMER,
      panNumber: 'AABCV4512K',
      gstNumber: '33AABCV4512K1Z5',
    });
    prismaMock.raBill.count.mockResolvedValueOnce(1);

    const lockedPutRes = await request(app)
      .put(`/api/v1/organizations/${ORG_ADDR_1}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        organizationName: 'Vaigai Infra Developers Pvt Ltd',
        organizationType: BusinessPartyType.CUSTOMER,
        stateCode: 'TN',
        panNumber: 'ZZZZZ9999Z',
        gstNumber: '33ZZZZZ9999Z1Z5',
        contactPerson: 'Senthil Nathan',
        mobileNumber: '9842156780',
        email: 'billing@vaigaiinfra.in',
        addressLine1: '42 Bypass Road',
        city: 'Madurai',
        pincode: '625020',
      });
    expect(lockedPutRes.status).toBe(400);
    expect(lockedPutRes.body.error).toMatch(/PAN and GST numbers are locked/i);

    // Deactivate succeeds cleanly
    prismaMock.organizationAddressDetail.findFirst.mockResolvedValueOnce({
      id: ORG_ADDR_1,
      tenantOrganizationId: ORG_TENANT,
      status: BusinessPartyStatus.ACTIVE,
    });
    prismaMock.organizationAddressDetail.update.mockResolvedValueOnce({
      id: ORG_ADDR_1,
      status: BusinessPartyStatus.INACTIVE,
    });
    const statusRes = await request(app)
      .patch(`/api/v1/organizations/${ORG_ADDR_1}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: BusinessPartyStatus.INACTIVE });
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.status).toBe(BusinessPartyStatus.INACTIVE);
  });

  it('Tests 7 & 14: creates project linked to Customer Organization and enforces RBAC + Storekeeper scoping + Organization Reports', async () => {
    const adminToken = makeToken('admin-1', UserRole.ADMIN);
    const storeToken = makeToken('store-1', UserRole.STOREKEEPER);
    const pmToken = makeToken('pm-1', UserRole.PROJECT_MANAGER);

    // Storekeeper cannot create organization records
    const storePostRes = await request(app)
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ organizationName: 'Blocked Store' });
    expect(storePostRes.status).toBe(403);

    // PM cannot delete organization records
    const pmDeleteRes = await request(app)
      .delete(`/api/v1/organizations/${ORG_ADDR_1}`)
      .set('Authorization', `Bearer ${pmToken}`);
    expect(pmDeleteRes.status).toBe(403);

    // Storekeeper GET list only queries Supplier / Contractor party types
    prismaMock.organizationAddressDetail.count.mockResolvedValueOnce(1);
    prismaMock.organizationAddressDetail.findMany
      .mockResolvedValueOnce([
        {
          id: ORG_ADDR_SUP,
          tenantOrganizationId: ORG_TENANT,
          organizationName: 'Deccan ReadyMix Suppliers',
          organizationType: BusinessPartyType.SUPPLIER,
          panNumber: 'AABCD3310M',
          gstNumber: '29AABCD3310M1Z9',
          contactPerson: 'Raghavendra Rao',
          mobileNumber: '+91 9845099887',
          email: 'sales@deccanrmx.in',
          addressLine1: 'Plot 12',
          addressLine2: null,
          city: 'Bengaluru',
          pincode: '560058',
          stateCode: 'KA',
          isRetention: false,
          retentionPct: null,
          isTds: false,
          tdsPct: null,
          comments: null,
          status: BusinessPartyStatus.ACTIVE,
          createdById: null,
          updatedById: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          attachments: [],
          _count: { attachments: 0 },
        },
      ])
      .mockResolvedValueOnce([
        {
          id: ORG_ADDR_SUP,
          organizationType: BusinessPartyType.SUPPLIER,
          stateCode: 'KA',
          isRetention: false,
          isTds: false,
          _count: { attachments: 0 },
        },
      ]);

    const storeGetRes = await request(app)
      .get('/api/v1/organizations')
      .set('Authorization', `Bearer ${storeToken}`);
    expect(storeGetRes.status).toBe(200);
    expect(storeGetRes.body.data).toHaveLength(1);
    expect(prismaMock.organizationAddressDetail.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationType: {
            in: [
              BusinessPartyType.SUPPLIER,
              BusinessPartyType.SUB_CONTRACTOR,
              BusinessPartyType.MAIN_CONTRACTOR,
            ],
          },
        }),
      })
    );

    // Project creation linked to customerOrgAddressId auto-populates clientName & creates MAIN contract
    prismaMock.project.findUnique.mockResolvedValueOnce(null);
    prismaMock.organizationAddressDetail.findMany.mockResolvedValueOnce([
      {
        id: ORG_ADDR_1,
        organizationName: 'Vaigai Infra Developers Pvt Ltd',
        organizationType: BusinessPartyType.CUSTOMER,
        isRetention: true,
        retentionPct: 5,
        isTds: true,
        tdsPct: 2,
      },
    ]);
    prismaMock.project.create.mockResolvedValueOnce({
      id: PROJ_1,
      code: 'VAIGAI-01',
      name: 'Madurai Bypass',
      customerOrgAddressId: ORG_ADDR_1,
      clientName: 'Vaigai Infra Developers Pvt Ltd',
      contractValue: 10000000,
      plannedProfit: 1000000,
      plannedBudget: 9000000,
      billingConfig: { taxMode: 'INTRA_STATE' },
    });
    prismaMock.projectContract.create.mockResolvedValueOnce({ id: 'ctr-main' });
    prismaMock.workerRole.createMany.mockResolvedValueOnce({ count: 4 });

    const projRes = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: 'VAIGAI-01',
        name: 'Madurai Bypass',
        contractValue: 10000000,
        plannedProfit: 1000000,
        customerOrgAddressId: ORG_ADDR_1,
      });
    expect(projRes.status).toBe(201);
    expect(prismaMock.project.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          customerOrgAddressId: ORG_ADDR_1,
          clientName: 'Vaigai Infra Developers Pvt Ltd',
        }),
      })
    );

    // Reports summary returns structured billing/supplier/contractor data
    prismaMock.organizationAddressDetail.findMany.mockResolvedValueOnce([]);
    const repRes = await request(app)
      .get('/api/v1/organizations/reports/summary')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(repRes.status).toBe(200);
    expect(repRes.body.data).toHaveProperty('customerBillingSummary');
    expect(repRes.body.data).toHaveProperty('supplierPurchaseSummary');
    expect(repRes.body.data).toHaveProperty('contractorSummary');
  });
});
