import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import {
  BoqImportStatus,
  BoqPricingType,
  BoqVersionStatus,
  CustomFieldAnalyticsMode,
  CustomFieldCategory,
  CustomFieldDataType,
  Prisma,
  ProjectType,
  UserRole,
} from '@prisma/client';
import { prisma } from '../../../config/prisma';
import { HttpError, lockRowForUpdate, runLockedTransaction } from '../../../config/dbLocks';
import { recordAuditLog } from '../../../middleware/audit';
import { scanWorkbook } from './workbookScanner';
import { applyBoqAiAssist } from './boqAiAssist';
import { classifyWorkbookTables } from './sheetClassifier';
import { mapTableColumns, normalizeHeaderText } from './columnMapper';
import { detectCustomFieldCandidates } from './dynamicFieldRegistry';
import { detectSheetRelationships } from './relationshipEngine';
import { validateWorkbookImport } from './boqValidator';
import {
  BOQ_ENGINE_LIMITS,
  CustomFieldCandidate,
  FullValidationResult,
  SheetRelationship,
  TableColumnMapping,
  UserImportConfiguration,
  ValidatedBoqRow,
  VersionDiffEntry,
  VersionDiffSummary,
  WorkbookScanResult,
  WorksheetClassification,
} from './types';

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const r4 = (n: number) => Math.round((n + Number.EPSILON) * 10000) / 10000;

export function computeHeaderFingerprint(headers: string[]): string {
  const sig = headers
    .map(normalizeHeaderText)
    .filter(Boolean)
    .sort()
    .join('|');
  return crypto.createHash('sha256').update(sig).digest('hex');
}

export interface PipelineAnalysis {
  classifications: WorksheetClassification[];
  mappings: TableColumnMapping[];
  customFields: CustomFieldCandidate[];
  relationships: SheetRelationship[];
  validation: FullValidationResult;
}

/**
 * Deterministic pipeline runner over an already-scanned workbook.
 * Reused both during initial scan and whenever the user adjusts classifications,
 * mappings, custom fields, relationships, or row overrides (never re-parses disk file).
 */
export function runAnalysisPipeline(
  scan: WorkbookScanResult,
  projectType: ProjectType,
  config?: UserImportConfiguration
): PipelineAnalysis {
  const baseClassifications = classifyWorkbookTables(scan);
  const classOverrideMap = new Map(
    (config?.classifications ?? []).map((c) => [c.tableId, c])
  );

  const classifications: WorksheetClassification[] = baseClassifications.map((cls) => {
    const ov = classOverrideMap.get(cls.tableId);
    if (!ov) return cls;
    return {
      ...cls,
      category: ov.category,
      includeAsBoqItems: ov.includeAsBoqItems,
      includeAsSchedule: ov.includeAsSchedule,
      isNonBoq: ov.isNonBoq,
      userOverridden: true,
    };
  });

  const mapOverrideByTable = new Map(
    (config?.mappings ?? []).map((m) => [m.tableId, m])
  );

  const mappingsMap = new Map<string, TableColumnMapping>();
  const customFields: CustomFieldCandidate[] = [];

  for (const ws of scan.worksheets) {
    for (const table of ws.tables) {
      const cls = classifications.find((c) => c.tableId === table.tableId);
      const ov = mapOverrideByTable.get(table.tableId);
      const mp = mapTableColumns(table, {
        requireBoqFields: Boolean(cls?.includeAsBoqItems),
        overrides: ov?.columnOverrides,
      });
      mappingsMap.set(table.tableId, mp);

      if (cls?.includeAsBoqItems) {
        customFields.push(
          ...detectCustomFieldCandidates(ws, table, mp, config?.customFields)
        );
      }
    }
  }

  const relationships = detectSheetRelationships(
    scan,
    classifications,
    mappingsMap,
    config?.relationships
  );

  const validation = validateWorkbookImport({
    scan,
    classifications,
    mappings: mappingsMap,
    customFields,
    relationships,
    projectType,
    rowOverrides: config?.rowOverrides,
  });

  return {
    classifications,
    mappings: Array.from(mappingsMap.values()),
    customFields,
    relationships,
    validation,
  };
}

function summarizeScanForClient(scan: WorkbookScanResult) {
  return {
    fileName: scan.fileName,
    format: scan.format,
    fileSizeBytes: scan.fileSizeBytes,
    fileHashSha256: scan.fileHashSha256,
    sheetCount: scan.sheetCount,
    hasHiddenSheets: scan.hasHiddenSheets,
    hasExternalLinks: scan.hasExternalLinks,
    scannedAt: scan.scannedAt,
    warnings: scan.warnings,
    worksheets: scan.worksheets.map((ws) => ({
      sheetName: ws.sheetName,
      sheetIndex: ws.sheetIndex,
      isHidden: ws.isHidden,
      dimensionsRef: ws.dimensionsRef,
      totalRows: ws.totalRows,
      totalCols: ws.totalCols,
      mergeCount: ws.merges.length,
      bannerLines: ws.bannerLines,
      formulaCount: ws.formulaCount,
      formulaErrorCount: ws.formulaErrorCells.length,
      missingCachedFormulaCount: ws.missingCachedFormulaCells.length,
      isEmpty: ws.isEmpty,
      warnings: ws.warnings,
      tables: ws.tables,
    })),
  };
}

