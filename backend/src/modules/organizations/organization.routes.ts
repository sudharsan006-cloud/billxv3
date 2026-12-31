import { Router } from 'express';
import multer from 'multer';
import { BusinessPartyStatus, BusinessPartyType, OrganizationDocumentType, UserRole } from '@prisma/client';
import { authenticate } from '../../middleware/authenticate';
import { authorize, authorizeAny, checkRolePermission } from '../../middleware/rbac';
import { recordAuditLog } from '../../middleware/audit';
import { validate } from '../../middleware/validate';
import { PERMISSIONS } from '../auth/permissions';
import { prisma } from '../../config/prisma';
import { INDIAN_STATES, STOREKEEPER_ALLOWED_PARTY_TYPES } from './organization.types';
import {
  organizationStatusSchema,
  organizationUpsertSchema,
  sanitizeOrganizationPayload,
} from './organization.validation';
import {
  buildOrganizationReportsSummary,
  findDuplicateOrganization,
  getOrganizationAddressDetailById,
  getOrganizationReferences,
  hardDeleteOrganizationWithFiles,
  listOrganizationAddressDetails,
  syncSupplierOrganizationToVendor,
} from './organization.service';
import {
  MAX_ORG_ATTACHMENTS,
  MAX_ORG_ATTACHMENT_BYTES,
  openOrganizationAttachmentStream,
  removeOrganizationAttachmentFile,
  uploadOrganizationAttachments,
} from './organizationAttachment.service';

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_ORG_ATTACHMENT_BYTES,
    files: MAX_ORG_ATTACHMENTS,
  },
});

function parseDocType(val: unknown): OrganizationDocumentType {
  if (typeof val === 'string' && Object.values(OrganizationDocumentType).includes(val as OrganizationDocumentType)) {
    return val as OrganizationDocumentType;
  }
  return OrganizationDocumentType.OTHER;
}

function parseDocLabel(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim().slice(0, 150);
  return trimmed || null;
}

// GET /api/v1/organizations/states
router.get('/states', authenticate, (_req, res) => {
  res.json({ success: true, data: INDIAN_STATES });
});

// GET /api/v1/organizations/reports/summary
router.get(
  '/reports/summary',
  authenticate,
  authorizeAny(PERMISSIONS.ORGANIZATION_READ, PERMISSIONS.REPORT_EXPORT),
  async (req, res) => {
    const summary = await buildOrganizationReportsSummary(req.auth!.organizationId);
    res.json({ success: true, data: summary });
  }
);

// GET /api/v1/organizations
router.get(
  '/',
  authenticate,
  authorizeAny(PERMISSIONS.ORGANIZATION_READ, PERMISSIONS.SUPPLIER_READ, PERMISSIONS.MASTER_READ),
  async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const rawType = typeof req.query.organizationType === 'string' ? req.query.organizationType.trim() : '';
    const organizationType =
      rawType && rawType !== 'ALL' && Object.values(BusinessPartyType).includes(rawType as BusinessPartyType)
        ? (rawType as BusinessPartyType)
        : undefined;
    const rawState = typeof req.query.stateCode === 'string' ? req.query.stateCode.trim().toUpperCase() : '';
    const stateCode = rawState && rawState !== 'ALL' ? rawState : undefined;
    const rawStatus = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : 'ACTIVE';
    const status = rawStatus === 'INACTIVE' || rawStatus === 'ALL' ? rawStatus : 'ACTIVE';
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 6)));

    const hasBroadOrgPerm =
      req.auth!.role === UserRole.ADMIN ||
      (await checkRolePermission(req.auth!.role, PERMISSIONS.ORGANIZATION_CREATE)) ||
      (await checkRolePermission(req.auth!.role, PERMISSIONS.RA_BILL_READ));

    const result = await listOrganizationAddressDetails({
      tenantOrganizationId: req.auth!.organizationId,
      role: req.auth!.role,
      hasBroadOrgPerm,
      q,
      organizationType,
      stateCode,
      status,
      page,
      pageSize,
    });

    res.json({
      success: true,
      data: result.rows,
      pagination: {
        page,
        pageSize,
        totalCount: result.totalCount,
        totalPages: Math.max(1, Math.ceil(result.totalCount / pageSize)),
      },
      summary: result.summary,
    });
  }
);

