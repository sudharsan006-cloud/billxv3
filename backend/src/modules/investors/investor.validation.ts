import { z } from 'zod';
import { INDIA_STATE_BY_NAME, INVESTOR_TYPES, InvestorTypeValue } from './investor.types';

export const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const GST_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export function normalizeInvestorMobile(raw: string, country: string): string | null {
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
  // Support overseas / NRI phone numbers with country code
  if (country.toLowerCase() !== 'india' && /^\+?[1-9]\d{7,14}$/.test(digits)) {
    return digits.startsWith('+') ? digits : `+${digits}`;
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

export const investorUpsertSchema = z
  .object({
    organizationName: z
      .string()
      .trim()
      .min(2, 'Name of the Organization must be at least 2 characters')
      .max(150, 'Name of the Organization cannot exceed 150 characters'),
    investorType: z.enum(INVESTOR_TYPES, {
      errorMap: () => ({ message: 'Select Individual, Company, Proprietorship, or Partnership' }),
    }),
    panNumber: z
      .string()
      .trim()
      .toUpperCase()
      .regex(PAN_REGEX, 'PAN No must follow exact format AAAAA9999A (10 characters)'),
    gstNumber: z.preprocess(
      (val) => {
        if (val === undefined || val === null) return null;
        if (typeof val !== 'string') return val;
        const cleaned = val.trim().toUpperCase();
        return cleaned === '' ? null : cleaned;
      },
      z
        .string()
        .regex(GST_REGEX, 'GST No must be 15 valid uppercase alphanumeric characters')
        .nullable()
        .optional()
    ),
    contactPerson: z
      .string()
      .trim()
      .min(2, 'Contact Person is required')
      .max(100, 'Contact Person cannot exceed 100 characters'),
    mobileNumber: z.string().trim().min(8, 'Mobile# is required').max(20, 'Mobile# too long'),
    emailAddress: z
      .string()
      .trim()
      .toLowerCase()
      .max(120, 'Email Address cannot exceed 120 characters')
      .email('Enter a valid Email Address'),
    addressLine1: z
      .string()
      .trim()
      .min(2, 'Address Line 1 is required')
      .max(250, 'Address Line 1 cannot exceed 250 characters'),
    addressLine2City: z
      .string()
      .trim()
      .min(2, 'Address Line 2 & City is required')
      .max(250, 'Address Line 2 & City cannot exceed 250 characters'),
    state: z
      .string()
      .trim()
      .min(2, 'State is required')
      .max(100, 'State cannot exceed 100 characters'),
    country: z
      .string()
      .trim()
      .min(2, 'Country is required')
      .max(80, 'Country cannot exceed 80 characters'),
    tdsApplicable: z.boolean().optional().default(false),
    tdsPercentage: z.coerce.number().min(0).max(100).nullable().optional(),
    comments: optionalTrimmed(4000),
    status: z.enum(['ACTIVE', 'INACTIVE']).optional().default('ACTIVE'),
  })
  .superRefine((data, ctx) => {
    if (!normalizeInvestorMobile(data.mobileNumber, data.country)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['mobileNumber'],
        message:
          data.country.toLowerCase() === 'india'
            ? 'Enter a valid 10-digit Indian mobile number (optional +91 prefix)'
            : 'Enter a valid international contact number (8–15 digits)',
      });
    }

    if (data.gstNumber) {
      const gstPanPart = data.gstNumber.slice(2, 12);
      if (gstPanPart !== data.panNumber) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['gstNumber'],
          message: `PAN inside GSTIN (${gstPanPart}) must match entered PAN (${data.panNumber})`,
        });
      }
      if (data.country.toLowerCase() === 'india') {
        const matchedState = INDIA_STATE_BY_NAME.get(data.state.trim().toLowerCase());
        const gstPrefix = data.gstNumber.slice(0, 2);
        if (matchedState?.gstCode && gstPrefix !== matchedState.gstCode) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['gstNumber'],
            message: `GSTIN state code (${gstPrefix}) must match selected state ${matchedState.name} (GST ${matchedState.gstCode})`,
          });
        }
      }
    }

    if (data.tdsApplicable) {
      if (
        data.tdsPercentage === null ||
        data.tdsPercentage === undefined ||
        !Number.isFinite(data.tdsPercentage) ||
        data.tdsPercentage < 0.01 ||
        data.tdsPercentage > 100
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['tdsPercentage'],
          message: 'TDS % is required and must be between 0.01% and 100.00% when TDS Applicable is checked',
        });
      }
    }
  });

export const investorStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'INACTIVE']),
});

export function sanitizeInvestorPayload(data: z.infer<typeof investorUpsertSchema>) {
  const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
  const mobile = normalizeInvestorMobile(data.mobileNumber, data.country) || data.mobileNumber.trim();
  const orgName = data.organizationName.trim();
  const email = data.emailAddress.trim().toLowerCase();

  return {
    name: orgName,
    organizationName: orgName,
    investorType: data.investorType as InvestorTypeValue,
    panNumber: data.panNumber.toUpperCase(),
    gstNumber: data.gstNumber ? data.gstNumber.toUpperCase() : null,
    contactPerson: data.contactPerson.trim(),
    contactPhone: mobile,
    mobileNumber: mobile,
    contactEmail: email,
    emailAddress: email,
    addressLine1: data.addressLine1.trim(),
    addressLine2City: data.addressLine2City.trim(),
    state: data.state.trim(),
    country: data.country.trim(),
    tdsApplicable: Boolean(data.tdsApplicable),
    tdsPercentage:
      data.tdsApplicable && data.tdsPercentage !== null && data.tdsPercentage !== undefined
        ? r2(data.tdsPercentage)
        : null,
    comments: data.comments ?? null,
    status: data.status ?? 'ACTIVE',
  };
}