export async function scanWorkbookToBatch(params: {
  projectId: string;
  contractId?: string | null;
  fileName: string;
  buffer: Buffer;
  actorId: string;
  actorRole: UserRole;
  req?: any;
}) {
  const project = await prisma.project.findUnique({
    where: { id: params.projectId },
    select: { id: true, projectType: true },
  });
  if (!project) {
    throw new HttpError(404, 'Project not found');
  }

  if (params.contractId) {
    const contract = await prisma.projectContract.findFirst({
      where: { id: params.contractId, projectId: params.projectId },
      select: { id: true },
    });
    if (!contract) {
      throw new HttpError(400, 'Selected contract does not belong to this project.');
    }
  }

  const scan = scanWorkbook(params.buffer, params.fileName);

  // Check duplicate upload hash in same project
  const priorCommitted = await prisma.boqImportBatch.findFirst({
    where: {
      projectId: params.projectId,
      fileHashSha256: scan.fileHashSha256,
      status: BoqImportStatus.COMMITTED,
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true, fileName: true, createdAt: true, targetVersionId: true },
  });

  // Check saved mapping profile match by primary table headers
  const baseAnalysis = runAnalysisPipeline(scan, project.projectType);
  const aiResult =
    process.env.NODE_ENV === 'test'
      ? {
          classifications: baseAnalysis.classifications,
          mappings: baseAnalysis.mappings,
          aiAssist: {
            triggered: false,
            used: false,
            provider: 'none',
            suggestionsApplied: 0,
            note: 'AI assist skipped in test mode.',
          },
        }
      : await applyBoqAiAssist({
          classifications: baseAnalysis.classifications,
          mappings: baseAnalysis.mappings,
          userId: params.actorId,
        });
  const initialAnalysis = {
    ...baseAnalysis,
    classifications: aiResult.classifications,
    mappings: aiResult.mappings,
  };
  const primaryBoqClass = initialAnalysis.classifications.find((c) => c.category === 'MAIN_BOQ');
  const primaryTable = scan.worksheets
    .flatMap((w) => w.tables)
    .find((t) => t.tableId === primaryBoqClass?.tableId);
  const headerFingerprint = primaryTable ? computeHeaderFingerprint(primaryTable.headers) : null;

  const matchingProfile = headerFingerprint
    ? await prisma.boqMappingProfile.findUnique({
        where: {
          projectId_headerFingerprint: {
            projectId: params.projectId,
            headerFingerprint,
          },
        },
        select: { id: true, name: true, mappingConfig: true },
      })
    : null;

  const expiresAt = new Date(
    Date.now() + BOQ_ENGINE_LIMITS.IMPORT_BATCH_TTL_DAYS * 24 * 60 * 60 * 1000
  );

  const batch = await prisma.boqImportBatch.create({
    data: {
      projectId: params.projectId,
      contractId: params.contractId ?? null,
      fileName: params.fileName.slice(0, 300),
      fileFormat: scan.format,
      fileSizeBytes: scan.fileSizeBytes,
      fileHashSha256: scan.fileHashSha256,
      status: BoqImportStatus.SCANNED,
      scanSummary: scan as unknown as Prisma.InputJsonValue,
      mappingConfig: undefined,
      createdById: params.actorId,
      expiresAt,
    },
  });

  await recordAuditLog({
    actorId: params.actorId,
    actorRole: params.actorRole,
    action: 'BOQ_IMPORT_SCANNED',
    resourceType: 'BoqImportBatch',
    resourceId: batch.id,
    projectId: params.projectId,
    metadata: {
      fileName: params.fileName,
      format: scan.format,
      sheetCount: scan.sheetCount,
      fileHashSha256: scan.fileHashSha256,
    },
    req: params.req,
  });

  return {
    batch: {
      id: batch.id,
      projectId: batch.projectId,
      contractId: batch.contractId,
      fileName: batch.fileName,
      fileFormat: batch.fileFormat,
      fileSizeBytes: batch.fileSizeBytes,
      fileHashSha256: batch.fileHashSha256,
      status: batch.status,
      expiresAt: batch.expiresAt,
      createdAt: batch.createdAt,
    },
    duplicateUploadWarning: priorCommitted
      ? {
          batchId: priorCommitted.id,
          fileName: priorCommitted.fileName,
          committedAt: priorCommitted.createdAt,
          targetVersionId: priorCommitted.targetVersionId,
        }
      : null,
    matchingProfile,
    aiAssist: aiResult.aiAssist,
    scan: summarizeScanForClient(scan),
    ...initialAnalysis,
  };
}

