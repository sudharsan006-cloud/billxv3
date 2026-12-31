import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { InvestorDocumentType } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { deleteObject, getObjectStream, putObject } from '../../config/storage';

export const MAX_INVESTOR_ATTACHMENTS = 10;
export const MAX_INVESTOR_ATTACHMENT_BYTES = 10 * 1024 * 1024;

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.docx']);
const ALLOWED_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/octet-stream',
]);

function hasPdfMagic(buf: Buffer): boolean {
  return buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-';
}

function hasPngMagic(buf: Buffer): boolean {
  return (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  );
}

function hasJpgMagic(buf: Buffer): boolean {
  return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

function hasZipDocxMagic(buf: Buffer): boolean {
  if (buf.length < 4) return false;
  const isZip =
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07) &&
    (buf[3] === 0x04 || buf[3] === 0x06 || buf[3] === 0x08);
  if (!isZip) return false;
  const ascii = buf.toString('latin1', 0, Math.min(buf.length, 65536));
  return ascii.includes('word/') || ascii.includes('[Content_Types].xml');
}

export function validateInvestorAttachmentFile(file: {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}) {
  const safeFileName = path.basename(file.originalname || 'document').replace(/[^\w.\-() ]+/g, '_');
  const ext = path.extname(safeFileName).toLowerCase();
  const mime = (file.mimetype || '').split(';')[0].trim().toLowerCase();

  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error(`Unsupported file extension '${ext || 'unknown'}'. Allowed: PDF, PNG, JPG, DOCX.`);
  }
  if (!ALLOWED_MIMES.has(mime)) {
    throw new Error(`Unsupported file MIME type '${file.mimetype}'.`);
  }
  if (!file.buffer || file.buffer.length === 0) {
    throw new Error(`File '${safeFileName}' is empty.`);
  }
  if (file.buffer.length > MAX_INVESTOR_ATTACHMENT_BYTES) {
    throw new Error(`File '${safeFileName}' exceeds maximum allowed size of 10 MB.`);
  }

  let normalizedMimeType = 'application/octet-stream';
  if (ext === '.pdf') {
    if (!hasPdfMagic(file.buffer)) {
      throw new Error(`File signature mismatch: '${safeFileName}' is not a valid PDF document.`);
    }
    normalizedMimeType = 'application/pdf';
  } else if (ext === '.png') {
    if (!hasPngMagic(file.buffer)) {
      throw new Error(`File signature mismatch: '${safeFileName}' is not a valid PNG image.`);
    }
    normalizedMimeType = 'image/png';
  } else if (ext === '.jpg' || ext === '.jpeg') {
    if (!hasJpgMagic(file.buffer)) {
      throw new Error(`File signature mismatch: '${safeFileName}' is not a valid JPEG image.`);
    }
    normalizedMimeType = 'image/jpeg';
  } else if (ext === '.docx') {
    if (!hasZipDocxMagic(file.buffer)) {
      throw new Error(`File signature mismatch: '${safeFileName}' is not a valid DOCX package.`);
    }
    normalizedMimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }

  return {
    safeFileName,
    normalizedMimeType,
    fileSize: file.buffer.length,
    buffer: file.buffer,
  };
}

export async function uploadInvestorAttachments(params: {
  tenantOrganizationId: string;
  investorId: string;
  uploadedById: string;
  files: Array<{
    file: Express.Multer.File;
    documentType: InvestorDocumentType;
    documentLabel?: string | null;
  }>;
}) {
  const existingCount = await prisma.investorAttachment.count({
    where: { investorId: params.investorId },
  });
  if (existingCount + params.files.length > MAX_INVESTOR_ATTACHMENTS) {
    throw new Error(
      `Maximum ${MAX_INVESTOR_ATTACHMENTS} documents allowed per investor (currently ${existingCount}).`
    );
  }

  const validated = params.files.map((item) => ({
    documentType: item.documentType,
    documentLabel: item.documentLabel?.trim().slice(0, 150) || null,
    parsed: validateInvestorAttachmentFile(item.file),
  }));

  const storedKeys: string[] = [];
  const createdRecords = [];

  try {
    for (const item of validated) {
      const storageKey = `investor-attachments/${params.tenantOrganizationId}/${params.investorId}/${uuidv4()}-${item.parsed.safeFileName}`;
      await putObject({
        key: storageKey,
        body: item.parsed.buffer,
        contentType: item.parsed.normalizedMimeType,
      });
      storedKeys.push(storageKey);
    }

    for (let i = 0; i < validated.length; i += 1) {
      const item = validated[i];
      const storageKey = storedKeys[i];
      const rec = await prisma.investorAttachment.create({
        data: {
          investorId: params.investorId,
          documentType: item.documentType,
          documentLabel: item.documentLabel,
          fileName: item.parsed.safeFileName,
          mimeType: item.parsed.normalizedMimeType,
          fileSize: item.parsed.fileSize,
          storageKey,
          uploadedById: params.uploadedById,
        },
        include: {
          uploadedBy: { select: { id: true, name: true, role: true } },
        },
      });
      createdRecords.push(rec);
    }

    return createdRecords;
  } catch (err) {
    for (const key of storedKeys) {
      await deleteObject(key);
    }
    throw err;
  }
}

export async function openInvestorAttachmentStream(storageKey: string) {
  return getObjectStream(storageKey);
}

export async function removeInvestorAttachmentFile(storageKey: string) {
  await deleteObject(storageKey);
}
