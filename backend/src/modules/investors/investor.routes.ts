import { Router } from 'express';
import multer from 'multer';
import { InvestorDocumentType, UserRole } from '@prisma/client';
import { authenticate } from '../../middleware/authenticate';
import { authorize, authorizeAny } from '../../middleware/rbac';
import { recordAuditLog } from '../../middleware/audit';
import { validate } from '../../middleware/validate';
import { PERMISSIONS } from '../auth/permissions';
import { prisma } from '../../config/prisma';
import {
  investorStatusSchema,
  investorUpsertSchema,
  sanitizeInvestorPayload,
} from './investor.validation';
import {
  findDuplicateInvestor,
  getInvestorById,
  hardDeleteInvestorWithFiles,
  listInvestors,
  serializeInvestor,
} from './investor.service';
import {
  MAX_INVESTOR_ATTACHMENTS,
  MAX_INVESTOR_ATTACHMENT_BYTES,
  openInvestorAttachmentStream,
  removeInvestorAttachmentFile,
  uploadInvestorAttachments,
} from './investorAttachment.service';

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_INVESTOR_ATTACHMENT_BYTES,
    files: MAX_INVESTOR_ATTACHMENTS,
  },
});

function parseDocType(val: unknown): InvestorDocumentType {
  if (typeof val === 'string' && Object.values(InvestorDocumentType).includes(val as InvestorDocumentType)) {
    return val as InvestorDocumentType;
  }
  return InvestorDocumentType.COMPANY_PROSPECTUS;
}

function parseDocLabel(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim().slice(0, 150);
  return trimmed || null;
}

// GET /api/v1/investors
router.get(
  '/',
  authenticate,
  authorize(PERMISSIONS.INVESTOR_READ),
  async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const investorType = typeof req.query.investorType === 'string' ? req.query.investorType : undefined;
    const stateCountry = typeof req.query.stateCountry === 'string' ? req.query.stateCountry : undefined;
    const rawTds = typeof req.query.tdsFilter === 'string' ? req.query.tdsFilter.trim().toUpperCase() : 'ALL';
    const tdsFilter =
      rawTds === 'TDS_APPLICABLE' || rawTds === 'TDS_NOT_APPLICABLE' ? rawTds : 'ALL';
    const rawStatus = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : 'ACTIVE';
    const status = rawStatus === 'INACTIVE' || rawStatus === 'ALL' ? rawStatus : 'ACTIVE';
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 6)));

    const result = await listInvestors({
      tenantOrganizationId: req.auth!.organizationId,
      userId: req.auth!.userId,
      userEmail: req.auth!.email,
      role: req.auth!.role,
      q,
      investorType,
      stateCountry,
      tdsFilter,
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

// GET /api/v1/investors/:id
router.get(
  '/:id',
  authenticate,
  authorize(PERMISSIONS.INVESTOR_READ),
  async (req, res) => {
    const inv = await getInvestorById({
      id: req.params.id,
      tenantOrganizationId: req.auth!.organizationId,
      userId: req.auth!.userId,
      userEmail: req.auth!.email,
      role: req.auth!.role,
    });
    if (!inv) {
      res.status(404).json({ success: false, error: 'Investor record not found.' });
      return;
    }
    res.json({ success: true, data: inv });
  }
);

// POST /api/v1/investors
router.post(
  '/',
  authenticate,
  authorize(PERMISSIONS.INVESTOR_CREATE),
  validate({ body: investorUpsertSchema }),
  async (req, res) => {
    const clean = sanitizeInvestorPayload(req.body);
    const dup = await findDuplicateInvestor({
      tenantOrganizationId: req.auth!.organizationId,
      panNumber: clean.panNumber,
    });
    if (dup) {
      res.status(409).json({
        success: false,
        error: `An investor record with PAN ${clean.panNumber} already exists (${dup.organizationName || dup.name}).`,
      });
      return;
    }

    const created = await prisma.investor.create({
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
        _count: { select: { attachments: true, investments: true } },
      },
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'INVESTOR_ADDRESS_CREATE',
      resourceType: 'Investor',
      resourceId: created.id,
      afterState: created,
      status: 'SUCCESS',
      req,
    });

    res.status(201).json({ success: true, data: serializeInvestor(created) });
  }
);

// PUT /api/v1/investors/:id
router.put(
  '/:id',
  authenticate,
  authorize(PERMISSIONS.INVESTOR_UPDATE),
  validate({ body: investorUpsertSchema }),
  async (req, res) => {
    const existing = await prisma.investor.findFirst({
      where: { id: req.params.id, tenantOrganizationId: req.auth!.organizationId },
    });
    if (!existing) {
      res.status(404).json({ success: false, error: 'Investor record not found.' });
      return;
    }

    const clean = sanitizeInvestorPayload(req.body);
    const dup = await findDuplicateInvestor({
      tenantOrganizationId: req.auth!.organizationId,
      panNumber: clean.panNumber,
      excludeId: existing.id,
    });
    if (dup) {
      res.status(409).json({
        success: false,
        error: `Another investor record already uses PAN ${clean.panNumber} (${dup.organizationName || dup.name}).`,
      });
      return;
    }

    const updated = await prisma.investor.update({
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
        _count: { select: { attachments: true, investments: true } },
      },
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'INVESTOR_ADDRESS_UPDATE',
      resourceType: 'Investor',
      resourceId: updated.id,
      beforeState: existing,
      afterState: updated,
      status: 'SUCCESS',
      req,
    });

    res.json({ success: true, data: serializeInvestor(updated) });
  }
);

