import { Router } from 'express';
import { z } from 'zod';
import { AttachmentType, MeasurementStatus } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { authenticate } from '../../middleware/authenticate';
import { authorize, requireProjectScope } from '../../middleware/rbac';
import {
  isDifferentProjectRecord,
  sendClientSyncProjectConflict,
} from '../../middleware/projectScopeValidation';
import { recordAuditLog } from '../../middleware/audit';
import { validate } from '../../middleware/validate';
import { PERMISSIONS } from '../auth/permissions';

const router = Router();

const evidenceInputSchema = z.object({
  attachmentId: z.string().uuid(),
  annotation: z.string().max(500).optional().nullable(),
});

export const createMeasurementSchema = z.object({
  boqItemId: z.string().uuid(),
  reportId: z.string().uuid().optional().nullable(),
  serialNo: z.coerce.number().int().positive().optional().nullable(),
  measurementDate: z.string(),
  rfiNumber: z.string().max(100).optional().nullable(),
  description: z.string().max(500).optional().nullable(),
  locationFrom: z.coerce.number().optional().nullable(),
  locationTo: z.coerce.number().optional().nullable(),
  side: z.string().max(50).optional().nullable(),
  nos: z.coerce.number().min(0).optional().nullable(),
  length: z.coerce.number().min(0).optional().nullable(),
  breadth: z.coerce.number().min(0).optional().nullable(),
  depth: z.coerce.number().min(0).optional().nullable(),
  quantity: z.coerce.number().min(0).optional(),
  remarks: z.string().max(300).optional().nullable(),
  clientSyncId: z.string().max(100).optional().nullable(),
  evidenceAttachments: z.array(evidenceInputSchema).max(20).optional().default([]),
});

export function computeMeasurementQuantity(body: {
  nos?: number | null;
  length?: number | null;
  breadth?: number | null;
  depth?: number | null;
  quantity?: number | null;
}): number {
  const hasDims =
    body.nos != null ||
    body.length != null ||
    body.breadth != null ||
    body.depth != null;

  return body.quantity !== undefined && body.quantity !== null
    ? body.quantity
    : hasDims
      ? Math.round(
          (body.nos ?? 1) *
            (body.length ?? 1) *
            (body.breadth ?? 1) *
            (body.depth ?? 1) *
            10000
        ) / 10000
      : 0;
}

const attachEvidenceSchema = z.object({
  attachmentId: z.string().uuid(),
  annotation: z.string().max(500).optional().nullable(),
});

const measurementInclude = {
  boqItem: {
    select: {
      id: true,
      lineageId: true,
      itemCode: true,
      description: true,
      unit: true,
      plannedQuantity: true,
    },
  },
  raBill: { select: { id: true, raCode: true, raNumber: true } },
  report: { select: { id: true, reportDate: true, weather: true, status: true } },
  photoEvidence: {
    orderBy: { createdAt: 'asc' as const },
    include: {
      attachment: {
        select: {
          id: true,
          fileName: true,
          mimeType: true,
          caption: true,
          category: true,
          reportId: true,
          boqItemId: true,
          createdAt: true,
          report: { select: { id: true, reportDate: true, weather: true } },
          boqItem: { select: { id: true, itemCode: true } },
        },
      },
    },
  },
};

// GET /api/measurements/projects/:projectId
router.get(
  '/projects/:projectId',
  authenticate,
  authorize(PERMISSIONS.MEASUREMENT_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const { boqItemId, status } = req.query;
    const rows = await prisma.measurementEntry.findMany({
      where: {
        projectId: req.params.projectId,
        ...(typeof boqItemId === 'string' && boqItemId ? { boqItemId } : {}),
        ...(typeof status === 'string' && status ? { status: status as MeasurementStatus } : {}),
      },
      orderBy: [{ measurementDate: 'desc' }, { serialNo: 'asc' }],
      include: measurementInclude,
    });
    res.json({ success: true, data: rows });
  }
);