export async function getImportBatchDetail(projectId: string, batchId: string) {
  const batch = await prisma.boqImportBatch.findFirst({
    where: { id: batchId, projectId },
  });
  if (!batch) {
    throw new HttpError(404, 'BOQ import batch not found for this project.');
  }

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { projectType: true },
  });
  if (!project) throw new HttpError(404, 'Project not found');

  const scan = batch.scanSummary as unknown as WorkbookScanResult;
  const config = (batch.mappingConfig as unknown as UserImportConfiguration | null) ?? undefined;
  const analysis = runAnalysisPipeline(scan, project.projectType, config);

  return {
    batch: {
      id: batch.id,
      projectId: batch.projectId,
      contractId: batch.contractId,
      targetVersionId: batch.targetVersionId,
      fileName: batch.fileName,
      fileFormat: batch.fileFormat,
      fileSizeBytes: batch.fileSizeBytes,
      fileHashSha256: batch.fileHashSha256,
      status: batch.status,
      importReport: batch.importReport,
      expiresAt: batch.expiresAt,
      createdAt: batch.createdAt,
      updatedAt: batch.updatedAt,
    },
    mappingConfig: config ?? null,
    scan: summarizeScanForClient(scan),
    ...analysis,
  };
}

export async function configureImportBatch(params: {
  projectId: string;
  batchId: string;
  config: UserImportConfiguration;
  actorId: string;
  actorRole: UserRole;
  req?: any;
}) {
  const batch = await prisma.boqImportBatch.findFirst({
    where: { id: params.batchId, projectId: params.projectId },
  });
  if (!batch) throw new HttpError(404, 'BOQ import batch not found for this project.');
  if (batch.status === BoqImportStatus.COMMITTED) {
    throw new HttpError(409, 'This import batch has already been committed and cannot be modified.');
  }
  if (batch.expiresAt < new Date()) {
    throw new HttpError(400, 'This import batch has expired. Please upload the workbook again.');
  }

  const project = await prisma.project.findUnique({
    where: { id: params.projectId },
    select: { projectType: true },
  });
  if (!project) throw new HttpError(404, 'Project not found');

  const scan = batch.scanSummary as unknown as WorkbookScanResult;
  const analysis = runAnalysisPipeline(scan, project.projectType, params.config);
  const nextStatus = analysis.validation.summary.hasBlockingErrors
    ? BoqImportStatus.MAPPED
    : BoqImportStatus.VALIDATED;

  const updated = await prisma.boqImportBatch.update({
    where: { id: batch.id },
    data: {
      status: nextStatus,
      mappingConfig: params.config as unknown as Prisma.InputJsonValue,
    },
  });

  return {
    batch: {
      id: updated.id,
      status: updated.status,
      updatedAt: updated.updatedAt,
    },
    ...analysis,
  };
}

interface ComparableBaseItem {
  id: string;
  lineageId: string;
  itemCode: string;
  externalItemCode: string | null;
  description: string;
  sectionTitle: string;
  plannedQuantity: number;
  unitRate: number;
  plannedAmount: number;
}

/**
 * Matches candidate BOQ rows against a base version using stable identity rules:
 *   1. Exact (section + external/canonical code)
 *   2. Unique external/canonical code across version
 *   3. Ambiguous if multiple base items share the code
 * Never relies on spreadsheet row order!
 */