// GET /api/v1/organizations/:id
router.get(
  '/:id',
  authenticate,
  authorizeAny(PERMISSIONS.ORGANIZATION_READ, PERMISSIONS.SUPPLIER_READ, PERMISSIONS.MASTER_READ),
  async (req, res) => {
    const hasBroadOrgPerm =
      req.auth!.role === UserRole.ADMIN ||
      (await checkRolePermission(req.auth!.role, PERMISSIONS.ORGANIZATION_CREATE)) ||
      (await checkRolePermission(req.auth!.role, PERMISSIONS.RA_BILL_READ));

    const org = await getOrganizationAddressDetailById(
      req.auth!.organizationId,
      req.params.id,
      req.auth!.role,
      hasBroadOrgPerm
    );
    if (!org) {
      res.status(404).json({ success: false, error: 'Organization record not found.' });
      return;
    }
    res.json({ success: true, data: org });
  }
);

// POST /api/v1/organizations
router.post(
  '/',
  authenticate,
  authorize(PERMISSIONS.ORGANIZATION_CREATE),
  validate({ body: organizationUpsertSchema }),
  async (req, res) => {
    const clean = sanitizeOrganizationPayload(req.body);
    const dup = await findDuplicateOrganization({
      tenantOrganizationId: req.auth!.organizationId,
      panNumber: clean.panNumber,
      gstNumber: clean.gstNumber,
      organizationType: clean.organizationType,
    });
    if (dup) {
      res.status(409).json({
        success: false,
        error: `Duplicate ${clean.organizationType.replace('_', ' ')} organization exists for PAN ${clean.panNumber}${clean.gstNumber ? ` / GST ${clean.gstNumber}` : ''} (${dup.organizationName}).`,
      });
      return;
    }

    const created = await prisma.organizationAddressDetail.create({
      data: {
        ...clean,
        tenantOrganizationId: req.auth!.organizationId,
        createdById: req.auth!.userId,
        updatedById: req.auth!.userId,
      },
      include: {
        createdBy: { select: { id: true, name: true, role: true } },
        updatedBy: { select: { id: true, name: true, role: true } },
        attachments: true,
      },
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'ORG_ADDRESS_CREATE',
      resourceType: 'OrganizationAddressDetail',
      resourceId: created.id,
      afterState: created,
      status: 'SUCCESS',
      req,
    });

    res.status(201).json({
      success: true,
      data: {
        ...created,
        retentionPct: created.retentionPct !== null ? Number(created.retentionPct) : null,
        tdsPct: created.tdsPct !== null ? Number(created.tdsPct) : null,
      },
    });
  }
);

// PUT /api/v1/organizations/:id
router.put(
  '/:id',
  authenticate,
  authorize(PERMISSIONS.ORGANIZATION_UPDATE),
  validate({ body: organizationUpsertSchema }),
  async (req, res) => {
    const existing = await prisma.organizationAddressDetail.findFirst({
      where: { id: req.params.id, tenantOrganizationId: req.auth!.organizationId },
    });
    if (!existing) {
      res.status(404).json({ success: false, error: 'Organization record not found.' });
      return;
    }

    const clean = sanitizeOrganizationPayload(req.body);
    const refs = await getOrganizationReferences(existing.id);

    // Protect PAN / GST identifiers once posted transactions reference this record
    if (refs.hasFinancialTransactions) {
      if (existing.panNumber !== clean.panNumber || (existing.gstNumber || null) !== (clean.gstNumber || null)) {
        res.status(400).json({
          success: false,
          error:
            'PAN and GST numbers are locked because posted bills, contracts, purchase orders, or expenses already reference this organization.',
        });
        return;
      }
    }

    const dup = await findDuplicateOrganization({
      tenantOrganizationId: req.auth!.organizationId,
      panNumber: clean.panNumber,
      gstNumber: clean.gstNumber,
      organizationType: clean.organizationType,
      excludeId: existing.id,
    });
    if (dup) {
      res.status(409).json({
        success: false,
        error: `Another ${clean.organizationType.replace('_', ' ')} organization already uses PAN ${clean.panNumber} (${dup.organizationName}).`,
      });
      return;
    }

    const updated = await prisma.organizationAddressDetail.update({
      where: { id: existing.id },
      data: {
        ...clean,
        updatedById: req.auth!.userId,
      },
      include: {
        createdBy: { select: { id: true, name: true, role: true } },
        updatedBy: { select: { id: true, name: true, role: true } },
        attachments: {
          orderBy: { uploadedAt: 'asc' },
          include: { uploadedBy: { select: { id: true, name: true, role: true } } },
        },
      },
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'ORG_ADDRESS_UPDATE',
      resourceType: 'OrganizationAddressDetail',
      resourceId: updated.id,
      beforeState: existing,
      afterState: updated,
      status: 'SUCCESS',
      req,
    });

    res.json({
      success: true,
      data: {
        ...updated,
        retentionPct: updated.retentionPct !== null ? Number(updated.retentionPct) : null,
        tdsPct: updated.tdsPct !== null ? Number(updated.tdsPct) : null,
      },
    });
  }
);

