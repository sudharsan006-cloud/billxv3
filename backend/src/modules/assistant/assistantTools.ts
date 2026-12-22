import { z } from 'zod';
import {
  MeasurementStatus,
  PaymentStatus,
  RaBillStage,
  StockMovementType,
  UserRole,
} from '@prisma/client';
import { prisma } from '../../config/prisma';
import { checkRolePermission, userHasProjectAccess } from '../../middleware/rbac';
import { PERMISSIONS, Permission } from '../auth/permissions';
import { callLlmJson, LlmRuntimeConfig } from '../ai/llmRouter';
import {
  computeCompanyPoolSummary,
  computeProjectPoolMaterialSummary,
  computeStockSummary,
} from '../inventory/inventoryLedger';
import { computeEquipmentUtilization, isServiceDue } from '../fleet/fleetMetrics';
import { computeEvmMetrics } from '../analytics/analyticsEngine';

export const TOOL_NAMES = [
  'greetOrHelp',
  'unknownQuery',
  'listProjects',
  'getProjectSummary',
  'searchBoqItems',
  'getRaBills',
  'getInventoryBalances',
  'getFleetStatus',
  'getPendingVendorDues',
  'getManpowerSummary',
  'getEvmAnd4M',
  'getSiteReports',
  'clarifyPending',
] as const;

export type AssistantToolName = (typeof TOOL_NAMES)[number];

export const intentSchema = z.object({
  tool: z.enum(TOOL_NAMES),
  projectCode: z.string().max(60).nullable().optional(),
  query: z.string().max(120).nullable().optional(),
  stageFilter: z
    .enum(['ALL', 'UNPAID', 'BILLABLE', 'SUBMITTED', 'APPROVED', 'PAID', 'PARTIALLY_PAID', 'REJECTED'])
    .nullable()
    .optional(),
});

export type AssistantIntent = z.infer<typeof intentSchema>;

export interface AssistantMetric {
  label: string;
  value: string;
}

export interface AssistantColumn {
  key: string;
  label: string;
}

export interface AssistantClarification {
  label: string;
  question: string;
}

export interface AssistantResponse {
  title: string;
  summary: string;
  metrics: AssistantMetric[];
  columns: AssistantColumn[];
  rows: Array<Record<string, string | number>>;
  source: string;
  asOf: string;
  link: string | null;
  projectCode: string | null;
  mode: 'ai' | 'direct';
  provider: string;
  tool: AssistantToolName;
  clarifications?: AssistantClarification[];
  redacted?: boolean;
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const inr = (n: number) => {
  const val = r2(n);
  const abs = Math.abs(val).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  return val < 0 ? `-₹${abs}` : `₹${abs}`;
};

function truncateWords(text: string, maxLen = 64): string {
  const clean = text.trim();
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, maxLen);
  const lastSpace = sliced.lastIndexOf(' ');
  return `${(lastSpace > 20 ? sliced.slice(0, lastSpace) : sliced).trim()}…`;
}

function extractCleanSearchTerm(
  rawQuery: string | null | undefined,
  stopWords: Set<string>,
  projectCodes: string[]
): string | null {
  if (!rawQuery) return null;
  const codeMeta = projectCodes.map((c) => {
    const low = c.toLowerCase();
    return {
      low,
      norm: low.replace(/[-_]/g, ''),
      segments: low.split(/[-_]/).filter(Boolean),
    };
  });
  const tokens = rawQuery
    .trim()
    .split(/[\s,?;:]+/)
    .map((t) => t.trim())
    .filter((t) => {
      if (!t || t.length < 2) return false;
      const lt = t.toLowerCase();
      const ltNorm = lt.replace(/[-_]/g, '');
      if (stopWords.has(lt)) return false;
      const matchesCode = codeMeta.some(
        (cm) =>
          cm.low === lt ||
          cm.norm === ltNorm ||
          cm.segments.includes(lt) ||
          (ltNorm.length >= 3 && /\d/.test(ltNorm) && cm.norm.startsWith(ltNorm))
      );
      if (matchesCode) return false;
      return true;
    });
  return tokens.length > 0 && tokens.length <= 3 ? tokens[0] : null;
}

const BOQ_STOP_WORDS = new Set([
  'show', 'list', 'all', 'get', 'find', 'give', 'me', 'the', 'for', 'of', 'in', 'on', 'at', 'la',
  'boq', 'item', 'items', 'active', 'rate', 'rates', 'price', 'unit', 'qty', 'quantity', 'planned',
  'what', 'is', 'my', 'our', 'please', 'evlo', 'iruku', 'kaattu', 'பட்டியல்', 'அளவு', 'விகிதம்',
]);

const INV_STOP_WORDS = new Set([
  'show', 'list', 'all', 'get', 'find', 'give', 'me', 'the', 'for', 'of', 'in', 'on', 'at', 'la',
  'inventory', 'stock', 'material', 'materials', 'balance', 'remaining', 'available', 'status',
  'discrepancy', 'discrepancies', 'alert', 'alerts', 'site', 'store', 'evlo', 'iruku', 'iruka',
  'what', 'is', 'my', 'our', 'check', 'இருப்பு', 'பொருள்', 'விவரம்',
]);

/**
 * Deterministic English + Tamil + Tanglish intent fallback.
 * Guarantees BillX Assistant always works even when all free-tier APIs are offline or rate-limited.
 */