export function diffCandidateItemsAgainstBase(params: {
  baseVersion: { id: string; versionNumber: number; isBaseline: boolean } | null;
  baseItems: ComparableBaseItem[];
  candidateItems: Array<{
    itemCode: string;
    externalItemCode?: string | null;
    description: string;
    sectionName: string;
    plannedQuantity: number;
    unitRate: number;
    plannedAmount: number;
    isNonBoq?: boolean;
  }>;
}): VersionDiffSummary {
  const { baseVersion, baseItems, candidateItems } = params;
  const bySectionCode = new Map<string, ComparableBaseItem[]>();
  const byCode = new Map<string, ComparableBaseItem[]>();

  for (const bi of baseItems) {
    const ext = (bi.externalItemCode || bi.itemCode).trim().toLowerCase();
    const can = bi.itemCode.trim().toLowerCase();
    const sec = bi.sectionTitle.trim().toLowerCase();

    for (const key of new Set([`${sec}::${ext}`, `${sec}::${can}`])) {
      const arr = bySectionCode.get(key) ?? [];
      arr.push(bi);
      bySectionCode.set(key, arr);
    }
    for (const key of new Set([ext, can])) {
      const arr = byCode.get(key) ?? [];
      arr.push(bi);
      byCode.set(key, arr);
    }
  }

  const matchedBaseIds = new Set<string>();
  const entries: VersionDiffEntry[] = [];

  for (const cand of candidateItems) {
    if (cand.isNonBoq) {
      entries.push({
        changeType: 'ADDED',
        lineageId: null,
        itemCode: cand.itemCode,
        newDescription: cand.description,
        newSection: cand.sectionName,
        newQty: cand.plannedQuantity,
        newRate: cand.unitRate,
        newAmount: cand.plannedAmount,
        amountDelta: cand.plannedAmount,
        matchEvidence: 'Non-BOQ / Extra item',
      });
      continue;
    }

    const ext = (cand.externalItemCode || cand.itemCode).trim().toLowerCase();
    const can = cand.itemCode.trim().toLowerCase();
    const sec = cand.sectionName.trim().toLowerCase();

    const secHits = Array.from(
      new Set([...(bySectionCode.get(`${sec}::${can}`) ?? []), ...(bySectionCode.get(`${sec}::${ext}`) ?? [])])
    ).filter((b) => !matchedBaseIds.has(b.id));

    let matched: ComparableBaseItem | null = null;
    let evidence = '';
    let isAmbiguous = false;

    if (secHits.length === 1) {
      matched = secHits[0];
      evidence = 'Matched by section + item code';
    } else if (secHits.length > 1) {
      isAmbiguous = true;
      evidence = `Multiple items in section "${cand.sectionName}" share code "${cand.externalItemCode || cand.itemCode}"`;
    } else {
      const codeHits = Array.from(
        new Set([...(byCode.get(can) ?? []), ...(byCode.get(ext) ?? [])])
      ).filter((b) => !matchedBaseIds.has(b.id));
      if (codeHits.length === 1) {
        matched = codeHits[0];
        evidence = 'Matched by unique item code across version';
      } else if (codeHits.length > 1) {
        isAmbiguous = true;
        evidence = `Ambiguous: ${codeHits.length} prior items share code "${cand.externalItemCode || cand.itemCode}"`;
      }
    }

    if (isAmbiguous) {
      entries.push({
        changeType: 'AMBIGUOUS_MATCH',
        lineageId: null,
        itemCode: cand.itemCode,
        newDescription: cand.description,
        newSection: cand.sectionName,
        newQty: cand.plannedQuantity,
        newRate: cand.unitRate,
        newAmount: cand.plannedAmount,
        matchEvidence: evidence,
      });
      continue;
    }

    if (!matched) {
      entries.push({
        changeType: 'ADDED',
        lineageId: null,
        itemCode: cand.itemCode,
        newDescription: cand.description,
        newSection: cand.sectionName,
        newQty: cand.plannedQuantity,
        newRate: cand.unitRate,
        newAmount: cand.plannedAmount,
        amountDelta: cand.plannedAmount,
        matchEvidence: 'New line item not present in prior version',
      });
      continue;
    }

    matchedBaseIds.add(matched.id);
    const qtyChanged = Math.abs(cand.plannedQuantity - matched.plannedQuantity) > 0.0001;
    const rateChanged = Math.abs(cand.unitRate - matched.unitRate) > 0.01;
    const descChanged = cand.description.trim() !== matched.description.trim();
    const secChanged = cand.sectionName.trim().toLowerCase() !== matched.sectionTitle.trim().toLowerCase();
    const changeCount = [qtyChanged, rateChanged, descChanged, secChanged].filter(Boolean).length;

    let changeType: VersionDiffEntry['changeType'] = 'UNCHANGED';
    if (changeCount > 1) changeType = 'MODIFIED_MULTIPLE';
    else if (qtyChanged) changeType = 'QTY_CHANGED';
    else if (rateChanged) changeType = 'RATE_CHANGED';
    else if (descChanged) changeType = 'DESC_CHANGED';
    else if (secChanged) changeType = 'SECTION_CHANGED';

    entries.push({
      changeType,
      lineageId: matched.lineageId,
      itemCode: cand.itemCode,
      previousItemId: matched.id,
      previousCode: matched.itemCode,
      previousDescription: matched.description,
      previousSection: matched.sectionTitle,
      previousQty: matched.plannedQuantity,
      previousRate: matched.unitRate,
      previousAmount: matched.plannedAmount,
      newDescription: cand.description,
      newSection: cand.sectionName,
      newQty: cand.plannedQuantity,
      newRate: cand.unitRate,
      newAmount: cand.plannedAmount,
      qtyDelta: r4(cand.plannedQuantity - matched.plannedQuantity),
      amountDelta: r2(cand.plannedAmount - matched.plannedAmount),
      matchEvidence: evidence,
    });
  }

  for (const bi of baseItems) {
    if (matchedBaseIds.has(bi.id)) continue;
    entries.push({
      changeType: 'REMOVED',
      lineageId: bi.lineageId,
      itemCode: bi.itemCode,
      previousItemId: bi.id,
      previousCode: bi.itemCode,
      previousDescription: bi.description,
      previousSection: bi.sectionTitle,
      previousQty: bi.plannedQuantity,
      previousRate: bi.unitRate,
      previousAmount: bi.plannedAmount,
      qtyDelta: r4(-bi.plannedQuantity),
      amountDelta: r2(-bi.plannedAmount),
      matchEvidence: 'Present in prior version, omitted in revision',
    });
  }

  const previousTotalAmount = r2(baseItems.reduce((s, b) => s + b.plannedAmount, 0));
  const newTotalAmount = r2(
    candidateItems.filter((c) => !c.isNonBoq).reduce((s, c) => s + c.plannedAmount, 0)
  );

  return {
    baseVersionId: baseVersion?.id ?? null,
    baseVersionNumber: baseVersion?.versionNumber ?? null,
    baseIsBaseline: baseVersion?.isBaseline ?? false,
    addedCount: entries.filter((e) => e.changeType === 'ADDED').length,
    removedCount: entries.filter((e) => e.changeType === 'REMOVED').length,
    changedCount: entries.filter((e) =>
      ['QTY_CHANGED', 'RATE_CHANGED', 'DESC_CHANGED', 'SECTION_CHANGED', 'MODIFIED_MULTIPLE'].includes(e.changeType)
    ).length,
    unchangedCount: entries.filter((e) => e.changeType === 'UNCHANGED').length,
    ambiguousCount: entries.filter((e) => e.changeType === 'AMBIGUOUS_MATCH').length,
    previousTotalAmount,
    newTotalAmount,
    amountDelta: r2(newTotalAmount - previousTotalAmount),
    entries,
  };
}

