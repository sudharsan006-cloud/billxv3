import { describe, expect, it, beforeEach } from 'vitest';
import { z } from 'zod';
import {
  callLlmJson,
  checkUserAiRateLimit,
  extractJsonObject,
  LlmRuntimeConfig,
  resetAiRateLimiter,
  sanitizeOutboundText,
} from '../modules/ai/llmRouter';
import { applyBoqAiAssist } from '../modules/boq/engine/boqAiAssist';
import { TableColumnMapping, WorksheetClassification } from '../modules/boq/engine/types';

const TEST_CFG: LlmRuntimeConfig = {
  fallbackOrder: ['gemini', 'groq', 'openrouter', 'nvidia'],
  timeoutMs: 2000,
  geminiApiKey: 'test-gemini',
  geminiModel: 'gemini-2.0-flash-lite',
  groqApiKey: 'test-groq',
  groqModel: 'llama-3.1-8b-instant',
  openrouterApiKey: 'test-or',
  openrouterModel: 'openrouter/free',
  openrouterSiteUrl: 'http://localhost:5173',
  openrouterAppName: 'BillX V3',
  nvidiaApiKey: 'test-nvidia',
  nvidiaModel: 'nvidia/nemotron-3.5-lightning-30b-a3b',
  nvidiaBaseUrl: 'https://integrate.api.nvidia.com/v1',
};

describe('Shared Multi-Provider Free-Tier LLM Router', () => {
  beforeEach(() => {
    resetAiRateLimiter();
  });

  it('sanitizes currency, emails, GSTIN, PAN, and phone numbers before outbound calls', () => {
    const raw =
      'Vendor mail@vendor.com GST 33AABCS1429B1Z5 PAN AABCS1429B phone 9876543210 billed ₹ 4,04,870.10 and Rs. 25,000/-';
    const clean = sanitizeOutboundText(raw);
    expect(clean).not.toContain('mail@vendor.com');
    expect(clean).not.toContain('33AABCS1429B1Z5');
    expect(clean).not.toContain('AABCS1429B');
    expect(clean).not.toContain('9876543210');
    expect(clean).not.toContain('4,04,870.10');
    expect(clean).not.toContain('25,000');
  });

  it('fails over cleanly across Gemini (429) -> Groq (bad JSON) -> OpenRouter (503) -> NVIDIA NIM (200)', async () => {
    const called: string[] = [];
    let nvidiaBody = '';
    const mockFetch: typeof fetch = async (url, init) => {
      const u = String(url);
      if (u.includes('generativelanguage.googleapis.com')) {
        called.push('gemini');
        return new Response('rate limited', { status: 429 });
      }
      if (u.includes('api.groq.com')) {
        called.push('groq');
        return new Response(
          JSON.stringify({ choices: [{ message: { content: 'not valid json at all' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (u.includes('openrouter.ai')) {
        called.push('openrouter');
        return new Response('unavailable', { status: 503 });
      }
      called.push('nvidia');
      nvidiaBody = String(init?.body || '');
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '```json\n{"tool":"getRaBills"}\n```' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const res = await callLlmJson({
      systemPrompt: 'Return JSON.',
      userContent: 'Show unpaid RA bills for ₹ 1,00,000',
      schema: z.object({ tool: z.string() }),
      userId: 'user-1',
      config: TEST_CFG,
      fetchImpl: mockFetch,
    });

    expect(called).toEqual(['gemini', 'groq', 'openrouter', 'nvidia']);
    expect(res.ok).toBe(true);
    expect(res.provider).toBe('nvidia');
    expect(res.data).toEqual({ tool: 'getRaBills' });
    expect(res.attempts).toHaveLength(4);
    expect(JSON.parse(nvidiaBody).chat_template_kwargs).toEqual({ enable_thinking: false });
  });

  it('extracts JSON safely and enforces per-user rate limit', () => {
    expect(extractJsonObject('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJsonObject('Here is output: {"b":2} done')).toEqual({ b: 2 });
    expect(extractJsonObject('no json')).toBeNull();

    for (let i = 0; i < 20; i++) {
      expect(checkUserAiRateLimit('rl-user', 1000)).toBe(true);
    }
    expect(checkUserAiRateLimit('rl-user', 1000)).toBe(false);
  });

  it('applyBoqAiAssist sends only anonymized headers/types (no sample values or amounts) and marks LOW_CONFIDENCE', async () => {
    let sentBody = '';
    const mockFetch: typeof fetch = async (_url, init) => {
      sentBody = String(init?.body || '');
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  classifications: [{ tableId: 'Mystery::T1', category: 'MAIN_BOQ' }],
                  columnMappings: [{ tableId: 'Mystery::T1', colIndex: 0, targetField: 'description' }],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const classifications: WorksheetClassification[] = [
      {
        sheetName: 'Mystery',
        tableId: 'Mystery::T1',
        category: 'UNKNOWN',
        confidence: 0.2,
        includeAsBoqItems: false,
        includeAsSchedule: false,
        isNonBoq: false,
        userOverridden: false,
        evidence: ['Unknown layout'],
        alternateCategories: [],
      },
    ];
    const mappings: TableColumnMapping[] = [
      {
        tableId: 'Mystery::T1',
        sheetName: 'Mystery',
        headerRowIdx: 0,
        hasConflicts: false,
        missingRequiredFields: ['description'],
        columns: [
          {
            colIndex: 0,
            header: 'Workz Desc',
            normalizedHeader: 'workz desc',
            targetField: null,
            status: 'UNKNOWN',
            confidence: 0,
            inferredType: 'text',
            sampleValues: ['SECRET_VENDOR_RATE_9999999'],
            evidence: [],
            alternativeFields: [],
          },
        ],
      },
    ];

    const out = await applyBoqAiAssist({
      classifications,
      mappings,
      userId: 'boq-user',
      config: { ...TEST_CFG, fallbackOrder: ['openrouter'] },
      fetchImpl: mockFetch,
    });

    expect(sentBody).not.toContain('SECRET_VENDOR_RATE_9999999');
    expect(out.aiAssist.used).toBe(true);
    expect(out.aiAssist.provider).toBe('openrouter');
    expect(out.classifications[0].category).toBe('MAIN_BOQ');
    expect(out.classifications[0].evidence.some((e) => e.includes('AI Suggested'))).toBe(true);
    expect(out.mappings[0].columns[0].status).toBe('LOW_CONFIDENCE');
    expect(out.mappings[0].columns[0].targetField).toBe('description');
  });
});
