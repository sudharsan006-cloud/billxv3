import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { AttachmentType, PhotoCategory, Prisma, ReportStatus } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { deleteObject, getObjectStream, putObject } from '../../config/storage';
import { authenticate } from '../../middleware/authenticate';
import { authorize, requireProjectScope } from '../../middleware/rbac';
import {
  isDifferentProjectRecord,
  sendClientSyncProjectConflict,
  validateBoqItemsInProject,
} from '../../middleware/projectScopeValidation';
import { recordAuditLog } from '../../middleware/audit';
import { validate } from '../../middleware/validate';
import { PERMISSIONS } from '../auth/permissions';

const router = Router();

export const PREDEFINED_SITE_PHRASES = [
  { id: 'concrete_done', en: 'Concrete pouring completed as per mix design', ta: 'கான்கிரீட் ஊற்றும் பணி திட்டப்படி முடிந்தது' },
  { id: 'excavation_progress', en: 'Excavation work in progress', ta: 'மண் அகழ்வு பணி நடைபெற்று வருகிறது' },
  { id: 'rain_delay', en: 'Work slowed due to rain / wet ground', ta: 'மழை காரணமாக பணி தாமதமானது' },
  { id: 'material_shortage', en: 'Material shortage reported at site', ta: 'தளத்தில் பொருட்கள் பற்றாக்குறை உள்ளது' },
  { id: 'equipment_issue', en: 'Machinery breakdown / maintenance needed', ta: 'இயந்திரம் பழுது / பராமரிப்பு தேவை' },
  { id: 'quality_ok', en: 'Quality check and slump/cube test passed', ta: 'தர சோதனை வெற்றிகரமாக முடிந்தது' },
];

const PHOTO_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const PHOTO_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/x-m4a',
  'audio/aac',
]);
const AUDIO_EXTS = new Set(['.webm', '.ogg', '.m4a', '.mp4', '.mp3', '.wav', '.aac']);

function normalizeMime(mimeType: string): string {
  return mimeType.split(';')[0].trim().toLowerCase();
}

function getSafeExt(fileName: string, baseMime: string): string {
  const rawExt = path.extname(fileName).toLowerCase();
  if (PHOTO_MIMES.has(baseMime)) {
    if (PHOTO_EXTS.has(rawExt)) return rawExt;
    if (baseMime === 'image/png') return '.png';
    if (baseMime === 'image/webp') return '.webp';
    return '.jpg';
  }
  if (AUDIO_MIMES.has(baseMime)) {
    if (AUDIO_EXTS.has(rawExt)) return rawExt;
    if (baseMime === 'audio/ogg') return '.ogg';
    if (baseMime === 'audio/mp4' || baseMime === 'audio/x-m4a') return '.m4a';
    if (baseMime === 'audio/mpeg' || baseMime === 'audio/mp3') return '.mp3';
    if (baseMime === 'audio/wav' || baseMime === 'audio/x-wav') return '.wav';
    return '.webm';
  }
  return '.bin';
}

const mediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 2 },
  fileFilter: (_req, file, cb) => {
    const baseMime = normalizeMime(file.mimetype || '');
    if (file.fieldname === 'thumbnail') {
      if (PHOTO_MIMES.has(baseMime)) cb(null, true);
      else cb(new Error(`Unsupported thumbnail MIME type: ${file.mimetype}`));
      return;
    }
    if (PHOTO_MIMES.has(baseMime) || AUDIO_MIMES.has(baseMime)) {
      cb(null, true);
    } else {
      cb(new Error(`Unsupported attachment MIME type: ${file.mimetype}`));
    }
  },
});

