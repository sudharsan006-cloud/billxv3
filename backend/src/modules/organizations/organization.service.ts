import {
  BusinessPartyStatus,
  BusinessPartyType,
  PaymentStatus,
  Prisma,
  PurchaseOrderStatus,
  RaBillStage,
  UserRole,
} from '@prisma/client';
import { prisma } from '../../config/prisma';
import { STOREKEEPER_ALLOWED_PARTY_TYPES } from './organization.types';
import { removeOrganizationAttachmentFile } from './organizationAttachment.service';

export interface ListOrganizationsInput {
  tenantOrganizationId: string;
  role: UserRole;
  hasBroadOrgPerm: boolean;
  q?: string;
  organizationType?: BusinessPartyType;
  stateCode?: string;
  status?: 'ACTIVE' | 'INACTIVE' | 'ALL';
  page: number;
  pageSize: number;
}

export interface OrganizationReferenceSummary {
  projectsCount: number;
  contractsCount: number;
  raBillsCount: number;
  vendorsCount: number;
  purchaseOrdersCount: number;
  grnsCount: number;
  expensesCount: number;
  equipmentCount: number;
  workersCount: number;
  manpowerLogsCount: number;
  totalReferences: number;
  hasFinancialTransactions: boolean;
}

function serializeOrgRecord(
  org: {
    id: string;
    tenantOrganizationId: string;
    organizationName: string;
    organizationType: BusinessPartyType;
    panNumber: string;
    gstNumber: string | null;
    contactPerson: string;
    mobileNumber: string;
    email: string;
    addressLine1: string;
    addressLine2: string | null;
    city: string;
    pincode: string;
    stateCode: string;
    isRetention: boolean;
    retentionPct: Prisma.Decimal | number | null;
    isTds: boolean;
    tdsPct: Prisma.Decimal | number | null;
    comments: string | null;
    status: BusinessPartyStatus;
    createdById: string | null;
    updatedById: string | null;
    createdAt: Date;
    updatedAt: Date;
    createdBy?: { id: string; name: string; role: UserRole } | null;
    updatedBy?: { id: string; name: string; role: UserRole } | null;
    attachments?: Array<{
      id: string;
      documentType: string;
      documentLabel?: string | null;
      fileName: string;
      mimeType: string;
      fileSizeBytes: number;
      storageKey: string;
      uploadedById: string | null;
      uploadedAt: Date;
      uploadedBy?: { id: string; name: string; role: UserRole } | null;
    }>;
    _count?: {
      attachments?: number;
      customerProjects?: number;
      ownerProjects?: number;
      contractorProjects?: number;
      contracts?: number;
      raBills?: number;
      vendors?: number;
    };
  },
  redactFinancials = false
) {
  return {
    ...org,
    retentionPct: redactFinancials
      ? null
      : org.retentionPct !== null && org.retentionPct !== undefined
        ? Number(org.retentionPct)
        : null,
    tdsPct: redactFinancials
      ? null
      : org.tdsPct !== null && org.tdsPct !== undefined
        ? Number(org.tdsPct)
        : null,
    isRetention: redactFinancials ? false : org.isRetention,
    isTds: redactFinancials ? false : org.isTds,
  };
}