// PATCH /api/v1/organizations/:id/status
router.patch(
  '/:id/status',
  authenticate,
  authorize(PERMISSIONS.ORGANIZATION_STATUS_MANAGE),
  validate({ body: organizationStatusSchema }),
  async (req, res) => {
    const existing = await prisma.organizationAddressDetail.findFirst({
      where: { id: req.params.id, tenantOrganizationId: req.auth!.organizationId },
    });
    if (!existing) {
      res.status(404).json({ success: false, error: 'Organization record not found.' });
      return;
    }

    const updated = await prisma.organizationAddressDetail.update({
      where: { id: existing.id },
      data: {
        status: req.body.status,
        updatedById: req.auth!.userId,
      },
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: `ORG_ADDRESS_STATUS_${req.body.status}`,
      resourceType: 'OrganizationAddressDetail',
      resourceId: updated.id,
      beforeState: { status: existing.status },
      afterState: { status: updated.status },
      status: 'SUCCESS',
      req,
    });

    res.json({ success: true, data: updated });
  }
);

// DELETE /api/v1/organizations/:id
router.delete(
  '/:id',
  authenticate,
  authorize(PERMISSIONS.ORGANIZATION_DELETE),
  async (req, res) => {
    const existing = await prisma.organizationAddressDetail.findFirst({
      where: { id: req.params.id, tenantOrganizationId: req.auth!.organizationId },
    });
    if (!existing) {
      res.status(404).json({ success: false, error: 'Organization record not found.' });
      return;
    }

    const refs = await getOrganizationReferences(existing.id);
    if (refs.totalReferences > 0) {
      res.status(409).json({
        success: false,
        code: 'REFERENCED_IN_TRANSACTIONS',
        canDeactivate: true,
        references: refs,
        error: `Cannot delete "${existing.organizationName}" because it is referenced by ${refs.totalReferences} business record(s) (Projects: ${refs.projectsCount}, Contracts: ${refs.contractsCount}, RA Bills: ${refs.raBillsCount}, Suppliers/PO/GRN/Expenses: ${refs.vendorsCount + refs.purchaseOrdersCount + refs.grnsCount + refs.expensesCount}). Mark it Inactive instead to preserve historical records.`,
      });
      return;
    }

    await hardDeleteOrganizationWithFiles(existing.id);

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'ORG_ADDRESS_DELETE',
      resourceType: 'OrganizationAddressDetail',
      resourceId: existing.id,
      beforeState: existing,
      status: 'SUCCESS',
      req,
    });

    res.json({ success: true, message: 'Organization record deleted permanently.' });
  }
);

// POST /api/v1/organizations/:id/link-vendor
router.post(
  '/:id/link-vendor',
  authenticate,
  authorizeAny(PERMISSIONS.ORGANIZATION_UPDATE, PERMISSIONS.SUPPLIER_MANAGE),
  async (req, res) => {
    const projectId = typeof req.body?.projectId === 'string' && req.body.projectId ? req.body.projectId : null;
    try {
      const vendor = await syncSupplierOrganizationToVendor({
        tenantOrganizationId: req.auth!.organizationId,
        organizationId: req.params.id,
        projectId,
      });
      await recordAuditLog({
        actorId: req.auth!.userId,
        actorRole: req.auth!.role,
        projectId,
        action: 'ORG_LINK_VENDOR',
        resourceType: 'Vendor',
        resourceId: vendor.id,
        metadata: { organizationAddressDetailId: req.params.id },
        status: 'SUCCESS',
        req,
      });
      res.status(201).json({ success: true, data: vendor });
    } catch (err: unknown) {
      res.status(400).json({
        success: false,
        error: err instanceof Error ? err.message : 'Unable to link organization to Supplier Master.',
      });
    }
  }
);

