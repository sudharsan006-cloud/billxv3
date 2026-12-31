import { Prisma, UserRole } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { INDIA_STATE_BY_NAME, INVESTOR_TYPES } from './investor.types';
import { removeInvestorAttachmentFile } from './investorAttachment.service';

export interface ListInvestorsInput {
  tenantOrganizationId: string;
  userId: string;
  userEmail: string;
  role: UserRole;
  q?: string;
  investorType?: string;
  stateCountry?: string;
  tdsFilter?: 'ALL' | 'TDS_APPLICABLE' | 'TDS_NOT_APPLICABLE';
  status?: 'ACTIVE' | 'INACTIVE' | 'ALL';
  page: number;
  pageSize: number;
}

function serializeInvestor(inv: any) {
  return {
    id: inv.id,
    tenantOrganizationId: inv.tenantOrganizationId ?? null,
    organizationName: inv.organizationName || inv.name,
    name: inv.name,
    investorType: inv.investorType,
    panNumber: inv.panNumber || '',
    gstNumber: inv.gstNumber || null,
    contactPerson: inv.contactPerson || inv.name,
    mobileNumber: inv.mobileNumber || inv.contactPhone || '',
    emailAddress: inv.emailAddress || inv.contactEmail || '',
    addressLine1: inv.addressLine1 || '',
    addressLine2City: inv.addressLine2City || '',
    state: inv.state || '',
    country: inv.country || 'India',
    tdsApplicable: Boolean(inv.tdsApplicable),
    tdsPercentage:
      inv.tdsApplicable && inv.tdsPercentage !== null && inv.tdsPercentage !== undefined
        ? Number(inv.tdsPercentage)
        : null,
    comments: inv.comments ?? null,
    status: inv.status || 'ACTIVE',
    userId: inv.userId ?? null,
    createdById: inv.createdById ?? null,
    updatedById: inv.updatedById ?? null,
    createdAt: inv.createdAt,
    updatedAt: inv.updatedAt || inv.createdAt,
    createdBy: inv.createdBy ?? null,
    updatedBy: inv.updatedBy ?? null,
    attachments: inv.attachments ?? [],
    _count: inv._count ?? { attachments: inv.attachments?.length ?? 0, investments: 0 },
  };
}

function buildScopeWhere(params: {
  tenantOrganizationId: string;
  userId: string;
  userEmail: string;
  role: UserRole;
}): Prisma.InvestorWhereInput {
  if (params.role === UserRole.INVESTOR) {
    return {
      OR: [
        { userId: params.userId },
        ...(params.userEmail
          ? [{ emailAddress: { equals: params.userEmail, mode: 'insensitive' as const } }]
          : []),
      ],
    };
  }
  return { tenantOrganizationId: params.tenantOrganizationId };
}