export async function getOrganizationReferences(orgId: string): Promise<OrganizationReferenceSummary> {
  const [projectsCount, contractsCount, raBillsCount, linkedVendors] = await Promise.all([
    prisma.project.count({
      where: {
        OR: [
          { customerOrgAddressId: orgId },
          { ownerOrgAddressId: orgId },
          { contractorOrgAddressId: orgId },
        ],
      },
    }),
    prisma.projectContract.count({ where: { partyAddressId: orgId } }),
    prisma.raBill.count({ where: { customerOrgAddressId: orgId } }),
    prisma.vendor.findMany({
      where: { organizationAddressDetailId: orgId },
      select: { id: true },
    }),
  ]);

  const vendorIds = linkedVendors.map((v) => v.id);
  let purchaseOrdersCount = 0;
  let grnsCount = 0;
  let expensesCount = 0;
  let equipmentCount = 0;
  let workersCount = 0;
  let manpowerLogsCount = 0;

  if (vendorIds.length > 0) {
    [
      purchaseOrdersCount,
      grnsCount,
      expensesCount,
      equipmentCount,
      workersCount,
      manpowerLogsCount,
    ] = await Promise.all([
      prisma.purchaseOrder.count({ where: { vendorId: { in: vendorIds } } }),
      prisma.goodsReceiptNote.count({ where: { vendorId: { in: vendorIds } } }),
      prisma.projectExpense.count({ where: { vendorId: { in: vendorIds } } }),
      prisma.equipment.count({ where: { vendorId: { in: vendorIds } } }),
      prisma.worker.count({ where: { vendorId: { in: vendorIds } } }),
      prisma.manpowerLog.count({ where: { vendorId: { in: vendorIds } } }),
    ]);
  }

  const totalReferences =
    projectsCount +
    contractsCount +
    raBillsCount +
    linkedVendors.length +
    purchaseOrdersCount +
    grnsCount +
    expensesCount +
    equipmentCount +
    workersCount +
    manpowerLogsCount;

  return {
    projectsCount,
    contractsCount,
    raBillsCount,
    vendorsCount: linkedVendors.length,
    purchaseOrdersCount,
    grnsCount,
    expensesCount,
    equipmentCount,
    workersCount,
    manpowerLogsCount,
    totalReferences,
    hasFinancialTransactions:
      raBillsCount + purchaseOrdersCount + grnsCount + expensesCount + contractsCount > 0,
  };
}

export async function listOrganizationAddressDetails(input: ListOrganizationsInput) {
  const isStorekeeperScoped = input.role === UserRole.STOREKEEPER && !input.hasBroadOrgPerm;
  const effectiveTypes = input.organizationType
    ? isStorekeeperScoped && !STOREKEEPER_ALLOWED_PARTY_TYPES.includes(input.organizationType)
      ? []
      : [input.organizationType]
    : isStorekeeperScoped
      ? STOREKEEPER_ALLOWED_PARTY_TYPES
      : undefined;

  if (effectiveTypes && effectiveTypes.length === 0) {
    return {
      rows: [],
      totalCount: 0,
      summary: {
        totalOrganizations: 0,
        customerRetentionTdsCount: 0,
        statesCount: 0,
        statesBreakdown: [] as Array<{ stateCode: string; count: number }>,
        complianceAttachmentsCount: 0,
      },
    };
  }

  const q = input.q?.trim();
  const baseTenantWhere: Prisma.OrganizationAddressDetailWhereInput = {
    tenantOrganizationId: input.tenantOrganizationId,
    ...(isStorekeeperScoped ? { organizationType: { in: STOREKEEPER_ALLOWED_PARTY_TYPES } } : {}),
  };

  const filteredWhere: Prisma.OrganizationAddressDetailWhereInput = {
    ...baseTenantWhere,
    ...(input.status && input.status !== 'ALL' ? { status: input.status } : {}),
    ...(effectiveTypes ? { organizationType: { in: effectiveTypes } } : {}),
    ...(input.stateCode ? { stateCode: input.stateCode.toUpperCase() } : {}),
    ...(q
      ? {
          OR: [
            { organizationName: { contains: q, mode: 'insensitive' } },
            { panNumber: { contains: q, mode: 'insensitive' } },
            { gstNumber: { contains: q, mode: 'insensitive' } },
            { contactPerson: { contains: q, mode: 'insensitive' } },
            { city: { contains: q, mode: 'insensitive' } },
          ],
        }
      : {}),
  };

  const skip = (input.page - 1) * input.pageSize;

  const [totalCount, rows, allTenantActiveOrgs] = await Promise.all([
    prisma.organizationAddressDetail.count({ where: filteredWhere }),
    prisma.organizationAddressDetail.findMany({
      where: filteredWhere,
      orderBy: [{ organizationName: 'asc' }, { createdAt: 'desc' }],
      skip,
      take: input.pageSize,
      include: {
        createdBy: { select: { id: true, name: true, role: true } },
        updatedBy: { select: { id: true, name: true, role: true } },
        attachments: {
          orderBy: { uploadedAt: 'asc' },
          select: {
            id: true,
            documentType: true,
            fileName: true,
            mimeType: true,
            fileSizeBytes: true,
            storageKey: true,
            uploadedById: true,
            uploadedAt: true,
          },
        },
        _count: {
          select: {
            attachments: true,
            customerProjects: true,
            ownerProjects: true,
            contractorProjects: true,
            contracts: true,
            raBills: true,
            vendors: true,
          },
        },
      },
    }),
    prisma.organizationAddressDetail.findMany({
      where: { ...baseTenantWhere, status: BusinessPartyStatus.ACTIVE },
      select: {
        id: true,
        organizationType: true,
        stateCode: true,
        isRetention: true,
        isTds: true,
        _count: { select: { attachments: true } },
      },
    }),
  ]);

  const stateCounts = new Map<string, number>();
  let customerRetentionTdsCount = 0;
  let complianceAttachmentsCount = 0;

  for (const row of allTenantActiveOrgs) {
    stateCounts.set(row.stateCode, (stateCounts.get(row.stateCode) ?? 0) + 1);
    complianceAttachmentsCount += row._count.attachments;
    if (
      !isStorekeeperScoped &&
      row.organizationType === BusinessPartyType.CUSTOMER &&
      (row.isRetention || row.isTds)
    ) {
      customerRetentionTdsCount += 1;
    }
  }

  const statesBreakdown = Array.from(stateCounts.entries())
    .map(([stateCode, count]) => ({ stateCode, count }))
    .sort((a, b) => b.count - a.count);

  return {
    rows: rows.map((r) => serializeOrgRecord(r, isStorekeeperScoped)),
    totalCount,
    summary: {
      totalOrganizations: allTenantActiveOrgs.length,
      customerRetentionTdsCount,
      statesCount: stateCounts.size,
      statesBreakdown,
      complianceAttachmentsCount,
    },
  };
}