// POST /api/v1/organizations/:id/attachments
router.post(
  '/:id/attachments',
  authenticate,
  authorizeAny(PERMISSIONS.ORGANIZATION_ATTACHMENT_WRITE, PERMISSIONS.ORGANIZATION_UPDATE),
  upload.array('attachments', MAX_ORG_ATTACHMENTS),
  async (req, res) => {
    const org = await prisma.organizationAddressDetail.findFirst({
      where: { id: req.params.id, tenantOrganizationId: req.auth!.organizationId },
    });
    if (!org) {
      res.status(404).json({ success: false, error: 'Organization record not found.' });
      return;
    }

    const uploadedFiles = (req.files as Express.Multer.File[]) || [];
    if (uploadedFiles.length === 0) {
      res.status(400).json({ success: false, error: 'Select at least one document to upload.' });
      return;
    }

    const rawTypes = req.body?.documentTypes ?? req.body?.documentType;
    const typeList = Array.isArray(rawTypes) ? rawTypes : [rawTypes];
    const rawLabels = req.body?.documentLabels ?? req.body?.documentLabel;
    const labelList = Array.isArray(rawLabels) ? rawLabels : [rawLabels];

    try {
      const created = await uploadOrganizationAttachments({
        tenantOrganizationId: req.auth!.organizationId,
        organizationAddressDetailId: org.id,
        uploadedById: req.auth!.userId,
        files: uploadedFiles.map((file, idx) => ({
          file,
          documentType: parseDocType(typeList[idx] ?? typeList[0]),
          documentLabel: parseDocLabel(labelList[idx] ?? labelList[0]),
        })),
      });

      await recordAuditLog({
        actorId: req.auth!.userId,
        actorRole: req.auth!.role,
        action: 'ORG_ATTACHMENT_UPLOAD',
        resourceType: 'OrganizationAddressDetail',
        resourceId: org.id,
        metadata: { count: created.length, files: created.map((c) => c.fileName) },
        status: 'SUCCESS',
        req,
      });

      res.status(201).json({ success: true, data: created });
    } catch (err: unknown) {
      res.status(400).json({
        success: false,
        error: err instanceof Error ? err.message : 'Attachment upload failed.',
      });
    }
  }
);

// GET /api/v1/organizations/:id/attachments/:attachmentId/download
router.get(
  '/:id/attachments/:attachmentId/download',
  authenticate,
  authorizeAny(PERMISSIONS.ORGANIZATION_ATTACHMENT_READ, PERMISSIONS.ORGANIZATION_READ),
  async (req, res) => {
    const isStorekeeperScoped =
      req.auth!.role === UserRole.STOREKEEPER &&
      !(await checkRolePermission(req.auth!.role, PERMISSIONS.ORGANIZATION_CREATE));

    const attachment = await prisma.organizationAddressAttachment.findFirst({
      where: {
        id: req.params.attachmentId,
        organizationAddressDetailId: req.params.id,
        organizationAddressDetail: {
          tenantOrganizationId: req.auth!.organizationId,
          ...(isStorekeeperScoped ? { organizationType: { in: STOREKEEPER_ALLOWED_PARTY_TYPES } } : {}),
        },
      },
    });
    if (!attachment) {
      res.status(404).json({ success: false, error: 'Attachment not found or access denied.' });
      return;
    }

    const stored = await openOrganizationAttachmentStream(attachment.storageKey);
    if (!stored) {
      res.status(404).json({ success: false, error: 'Stored file not found in object storage.' });
      return;
    }

    res.setHeader('Content-Type', attachment.mimeType || stored.contentType || 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${attachment.fileName.replace(/["\r\n]/g, '')}"`
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    stored.stream.pipe(res);
  }
);

// DELETE /api/v1/organizations/:id/attachments/:attachmentId
router.delete(
  '/:id/attachments/:attachmentId',
  authenticate,
  authorizeAny(PERMISSIONS.ORGANIZATION_ATTACHMENT_WRITE, PERMISSIONS.ORGANIZATION_UPDATE),
  async (req, res) => {
    const attachment = await prisma.organizationAddressAttachment.findFirst({
      where: {
        id: req.params.attachmentId,
        organizationAddressDetailId: req.params.id,
        organizationAddressDetail: { tenantOrganizationId: req.auth!.organizationId },
      },
    });
    if (!attachment) {
      res.status(404).json({ success: false, error: 'Attachment not found.' });
      return;
    }

    await prisma.organizationAddressAttachment.delete({ where: { id: attachment.id } });
    await removeOrganizationAttachmentFile(attachment.storageKey);

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'ORG_ATTACHMENT_DELETE',
      resourceType: 'OrganizationAddressAttachment',
      resourceId: attachment.id,
      beforeState: { fileName: attachment.fileName, documentType: attachment.documentType },
      status: 'SUCCESS',
      req,
    });

    res.json({ success: true });
  }
);

// Prevent status/type import mismatch in unused TS checks if any
export { BusinessPartyStatus };
export default router;