// PATCH /api/v1/investors/:id/status
router.patch(
  '/:id/status',
  authenticate,
  authorize(PERMISSIONS.INVESTOR_STATUS_MANAGE),
  validate({ body: investorStatusSchema }),
  async (req, res) => {
    const existing = await prisma.investor.findFirst({
      where: { id: req.params.id, tenantOrganizationId: req.auth!.organizationId },
    });
    if (!existing) {
      res.status(404).json({ success: false, error: 'Investor record not found.' });
      return;
    }

    const updated = await prisma.investor.update({
      where: { id: existing.id },
      data: {
        status: req.body.status,
        updatedById: req.auth!.userId,
      },
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: `INVESTOR_STATUS_${req.body.status}`,
      resourceType: 'Investor',
      resourceId: updated.id,
      beforeState: { status: existing.status },
      afterState: { status: updated.status },
      status: 'SUCCESS',
      req,
    });

    res.json({ success: true, data: serializeInvestor(updated) });
  }
);

// DELETE /api/v1/investors/:id
router.delete(
  '/:id',
  authenticate,
  authorize(PERMISSIONS.INVESTOR_DELETE),
  async (req, res) => {
    const existing = await prisma.investor.findFirst({
      where: { id: req.params.id, tenantOrganizationId: req.auth!.organizationId },
      include: { _count: { select: { investments: true } } },
    });
    if (!existing) {
      res.status(404).json({ success: false, error: 'Investor record not found.' });
      return;
    }

    if ((existing._count?.investments ?? 0) > 0) {
      res.status(409).json({
        success: false,
        code: 'REFERENCED_IN_INVESTMENTS',
        canDeactivate: true,
        error: `Cannot permanently delete "${existing.organizationName || existing.name}" because ${existing._count.investments} project investment record(s) reference this investor. Deactivate instead to preserve historical records.`,
      });
      return;
    }

    await hardDeleteInvestorWithFiles(existing.id);

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'INVESTOR_ADDRESS_DELETE',
      resourceType: 'Investor',
      resourceId: existing.id,
      beforeState: existing,
      status: 'SUCCESS',
      req,
    });

    res.json({ success: true, message: 'Investor record permanently deleted.' });
  }
);

// POST /api/v1/investors/:id/attachments
router.post(
  '/:id/attachments',
  authenticate,
  authorizeAny(PERMISSIONS.INVESTOR_ATTACHMENT_WRITE, PERMISSIONS.INVESTOR_UPDATE),
  upload.array('attachments', MAX_INVESTOR_ATTACHMENTS),
  async (req, res) => {
    const inv = await prisma.investor.findFirst({
      where: { id: req.params.id, tenantOrganizationId: req.auth!.organizationId },
    });
    if (!inv) {
      res.status(404).json({ success: false, error: 'Investor record not found.' });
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
      const created = await uploadInvestorAttachments({
        tenantOrganizationId: req.auth!.organizationId,
        investorId: inv.id,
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
        action: 'INVESTOR_ATTACHMENT_UPLOAD',
        resourceType: 'Investor',
        resourceId: inv.id,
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

// GET /api/v1/investors/:id/attachments/:attachmentId/download
router.get(
  '/:id/attachments/:attachmentId/download',
  authenticate,
  authorizeAny(PERMISSIONS.INVESTOR_ATTACHMENT_READ, PERMISSIONS.INVESTOR_READ),
  async (req, res) => {
    const isOwnScopeOnly = req.auth!.role === UserRole.INVESTOR;
    const attachment = await prisma.investorAttachment.findFirst({
      where: {
        id: req.params.attachmentId,
        investorId: req.params.id,
        investor: isOwnScopeOnly
          ? {
              OR: [
                { userId: req.auth!.userId },
                ...(req.auth!.email
                  ? [{ emailAddress: { equals: req.auth!.email, mode: 'insensitive' as const } }]
                  : []),
              ],
            }
          : { tenantOrganizationId: req.auth!.organizationId },
      },
    });
    if (!attachment) {
      res.status(404).json({ success: false, error: 'Attachment not found or access denied.' });
      return;
    }

    const stored = await openInvestorAttachmentStream(attachment.storageKey);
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

// DELETE /api/v1/investors/:id/attachments/:attachmentId
router.delete(
  '/:id/attachments/:attachmentId',
  authenticate,
  authorizeAny(PERMISSIONS.INVESTOR_ATTACHMENT_WRITE, PERMISSIONS.INVESTOR_UPDATE),
  async (req, res) => {
    const attachment = await prisma.investorAttachment.findFirst({
      where: {
        id: req.params.attachmentId,
        investorId: req.params.id,
        investor: { tenantOrganizationId: req.auth!.organizationId },
      },
    });
    if (!attachment) {
      res.status(404).json({ success: false, error: 'Attachment not found.' });
      return;
    }

    await prisma.investorAttachment.delete({ where: { id: attachment.id } });
    await removeInvestorAttachmentFile(attachment.storageKey);

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'INVESTOR_ATTACHMENT_DELETE',
      resourceType: 'Investor',
      resourceId: req.params.id,
      metadata: { attachmentId: attachment.id, fileName: attachment.fileName },
      status: 'SUCCESS',
      req,
    });

    res.json({ success: true, message: 'Attachment deleted.' });
  }
);

export default router;