// POST /api/measurements/projects/:projectId
router.post(
  '/projects/:projectId',
  authenticate,
  authorize(PERMISSIONS.MEASUREMENT_WRITE),
  requireProjectScope('projectId'),
  validate({ body: createMeasurementSchema }),
  async (req, res) => {
    const projectId = req.params.projectId;
    const body = req.body as z.infer<typeof createMeasurementSchema>;

    if (body.clientSyncId) {
      const existing = await prisma.measurementEntry.findUnique({
        where: { clientSyncId: body.clientSyncId },
      });
      if (existing) {
        if (isDifferentProjectRecord(existing.projectId, projectId)) {
          sendClientSyncProjectConflict(res);
          return;
        }
        res.status(200).json({ success: true, deduplicated: true, data: existing });
        return;
      }
    }

    const boqItem = await prisma.boqItem.findFirst({
      where: { id: body.boqItemId, projectId },
    });
    if (!boqItem) {
      res.status(404).json({ success: false, error: 'BOQ item not found in this project' });
      return;
    }

    if (body.reportId) {
      const rep = await prisma.dailySiteReport.findFirst({
        where: { id: body.reportId, projectId },
        select: { id: true },
      });
      if (!rep) {
        res.status(400).json({ success: false, error: 'Linked Daily Site Report not found in this project' });
        return;
      }
    }

    const evidenceInputs = body.evidenceAttachments ?? [];
    if (evidenceInputs.length > 0) {
      const photoIds = Array.from(new Set(evidenceInputs.map((ev) => ev.attachmentId)));
      const validPhotos = await prisma.mediaAttachment.findMany({
        where: {
          id: { in: photoIds },
          projectId,
          attachmentType: AttachmentType.PHOTO,
        },
        select: { id: true },
      });
      if (validPhotos.length !== photoIds.length) {
        res.status(400).json({
          success: false,
          error: 'One or more evidence photos were not found in this project.',
        });
        return;
      }
    }

    // Auto-calculate quantity from dimensions if dimensions provided and explicit qty omitted
    const computedQty = computeMeasurementQuantity(body);

    if (computedQty <= 0) {
      res.status(400).json({ success: false, error: 'Computed or provided quantity must be > 0' });
      return;
    }

    const uniqueEvidence = Array.from(
      new Map(evidenceInputs.map((ev) => [ev.attachmentId, ev])).values()
    );

    const entry = await prisma.$transaction(async (tx) => {
      const created = await tx.measurementEntry.create({
        data: {
          projectId,
          boqItemId: boqItem.id,
          reportId: body.reportId ?? null,
          serialNo: body.serialNo ?? null,
          measurementDate: new Date(body.measurementDate),
          rfiNumber: body.rfiNumber ?? null,
          description: body.description ?? null,
          locationFrom: body.locationFrom ?? null,
          locationTo: body.locationTo ?? null,
          side: body.side ?? null,
          nos: body.nos ?? null,
          length: body.length ?? null,
          breadth: body.breadth ?? null,
          depth: body.depth ?? null,
          quantity: computedQty,
          remarks: body.remarks ?? null,
          status: MeasurementStatus.DRAFT,
          createdById: req.auth!.userId,
          clientSyncId: body.clientSyncId ?? null,
          ...(uniqueEvidence.length > 0
            ? {
                photoEvidence: {
                  create: uniqueEvidence.map((ev) => ({
                    projectId,
                    attachmentId: ev.attachmentId,
                    annotation: ev.annotation ?? null,
                    attachedById: req.auth!.userId,
                  })),
                },
              }
            : {}),
        },
        include: measurementInclude,
      });

      await recordAuditLog({
        actorId: req.auth!.userId,
        actorRole: req.auth!.role,
        action: 'MEASUREMENT_RECORDED',
        resourceType: 'MeasurementEntry',
        resourceId: created.id,
        projectId,
        afterState: {
          itemCode: boqItem.itemCode,
          quantity: computedQty,
          evidenceCount: uniqueEvidence.length,
        },
        req,
        tx,
      });

      return created;
    });

    res.status(201).json({ success: true, data: entry });
  }
);