export async function listInvestors(input: ListInvestorsInput) {
  const baseWhere = buildScopeWhere(input);
  const q = input.q?.trim();

  let stateCountryFilter: Prisma.InvestorWhereInput = {};
  const sc = input.stateCountry?.trim();
  if (sc && sc !== 'ALL') {
    if (sc === 'OVERSEAS') {
      stateCountryFilter = {
        country: { not: 'India', mode: 'insensitive' },
      };
    } else if (sc === 'India' || sc === 'Singapore') {
      stateCountryFilter = {
        OR: [
          { country: { equals: sc, mode: 'insensitive' } },
          { state: { contains: sc, mode: 'insensitive' } },
        ],
      };
    } else {
      stateCountryFilter = {
        OR: [
          { state: { equals: sc, mode: 'insensitive' } },
          { country: { equals: sc, mode: 'insensitive' } },
        ],
      };
    }
  }

  let tdsWhere: Prisma.InvestorWhereInput = {};
  if (input.tdsFilter === 'TDS_APPLICABLE') {
    tdsWhere = { tdsApplicable: true };
  } else if (input.tdsFilter === 'TDS_NOT_APPLICABLE') {
    tdsWhere = { tdsApplicable: false };
  }

  const validType =
    input.investorType && (INVESTOR_TYPES as readonly string[]).includes(input.investorType.toUpperCase())
      ? input.investorType.toUpperCase()
      : undefined;

  const filteredWhere: Prisma.InvestorWhereInput = {
    ...baseWhere,
    ...(input.status && input.status !== 'ALL' ? { status: input.status } : {}),
    ...(validType ? { investorType: validType } : {}),
    ...stateCountryFilter,
    ...tdsWhere,
    ...(q
      ? {
          OR: [
            { organizationName: { contains: q, mode: 'insensitive' } },
            { name: { contains: q, mode: 'insensitive' } },
            { panNumber: { contains: q, mode: 'insensitive' } },
            { gstNumber: { contains: q, mode: 'insensitive' } },
          ],
        }
      : {}),
  };

  const skip = (input.page - 1) * input.pageSize;

  const [totalCount, rows, activeTenantRows] = await Promise.all([
    prisma.investor.count({ where: filteredWhere }),
    prisma.investor.findMany({
      where: filteredWhere,
      orderBy: [{ createdAt: 'desc' }],
      skip,
      take: input.pageSize,
      include: {
        createdBy: { select: { id: true, name: true, role: true } },
        updatedBy: { select: { id: true, name: true, role: true } },
        attachments: {
          orderBy: { uploadedAt: 'asc' },
          include: {
            uploadedBy: { select: { id: true, name: true, role: true } },
          },
        },
        _count: {
          select: {
            attachments: true,
            investments: true,
          },
        },
      },
    }),
    prisma.investor.findMany({
      where: { ...baseWhere, status: 'ACTIVE' },
      select: {
        id: true,
        state: true,
        country: true,
        tdsApplicable: true,
        tdsPercentage: true,
        _count: { select: { attachments: true } },
      },
    }),
  ]);

  let tdsActiveCount = 0;
  let documentsCount = 0;
  const tdsRatesSet = new Set<string>();
  const stateLabelsSet = new Set<string>();
  let hasOverseas = false;

  for (const r of activeTenantRows) {
    documentsCount += r._count.attachments;
    if (r.tdsApplicable) {
      tdsActiveCount += 1;
      if (r.tdsPercentage !== null && r.tdsPercentage !== undefined) {
        tdsRatesSet.add(`${Number(r.tdsPercentage).toFixed(2)}%`);
      }
    }
    const country = (r.country || 'India').trim();
    const state = (r.state || '').trim();
    if (country.toLowerCase() !== 'india') {
      hasOverseas = true;
      stateLabelsSet.add(country === 'Singapore' ? 'SG' : country.slice(0, 3).toUpperCase());
    } else if (state) {
      const stMeta = INDIA_STATE_BY_NAME.get(state.toLowerCase());
      stateLabelsSet.add(stMeta ? stMeta.abbr : state.slice(0, 2).toUpperCase());
    }
  }

  return {
    rows: rows.map(serializeInvestor),
    totalCount,
    summary: {
      activeInvestorsCount: activeTenantRows.length,
      tdsActiveCount,
      configuredTdsRates: Array.from(tdsRatesSet),
      stateCodes: Array.from(stateLabelsSet).slice(0, 4),
      hasOverseas,
      documentsCount,
    },
  };
}

export async function getInvestorById(params: {
  id: string;
  tenantOrganizationId: string;
  userId: string;
  userEmail: string;
  role: UserRole;
}) {
  const scope = buildScopeWhere(params);
  const inv = await prisma.investor.findFirst({
    where: {
      id: params.id,
      ...scope,
    },
    include: {
      createdBy: { select: { id: true, name: true, role: true } },
      updatedBy: { select: { id: true, name: true, role: true } },
      attachments: {
        orderBy: { uploadedAt: 'asc' },
        include: { uploadedBy: { select: { id: true, name: true, role: true } } },
      },
      _count: { select: { attachments: true, investments: true } },
    },
  });
  return inv ? serializeInvestor(inv) : null;
}

export async function findDuplicateInvestor(params: {
  tenantOrganizationId: string;
  panNumber: string;
  excludeId?: string;
}) {
  return prisma.investor.findFirst({
    where: {
      tenantOrganizationId: params.tenantOrganizationId,
      panNumber: params.panNumber,
      ...(params.excludeId ? { id: { not: params.excludeId } } : {}),
    },
    select: { id: true, organizationName: true, name: true, panNumber: true },
  });
}

export async function hardDeleteInvestorWithFiles(investorId: string) {
  const attachments = await prisma.investorAttachment.findMany({
    where: { investorId },
    select: { storageKey: true },
  });
  await prisma.investor.delete({ where: { id: investorId } });
  for (const att of attachments) {
    await removeInvestorAttachmentFile(att.storageKey);
  }
}

export { serializeInvestor };
