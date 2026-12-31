import { BusinessPartyStatus, BusinessPartyType, OrganizationDocumentType } from '@prisma/client';
import { z } from 'zod';
import { STATE_BY_CODE } from './organization.types';

export const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const GST_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const PINCODE_REGEX = /^[1-9][0-9]{5}$/;

export function normalizeMobileNumber(raw: string): string | null {
  const digits = raw.replace(/[\s()-]/g, '');
  if (/^\+91[6-9]\d{9}$/.test(digits)) {
    return `+91 ${digits.slice(3)}`;
  }
  if (/^91[6-9]\d{9}$/.test(digits)) {
    return `+91 ${digits.slice(2)}`;
  }
  if (/^[6-9]\d{9}$/.test(digits)) {
    return `+91 ${digits}`;
  }
  return null;
}

const optionalTrimmed = (max: number) =>
  z.preprocess(
    (val) => {
      if (val === undefined || val === null) return null;
      if (typeof val !== 'string') return val;
      const trimmed = val.trim();
      return trimmed === '' ? null : trimmed;
    },
    z.string().max(max).nullable().optional()
  );

export const organizationUpsertSchema = z
  .object({
    organizationName: z
      .string()
      .trim()
      .min(2, 'Organization name must be at least 2 characters')
      .max(150, 'Organization name cannot exceed 150 characters'),
    organizationType: z.nativeEnum(BusinessPartyType, {
      errorMap: () => ({ message: 'Select a valid Organization Type' }),
    }),
    stateCode: z
      .string()
      .trim()
      .toUpperCase()
      .refine((v) => STATE_BY_CODE.has(v), 'Select a valid State Code'),
    panNumber: z
      .string()
      .trim()
      .toUpperCase()
      .regex(PAN_REGEX, 'PAN must follow format AAAAA9999A (10 characters)'),
    gstNumber: z.preprocess(
      (val) => {
        if (val === undefined || val === null) return null;
        if (typeof val !== 'string') return val;
        const cleaned = val.trim().toUpperCase();
        return cleaned === '' ? null : cleaned;
      },
      z
        .string()
        .regex(GST_REGEX, 'GSTIN must be 15 valid uppercase alphanumeric characters')
        .nullable()
        .optional()
    ),
    contactPerson: z
      .string()
      .trim()
      .min(2, 'Contact Person is required')
      .max(100, 'Contact Person cannot exceed 100 characters'),
    mobileNumber: z
      .string()
      .trim()
      .refine(
        (v) => normalizeMobileNumber(v) !== null,
        'Enter a valid 10-digit Indian mobile number (optional +91 prefix)'
      ),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .max(120, 'Email cannot exceed 120 characters')
      .email('Enter a valid email address'),
    addressLine1: z
      .string()
      .trim()
      .min(2, 'Address Line 1 is required')
      .max(250, 'Address Line 1 cannot exceed 250 characters'),
    addressLine2: optionalTrimmed(250),
    city: z
      .string()
      .trim()
      .min(2, 'City is required')
      .max(100, 'City cannot exceed 100 characters'),
    pincode: z
      .string()
      .trim()
      .regex(PINCODE_REGEX, 'PIN Code must be a valid 6-digit Indian postal code'),
    isRetention: z.boolean().optional().default(false),
    retentionPct: z.coerce.number().min(0).max(100).nullable().optional(),
    isTds: z.boolean().optional().default(false),
    tdsPct: z.coerce.number().min(0).max(100).nullable().optional(),
    comments: optionalTrimmed(4000),
    status: z.nativeEnum(BusinessPartyStatus).optional().default(BusinessPartyStatus.ACTIVE),
  })
  .superRefine((data, ctx) => {
    const state = STATE_BY_CODE.get(data.stateCode);
    if (data.gstNumber && state) {
      const gstStatePrefix = data.gstNumber.slice(0, 2);
      if (gstStatePrefix !== state.gstCode) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['gstNumber'],
          message: `GSTIN state code (${gstStatePrefix}) must match selected state ${state.code} (GST ${state.gstCode})`,
        });
      }
      const gstPanPart = data.gstNumber.slice(2, 12);
      if (gstPanPart !== data.panNumber) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['gstNumber'],
          message: `PAN inside GSTIN (${gstPanPart}) must match entered PAN (${data.panNumber})`,
        });
      }
    }

    if (data.organizationType === BusinessPartyType.CUSTOMER) {
      if (data.isRetention) {
        if (
          data.retentionPct === null ||
          data.retentionPct === undefined ||
          !Number.isFinite(data.retentionPct) ||
          data.retentionPct <= 0 ||
          data.retentionPct > 100
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['retentionPct'],
            message: 'Retention % must be greater than 0 and up to 100 when Retention is enabled',
          });
        }
      }
      if (data.isTds) {
        if (
          data.tdsPct === null ||
          data.tdsPct === undefined ||
          !Number.isFinite(data.tdsPct) ||
          data.tdsPct <= 0 ||
          data.tdsPct > 100
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['tdsPct'],
            message: 'TDS % must be greater than 0 and up to 100 when TDS is enabled',
          });
        }
      }
    }
  });

export const organizationStatusSchema = z.object({
  status: z.nativeEnum(BusinessPartyStatus),
});

export const organizationAttachmentMetaSchema = z.object({
  documentType: z.nativeEnum(OrganizationDocumentType).default(OrganizationDocumentType.OTHER),
});

export function sanitizeOrganizationPayload(data: z.infer<typeof organizationUpsertSchema>) {
  const isCustomer = data.organizationType === BusinessPartyType.CUSTOMER;
  const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

  return {
    organizationName: data.organizationName.trim(),
    organizationType: data.organizationType,
    stateCode: data.stateCode.toUpperCase(),
    panNumber: data.panNumber.toUpperCase(),
    gstNumber: data.gstNumber ? data.gstNumber.toUpperCase() : null,
    contactPerson: data.contactPerson.trim(),
    mobileNumber: normalizeMobileNumber(data.mobileNumber) || data.mobileNumber.trim(),
    email: data.email.trim().toLowerCase(),
    addressLine1: data.addressLine1.trim(),
    addressLine2: data.addressLine2 ?? null,
    city: data.city.trim(),
    pincode: data.pincode.trim(),
    isRetention: isCustomer ? Boolean(data.isRetention) : false,
    retentionPct:
      isCustomer && data.isRetention && data.retentionPct !== null && data.retentionPct !== undefined
        ? r2(data.retentionPct)
        : null,
    isTds: isCustomer ? Boolean(data.isTds) : false,
    tdsPct:
      isCustomer && data.isTds && data.tdsPct !== null && data.tdsPct !== undefined
        ? r2(data.tdsPct)
        : null,
    comments: data.comments ?? null,
    status: data.status ?? BusinessPartyStatus.ACTIVE,
  };
}