export async function getOrganizationAddressDetailById(
  tenantOrganizationId: string,
  id: string,
  role: UserRole,
  hasBroadOrgPerm: boolean
) {
  const isStorekeeperScoped = role === UserRole.STOREKEEPER && !hasBroadOrgPerm;
  const org = await prisma.organizationAddressDetail.findFirst({
    where: {
      id,
      tenantOrganizationId,
      ...(isStorekeeperScoped ? { organizationType: { in: STOREKEEPER_ALLOWED_PARTY_TYPES } } : {}),
    },
    include: {
      createdBy: { select: { id: true, name: true, role: true } },
      updatedBy: { select: { id: true, name: true, role: true } },
      attachments: {
        orderBy: { uploadedAt: 'asc' },
        include: {
          uploadedBy: { select: { id: true, name: true, role: true } },
        },
      },
      vendors: {
        select: { id: true, projectId: true, vendorCode: true, name: true, isActive: true },
      },
      customerProjects: {
        select: { id: true, code: true, name: true, status: true },
        take: 10,
      },
      ownerProjects: {
        select: { id: true, code: true, name: true, status: true },
        take: 10,
      },
      contractorProjects: {
        select: { id: true, code: true, name: true, status: true },
        take: 10,
      },
    },
  });
  if (!org) return null;

  const references = await getOrganizationReferences(org.id);
  return {
    ...serializeOrgRecord(org, isStorekeeperScoped),
    vendors: org.vendors,
    customerProjects: org.customerProjects,
    ownerProjects: org.ownerProjects,
    contractorProjects: org.contractorProjects,
    references,
  };
}

