import { z } from 'zod';
import { env } from '../../config/env';

export type LlmProviderName = 'gemini' | 'groq' | 'openrouter' | 'nvidia';

export interface LlmAttemptLog {
  provider: LlmProviderName;
  ok: boolean;
  status?: number;
  latencyMs: number;
  reason?: string;
}

export interface LlmJsonResult<T> {
  ok: boolean;
  provider: LlmProviderName | 'none';
  model?: string;
  data: T | null;
  attempts: LlmAttemptLog[];
  rateLimited?: boolean;
}

export interface LlmRuntimeConfig {
  fallbackOrder: LlmProviderName[];
  timeoutMs: number;
  geminiApiKey: string;
  geminiModel: string;
  groqApiKey: string;
  groqModel: string;
  openrouterApiKey: string;
  openrouterModel: string;
  openrouterSiteUrl: string;
  openrouterAppName: string;
  nvidiaApiKey?: string;
  nvidiaModel?: string;
  nvidiaBaseUrl?: string;
}

const RATE_WINDOW_MS = 60_000;
const RATE_HOUR_MS = 60 * 60_000;
const MAX_PER_MIN = 20;
const MAX_PER_HOUR = 150;

const userBuckets = new Map<string, number[]>();

export function resetAiRateLimiter(): void {
  userBuckets.clear();
}

export function checkUserAiRateLimit(userId: string, now = Date.now()): boolean {
  const prev = userBuckets.get(userId) ?? [];
  const recentHour = prev.filter((ts) => now - ts < RATE_HOUR_MS);
  const recentMin = recentHour.filter((ts) => now - ts < RATE_WINDOW_MS);
  if (recentMin.length >= MAX_PER_MIN || recentHour.length >= MAX_PER_HOUR) {
    userBuckets.set(userId, recentHour);
    return false;
  }
  recentHour.push(now);
  userBuckets.set(userId, recentHour);
  return true;
}

export function getDefaultLlmConfig(): LlmRuntimeConfig {
  return {
    fallbackOrder: env.llmFallbackOrder,
    timeoutMs: env.LLM_TIMEOUT_MS,
    geminiApiKey: env.GEMINI_API_KEY,
    geminiModel: env.GEMINI_MODEL,
    groqApiKey: env.GROQ_API_KEY,
    groqModel: env.GROQ_MODEL,
    openrouterApiKey: env.OPENROUTER_API_KEY,
    openrouterModel: env.OPENROUTER_MODEL,
    openrouterSiteUrl: env.OPENROUTER_SITE_URL,
    openrouterAppName: env.OPENROUTER_APP_NAME,
    nvidiaApiKey: env.NVIDIA_API_KEY,
    nvidiaModel: env.NVIDIA_MODEL,
    nvidiaBaseUrl: env.NVIDIA_BASE_URL,
  };
}

export function getConfiguredProviders(cfg: LlmRuntimeConfig = getDefaultLlmConfig()): LlmProviderName[] {
  return cfg.fallbackOrder.filter((provider) => {
    if (provider === 'gemini') return Boolean(cfg.geminiApiKey.trim());
    if (provider === 'groq') return Boolean(cfg.groqApiKey.trim());
    if (provider === 'openrouter') return Boolean(cfg.openrouterApiKey.trim());
    if (provider === 'nvidia') return Boolean((cfg.nvidiaApiKey || '').trim());
    return false;
  });
}

/**
 * Redacts currency amounts, emails, phone numbers, GSTIN/PAN-like IDs, and long numeric sequences
 * before sending free-text prompts to external free-tier LLM APIs.
 */
export function sanitizeOutboundText(input: string): string {
  return input
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[EMAIL]')
    .replace(/\b\d{2}[A-Z]{5}\d{4}[A-Z]{1}[A-Z\d]{1}Z[A-Z\d]{1}\b/gi, '[GSTIN]')
    .replace(/\b[A-Z]{5}\d{4}[A-Z]{1}\b/gi, '[PAN]')
    .replace(/(?:₹|\$|€|£|\bINR\b|\bRs\.?\s*)\s*[\d,]+(?:\.\d+)?(?:\s*\/-)?/gi, '[AMOUNT]')
    .replace(/\b\d{10,}\b/g, '[NUMBER]')
    .trim();
}

