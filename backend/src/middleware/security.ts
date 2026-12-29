import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';

export const helmetMiddleware = helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', 'blob:'],
      mediaSrc: ["'self'", 'blob:'],
    },
  },
  crossOriginResourcePolicy: { policy: 'cross-origin' },
});

export function isAllowedCorsOrigin(origin: string | undefined, requestHost: string | undefined): boolean {
  // Allow non-browser / same-origin requests without Origin header (curl, health checks, tests)
  if (!origin) return true;
  if (env.corsOriginList.includes(origin)) return true;
  if (requestHost) {
    try {
      const originUrl = new URL(origin);
      if (originUrl.host.toLowerCase() === requestHost.toLowerCase()) {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}

export const corsMiddleware = cors((req, callback) => {
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string | undefined)?.split(',')[0]?.trim() || req.headers.host;
  if (isAllowedCorsOrigin(origin, host)) {
    callback(null, {
      origin: true,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'X-Requested-With'],
    });
    return;
  }
  callback(new Error(`Origin ${origin} not allowed by CORS`));
});

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.NODE_ENV === 'test' ? 1000 : 25,
  // Count only failed credential / token attempts so valid logins and token refreshes never self-lockout
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: 'Too many authentication attempts. Please try again in 15 minutes.',
  },
});

export const apiRateLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: env.NODE_ENV === 'test' ? 5000 : 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: 'Rate limit exceeded. Please slow down.',
  },
});

/**
 * Double-submit CSRF guard for cookie-authenticated endpoints (refresh / logout).
 * Requires matching X-CSRF-Token header vs csrf_token cookie when cookies are present.
 */
export function verifyCsrfDoubleSubmit(req: Request, res: Response, next: NextFunction): void {
  const csrfCookie = req.cookies?.billx_csrf;
  const csrfHeader = req.headers['x-csrf-token'];
  if (csrfCookie && (!csrfHeader || csrfHeader !== csrfCookie)) {
    res.status(403).json({ success: false, error: 'CSRF validation failed' });
    return;
  }
  next();
}
