import './config/expressAsyncPatch';
import express, { NextFunction, Request, Response } from 'express';
import cookieParser from 'cookie-parser';
import multer from 'multer';
import { Prisma } from '@prisma/client';
import { apiRateLimiter, corsMiddleware, helmetMiddleware } from './middleware/security';
import { HttpError, isConcurrencyConflictError } from './config/dbLocks';
import { prisma } from './config/prisma';
import { env } from './config/env';
import { getStorageMode } from './config/storage';
import authRoutes from './modules/auth/auth.routes';
import auditRoutes from './modules/audit/audit.routes';
import projectRoutes from './modules/projects/projects.routes';
import boqRoutes from './modules/boq/boq.routes';
import siteReportRoutes from './modules/site-reports/siteReports.routes';
import measurementRoutes from './modules/measurements/measurements.routes';
import billingRoutes from './modules/billing/billing.routes';
import inventoryRoutes from './modules/inventory/inventory.routes';
import inventoryMastersRoutes from './modules/inventory/inventoryMasters.routes';
import inventoryReportsRoutes from './modules/inventory/inventoryReports.routes';
import poolRoutes from './modules/pool/pool.routes';
import fleetRoutes from './modules/fleet/fleet.routes';
import manpowerRoutes from './modules/manpower/manpower.routes';
import expenseRoutes from './modules/expenses/expenses.routes';
import analyticsRoutes from './modules/analytics/analytics.routes';
import reportRoutes from './modules/reports/reports.routes';
import syncRoutes from './modules/sync/sync.routes';
import assistantRoutes from './modules/assistant/assistant.routes';
import organizationRoutes from './modules/organizations/organization.routes';
import investorRoutes from './modules/investors/investor.routes';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.use(helmetMiddleware);
  app.use(corsMiddleware);
  app.use(cookieParser());
  app.use(express.json({ limit: '15mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use('/api', apiRateLimiter);

  app.get('/api/health', (_req, res) => {
    res.json({
      success: true,
      service: 'BillX V3 API',
      version: '3.0.0',
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/health/ready', async (_req, res) => {
    let dbOk = false;
    try {
      await prisma.$queryRawUnsafe('SELECT 1');
      dbOk = true;
    } catch (err) {
      console.error('[BillX API] Readiness DB check failed:', (err as Error).message);
    }
    const payload = {
      success: dbOk,
      service: 'BillX V3 API',
      version: '3.0.0',
      db: dbOk ? 'ok' : 'error',
      dbPooled: Boolean(process.env.DATABASE_URL_POOLED),
      storageMode: getStorageMode(),
      aiProviders: {
        gemini: Boolean(env.GEMINI_API_KEY),
        groq: Boolean(env.GROQ_API_KEY),
        openrouter: Boolean(env.OPENROUTER_API_KEY),
        nvidia: Boolean(env.NVIDIA_API_KEY),
      },
      timestamp: new Date().toISOString(),
    };
    res.status(dbOk ? 200 : 503).json(payload);
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/audit', auditRoutes);
  app.use('/api/projects', projectRoutes);
  app.use('/api/boq', boqRoutes);
  app.use('/api/site-reports', siteReportRoutes);
  app.use('/api/measurements', measurementRoutes);
  app.use('/api/billing', billingRoutes);
  app.use('/api/inventory/masters', inventoryMastersRoutes);
  app.use('/api/inventory/reports', inventoryReportsRoutes);
  app.use('/api/inventory', inventoryRoutes);
  app.use('/api/pool', poolRoutes);
  app.use('/api/fleet', fleetRoutes);
  app.use('/api/manpower', manpowerRoutes);
  app.use('/api/expenses', expenseRoutes);
  app.use('/api/analytics', analyticsRoutes);
  app.use('/api/reports', reportRoutes);
  app.use('/api/sync', syncRoutes);
  app.use('/api/assistant', assistantRoutes);
  app.use('/api/v1/organizations', organizationRoutes);
  app.use('/api/v1/investors', investorRoutes);

  app.use((req, res) => {
    res.status(404).json({
      success: false,
      error: `Route not found: ${req.method} ${req.path}`,
    });
  });

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      const message =
        err.code === 'LIMIT_FILE_SIZE'
          ? 'Uploaded file exceeds maximum allowed size (15 MB).'
          : err.message;
      res.status(status).json({ success: false, error: message });
      return;
    }
    if (
      err.message.includes('Unsupported attachment') ||
      err.message.includes('Invalid file extension') ||
      err.message.includes('Unsupported workbook format') ||
      err.message.includes('Macro-enabled') ||
      err.message.includes('Invalid .xlsx') ||
      err.message.includes('Invalid .xls') ||
      err.message.includes('Invalid .csv') ||
      err.message.includes('Malformed workbook') ||
      err.message.includes('Uploaded workbook')
    ) {
      res.status(400).json({ success: false, error: err.message });
      return;
    }
    if (err instanceof HttpError) {
      res.status(err.status).json({ success: false, error: err.message });
      return;
    }
    if (isConcurrencyConflictError(err)) {
      res.status(409).json({
        success: false,
        error: 'Resource unavailable due to concurrent allocation or stock update. Please retry.',
      });
      return;
    }
    const errCode = (err as { code?: string }).code;
    if (
      (err instanceof Prisma.PrismaClientKnownRequestError && (err.code === 'P2021' || err.code === 'P2022')) ||
      errCode === 'P2021' ||
      errCode === 'P2022' ||
      errCode === '42P01' ||
      errCode === '42703' ||
      err.message.includes('does not exist in the current database')
    ) {
      console.error('[BillX API] Database schema mismatch:', err.message);
      res.status(500).json({
        success: false,
        error:
          "Database schema is out of date (missing recent migrations). Restart 'npm run db:local' (or run 'npx prisma migrate deploy') and re-run 'npm run prisma:seed'.",
      });
      return;
    }
    const status = err.message.includes('CORS') ? 403 : 500;
    res.status(status).json({
      success: false,
      error: err.message || 'Internal server error',
    });
  });

  return app;
}