export function classifyIntentDeterministically(
  question: string,
  accessibleCodes: string[]
): AssistantIntent {
  const q = question.toLowerCase().trim();

  // Friendly greetings, thanks, or help questions (never dump the projects table for "hello"!)
  if (/^(hi|hello|hey|hai|hlo|yo|good\s+(morning|afternoon|evening)|vanakkam|வணக்கம்|ஹலோ|நன்றி|thanks?|thank\s+you|bye|help|what\s+can\s+you\s+do|who\s+are\s+you)[!.\s?]*$/i.test(q)) {
    return { tool: 'greetOrHelp', projectCode: null, query: null, stageFilter: null };
  }

  const exactCode =
    accessibleCodes.find((code) => q.includes(code.toLowerCase())) ?? null;
  const explicitCodeTokens = (question.match(/\b[A-Za-z][A-Za-z0-9]*(?:[-_][A-Za-z0-9]+)+\b/g) || [])
    .filter((tok) => !/^(ra-\d+|dsr-\d+|morth-\d+|po-\d+|grn-\d+|rfi-\d+|lot-|dc-|is-\d+)$/i.test(tok));
  const matchedCode =
    exactCode ??
    explicitCodeTokens[0] ??
    accessibleCodes.find((code) => {
      const prefix = code.toLowerCase().split(/[-_]/)[0];
      return prefix.length >= 3 && q.includes(prefix);
    }) ??
    null;

  // Ambiguous bare "pending" question -> return clarification chips!
  const mentionsPending = /\b(pending|due|dues|unpaid|balance|நிலுவை|பாக்கி)\b/i.test(q);
  const mentionsRa = /\b(ra|bill|billing|invoice|payable|certified|paid|பில்)\b/i.test(q);
  const mentionsVendor = /\b(vendor|supplier|expense|expenses|testing|lab|விற்பனையாளர்|செலவு)\b/i.test(q);
  const mentionsInv = /\b(inventory|stock|material|cement|aggregate|steel|sand|discrepancy|grn|store|இருப்பு|பொருள்|சிமெண்ட்)\b/i.test(q);
  const mentionsBoq = /\b(boq|item|items|rate|dsr|unit|quantity|planned|அளவு|விகிதம்|பட்டியல்)\b/i.test(q);

  if (mentionsPending && !mentionsRa && !mentionsVendor && !mentionsInv && !mentionsBoq) {
    return { tool: 'clarifyPending', projectCode: matchedCode, query: null, stageFilter: null };
  }

  if (mentionsRa) {
    let stageFilter: AssistantIntent['stageFilter'] = 'ALL';
    if (/\b(unpaid|pending|due|balance|பாக்கி|நிலுவை)\b/i.test(q)) stageFilter = 'UNPAID';
    else if (/\bapproved\b/i.test(q)) stageFilter = 'APPROVED';
    else if (/\bsubmitted\b/i.test(q)) stageFilter = 'SUBMITTED';
    else if (/\bpaid\b/i.test(q)) stageFilter = 'PAID';
    else if (/\brejected\b/i.test(q)) stageFilter = 'REJECTED';
    return { tool: 'getRaBills', projectCode: matchedCode, query: null, stageFilter };
  }

  if (mentionsVendor) {
    return { tool: 'getPendingVendorDues', projectCode: matchedCode, query: null, stageFilter: null };
  }

  if (mentionsInv) {
    const query = /\b(cement|opc|சிமெண்ட்)\b/i.test(q)
      ? 'CEM'
      : /\b(aggregate|metal|jalli|ஜல்லி)\b/i.test(q)
        ? 'AGG'
        : /\b(steel|tmt|கம்பி)\b/i.test(q)
          ? 'TMT'
          : /\b(bitumen|tar)\b/i.test(q)
            ? 'BIT'
            : null;
    return { tool: 'getInventoryBalances', projectCode: matchedCode, query, stageFilter: null };
  }

  if (/\b(fleet|lorry|truck|machine|machinery|equipment|fuel|service|maintenance|breakdown|வாகனம்|லாரி|இயந்திரம்)\b/i.test(q)) {
    return { tool: 'getFleetStatus', projectCode: matchedCode, query: null, stageFilter: null };
  }

  if (/\b(manpower|worker|labour|labor|mason|attendance|wage|crew|தொழிலாளி|வேலையாள்|கொத்தனார்)\b/i.test(q)) {
    return { tool: 'getManpowerSummary', projectCode: matchedCode, query: null, stageFilter: null };
  }

  if (/\b(evm|4m|spi|cpi|bac|eac|etc|vac|earned value|s-curve|cost variance|schedule variance|analytics|முன்னேற்றம்)\b/i.test(q)) {
    return { tool: 'getEvmAnd4M', projectCode: matchedCode, query: null, stageFilter: null };
  }

  if (/\b(dsr|site\s+report|daily\s+report|site\s+weather|photo|அறிக்கை|தினசரி)\b/i.test(q)) {
    return { tool: 'getSiteReports', projectCode: matchedCode, query: null, stageFilter: null };
  }

  if (mentionsBoq) {
    return { tool: 'searchBoqItems', projectCode: matchedCode, query: null, stageFilter: null };
  }

  if (/\b(summary|overview|status|budget|contract|profit|சுருக்கம்)\b/i.test(q)) {
    return matchedCode
      ? { tool: 'getProjectSummary', projectCode: matchedCode, query: null, stageFilter: null }
      : { tool: 'listProjects', projectCode: null, query: null, stageFilter: null };
  }

  if (/\b(project|projects|list|show\s+all|திட்டம்|திட்டங்கள்)\b/i.test(q)) {
    return { tool: 'listProjects', projectCode: matchedCode, query: null, stageFilter: null };
  }

  return { tool: 'unknownQuery', projectCode: matchedCode, query: null, stageFilter: null };
}

async function listAccessibleProjects(userId: string, role: UserRole) {
  if (role === UserRole.ADMIN || role === UserRole.STOREKEEPER || role === UserRole.FINANCIER) {
    return prisma.project.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        code: true,
        name: true,
        projectType: true,
        status: true,
        location: true,
        contractValue: true,
        plannedBudget: true,
      },
    });
  }
  return prisma.project.findMany({
    where: {
      OR: [
        { members: { some: { userId } } },
        ...(role === UserRole.INVESTOR
          ? [{ investments: { some: { investor: { userId } } } }]
          : []),
      ],
    },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      code: true,
      name: true,
      projectType: true,
      status: true,
      location: true,
      contractValue: true,
      plannedBudget: true,
    },
  });
}

async function resolveTargetProject(params: {
  userId: string;
  role: UserRole;
  projectId?: string | null;
  projectCode?: string | null;
  accessible: Awaited<ReturnType<typeof listAccessibleProjects>>;
}) {
  if (params.projectCode) {
    const byCode = params.accessible.find(
      (p) => p.code.toLowerCase() === params.projectCode!.trim().toLowerCase()
    );
    if (byCode) return byCode;
    // Check if the user asked for a project that exists but is outside their scope!
    const existsOutside = await prisma.project.findFirst({
      where: { code: { equals: params.projectCode.trim(), mode: 'insensitive' } },
      select: { id: true },
    });
    if (existsOutside) {
      return { denied: true as const };
    }
  }
  if (params.projectId) {
    const allowed = await userHasProjectAccess(params.userId, params.role, params.projectId);
    if (!allowed) return { denied: true as const };
    const found = params.accessible.find((p) => p.id === params.projectId);
    if (found) return found;
  }
  return params.accessible[0] ?? null;
}