function computeBufferSha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function isValidIsoDateString(val: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
  const d = new Date(`${val}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === val;
}

const workEntrySchema = z.object({
  boqItemId: z.string().uuid(),
  quantityDone: z.coerce.number().positive('Quantity executed must be greater than 0'),
  cycleMinutes: z.coerce.number().int().min(0).optional().nullable(),
  notes: z.string().max(500).optional().nullable(),
});

const createReportSchema = z.object({
  reportDate: z.string().refine(isValidIsoDateString, 'Invalid reportDate (expected YYYY-MM-DD)'),
  weather: z.string().max(60).optional().nullable(),
  summaryEn: z.string().max(4000).optional().nullable(),
  summaryTa: z.string().max(4000).optional().nullable(),
  predefinedTags: z.array(z.string()).default([]),
  status: z.enum(['DRAFT', 'SUBMITTED']).default('SUBMITTED'),
  allowDuplicate: z.boolean().optional().default(false),
  clientSyncId: z.string().max(100).optional().nullable(),
  clientUpdatedAt: z.string().optional().nullable(),
  workEntries: z.array(workEntrySchema).default([]),
});

const updateReportSchema = z.object({
  reportDate: z
    .string()
    .refine(isValidIsoDateString, 'Invalid reportDate (expected YYYY-MM-DD)')
    .optional(),
  weather: z.string().max(60).optional().nullable(),
  summaryEn: z.string().max(4000).optional().nullable(),
  summaryTa: z.string().max(4000).optional().nullable(),
  predefinedTags: z.array(z.string()).optional(),
  status: z.enum(['DRAFT', 'SUBMITTED']).optional(),
  workEntries: z.array(workEntrySchema).optional(),
});

const updateAttachmentMetaSchema = z.object({
  caption: z.string().max(500).optional().nullable(),
  category: z.nativeEnum(PhotoCategory).optional(),
  boqItemId: z.string().uuid().optional().nullable(),
  transcript: z.string().max(4000).optional().nullable(),
});

const reportInclude = {
  submittedBy: { select: { id: true, name: true, role: true } },
  approvedBy: { select: { id: true, name: true, role: true } },
  workEntries: {
    include: {
      boqItem: { select: { id: true, itemCode: true, description: true, unit: true } },
    },
  },
  attachments: {
    orderBy: { createdAt: 'asc' as const },
    include: {
      boqItem: { select: { id: true, itemCode: true, description: true, unit: true } },
      createdBy: { select: { id: true, name: true, role: true } },
      _count: { select: { measurementEvidence: true } },
    },
  },
  _count: { select: { measurements: true } },
};

// GET /api/site-reports/phrases
router.get('/phrases', authenticate, (_req, res) => {
  res.json({ success: true, data: PREDEFINED_SITE_PHRASES });
});

// GET /api/site-reports/stt-status
router.get('/stt-status', authenticate, (_req, res) => {
  res.json({
    success: true,
    data: {
      engine: 'WEB_SPEECH_API',
      serverSttConfigured: Boolean(process.env.STT_API_URL),
      supportedLanguages: [
        { code: 'en-IN', label: 'English (India)' },
        { code: 'ta-IN', label: 'Tamil (India)' },
      ],
      notes:
        'Uses browser Web Speech API (en-IN / ta-IN). Mixed Tamil-English speech is best-effort and remains editable before submission.',
    },
  });
});

// GET /api/site-reports/projects/:projectId
router.get(
  '/projects/:projectId',
  authenticate,
  authorize(PERMISSIONS.DSR_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const statusFilter = typeof req.query.status === 'string' ? req.query.status : undefined;
    const reports = await prisma.dailySiteReport.findMany({
      where: {
        projectId: req.params.projectId,
        ...(statusFilter && ['DRAFT', 'SUBMITTED', 'APPROVED'].includes(statusFilter)
          ? { status: statusFilter as ReportStatus }
          : {}),
      },
      orderBy: [{ reportDate: 'desc' }, { createdAt: 'desc' }],
      include: reportInclude,
    });
    res.json({ success: true, data: reports });
  }
);

// GET /api/site-reports/projects/:projectId/photos — Historical Photo Gallery with filters & pagination
router.get(
  '/projects/:projectId/photos',
  authenticate,
  authorize(PERMISSIONS.DSR_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const projectId = req.params.projectId;
    const dateFrom = typeof req.query.dateFrom === 'string' && isValidIsoDateString(req.query.dateFrom)
      ? new Date(`${req.query.dateFrom}T00:00:00.000Z`)
      : undefined;
    const dateTo = typeof req.query.dateTo === 'string' && isValidIsoDateString(req.query.dateTo)
      ? new Date(`${req.query.dateTo}T23:59:59.999Z`)
      : undefined;
    const boqItemId = typeof req.query.boqItemId === 'string' && req.query.boqItemId ? req.query.boqItemId : undefined;
    const reportId = typeof req.query.reportId === 'string' && req.query.reportId ? req.query.reportId : undefined;
    const categoryRaw = typeof req.query.category === 'string' ? req.query.category : undefined;
    const category =
      categoryRaw && Object.values(PhotoCategory).includes(categoryRaw as PhotoCategory)
        ? (categoryRaw as PhotoCategory)
        : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';

    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(60, Math.max(1, Number(req.query.limit) || 24));
    const skip = (page - 1) * limit;

    const where: Prisma.MediaAttachmentWhereInput = {
      projectId,
      attachmentType: AttachmentType.PHOTO,
      ...(boqItemId ? { boqItemId } : {}),
      ...(reportId ? { reportId } : {}),
      ...(category ? { category } : {}),
      ...(dateFrom || dateTo
        ? {
            OR: [
              {
                report: {
                  reportDate: {
                    ...(dateFrom ? { gte: dateFrom } : {}),
                    ...(dateTo ? { lte: dateTo } : {}),
                  },
                },
              },
              {
                reportId: null,
                createdAt: {
                  ...(dateFrom ? { gte: dateFrom } : {}),
                  ...(dateTo ? { lte: dateTo } : {}),
                },
              },
            ],
          }
        : {}),
      ...(q
        ? {
            OR: [
              { caption: { contains: q, mode: 'insensitive' } },
              { fileName: { contains: q, mode: 'insensitive' } },
              { boqItem: { itemCode: { contains: q, mode: 'insensitive' } } },
              { boqItem: { description: { contains: q, mode: 'insensitive' } } },
              { report: { summaryEn: { contains: q, mode: 'insensitive' } } },
              { report: { summaryTa: { contains: q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };

    const [total, photos] = await Promise.all([
      prisma.mediaAttachment.count({ where }),
      prisma.mediaAttachment.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        skip,
        take: limit,
        include: {
          project: { select: { id: true, code: true, name: true } },
          report: {
            select: {
              id: true,
              reportDate: true,
              weather: true,
              status: true,
              summaryEn: true,
              summaryTa: true,
            },
          },
          boqItem: { select: { id: true, itemCode: true, description: true, unit: true } },
          createdBy: { select: { id: true, name: true, role: true } },
          measurementEvidence: {
            include: {
              measurement: {
                select: {
                  id: true,
                  measurementDate: true,
                  rfiNumber: true,
                  quantity: true,
                  status: true,
                  boqItem: { select: { itemCode: true, unit: true } },
                },
              },
            },
          },
        },
      }),
    ]);

    res.json({
      success: true,
      data: photos,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  }
);

// GET /api/site-reports/projects/:projectId/:reportId
router.get(
  '/projects/:projectId/:reportId',
  authenticate,
  authorize(PERMISSIONS.DSR_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const report = await prisma.dailySiteReport.findFirst({
      where: { id: req.params.reportId, projectId: req.params.projectId },
      include: {
        ...reportInclude,
        measurements: {
          include: {
            boqItem: { select: { itemCode: true, unit: true } },
          },
        },
      },
    });
    if (!report) {
      res.status(404).json({ success: false, error: 'Site report not found' });
      return;
    }
    res.json({ success: true, data: report });
  }
);

// POST /api/site-reports/projects/:projectId
router.post(
  '/projects/:projectId',
  authenticate,
  authorize(PERMISSIONS.DSR_WRITE),
  requireProjectScope('projectId'),
  validate({ body: createReportSchema }),
  async (req, res) => {
    const projectId = req.params.projectId;
    const body = req.body as z.infer<typeof createReportSchema>;

    // Idempotent offline sync & double-click protection
    if (body.clientSyncId) {
      const existing = await prisma.dailySiteReport.findUnique({
        where: { clientSyncId: body.clientSyncId },
        include: reportInclude,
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

    // Validate BOQ items belong to this project
    const boqCheck = await validateBoqItemsInProject(
      projectId,
      body.workEntries.map((w) => w.boqItemId)
    );
    if (!boqCheck.valid) {
      res.status(400).json({
        success: false,
        error: boqCheck.error,
      });
      return;
    }

    const reportDateObj = new Date(`${body.reportDate}T00:00:00.000Z`);

    // Prevent accidental duplicate submitted report on same date unless explicitly confirmed
    if (body.status === 'SUBMITTED' && !body.allowDuplicate) {
      const existingSameDate = await prisma.dailySiteReport.findFirst({
        where: {
          projectId,
          reportDate: reportDateObj,
          status: { in: [ReportStatus.SUBMITTED, ReportStatus.APPROVED] },
        },
        select: { id: true, reportDate: true, submittedById: true, summaryEn: true, summaryTa: true },
      });

      if (existingSameDate) {
        const isIdenticalNotes =
          (existingSameDate.summaryEn || '') === (body.summaryEn || '') &&
          (existingSameDate.summaryTa || '') === (body.summaryTa || '');
        res.status(409).json({
          success: false,
          code: isIdenticalNotes ? 'DUPLICATE_REPORT' : 'DUPLICATE_REPORT_DATE',
          existingReportId: existingSameDate.id,
          error: isIdenticalNotes
            ? `An identical Daily Site Report already exists for ${body.reportDate}.`
            : `A submitted report already exists for ${body.reportDate}. Confirm to submit an additional report for this date.`,
        });
        return;
      }
    }

    const report = await prisma.$transaction(async (tx) => {
      const created = await tx.dailySiteReport.create({
        data: {
          projectId,
          reportDate: reportDateObj,
          weather: body.weather ?? null,
          summaryEn: body.summaryEn ?? null,
          summaryTa: body.summaryTa ?? null,
          predefinedTags: body.predefinedTags,
          status: body.status === 'DRAFT' ? ReportStatus.DRAFT : ReportStatus.SUBMITTED,
          submittedById: req.auth!.userId,
          clientSyncId: body.clientSyncId ?? null,
          clientUpdatedAt: body.clientUpdatedAt ? new Date(body.clientUpdatedAt) : null,
          workEntries: {
            create: body.workEntries.map((w) => ({
              projectId,
              boqItemId: w.boqItemId,
              quantityDone: w.quantityDone,
              cycleMinutes: w.cycleMinutes ?? null,
              notes: w.notes ?? null,
            })),
          },
        },
        include: reportInclude,
      });

      await recordAuditLog({
        actorId: req.auth!.userId,
        actorRole: req.auth!.role,
        action: body.status === 'DRAFT' ? 'DSR_DRAFT_SAVED' : 'DSR_CREATED',
        resourceType: 'DailySiteReport',
        resourceId: created.id,
        projectId,
        afterState: { reportDate: body.reportDate, status: created.status, entries: body.workEntries.length },
        req,
        tx,
      });

      return created;
    });

    res.status(201).json({ success: true, data: report });
  }
);

// PATCH /api/site-reports/projects/:projectId/:reportId — Edit/reopen DRAFT or submit DRAFT -> SUBMITTED
router.patch(
  '/projects/:projectId/:reportId',
  authenticate,
  authorize(PERMISSIONS.DSR_WRITE),
  requireProjectScope('projectId'),
  validate({ body: updateReportSchema }),
  async (req, res) => {
    const projectId = req.params.projectId;
    const reportId = req.params.reportId;
    const body = req.body as z.infer<typeof updateReportSchema>;

    const existing = await prisma.dailySiteReport.findFirst({
      where: { id: reportId, projectId },
    });
    if (!existing) {
      res.status(404).json({ success: false, error: 'Site report not found' });
      return;
    }
    if (existing.status === ReportStatus.APPROVED) {
      res.status(400).json({ success: false, error: 'Approved Daily Site Reports cannot be modified.' });
      return;
    }
    if (existing.status === ReportStatus.SUBMITTED && req.auth!.role === 'SITE_ENGINEER') {
      res.status(403).json({ success: false, error: 'Submitted reports can only be edited by a PM or Admin.' });
      return;
    }

    if (body.workEntries && body.workEntries.length > 0) {
      const boqCheck = await validateBoqItemsInProject(
        projectId,
        body.workEntries.map((w) => w.boqItemId)
      );
      if (!boqCheck.valid) {
        res.status(400).json({
          success: false,
          error: boqCheck.error,
        });
        return;
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (body.workEntries !== undefined) {
        await tx.dailyWorkEntry.deleteMany({ where: { reportId, projectId } });
      }
      const next = await tx.dailySiteReport.update({
        where: { id: reportId },
        data: {
          ...(body.reportDate ? { reportDate: new Date(`${body.reportDate}T00:00:00.000Z`) } : {}),
          ...(body.weather !== undefined ? { weather: body.weather } : {}),
          ...(body.summaryEn !== undefined ? { summaryEn: body.summaryEn } : {}),
          ...(body.summaryTa !== undefined ? { summaryTa: body.summaryTa } : {}),
          ...(body.predefinedTags !== undefined ? { predefinedTags: body.predefinedTags } : {}),
          ...(body.status ? { status: body.status === 'DRAFT' ? ReportStatus.DRAFT : ReportStatus.SUBMITTED } : {}),
          ...(body.workEntries !== undefined
            ? {
                workEntries: {
                  create: body.workEntries.map((w) => ({
                    projectId,
                    boqItemId: w.boqItemId,
                    quantityDone: w.quantityDone,
                    cycleMinutes: w.cycleMinutes ?? null,
                    notes: w.notes ?? null,
                  })),
                },
              }
            : {}),
        },
        include: reportInclude,
      });

      await recordAuditLog({
        actorId: req.auth!.userId,
        actorRole: req.auth!.role,
        action: 'DSR_UPDATED',
        resourceType: 'DailySiteReport',
        resourceId: reportId,
        projectId,
        beforeState: { status: existing.status },
        afterState: { status: next.status },
        req,
        tx,
      });

      return next;
    });

    res.json({ success: true, data: updated });
  }
);

// POST /api/site-reports/projects/:projectId/:reportId/attachments
router.post(
  '/projects/:projectId/:reportId/attachments',
  authenticate,
  authorize(PERMISSIONS.DSR_WRITE),
  requireProjectScope('projectId'),
  mediaUpload.fields([
    { name: 'file', maxCount: 1 },
    { name: 'thumbnail', maxCount: 1 },
  ]),
  async (req, res) => {
    const files = (req.files as Record<string, Express.Multer.File[]> | undefined) ?? {};
    const mainFile = files.file?.[0];
    const thumbFile = files.thumbnail?.[0];

    if (!mainFile) {
      res.status(400).json({ success: false, error: 'Attachment file is required' });
      return;
    }

    let storedMainKey: string | null = null;
    let storedThumbKey: string | null = null;

    try {
      const report = await prisma.dailySiteReport.findFirst({
        where: { id: req.params.reportId, projectId: req.params.projectId },
      });
      if (!report) {
        res.status(404).json({ success: false, error: 'Site report not found' });
        return;
      }

      const rawBoqId = typeof req.body.boqItemId === 'string' && req.body.boqItemId.trim() ? req.body.boqItemId.trim() : null;
      if (rawBoqId) {
        const validBoq = await prisma.boqItem.findFirst({
          where: { id: rawBoqId, projectId: req.params.projectId },
          select: { id: true },
        });
        if (!validBoq) {
          res.status(400).json({ success: false, error: 'Invalid BOQ item reference for this project' });
          return;
        }
      }

      const baseMime = normalizeMime(mainFile.mimetype || '');
      const isAudio = baseMime.startsWith('audio/');
      const mainExt = getSafeExt(mainFile.originalname || '', baseMime);
      const checksumSha256 = computeBufferSha256(mainFile.buffer);

      storedMainKey = await putObject({
        key: `site-reports/${uuidv4()}${mainExt}`,
        body: mainFile.buffer,
        contentType: baseMime,
      });

      if (thumbFile) {
        const thumbMime = normalizeMime(thumbFile.mimetype || 'image/jpeg');
        const thumbExt = getSafeExt(thumbFile.originalname || 'thumb.jpg', thumbMime);
        storedThumbKey = await putObject({
          key: `site-reports/thumbnails/${uuidv4()}${thumbExt}`,
          body: thumbFile.buffer,
          contentType: thumbMime,
        });
      }

      const rawCategory = typeof req.body.category === 'string' ? req.body.category.trim().toUpperCase() : 'GENERAL';
      const category = Object.values(PhotoCategory).includes(rawCategory as PhotoCategory)
        ? (rawCategory as PhotoCategory)
        : PhotoCategory.GENERAL;

      const gpsLat = req.body.gpsLat !== undefined && req.body.gpsLat !== '' ? Number(req.body.gpsLat) : null;
      const gpsLng = req.body.gpsLng !== undefined && req.body.gpsLng !== '' ? Number(req.body.gpsLng) : null;
      const gpsAccuracy =
        req.body.gpsAccuracy !== undefined && req.body.gpsAccuracy !== '' ? Number(req.body.gpsAccuracy) : null;
      const width = req.body.width !== undefined && req.body.width !== '' ? parseInt(String(req.body.width), 10) : null;
      const height = req.body.height !== undefined && req.body.height !== '' ? parseInt(String(req.body.height), 10) : null;
      const capturedAt =
        typeof req.body.capturedAt === 'string' && req.body.capturedAt && !Number.isNaN(Date.parse(req.body.capturedAt))
          ? new Date(req.body.capturedAt)
          : new Date();

      const attachment = await prisma.mediaAttachment.create({
        data: {
          projectId: req.params.projectId,
          reportId: report.id,
          boqItemId: rawBoqId,
          attachmentType: isAudio ? AttachmentType.VOICE_NOTE : AttachmentType.PHOTO,
          fileName: mainFile.originalname,
          mimeType: baseMime,
          sizeBytes: mainFile.size,
          storagePath: storedMainKey,
          thumbnailPath: storedThumbKey,
          checksumSha256,
          width: width && Number.isFinite(width) ? width : null,
          height: height && Number.isFinite(height) ? height : null,
          caption: typeof req.body.caption === 'string' && req.body.caption.trim() ? req.body.caption.trim().slice(0, 500) : null,
          category,
          gpsLat: gpsLat !== null && Number.isFinite(gpsLat) && Math.abs(gpsLat) <= 90 ? gpsLat : null,
          gpsLng: gpsLng !== null && Number.isFinite(gpsLng) && Math.abs(gpsLng) <= 180 ? gpsLng : null,
          gpsAccuracy: gpsAccuracy !== null && Number.isFinite(gpsAccuracy) && gpsAccuracy >= 0 ? gpsAccuracy : null,
          capturedAt,
          transcript: typeof req.body.transcript === 'string' && req.body.transcript.trim() ? req.body.transcript.trim() : null,
          createdById: req.auth!.userId,
        },
        include: {
          boqItem: { select: { id: true, itemCode: true, description: true, unit: true } },
          createdBy: { select: { id: true, name: true, role: true } },
        },
      });

      await recordAuditLog({
        actorId: req.auth!.userId,
        actorRole: req.auth!.role,
        action: isAudio ? 'DSR_VOICE_ATTACHED' : 'DSR_PHOTO_ATTACHED',
        resourceType: 'MediaAttachment',
        resourceId: attachment.id,
        projectId: req.params.projectId,
        afterState: {
          reportId: report.id,
          fileName: attachment.fileName,
          category: attachment.category,
          sizeBytes: attachment.sizeBytes,
        },
        req,
      });

      res.status(201).json({ success: true, data: attachment });
    } catch (err) {
      await Promise.all([
        deleteObject(storedMainKey, 'site-reports'),
        deleteObject(storedThumbKey, 'thumbnails'),
      ]);
      throw err;
    }
  }
);

// PATCH /api/site-reports/projects/:projectId/attachments/:attachmentId — Edit photo caption/category/BOQ link
router.patch(
  '/projects/:projectId/attachments/:attachmentId',
  authenticate,
  authorize(PERMISSIONS.DSR_WRITE),
  requireProjectScope('projectId'),
  validate({ body: updateAttachmentMetaSchema }),
  async (req, res) => {
    const projectId = req.params.projectId;
    const attachmentId = req.params.attachmentId;
    const body = req.body as z.infer<typeof updateAttachmentMetaSchema>;

    const existing = await prisma.mediaAttachment.findFirst({
      where: { id: attachmentId, projectId },
    });
    if (!existing) {
      res.status(404).json({ success: false, error: 'Attachment not found' });
      return;
    }

    if (body.boqItemId) {
      const validBoq = await prisma.boqItem.findFirst({
        where: { id: body.boqItemId, projectId },
        select: { id: true },
      });
      if (!validBoq) {
        res.status(400).json({ success: false, error: 'Invalid BOQ item for this project' });
        return;
      }
    }

    const updated = await prisma.mediaAttachment.update({
      where: { id: attachmentId },
      data: {
        ...(body.caption !== undefined ? { caption: body.caption } : {}),
        ...(body.category !== undefined ? { category: body.category } : {}),
        ...(body.boqItemId !== undefined ? { boqItemId: body.boqItemId } : {}),
        ...(body.transcript !== undefined ? { transcript: body.transcript } : {}),
      },
      include: {
        boqItem: { select: { id: true, itemCode: true, description: true, unit: true } },
        createdBy: { select: { id: true, name: true, role: true } },
      },
    });

    res.json({ success: true, data: updated });
  }
);

// DELETE /api/site-reports/projects/:projectId/attachments/:attachmentId — Only permitted for DRAFT reports
router.delete(
  '/projects/:projectId/attachments/:attachmentId',
  authenticate,
  authorize(PERMISSIONS.DSR_WRITE),
  requireProjectScope('projectId'),
  async (req, res) => {
    const projectId = req.params.projectId;
    const attachment = await prisma.mediaAttachment.findFirst({
      where: { id: req.params.attachmentId, projectId },
      include: { report: { select: { status: true } } },
    });
    if (!attachment) {
      res.status(404).json({ success: false, error: 'Attachment not found' });
      return;
    }
    if (attachment.report && attachment.report.status !== ReportStatus.DRAFT) {
      res.status(400).json({
        success: false,
        error: 'Submitted or approved Daily Site Report attachments are permanent archival records and cannot be deleted.',
      });
      return;
    }

    await prisma.mediaAttachment.delete({ where: { id: attachment.id } });
    await Promise.all([
      deleteObject(attachment.storagePath, 'site-reports'),
      deleteObject(attachment.thumbnailPath, 'thumbnails'),
    ]);

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'DSR_DRAFT_ATTACHMENT_REMOVED',
      resourceType: 'MediaAttachment',
      resourceId: attachment.id,
      projectId,
      req,
    });

    res.json({ success: true });
  }
);

// GET /api/site-reports/projects/:projectId/attachments/:attachmentId/file
router.get(
  '/projects/:projectId/attachments/:attachmentId/file',
  authenticate,
  authorize(PERMISSIONS.DSR_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const attachment = await prisma.mediaAttachment.findFirst({
      where: { id: req.params.attachmentId, projectId: req.params.projectId },
    });
    if (!attachment) {
      res.status(404).json({ success: false, error: 'Attachment not found' });
      return;
    }

    const wantThumb = req.query.variant === 'thumb' && attachment.thumbnailPath;
    let stored = wantThumb
      ? await getObjectStream(attachment.thumbnailPath!, 'thumbnails')
      : await getObjectStream(attachment.storagePath, 'site-reports');
    let servingThumb = Boolean(wantThumb && stored);

    if (!stored && wantThumb) {
      stored = await getObjectStream(attachment.storagePath, 'site-reports');
      servingThumb = false;
    }

    if (!stored) {
      res.status(404).json({ success: false, error: 'Attachment file missing from storage' });
      return;
    }

    res.setHeader('Content-Type', servingThumb ? stored.contentType || 'image/jpeg' : attachment.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=86400');
    if (!servingThumb && attachment.checksumSha256) {
      res.setHeader('ETag', `"${attachment.checksumSha256}"`);
    }
    if (req.query.download === '1') {
      const cleanName = attachment.fileName.replace(/["\r\n]/g, '_');
      res.setHeader('Content-Disposition', `attachment; filename="${cleanName}"`);
    } else {
      res.setHeader('Content-Disposition', 'inline');
    }
    stored.stream.on('error', () => {
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: 'Failed to stream attachment' });
      } else {
        res.end();
      }
    });
    stored.stream.pipe(res);
  }
);

// PATCH /api/site-reports/projects/:projectId/:reportId/approve
router.patch(
  '/projects/:projectId/:reportId/approve',
  authenticate,
  authorize(PERMISSIONS.DSR_APPROVE),
  requireProjectScope('projectId'),
  async (req, res) => {
    const report = await prisma.dailySiteReport.findFirst({
      where: { id: req.params.reportId, projectId: req.params.projectId },
    });
    if (!report) {
      res.status(404).json({ success: false, error: 'Site report not found' });
      return;
    }

    const updated = await prisma.dailySiteReport.update({
      where: { id: report.id },
      data: {
        status: ReportStatus.APPROVED,
        approvedById: req.auth!.userId,
        approvedAt: new Date(),
      },
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'DSR_APPROVED',
      resourceType: 'DailySiteReport',
      resourceId: report.id,
      projectId: req.params.projectId,
      beforeState: { status: report.status },
      afterState: { status: updated.status },
      req,
    });

    res.json({ success: true, data: updated });
  }
);

export default router;
