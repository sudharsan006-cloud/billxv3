import { z } from 'zod';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';

const envLocal = path.resolve(process.cwd(), '.env.local');
if (fs.existsSync(envLocal)) {
  dotenv.config({ path: envLocal });
} else {
  dotenv.config();
}

const isProd = process.env.NODE_ENV === 'production';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  DATABASE_URL: z
    .string()
    .default('postgresql://billx:billx_dev_password@localhost:5432/billx_v3?schema=public'),
  DATABASE_URL_POOLED: z.string().optional().default(''),
  JWT_SECRET: isProd
    ? z.string().min(32, 'JWT_SECRET must be at least 32 characters in production')
    : z.string().min(16).default('dev_only_jwt_secret_change_me_32chars'),
  JWT_REFRESH_SECRET: isProd
    ? z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters in production')
    : z.string().min(16).default('dev_only_refresh_secret_change_me_32'),
  CORS_ORIGINS: z.string().default('http://localhost:5173,http://localhost:3000'),
  COOKIE_SAME_SITE: z.enum(['lax', 'none', 'strict']).default('lax'),
  STORAGE_DRIVER: z.enum(['auto', 'local', 'blob']).default('auto'),
  UPLOAD_DIR: z.string().default('./uploads'),
  LLM_FALLBACK_ORDER: z.string().default('gemini,groq,openrouter,nvidia'),
  LLM_TIMEOUT_MS: z.coerce.number().int().min(1000).max(20000).default(6000),
  GEMINI_API_KEY: z.string().optional().default(''),
  GEMINI_MODEL: z.string().default('gemini-flash-lite-latest'),
  GROQ_API_KEY: z.string().optional().default(''),
  GROQ_MODEL: z.string().default('openai/gpt-oss-20b'),
  OPENROUTER_API_KEY: z.string().optional().default(''),
  OPENROUTER_MODEL: z.string().default('openrouter/free'),
  OPENROUTER_SITE_URL: z.string().default('http://localhost:5173'),
  OPENROUTER_APP_NAME: z.string().default('BillX V3'),
  NVIDIA_API_KEY: z.string().optional().default(''),
  NVIDIA_MODEL: z.string().default('nvidia/nemotron-3.5-lightning-30b-a3b'),
  NVIDIA_BASE_URL: z.string().default('https://integrate.api.nvidia.com/v1'),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  throw new Error('Environment validation failed');
}

export const env = {
  ...parsed.data,
  corsOriginList: parsed.data.CORS_ORIGINS.split(',')
    .map((o) => o.trim())
    .filter(Boolean),
  llmFallbackOrder: parsed.data.LLM_FALLBACK_ORDER.split(',')
    .map((p) => p.trim().toLowerCase())
    .filter((p): p is 'gemini' | 'groq' | 'openrouter' | 'nvidia' =>
      p === 'gemini' || p === 'groq' || p === 'openrouter' || p === 'nvidia'
    ),
};