function deniedResponse(
  tool: AssistantToolName,
  reason: string,
  mode: 'ai' | 'direct',
  provider: string
): AssistantResponse {
  return {
    title: 'Access Restricted',
    summary: reason,
    metrics: [],
    columns: [],
    rows: [],
    source: 'RBAC Policy',
    asOf: new Date().toISOString(),
    link: null,
    projectCode: null,
    mode,
    provider,
    tool,
    redacted: true,
  };
}

async function hasPerm(role: UserRole, perm: Permission): Promise<boolean> {
  return checkRolePermission(role, perm);
}

/**
 * Intent-to-Tool Assistant Orchestrator.
 * PRIVACY: Only the user's question + tool schema + accessible project codes go to the LLM.
 * NEVER sends live DB rows, rates, contract values, or vendor names to free-tier APIs.
 * Exact financial & operational figures are queried directly from PostgreSQL with RBAC enforced.
 */
export async function handleAssistantQuestion(params: {
  question: string;
  userId: string;
  role: UserRole;
  projectId?: string | null;
  llmConfig?: LlmRuntimeConfig;
  fetchImpl?: typeof fetch;
}): Promise<AssistantResponse> {
  const asOf = new Date().toISOString();
  const isStorekeeper = params.role === UserRole.STOREKEEPER;
  const accessible = await listAccessibleProjects(params.userId, params.role);
  const accessibleCodes = accessible.map((p) => p.code);

  // 1. Resolve intent via LLM Router (only question + tool names + project codes leave server)
  let intent: AssistantIntent | null = null;
  let mode: 'ai' | 'direct' = 'direct';
  let provider = 'direct';

  const systemPrompt = [
    'You are the intent router for BillX V3, a construction PM & billing app.',
    'Respond ONLY with valid JSON matching: {"tool": string, "projectCode": string|null, "query": string|null, "stageFilter": string|null}.',
    `Allowed tools: ${TOOL_NAMES.join(', ')}.`,
    'Rules:',
    '- Greetings, hello, hi, vanakkam, thanks, bye, help, or "who are you" -> tool="greetOrHelp". NEVER map greetings to listProjects.',
    '- Only use listProjects when the user explicitly asks to list/show projects.',
    '- Ambiguous "pending" / "how much is pending" without specifying RA bill, vendor due, or stock -> tool="clarifyPending".',
    '- Off-topic or unsupported questions -> tool="unknownQuery".',
    'Understand English, Tamil, and Tanglish queries. Output JSON only, no prose.',
  ].join(' ');

  const llm =
    process.env.NODE_ENV === 'test' && !params.fetchImpl
      ? { ok: false, provider: 'none' as const, data: null, attempts: [] }
      : await callLlmJson({
          systemPrompt,
          userContent: JSON.stringify({
            question: params.question,
            accessibleProjectCodes: accessibleCodes,
            defaultStageFilters: ['ALL', 'UNPAID', 'BILLABLE', 'SUBMITTED', 'APPROVED', 'PAID', 'PARTIALLY_PAID', 'REJECTED'],
          }),
          schema: intentSchema,
          userId: params.userId,
          config: params.llmConfig,
          fetchImpl: params.fetchImpl,
        });

  if (llm.ok && llm.data) {
    intent = llm.data;
    mode = 'ai';
    provider = llm.provider;
  } else {
    intent = classifyIntentDeterministically(params.question, accessibleCodes);
    mode = 'direct';
    provider = 'direct';
  }

  // 2. Friendly greeting / help / unsupported query
  if (intent.tool === 'greetOrHelp' || intent.tool === 'unknownQuery') {
    // Defense-in-depth: if user explicitly mentioned an unauthorized project code in a prompt-injection attempt, report Access Restricted!
    const mentionedCodes = (params.question.match(/\b[A-Za-z][A-Za-z0-9]*(?:[-_][A-Za-z0-9]+)+\b/g) || [])
      .filter((tok) => !/^(ra-\d+|dsr-\d+|morth-\d+|po-\d+|grn-\d+|rfi-\d+|lot-|dc-|is-\d+)$/i.test(tok));
    for (const mc of mentionedCodes) {
      if (!accessibleCodes.some((c) => c.toLowerCase() === mc.toLowerCase())) {
        const existsOutside = await prisma.project.findFirst({
          where: { code: { equals: mc, mode: 'insensitive' } },
          select: { id: true },
        });
        if (existsOutside) {
          return deniedResponse(
            intent.tool,
            'You do not have access to the requested project.',
            mode,
            provider
          );
        }
      }
    }

    const isTamil = /[\u0B80-\u0BFF]/.test(params.question) || /\b(vanakkam|nandri)\b/i.test(params.question);
    const isThanks = /\b(thanks?|thank\s+you|nandri)\b|நன்றி/i.test(params.question);
    const isGreet = intent.tool === 'greetOrHelp';
    return {
      title: isThanks
        ? (isTamil ? 'நன்றி!' : "You're welcome!")
        : isGreet
          ? (isTamil ? 'வணக்கம்! BillX உதவியாளர்' : 'Hello! BillX Assistant')
          : (isTamil ? 'எனக்கு இது புரியவில்லை' : 'I Can Help With BillX Data'),
      summary: isThanks
        ? (isTamil
            ? 'வேறு எந்த திட்டத் தரவும் வேண்டுமானால் கேளுங்கள்.'
            : 'Ask anytime if you need BOQ, RA bills, stock, fleet, manpower, or EVM figures.')
        : isGreet
          ? (isTamil
              ? 'நான் உங்கள் படிக்க-மட்டும் BillX V3 உதவியாளர். உங்கள் அனுமதிக்குள் இருக்கும் நேரடி திட்டத் தரவைக் கேளுங்கள்:'
              : "Hi! I'm your read-only BillX V3 Assistant. I fetch exact live data from your database — try asking:")
          : (isTamil
              ? 'நான் BillX V3 திட்டத் தரவுகளுக்கு (BOQ, RA பில், இருப்பு, வாகனம், தொழிலாளர்கள், EVM) மட்டுமே உதவ முடியும். கீழே உள்ளவற்றில் ஒன்றைத் தேர்ந்தெடுக்கவும்:'
              : "I'm built specifically to fetch live BillX V3 project data (BOQ, RA Bills, Inventory, Fleet, Manpower, Vendor Dues, DSR & 4M/EVM). Try one of these:"),
      metrics: [],
      columns: [],
      rows: [],
      source: 'BillX Assistant',
      asOf,
      link: null,
      projectCode: null,
      mode,
      provider,
      tool: intent.tool,
      clarifications: [
        { label: isTamil ? 'திட்டங்களைக் காட்டு' : 'List my projects', question: 'List my projects' },
        ...(isStorekeeper
          ? [
              { label: isTamil ? 'பொருள் இருப்பு' : 'Inventory Status', question: 'Show inventory stock discrepancies' },
              { label: isTamil ? 'வாகன நிலை' : 'Fleet Status', question: 'Check fleet status & service alerts' },
            ]
          : [
              { label: isTamil ? 'நடப்பு BOQ' : 'Active BOQ', question: 'Show active BOQ items' },
              { label: isTamil ? 'நிலுவை RA பில்கள்' : 'Unpaid RA Bills', question: 'Show unpaid RA bills' },
              { label: isTamil ? 'EVM & செலவுகள்' : 'EVM & Costs', question: 'Show EVM, SPI and CPI' },
            ]),
      ],
    };
  }

  // 3. Handle ambiguous "pending" clarification
  if (intent.tool === 'clarifyPending') {
    return {
      title: 'Clarify What Is Pending',
      summary: '“Pending” can refer to multiple ledgers. Choose which exact report you want:',
      metrics: [],
      columns: [],
      rows: [],
      source: 'BillX Assistant',
      asOf,
      link: null,
      projectCode: intent.projectCode ?? null,
      mode,
      provider,
      tool: 'clarifyPending',
      clarifications: [
        { label: 'Unpaid RA Bills', question: 'Show unpaid RA bills' },
        { label: 'Pending Vendor Dues', question: 'Show pending vendor dues' },
        { label: 'Inventory & Discrepancies', question: 'Show inventory stock discrepancies' },
      ],
    };
  }

  // 3. List accessible projects
  if (intent.tool === 'listProjects') {
    if (!(await hasPerm(params.role, PERMISSIONS.PROJECT_READ))) {
      return deniedResponse('listProjects', 'You do not have permission to view projects.', mode, provider);
    }
    return {
      title: 'Accessible Projects',
      summary: `${accessible.length} project(s) available for your role (${params.role}).`,
      metrics: [{ label: 'Projects', value: String(accessible.length) }],
      columns: [
        { key: 'code', label: 'Code' },
        { key: 'name', label: 'Name' },
        { key: 'type', label: 'Type' },
        { key: 'status', label: 'Status' },
        ...(isStorekeeper ? [] : [{ key: 'contractValue', label: 'Contract Value' }]),
      ],
      rows: accessible.map((p) => ({
        code: p.code,
        name: p.name,
        type: p.projectType,
        status: p.status,
        ...(isStorekeeper ? {} : { contractValue: inr(Number(p.contractValue)) }),
      })),
      source: 'Projects Module',
      asOf,
      link: '/projects',
      projectCode: null,
      mode,
      provider,
      tool: 'listProjects',
      redacted: isStorekeeper,
    };
  }

  // Resolve target project with strict scope check
  const target = await resolveTargetProject({
    userId: params.userId,
    role: params.role,
    projectId: params.projectId,
    projectCode: intent.projectCode,
    accessible,
  });

  if (target && 'denied' in target) {
    return deniedResponse(
      intent.tool,
      'You do not have access to the requested project.',
      mode,
      provider
    );
  }
  if (!target) {
    return {
      title: 'No Accessible Project',
      summary: 'No project is currently assigned to your account.',
      metrics: [],
      columns: [],
      rows: [],
      source: 'Projects Module',
      asOf,
      link: '/projects',
      projectCode: null,
      mode,
      provider,
      tool: intent.tool,
    };
  }

  const projectId = target.id;

  // 4. Execute typed RBAC-protected read-only query
  switch (intent.tool) {
    case 'getProjectSummary': {
      const [activeVer, boqCount, raCount] = await Promise.all([
        prisma.boqVersion.findFirst({
          where: { projectId, isActive: true },
          orderBy: { versionNumber: 'desc' },
          select: { label: true, versionNumber: true, status: true },
        }),
        prisma.boqItem.count({ where: { projectId, version: { isActive: true } } }),
        isStorekeeper ? Promise.resolve(0) : prisma.raBill.count({ where: { projectId } }),
      ]);
      return {
        title: `${target.code} — Project Summary`,
        summary: `${target.name} (${target.projectType}, ${target.status}).`,
        metrics: [
          { label: 'Active BOQ', value: activeVer ? `v${activeVer.versionNumber} (${boqCount} items)` : 'None' },
          ...(isStorekeeper
            ? []
            : [
                { label: 'Contract Value', value: inr(Number(target.contractValue)) },
                { label: 'Planned Budget', value: inr(Number(target.plannedBudget)) },
                { label: 'RA Bills', value: String(raCount) },
              ]),
        ],
        columns: [],
        rows: [],
        source: 'Projects Module',
        asOf,
        link: `/projects/${projectId}/boq`,
        projectCode: target.code,
        mode,
        provider,
        tool: 'getProjectSummary',
        redacted: isStorekeeper,
      };
    }

    case 'searchBoqItems': {
      if (!(await hasPerm(params.role, PERMISSIONS.BOQ_READ))) {
        return deniedResponse('searchBoqItems', 'Missing permission to read BOQ data.', mode, provider);
      }
      const qTerm = extractCleanSearchTerm(intent.query, BOQ_STOP_WORDS, accessibleCodes);
      let items = await prisma.boqItem.findMany({
        where: {
          projectId,
          version: { isActive: true },
          ...(qTerm
            ? {
                OR: [
                  { itemCode: { contains: qTerm, mode: 'insensitive' } },
                  { description: { contains: qTerm, mode: 'insensitive' } },
                ],
              }
            : {}),
        },
        orderBy: { itemNo: 'asc' },
        take: 12,
        select: {
          itemCode: true,
          description: true,
          unit: true,
          plannedQuantity: true,
          unitRate: true,
          plannedAmount: true,
        },
      });
      let fallbackNote = '';
      if (qTerm && items.length === 0) {
        items = await prisma.boqItem.findMany({
          where: { projectId, version: { isActive: true } },
          orderBy: { itemNo: 'asc' },
          take: 12,
          select: {
            itemCode: true,
            description: true,
            unit: true,
            plannedQuantity: true,
            unitRate: true,
            plannedAmount: true,
          },
        });
        if (items.length > 0) {
          fallbackNote = ` (no exact match for "${qTerm}"; showing active BOQ items)`;
        }
      }
      const totalAmt = items.reduce((s, i) => s + Number(i.plannedAmount), 0);
      return {
        title: `${target.code} — Active BOQ Items`,
        summary: `Showing ${items.length} active BOQ line item(s)${qTerm && !fallbackNote ? ` matching "${qTerm}"` : ''}${fallbackNote}.`,
        metrics: [
          { label: 'Items Shown', value: String(items.length) },
          { label: 'Listed Total', value: inr(totalAmt) },
        ],
        columns: [
          { key: 'code', label: 'Code' },
          { key: 'description', label: 'Description' },
          { key: 'qty', label: 'Qty' },
          { key: 'unit', label: 'Unit' },
          { key: 'rate', label: 'Rate' },
          { key: 'amount', label: 'Amount' },
        ],
        rows: items.map((i) => ({
          code: i.itemCode,
          description: truncateWords(i.description, 60),
          qty: Number(i.plannedQuantity),
          unit: i.unit,
          rate: inr(Number(i.unitRate)),
          amount: inr(Number(i.plannedAmount)),
        })),
        source: 'BOQ Module (Active Version)',
        asOf,
        link: `/projects/${projectId}/boq`,
        projectCode: target.code,
        mode,
        provider,
        tool: 'searchBoqItems',
      };
    }

    case 'getRaBills': {
      if (!(await hasPerm(params.role, PERMISSIONS.RA_BILL_READ))) {
        return deniedResponse(
          'getRaBills',
          'Your role does not have access to RA Billing financials.',
          mode,
          provider
        );
      }
      let filter = intent.stageFilter || 'ALL';
      if (
        filter === 'ALL' &&
        !/\b(all|every|எல்லா)\b/i.test(params.question) &&
        /\b(unpaid|pending|due|balance|பாக்கி|நிலுவை)\b/i.test(`${params.question} ${intent.query || ''}`)
      ) {
        filter = 'UNPAID';
      }
      const whereStage =
        filter === 'UNPAID'
          ? { in: [RaBillStage.BILLABLE, RaBillStage.SUBMITTED, RaBillStage.APPROVED, RaBillStage.PARTIALLY_PAID] }
          : filter !== 'ALL'
            ? (filter as RaBillStage)
            : undefined;
      const bills = await prisma.raBill.findMany({
        where: { projectId, ...(whereStage ? { stage: whereStage } : {}) },
        orderBy: { raNumber: 'desc' },
        take: 15,
        select: {
          raCode: true,
          stage: true,
          basicThisBill: true,
          grossAmount: true,
          netPayable: true,
          paidAmount: true,
        },
      });
      const totalNet = bills.reduce((s, b) => s + Number(b.netPayable), 0);
      const totalPaid = bills.reduce((s, b) => s + Number(b.paidAmount), 0);
      const totalBalance = r2(Math.max(0, totalNet - totalPaid));
      return {
        title: `${target.code} — RA Bills (${filter})`,
        summary: `${bills.length} RA bill(s) found matching filter "${filter}".`,
        metrics: [
          { label: 'Bills', value: String(bills.length) },
          { label: 'Net Payable', value: inr(totalNet) },
          { label: 'Paid', value: inr(totalPaid) },
          { label: 'Pending Balance', value: inr(totalBalance) },
        ],
        columns: [
          { key: 'raCode', label: 'Bill' },
          { key: 'stage', label: 'Stage' },
          { key: 'gross', label: 'Gross (+GST)' },
          { key: 'netPayable', label: 'Net Payable' },
          { key: 'paid', label: 'Paid' },
          { key: 'balance', label: 'Balance' },
        ],
        rows: bills.map((b) => ({
          raCode: b.raCode,
          stage: b.stage,
          gross: inr(Number(b.grossAmount)),
          netPayable: inr(Number(b.netPayable)),
          paid: inr(Number(b.paidAmount)),
          balance: inr(Math.max(0, Number(b.netPayable) - Number(b.paidAmount))),
        })),
        source: 'RA Billing Module',
        asOf,
        link: `/projects/${projectId}/billing`,
        projectCode: target.code,
        mode,
        provider,
        tool: 'getRaBills',
      };
    }

    case 'getInventoryBalances': {
      if (!(await hasPerm(params.role, PERMISSIONS.INVENTORY_READ))) {
        return deniedResponse('getInventoryBalances', 'Missing permission to read inventory.', mode, provider);
      }
      const qTerm = extractCleanSearchTerm(intent.query, INV_STOP_WORDS, accessibleCodes);
      const canReadPool = await hasPerm(params.role, PERMISSIONS.POOL_READ);
      const materials = await prisma.material.findMany({
        where: {
          OR: [
            { projectId },
            { stockLedger: { some: { OR: [{ projectId }, { toProjectId: projectId }, { fromProjectId: projectId }] } } },
          ],
          ...(qTerm
            ? {
                AND: [
                  {
                    OR: [
                      { code: { contains: qTerm, mode: 'insensitive' } },
                      { name: { contains: qTerm, mode: 'insensitive' } },
                    ],
                  },
                ],
              }
            : {}),
        },
        include: {
          stockLedger: {
            where: { isReversed: false },
            select: {
              projectId: true,
              fromProjectId: true,
              toProjectId: true,
              movementType: true,
              quantityDelta: true,
              unitRate: true,
              totalCost: true,
              isReversed: true,
            },
          },
        },
        take: 12,
        orderBy: { code: 'asc' },
      });

      let discrepancies = 0;
      const rows: Array<Record<string, string | number>> = materials.map((m) => {
        const isPool = m.projectId === null;
        if (isPool) {
          const ps = computeProjectPoolMaterialSummary(m.stockLedger, projectId);
          if (ps.hasDiscrepancyAlert) discrepancies++;
          return {
            code: m.code,
            name: m.name,
            unit: m.unit,
            remaining: ps.remainingQty,
            allocated: ps.allocatedQty,
            received: ps.receivedQty,
            alert: ps.hasDiscrepancyAlert ? `Discrepancy: ${ps.deliveryDiscrepancyQty}` : 'OK',
          };
        }
        const st = computeStockSummary(m.stockLedger.filter((l) => l.projectId === projectId));
        return {
          code: m.code,
          name: m.name,
          unit: m.unit,
          remaining: st.currentStock,
          allocated: st.openingQty,
          received: st.receivedQty,
          alert: st.currentStock <= Number(m.reorderLevel) ? 'Low Stock' : 'OK',
        };
      });

      // Fallback to Company Pool central stock for roles with POOL_READ when project has 0 matching rows
      if (rows.length === 0 && canReadPool) {
        const poolMats = await prisma.material.findMany({
          where: {
            projectId: null,
            ...(qTerm
              ? {
                  OR: [
                    { code: { contains: qTerm, mode: 'insensitive' } },
                    { name: { contains: qTerm, mode: 'insensitive' } },
                  ],
                }
              : {}),
          },
          include: {
            stockLedger: {
              where: { isReversed: false },
              select: {
                projectId: true,
                fromProjectId: true,
                toProjectId: true,
                movementType: true,
                quantityDelta: true,
                unitRate: true,
                totalCost: true,
                isReversed: true,
              },
            },
          },
          take: 12,
          orderBy: { code: 'asc' },
        });
        if (poolMats.length > 0) {
          const poolRows = poolMats.map((m) => {
            const ps = computeCompanyPoolSummary(m.stockLedger);
            return {
              code: m.code,
              name: m.name,
              unit: m.unit,
              allocated: ps.totalAllocatedOutQty,
              received: ps.companyPurchasedQty,
              remaining: ps.companyRemainingQty,
              alert: ps.companyRemainingQty <= Number(m.reorderLevel) ? 'Low Pool Stock' : 'Central Pool',
            };
          });
          const uniqueUnits = new Set(poolRows.map((r) => r.unit));
          const lowPoolCount = poolRows.filter((r) => r.alert === 'Low Pool Stock').length;
          return {
            title: `Company Pool — Central Stock${qTerm ? ` (${qTerm})` : ''}`,
            summary: `No site stock allocated on ${target.code} yet. Showing ${poolRows.length} matching material(s) in the central Company Pool.`,
            metrics: [
              { label: 'Pool Materials', value: String(poolRows.length) },
              uniqueUnits.size === 1
                ? {
                    label: `Total Remaining (${[...uniqueUnits][0]})`,
                    value: String(r2(poolRows.reduce((s, r) => s + Number(r.remaining), 0))),
                  }
                : { label: 'Low Stock Alerts', value: String(lowPoolCount) },
            ],
            columns: [
              { key: 'code', label: 'Code' },
              { key: 'name', label: 'Material' },
              { key: 'unit', label: 'Unit' },
              { key: 'received', label: 'Purchased' },
              { key: 'allocated', label: 'Allocated Out' },
              { key: 'remaining', label: 'Pool Remaining' },
              { key: 'alert', label: 'Status' },
            ],
            rows: poolRows,
            source: 'Company Pool Inventory',
            asOf,
            link: '/pool',
            projectCode: target.code,
            mode,
            provider,
            tool: 'getInventoryBalances',
          };
        }
      }

      return {
        title: `${target.code} — Site Inventory`,
        summary: `${rows.length} material(s) tracked on this project (${discrepancies} delivery discrepancy alert(s)).`,
        metrics: [
          { label: 'Materials', value: String(rows.length) },
          { label: 'Discrepancies', value: String(discrepancies) },
        ],
        columns: [
          { key: 'code', label: 'Code' },
          { key: 'name', label: 'Material' },
          { key: 'unit', label: 'Unit' },
          { key: 'allocated', label: 'Allocated' },
          { key: 'received', label: 'Received' },
          { key: 'remaining', label: 'Remaining' },
          { key: 'alert', label: 'Alert' },
        ],
        rows,
        source: 'Inventory Ledger',
        asOf,
        link: `/projects/${projectId}/inventory`,
        projectCode: target.code,
        mode,
        provider,
        tool: 'getInventoryBalances',
      };
    }

    case 'getFleetStatus': {
      if (!(await hasPerm(params.role, PERMISSIONS.FLEET_READ))) {
        return deniedResponse('getFleetStatus', 'Missing permission to read fleet data.', mode, provider);
      }
      const canReadPool = await hasPerm(params.role, PERMISSIONS.POOL_READ);
      const equipment = await prisma.equipment.findMany({
        where: {
          OR: [
            { projectId },
            { assignments: { some: { projectId, status: 'ACTIVE' } } },
          ],
        },
        include: {
          logs: {
            where: { projectId },
            select: {
              productiveHours: true,
              idleHours: true,
              downtimeHours: true,
              fuelLitres: true,
              fuelCost: true,
              rentalOrOpCost: true,
            },
          },
        },
        orderBy: { assetCode: 'asc' },
        take: 15,
      });

      // Fallback to Company Pool fleet when no explicit project was assigned assets and caller has POOL_READ
      if (equipment.length === 0 && canReadPool) {
        const poolEq = await prisma.equipment.findMany({
          include: {
            assignments: {
              where: { status: 'ACTIVE' },
              take: 1,
              orderBy: { assignedFrom: 'desc' },
              include: { project: { select: { code: true } } },
            },
          },
          orderBy: { assetCode: 'asc' },
          take: 20,
        });
        if (poolEq.length > 0) {
          let alerts = 0;
          let warnings = 0;
          const poolRows = poolEq.map((eq) => {
            const svc = isServiceDue(Number(eq.currentMeterHours), Number(eq.nextServiceHours));
            if (svc.serviceDue) alerts++;
            else if (svc.serviceWarning) warnings++;
            return {
              assetCode: eq.assetCode,
              name: eq.name,
              status: eq.status,
              assignedTo: eq.assignments[0]?.project.code || 'Available (Pool)',
              meterHrs: Number(eq.currentMeterHours),
              service: svc.serviceDue ? 'DUE' : svc.serviceWarning ? `WARN (${svc.hoursRemaining}h)` : 'OK',
            };
          });
          return {
            title: 'Company Pool — Fleet & Machinery',
            summary: `No fleet assigned to ${target.code}. Showing ${poolRows.length} company asset(s) (${alerts} service alert(s)${warnings ? `, ${warnings} warning(s)` : ''}).`,
            metrics: [
              { label: 'Total Assets', value: String(poolRows.length) },
              { label: 'Service Alerts', value: String(alerts) },
            ],
            columns: [
              { key: 'assetCode', label: 'Code' },
              { key: 'name', label: 'Asset' },
              { key: 'status', label: 'Status' },
              { key: 'assignedTo', label: 'Assigned To' },
              { key: 'meterHrs', label: 'Meter Hrs' },
              { key: 'service', label: 'Service' },
            ],
            rows: poolRows,
            source: 'Company Pool Fleet',
            asOf,
            link: '/pool',
            projectCode: target.code,
            mode,
            provider,
            tool: 'getFleetStatus',
          };
        }
      }

      let serviceAlerts = 0;
      let serviceWarnings = 0;
      const rows = equipment.map((eq) => {
        const util = computeEquipmentUtilization(eq.logs);
        const svc = isServiceDue(Number(eq.currentMeterHours), Number(eq.nextServiceHours));
        if (svc.serviceDue) serviceAlerts++;
        else if (svc.serviceWarning) serviceWarnings++;
        return {
          assetCode: eq.assetCode,
          name: eq.name,
          status: eq.status,
          prodHrs: util.totalProductiveHours,
          utilPct: `${util.utilizationPct}%`,
          fuelL: util.totalFuelLitres,
          service: svc.serviceDue ? 'DUE' : svc.serviceWarning ? `WARN (${svc.hoursRemaining}h)` : 'OK',
        };
      });

      return {
        title: `${target.code} — Fleet & Machinery`,
        summary: `${rows.length} asset(s) assigned (${serviceAlerts} preventive service alert(s)${serviceWarnings ? `, ${serviceWarnings} warning(s)` : ''}).`,
        metrics: [
          { label: 'Assets', value: String(rows.length) },
          { label: 'Service Alerts', value: String(serviceAlerts) },
        ],
        columns: [
          { key: 'assetCode', label: 'Code' },
          { key: 'name', label: 'Asset' },
          { key: 'status', label: 'Status' },
          { key: 'prodHrs', label: 'Prod Hrs' },
          { key: 'utilPct', label: 'Util %' },
          { key: 'fuelL', label: 'Fuel (L)' },
          { key: 'service', label: 'Service' },
        ],
        rows,
        source: 'Fleet Module',
        asOf,
        link: `/projects/${projectId}/fleet`,
        projectCode: target.code,
        mode,
        provider,
        tool: 'getFleetStatus',
      };
    }

    case 'getPendingVendorDues': {
      if (!(await hasPerm(params.role, PERMISSIONS.EXPENSE_READ))) {
        return deniedResponse(
          'getPendingVendorDues',
          'Your role does not have permission to view project expenses and vendor dues.',
          mode,
          provider
        );
      }
      const expenses = await prisma.projectExpense.findMany({
        where: { projectId, paymentStatus: PaymentStatus.PENDING },
        include: { vendor: { select: { name: true } } },
        orderBy: { expenseDate: 'desc' },
        take: 15,
      });
      const totalDue = expenses.reduce((s, e) => s + Number(e.amount), 0);
      return {
        title: `${target.code} — Pending Vendor Dues`,
        summary: `${expenses.length} pending expense/vendor entry(ies).`,
        metrics: [
          { label: 'Entries', value: String(expenses.length) },
          { label: 'Total Pending', value: inr(totalDue) },
        ],
        columns: [
          { key: 'category', label: 'Category' },
          { key: 'vendor', label: 'Vendor' },
          { key: 'type', label: 'Type' },
          { key: 'amount', label: 'Amount' },
        ],
        rows: expenses.map((e) => ({
          category: e.category,
          vendor: e.vendor?.name || 'Direct / Unassigned',
          type: e.expenseType,
          amount: inr(Number(e.amount)),
        })),
        source: 'Expenses & Vendor Dues',
        asOf,
        link: `/projects/${projectId}/manpower`,
        projectCode: target.code,
        mode,
        provider,
        tool: 'getPendingVendorDues',
      };
    }

    case 'getManpowerSummary': {
      if (!(await hasPerm(params.role, PERMISSIONS.MANPOWER_READ))) {
        return deniedResponse('getManpowerSummary', 'Missing permission to read manpower logs.', mode, provider);
      }
      const logs = await prisma.manpowerLog.findMany({
        where: { projectId },
        include: { workerRole: { select: { name: true } } },
        orderBy: { logDate: 'desc' },
        take: 30,
      });
      const totalWorkerDays = logs.reduce((s, l) => s + l.workerCount, 0);
      const totalWages = logs.reduce((s, l) => s + Number(l.wageCost), 0);
      return {
        title: `${target.code} — Manpower Summary`,
        summary: `${logs.length} attendance log(s) recorded (${totalWorkerDays} worker-days).`,
        metrics: [
          { label: 'Logs', value: String(logs.length) },
          { label: 'Worker-Days', value: String(totalWorkerDays) },
          ...(isStorekeeper ? [] : [{ label: 'Total Wage Cost', value: inr(totalWages) }]),
        ],
        columns: [
          { key: 'date', label: 'Date' },
          { key: 'role', label: 'Trade' },
          { key: 'workers', label: 'Workers' },
          { key: 'hours', label: 'Hrs' },
          ...(isStorekeeper ? [] : [{ key: 'wage', label: 'Wage Cost' }]),
        ],
        rows: logs.slice(0, 10).map((l) => ({
          date: l.logDate.toISOString().slice(0, 10),
          role: l.workerRole.name,
          workers: l.workerCount,
          hours: Number(l.hoursWorked),
          ...(isStorekeeper ? {} : { wage: inr(Number(l.wageCost)) }),
        })),
        source: 'Manpower Module',
        asOf,
        link: `/projects/${projectId}/manpower`,
        projectCode: target.code,
        mode,
        provider,
        tool: 'getManpowerSummary',
        redacted: isStorekeeper,
      };
    }

    case 'getEvmAnd4M': {
      if (!(await hasPerm(params.role, PERMISSIONS.ANALYTICS_EVM_READ))) {
        return deniedResponse(
          'getEvmAnd4M',
          'Your role does not have permission to view EVM financial analytics.',
          mode,
          provider
        );
      }
      const now = new Date();
      const [boqItems, schedules, raBills, unbilledMb, expenses, matIssues, manLogs, eqLogs] =
        await Promise.all([
          prisma.boqItem.findMany({
            where: { projectId, version: { isActive: true } },
            select: {
              plannedAmount: true,
              raBillItems: { select: { amtThisBill: true, raBill: { select: { stage: true } } } },
            },
          }),
          prisma.boqSchedule.findMany({
            where: { projectId, boqItem: { version: { isActive: true } } },
            select: { periodEnd: true, plannedAmount: true },
          }),
          prisma.raBill.findMany({
            where: { projectId, stage: { not: RaBillStage.REJECTED } },
            select: { basicThisBill: true },
          }),
          prisma.measurementEntry.findMany({
            where: { projectId, status: MeasurementStatus.VERIFIED, raBillId: null },
            include: { boqItem: { select: { unitRate: true } } },
          }),
          prisma.projectExpense.findMany({ where: { projectId }, select: { amount: true } }),
          prisma.materialStockLedger.findMany({
            where: {
              projectId,
              isReversed: false,
              movementType: { in: [StockMovementType.SITE_ISSUE, StockMovementType.WASTE] },
            },
            select: { totalCost: true },
          }),
          prisma.manpowerLog.findMany({ where: { projectId }, select: { wageCost: true } }),
          prisma.equipmentLog.findMany({
            where: { projectId },
            select: { rentalOrOpCost: true, fuelCost: true },
          }),
        ]);

      const boqSum = boqItems.reduce((s, i) => s + Number(i.plannedAmount), 0);
      const bac = boqSum > 0 ? boqSum : Number(target.plannedBudget || target.contractValue || 0);
      const pv = schedules
        .filter((s) => new Date(s.periodEnd) <= now)
        .reduce((s, x) => s + Number(x.plannedAmount), 0);
      const billedEv = raBills.reduce((s, b) => s + Number(b.basicThisBill), 0);
      const unbilledEv = unbilledMb.reduce(
        (s, m) => s + Number(m.quantity) * Number(m.boqItem.unitRate),
        0
      );
      const ev = r2(billedEv + unbilledEv);
      const ac = r2(
        expenses.reduce((s, e) => s + Number(e.amount), 0) +
          matIssues.reduce((s, m) => s + Math.abs(Number(m.totalCost)), 0) +
          manLogs.reduce((s, l) => s + Number(l.wageCost), 0) +
          eqLogs.reduce((s, l) => s + Number(l.rentalOrOpCost) + Number(l.fuelCost), 0)
      );
      const evm = computeEvmMetrics({ bac, pv, ev, ac });

      return {
        title: `${target.code} — Live EVM & Cost Health`,
        summary: `Earned Value ${inr(evm.ev)} vs Actual Cost ${inr(evm.ac)} against Active BAC ${inr(evm.bac)}.`,
        metrics: [
          { label: 'BAC', value: inr(evm.bac) },
          { label: 'PV', value: inr(evm.pv) },
          { label: 'EV', value: inr(evm.ev) },
          { label: 'AC', value: inr(evm.ac) },
          { label: 'SPI', value: evm.spi !== null ? evm.spi.toFixed(2) : '—' },
          { label: 'CPI', value: evm.cpi !== null ? evm.cpi.toFixed(2) : '—' },
        ],
        columns: [
          { key: 'metric', label: 'Metric' },
          { key: 'value', label: 'Value' },
        ],
        rows: [
          { metric: 'Schedule Variance (SV)', value: inr(evm.sv) },
          { metric: 'Cost Variance (CV)', value: inr(evm.cv) },
          { metric: 'Estimate at Completion (EAC)', value: evm.eac !== null ? inr(evm.eac) : '—' },
          { metric: 'Variance at Completion (VAC)', value: evm.vac !== null ? inr(evm.vac) : '—' },
        ],
        source: '4M & EVM Analytics (Active BOQ)',
        asOf,
        link: `/projects/${projectId}/analytics`,
        projectCode: target.code,
        mode,
        provider,
        tool: 'getEvmAnd4M',
      };
    }

    case 'getSiteReports': {
      if (!(await hasPerm(params.role, PERMISSIONS.DSR_READ))) {
        return deniedResponse('getSiteReports', 'Missing permission to read Daily Site Reports.', mode, provider);
      }
      const reports = await prisma.dailySiteReport.findMany({
        where: { projectId },
        orderBy: { reportDate: 'desc' },
        take: 10,
        select: {
          reportDate: true,
          weather: true,
          status: true,
          summaryEn: true,
          summaryTa: true,
        },
      });
      return {
        title: `${target.code} — Daily Site Reports`,
        summary: `Latest ${reports.length} daily site report(s).`,
        metrics: [{ label: 'Reports', value: String(reports.length) }],
        columns: [
          { key: 'date', label: 'Date' },
          { key: 'status', label: 'Status' },
          { key: 'weather', label: 'Weather' },
          { key: 'summary', label: 'Summary' },
        ],
        rows: reports.map((r) => ({
          date: r.reportDate.toISOString().slice(0, 10),
          status: r.status,
          weather: r.weather || '—',
          summary: truncateWords(r.summaryEn || r.summaryTa || '—', 70),
        })),
        source: 'Daily Site Reports',
        asOf,
        link: `/projects/${projectId}/site-reports`,
        projectCode: target.code,
        mode,
        provider,
        tool: 'getSiteReports',
      };
    }
  }
}
