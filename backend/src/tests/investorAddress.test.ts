import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { Readable } from 'stream';
import { InvestorDocumentType, UserRole } from '@prisma/client';
import { env } from '../config/env';

const ORG_TENANT = '11111111-1111-4111-8111-111111111111';
const ORG_OTHER = '22222222-2222-4222-8222-222222222222';
const INV_REC_1 = '33333333-3333-4333-8333-333333333333';
const INV_REC_SG = '44444444-4444-4444-8444-444444444444';
const ATT_1 = '55555555-5555-4555-8555-555555555555';

const { prismaMock, storageMap } = vi.hoisted(() => {
  const sMap = new Map<string, { buffer: Buffer; contentType: string }>();
  const m: Record<string, any> = {
    user: { findUnique: vi.fn() },
    rolePermission: { findUnique: vi.fn() },
    auditLog: { create: vi.fn() },
    investor: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    investorAttachment: {
      count: vi.fn(),
      create: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      delete: vi.fn(),
    },
    investment: { findFirst: vi.fn() },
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

describe('Investor Address Detail — Master Data CRUD, Validation, TDS, Overseas, Attachments & RBAC', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    storageMap.clear();
    prismaMock.user.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => ({
      id: where.id,
      email: where.id === 'inv-own' ? 'treasury@pandiyancapital.in' : `${where.id}@billxv3.com`,
      name: `User ${where.id}`,
      role:
        where.id === 'inv-own'
          ? UserRole.INVESTOR
          : where.id === 'store-1'
            ? UserRole.STOREKEEPER
            : where.id === 'eng-1'
              ? UserRole.SITE_ENGINEER
              : UserRole.FINANCIER === (where.id as any)
                ? UserRole.FINANCIER
                : where.id === 'fin-1'
                  ? UserRole.FINANCIER
                  : UserRole.ADMIN,
      organizationId: where.id === 'other-admin' ? ORG_OTHER : ORG_TENANT,
      preferredLanguage: 'en',
      isActive: true,
    }));
    prismaMock.rolePermission.findUnique.mockResolvedValue(null);
    prismaMock.auditLog.create.mockResolvedValue({});
  });

  it('creates India & Singapore investors across all 4 types, validates PAN/GST/TDS rules, and prevents duplicate PAN', async () => {
    const adminToken = makeToken('admin-1', UserRole.ADMIN);

    prismaMock.investor.findFirst.mockResolvedValueOnce(null);
    prismaMock.investor.create.mockImplementationOnce(async ({ data }: any) => ({
      id: INV_REC_1,
      ...data,
      createdBy: { id: 'admin-1', name: 'User admin-1', role: UserRole.ADMIN },
      updatedBy: { id: 'admin-1', name: 'User admin-1', role: UserRole.ADMIN },
      attachments: [],
      _count: { attachments: 0, investments: 0 },
      createdAt: new Date(),
      updatedAt: new Date(),
    }));

    // 1. Company Investor in Tamil Nadu with 10.00% TDS
    const companyRes = await request(app)
      .post('/api/v1/investors')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        organizationName: 'Pandiyan Capital Holdings Pvt Ltd',
        investorType: 'COMPANY',
        panNumber: 'aabcp8912k',
        gstNumber: '33aabcp8912k1z4',
        contactPerson: 'Subramanian R',
        mobileNumber: '9842104455',
        emailAddress: 'Treasury@PandiyanCapital.in',
        addressLine1: '14 Anna Nagar Main Road',
        addressLine2City: 'Vandiyur, Madurai - 625020',
        state: 'Tamil Nadu',
        country: 'India',
        tdsApplicable: true,
        tdsPercentage: 10,
        comments: 'Tranche-1 equity partner.',
      });

    expect(companyRes.status).toBe(201);
    expect(companyRes.body.data.panNumber).toBe('AABCP8912K');
    expect(companyRes.body.data.gstNumber).toBe('33AABCP8912K1Z4');
    expect(companyRes.body.data.mobileNumber).toBe('+91 9842104455');
    expect(companyRes.body.data.tdsApplicable).toBe(true);
    expect(companyRes.body.data.tdsPercentage).toBe(10);

    // 2. Overseas / Singapore Investor with international phone and unregistered GST
    prismaMock.investor.findFirst.mockResolvedValueOnce(null);
    prismaMock.investor.create.mockImplementationOnce(async ({ data }: any) => ({
      id: INV_REC_SG,
      ...data,
      attachments: [],
      _count: { attachments: 0, investments: 0 },
      createdAt: new Date(),
      updatedAt: new Date(),
    }));

    const sgRes = await request(app)
      .post('/api/v1/investors')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        organizationName: 'Temasek Venture LLP',
        investorType: 'PARTNERSHIP',
        panNumber: 'AAKFT5508R',
        gstNumber: '',
        contactPerson: 'Wei Ming Tan',
        mobileNumber: '+65 91234567',
        emailAddress: 'ops@temasek-demo.sg',
        addressLine1: '8 Marina Boulevard',
        addressLine2City: 'Marina Bay Financial Centre',
        state: 'Central Region (Singapore)',
        country: 'Singapore',
        tdsApplicable: false,
        tdsPercentage: 5, // Must be cleared to null when tdsApplicable is false
      });

    expect(sgRes.status).toBe(201);
    expect(sgRes.body.data.tdsApplicable).toBe(false);
    expect(sgRes.body.data.tdsPercentage).toBeNull();
    expect(sgRes.body.data.country).toBe('Singapore');

    // 3. Reject invalid PAN format
    const badPan = await request(app)
      .post('/api/v1/investors')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        organizationName: 'Bad PAN Investor',
        investorType: 'INDIVIDUAL',
        panNumber: 'INVALID123',
        contactPerson: 'Anand',
        mobileNumber: '9447123980',
        emailAddress: 'a@b.in',
        addressLine1: 'Road 1',
        addressLine2City: 'Kochi',
        state: 'Kerala',
        country: 'India',
        tdsApplicable: false,
      });
    expect(badPan.status).toBe(400);

    // 4. Reject GST state mismatch for India & missing TDS %
    const badGstState = await request(app)
      .post('/api/v1/investors')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        organizationName: 'Bad GST State Investor',
        investorType: 'PROPRIETORSHIP',
        panNumber: 'ABWPN3201M',
        gstNumber: '33ABWPN3201M1Z7', // 33=TN, but state=Karnataka (29)
        contactPerson: 'Lakshmi Narayanan',
        mobileNumber: '9845112299',
        emailAddress: 'lakshmi@cauvery.in',
        addressLine1: 'MG Road',
        addressLine2City: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        tdsApplicable: true,
        tdsPercentage: null,
      });
    expect(badGstState.status).toBe(400);

    // 5. Reject duplicate PAN in same tenant
    prismaMock.investor.findFirst.mockResolvedValueOnce({
      id: INV_REC_1,
      organizationName: 'Pandiyan Capital Holdings Pvt Ltd',
    });
    const dupRes = await request(app)
      .post('/api/v1/investors')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        organizationName: 'Duplicate PAN Partner',
        investorType: 'INDIVIDUAL',
        panNumber: 'AABCP8912K',
        contactPerson: 'Test',
        mobileNumber: '9842104455',
        emailAddress: 'dup@x.in',
        addressLine1: 'Road 1',
        addressLine2City: 'Madurai',
        state: 'Tamil Nadu',
        country: 'India',
        tdsApplicable: false,
      });
    expect(dupRes.status).toBe(409);
  });

  it('validates attachments (magic bytes, 4 allowed document types, download headers, and removal)', async () => {
    const adminToken = makeToken('admin-1', UserRole.ADMIN);
    prismaMock.investor.findFirst.mockResolvedValue({
      id: INV_REC_1,
      tenantOrganizationId: ORG_TENANT,
    });
    prismaMock.investorAttachment.count.mockResolvedValue(0);
    prismaMock.investorAttachment.create.mockImplementation(async ({ data }: any) => ({
      id: ATT_1,
      ...data,
      uploadedAt: new Date(),
      uploadedBy: { id: 'admin-1', name: 'User admin-1', role: UserRole.ADMIN },
    }));

    const pdfBuf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n');
    const upRes = await request(app)
      .post(`/api/v1/investors/${INV_REC_1}/attachments`)
      .set('Authorization', `Bearer ${adminToken}`)
      .field('documentTypes', InvestorDocumentType.COMPANY_PROSPECTUS)
      .field('documentLabels', 'Signed Tranche-1 Investor Prospectus')
      .attach('attachments', pdfBuf, {
        filename: 'pandiyan-prospectus.pdf',
        contentType: 'application/pdf',
      });

    expect(upRes.status).toBe(201);
    expect(upRes.body.data[0].documentLabel).toBe('Signed Tranche-1 Investor Prospectus');
    const storageKey = upRes.body.data[0].storageKey;
    expect(storageMap.has(storageKey)).toBe(true);

    // Reject spoofed file masquerading as PDF
    const fakePdf = await request(app)
      .post(`/api/v1/investors/${INV_REC_1}/attachments`)
      .set('Authorization', `Bearer ${adminToken}`)
      .field('documentTypes', InvestorDocumentType.MOA)
      .attach('attachments', Buffer.from('MZ\x90\x00exe-payload'), {
        filename: 'fake.pdf',
        contentType: 'application/pdf',
      });
    expect(fakePdf.status).toBe(400);
    expect(fakePdf.body.error).toMatch(/File signature mismatch/i);

    // Download streams safely
    prismaMock.investorAttachment.findFirst.mockResolvedValueOnce({
      id: ATT_1,
      investorId: INV_REC_1,
      fileName: 'pandiyan-prospectus.pdf',
      mimeType: 'application/pdf',
      storageKey,
    });
    const dlRes = await request(app)
      .get(`/api/v1/investors/${INV_REC_1}/attachments/${ATT_1}/download`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers['x-content-type-options']).toBe('nosniff');

    // Remove attachment deletes both DB record & storage object
    prismaMock.investorAttachment.findFirst.mockResolvedValueOnce({
      id: ATT_1,
      investorId: INV_REC_1,
      fileName: 'pandiyan-prospectus.pdf',
      storageKey,
    });
    prismaMock.investorAttachment.delete.mockResolvedValueOnce({ id: ATT_1 });
    const delRes = await request(app)
      .delete(`/api/v1/investors/${INV_REC_1}/attachments/${ATT_1}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delRes.status).toBe(200);
    expect(storageMap.has(storageKey)).toBe(false);
  });

  it('protects referenced investors from hard deletion (409 -> Deactivate) while allowing clean delete when unreferenced', async () => {
    const adminToken = makeToken('admin-1', UserRole.ADMIN);

    // 1. Referenced in Investment -> 409 REFERENCED_IN_INVESTMENTS
    prismaMock.investor.findFirst.mockResolvedValueOnce({
      id: INV_REC_1,
      tenantOrganizationId: ORG_TENANT,
      organizationName: 'Pandiyan Capital Holdings Pvt Ltd',
      _count: { investments: 2 },
    });
    const blocked = await request(app)
      .delete(`/api/v1/investors/${INV_REC_1}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('REFERENCED_IN_INVESTMENTS');
    expect(blocked.body.canDeactivate).toBe(true);

    // 2. Deactivate succeeds cleanly
    prismaMock.investor.findFirst.mockResolvedValueOnce({
      id: INV_REC_1,
      tenantOrganizationId: ORG_TENANT,
      status: 'ACTIVE',
    });
    prismaMock.investor.update.mockResolvedValueOnce({
      id: INV_REC_1,
      name: 'Pandiyan Capital Holdings Pvt Ltd',
      status: 'INACTIVE',
    });
    const deactRes = await request(app)
      .patch(`/api/v1/investors/${INV_REC_1}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'INACTIVE' });
    expect(deactRes.status).toBe(200);
    expect(deactRes.body.data.status).toBe('INACTIVE');

    // 3. Unreferenced investor hard deletes cleanly
    prismaMock.investor.findFirst.mockResolvedValueOnce({
      id: INV_REC_SG,
      tenantOrganizationId: ORG_TENANT,
      organizationName: 'Temasek Venture LLP',
      _count: { investments: 0 },
    });
    prismaMock.investorAttachment.findMany.mockResolvedValueOnce([]);
    prismaMock.investor.delete.mockResolvedValueOnce({ id: INV_REC_SG });
    const hardDel = await request(app)
      .delete(`/api/v1/investors/${INV_REC_SG}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(hardDel.status).toBe(200);
  });

  it('enforces strict RBAC across INVESTOR, STOREKEEPER, SITE_ENGINEER, FINANCIER, and tenant boundaries', async () => {
    const storeToken = makeToken('store-1', UserRole.STOREKEEPER);
    const engToken = makeToken('eng-1', UserRole.SITE_ENGINEER);
    const invToken = makeToken('inv-own', UserRole.INVESTOR);
    const finToken = makeToken('fin-1', UserRole.FINANCIER);
    const otherAdminToken = makeToken('other-admin', UserRole.ADMIN, ORG_OTHER);

    // Storekeeper & Site Engineer cannot read investor master PAN/GST/TDS data
    expect((await request(app).get('/api/v1/investors').set('Authorization', `Bearer ${storeToken}`)).status).toBe(403);
    expect((await request(app).get('/api/v1/investors').set('Authorization', `Bearer ${engToken}`)).status).toBe(403);

    // Financier can read, cannot create/delete
    prismaMock.investor.count.mockResolvedValueOnce(0);
    prismaMock.investor.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    expect((await request(app).get('/api/v1/investors').set('Authorization', `Bearer ${finToken}`)).status).toBe(200);
    expect(
      (
        await request(app)
          .post('/api/v1/investors')
          .set('Authorization', `Bearer ${finToken}`)
          .send({ organizationName: 'Denied' })
      ).status
    ).toBe(403);

    // INVESTOR sees own profile only (View & Download only) and is denied create/update/delete
    prismaMock.investor.count.mockResolvedValueOnce(1);
    prismaMock.investor.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    const invListRes = await request(app)
      .get('/api/v1/investors')
      .set('Authorization', `Bearer ${invToken}`);
    expect(invListRes.status).toBe(200);
    expect(prismaMock.investor.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: expect.arrayContaining([
            { userId: 'inv-own' },
            { emailAddress: { equals: 'treasury@pandiyancapital.in', mode: 'insensitive' } },
          ]),
        }),
      })
    );
    expect((await request(app).delete(`/api/v1/investors/${INV_REC_1}`).set('Authorization', `Bearer ${invToken}`)).status).toBe(403);

    // Other tenant admin cannot access Tenant 1 investor
    prismaMock.investor.findFirst.mockResolvedValueOnce(null);
    const crossTenantRes = await request(app)
      .get(`/api/v1/investors/${INV_REC_1}`)
      .set('Authorization', `Bearer ${otherAdminToken}`);
    expect(crossTenantRes.status).toBe(404);
  });
});
