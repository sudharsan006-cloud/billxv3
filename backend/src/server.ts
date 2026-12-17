import { createApp } from './app';
import { env } from './config/env';
import { prisma } from './config/prisma';

async function bootstrap() {
  await prisma.$connect();
  try {
    await prisma.$queryRawUnsafe('SELECT "assetType" FROM "Equipment" LIMIT 1');
    await prisma.$queryRawUnsafe('SELECT "id" FROM "SparePartLedger" LIMIT 1');
  } catch (err) {
    console.error(
      '[BillX V3] WARNING: Database schema is missing recent migrations (0004_unified_company_inventory). ' +
        "Restart 'npm run db:local' (or run 'npx prisma migrate deploy') and 'npm run prisma:seed'.",
      (err as Error).message
    );
  }
  const app = createApp();
  app.listen(env.PORT, () => {
    console.log(`BillX V3 API running on http://localhost:${env.PORT} (${env.NODE_ENV})`);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start BillX V3 server:', err);
  process.exit(1);
});