export function extractJsonObject(raw: string): unknown | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    // Strip markdown code fences if model wraps JSON
    const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
    if (fenced) {
      try {
        return JSON.parse(fenced[1].trim());
      } catch {
        // continue to brace scan
      }
    }
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  fetchImpl: typeof fetch
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function invokeProvider(
  provider: LlmProviderName,
  systemPrompt: string,
  userContent: string,
  cfg: LlmRuntimeConfig,
  fetchImpl: typeof fetch
): Promise<{ ok: boolean; status?: number; text?: string; model: string; reason?: string }> {
  if (provider === 'gemini') {
    const model = cfg.geminiModel;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.geminiApiKey)}`;
    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userContent }] }],
          generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
          },
        }),
      },
      cfg.timeoutMs,
      fetchImpl
    );
    if (!res.ok) {
      return { ok: false, status: res.status, model, reason: `HTTP ${res.status}` };
    }
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = json.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    return { ok: true, status: res.status, text, model };
  }

  if (provider === 'groq') {
    const model = cfg.groqModel;
    const res = await fetchWithTimeout(
      'https://api.groq.com/openai/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.groqApiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userContent },
          ],
        }),
      },
      cfg.timeoutMs,
      fetchImpl
    );
    if (!res.ok) {
      return { ok: false, status: res.status, model, reason: `HTTP ${res.status}` };
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = json.choices?.[0]?.message?.content ?? '';
    return { ok: true, status: res.status, text, model };
  }

  if (provider === 'nvidia') {
    const model = cfg.nvidiaModel || 'nvidia/nemotron-3.5-lightning-30b-a3b';
    const baseUrl = (cfg.nvidiaBaseUrl || 'https://integrate.api.nvidia.com/v1').replace(/\/+$/, '');
    const res = await fetchWithTimeout(
      `${baseUrl}/chat/completions`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.nvidiaApiKey || ''}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0,
          max_tokens: 1024,
          // Disable reasoning-trace tokens on Nemotron models so strict JSON returns quickly
          chat_template_kwargs: { enable_thinking: false },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userContent },
          ],
        }),
      },
      cfg.timeoutMs,
      fetchImpl
    );
    if (!res.ok) {
      return { ok: false, status: res.status, model, reason: `HTTP ${res.status}` };
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = json.choices?.[0]?.message?.content ?? '';
    return { ok: true, status: res.status, text, model };
  }

  // OpenRouter
  const model = cfg.openrouterModel;
  const res = await fetchWithTimeout(
    'https://openrouter.ai/api/v1/chat/completions',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.openrouterApiKey}`,
        'HTTP-Referer': cfg.openrouterSiteUrl,
        'X-Title': cfg.openrouterAppName,
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent },
        ],
      }),
    },
    cfg.timeoutMs,
    fetchImpl
  );
  if (!res.ok) {
    return { ok: false, status: res.status, model, reason: `HTTP ${res.status}` };
  }
  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = json.choices?.[0]?.message?.content ?? '';
  return { ok: true, status: res.status, text, model };
}

/**
 * Sequential multi-provider JSON router:
 *   Gemini -> Groq -> OpenRouter -> NVIDIA NIM -> deterministic fallback (caller-handled)
 * Enforces privacy sanitization, timeouts, per-user rate limits, and strict Zod validation.
 */
export async function callLlmJson<T>(params: {
  systemPrompt: string;
  userContent: string;
  schema: z.ZodType<T>;
  userId?: string;
  config?: LlmRuntimeConfig;
  fetchImpl?: typeof fetch;
}): Promise<LlmJsonResult<T>> {
  const cfg = params.config ?? getDefaultLlmConfig();
  const configured = getConfiguredProviders(cfg);
  const attempts: LlmAttemptLog[] = [];

  if (configured.length === 0) {
    return { ok: false, provider: 'none', data: null, attempts };
  }

  if (params.userId && !checkUserAiRateLimit(params.userId)) {
    return { ok: false, provider: 'none', data: null, attempts, rateLimited: true };
  }

  const sanitizedUserContent = sanitizeOutboundText(params.userContent);
  const fetchImpl = params.fetchImpl ?? fetch;

  for (const provider of configured) {
    const t0 = performance.now();
    try {
      const resp = await invokeProvider(
        provider,
        params.systemPrompt,
        sanitizedUserContent,
        cfg,
        fetchImpl
      );
      const latencyMs = Math.round(performance.now() - t0);
      if (!resp.ok || !resp.text) {
        attempts.push({
          provider,
          ok: false,
          status: resp.status,
          latencyMs,
          reason: resp.reason || 'Empty response',
        });
        continue;
      }

      const rawObj = extractJsonObject(resp.text);
      if (rawObj === null) {
        attempts.push({
          provider,
          ok: false,
          status: resp.status,
          latencyMs,
          reason: 'Malformed JSON output',
        });
        continue;
      }

      const validated = params.schema.safeParse(rawObj);
      if (!validated.success) {
        attempts.push({
          provider,
          ok: false,
          status: resp.status,
          latencyMs,
          reason: 'Schema validation failed',
        });
        continue;
      }

      attempts.push({ provider, ok: true, status: resp.status, latencyMs });
      return {
        ok: true,
        provider,
        model: resp.model,
        data: validated.data,
        attempts,
      };
    } catch (err) {
      const latencyMs = Math.round(performance.now() - t0);
      const msg = err instanceof Error && err.name === 'AbortError'
        ? 'Timeout'
        : 'Network error';
      attempts.push({ provider, ok: false, latencyMs, reason: msg });
    }
  }

  return { ok: false, provider: 'none', data: null, attempts };
}