export async function getImportBatchDiff(projectId: string, batchId: string, baseVersionId?: string) {
  const detail = await getImportBatchDetail(projectId, batchId);
  const baseVersion = baseVersionId
    ? await prisma.boqVersion.findFirst({
        where: { id: baseVersionId, projectId },
        include: { items: { include: { section: { select: { title: true } } } } },
      })
    : await prisma.boqVersion.findFirst({
        where: { projectId, isActive: true },
        orderBy: { versionNumber: 'desc' },
        include: { items: { include: { section: { select: { title: true } } } } },
      });

  const activeItems = detail.validation.items.filter((i) => !i.excluded);
  return diffCandidateItemsAgainstBase({
    baseVersion: baseVersion
      ? { id: baseVersion.id, versionNumber: baseVersion.versionNumber, isBaseline: baseVersion.isBaseline }
      : null,
    baseItems: (baseVersion?.items ?? []).map((bi) => ({
      id: bi.id,
      lineageId: bi.lineageId,
      itemCode: bi.itemCode,
      externalItemCode: bi.externalItemCode,
      description: bi.description,
      sectionTitle: bi.section?.title ?? 'General Scope',
      plannedQuantity: Number(bi.plannedQuantity),
      unitRate: Number(bi.unitRate),
      plannedAmount: Number(bi.plannedAmount),
    })),
    candidateItems: activeItems,
  });
}

export async function compareBoqVersions(
  projectId: string,
  fromVersionId: string,
  toVersionId: string
) {
  const [fromVer, toVer] = await Promise.all([
    prisma.boqVersion.findFirst({
      where: { id: fromVersionId, projectId },
      include: { items: { include: { section: { select: { title: true } } } } },
    }),
    prisma.boqVersion.findFirst({
      where: { id: toVersionId, projectId },
      include: { items: { include: { section: { select: { title: true } } } } },
    }),
  ]);
  if (!fromVer || !toVer) {
    throw new HttpError(404, 'One or both BOQ versions were not found in this project.');
  }

  return diffCandidateItemsAgainstBase({
    baseVersion: { id: fromVer.id, versionNumber: fromVer.versionNumber, isBaseline: fromVer.isBaseline },
    baseItems: fromVer.items.map((bi) => ({
      id: bi.id,
      lineageId: bi.lineageId,
      itemCode: bi.itemCode,
      externalItemCode: bi.externalItemCode,
      description: bi.description,
      sectionTitle: bi.section?.title ?? 'General Scope',
      plannedQuantity: Number(bi.plannedQuantity),
      unitRate: Number(bi.unitRate),
      plannedAmount: Number(bi.plannedAmount),
    })),
    candidateItems: toVer.items.map((bi) => ({
      itemCode: bi.itemCode,
      externalItemCode: bi.externalItemCode,
      description: bi.description,
      sectionName: bi.section?.title ?? 'General Scope',
      plannedQuantity: Number(bi.plannedQuantity),
      unitRate: Number(bi.unitRate),
      plannedAmount: Number(bi.plannedAmount),
      isNonBoq: bi.isNonBoq,
    })),
  });
}

/**
 * ENGINE 7 — Idempotent, Serializable Transactional Commit
 * - Protects existing locked baselines (defaults revision to DRAFT unless activateImmediately=true)
 * - Inherits BoqItem.lineageId across versions for cumulative MB/RA continuity
 * - Preserves externalItemCode, pricingType, suppliedAmount, provenance, and typed custom attributes
 * - Never leaves partial permanent records on failure
 */