// POST /api/measurements/projects/:projectId/:measurementId/evidence — Link historical site photo to Measurement Book entry
router.post(
  '/projects/:projectId/:measurementId/evidence',
  authenticate,
  authorize(PERMISSIONS.MEASUREMENT_WRITE),
  requireProjectScope('projectId'),
  validate({ body: attachEvidenceSchema }),
  async (req, res) => {
    const { projectId, measurementId } = req.params;
    const body = req.body as z.infer<typeof attachEvidenceSchema>;

    const [measurement, attachment] = await Promise.all([
      prisma.measurementEntry.findFirst({ where: { id: measurementId, projectId } }),
      prisma.mediaAttachment.findFirst({
        where: { id: body.attachmentId, projectId, attachmentType: AttachmentType.PHOTO },
      }),
    ]);

    if (!measurement) {
      res.status(404).json({ success: false, error: 'Measurement entry not found' });
      return;
    }
    if (!attachment) {
      res.status(404).json({ success: false, error: 'Site photo attachment not found in this project' });
      return;
    }

    const evidence = await prisma.measurementPhotoEvidence.upsert({
      where: {
        measurementId_attachmentId: {
          measurementId,
          attachmentId: body.attachmentId,
        },
      },
      update: {
        annotation: body.annotation ?? null,
      },
      create: {
        projectId,
        measurementId,
        attachmentId: body.attachmentId,
        annotation: body.annotation ?? null,
        attachedById: req.auth!.userId,
      },
      include: {
        attachment: {
          select: {
            id: true,
            fileName: true,
            caption: true,
            category: true,
            reportId: true,
            createdAt: true,
            report: { select: { id: true, reportDate: true } },
          },
        },
      },
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'MEASUREMENT_PHOTO_EVIDENCE_LINKED',
      resourceType: 'MeasurementPhotoEvidence',
      resourceId: evidence.id,
      projectId,
      afterState: { measurementId, attachmentId: body.attachmentId },
      req,
    });

    res.status(201).json({ success: true, data: evidence });
  }
);

// DELETE /api/measurements/projects/:projectId/:measurementId/evidence/:evidenceId — Unlink reference only
router.delete(
  '/projects/:projectId/:measurementId/evidence/:evidenceId',
  authenticate,
  authorize(PERMISSIONS.MEASUREMENT_WRITE),
  requireProjectScope('projectId'),
  async (req, res) => {
    const { projectId, measurementId, evidenceId } = req.params;
    const existing = await prisma.measurementPhotoEvidence.findFirst({
      where: { id: evidenceId, measurementId, projectId },
    });
    if (!existing) {
      res.status(404).json({ success: false, error: 'Evidence link not found' });
      return;
    }

    await prisma.measurementPhotoEvidence.delete({ where: { id: evidenceId } });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'MEASUREMENT_PHOTO_EVIDENCE_UNLINKED',
      resourceType: 'MeasurementPhotoEvidence',
      resourceId: evidenceId,
      projectId,
      req,
    });

    res.json({ success: true });
  }
);

// PATCH /api/measurements/projects/:projectId/:measurementId/verify
router.patch(
  '/projects/:projectId/:measurementId/verify',
  authenticate,
  authorize(PERMISSIONS.MEASUREMENT_VERIFY),
  requireProjectScope('projectId'),
  async (req, res) => {
    const entry = await prisma.measurementEntry.findFirst({
      where: { id: req.params.measurementId, projectId: req.params.projectId },
    });
    if (!entry) {
      res.status(404).json({ success: false, error: 'Measurement entry not found' });
      return;
    }
    if (entry.status === MeasurementStatus.BILLED) {
      res.status(400).json({ success: false, error: 'Measurement already billed' });
      return;
    }

    const updated = await prisma.measurementEntry.update({
      where: { id: entry.id },
      data: {
        status: MeasurementStatus.VERIFIED,
        verifiedById: req.auth!.userId,
      },
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'MEASUREMENT_VERIFIED',
      resourceType: 'MeasurementEntry',
      resourceId: entry.id,
      projectId: req.params.projectId,
      beforeState: { status: entry.status },
      afterState: { status: updated.status },
      req,
    });

    res.json({ success: true, data: updated });
  }
);

export default router;
