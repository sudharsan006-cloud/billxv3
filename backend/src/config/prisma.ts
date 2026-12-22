import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
  sigtermRegistered?: boolean;
};

const runtimeDatabaseUrl = process.env.DATABASE_URL_POOLED || process.env.DATABASE_URL;

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    ...(runtimeDatabaseUrl ? { datasources: { db: { url: runtimeDatabaseUrl } } } : {}),
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

// Always reuse a single PrismaClient per warm runtime instance (including Fluid Compute / serverless)
globalForPrisma.prisma = prisma;

if (!globalForPrisma.sigtermRegistered && process.env.NODE_ENV !== 'test') {
  globalForPrisma.sigtermRegistered = true;
  process.once('SIGTERM', () => {
    void prisma.$disconnect().catch(() => {});
  });
}