export async function findDuplicateOrganization(params: {
  tenantOrganizationId: string;
  panNumber: string;
  gstNumber: string | null;
  organizationType: BusinessPartyType;
  excludeId?: string;
}) {
  const dup = await prisma.organizationAddressDetail.findFirst({
    where: {
      tenantOrganizationId: params.tenantOrganizationId,
      organizationType: params.organizationType,
      ...(params.excludeId ? { id: { not: params.excludeId } } : {}),
      OR: [
        { panNumber: params.panNumber },
        ...(params.gstNumber ? [{ gstNumber: params.gstNumber }] : []),
      ],
    },
    select: { id: true, organizationName: true, panNumber: true, gstNumber: true },
  });
  return dup;
}

export async function syncSupplierOrganizationToVendor(params: {
  tenantOrganizationId: string;
  organizationId: string;
  projectId?: string | null;
}) {
  const org = await prisma.organizationAddressDetail.findFirst({
    where: { id: params.organizationId, tenantOrganizationId: params.tenantOrganizationId },
  });
  if (!org) {
    throw new Error('Organization record not found.');
  }
  if (
    org.organizationType !== BusinessPartyType.SUPPLIER &&
    org.organizationType !== BusinessPartyType.SUB_CONTRACTOR
  ) {
    throw new Error('Only Supplier or Sub Contractor organizations can be synced to Vendor/Supplier master.');
  }

  const existingLinked = await prisma.vendor.findFirst({
    where: {
      organizationAddressDetailId: org.id,
      projectId: params.projectId ?? null,
    },
  });

  const composedAddress = [org.addressLine1, org.addressLine2, org.city, org.pincode]
    .filter(Boolean)
    .join(', ');

  const vendorType = org.organizationType === BusinessPartyType.SUB_CONTRACTOR ? 'SUBCONTRACTOR' : 'MATERIAL_SUPPLIER';

  if (existingLinked) {
    return prisma.vendor.update({
      where: { id: existingLinked.id },
      data: {
        name: org.organizationName,
        gstNumber: org.gstNumber,
        panNumber: org.panNumber,
        contactPerson: org.contactPerson,
        phone: org.mobileNumber,
        email: org.email,
        address: composedAddress,
        addressLine1: org.addressLine1,
        addressLine2: org.addressLine2,
        city: org.city,
        pinCode: org.pincode,
        stateCode: org.stateCode,
        vendorType,
        isActive: org.status === BusinessPartyStatus.ACTIVE,
      },
    });
  }

  return prisma.vendor.create({
    data: {
      projectId: params.projectId ?? null,
      organizationAddressDetailId: org.id,
      vendorCode: `SUP-${org.panNumber.slice(0, 5)}-${Date.now().toString().slice(-3)}`,
      name: org.organizationName,
      gstNumber: org.gstNumber,
      panNumber: org.panNumber,
      contactPerson: org.contactPerson,
      phone: org.mobileNumber,
      email: org.email,
      address: composedAddress,
      addressLine1: org.addressLine1,
      addressLine2: org.addressLine2,
      city: org.city,
      pinCode: org.pincode,
      stateCode: org.stateCode,
      vendorType,
      isActive: org.status === BusinessPartyStatus.ACTIVE,
    },
  });
}

export async function hardDeleteOrganizationWithFiles(orgId: string) {
  const attachments = await prisma.organizationAddressAttachment.findMany({
    where: { organizationAddressDetailId: orgId },
    select: { storageKey: true },
  });
  await prisma.organizationAddressDetail.delete({ where: { id: orgId } });
  for (const att of attachments) {
    await removeOrganizationAttachmentFile(att.storageKey);
  }
}