export async function commitImportBatch(params: {
  projectId: string;
  batchId: string;
  label: string;
  contractId?: string | null;
  makeBaseline: boolean;
  activateImmediately?: boolean;
  saveMappingProfile?: boolean;
  profileName?: string | null;
  idempotencyKey?: string | null;
  actorId: string;
  actorRole: UserRole;
  req?: any;
}) {
  // Fast idempotency check
  if (params.idempotencyKey) {
    const prior = await prisma.boqImportBatch.findUnique({
      where: { idempotencyKey: params.idempotencyKey },
      select: { id: true, projectId: true, status: true, targetVersionId: true, importReport: true },
    });
    if (prior) {
      if (prior.projectId !== params.projectId) {
        throw new HttpError(409, 'Idempotency key belongs to a different project.');
      }
      if (prior.status === BoqImportStatus.COMMITTED && prior.targetVersionId) {
        const ver = await prisma.boqVersion.findUnique({ where: { id: prior.targetVersionId } });
        return { deduplicated: true, version: ver, report: prior.importReport };
      }
    }
  }

  return runLockedTransaction(async (tx) => {
    await lockRowForUpdate(tx, 'Project', params.projectId);

    const project = await tx.project.findUnique({
      where: { id: params.projectId },
      include: {
        boqVersions: {
          orderBy: { versionNumber: 'desc' },
          include: { items: { include: { section: { select: { title: true } } } } },
        },
        contracts: { orderBy: { contractType: 'asc' } },
      },
    });
    if (!project) throw new HttpError(404, 'Project not found');

    const batch = await tx.boqImportBatch.findFirst({
      where: { id: params.batchId, projectId: params.projectId },
    });
    if (!batch) throw new HttpError(404, 'BOQ import batch not found for this project.');

    if (batch.status === BoqImportStatus.COMMITTED) {
      if (params.idempotencyKey && batch.idempotencyKey === params.idempotencyKey && batch.targetVersionId) {
        const ver = await tx.boqVersion.findUnique({ where: { id: batch.targetVersionId } });
        return { deduplicated: true, version: ver, report: batch.importReport };
      }
      throw new HttpError(409, 'This import batch was already committed.');
    }
    if (batch.expiresAt < new Date()) {
      throw new HttpError(400, 'Import batch has expired. Re-upload workbook to proceed.');
    }

    const effectiveContractId =
      params.contractId ??
      batch.contractId ??
      project.contracts.find((c) => c.contractType === 'MAIN')?.id ??
      project.contracts[0]?.id ??
      null;

    if (effectiveContractId) {
      const validContract = project.contracts.find((c) => c.id === effectiveContractId);
      if (!validContract) {
        throw new HttpError(400, 'Selected contract does not belong to this project.');
      }
    }

    const scan = batch.scanSummary as unknown as WorkbookScanResult;
    const config = (batch.mappingConfig as unknown as UserImportConfiguration | null) ?? undefined;
    const analysis = runAnalysisPipeline(scan, project.projectType, config);

    if (analysis.validation.summary.hasBlockingErrors) {
      throw new HttpError(
        400,
        `Cannot commit import: ${analysis.validation.summary.invalidRows} invalid row(s) or blocking issue(s) remain.`
      );
    }

    const activeItems: ValidatedBoqRow[] = analysis.validation.items.filter((i) => !i.excluded);
    if (activeItems.length === 0) {
      throw new HttpError(400, 'No valid non-excluded BOQ items to commit.');
    }
    if (activeItems.length > BOQ_ENGINE_LIMITS.MAX_COMMIT_ITEMS) {
      throw new HttpError(
        400,
        `Workbook yields ${activeItems.length} items, exceeding commit limit of ${BOQ_ENGINE_LIMITS.MAX_COMMIT_ITEMS}.`
      );
    }

    const hasBaseline = project.boqVersions.some((v) => v.isBaseline);
    const currentActive = project.boqVersions.find((v) => v.isActive) ?? project.boqVersions[0] ?? null;
    const nextVersionNumber = (project.boqVersions[0]?.versionNumber ?? 0) + 1;

    // Decision #5: Default revisions to DRAFT when a baseline already exists
    const shouldActivate = hasBaseline ? Boolean(params.activateImmediately) : true;
    const willBeBaseline = !hasBaseline && params.makeBaseline;
    const versionStatus: BoqVersionStatus = willBeBaseline
      ? BoqVersionStatus.BASELINE_LOCKED
      : shouldActivate
        ? BoqVersionStatus.ACTIVE
        : BoqVersionStatus.DRAFT;

    if (shouldActivate) {
      await tx.boqVersion.updateMany({
        where: { projectId: params.projectId, isActive: true, isBaseline: false },
        data: { isActive: false, status: BoqVersionStatus.SUPERSEDED },
      });
      await tx.boqVersion.updateMany({
        where: { projectId: params.projectId, isActive: true, isBaseline: true },
        data: { isActive: false }, // locked baseline keeps BASELINE_LOCKED status forever!
      });
    }

    const version = await tx.boqVersion.create({
      data: {
        projectId: params.projectId,
        contractId: effectiveContractId,
        versionNumber: nextVersionNumber,
        label: params.label.slice(0, 100),
        status: versionStatus,
        isBaseline: willBeBaseline,
        isActive: shouldActivate,
        sourceFileName: batch.fileName,
        importBatchId: batch.id,
        supersedesVersionId: currentActive?.id ?? null,
        createdById: params.actorId,
      },
    });

    // Upsert preserved dynamic custom field definitions
    const preservedFields = analysis.customFields.filter((cf) => cf.preserve);
    const dedupedFieldDefs = new Map<string, CustomFieldCandidate>();
    for (const cf of preservedFields) {
      if (!dedupedFieldDefs.has(cf.fieldKey)) dedupedFieldDefs.set(cf.fieldKey, cf);
    }
    for (const cf of dedupedFieldDefs.values()) {
      await tx.boqCustomFieldDef.upsert({
        where: {
          projectId_fieldKey: { projectId: params.projectId, fieldKey: cf.fieldKey },
        },
        update: {
          displayName: cf.displayName.slice(0, 150),
          dataType: cf.dataType as CustomFieldDataType,
          category: cf.category as CustomFieldCategory,
          allowedAnalytics: cf.allowedAnalytics as CustomFieldAnalyticsMode,
          contractId: effectiveContractId,
        },
        create: {
          projectId: params.projectId,
          contractId: effectiveContractId,
          fieldKey: cf.fieldKey.slice(0, 80),
          displayName: cf.displayName.slice(0, 150),
          sourceColumn: cf.sourceColumn.slice(0, 150),
          dataType: cf.dataType as CustomFieldDataType,
          category: cf.category as CustomFieldCategory,
          allowedAnalytics: cf.allowedAnalytics as CustomFieldAnalyticsMode,
        },
      });
    }

    // Create sections
    const sectionMap = new Map<string, string>();
    let sortOrder = 1;
    for (const it of activeItems) {
      if (!sectionMap.has(it.sectionName)) {
        const sec = await tx.boqSection.create({
          data: {
            projectId: params.projectId,
            versionId: version.id,
            code: `SEC-${sortOrder}`,
            title: it.sectionName.slice(0, 200),
            sortOrder: sortOrder++,
          },
        });
        sectionMap.set(it.sectionName, sec.id);
      }
    }

    // Inherit lineageId from prior active/baseline version via stable identity diff
    const diff = diffCandidateItemsAgainstBase({
      baseVersion: currentActive
        ? { id: currentActive.id, versionNumber: currentActive.versionNumber, isBaseline: currentActive.isBaseline }
        : null,
      baseItems: (currentActive?.items ?? []).map((bi) => ({
        id: bi.id,
        lineageId: bi.lineageId,
        itemCode: bi.itemCode,
        externalItemCode: bi.externalItemCode,
        description: bi.description,
        sectionTitle: bi.section?.title ?? 'General Scope',
        plannedQuantity: Number(bi.plannedQuantity),
        unitRate: Number(bi.unitRate),
        plannedAmount: Number(bi.plannedAmount),
      })),
      candidateItems: activeItems,
    });

    const lineageByCode = new Map<string, string>();
    for (const entry of diff.entries) {
      if (entry.lineageId && entry.changeType !== 'REMOVED' && entry.changeType !== 'AMBIGUOUS_MATCH') {
        lineageByCode.set(entry.itemCode, entry.lineageId);
      }
    }

    // Build item records (batched createMany for performance on large workbooks)
    const itemRowsToCreate = activeItems.map((it) => {
      const id = uuidv4();
      const lineageId = lineageByCode.get(it.itemCode) ?? uuidv4();
      return {
        id,
        projectId: params.projectId,
        versionId: version.id,
        sectionId: sectionMap.get(it.sectionName) ?? null,
        contractId: effectiveContractId,
        lineageId,
        itemNo: it.itemNo,
        itemCode: it.itemCode.slice(0, 60),
        externalItemCode: it.externalItemCode.slice(0, 60),
        dsrCode: it.dsrCode ? it.dsrCode.slice(0, 40) : null,
        description: it.description,
        unit: it.unit.slice(0, 30),
        plannedQuantity: it.plannedQuantity,
        unitRate: it.unitRate,
        suppliedAmount: it.suppliedAmount,
        plannedAmount: it.plannedAmount,
        pricingType: it.pricingType as BoqPricingType,
        isNonBoq: it.isNonBoq,
        sourceSheet: it.sheetName.slice(0, 120),
        sourceTableId: it.tableId.slice(0, 60),
        sourceRow: it.rowNumber,
        customAttributes:
          Object.keys(it.customAttributes).length > 0
            ? (it.customAttributes as unknown as Prisma.InputJsonValue)
            : Prisma.JsonNull,
        plannedStartDate: it.plannedStartDate ? new Date(`${it.plannedStartDate}T00:00:00.000Z`) : project.startDate,
        plannedEndDate: it.plannedEndDate ? new Date(`${it.plannedEndDate}T00:00:00.000Z`) : project.endDate,
      };
    });

    const CHUNK = 500;
    for (let i = 0; i < itemRowsToCreate.length; i += CHUNK) {
      await tx.boqItem.createMany({ data: itemRowsToCreate.slice(i, i + CHUNK) });
    }

    // Build schedule map by code (prefer imported Schedule sheet, fallback to uniform monthly split)
    const itemIdByCode = new Map<string, string>();
    for (const r of itemRowsToCreate) {
      itemIdByCode.set(r.itemCode.toLowerCase(), r.id);
      if (r.externalItemCode) {
        itemIdByCode.set(r.externalItemCode.toLowerCase(), r.id);
      }
    }

    const scheduleRowsToCreate: Prisma.BoqScheduleCreateManyInput[] = [];
    const itemsWithImportedSchedule = new Set<string>();
    const seenScheduleKeys = new Set<string>();

    for (const sr of analysis.validation.schedules) {
      const targetId = itemIdByCode.get(sr.itemCode.trim().toLowerCase());
      if (!targetId) continue;
      const key = `${targetId}::${sr.periodStart}`;
      if (seenScheduleKeys.has(key)) continue;
      seenScheduleKeys.add(key);
      itemsWithImportedSchedule.add(targetId);
      scheduleRowsToCreate.push({
        projectId: params.projectId,
        boqItemId: targetId,
        periodStart: new Date(`${sr.periodStart}T00:00:00.000Z`),
        periodEnd: new Date(`${sr.periodEnd}T00:00:00.000Z`),
        plannedQty: sr.plannedQty,
        plannedAmount: sr.plannedAmount,
      });
    }

    for (const r of itemRowsToCreate) {
      if (itemsWithImportedSchedule.has(r.id)) continue;
      const start = r.plannedStartDate;
      const end = r.plannedEndDate;
      if (!start || !end || start > end) continue;
      const totalMonths = Math.max(
        1,
        (end.getUTCFullYear() - start.getUTCFullYear()) * 12 +
          (end.getUTCMonth() - start.getUTCMonth()) +
          1
      );
      const monthlyQty = r4(Number(r.plannedQuantity) / totalMonths);
      const monthlyAmt = r2(Number(r.plannedAmount) / totalMonths);
      let cur = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
      const endMonth = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1));
      while (cur <= endMonth) {
        const pStart = new Date(cur);
        const pEnd = new Date(Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth() + 1, 0));
        const key = `${r.id}::${pStart.toISOString().slice(0, 10)}`;
        if (!seenScheduleKeys.has(key)) {
          seenScheduleKeys.add(key);
          scheduleRowsToCreate.push({
            projectId: params.projectId,
            boqItemId: r.id,
            periodStart: pStart,
            periodEnd: pEnd,
            plannedQty: monthlyQty,
            plannedAmount: monthlyAmt,
          });
        }
        cur = new Date(Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth() + 1, 1));
      }
    }

    for (let i = 0; i < scheduleRowsToCreate.length; i += CHUNK) {
      await tx.boqSchedule.createMany({ data: scheduleRowsToCreate.slice(i, i + CHUNK) });
    }

    // Optional reusable mapping profile save
    if (params.saveMappingProfile && config) {
      const primaryBoqClass = analysis.classifications.find((c) => c.category === 'MAIN_BOQ');
      const primaryTable = scan.worksheets
        .flatMap((w) => w.tables)
        .find((t) => t.tableId === primaryBoqClass?.tableId);
      if (primaryTable) {
        const fp = computeHeaderFingerprint(primaryTable.headers);
        await tx.boqMappingProfile.upsert({
          where: {
            projectId_headerFingerprint: { projectId: params.projectId, headerFingerprint: fp },
          },
          update: {
            name: (params.profileName || batch.fileName).slice(0, 150),
            mappingConfig: config as unknown as Prisma.InputJsonValue,
          },
          create: {
            projectId: params.projectId,
            name: (params.profileName || batch.fileName).slice(0, 150),
            headerFingerprint: fp,
            mappingConfig: config as unknown as Prisma.InputJsonValue,
            createdById: params.actorId,
          },
        });
      }
    }

    const report = {
      status: 'COMMITTED',
      versionId: version.id,
      versionNumber: version.versionNumber,
      versionStatus: version.status,
      isBaseline: version.isBaseline,
      isActive: version.isActive,
      itemsCreated: itemRowsToCreate.length,
      sectionsCreated: sectionMap.size,
      customFieldsRegistered: dedupedFieldDefs.size,
      schedulePeriodsCreated: scheduleRowsToCreate.length,
      excludedRows: analysis.validation.summary.excludedRows,
      warningCount: analysis.validation.issues.filter((i) => i.status === 'WARNING').length,
      reviewCount: analysis.validation.issues.filter((i) => i.status === 'REQUIRES_REVIEW').length,
      totalContractPlannedAmount: analysis.validation.summary.totalContractPlannedAmount,
      totalNonBoqAmount: analysis.validation.summary.totalNonBoqAmount,
      diffSummary: {
        added: diff.addedCount,
        removed: diff.removedCount,
        changed: diff.changedCount,
        unchanged: diff.unchangedCount,
        ambiguous: diff.ambiguousCount,
      },
      committedAt: new Date().toISOString(),
    };

    await tx.boqImportBatch.update({
      where: { id: batch.id },
      data: {
        status: BoqImportStatus.COMMITTED,
        targetVersionId: version.id,
        idempotencyKey: params.idempotencyKey ?? batch.idempotencyKey ?? null,
        importReport: report as unknown as Prisma.InputJsonValue,
      },
    });

    await recordAuditLog({
      actorId: params.actorId,
      actorRole: params.actorRole,
      action: 'BOQ_IMPORT_COMMITTED',
      resourceType: 'BoqVersion',
      resourceId: version.id,
      projectId: params.projectId,
      afterState: report,
      req: params.req,
      tx,
    });

    return { deduplicated: false, version, report };
  });
}
