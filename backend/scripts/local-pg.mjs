import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BACKEND_ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.resolve(
  process.env.LOCAL_PG_DATA || path.join(BACKEND_ROOT, '.local-pgdata')
);
const MIGRATIONS_DIR = path.join(BACKEND_ROOT, 'prisma', 'migrations');
const HOST = process.env.LOCAL_PG_HOST || '127.0.0.1';
const PORT = Number(process.env.LOCAL_PG_PORT || 5433);

process.on('uncaughtException', (err) => {
  if (err && (err.code === 'ECONNRESET' || err.code === 'EPIPE')) {
    return;
  }
  console.error('[BillX Local DB] Uncaught error:', err);
});

async function applyMigrations(db) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS _billx_local_migrations (
      name TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const appliedRes = await db.query('SELECT name FROM _billx_local_migrations');
  const applied = new Set(appliedRes.rows.map((r) => r.name));

  // If DB was initialized before _billx_local_migrations existed, inspect core table presence cleanly
  const userTbl = await db.query(`SELECT to_regclass('public."User"') AS tbl`);
  const workerTbl = await db.query(`SELECT to_regclass('public."Worker"') AS tbl`);
  const mediaTbl = await db.query(`SELECT to_regclass('public."MediaAttachment"') AS tbl`);

  const dirs = fs
    .readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  for (const dir of dirs) {
    if (applied.has(dir)) continue;

    if (dir === '0001_init' && userTbl.rows[0]?.tbl) {
      await db.query('INSERT INTO _billx_local_migrations (name) VALUES ($1) ON CONFLICT DO NOTHING', [dir]);
      continue;
    }
    if (dir === '0002_company_pool_and_allocations' && workerTbl.rows[0]?.tbl) {
      await db.query('INSERT INTO _billx_local_migrations (name) VALUES ($1) ON CONFLICT DO NOTHING', [dir]);
      continue;
    }
    if (dir === '0003_dsr_media_and_measurement_evidence' && mediaTbl.rows[0]?.tbl) {
      // Fall through only if tables exist; verify below via col check
      const colCheck = await db.query(
        `SELECT column_name FROM information_schema.columns WHERE table_name = 'MediaAttachment' AND column_name = 'thumbnailPath'`
      );
      if (colCheck.rows.length > 0) {
        await db.query('INSERT INTO _billx_local_migrations (name) VALUES ($1) ON CONFLICT DO NOTHING', [dir]);
        continue;
      }
    }
    // Preserve compatibility for existing local DBs created prior to migration renumbering in main merge
    if (
      (dir === '0006_inventory_enhancement' && applied.has('0004_inventory_enhancement')) ||
      (dir === '0007_project_contact_fields' && applied.has('0005_project_contact_fields')) ||
      (dir === '0008_inventory_and_global_masters' && applied.has('0006_inventory_and_global_masters'))
    ) {
      await db.query('INSERT INTO _billx_local_migrations (name) VALUES ($1) ON CONFLICT DO NOTHING', [dir]);
      continue;
    }

    const sqlPath = path.join(MIGRATIONS_DIR, dir, 'migration.sql');
    if (!fs.existsSync(sqlPath)) continue;

    console.log(`[BillX Local DB] Applying migration ${dir}...`);
    const sql = fs.readFileSync(sqlPath, 'utf8');
    await db.exec(sql);
    await db.query('INSERT INTO _billx_local_migrations (name) VALUES ($1) ON CONFLICT DO NOTHING', [dir]);
  }
}

async function main() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const db = new PGlite(DATA_DIR);
  await db.waitReady;
  await applyMigrations(db);
  await db.exec('CHECKPOINT');

  const server = new PGLiteSocketServer({
    db,
    host: HOST,
    port: PORT,
    connectionQueueTimeout: 5000,
  });

  server.addEventListener('error', (evt) => {
    const detail = evt?.detail;
    if (detail?.code === 'ECONNRESET' || detail?.code === 'EPIPE') return;
    console.error('[BillX Local DB] Socket error:', detail || evt);
  });

  await server.start();
  console.log(`[BillX Local DB] PostgreSQL socket ready on ${HOST}:${PORT}`);
  console.log(`[BillX Local DB] Data directory: ${DATA_DIR}`);

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      await server.stop();
      await db.exec('CHECKPOINT');
      await db.close();
    } catch {
      // Ignore errors during teardown
    }
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('SIGHUP', shutdown);
}

main().catch((err) => {
  console.error('[BillX Local DB] Failed to start:', err);
  process.exit(1);
});