export async function buildOrganizationReportsSummary(tenantOrganizationId: string) {
  const orgs = await prisma.organizationAddressDetail.findMany({
    where: { tenantOrganizationId },
    orderBy: { organizationName: 'asc' },
    include: {
      customerProjects: {
        select: {
          id: true,
          code: true,
          name: true,
          contractValue: true,
          raBills: {
            where: { stage: { not: RaBillStage.REJECTED } },
            select: { grossAmount: true, netPayable: true, paidAmount: true, retentionAmount: true, tdsAmount: true },
          },
        },
      },
      ownerProjects: { select: { id: true, code: true, name: true, contractValue: true } },
      contractorProjects: { select: { id: true, code: true, name: true, contractValue: true } },
      contracts: { select: { id: true, contractNumber: true, contractType: true, contractValue: true } },
      vendors: {
        select: {
          id: true,
          purchaseOrders: {
            where: { status: { not: PurchaseOrderStatus.CANCELLED } },
            select: { id: true, totalAmount: true },
          },
          grns: {
            where: { status: 'POSTED' },
            select: { id: true, totalAmount: true },
          },
          expenses: {
            select: { id: true, amount: true, paymentStatus: true },
          },
        },
      },
    },
  });

  const customerBillingSummary = orgs
    .filter((o) => o.organizationType === BusinessPartyType.CUSTOMER)
    .map((o) => {
      const bills = o.customerProjects.flatMap((p) => p.raBills);
      const billedGross = bills.reduce((s, b) => s + Number(b.grossAmount), 0);
      const totalPaid = bills.reduce((s, b) => s + Number(b.paidAmount), 0);
      const totalRetention = bills.reduce((s, b) => s + Number(b.retentionAmount), 0);
      const totalTds = bills.reduce((s, b) => s + Number(b.tdsAmount), 0);
      return {
        organizationId: o.id,
        organizationName: o.organizationName,
        panNumber: o.panNumber,
        gstNumber: o.gstNumber,
        stateCode: o.stateCode,
        isRetention: o.isRetention,
        retentionPct: o.retentionPct ? Number(o.retentionPct) : null,
        isTds: o.isTds,
        tdsPct: o.tdsPct ? Number(o.tdsPct) : null,
        projectsCount: o.customerProjects.length,
        raBillsCount: bills.length,
        billedGross: Math.round(billedGross * 100) / 100,
        totalPaid: Math.round(totalPaid * 100) / 100,
        totalRetention: Math.round(totalRetention * 100) / 100,
        totalTds: Math.round(totalTds * 100) / 100,
      };
    });

  const supplierPurchaseSummary = orgs
    .filter((o) => o.organizationType === BusinessPartyType.SUPPLIER || o.vendors.length > 0)
    .map((o) => {
      const pos = o.vendors.flatMap((v) => v.purchaseOrders);
      const grns = o.vendors.flatMap((v) => v.grns);
      const expenses = o.vendors.flatMap((v) => v.expenses);
      const totalPoValue = pos.reduce((s, p) => s + Number(p.totalAmount), 0);
      const totalGrnValue = grns.reduce((s, g) => s + Number(g.totalAmount), 0);
      const pendingExpenseDues = expenses
        .filter((e) => e.paymentStatus !== PaymentStatus.PAID)
        .reduce((s, e) => s + Number(e.amount), 0);
      return {
        organizationId: o.id,
        organizationName: o.organizationName,
        organizationType: o.organizationType,
        panNumber: o.panNumber,
        gstNumber: o.gstNumber,
        linkedVendorsCount: o.vendors.length,
        poCount: pos.length,
        grnCount: grns.length,
        totalPoValue: Math.round(totalPoValue * 100) / 100,
        totalGrnValue: Math.round(totalGrnValue * 100) / 100,
        pendingExpenseDues: Math.round(pendingExpenseDues * 100) / 100,
      };
    });

  const contractorSummary = orgs
    .filter(
      (o) =>
        o.organizationType === BusinessPartyType.MAIN_CONTRACTOR ||
        o.organizationType === BusinessPartyType.SUB_CONTRACTOR ||
        o.organizationType === BusinessPartyType.OWNER
    )
    .map((o) => ({
      organizationId: o.id,
      organizationName: o.organizationName,
      organizationType: o.organizationType,
      panNumber: o.panNumber,
      stateCode: o.stateCode,
      associatedProjectsCount: o.ownerProjects.length + o.contractorProjects.length,
      contractsCount: o.contracts.length,
      totalContractValue: o.contracts.reduce((s, c) => s + Number(c.contractValue), 0),
    }));

  return {
    customerBillingSummary,
    supplierPurchaseSummary,
    contractorSummary,
  };
}
