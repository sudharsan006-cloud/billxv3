# BillX V3 — Complete Master Blueprint & Rebuild Specification

> **Purpose:** This single document is the exhaustive, source-verified engineering specification for **BillX V3** (Enterprise Construction Project Management, Unified Company Inventory, Fleet, Manpower, Bilingual Daily Site Reports, Digital Measurement Book, 4M Analytics, EVM, Offline PWA Sync & Running Account Billing Platform). It documents **every feature, database table, enum, migration, permission, API route, Zod schema, business formula, state machine, frontend screen, form field, hook, offline queue, i18n key, seed record, test invariant, and known quirk** directly from the codebase so an engineer or AI can rebuild BillX V3 cleanly from scratch without opening another file.
>
> **Snapshot Baseline:** Repository `billxv3` (including migrations `0001_init` through `0004_unified_company_inventory`; some tests also label post-`0004` features as **BillX V3.1**).  
> **Source Accuracy Note:** Whenever existing markdown docs (`README.md`, `docs/RBAC_MATRIX.md`, `docs/V2_TO_V3_MIGRATION.md`, etc.) disagree with the live source code, **the live code is authoritative** and the discrepancy is explicitly called out (and summarized in [Section 10](#10-known-quirks-bugs-caveats--doc-drift-checklist)).

---

## Table of Contents

1. [Executive Overview & Tech Stack](#1-executive-overview--tech-stack)
2. [Repository Layout, Environment, Local PGlite & Deployment](#2-repository-layout-environment-local-pglite--deployment)
3. [Security Architecture, Middleware Pipeline & RBAC Matrix](#3-security-architecture-middleware-pipeline--rbac-matrix)
4. [Database Schema (PostgreSQL + Prisma), Migrations & Seed Dataset](#4-database-schema-postgresql--prisma-migrations--seed-dataset)
5. [Core Business Engines, Formulas & State Machines](#5-core-business-engines-formulas--state-machines)
6. [Complete REST API Reference (All 15 Modules)](#6-complete-rest-api-reference-all-15-modules)
7. [End-to-End Business Process Workflows](#7-end-to-end-business-process-workflows)
8. [Frontend Application Blueprint (Every Route, Hook, Component & Page)](#8-frontend-application-blueprint-every-route-hook-component--page)
9. [Testing Strategy, Acceptance-Test Matrix & Asset Inventory](#9-testing-strategy-acceptance-test-matrix--asset-inventory)
10. [Known Quirks, Bugs, Caveats & Doc Drift Checklist](#10-known-quirks-bugs-caveats--doc-drift-checklist)
11. [From-Scratch Rebuild Execution Checklist](#11-from-scratch-rebuild-execution-checklist)

---

## 1. Executive Overview & Tech Stack

### 1.1 Product Capabilities

BillX V3 is a **multi-project, role-scoped, bilingual (English + Tamil), mobile-first, offline-capable PWA** designed for Indian civil infrastructure and building contractors (roads, buildings, bridges, culverts/drainage, irrigation canals, water supply, and custom projects).

Core functional pillars:
1. **Identity, Multi-Org & Dynamic RBAC** — 6 roles (`ADMIN`, `STOREKEEPER`, `PROJECT_MANAGER`, `SITE_ENGINEER`, `FINANCIER`, `INVESTOR`), 44 fine-grained permissions with runtime database overrides (`RolePermission`), project-scoped access enforcement, Storekeeper financial redaction, and security audit logging (`SUCCESS`, `DENIED`, `FAILURE`).
2. **Project Portfolio & Billing Rules** — Multi-project workspace with `contractValue`, `plannedProfit`, computed `plannedBudget`, main/subcontracts, investor tracking, and configurable tax/deduction rules (`INTRA_STATE` SGST+CGST vs `INTER_STATE` IGST, retention base `BASIC`/`GROSS`, TDS, Labour Cess, escalation toggle, mobilization advance recovery).
3. **Standardized IS 1200 BOQ & Versioning** — Downloadable 3-sheet Excel templates per civil type, 26-item bilingual CPWD/MoRTH catalog, 24 default BOQ sections, interactive Excel column mapping wizard, strict non-guessing parser flagging ambiguities/duplicates/math mismatches, in-app manual BOQ editor, immutable baseline locking, and auto-generated monthly `BoqSchedule` plans.
4. **Bilingual Daily Site Reports (DSR) & Permanent Evidence Archive** — Quick-tap English/Tamil phrases, continuous Web Speech API voice dictation (`en-IN`, `ta-IN`, mixed), independent `MediaRecorder` voice notes, client-side compressed/thumbnailed/GPS-tagged photos with SHA-256 archival checksums, draft/reopen/submit/approve lifecycle, duplicate-date conflict protection, partial-upload retry, and a filterable/zoomable Historical Photo Gallery.
5. **Digital Measurement Book (MB)** — Chainage (`from` → `to`, `side`), RFI number, `Nos × L × B × D` auto-calculation, supporting site photo evidence linkage (visual reference only), `DRAFT → VERIFIED → BILLED` lifecycle, and offline queueing.
6. **Running Account (RA) Billing** — Cumulative billing engine (`Upto Previous`, `This Bill`, `Upto Date`, `Balance`), non-BOQ/extra items, escalation, GST, retention, TDS, Labour Cess, advance recovery, other deductions, multi-stage approvals (`BILLABLE → SUBMITTED → APPROVED → PARTIALLY_PAID/PAID` or `REJECTED`), partial/full payment recording, comment trail, and Excel/PDF exports plus blank abstract template download.
7. **Unified Company Pool & Project Inventory Ledger** — Central company-owned materials (`projectId: null`), central warehouses & site store locations, fleet/machinery register, worker pool, company-wide maintenance & spare parts; atomic project allocations, bulk CSV allocations, Pool↔Project↔Project transfers, site receipts (with transit discrepancy detection), issues, returns, waste, physical count reconciliation, immutable ledger reversals (compensating `REVERSAL` entries with negative-balance protection), material requisitions, vendors, POs, and quality-checked GRNs (`ACCEPTED`/`PARTIAL`/`REJECTED`).
8. **Fleet, Machinery & Maintenance** — Centrally owned equipment allocated to projects with strict double-booking prevention (inclusive date overlap checks), `ACTIVE`/`MAINTENANCE`/`BROKEN`/`IDLE`/`RETIRED` status lifecycle with auto-release of active assignments, daily utilization/idle/downtime/fuel/trip logs, preventive maintenance alerts (25-hour window), 30-day insurance expiry warnings, and spare-parts ledger consumption.
9. **Manpower & Direct Site Expenses** — Trade roles (bilingual, auto-seeded on project creation), headcount/hours/overtime attendance with 1.5× OT wage calculation, direct expenses across 8 categories, vendor pending dues, and budget overrun tracking.
10. **4M Analytics, Earned Value Management (EVM) & Executive Exports** — Live Material/Manpower/Machine/Method rollups, PV/EV/AC/SV/CV/SPI/CPI/EAC/ETC/VAC, monthly S-Curve (`PV`, `EV`, `AC`, `Cash Paid`), explicit data lineage panel, and CSV/XLSX/PDF executive summary exports.
11. **Offline-First PWA & Conflict-Aware Sync** — `vite-plugin-pwa` service worker, Dexie IndexedDB queue (`billx_v3_offline`), bootstrap pull snapshot, sequential idempotent batch push (max 100 mutations), and `DSR` timestamp-based conflict resolution (`CLIENT_WINS` / `SERVER_WINS`).
12. **V2 → V3 Legacy Migration** — Non-destructive MariaDB SQL dump ETL with deterministic SHA-256 UUIDs, V2 expense-to-unified-inventory conversion (exact cost parity), dry-run mode, and batch rollback CLI.

### 1.2 System Architecture

```mermaid
flowchart LR
  subgraph Client["Frontend (React 19 PWA + Vite 6 + Tailwind v4)"]
    UI["12 Pages + AppShell + i18n (en/ta)"]
    AX["Axios Client\nBearer JWT + X-CSRF-Token + Refresh"]
    IDB["Dexie IndexedDB\n(billx_v3_offline)"]
    MEDIA["Web Speech API\nMediaRecorder + Canvas Resize"]
    UI --> AX
    UI --> IDB
    UI --> MEDIA
  end

  subgraph Server["Backend (Node.js 22 + Express 4.21 + TypeScript)"]
    MW["Helmet -> CORS -> Cookies -> JSON(15MB)\n-> RateLimit -> Auth -> RBAC -> Scope -> Zod"]
    MOD["15 REST Modules\n/api/{auth,audit,projects,boq,site-reports,\nmeasurements,billing,inventory,pool,fleet,\nmanpower,expenses,analytics,reports,sync}"]
    ENG["Pure Engines\nboqParser | billingCalculator | inventoryLedger\nfleetMetrics | analyticsEngine | v2MigrationEngine"]
    FS["Disk Uploads\nUPLOAD_DIR/site-reports/\n+ thumbnails/"]
    AX --> MW --> MOD --> ENG
    MOD --> FS
  end

  subgraph DB["PostgreSQL 16 (Docker) or PGlite (Local Dev :5433)"]
    PG["Prisma ORM 6.6\n50 Models, 29 Enums\nSerializable + FOR UPDATE Locks"]
  end

  MOD --> PG
```

### 1.3 Verified Technology Stack & Exact Dependency Versions

#### Backend (`backend/package.json` — `name: "billx-v3-backend"`, `version: "3.0.0"`, CommonJS)
> **Doc discrepancy:** `README.md` describes the backend as **Express 5**, but the actual runtime dependency is `"express": "^4.21.2"` paired with `"@types/express": "^5.0.0"` and a custom Express 4 async patch (`src/config/expressAsyncPatch.ts`).

| Category | Package | Version | Purpose |
| --- | --- | --- | --- |
| Runtime | `express` | `^4.21.2` | HTTP framework (patched for async rejections) |
| ORM | `@prisma/client` / `prisma` | `^6.6.0` | PostgreSQL ORM, migrations, Serializable tx |
| Validation | `zod` | `^3.24.2` | Request (`params`/`query`/`body`) & env validation |
| Auth / Crypto | `bcryptjs`, `jsonwebtoken`, `cookie-parser` | `^2.4.3`, `^9.0.2`, `^1.4.7` | Password hashing (12 rounds), 30m JWT, cookies |
| Security | `helmet`, `cors`, `express-rate-limit` | `^8.1.0`, `^2.8.5`, `^7.5.0` | CSP/headers, CORS allowlist, rate limiting |
| Uploads / IDs | `multer`, `uuid`, `dotenv` | `^2.0.0`, `^11.1.0`, `^16.4.7` | Multipart uploads (disk & memory), UUID v4, env |
| Docs / Excel | `exceljs`, `xlsx`, `pdfkit` | `^4.4.0`, `^0.18.5`, `^0.16.0` | Excel generation, BOQ Excel parsing, PDF export |
| Local DB (dev) | `@electric-sql/pglite`, `@electric-sql/pglite-socket` | `^0.6.3`, `^0.3.4` | Embedded PostgreSQL server on `127.0.0.1:5433` |
| Testing / Build | `vitest`, `supertest`, `tsx`, `typescript` | `^3.0.9`, `^7.0.0`, `^4.19.3`, `^5.8.2` | Tests, HTTP tests, TS runner, compiler |
| Types | `@types/express` (`^5.0.0`), `@types/node` (`^22.13.10`), `@types/bcryptjs` (`^2.4.6`), `@types/cookie-parser` (`^1.4.8`), `@types/cors` (`^2.8.17`), `@types/jsonwebtoken` (`^9.0.9`), `@types/multer` (`^1.4.12`), `@types/pdfkit` (`^0.13.8`), `@types/supertest` (`^6.0.2`), `@types/uuid` (`^10.0.0`) | — | TypeScript definitions |

#### Frontend (`frontend/package.json` — `name: "billx-v3-frontend"`, `version: "3.0.0"`, ESM `"type": "module"`)
> **Packaging quirk:** `react-i18next` is declared under `devDependencies` rather than `dependencies` (works under Vite bundling, worth moving to `dependencies` on rebuild).

| Category | Package | Version | Purpose |
| --- | --- | --- | --- |
| UI / Routing | `react`, `react-dom`, `react-router-dom` | `^19.1.0`, `^19.1.0`, `^7.5.0` | SPA framework & routing |
| Styling / Icons | `tailwindcss`, `@tailwindcss/vite`, `lucide-react` | `^4.1.3`, `^4.1.3`, `^0.487.0` | Tailwind CSS v4 (zero `tailwind.config.js`), icons |
| HTTP / Offline | `axios`, `dexie` | `^1.8.4`, `^4.0.11` | REST client & IndexedDB wrapper |
| Charts / i18n | `recharts`, `i18next`, `react-i18next` | `^2.15.2`, `^25.0.0`, `^15.5.0` | S-Curve & 4M BarCharts, English/Tamil i18n |
| Build / PWA | `vite`, `@vitejs/plugin-react`, `vite-plugin-pwa`, `typescript` | `^6.2.5`, `^4.3.4`, `^0.21.2`, `^5.8.2` | Bundler, SW/manifest (`autoUpdate`), TS |
| Testing / A11y | `vitest`, `jsdom`, `@testing-library/react`, `@testing-library/jest-dom`, `axe-core` | `^3.0.9`, `^26.1.0`, `^16.3.0`, `^6.6.3`, `^4.10.3` | Unit/UI/WCAG accessibility tests |

---

## 2. Repository Layout, Environment, Local PGlite & Deployment

### 2.1 Directory Tree

```text
billxv3/
├── .github/workflows/ci.yml              # CI pipeline (Node 22, backend + frontend verify)
├── .gitignore
├── docker-compose.yml                    # postgres:16-alpine + backend + frontend (nginx)
├── README.md
├── billxv2 document.pdf                  # Legacy V2 reference PDF (6.8 MB)
├── testflowafterinventoryupdate.pdf      # Post-inventory-update QA flow PDF (2.3 MB)
├── docs/
│   ├── BILLX_V3_MASTER_BLUEPRINT.md      # THIS document
│   ├── BILLX_V3_COMPLETE_GUIDE_AND_TEST_PROCEDURE.md
│   ├── BILLX_V3_STEP_BY_STEP_DATA_ENTRY_WALKTHROUGH.md
│   ├── BillX_V3_Detailed_Documentation.docx
│   ├── billx_v3_workflow_diagram.jpg
│   ├── RBAC_MATRIX.md                    # Legacy (outdated — see Section 10)
│   └── V2_TO_V3_MIGRATION.md             # Legacy (outdated — see Section 10)
├── sample_data/                          # 8 QA/sample BOQ Excel workbooks
├── migration/
│   ├── migrate_v2_to_v3.ts               # CLI runner (--dry-run, optional SQL path)
│   ├── rollback_v2_migration.ts          # CLI rollback (<batchId>)
│   └── v2_legacy/                        # MariaDB SQL dumps + V2 Excel templates/test data
├── backend/
│   ├── Dockerfile
│   ├── package.json / tsconfig.json
│   ├── .env.example / .env.local.example
│   ├── scripts/
│   │   ├── ensure-prisma.mjs             # SHA-256 schema hash auto-regenerate
│   │   ├── local-pg.mjs                  # Embedded PGlite TCP server (127.0.0.1:5433)
│   │   └── setup-local.mjs               # Generates .env with 64-hex secrets + uploads/
│   ├── prisma/
│   │   ├── schema.prisma                 # 29 enums, 50 models (1,361 lines)
│   │   ├── seed.ts                       # Demo orgs/users/projects/BOQ/pool/fleet/worker
│   │   └── migrations/
│   │       ├── migration_lock.toml
│   │       ├── 0001_init/migration.sql
│   │       ├── 0002_company_pool_and_allocations/migration.sql
│   │       ├── 0003_dsr_media_and_measurement_evidence/migration.sql
│   │       └── 0004_unified_company_inventory/migration.sql
│   └── src/
│       ├── server.ts                     # DB connect + schema probe + listen
│       ├── app.ts                        # Express setup, mounts, 404, global error handler
│       ├── config/{dbLocks,env,expressAsyncPatch,prisma}.ts
│       ├── middleware/{audit,authenticate,projectScopeValidation,rbac,security,validate}.ts
│       ├── modules/
│       │   ├── analytics/{analytics.routes,analyticsEngine}.ts
│       │   ├── audit/audit.routes.ts
│       │   ├── auth/{auth.routes,permissions}.ts
│       │   ├── billing/{billing.routes,billingCalculator,billingExporter}.ts
│       │   ├── boq/{boq.routes,boqParser,boqTemplates,catalogData}.ts
│       │   ├── expenses/expenses.routes.ts
│       │   ├── fleet/{fleet.routes,fleetMetrics}.ts
│       │   ├── inventory/{inventory.routes,inventoryLedger}.ts
│       │   ├── manpower/manpower.routes.ts
│       │   ├── measurements/measurements.routes.ts
│       │   ├── migration/v2MigrationEngine.ts
│       │   ├── pool/{pool.routes,poolEquipment.routes,poolProcurement.routes}.ts
│       │   ├── projects/projects.routes.ts
│       │   ├── reports/reports.routes.ts
│       │   ├── site-reports/siteReports.routes.ts
│       │   └── sync/sync.routes.ts
│       └── tests/                        # 11 Vitest suites
└── frontend/
    ├── Dockerfile / vercel.json / index.html
    ├── package.json / tsconfig.json / vite.config.ts / vitest.config.ts
    ├── public/icon.svg
    └── src/
        ├── main.tsx / index.css / App.tsx / vite-env.d.ts
        ├── api/{client,errors}.ts
        ├── context/AuthContext.tsx
        ├── components/{AppShell,AuthenticatedMedia,ConfirmDialog,HistoryModal,StatusBadge}.tsx
        ├── offline/{db,syncService}.ts
        ├── i18n/{index.ts,en.json,ta.json}
        ├── features/
        │   ├── admin/AdminPage.tsx
        │   ├── analytics/AnalyticsPage.tsx
        │   ├── auth/LoginPage.tsx
        │   ├── billing/BillingPage.tsx
        │   ├── boq/BoqPage.tsx
        │   ├── fleet/FleetPage.tsx
        │   ├── inventory/InventoryPage.tsx
        │   ├── manpower/ManpowerPage.tsx
        │   ├── measurements/MeasurementsPage.tsx
        │   ├── pool/{CompanyPoolPage,PoolSubPanels}.tsx
        │   ├── projects/ProjectsPage.tsx
        │   └── site-reports/{SiteReportsPage,imageUtils,useSpeechDictation,useVoiceNoteRecorder}.ts[x]
        └── tests/                        # setup.ts + 7 Vitest/a11y suites
```

### 2.2 Environment Variables (`backend/src/config/env.ts`)

Loading behavior: if `.env.local` exists in `process.cwd()`, **only `.env.local` is loaded** (does not merge with `.env`); otherwise `dotenv.config()` loads `.env`.

| Variable | Zod Rule | Default (non-prod) | Notes |
| --- | --- | --- | --- |
| `NODE_ENV` | `enum(['development','test','production'])` | `'development'` | Controls secret length, rate limits, cookie `secure`, Prisma logs |
| `PORT` | `coerce.number().int().positive()` | `5000` | HTTP listen port |
| `DATABASE_URL` | `string()` | `postgresql://billx:billx_dev_password@localhost:5432/billx_v3?schema=public` | Local PGlite uses port `5433` with `pgbouncer=true&connection_limit=1` |
| `JWT_SECRET` | prod: `min(32)`; dev: `min(16)` | `'dev_only_jwt_secret_change_me_32chars'` | HS256 access token signing |
| `JWT_REFRESH_SECRET` | prod: `min(32)`; dev: `min(16)` | `'dev_only_refresh_secret_change_me_32'` | Validated at startup (refresh tokens actually use opaque random bytes + SHA-256 DB hash) |
| `CORS_ORIGINS` | `string()` (comma-separated) | `'http://localhost:5173,http://localhost:3000'` | Exposed as `env.corsOriginList` |
| `UPLOAD_DIR` | `string()` | `'./uploads'` | DSR attachments stored at `<UPLOAD_DIR>/site-reports/` and `thumbnails/` |
| `ALLOW_PROD_SEED` | read directly in `seed.ts` | unset | Must be `'true'` to run `prisma/seed.ts` when `NODE_ENV=production` |
| `STT_API_URL` | read directly in `siteReports.routes.ts` | unset | Only reported as boolean `serverSttConfigured` in `GET /stt-status` |
| `LOCAL_PG_DATA` / `LOCAL_PG_HOST` / `LOCAL_PG_PORT` | read in `local-pg.mjs` | `backend/.local-pgdata`, `127.0.0.1`, `5433` | Embedded PGlite overrides |
| `VITE_API_URL` | read in `frontend/src/api/client.ts` | localhost: `http://localhost:5000/api`; non-localhost: `https://billx-v3-backend.onrender.com/api` | Frontend API base URL |

**Templates:**
- `backend/.env.example`: Postgres port `5432`, placeholder secrets, `CORS_ORIGINS=http://localhost:5173,http://localhost:3000`, `UPLOAD_DIR=./uploads`.
- `backend/.env.local.example`: PGlite `postgresql://postgres:postgres@127.0.0.1:5433/postgres?schema=public&pgbouncer=true&connection_limit=1`, local dev secrets.

### 2.3 Backend Scripts & Automation (`backend/scripts/*` & `package.json`)

| Script | Command | Behavior |
| --- | --- | --- |
| `predev` / `preprisma:seed` | `node scripts/ensure-prisma.mjs` | SHA-256 hashes `prisma/schema.prisma`; stores in `node_modules/.prisma/client/.billx-schema-hash`. If `index.d.ts` missing or hash changed (and `mtimeMs` guard doesn't shortcut), runs `prisma generate`. |
| `dev` | `tsx watch src/server.ts` | Hot-reloading dev API server |
| `build` / `start` / `typecheck` | `tsc` / `node dist/server.js` / `tsc --noEmit` | Compile (`ES2022`/`CommonJS`, `strict: true`, excludes `src/tests`), run, typecheck |
| `prisma:generate` / `prisma:migrate` / `prisma:deploy` | `prisma generate` / `migrate dev` / `migrate deploy` | Standard Prisma CLI |
| `prisma:seed` | `tsx prisma/seed.ts` | Seeds catalog, orgs, users, projects, pool, locations, fleet, worker |
| `setup:local` | `node scripts/setup-local.mjs` | Creates `backend/.env` from `.env.local.example` (if absent) injecting two fresh 32-byte random hex secrets (`64` hex chars each); creates `backend/uploads/`. |
| `db:local` | `node scripts/local-pg.mjs` | Opens PGlite at `.local-pgdata`, creates `_billx_local_migrations` tracking table (NOT `_prisma_migrations`), applies sorted `prisma/migrations/*/migration.sql` (skipping `0001_init` if `"User"` exists, skipping `0003` if `"MediaAttachment"."thumbnailPath"` exists — no legacy guard for `0002`/`0004`), runs `CHECKPOINT`, starts `PGLiteSocketServer` on `127.0.0.1:5433` (`connectionQueueTimeout: 5000`), ignores `ECONNRESET`/`EPIPE`, cleanly checkpoints & closes on `SIGINT`/`SIGTERM`/`SIGHUP`. |
| `test` / `test:watch` | `vitest run` / `vitest` | Runs 11 backend suites |

Frontend scripts (`frontend/package.json`): `dev` (`vite`, port `5173`), `build` (`tsc -b && vite build`), `preview` (`vite preview`), `typecheck` (`tsc --noEmit`), `test` (`vitest run`).

### 2.4 Startup & Schema Readiness (`backend/src/server.ts`)
1. `await prisma.$connect()`.
2. Non-fatal readiness probe executing:
   - `SELECT "assetType" FROM "Equipment" LIMIT 1`
   - `SELECT "id" FROM "SparePartLedger" LIMIT 1`
   - On failure logs warning advising migration `0004_unified_company_inventory`.
3. Calls `createApp()` and listens on `env.PORT`. Exits `1` on bootstrap failure.

### 2.5 TypeScript, Vite, Vitest, Docker, Vercel & CI

- **`backend/tsconfig.json`**: `target: "ES2022"`, `module: "CommonJS"`, `moduleResolution: "node"`, `rootDir: "src"`, `outDir: "dist"`, `strict: true`, `esModuleInterop: true`, `skipLibCheck: true`, `forceConsistentCasingInFileNames: true`, `resolveJsonModule: true`, `sourceMap: true`. Excludes `node_modules`, `dist`, `src/tests`.
- **`frontend/tsconfig.json`**: `target: "ES2022"`, `lib: ["ES2022","DOM","DOM.Iterable"]`, `module: "ESNext"`, `moduleResolution: "bundler"`, `allowImportingTsExtensions: true`, `resolveJsonModule: true`, `isolatedModules: true`, `noEmit: true`, `jsx: "react-jsx"`, `strict: true`.
- **`frontend/vite.config.ts`**:
  - Plugins: `react()`, `tailwindcss()`, `VitePWA({ registerType: 'autoUpdate', includeAssets: ['icon.svg'], workbox: { globPatterns: ['**/*.{js,css,html,svg,png,woff2}'] } })`.
  - Web App Manifest: `name: 'BillX V3 — Construction PM'`, `short_name: 'BillX V3'`, `description: 'Bilingual mobile-first construction BOQ, inventory, site reports & RA billing platform'`, `theme_color: '#0F172A'`, `background_color: '#F8FAFC'`, `display: 'standalone'`, icon `/icon.svg` (`any maskable`).
  - `server: { port: 5173 }` (no Vite dev proxy; client talks straight to `http://localhost:5000/api`).
- **`frontend/vitest.config.ts`**: `environment: 'jsdom'`, `globals: true`, `setupFiles: ['./src/tests/setup.ts']`, `css: false`.
- **`frontend/vercel.json`**: SPA catch-all rewrite `/(.*) -> /index.html`.
- **`backend/Dockerfile`** (2-stage `node:22-alpine`): builder runs `npm ci`, `prisma generate`, `npm run build`; runtime runs `npm ci --omit=dev`, copies `.prisma`, `dist`, `prisma`, exposes `5000`, `CMD ["sh", "-c", "npx prisma migrate deploy && node dist/server.js"]`.
- **`frontend/Dockerfile`** (2-stage): builder `node:22-alpine` runs `npm ci && npm run build`; runtime `nginx:alpine` serves `/usr/share/nginx/html` on port `80` with `try_files $uri $uri/ /index.html;`.
- **`docker-compose.yml`**:
  - `postgres` (`postgres:16-alpine`, `billx_v3_postgres`): `${POSTGRES_PORT:-5432}:5432`, volume `billx_pg_data:/var/lib/postgresql/data`, healthcheck `pg_isready` every `5s` (timeout `5s`, retries `10`).
  - `backend` (`billx_v3_backend`): depends on `postgres: service_healthy`, port `5000:5000`, `NODE_ENV=production`, `DATABASE_URL` pointing to `postgres:5432`, `CORS_ORIGINS=http://localhost:5173,http://localhost:3000`. *(No persistent volume mounted for `/app/uploads` — add one in production!)*
  - `frontend` (`billx_v3_frontend`): depends on `backend`, port `3000:80`.
- **`.github/workflows/ci.yml`** (triggers: `push` / `pull_request` on `main`, `master`; Node 22):
  - `backend-verify`: `npm ci` → `npx prisma validate` → `npx prisma generate` → `npm run typecheck` → `npm test` → `npm run build` → `npm audit --audit-level=high --omit=dev || true`.
  - `frontend-verify`: `npm ci` → `npm run typecheck` → `npm test` → `npm run build` → `npm audit --audit-level=high --omit=dev || true`.
- **`.gitignore`**: ignores `.env*`, `node_modules/`, `dist/`, `*.tsbuildinfo`, `coverage/`, `playwright-report/`, `test-results/`, `backend/uploads/`, `backend/.local-pgdata/`, `pgdata/`, `*.log`, `*.tmp`, `.DS_Store`, `Thumbs.db`.

---

## 3. Security Architecture, Middleware Pipeline & RBAC Matrix

### 3.1 Express Async Patch (`backend/src/config/expressAsyncPatch.ts`)
Imported **first** in `app.ts`. Monkey-patches `require('express/lib/router/layer').prototype.handle_request` so Express 4 catches synchronous throws and rejected promises from async handlers (`fn.length <= 3`) and forwards them to `next(err)`.

### 3.2 Exact Global Middleware Pipeline (`backend/src/app.ts`)
1. `app.set('trust proxy', 1)`
2. `helmetMiddleware`: CSP `defaultSrc: ["'self'"]`, `imgSrc: ["'self'", 'data:', 'blob:']`, `mediaSrc: ["'self'", 'blob:']`; `crossOriginResourcePolicy: { policy: 'cross-origin' }`.
3. `corsMiddleware`: allows requests with no `Origin` header OR origins in `env.corsOriginList`; otherwise throws `Origin ${origin} not allowed by CORS` (mapped to `403`). `credentials: true`, methods `GET, POST, PUT, PATCH, DELETE, OPTIONS`, allowedHeaders `Content-Type, Authorization, X-CSRF-Token, X-Requested-With`.
4. `cookieParser()`
5. `express.json({ limit: '15mb' })`
6. `express.urlencoded({ extended: true })`
7. `app.use('/api', apiRateLimiter)` — 1 min window, max `5000` (`test`) / `300` (other), `standardHeaders: true`, `legacyHeaders: false`, `429` `'Rate limit exceeded. Please slow down.'`.
8. Health route: `GET /api/health` → `{ success: true, service: 'BillX V3 API', version: '3.0.0', timestamp }`.
9. Module mounts (15): `/api/auth`, `/api/audit`, `/api/projects`, `/api/boq`, `/api/site-reports`, `/api/measurements`, `/api/billing`, `/api/inventory`, `/api/pool`, `/api/fleet`, `/api/manpower`, `/api/expenses`, `/api/analytics`, `/api/reports`, `/api/sync`.
10. 404 handler: `404 { success: false, error: 'Route not found: ${method} ${path}' }`.
11. **Global Error Handler (exact precedence):**
    1. `multer.MulterError`: `LIMIT_FILE_SIZE` → `413 'Uploaded file exceeds maximum allowed size (15 MB).'`; other → `400 err.message`.
    2. `err.message` includes `'Unsupported attachment'` or `'Invalid file extension'` → `400 err.message`. *(Quirk: `'Unsupported thumbnail MIME type'` is not matched and falls through to `500`.)*
    3. `HttpError` → `err.status { success: false, error: err.message }`.
    4. `isConcurrencyConflictError` (`P2034`, `40001`, `40P01`) → `409 'Resource unavailable due to concurrent allocation or stock update. Please retry.'`.
    5. Prisma/PG schema mismatch (`P2021`, `P2022`, `42P01`, `42703`, or message includes `'does not exist in the current database'`) → `500 "Database schema is out of date (missing recent migrations). Restart 'npm run db:local' (or run 'npx prisma migrate deploy') and re-run 'npm run prisma:seed'."`.
    6. Fallback: `err.message.includes('CORS') ? 403 : 500`, `{ success: false, error: err.message || 'Internal server error' }`.

### 3.3 Auth Tokens, Cookies, Rate Limiter & CSRF (`security.ts`, `auth.routes.ts`, `authenticate.ts`)
- **`authRateLimiter`** (on `/api/auth/login` and `/api/auth/refresh`): 15 min window, max `1000` (`test`) / `25` (other), `429` `'Too many authentication attempts. Please try again in 15 minutes.'`.
- **Access Token (JWT)**: payload `{ sub: user.id, role: user.role, orgId: user.organizationId }`, secret `env.JWT_SECRET`, `expiresIn: '30m'`, sent in `Authorization: Bearer <token>`.
- **Refresh Token**: 40 random bytes hex (`80` chars), stored in `RefreshToken.tokenHash` as **SHA-256 hex digest**, expires in `7 days`. Rotated on every `/refresh` (old row marked `revokedAt: now`, new row inserted). Also accepted from `req.body.refreshToken`.
- **Cookies** (options: `path: '/api/auth'`, `sameSite: 'lax'`, `secure: env.NODE_ENV === 'production'`, `expires: +7d`):
  - `billx_refresh`: `httpOnly: true` (opaque refresh token)
  - `billx_csrf`: `httpOnly: false` (24 random bytes hex, also returned in login JSON as `csrfToken`)
- **`verifyCsrfDoubleSubmit`** (on `/refresh` and `/logout`): if `req.cookies?.billx_csrf` is present and `(!req.headers['x-csrf-token'] || header !== cookie)` → `403 { success: false, error: 'CSRF validation failed' }`. *(If cookie is absent, passes through.)*
- **`authenticate`**: verifies Bearer JWT, then **always queries `prisma.user`** (`id, email, name, role, organizationId, preferredLanguage, isActive`) so role changes/deactivations take effect immediately. Errors: `401 'Authentication required'`, `401 'Account inactive or not found'`, `401 'Invalid or expired access token'`.

### 3.4 Concurrency Locking & Validation Helpers (`dbLocks.ts`, `validate.ts`, `audit.ts`, `projectScopeValidation.ts`)
- **Database Locking (`dbLocks.ts`)**: Uses **PostgreSQL row-level `FOR UPDATE` locks inside `Serializable` transactions** (NOT advisory locks):
  - `runLockedTransaction(fn)`: `prisma.$transaction(fn, { isolationLevel: Serializable, maxWait: 5000, timeout: 10000 })`.
  - `lockRowForUpdate(tx, table, id)`: `LockableTable = 'Material' | 'Equipment' | 'Worker' | 'SparePart'`; runs `SELECT id FROM "${table}" WHERE id = $1 FOR UPDATE` via `$queryRawUnsafe`.
  - `HttpError(status, message)` and `isConcurrencyConflictError(err)` (`P2034`, `40001`, `40P01`).
- **Validation (`validate.ts`)**: `validate({ params?, query?, body? })` replaces request fields with Zod-parsed output; on `ZodError` returns `400 { success: false, error: 'Validation failed', details: [{ path, message }] }`.
- **Audit Helper (`audit.ts`)**: `recordAuditLog(input)` accepts optional `tx`, defaults `status` to `SUCCESS`, captures first IP from `x-forwarded-for` (fallback `req.socket?.remoteAddress`), slices `userAgent` to 290 chars, swallows write errors (`console.error`) so auditing never breaks requests. **No field redaction.**
- **Project Scope Helpers (`projectScopeValidation.ts`)**:
  - `validateBoqItemsInProject(projectId, boqItemIds, db)`: deduplicates trimmed non-empty IDs, confirms all exist in `projectId`, else returns `{ valid: false, error: 'One or more selected BOQ items do not belong to this project.' }`.
  - `isDifferentProjectRecord(recordProjectId, targetProjectId)`: `Boolean(recordProjectId && recordProjectId !== targetProjectId)`.
  - `sendClientSyncProjectConflict(res)`: `409 { success: false, error: 'Client sync identifier belongs to a different project.' }`.

### 3.5 Complete RBAC Permission Matrix (All 44 Permissions × 6 Roles)

Resolution order (`checkRolePermission` in `rbac.ts`):
1. Query `RolePermission` override table (`@@unique([role, permission])`). If present, return `override.allowed`.
2. Otherwise fall back to `DEFAULT_ROLE_PERMISSIONS[role]` (deny-by-default).

Denied permission check logs `AuditLog` (`action: 'PERMISSION_DENIED:<perm>'`, `resourceType: 'AUTHZ'`, `status: 'DENIED'`, `metadata: { path, method }`) and returns `403`.

| Permission Constant | Literal String | ADMIN | STOREKEEPER | PROJECT_MANAGER | SITE_ENGINEER | FINANCIER | INVESTOR |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: |
| `ADMIN_USERS_MANAGE` | `admin:users:manage` | ✓ | — | — | — | — | — |
| `ADMIN_ROLES_MANAGE` | `admin:roles:manage` | ✓ | — | — | — | — | — |
| `ADMIN_ORGS_MANAGE` | `admin:orgs:manage` | ✓ | — | — | — | — | — |
| `AUDIT_READ` | `audit:read` | ✓ | ✓* | ✓* | — | ✓* | — |
| `PROJECT_CREATE` | `project:create` | ✓ | — | — | — | — | — |
| `PROJECT_READ` | `project:read` | ✓ | ✓† | ✓ | ✓ | ✓ | ✓ |
| `PROJECT_UPDATE` | `project:update` | ✓ | — | ✓ | — | — | — |
| `PROJECT_MEMBERS_MANAGE` | `project:members:manage` | ✓ | — | ✓ | — | — | — |
| `BILLING_CONFIG_MANAGE` | `billing:config:manage` | ✓ | — | ✓ | — | ✓ | — |
| `BOQ_READ` | `boq:read` | ✓ | — | ✓ | ✓ | ✓ | ✓ |
| `BOQ_WRITE` | `boq:write` | ✓ | — | ✓ | — | — | — |
| `BOQ_LOCK_BASELINE` | `boq:baseline:lock` | ✓ | — | ✓ | — | — | — |
| `DSR_READ` | `dsr:read` | ✓ | — | ✓ | ✓ | — | — |
| `DSR_WRITE` | `dsr:write` | ✓ | — | ✓ | ✓ | — | — |
| `DSR_APPROVE` | `dsr:approve` | ✓ | — | ✓ | — | — | — |
| `MEASUREMENT_READ` | `measurement:read` | ✓ | — | ✓ | ✓ | — | — |
| `MEASUREMENT_WRITE` | `measurement:write` | ✓ | — | ✓ | ✓ | — | — |
| `MEASUREMENT_VERIFY` | `measurement:verify` | ✓ | — | ✓ | — | — | — |
| `RA_BILL_READ` | `rabill:read` | ✓ | — | ✓ | ✓ | ✓ | ✓ |
| `RA_BILL_CREATE` | `rabill:create` | ✓ | — | ✓ | — | — | — |
| `RA_BILL_SUBMIT` | `rabill:submit` | ✓ | — | ✓ | — | — | — |
| `RA_BILL_PM_APPROVE` | `rabill:pm:approve` | ✓ | — | ✓ | — | — | — |
| `RA_BILL_FINANCE_APPROVE` | `rabill:finance:approve` | ✓ | — | — | — | ✓ | — |
| `RA_BILL_COMMENT` | `rabill:comment` | ✓ | — | ✓ | — | ✓ | ✓ |
| `RA_BILL_PAYMENT` | `rabill:payment:record` | ✓ | — | — | — | ✓ | — |
| `POOL_READ` | `pool:read` | ✓ | ✓ | — | — | — | — |
| `POOL_MANAGE` | `pool:manage` | ✓ | ✓ | — | — | — | — |
| `POOL_ALLOCATE` | `pool:allocate` | ✓ | ✓ | — | — | — | — |
| `INVENTORY_READ` | `inventory:read` | ✓ | ✓ | ✓ | ✓ | — | — |
| `INVENTORY_REQUISITION_CREATE` | `inventory:requisition:create` | ✓ | ✓ | ✓ | ✓ | — | — |
| `INVENTORY_REQ_PO` | `inventory:req_po` | ✓ | ✓ | ✓ | — | — | — |
| `INVENTORY_GRN_ISSUE` | `inventory:grn_issue` | ✓ | ✓ | ✓ | ✓ | — | — |
| `INVENTORY_REVERSE` | `inventory:reverse` | ✓ | ✓ | — | — | — | — |
| `FLEET_READ` | `fleet:read` | ✓ | ✓ | ✓ | ✓ | — | — |
| `FLEET_MANAGE` | `fleet:manage` | ✓ | ✓ | — | — | — | — |
| `FLEET_LOG` | `fleet:log` | ✓ | ✓ | ✓ | ✓ | — | — |
| `MANPOWER_READ` | `manpower:read` | ✓ | ✓ | ✓ | ✓ | — | — |
| `MANPOWER_LOG` | `manpower:log` | ✓ | ✓ | ✓ | ✓ | — | — |
| `EXPENSE_READ` | `expense:read` | ✓ | — | ✓ | ✓ | ✓ | — |
| `EXPENSE_WRITE` | `expense:write` | ✓ | — | ✓ | — | ✓ | — |
| `ANALYTICS_4M_READ` | `analytics:4m:read` | ✓ | — | ✓ | ✓ | — | — |
| `ANALYTICS_EVM_READ` | `analytics:evm:read` | ✓ | — | ✓ | — | ✓ | ✓ |
| `REPORT_EXPORT` | `report:export` | ✓ | — | ✓ | — | ✓ | ✓ |
| `OFFLINE_SYNC` | `offline:sync` | ✓ | — | ✓ | ✓ | — | — |
| **Total Default Grants** | | **44** | **15** | **33** | **17** | **12** | **6** |

`*` Audit visibility is additionally filtered by `resourceType` for `STOREKEEPER` and `FINANCIER` and by `ProjectMember` for `PROJECT_MANAGER` (see Section 6.2).  
`†` `STOREKEEPER` sees redacted financials on `GET /api/projects` and `GET /api/projects/:projectId` (`clientName: null`, `contractValue/plannedProfit/plannedBudget/totalReceived/totalCertified/totalExpenses/budgetUsedPct: 0`, `billingConfig: null`, `contracts: []`).

### 3.6 Project Scope Rules (`userHasProjectAccess` & `requireProjectScope`)
- **`ADMIN`, `STOREKEEPER`, `FINANCIER`**: **global access** across all projects.
- **`PROJECT_MANAGER`, `SITE_ENGINEER`**: requires a `ProjectMember` row for `(projectId, userId)`.
- **`INVESTOR`**: requires either a `ProjectMember` row OR an `Investment` row where `investor.userId === userId` and `investment.projectId === projectId`.
- `requireProjectScope(paramKey = 'projectId')`: returns `401` (unauthenticated), `400` (missing param), `404` (`Project not found`), or logs `AuditLog(action: 'PROJECT_SCOPE_DENIED', status: 'DENIED')` and returns `403`.

---

## 4. Database Schema (PostgreSQL + Prisma), Migrations & Seed Dataset

**Conventions (`backend/prisma/schema.prisma`, 1,361 lines):**
- Zero `@map` / `@@map` — PostgreSQL identifiers match Prisma PascalCase/camelCase names exactly (quoted).
- Every model uses `id String @id @default(uuid())`.
- All foreign keys use `ON UPDATE CASCADE`. Only `onDelete` overrides are noted below (`[RESTRICT]` = Prisma default).
- Zero raw SQL `CHECK` constraints, partial indexes, triggers, views, or extensions exist in any migration.

### 4.1 All 29 Enums

| # | Enum | Values |
| --- | --- | --- |
| 1 | `OrgType` | `MAIN_CONTRACTOR`, `SUBCONTRACTOR`, `OWNER`, `CONSULTANT`, `VENDOR` |
| 2 | `UserRole` | `ADMIN`, `PROJECT_MANAGER`, `SITE_ENGINEER`, `STOREKEEPER`, `INVESTOR`, `FINANCIER` |
| 3 | `AuditStatus` | `SUCCESS`, `DENIED`, `FAILURE` |
| 4 | `ProjectType` | `ROADS`, `BUILDINGS`, `BRIDGES`, `CULVERTS_DRAINAGE`, `IRRIGATION_CANAL`, `WATER_SUPPLY`, `OTHER` |
| 5 | `ProjectStatus` | `PLANNED`, `ONGOING`, `ON_HOLD`, `COMPLETED`, `CANCELLED` |
| 6 | `ContractType` | `MAIN`, `SUBCONTRACT` |
| 7 | `ContractStatus` | `ACTIVE`, `COMPLETED`, `TERMINATED` |
| 8 | `TaxMode` | `INTRA_STATE`, `INTER_STATE` |
| 9 | `RetentionBase` | `BASIC`, `GROSS` |
| 10 | `ReturnType` | `PROFIT_SHARE`, `FIXED_RETURN`, `BILLING_BASED` |
| 11 | `InvestmentStatus` | `ACTIVE`, `PARTIALLY_REPAID`, `FULLY_REPAID` |
| 12 | `SchedulePeriodType` | `WEEKLY`, `MONTHLY`, `MILESTONE` |
| 13 | `ReportStatus` | `DRAFT`, `SUBMITTED`, `APPROVED` |
| 14 | `AttachmentType` | `PHOTO`, `VOICE_NOTE`, `DOCUMENT` |
| 15 | `PhotoCategory` | `GENERAL`, `EXCAVATION`, `FOUNDATION`, `REINFORCEMENT`, `CONCRETING`, `MASONRY`, `FINISHING`, `ROADWORK`, `QUALITY_CHECK`, `SAFETY`, `ISSUE_DELAY` |
| 16 | `MeasurementStatus` | `DRAFT`, `VERIFIED`, `BILLED` |
| 17 | `RaBillStage` | `BILLABLE`, `SUBMITTED`, `APPROVED`, `PAID`, `PARTIALLY_PAID`, `REJECTED` |
| 18 | `RaApprovalAction` | `SUBMIT`, `PM_APPROVE`, `INVESTOR_COMMENT`, `FINANCE_APPROVE`, `RECORD_PAYMENT`, `REJECT` |
| 19 | `RequisitionStatus` | `DRAFT`, `PENDING`, `APPROVED`, `ORDERED`, `REJECTED` |
| 20 | `PurchaseOrderStatus` | `DRAFT`, `ISSUED`, `PARTIAL_RECEIVED`, `COMPLETED`, `CANCELLED` |
| 21 | `QualityStatus` | `ACCEPTED`, `PARTIAL`, `REJECTED` |
| 22 | `StockMovementType` | `OPENING`, `GRN_RECEIPT`, `ALLOCATE`, `SITE_RECEIPT`, `SITE_ISSUE`, `RETURN`, `TRANSFER`, `WASTE`, `RECONCILIATION_ADJ`, `REVERSAL` |
| 23 | `LocationType` | `CENTRAL_WAREHOUSE`, `PROJECT_SITE` |
| 24 | `SparePartMovementType` | `OPENING`, `RECEIPT`, `ISSUE`, `ADJUSTMENT`, `REVERSAL` |
| 25 | `OwnershipType` | `OWNED`, `RENTED` |
| 26 | `EquipmentStatus` | `ACTIVE`, `MAINTENANCE`, `BROKEN`, `IDLE`, `RETIRED` |
| 27 | `MaintenanceType` | `PREVENTIVE`, `BREAKDOWN`, `REPAIR` |
| 28 | `ExpenseType` | `MATERIAL`, `MANPOWER`, `MACHINERY`, `MOVEMENT`, `LAB_TESTING`, `CAMP_OVERHEAD`, `SUBCONTRACT`, `MISC` |
| 29 | `PaymentStatus` | `PENDING`, `PAID`, `PARTIAL` |

### 4.2 All 50 Models (Exact Columns, Types, Defaults, FKs & Indexes)

#### A. Identity, RBAC & Audit (5 models)
1. **`Organization`**: `id` uuid PK; `name` VarChar(200); `orgType` OrgType; `panNumber` VarChar(20)?; `gstNumber` VarChar(20)?; `address` String?; `contactPerson` VarChar(150)?; `contactPhone` VarChar(20)?; `contactEmail` VarChar(150)?; `isActive` Boolean `@default(true)`; `createdAt`; `updatedAt`.
2. **`User`**: `id` uuid PK; `organizationId` FK `Organization` `[RESTRICT]`; `name` VarChar(120); `email` VarChar(160) `@unique`; `passwordHash` String; `role` UserRole; `preferredLanguage` VarChar(5) `@default("en")`; `isActive` Boolean `@default(true)`; `lastLoginAt` DateTime?; `createdAt`; `updatedAt`. Index: `[organizationId]`.
3. **`RolePermission`**: `id` uuid PK; `role` UserRole; `permission` VarChar(100); `allowed` Boolean `@default(true)`; `updatedAt`. Unique: `[role, permission]`.
4. **`RefreshToken`**: `id` uuid PK; `userId` FK `User` `Cascade`; `tokenHash` String `@unique`; `expiresAt` DateTime; `revokedAt` DateTime?; `createdAt`. Index: `[userId]`.
5. **`AuditLog`**: `id` uuid PK; `actorId`? FK `User` `SetNull`; `actorRole` UserRole?; `action` VarChar(100); `resourceType` VarChar(80); `resourceId` VarChar(100)?; `projectId`? FK `Project` `SetNull`; `status` AuditStatus `@default(SUCCESS)`; `ipAddress` VarChar(64)?; `userAgent` VarChar(300)?; `beforeState` Json?; `afterState` Json?; `metadata` Json?; `createdAt`. Indexes: `[projectId, createdAt]`, `[actorId, createdAt]`, `[action]`.

#### B. Projects, Members, Billing Config, Contracts & Investors (6 models)
6. **`Project`**: `id` uuid PK; `code` VarChar(60) `@unique`; `name` VarChar(300); `projectType` ProjectType `@default(ROADS)`; `location` VarChar(200)?; `clientName` VarChar(200)?; `workOrderNumber` VarChar(100)?; `workOrderDate` Date?; `contractValue` Decimal(18,2) `@default(0)`; `plannedProfit` Decimal(18,2) `@default(0)`; `plannedBudget` Decimal(18,2) `@default(0)`; `startDate` Date?; `endDate` Date?; `status` ProjectStatus `@default(PLANNED)`; `description` String?; `createdById`? FK `User` `SetNull`; `migrationBatchId` String? *(no FK)*; `createdAt`; `updatedAt`.
7. **`ProjectBillingConfig`**: `id` uuid PK; `projectId` `@unique` FK `Project` `Cascade`; `taxMode` TaxMode `@default(INTRA_STATE)`; `sgstPct` Decimal(5,2) `@default(9)`; `cgstPct` Decimal(5,2) `@default(9)`; `igstPct` Decimal(5,2) `@default(18)`; `retentionPct` Decimal(5,2) `@default(5)`; `retentionBase` RetentionBase `@default(GROSS)`; `tdsPct` Decimal(5,2) `@default(2)`; `labourCessPct` Decimal(5,2) `@default(1)`; `escalationEnabled` Boolean `@default(false)`; `advanceRecoveryPct` Decimal(5,2) `@default(0)`; `updatedAt`.
8. **`ProjectMember`**: `id` uuid PK; `projectId` FK `Project` `Cascade`; `userId` FK `User` `Cascade`; `roleInProject` UserRole?; `assignedAt` `@default(now())`. Unique: `[projectId, userId]`. Index: `[userId]`.
9. **`ProjectContract`**: `id` uuid PK; `projectId` FK `Project` `Cascade`; `organizationId` FK `Organization` `[RESTRICT]`; `contractType` ContractType; `contractNumber` VarChar(100)?; `contractValue` Decimal(18,2) `@default(0)`; `scopeDescription` String?; `startDate` Date?; `endDate` Date?; `status` ContractStatus `@default(ACTIVE)`; `parentContractId`? self-FK `ProjectContract` `SetNull`; `createdAt`. Index: `[projectId, organizationId]`.
10. **`Investor`**: `id` uuid PK; `name` VarChar(200); `investorType` VarChar(30) `@default("INDIVIDUAL")`; `contactPhone` VarChar(20)?; `contactEmail` VarChar(150)?; `panNumber` VarChar(20)?; `userId`? FK `User` `SetNull`; `createdAt`.
11. **`Investment`**: `id` uuid PK; `projectId` FK `Project` `Cascade`; `investorId` FK `Investor` `[RESTRICT]`; `amount` Decimal(18,2); `investmentDate` Date; `returnType` ReturnType `@default(FIXED_RETURN)`; `expectedReturn` Decimal(18,2) `@default(0)`; `returnPct` Decimal(6,2) `@default(0)`; `repaidAmount` Decimal(18,2) `@default(0)`; `repaymentDate` Date?; `status` InvestmentStatus `@default(ACTIVE)`; `notes` String?; `createdAt`. Index: `[projectId]`.

#### C. Normalized BOQ, Catalog & Schedules (6 models)
12. **`StandardWorkCatalog`**: `id` uuid PK; `projectType` ProjectType; `sectionName` VarChar(120); `dsrCode` VarChar(40); `description` String; `descriptionTa` String?; `unit` VarChar(20); `defaultRate` Decimal(15,2) `@default(0)`; `isSystem` Boolean `@default(true)`. Unique: `[projectType, dsrCode]`. Index: `[projectType, sectionName]`.
13. **`BoqVersion`**: `id` uuid PK; `projectId` FK `Project` `Cascade`; `versionNumber` Int; `label` VarChar(100); `isBaseline` Boolean `@default(false)`; `isActive` Boolean `@default(true)`; `sourceFileName` VarChar(300)?; `createdById`? FK `User` `SetNull`; `createdAt`. Unique: `[projectId, versionNumber]`.
14. **`BoqSection`**: `id` uuid PK; `projectId` FK `Project` `Cascade`; `versionId` FK `BoqVersion` `Cascade`; `code` VarChar(40); `title` VarChar(200); `titleTa` VarChar(200)?; `sortOrder` Int `@default(0)`. Index: `[versionId, sortOrder]`.
15. **`BoqItem`**: `id` uuid PK; `projectId` FK `Project` `Cascade`; `versionId` FK `BoqVersion` `Cascade`; `sectionId`? FK `BoqSection` `SetNull`; `contractId`? FK `ProjectContract` `SetNull`; `itemNo` Int?; `itemCode` VarChar(60); `dsrCode` VarChar(40)?; `description` String; `unit` VarChar(30); `plannedQuantity` Decimal(15,4) `@default(0)`; `unitRate` Decimal(15,2) `@default(0)`; `plannedAmount` Decimal(18,2) `@default(0)`; `isNonBoq` Boolean `@default(false)`; `plannedStartDate` Date?; `plannedEndDate` Date?; `createdAt`. Unique: `[versionId, itemCode]`. Index: `[projectId, itemCode]`.
16. **`BoqAllocation`**: `id` uuid PK; `projectId` FK `Project` `Cascade`; `boqItemId` FK `BoqItem` `Cascade`; `organizationId` FK `Organization` `[RESTRICT]`; `allocatedQty` Decimal(15,4) `@default(0)`; `allocationPct` Decimal(5,2)?; `allocatedRate` Decimal(15,2)?; `notes` String?. Index: `[projectId, boqItemId]`.
17. **`BoqSchedule`**: `id` uuid PK; `projectId` FK `Project` `Cascade`; `boqItemId` FK `BoqItem` `Cascade`; `periodType` SchedulePeriodType `@default(MONTHLY)`; `periodStart` Date; `periodEnd` Date; `plannedQty` Decimal(15,4) `@default(0)`; `plannedAmount` Decimal(18,2) `@default(0)`; `createdAt`. Unique: `[boqItemId, periodStart]`. Index: `[projectId, periodStart]`.

#### D. Daily Site Reports & Measurement Book (5 models)
18. **`DailySiteReport`**: `id` uuid PK; `projectId` FK `Project` `Cascade`; `reportDate` Date; `weather` VarChar(60)?; `summaryEn` String?; `summaryTa` String?; `predefinedTags` Json?; `status` ReportStatus `@default(SUBMITTED)`; `submittedById`? FK `User` `SetNull`; `approvedById`? FK `User` `SetNull`; `approvedAt` DateTime?; `clientSyncId` String? `@unique`; `clientUpdatedAt` DateTime?; `createdAt`; `updatedAt`. Index: `[projectId, reportDate]`.
19. **`DailyWorkEntry`**: `id` uuid PK; `projectId` FK `Project` `Cascade`; `reportId` FK `DailySiteReport` `Cascade`; `boqItemId` FK `BoqItem` `Cascade`; `quantityDone` Decimal(15,4) `@default(0)`; `cycleMinutes` Int?; `notes` String?; `createdAt`. Index: `[projectId, boqItemId]`.
20. **`MediaAttachment`**: `id` uuid PK; `projectId` FK `Project` `Cascade`; `reportId`? FK `DailySiteReport` `Cascade`; `boqItemId`? FK `BoqItem` `SetNull`; `attachmentType` AttachmentType; `fileName` VarChar(255); `mimeType` VarChar(100); `sizeBytes` Int; `storagePath` VarChar(500); `thumbnailPath` VarChar(500)?; `checksumSha256` VarChar(64)?; `width` Int?; `height` Int?; `caption` VarChar(500)?; `category` PhotoCategory `@default(GENERAL)`; `gpsLat` Decimal(10,7)?; `gpsLng` Decimal(10,7)?; `gpsAccuracy` Decimal(8,2)?; `capturedAt` DateTime?; `transcript` String?; `createdById`? FK `User` `SetNull`; `createdAt`. Indexes: `[projectId, reportId]`, `[projectId, attachmentType, createdAt]`, `[projectId, boqItemId]`.
21. **`MeasurementEntry`**: `id` uuid PK; `projectId` FK `Project` `Cascade`; `boqItemId` FK `BoqItem` `Cascade`; `raBillId`? FK `RaBill` `SetNull`; `reportId`? FK `DailySiteReport` `SetNull`; `serialNo` Int?; `measurementDate` Date; `rfiNumber` VarChar(100)?; `description` VarChar(500)?; `locationFrom` Decimal(10,3)?; `locationTo` Decimal(10,3)?; `side` VarChar(50)?; `nos` Decimal(10,3)?; `length` Decimal(12,4)?; `breadth` Decimal(12,4)?; `depth` Decimal(12,4)?; `quantity` Decimal(15,4); `remarks` VarChar(300)?; `status` MeasurementStatus `@default(DRAFT)`; `createdById` String? *(no FK)*; `verifiedById` String? *(no FK)*; `clientSyncId` String? `@unique`; `createdAt`. Indexes: `[projectId, boqItemId, measurementDate]`, `[raBillId]`.
22. **`MeasurementPhotoEvidence`**: `id` uuid PK; `projectId` FK `Project` `Cascade`; `measurementId` FK `MeasurementEntry` `Cascade`; `attachmentId` FK `MediaAttachment` `Cascade`; `annotation` VarChar(500)?; `attachedById`? FK `User` `SetNull`; `createdAt`. Unique: `[measurementId, attachmentId]`. Indexes: `[projectId, measurementId]`, `[projectId, attachmentId]`.

#### E. RA Billing & Approvals (3 models)
23. **`RaBill`**: `id` uuid PK; `projectId` FK `Project` `Cascade`; `contractId` FK `ProjectContract` `[RESTRICT]`; `boqVersionId`? FK `BoqVersion` `SetNull`; `raNumber` Int; `raCode` VarChar(50); `billPeriodFrom` Date; `billPeriodTo` Date; `stage` RaBillStage `@default(BILLABLE)`; `basicUptoPrev`, `basicThisBill`, `basicUptoDate`, `escalationAmount`, `extraItemsAmount` Decimal(18,2) `@default(0)`; `taxMode` TaxMode `@default(INTRA_STATE)`; `sgstPct` Decimal(5,2) `@default(9)`; `cgstPct` Decimal(5,2) `@default(9)`; `igstPct` Decimal(5,2) `@default(0)` *(differs from `ProjectBillingConfig.igstPct` default `18`!)*; `sgstAmount`, `cgstAmount`, `igstAmount`, `grossAmount` Decimal(18,2) `@default(0)`; `retentionPct` Decimal(5,2) `@default(5)`; `retentionBase` RetentionBase `@default(GROSS)`; `retentionAmount` Decimal(18,2) `@default(0)`; `tdsPct` Decimal(5,2) `@default(2)`; `tdsAmount` Decimal(18,2) `@default(0)`; `labourCessPct` Decimal(5,2) `@default(1)`; `labourCessAmount`, `advanceRecovery`, `otherDeductions`, `totalDeductions`, `netPayable`, `certifiedAmount`, `paidAmount` Decimal(18,2) `@default(0)`; `submittedAt` DateTime?; `approvedAt` DateTime?; `paidAt` DateTime?; `reviewerComment` String?; `createdById` String? *(no FK)*; `createdAt`; `updatedAt`. Unique: `[projectId, contractId, raNumber]`. Index: `[projectId, stage]`.
24. **`RaBillItem`**: `id` uuid PK; `projectId` FK `Project` `Cascade`; `raBillId` FK `RaBill` `Cascade`; `boqItemId` FK `BoqItem` `[RESTRICT]`; `qtyUptoPrev`, `qtyThisBill`, `qtyUptoDate`, `qtyBalance` Decimal(15,4) `@default(0)`; `unitRate` Decimal(15,2) `@default(0)`; `amtUptoPrev`, `amtThisBill`, `amtUptoDate`, `amtBalance` Decimal(18,2) `@default(0)`; `isNonBoq` Boolean `@default(false)`. Unique: `[raBillId, boqItemId]`. Index: `[projectId, boqItemId]`.
25. **`RaBillApproval`**: `id` uuid PK; `projectId` FK `Project` `Cascade`; `raBillId` FK `RaBill` `Cascade`; `actorId`? FK `User` `SetNull`; `actorRole` UserRole; `fromStage` RaBillStage; `toStage` RaBillStage; `action` RaApprovalAction; `comment` String?; `amount` Decimal(18,2)?; `createdAt`. Index: `[raBillId, createdAt]`.

#### F. Inventory, Procurement, Locations & Ledger (12 models)
26. **`Vendor`**: `id` uuid PK; `projectId`? FK `Project` `Cascade` *(nullable = company-wide)*; `name` VarChar(200); `gstNumber` VarChar(20)?; `panNumber` VarChar(20)?; `contactPerson` VarChar(150)?; `phone` VarChar(20)?; `email` VarChar(150)?; `address` String?; `createdAt`. Index: `[projectId]`.
27. **`Location`**: `id` uuid PK; `code` VarChar(50) `@unique`; `name` VarChar(150); `locationType` LocationType `@default(CENTRAL_WAREHOUSE)`; `projectId`? `@unique` FK `Project` `Cascade`; `address` String?; `isActive` Boolean `@default(true)`; `createdAt`.
28. **`Material`**: `id` uuid PK; `projectId`? FK `Project` `Cascade` *(nullable = company pool)*; `code` VarChar(50); `name` VarChar(200); `nameTa` VarChar(200)?; `category` VarChar(80); `unit` VarChar(20); `standardRate` Decimal(15,2) `@default(0)`; `reorderLevel` Decimal(15,3) `@default(0)`; `boqItemId`? FK `BoqItem` `SetNull`; `createdAt`. Unique: `[projectId, code]` *(PostgreSQL NULL-distinct caveat!)*. Index: `[code]`.
29. **`MaterialRateHistory`**: `id` uuid PK; `projectId`? FK `Project` `Cascade`; `materialId` FK `Material` `Cascade`; `vendorId`? FK `Vendor` `SetNull`; `unitRate` Decimal(15,2); `effectiveDate` Date; `sourceRef` VarChar(100)?; `createdAt`. Index: `[materialId, effectiveDate]`.
30. **`PurchaseRequisition`**: `id` uuid PK; `projectId` FK `Project` `Cascade`; `reqNumber` VarChar(60); `boqItemId`? FK `BoqItem` `SetNull`; `requestedById` String? *(no FK)*; `neededByDate` Date?; `status` RequisitionStatus `@default(PENDING)`; `notes` String?; `createdAt`. Unique: `[projectId, reqNumber]`.
31. **`PurchaseRequisitionItem`**: `id` uuid PK; `requisitionId` FK `PurchaseRequisition` `Cascade`; `materialId` FK `Material` `[RESTRICT]`; `quantity` Decimal(15,3); `estimatedRate` Decimal(15,2) `@default(0)`.
32. **`PurchaseOrder`**: `id` uuid PK; `projectId`? FK `Project` `Cascade`; `poNumber` VarChar(60); `vendorId` FK `Vendor` `[RESTRICT]`; `requisitionId`? FK `PurchaseRequisition` `SetNull`; `orderDate` Date; `expectedDate` Date?; `status` PurchaseOrderStatus `@default(ISSUED)`; `totalAmount` Decimal(18,2) `@default(0)`; `createdById` String? *(no FK)*; `createdAt`. Unique: `[projectId, poNumber]` *(NULL-distinct caveat)*.
33. **`PurchaseOrderItem`**: `id` uuid PK; `poId` FK `PurchaseOrder` `Cascade`; `materialId` FK `Material` `[RESTRICT]`; `orderedQty` Decimal(15,3); `unitRate` Decimal(15,2); `totalAmount` Decimal(18,2).
34. **`GoodsReceiptNote`**: `id` uuid PK; `projectId`? FK `Project` `Cascade`; `poId`? FK `PurchaseOrder` `SetNull`; `vendorId` FK `Vendor` `[RESTRICT]`; `grnNumber` VarChar(60); `receivedDate` Date; `vehicleNo` VarChar(40)?; `challanNo` VarChar(60)?; `verifiedById` String? *(no FK)*; `notes` String?; `createdAt`. Unique: `[projectId, grnNumber]` *(NULL-distinct caveat)*.
35. **`GrnItem`**: `id` uuid PK; `grnId` FK `GoodsReceiptNote` `Cascade`; `materialId` FK `Material` `[RESTRICT]`; `orderedQty` Decimal(15,3) `@default(0)`; `deliveredQty` Decimal(15,3); `acceptedQty` Decimal(15,3); `rejectedQty` Decimal(15,3) `@default(0)`; `qualityStatus` QualityStatus `@default(ACCEPTED)`; `unitRate` Decimal(15,2); `remarks` String?.
36. **`ProjectMaterialAllocation`**: `id` uuid PK; `materialId` FK `Material` `Cascade`; `projectId` FK `Project` `Cascade`; `locationId`? FK `Location` `SetNull`; `ledgerEntryId`? `@unique` FK `MaterialStockLedger` `SetNull`; `allocatedQty` Decimal(15,3); `remarks` String?; `allocatedById` String? *(no FK)*; `allocatedAt` `@default(now())`. Index: `[projectId, materialId, allocatedAt]`.
37. **`MaterialStockLedger`**: `id` uuid PK; `projectId`? FK `Project` `Cascade`; `fromProjectId` String? *(no FK)*; `toProjectId` String? *(no FK)*; `locationId`? FK `Location` `SetNull`; `materialId` FK `Material` `[RESTRICT]`; `boqItemId`? FK `BoqItem` `SetNull`; `movementType` StockMovementType; `quantityDelta` Decimal(15,3); `unitRate` Decimal(15,2) `@default(0)`; `totalCost` Decimal(18,2) `@default(0)`; `batchNo` VarChar(80)?; `referenceType` VarChar(50)?; `referenceId` VarChar(100)?; `reversedTransactionId`? `@unique` self-FK `MaterialStockLedger` `SetNull`; `isReversed` Boolean `@default(false)`; `reason` VarChar(400)?; `remarks` String?; `recordedById` String? *(no FK)*; `occurredAt` `@default(now())`; `clientSyncId` String? `@unique`. Indexes: `[projectId, materialId, occurredAt]`, `[locationId, materialId]`.

#### G. Equipment, Fleet, Maintenance & Spare Parts (7 models)
38. **`Equipment`**: `id` uuid PK; `projectId`? FK `Project` `Cascade`; `assetCode` VarChar(50); `assetType` VarChar(60) `@default("MACHINERY")`; `name` VarChar(150); `make` VarChar(100)?; `model` VarChar(100)?; `capacity` VarChar(80)?; `registrationNumber` VarChar(80)?; `chassisNumber` VarChar(80)?; `manufactureYear` Int?; `insuranceExpiry` Date?; `ownerName` VarChar(150)?; `ownership` OwnershipType `@default(OWNED)`; `hourlyRate` Decimal(12,2) `@default(0)`; `serviceIntervalHours` Decimal(10,2) `@default(250)`; `currentMeterHours` Decimal(10,2) `@default(0)`; `nextServiceHours` Decimal(10,2) `@default(250)`; `status` EquipmentStatus `@default(ACTIVE)`; `createdAt`. Unique: `[projectId, assetCode]` *(NULL-distinct caveat)*. Index: `[assetCode]`.
39. **`EquipmentAssignment`**: `id` uuid PK; `projectId` FK `Project` `Cascade`; `equipmentId` FK `Equipment` `Cascade`; `boqItemId`? FK `BoqItem` `SetNull`; `assignedFrom` Date; `assignedTo` Date?; `releasedAt` DateTime?; `releaseReason` VarChar(300)?; `assignedById` String? *(no FK)*; `operatorName` VarChar(120)?; `status` VarChar(30) `@default("ACTIVE")`. Indexes: `[projectId, equipmentId]`, `[equipmentId, status]`.
40. **`EquipmentLog`**: `id` uuid PK; `projectId` FK `Project` `Cascade`; `equipmentId` FK `Equipment` `Cascade`; `boqItemId`? FK `BoqItem` `SetNull`; `logDate` Date; `productiveHours` Decimal(6,2) `@default(0)`; `idleHours` Decimal(6,2) `@default(0)`; `downtimeHours` Decimal(6,2) `@default(0)`; `downtimeReason` VarChar(200)?; `tripOrigin` VarChar(120)?; `tripDestination` VarChar(120)?; `tripPurpose` VarChar(200)?; `fuelLitres` Decimal(10,2) `@default(0)`; `fuelCost` Decimal(12,2) `@default(0)`; `rentalOrOpCost` Decimal(12,2) `@default(0)`; `recordedById` String? *(no FK)*; `clientSyncId` String? `@unique`; `createdAt`. Index: `[projectId, equipmentId, logDate]`.
41. **`EquipmentMaintenance`**: `id` uuid PK; `projectId`? FK `Project` `Cascade`; `equipmentId` FK `Equipment` `Cascade`; `maintenanceType` MaintenanceType; `serviceDate` Date; `scheduledDate` Date?; `status` VarChar(30) `@default("COMPLETED")`; `meterHoursAtService` Decimal(10,2); `nextDueHours` Decimal(10,2)?; `description` String; `cost` Decimal(14,2) `@default(0)`; `performedBy` VarChar(150)?; `createdAt`. Indexes: `[projectId, equipmentId]`, `[equipmentId, serviceDate]`.
42. **`SparePart`**: `id` uuid PK; `projectId`? FK `Project` `Cascade`; `partCode` VarChar(50); `name` VarChar(150); `unit` VarChar(20); `stockQty` Decimal(12,2) `@default(0)`; `unitCost` Decimal(12,2) `@default(0)`; `reorderLevel` Decimal(12,2) `@default(0)`. Unique: `[projectId, partCode]` *(NULL-distinct caveat)*.
43. **`SparePartLedger`**: `id` uuid PK; `projectId`? FK `Project` `Cascade`; `sparePartId` FK `SparePart` `Cascade`; `maintenanceId`? FK `EquipmentMaintenance` `SetNull`; `movementType` SparePartMovementType; `quantityDelta` Decimal(12,2); `unitCost` Decimal(12,2) `@default(0)`; `totalCost` Decimal(14,2) `@default(0)`; `remarks` String?; `recordedById` String? *(no FK)*; `occurredAt` `@default(now())`. Index: `[sparePartId, occurredAt]`.
44. **`SparePartUsage`**: `id` uuid PK; `projectId`? FK `Project` `Cascade`; `maintenanceId` FK `EquipmentMaintenance` `Cascade`; `sparePartId` FK `SparePart` `[RESTRICT]`; `quantity` Decimal(12,2); `totalCost` Decimal(14,2).

#### H. Manpower, Direct Expenses & Migration Tracking (6 models)
45. **`WorkerRole`**: `id` uuid PK; `projectId` FK `Project` `Cascade`; `name` VarChar(100); `nameTa` VarChar(100)?; `dailyWageRate` Decimal(10,2) `@default(0)`. Unique: `[projectId, name]`.
46. **`Worker`**: `id` uuid PK; `organizationId`? FK `Organization` `SetNull`; `employeeCode` VarChar(50) `@unique`; `name` VarChar(150); `nameTa` VarChar(150)?; `skill` VarChar(100); `dailyWageRate` Decimal(10,2) `@default(0)`; `phone` VarChar(20)?; `status` VarChar(30) `@default("AVAILABLE")`; `createdAt`.
47. **`ManpowerAllocation`**: `id` uuid PK; `projectId` FK `Project` `Cascade`; `workerId` FK `Worker` `Cascade`; `fromDate` Date; `toDate` Date?; `assignedTask` VarChar(200)?; `status` VarChar(30) `@default("ACTIVE")`; `createdAt`. Index: `[projectId, workerId]`.
48. **`ManpowerLog`**: `id` uuid PK; `projectId` FK `Project` `Cascade`; `workerRoleId` FK `WorkerRole` `[RESTRICT]`; `boqItemId`? FK `BoqItem` `SetNull`; `reportId`? FK `DailySiteReport` `SetNull`; `logDate` Date; `workerCount` Int `@default(1)`; `hoursWorked` Decimal(8,2) `@default(8)`; `overtimeHours` Decimal(8,2) `@default(0)`; `wageCost` Decimal(14,2) `@default(0)`; `notes` String?; `recordedById` String? *(no FK)*; `clientSyncId` String? `@unique`; `createdAt`. Index: `[projectId, logDate]`.
49. **`ProjectExpense`**: `id` uuid PK; `projectId` FK `Project` `Cascade`; `boqItemId`? FK `BoqItem` `SetNull`; `vendorId`? FK `Vendor` `SetNull`; `expenseType` ExpenseType `@default(MISC)`; `category` VarChar(100); `description` String?; `amount` Decimal(15,2); `expenseDate` Date; `dueDate` Date?; `invoiceNumber` VarChar(100)?; `paymentStatus` PaymentStatus `@default(PENDING)`; `recordedById` String? *(no FK)*; `createdAt`. Indexes: `[projectId, expenseDate]`, `[projectId, boqItemId]`.
50. **`MigrationBatch`**: `id` uuid PK; `sourceSystem` VarChar(50); `status` VarChar(30); `summary` Json?; `startedAt` `@default(now())`; `completedAt` DateTime?; `rolledBackAt` DateTime?.

### 4.3 Migration History (`backend/prisma/migrations/`, provider: `postgresql`)

| Migration | Lines | Key Schema Changes |
| --- | --- | --- |
| `0001_init` | 1,284 | Creates 26 initial enums (no `STOREKEEPER`, no `BROKEN`, no `PhotoCategory`/`LocationType`/`SparePartMovementType`; `StockMovementType` has 6 values) and 44 initial tables. |
| `0002_company_pool_and_allocations` | 59 | Adds `ALLOCATE`, `SITE_RECEIPT`, `TRANSFER`, `REVERSAL` to `StockMovementType`. Drops `NOT NULL` on `projectId` for `Material`, `MaterialRateHistory`, `MaterialStockLedger`, `Equipment`. Adds `Material_code_idx`, `Equipment_assetCode_idx`. Adds `fromProjectId`, `toProjectId`, `reversedTransactionId` (unique self-FK), `isReversed` to `MaterialStockLedger`. Creates `Worker` and `ManpowerAllocation`. |
| `0003_dsr_media_and_measurement_evidence` | 78 | Idempotently creates `PhotoCategory` enum. Alters `MediaAttachment` adding `boqItemId`, `thumbnailPath`, `checksumSha256`, `width`, `height`, `caption`, `category`, `gpsLat`, `gpsLng`, `gpsAccuracy`, `capturedAt`, indexes, and `boqItemId`/`createdById` FKs. Creates `MeasurementPhotoEvidence`. |
| `0004_unified_company_inventory` | 121 | Adds `STOREKEEPER` to `UserRole` and `BROKEN` to `EquipmentStatus`. Idempotently creates `LocationType` and `SparePartMovementType`. Drops `NOT NULL` on `projectId` for `Vendor`, `PurchaseOrder`, `GoodsReceiptNote`, `EquipmentMaintenance`, `SparePart`, `SparePartUsage`. Creates `Location`, `ProjectMaterialAllocation`, `SparePartLedger`. Adds `locationId`, `batchNo`, `reason` to `MaterialStockLedger`; `assetType`, `registrationNumber`, `chassisNumber`, `manufactureYear`, `insuranceExpiry`, `ownerName` to `Equipment`; `releasedAt`, `releaseReason`, `assignedById` to `EquipmentAssignment`; `scheduledDate`, `status` to `EquipmentMaintenance`. |

### 4.4 Seed Dataset (`backend/prisma/seed.ts`, 734 lines)

- Guard: throws if `NODE_ENV === 'production' && ALLOW_PROD_SEED !== 'true'`.
- Upserts all 26 `STANDARD_WORK_CATALOG` items keyed on `(projectType, dsrCode)`. Seeds **0** `RolePermission` rows.
- **Organizations (2)**:
  - `10000000-0000-0000-0000-000000000001` — `BillX Infra Constructions Pvt Ltd` (`MAIN_CONTRACTOR`, GST `33AABCB1234P1ZR`, Rajesh Kumar)
  - `10000000-0000-0000-0000-000000000002` — `State Highways & Infra Capital` (`OWNER`, Venkat Subramanian)
- **Users (6)** — password **`Password@123`** (`bcrypt.hash(..., 12)`):

| UUID | Name | Email | Role | Org | Lang | Project Assignment |
| --- | --- | --- | --- | --- | --- | --- |
| `20000000-...-0001` | System Admin | `admin@billxv3.com` | `ADMIN` | Main | `en` | Global |
| `20000000-...-0002` | Arun Project Manager | `pm@billxv3.com` | `PROJECT_MANAGER` | Main | `en` | `NH-45-BYPASS` |
| `20000000-...-0003` | Karthik Site Engineer | `engineer@billxv3.com` | `SITE_ENGINEER` | Main | `ta` | `NH-45-BYPASS` |
| `20000000-...-0004` | Meenakshi Investor | `investor@billxv3.com` | `INVESTOR` | Owner | `en` | `NH-45-BYPASS` |
| `20000000-...-0005` | Senthil Storekeeper | `storekeeper@billxv3.com` | `STOREKEEPER` | Main | `en` | Global |
| `20000000-...-0006` | Lakshmi Finance | `finance@billxv3.com` | `FINANCIER` | Main | `en` | Global |

- **Projects (3)** — all `ONGOING`, default `ProjectBillingConfig`:
  1. `30000000-...-0001` / **`NH-45-BYPASS`** (`ROADS`): *NH-45 Bypass Four-Laning & Culvert Works*, Trichy, State Highways Dept, WO `WO/TN/2026/108`, Contract `₹2,50,00,000`, Profit `₹37,50,000`, Budget `₹2,12,50,000`, `2026-01-01`–`2026-12-31`, contract `CNT/NH45/2026/01`.
     - BOQ v1 `Baseline BOQ` (`Sample_BOQ_NH45_Roads.xlsx`), 4 sections, 8 items (`DSR-16.1` 12000×45, `DSR-16.2` 8500×260, `MORTH-401` 3200×1850, `MORTH-406` 2600×2350, `MORTH-502` 18000×52, `MORTH-505` 540×9200, `MORTH-801` 45×4800, `ITEM-8` `Other — Temporary barricading...` 1×170000). Each has a `MILESTONE` `BoqSchedule`.
     - Sample DSR (`seed-dsr-nh45-01`, `2026-12-15`, `Clear`, `SUBMITTED`, tags `['excavation_progress','quality_ok']`, work entry `DSR-16.2` qty `250`).
  2. `30000000-...-0002` / **`MED-BLD-02`** (`BUILDINGS`): *District Medical Wing & RCC Annex*, Madurai, PWD, WO `WO/PWD/2026/214`, Contract `₹1,80,00,000`, Profit `₹27,00,000`, Budget `₹1,53,00,000`, `2026-02-01`–`2026-12-31`, contract `CNT/MED/2026/02`.
     - BOQ v1 `Baseline BOQ` (`Sample_BOQ_Medical_Buildings.xlsx`), 2 sections, 4 items (`CPWD-2.1` 1800×245, `CPWD-4.1` 320×5150, `CPWD-5.2` 950×7850, `CPWD-5.22` 95 MT×68500).
     - Sample DSR (`seed-dsr-med-01`, `2026-12-15`, `Cloudy`, `SUBMITTED`, tag `['quality_ok']`, work entry `CPWD-5.22` qty `4.5`).
  3. `30000000-...-0003` / **`Thuraiyur_001`** (`BRIDGES`): *Thuraiyur Bridge Construction*, Trichy, PWD, WO `WO/PWD/2026/319`, Contract `₹1,20,00,000`, Profit `₹20,00,000`, Budget `₹1,00,00,000`, `2026-06-18`–`2026-12-31`, contract `CNT/BRG/2026/03`. Empty BOQ & no DSR.
- **Company Pool Material (`CEM-OPC53`)**: `40000000-...-0001`, `projectId: null`, *OPC 53 Grade Cement* / `OPC 53 கிரேடு சிமெண்ட்`, `Cement & Steel`, `BAG`, rate `₹400`, reorder `100`. 7 ledger rows (all `unitRate: 400`, `locationId: null`):
  - `OPENING` `+1000` (pool) → `ALLOCATE` `+400` (`NH-45`) → `ALLOCATE` `+300` (`MED-BLD-02`) → `SITE_RECEIPT` `+350` (`NH-45`, 50 short) → `SITE_ISSUE` `-200` (`NH-45`) → `RETURN` `+50` (`fromProjectId: NH-45, toProjectId: null`) → `WASTE` `-10` (`NH-45`).
  - Resulting balances: Pool Remaining = `350 BAG`, NH-45 Remaining = `90 BAG`, NH-45 Discrepancy = `50 BAG`.
- **Locations (2)**: `WH-CENTRAL` (`CENTRAL_WAREHOUSE`, `projectId: null`), `SITE-NH45` (`PROJECT_SITE`, `projectId: NH-45`).
- **Company Pool Fleet (10 Lorries)**: `LOR-001`..`LOR-010`, `TIPPER_LORRY`, `Tata Motors Prima 2830.K`, `16 Cum`, `TN-45-BX-0001`..`0010`, `2024`, `OWNED`, `₹1850/hr`, interval `250h`, status `ACTIVE`. `LOR-001`–`LOR-005` → `NH-45-BYPASS` (`2026-01-01`–`2026-12-31`); `LOR-006`–`LOR-009` → `MED-BLD-02` (`2026-02-01`–`2026-12-31`); `LOR-010` unassigned.
- **Company Worker (1)**: `WRK-001` (`60000000-...-0001`), *R. Muruganandam* (`ஆர். முருகானந்தம்`), `Master Mason`, `₹1,100/day`, `+91 98421 00101`, `AVAILABLE`.

---

## 5. Core Business Engines, Formulas & State Machines

### 5.1 Project Lifecycle & Financial Planning (`projects.routes.ts`)
- `plannedBudget = Math.round((contractValue - plannedProfit) * 100) / 100`; rejects `plannedProfit > contractValue` (`400`).
- Creating a project runs an atomic transaction that:
  1. Creates `Project` + default `ProjectBillingConfig` (`INTRA_STATE`, `SGST 9%`, `CGST 9%`, `IGST 18%`, `Retention 5% GROSS`, `TDS 2%`, `Labour Cess 1%`, `escalationEnabled: false`, `advanceRecoveryPct: 0`).
  2. Adds the creator to `ProjectMember` with `roleInProject: req.auth.role`.
  3. Creates a `MAIN` `ProjectContract` linked to `contractorOrgId ?? req.auth.organizationId`.
  4. Auto-seeds 4 bilingual `WorkerRole` rows:
     - `Mason` / `மேஸ்திரி / கொத்தனார்` — `₹950/day`
     - `Helper / Mazdoor` / `உதவியாளர்` — `₹650/day`
     - `Bar Bender` / `கம்பி கட்டும் தொழிலாளர்` — `₹900/day`
     - `Site Supervisor` / `தள மேற்பார்வையாளர்` — `₹1200/day`
  5. Writes `AuditLog(action: 'PROJECT_CREATED')`.
- `budgetUsedPct = plannedBudget > 0 ? Math.round((totalExpenses / plannedBudget) * 10000) / 100 : 0`.

---

### 5.2 BOQ System: IS 1200 Units, Catalog, Templates, Parser & Versioning

#### A. IS 1200 Units (11) & Normalization Aliases (40) (`catalogData.ts`)
`IS1200_UNITS = ['cum', 'sqm', 'rmt', 'kg', 'mt', 'nos', 'ls', 'litre', 'bag', 'shift', 'Other']`

| Canonical Unit | Accepted Case-Insensitive Aliases | Description |
| --- | --- | --- |
| `cum` | `cum`, `cu.m`, `m3`, `m^3`, `cubic meter`, `cubic metre` | Cubic Metre (Earthwork / Concrete) |
| `sqm` | `sqm`, `sq.m`, `m2`, `m^2`, `square meter`, `square metre` | Square Metre (Plastering / Surfacing / Area) |
| `rmt` | `rmt`, `rm`, `m`, `meter`, `metre`, `running meter` | Running Metre (Pipes / Kerbs / Piles) |
| `kg` | `kg`, `kgs`, `kilogram` | Kilogram (Steel Reinforcement) |
| `mt` | `mt`, `ton`, `tonne`, `tonnes` | Metric Tonne (Bulk Steel / Bitumen) |
| `nos` | `nos`, `no`, `each`, `unit` | Numbers / Each (Signs / Valves / Bearings) |
| `ls` | `ls`, `l.s`, `lump sum`, `lumpsum` | Lump Sum |
| `litre` | `litre`, `litres`, `ltr` | Litres (Emulsion / Primers / Fuel) |
| `bag` | `bag`, `bags` | Bags (Cement) |
| `shift` | `shift` | Machine / Crew Shift |
| `Other` | `other` | Custom / Other Unit (Triggers Review) |

`normalizeIs1200Unit(raw)`: collapses internal whitespace and lowercases. Empty → `{ unit: '', exact: false, ambiguous: true }`. Alias hit → `{ unit: mapped, exact: mapped === raw.trim(), ambiguous: false }`. Unknown → `{ unit: raw.trim(), exact: false, ambiguous: true }`.

#### B. Complete `STANDARD_WORK_CATALOG` (26 Entries; `OTHER` = 0 entries)

| Project Type | Section | DSR Code | Unit | Rate (₹) | Description (EN) | Description (TA) |
| --- | --- | --- | --- | ---: | --- | --- |
| `ROADS` | 1. Site Clearance & Earthwork | `DSR-16.1` | `sqm` | 45 | Clearing and grubbing road land including uprooting rank vegetation and trees | சாலை நிலத்தை சுத்தம் செய்து மரவேர்களை அகற்றுதல் |
| `ROADS` | 1. Site Clearance & Earthwork | `DSR-16.2` | `cum` | 260 | Earthwork in excavation in ordinary soil for roadway subgrade and shoulders | சாலை அடித்தளத்திற்கு சாதாரண மண்ணில் அகழ்வு பணி |
| `ROADS` | 2. Sub-Base & Base Courses | `MORTH-401` | `cum` | 1,850 | Granular Sub-Base (GSB) Grading-I compacted to 98% MDD with vibratory roller | கிரானுலர் சப்-பேஸ் (GSB) அடுக்கு அமைத்தல் |
| `ROADS` | 2. Sub-Base & Base Courses | `MORTH-406` | `cum` | 2,350 | Wet Mix Macadam (WMM) base course laid by paver finisher and compacted | வெட் மிக்ஸ் மெக்கடம் (WMM) அடிப்படை அடுக்கு |
| `ROADS` | 3. Bituminous Surfacing | `MORTH-502` | `sqm` | 52 | Providing and applying Primer Coat with Bitumen Emulsion SS1 over WMM | பிடுமென் பிரைமர் கோட் பூசுதல் |
| `ROADS` | 3. Bituminous Surfacing | `MORTH-505` | `cum` | 9,200 | Dense Bituminous Macadam (DBM) 50mm thick using VG-30 bitumen | அடர்த்தியான பிடுமென் மெக்கடம் (DBM) அடுக்கு |
| `ROADS` | 4. Road Furniture & Safety | `MORTH-801` | `nos` | 4,800 | Retro-reflective cautionary/mandatory road sign boards 900mm equilateral triangle | சாலை பாதுகாப்பு பிரதிபலிப்பு அறிவிப்பு பலகைகள் |
| `BUILDINGS` | 1. Substructure & Foundation | `DSR-2.8` | `cum` | 295 | Earthwork in excavation in foundation trenches up to 1.5m depth | அடித்தள குழிகள் தோண்டுதல் (1.5 மீ ஆழம் வரை) |
| `BUILDINGS` | 1. Substructure & Foundation | `DSR-4.1` | `cum` | 5,200 | Providing and laying Plain Cement Concrete (PCC) 1:4:8 in foundation levelling course | அடித்தள சமன்படுத்தும் PCC 1:4:8 கான்கிரீட் பணி |
| `BUILDINGS` | 2. RCC Superstructure | `DSR-5.1` | `cum` | 8,400 | Reinforced Cement Concrete (RCC) M25 grade in columns, beams and slabs | தூண்கள் மற்றும் தளங்களில் RCC M25 கான்கிரீட் பணி |
| `BUILDINGS` | 2. RCC Superstructure | `DSR-5.22` | `kg` | 84 | Thermo-Mechanically Treated (TMT) Fe-500D steel reinforcement cutting, bending & placing | TMT Fe-500D கம்பி வெட்டி வளைத்து கட்டுதல் |
| `BUILDINGS` | 3. Masonry & Plastering | `DSR-6.1` | `cum` | 6,450 | Brickwork with common burnt clay F.P.S. bricks in CM 1:6 in superstructure | மேல்கட்டுமானத்தில் 1:6 சிமெண்ட் கலவையில் செங்கல் சுவர் |
| `BUILDINGS` | 3. Masonry & Plastering | `DSR-13.1` | `sqm` | 290 | 12mm cement plastering in CM 1:4 on internal walls finished smooth | உட்புற சுவர்களில் 12மிமீ சிமெண்ட் பூச்சு |
| `BRIDGES` | 1. Piling & Substructure | `BR-20.1` | `rmt` | 14,500 | Bored cast-in-situ RCC pile 1000mm dia M35 grade concrete including boring | 1000மிமீ விட்டம் கொண்ட RCC பைல் அடித்தளம் |
| `BRIDGES` | 1. Piling & Substructure | `BR-21.3` | `cum` | 9,600 | RCC M35 grade concrete in pile caps, piers and abutments | தூண் அடித்தளம் மற்றும் பியர்களில் RCC M35 கான்கிரீட் |
| `BRIDGES` | 2. Superstructure & Bearings | `BR-22.2` | `cum` | 11,800 | Pre-stressed / RCC M40 concrete in bridge deck slab and girders | பாலம் டெக் ஸ்லாப் மற்றும் கர்டர்களில் RCC M40 கான்கிரீட் |
| `BRIDGES` | 2. Superstructure & Bearings | `BR-24.1` | `nos` | 18,500 | Supply and fixing elastomeric bearings confirming to IRC:83 Part II | பாலம் எலாஸ்டோமெரிக் பேரிங் பொருத்துதல் |
| `CULVERTS_DRAINAGE` | 1. Excavation & Bedding | `DR-1.1` | `cum` | 310 | Excavation for storm water drain / box culvert foundation in all soil strata | மழைநீர் வடிகால் / கல்வர்ட் அடித்தள அகழ்வு பணி |
| `CULVERTS_DRAINAGE` | 2. Box Culvert & Drain Body | `DR-2.4` | `cum` | 8,600 | RCC M25 concrete for storm water drain walls, base slab and cover slab | வடிகால் சுவர் மற்றும் மூடி ஸ்லாப் RCC M25 பணி |
| `CULVERTS_DRAINAGE` | 3. Pipe Culverts | `DR-3.2` | `rmt` | 6,200 | Providing and laying NP4 RCC Hume Pipes 1000mm dia with collar joints | 1000மிமீ NP4 RCC ஹ்யூம் குழாய் பதித்தல் |
| `IRRIGATION_CANAL` | 1. Canal Earthwork | `IR-1.2` | `cum` | 245 | Earthwork excavation for main/branch canal trapezoidal section | பாசன கால்வாய் அகழ்வு பணி |
| `IRRIGATION_CANAL` | 2. Canal Lining & Structures | `IR-2.5` | `sqm` | 780 | Cement Concrete M15 canal lining 75mm thick with expansion joints | 75மிமீ தடிமன் கால்வாய் சிமெண்ட் கான்கிரீட் லைனிங் |
| `IRRIGATION_CANAL` | 3. Sluice & Regulators | `IR-3.1` | `nos` | 68,000 | Supply and erection of MS vertical sluice gate with hoisting arrangement | கால்வாய் மதகு இரும்பு கதவு பொருத்துதல் |
| `WATER_SUPPLY` | 1. Trenching & Pipe Laying | `WS-1.1` | `cum` | 280 | Excavation of pipe trenches in ordinary soil up to 1.5m depth and refilling | குடிநீர் குழாய் பதிப்பதற்கான அகழி தோண்டுதல் |
| `WATER_SUPPLY` | 1. Trenching & Pipe Laying | `WS-2.3` | `rmt` | 2,650 | Supplying, laying and jointing DI K-9 pipes 200mm dia with EPDM gaskets | 200மிமீ DI K-9 குடிநீர் குழாய் பதித்து இணைத்தல் |
| `WATER_SUPPLY` | 2. Valves & OHT Storage | `WS-3.4` | `nos` | 14,200 | Providing and fixing CI sluice valve 200mm dia PN 1.0 flanged | 200மிமீ குடிநீர் கட்டுப்பாட்டு வால்வு பொருத்துதல் |

#### C. Complete `DEFAULT_BOQ_SECTIONS` (24 Sections across 7 `ProjectType`s)

| Type | Code | Title (EN) | Title (TA) | Suggested Categories |
| --- | --- | --- | --- | --- |
| `ROADS` | `RD-01` | 1. Site Clearing & Earthwork | 1. தள சுத்திகரிப்பு மற்றும் மண் வேலை | `Excavation`, `Embankment`, `Subgrade` |
| `ROADS` | `RD-02` | 2. Granular Sub-base (GSB & WMM) | 2. கிரானுலர் சப்-பேஸ் (GSB & WMM) | `GSB`, `WMM`, `Prime Coat` |
| `ROADS` | `RD-03` | 3. Bituminous Courses (DBM & BC) | 3. தார் சாலை அடுக்குகள் (DBM & BC) | `Tack Coat`, `DBM`, `Bituminous Concrete` |
| `ROADS` | `RD-04` | 4. Drainage, Shoulders & Road Furniture | 4. வடிகால் மற்றும் சாலை பாதுகாப்பு பொருட்கள் | `Kerb`, `Drain`, `Signage`, `Markings` |
| `BUILDINGS` | `BL-01` | 1. Excavation & Foundation Works | 1. அடித்தள மண் அகழ்வு மற்றும் கான்கிரீட் | `Excavation`, `PCC`, `Footing` |
| `BUILDINGS` | `BL-02` | 2. RCC Frame & Superstructure | 2. ஆர்.சி.சி கட்டிட சட்டகம் மற்றும் சுவர் | `Columns`, `Beams`, `Slabs`, `TMT Steel`, `Brickwork` |
| `BUILDINGS` | `BL-03` | 3. Plastering, Flooring & Finishes | 3. பூச்சு, தரை மற்றும் வண்ணப்பூச்சு | `Plastering`, `Tiles`, `Waterproofing`, `Painting` |
| `BUILDINGS` | `BL-04` | 4. Doors, Windows & MEP Services | 4. கதவு, ஜன்னல், மின் மற்றும் குழாய் பணிகள் | `Joinery`, `Plumbing`, `Electrical` |
| `BRIDGES` | `BR-01` | 1. Piling & Well Foundations | 1. பைல் மற்றும் கிணறு அடித்தளம் | `Boring`, `Pile Cap`, `Coarse Concrete` |
| `BRIDGES` | `BR-02` | 2. Abutments, Piers & Bearings | 2. பாலத் தூண்கள் மற்றும் தாங்கிகள் | `Pier Shaft`, `Pier Cap`, `Elastomeric Bearings` |
| `BRIDGES` | `BR-03` | 3. Deck Slab & PSC Girders | 3. டெக் ஸ்லாப் மற்றும் கர்டர்கள் | `Prestressing`, `Deck RCC`, `Crash Barrier` |
| `BRIDGES` | `BR-04` | 4. Approaches & Expansion Joints | 4. அணுகு சாலை மற்றும் விரிவாக்க இணைப்புகள் | `RE Wall`, `Expansion Joint`, `Wearing Coat` |
| `CULVERTS_DRAINAGE` | `CD-01` | 1. Trench Excavation & Bedding | 1. அகழி தோண்டுதல் மற்றும் படுக்கை | `Excavation`, `PCC Bedding` |
| `CULVERTS_DRAINAGE` | `CD-02` | 2. Box Culvert / NP3 Hume Pipes | 2. பாக்ஸ் கல்வர்ட் மற்றும் ஹியூம் குழாய் | `RCC Box`, `NP3 Pipe`, `Headwalls` |
| `CULVERTS_DRAINAGE` | `CD-03` | 3. Stone Pitching & Apron | 3. கல் பாவல் மற்றும் பாதுகாப்பு தளம் | `Riprap`, `Filter Media` |
| `IRRIGATION_CANAL` | `IR-01` | 1. Canal Earthwork & Embankment | 1. கால்வாய் மண் அகழ்வு மற்றும் கரை | `Trapezoidal Cutting`, `Compacted Bank` |
| `IRRIGATION_CANAL` | `IR-02` | 2. Canal Concrete Lining | 2. கால்வாய் கான்கிரீட் லைனிங் | `M15 Lining`, `Joint Sealant` |
| `IRRIGATION_CANAL` | `IR-03` | 3. Sluices, Drops & Regulators | 3. மதகு மற்றும் கட்டுப்பாட்டு அமைப்புகள் | `MS Gate`, `Hoisting Gear` |
| `WATER_SUPPLY` | `WS-01` | 1. Pipeline Trenching & Bedding | 1. குழாய் அகழி மற்றும் மணல் படுக்கை | `Trenching`, `Sand Bedding`, `Refilling` |
| `WATER_SUPPLY` | `WS-02` | 2. Rising Main & Distribution Pipes | 2. குடிநீர் குழாய் பதிப்பு (DI/HDPE) | `DI K-9 Pipe`, `HDPE`, `Hydrotesting` |
| `WATER_SUPPLY` | `WS-03` | 3. Valves, Chambers & OHT Works | 3. வால்வு அறை மற்றும் மேல்நிலைத் தொட்டி | `Sluice Valve`, `OHT Staging`, `HSC` |
| `OTHER` | `OT-01` | 1. Preparatory & Enabling Works | 1. ஆரம்ப கட்ட பணிகள் | `Site Survey`, `Mobilization` |
| `OTHER` | `OT-02` | 2. Core Civil & Structural Scope | 2. முக்கிய சிவில் கட்டுமான பணிகள் | `Civil Works`, `Equipment Erection` |
| `OTHER` | `OT-03` | 3. Finishing, Testing & Commissioning | 3. இறுதி சோதனை மற்றும் ஒப்படைப்பு | `QA Testing`, `Demobilization` |

#### D. Excel Template Generator (`boqTemplates.ts`)
Generates 3-sheet `.xlsx` (`wb.creator = 'BillX V3'`), falling back to `ROADS` catalog rows for `OTHER`:
1. **Sheet `BOQ`** (frozen `ySplit: 4`, widths `[12, 64, 12, 15, 16, 18]`):
   - R1 (`A1:F1` merged): `BILLX V3 — STANDARD BOQ TEMPLATE (${projectType})`, white bold 14pt on `#0F172A`.
   - R2 (`A2:F2` merged): IS 1200 instructions, italic 10pt `#334155`.
   - R3: `['Section / Project Type:', projectType, '', 'Standard:', 'IS 1200 / CPWD DSR', '']`.
   - R4: `['Item No', 'Description', 'Unit', 'Quantity', 'Rate', 'Amount']`, white bold 11pt on `#1E293B`, thin `#CBD5E1` borders.
   - Grouped section banners (`A:F` merged, fill `#E2E8F0`). Sample qty: `nos` → `10`, `kg` → `5000`, else `100`. Formula `=D{r}*E{r}`. Number formats: Qty `#,##0.000`, Rate/Amt `#,##0.00`. Unit data validation dropdown referencing `=IS1200_Units!$A$2:$A$12`.
   - Yellow banner (`#FEF3C7`): `'Custom / Other Work Items'` + 15 blank/custom rows (first row pre-filled `'Other — Specify custom work description'`, `'ls'`, `1`, `0`; rows 2–15 use `=IF(AND(D{r}<>"",E{r}<>""),D{r}*E{r},"")`).
2. **Sheet `CPWD_DSR_Catalog`** (widths `[15, 28, 55, 40, 14, 18]`): DSR Code, Section, Description (EN), Description (TA), IS 1200 Unit, Reference Rate (INR), ending with `['OTHER', 'Custom', 'Other (Custom User Item)', 'மற்றவை', 'Other', 0]`.
3. **Sheet `IS1200_Units`** (widths `[14, 42]`): all 11 unit codes + human descriptions.

#### E. Column Inspection & Non-Guessing BOQ Parser (`boqParser.ts`)
- **Sheet selection priority**: `preferredSheet` (if present) → exact case-insensitive `'boq'` → contains `'boq'` → first sheet.
- **Header row detection** (`inspectBoqColumns`): scans first `20` rows; first row with `>= 3` keyword hits (`desc`, `particular`, `unit`, `uom`, `qty`, `quantity`, `rate`, `amount`, `item`) wins; fallback first row with `>= 3` non-empty cells; final fallback row `0`. Returns up to `8` padded `sampleRows`.
- **Header alias suggestion (`suggestColumnMappingFromHeaders`)**:
  - `itemNoCol`: exact in `['item no', 'sl no', 's.no', 'sr no', 'sl.no']`
  - `itemCodeCol`: includes `'code'` or `'dsr'`
  - `descriptionCol`: includes `'description'`, `'particular'`, `'work item'`, `'scope'`
  - `unitCol`: equals `'unit'`/`'uom'` or includes `'unit'`
  - `quantityCol`: equals `'quantity'`/`'qty'` or includes `'qty'`
  - `rateCol`: equals `'rate'`/`'unit rate'` or includes `'rate'`/`'price'`
  - `amountCol`: equals `'amount'` or includes `'amount'`/`'total'`
  - `sectionCol`: includes `'section'`, `'category'`, `'head'`
- **Auto-detect (without `columnMapping`)**: scans first `20` rows requiring `hasItem` (`'item no'|'item code'|'sl no'|'s.no'`), `hasDesc` (includes `'description'`), and `hasUnit` (equals `'unit'`), else throws `'Malformed BOQ sheet: missing required columns...'`.
- **Row classification**: skips empty rows; detects section banner rows (`firstCell && !descCell && !unitCell && !rateCell`) to update `currentSection`; skips blank tail rows. *(No grand-total junk filter exists!)*
- **DSR & Item Code extraction**: regex `/^\[([A-Za-z0-9.-]+)\]\s*(.+)$/` extracts `extractedDsr` and `cleanDescription`. `itemCode = rawCode || extractedDsr || (rawItemNo ? 'ITEM-${rawItemNo}' : 'ITEM-${seq}')`.
- **Strict number parsing**: strips `,` from strings; empty/NaN → `{ value: 0, valid: false }`.
- **Validation & Issue Codes** (`ERROR` blocks commit; `AMBIGUOUS` flags review; `WARNING` informs):
  - `MISSING_FIELD` (`ERROR`): empty description or unit.
  - `DUPLICATE_ITEM_CODE` (`ERROR`): repeated `itemCode` (row still emitted).
  - `AMBIGUOUS_UNIT` (`AMBIGUOUS`): unknown unit or literal `'Other'` (suggests `'nos'`).
  - `INVALID_NUMERIC` (`ERROR`): invalid or negative `plannedQuantity` or `unitRate`.
  - `MATH_MISMATCH` (`WARNING`): sheet Amount differs from `round2(qty * rate)` by `> ₹1` (always stores computed value).
  - Catalog match:
    - Starts with `'other'` (case-insensitive) → `CUSTOM_OTHER` (no issue).
    - Has `[DSR]`: exact case-insensitive lookup across full catalog → `EXACT`, else `UNMATCHED` + `UNMATCHED_CATALOG` (`AMBIGUOUS`).
    - Keyword scoring (words len `>= 4` substring-matched against projectType-filtered catalog descriptions): require `hits >= 2`; single hit with `hits >= 3` → `EXACT`; else `AMBIGUOUS` (top 3 suggestions) + `AMBIGUOUS_CATALOG`; zero hits → `UNMATCHED` + `UNMATCHED_CATALOG`.
  - Zero items parsed → throws `'Malformed BOQ sheet: zero line items found under header row'`.

#### F. Immutable Versioning & Monthly Schedule Auto-Generation (`saveBoqVersionInTransaction`)
- Never overwrites/deletes a baseline version. Deactivates previous `isActive: true` versions, increments `versionNumber`, sets `isBaseline: !hasBaseline && makeBaseline`.
- Creates `BoqSection` rows lazily (`SEC-${sortOrder}`), creates `BoqItem` rows linked to `MAIN` contract.
- When project/item `startDate` & `endDate` exist and `start <= end`, auto-generates uniform UTC monthly `BoqSchedule` rows:
  - `totalMonths = Math.max(1, (endY - startY)*12 + (endM - startM) + 1)`
  - `monthlyQty = round4(plannedQuantity / totalMonths)`, `monthlyAmt = round2(plannedAmount / totalMonths)`
  - One row per month (`1st UTC` to `last day UTC`).

---

### 5.3 Daily Site Reports (DSR), Bilingual Dictation, Photo/Voice Pipeline & Archive

- **Lifecycle (`ReportStatus`)**: `DRAFT` ↔ `DRAFT` (editable/reopenable) → `SUBMITTED` (PM/Admin editable; Site Engineer blocked with `403`) → `APPROVED` (locked from `PATCH`; note `POST .../attachments` and `PATCH .../attachments/:id` are NOT locked by report status; `DELETE .../attachments/:id` allowed only when `DRAFT` or orphan `reportId: null`). **No `REJECTED` or `REOPEN_APPROVED` states.**
- **Duplicate Date Guard**: On `POST` with `status: 'SUBMITTED'` and `!allowDuplicate`, if any `SUBMITTED`/`APPROVED` DSR exists for that `reportDate`, returns `409`:
  - `code: 'DUPLICATE_REPORT'` if `summaryEn` & `summaryTa` are identical
  - `code: 'DUPLICATE_REPORT_DATE'` otherwise
  - Includes `existingReportId`; user may confirm and re-POST with `allowDuplicate: true`.
- **6 Bilingual Predefined Phrases (`PREDEFINED_SITE_PHRASES`)**:
  1. `concrete_done`: `"Concrete pouring completed as per mix design"` / `"கான்கிரீட் ஊற்றும் பணி திட்டப்படி முடிந்தது"`
  2. `excavation_progress`: `"Excavation work in progress"` / `"மண் அகழ்வு பணி நடைபெற்று வருகிறது"`
  3. `rain_delay`: `"Work slowed due to rain / wet ground"` / `"மழை காரணமாக பணி தாமதமானது"`
  4. `material_shortage`: `"Material shortage reported at site"` / `"தளத்தில் பொருட்கள் பற்றாக்குறை உள்ளது"`
  5. `equipment_issue`: `"Machinery breakdown / maintenance needed"` / `"இயந்திரம் பழுது / பராமரிப்பு தேவை"`
  6. `quality_ok`: `"Quality check and slump/cube test passed"` / `"தர சோதனை வெற்றிகரமாக முடிந்தது"`
- **Upload Security & Storage (`siteReports.routes.ts`)**:
  - Disk directories: `<UPLOAD_DIR>/site-reports/` and `thumbnails/`. UUID v4 filenames (`${uuidv4()}${ext}`).
  - Limits: `15 MiB` per file, max `2` files (`file` + optional `thumbnail`).
  - Photo MIMEs: `image/jpeg`, `image/jpg`, `image/png`, `image/webp` (exts `.jpg`, `.jpeg`, `.png`, `.webp`).
  - Audio MIMEs: `audio/webm`, `audio/ogg`, `audio/mp4`, `audio/mpeg`, `audio/mp3`, `audio/wav`, `audio/x-wav`, `audio/x-m4a`, `audio/aac` (exts `.webm`, `.ogg`, `.m4a`, `.mp4`, `.mp3`, `.wav`, `.aac`).
  - MIME normalized by splitting `;` (`audio/webm;codecs=opus` → `audio/webm`). **No magic-byte sniffing, no video uploads.**
  - Computes streaming **SHA-256 checksum** of main file, exposed as HTTP `ETag` on serve (`Cache-Control: private, max-age=86400`).
  - Path traversal protection via `path.basename` + `safePath.startsWith(targetDir + path.sep)`.
  - GPS bounds checked silently: `|lat| <= 90`, `|lng| <= 180`, `accuracy >= 0`. Invalid `category` silently falls back to `GENERAL`.
  - No server-side STT engine (`GET /stt-status` reports `WEB_SPEECH_API` + `Boolean(process.env.STT_API_URL)`).
- **Client-Side Media Pipeline (`imageUtils.ts`, `useSpeechDictation.ts`, `useVoiceNoteRecorder.ts`)**:
  - Photo validation rejects `size <= 0`, `size > 15 MB`, or both invalid MIME and extension.
  - Decode timeout: `2,500 ms`. Always creates JPEG thumbnail (max edge `480px`, quality `0.8`) if 2D canvas exists. Compresses files `> 2.5 MB` to max edge `2200px` (quality `0.88`, WebP kept as WebP, **large PNGs re-encoded as JPEG**), used only if smaller. Returns original `naturalWidth`/`naturalHeight`. **No EXIF parsing, watermarking, or pixel overlay.**
  - GPS: `enableHighAccuracy: true`, `timeout: 4000`, `maximumAge: 60000`, rounded lat/lng `7` dp, accuracy `2` dp.
  - Web Speech API: `en-IN` | `ta-IN` | `mixed` (primary locale `ta-IN` or `en-IN`), `continuous: true`, `interimResults: true`, `maxAlternatives: 1`. Pre-flight `getUserMedia({ audio: true })` check. Dedup by `processedIndicesRef` Set + identical-chunk `< 1500 ms` guard. Auto-inserts `'. '` before capitalized new sentence chunks. No auto-restart on `onend`.
  - `MediaRecorder`: MIME priority `audio/webm;codecs=opus` → `audio/webm` → `audio/mp4` → `audio/ogg;codecs=opus` → `audio/ogg`; 250 ms timeslice; 1 s UI timer; pause/resume if supported; **no max duration or bitrate cap**. Mutual exclusion with Speech Dictation enforced in `SiteReportsPage`.

---

### 5.4 Digital Measurement Book (MB) & Evidence Linking (`measurements.routes.ts`)
- Formula (when `quantity` omitted and any of `nos`, `length`, `breadth`, `depth` is `!== undefined`):
  ```ts
  quantity = Math.round((nos ?? 1) * (length ?? 1) * (breadth ?? 1) * (depth ?? 1) * 10000) / 10000;
  ```
  Requires `quantity > 0`. *(Quirk: `null` values count as `!== undefined` and coerce to `1`; frontend `recalcQty` also treats `0` as `1` via `|| 1`.)*
- Lifecycle: `DRAFT` → `VERIFIED` (requires `measurement:verify`, blocks if already `BILLED`) → `BILLED` (auto-updated when linked in `POST /billing/.../ra-bills`).
- Photo evidence (`MeasurementPhotoEvidence`): visual reference only (`PHOTO` attachments from same project, max `20` on create, upserted on `[measurementId, attachmentId]`). Unlinking deletes only the join row, never the archived photo.

---

### 5.5 RA Billing Calculator, Workflow State Machine & Exporters

#### A. Exact Math (`billingCalculator.ts` — pure JS `number` math, NO `Decimal.js`)
```ts
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const r4 = (n: number) => Math.round((n + Number.EPSILON) * 10000) / 10000;

// Per line:
qtyUptoDate = r4(qtyUptoPrev + qtyThisBill)
qtyBalance  = r4(plannedQuantity - qtyUptoDate)
amtUptoPrev = r2(qtyUptoPrev * unitRate)
amtThisBill = r2(qtyThisBill * unitRate)
amtUptoDate = r2(qtyUptoDate * unitRate)
plannedAmt  = r2(plannedQuantity * unitRate)
amtBalance  = r2(plannedAmt - amtUptoDate)

// Rollup (standard lines exclude isNonBoq === true):
basicUptoPrev    = r2(sum(standardLines.amtUptoPrev))
basicThisBill    = r2(sum(standardLines.amtThisBill))
basicUptoDate    = r2(basicUptoPrev + basicThisBill)
escalationAmount = config.escalationEnabled ? r2(input.escalationAmount ?? 0) : 0  // route guard!
nonBoqThisBill   = r2(sum(nonBoqLines.amtThisBill))
extraItemsAmount = r2((input.extraItemsAmount ?? 0) + nonBoqThisBill)
taxableValue     = r2(basicThisBill + escalationAmount + extraItemsAmount)

// Exclusive GST on taxableValue:
if (taxMode === 'INTRA_STATE'):
  sgstAmount = r2(taxableValue * sgstPct / 100)
  cgstAmount = r2(taxableValue * cgstPct / 100)
  igstAmount = 0
else (INTER_STATE):
  sgstAmount = 0; cgstAmount = 0
  igstAmount = r2(taxableValue * igstPct / 100)
grossAmount = r2(taxableValue + sgstAmount + cgstAmount + igstAmount)

// Deductions:
retentionBasis   = retentionBase === 'GROSS' ? grossAmount : taxableValue
retentionAmount  = r2(retentionBasis * retentionPct / 100)
tdsAmount        = r2(taxableValue * tdsPct / 100)         // ALWAYS on taxableValue
labourCessAmount = r2(taxableValue * labourCessPct / 100)  // ALWAYS on taxableValue
advanceRecovery  = input.advanceRecovery !== undefined
                     ? r2(input.advanceRecovery)
                     : r2(taxableValue * (advanceRecoveryPct ?? 0) / 100)
otherDeductions  = r2(input.otherDeductions ?? 0)
totalDeductions  = r2(retentionAmount + tdsAmount + labourCessAmount + advanceRecovery + otherDeductions)

netPayable = r2(grossAmount - totalDeductions)
```
*(No separate Security Deposit field exists; Retention serves that role.)*

#### B. RA Bill State Machine

```mermaid
stateDiagram-v2
  [*] --> BILLABLE: POST /ra-bills (rabill:create)
  BILLABLE --> SUBMITTED: POST /submit (rabill:submit)
  REJECTED --> SUBMITTED: POST /submit (rabill:submit)
  SUBMITTED --> APPROVED: POST /approve (pm or finance/admin approve)
  SUBMITTED --> REJECTED: POST /reject (rabill:comment)
  APPROVED --> PARTIALLY_PAID: POST /payment (totalPaid < target)
  APPROVED --> PAID: POST /payment (totalPaid >= target)
  PARTIALLY_PAID --> PARTIALLY_PAID: POST /payment (totalPaid < target)
  PARTIALLY_PAID --> PAID: POST /payment (totalPaid >= target)
```
- `targetAmt = certifiedAmount > 0 ? certifiedAmount : netPayable`.
- `POST /comment` records `RaBillApproval(action: INVESTOR_COMMENT)` without changing stage.
- **Guard note:** `/submit` enforces `stage IN {BILLABLE, REJECTED}`. **`/approve`, `/reject`, and `/payment` do NOT currently enforce prior-stage guards in backend code!**

#### C. Billing Exporters (`billingExporter.ts`)
1. **`generateAbstractTemplateExcel()`** (1 sheet `Abstract`, widths `[32,20,20,20]`): live Excel formulas (`=B6+C6`, `=SUM(B6:B8)`, `=C9*0.09`, `=C12*0.05`, `=C9*0.02`, `=C9*0.01`, `=C12-SUM(C13:C16)`).
2. **`generateRaBillExcel(bill)`** (raw values, no formulas):
   - Sheet `Abstract` (widths `[34,18,18,18]`): header metadata + Basic, Escalation, Extra/Non-BOQ, SGST+CGST (or IGST), Gross, negative deduction rows, `NET PAYABLE`.
   - Sheet `BOQ_Items` (11 cols, widths `[14,42,10,14,14,14,14,14,14,16,16]`): `Item Code`, `Description`, `Unit`, `Planned Qty`, `Rate`, `Qty Upto Prev`, `Qty This Bill`, `Qty Upto Date`, `Balance Qty`, `Amt This Bill`, `Amt Upto Date`.
3. **`generateRaBillPdf(bill)`** (PDFKit A4, margin `40`): header block + two-column abstract summary (`INR` en-IN 2 dp) + line items list (**truncated to first 35 items**, `description.slice(0, 48)`).

---

### 5.6 Unified Company Pool & Project Inventory Ledger (`inventoryLedger.ts`)

- **Costing method**: **Weighted-average inbound rate** (NO FIFO).
- **Immutability**: All summary helpers skip rows where `isReversed === true || movementType === 'REVERSAL'`. Corrections insert a compensating `REVERSAL` row (`-quantityDelta`, `-totalCost`, `reversedTransactionId: orig.id`) and flag `orig.isReversed = true`.
- **Rounding**: quantities `r3` (3 dp), currency/rates `r2` (2 dp).

#### A. Sign Convention (`normalizeLedgerDelta(movementType, quantity)`)
| Movement Type | Stored `quantityDelta` Sign | Notes |
| --- | :---: | --- |
| `OPENING`, `GRN_RECEIPT`, `ALLOCATE`, `SITE_RECEIPT`, `RETURN` | **`+abs(qty)`** | **Critical:** `RETURN` is stored positive; direction comes from `fromProjectId`/`toProjectId`! |
| `SITE_ISSUE`, `WASTE` | **`-abs(qty)`** | Always negative |
| `TRANSFER`, `RECONCILIATION_ADJ`, `REVERSAL` | **sign preserved (`r3(qty)`)** | `TRANSFER` uses `fromProjectId` / `toProjectId` when called with positive qty |

#### B. The Three Stock Summary Equations

1. **Project-Direct Stock (`computeStockSummary(entries)`)** — used for project-owned materials (and rate/cost rollups):
   - `currentStock = r3(sum(quantityDelta))` *(note: `RETURN` is `+`, adding back to site store)*
   - `inboundQty = sum(OPENING + GRN_RECEIPT + SITE_RECEIPT)`, `inboundValue = sum(cost)`
   - `avgUnitRate = inboundQty > 0 ? r2(inboundValue / inboundQty) : 0`
   - `wastePct = (issuedQty + wastedQty) > 0 ? r2(wastedQty / (issuedQty + wastedQty) * 100) : 0`

2. **Company Central Pool (`computeCompanyPoolSummary(entries)`)** — for `Material.projectId === null`:
   - `purchased`: rows with `!projectId && movementType IN {OPENING, GRN_RECEIPT}`
   - `allocatedOut`: all `ALLOCATE` rows
   - `returnedToCompany`: rows with `movementType IN {RETURN, TRANSFER} && fromProjectId && !toProjectId`
   - `reconciled`: rows with `!projectId && movementType === RECONCILIATION_ADJ` (signed)
   - **`companyRemainingQty = r3(purchased - allocatedOut + returnedToCompany + reconciled)`**
   - `avgUnitRate = purchased > 0 ? r2(purchasedVal / purchased) : 0`

3. **Project View of Pool Material (`computeProjectPoolMaterialSummary(entries, projectId)`)**:
   - Filters rows where `projectId`, `toProjectId`, or `fromProjectId` matches target project.
   - `allocatedQty` = `ALLOCATE` (`projectId` or `toProjectId` matches)
   - `siteReceivedQty` = `SITE_RECEIPT` (`projectId` matches)
   - `directReceivedQty` = `OPENING`/`GRN_RECEIPT` (`projectId` matches) + `TRANSFER` (`toProjectId` matches)
   - `transferredOutQty` = `TRANSFER` (`fromProjectId` matches, `else if` after `toProjectId`)
   - `consumedQty` = `SITE_ISSUE`; `returnedQty` = `RETURN` (`projectId` or `fromProjectId` matches); `wastedQty` = `WASTE`; `reconciledDelta` = signed `RECONCILIATION_ADJ`
   - **`receivedQty = r3(directReceivedQty + siteReceivedQty)`**
   - **`remainingQty = r3(receivedQty - consumedQty - returnedQty - transferredOutQty - wastedQty + reconciledDelta)`** *(note: `RETURN` is subtracted from project!)*
   - **`deliveryDiscrepancyQty = allocatedQty > 0 ? r3(allocatedQty - siteReceivedQty) : 0`**
   - `hasDiscrepancyAlert = Math.abs(deliveryDiscrepancyQty) > 0.001`

#### C. GRN Quality, Guards & Atomic Reversal
- `determineGrnQualityStatus(delivered, accepted, rejected)`: throws if `accepted + rejected > delivered + 0.0001`; `accepted <= 0 && rejected > 0` → `REJECTED`; `rejected > 0 || accepted < delivered` → `PARTIAL`; else `ACCEPTED`.
- PO over-delivery guard: `alreadyAccepted + acceptedQty <= orderedQty + 0.001`. After GRN, PO becomes `COMPLETED` if every line has `accepted >= orderedQty - 0.001`, else `PARTIAL_RECEIVED`.
- `SITE_RECEIPT` cap (pool material): `receivedQty + qty <= allocatedQty + 0.001`.
- Negative-stock guards (inside `Serializable` tx + `FOR UPDATE Material`): block over-allocation from pool, over-transfer from source, over-issue/waste/pool-return from project (`+ 0.001` float tolerance).
- **Atomic Reversal (`POST /api/pool/transactions/:txId/reverse`)**: simulates marking `tx.isReversed = true` against ALL ledger rows for the material; aborts `400` if `companyRemainingQty < -0.001` OR target project `remainingQty < -0.001`. Marks original reversed and inserts compensating `REVERSAL` row. *(Does NOT revert `ProjectMaterialAllocation`, `GoodsReceiptNote`, or `PurchaseOrder` status.)*
- **`computeSparePartStock(entries, fallbackStockQty)`**: if ledger empty returns `r2(fallbackStockQty)`, else `r2(sum(quantityDelta))` (does not filter `isReversed`).

---

### 5.7 Fleet, Equipment Custody & Maintenance (`fleetMetrics.ts`, `poolEquipment.routes.ts`)

```mermaid
stateDiagram-v2
  [*] --> ACTIVE: POST /pool/equipment
  ACTIVE --> MAINTENANCE: PATCH status / POST maintenance(IN_PROGRESS)\n[auto-release -> RELEASED_MAINTENANCE]
  ACTIVE --> BROKEN: PATCH status\n[auto-release -> RELEASED_BROKEN]
  ACTIVE --> IDLE: PATCH status\n[auto-release -> COMPLETED]
  ACTIVE --> RETIRED: PATCH status\n[auto-release -> COMPLETED]
  MAINTENANCE --> ACTIVE: PATCH status / POST maintenance(COMPLETED)
  BROKEN --> ACTIVE: PATCH status / POST maintenance(COMPLETED)
  IDLE --> ACTIVE: PATCH status
  RETIRED --> ACTIVE: PATCH status (no transition whitelist)
```

- **Double-booking check (`datesOverlap`)**: `effectiveEnd = d ? d.getTime() : Number.MAX_SAFE_INTEGER`; overlaps iff `aStart <= effectiveBEnd && bStart <= effectiveAEnd` (inclusive endpoints). Executed under `Serializable` + `FOR UPDATE Equipment` → `409`.
- **Utilization (`computeEquipmentUtilization(logs)`)**: `totalHours = prod + idle + down`; `utilizationPct = totalHours > 0 ? r2(prod / totalHours * 100) : 0`; `downtimePct = totalHours > 0 ? r2(down / totalHours * 100) : 0`. *(No fuel efficiency L/hr, km/L, odometer, or depreciation math exists.)*
- **Preventive Service Alert (`isServiceDue(current, next)`)**: `remaining = r2(next - current)`; `serviceDue = remaining <= 0`; `serviceWarning = remaining > 0 && remaining <= 25` (25-hr warning window).
- **Insurance Alert**: `insuranceExpiry - now <= 30 days` (also `true` if already expired).
- **Company Equipment Summary (`computeCompanyEquipmentSummary`)**: excludes `RETIRED` from `totalCount` (counted separately in `retiredCount`); priority per active asset: `MAINTENANCE` → `BROKEN` → `IDLE` → `hasActiveAlloc` (`allocatedCount`) → `availableCount`. Invariant: `totalCount = allocatedCount + availableCount + maintenanceCount + brokenCount + idleCount`; `unallocatedCount = max(0, totalCount - allocatedCount)`.
- **Rental/Op Cost**: `rentalOrOpCost = input ?? r2(productiveHours * hourlyRate)`. Meter increment: `productiveHours + idleHours` (excludes `downtimeHours`).

---

### 5.8 Manpower & Direct Site Expenses (`manpower.routes.ts`, `expenses.routes.ts`)
- **Manpower Wage Formula**:
  ```ts
  hourlyWage   = dailyWageRate / 8
  computedWage = Math.round(workerCount * (hoursWorked * hourlyWage + overtimeHours * hourlyWage * 1.5) * 100) / 100
  storedWage   = body.wageCost ?? computedWage  // explicit 0 preserved
  ```
- **Expenses**: 8 `ExpenseType` values (`MATERIAL`, `MANPOWER`, `MACHINERY`, `MOVEMENT`, `LAB_TESTING`, `CAMP_OVERHEAD`, `SUBCONTRACT`, `MISC`); statuses `PENDING`, `PARTIAL`, `PAID`.
  - `pendingDues` & `vendorDues`: sums full `amount` for every expense where `paymentStatus !== 'PAID'` (**`PARTIAL` counted at 100%!**).
  - `budgetOverrun = max(0, r2(totalAmount - plannedBudget))`; `isOverBudget = plannedBudget > 0 && totalAmount > plannedBudget`.

---

### 5.9 4M Analytics, EVM, S-Curve & Executive Summary Reports (`analyticsEngine.ts`, `analytics.routes.ts`, `reports.routes.ts`)

#### A. EVM Engine (`computeEvmMetrics`)
```ts
bac = max(0, r2(boqActiveTotal > 0 ? boqActiveTotal : (plannedBudget || contractValue || 0)))
pv  = sum(boqSchedules where periodEnd <= now)
      // Fallback ONLY if schedules.length === 0 && project.startDate && project.endDate:
      // pv = bac * clamp((now - start) / max(1, end - start), 0, 1)
ev  = sum(non-REJECTED raBills.basicThisBill) + sum(unbilled VERIFIED measurements.qty * boqItem.unitRate)
ac  = sum(projectExpenses.amount)
    + sum(|materialStockLedger.totalCost| for SITE_ISSUE & WASTE, non-reversed)
    + sum(manpowerLogs.wageCost)
    + sum(equipmentLogs.rentalOrOpCost + fuelCost)

sv  = r2(ev - pv)
cv  = r2(ev - ac)
spi = pv > 0 ? r3(ev / pv) : 1
cpi = ac > 0 ? r3(ev / ac) : 1
eac = cpi > 0 ? r2(bac / cpi) : bac    // uses 3-dp rounded cpi
etc = r2(max(0, eac - ac))
vac = r2(bac - eac)
percentComplete = bac > 0 ? r2(ev / bac * 100) : 0

statusFlag = (spi < 0.9 && cpi < 0.9) ? 'OVER_BUDGET_BEHIND'
           : (spi < 0.95 || cpi < 0.95) ? 'AT_RISK'
           : 'ON_TRACK'
```
*(No TCPI, burn rate, or forecasting alerts exist.)*

#### B. Monthly S-Curve
Bucketed by local-time `YYYY-MM`, sorted lexicographically, running cumulative sums (`r2`):
- `pvCumulative`: `boqSchedules` by `periodEnd`
- `evCumulative`: non-`REJECTED` `raBills.basicThisBill` by `billPeriodTo` *(note: unbilled verified measurements are excluded from `sCurve` even though included in `evm.ev`!)*
- `acCumulative`: expenses (`expenseDate`) + material issues/waste (`occurredAt`) + manpower (`logDate`) + equipment (`logDate`)
- `cashInCumulative`: `raBills.paidAmount` by `billPeriodTo`

#### C. 4M Breakdown
- **Material**: `effectiveRemaining`/`effectiveIssued`/`effectiveWasted` use `computeProjectPoolMaterialSummary` for pool items and `computeStockSummary` for owned items; `lowStockCount` counts `effectiveRemaining <= reorderLevel`. *(Quirk: `issuedCost`, `wastedCost`, and per-item `wastePct` always come from `computeStockSummary`.)*
- **Manpower**: `totalManHours = sum(workerCount * hoursWorked)`, `totalOvertimeHours`, `totalWageCost`, `byTrade` grouped by `workerRole.name`, `manHoursPerUnit = totalWorkUnitsExecuted > 0 ? r2(totalManHours / totalWorkUnitsExecuted) : 0`.
- **Machine**: `fleetUtilizationPct`, hours, fuel, op/maint cost, `serviceDueCount` across project-owned, actively assigned, OR logged equipment.
- **Method**: `dsrCount`, `workEntriesCount`, `avgCycleMinutes` (mean of `> 0`), `measurementCount`, `measurementVerificationRate` (`status !== 'DRAFT' / total * 100`), `raBillCount`, `billRejectionRate` (`REJECT approval rows / raBills.length * 100` — *can exceed 100% if a bill is rejected multiple times*).

#### D. Executive Summary Report KPIs (`reports.routes.ts`)
One report type (buffered in memory, no streaming, no audit log, no Excel formulas):
- `completionPct = plannedBoqTotal > 0 ? r2(executedBasic / plannedBoqTotal * 100) : 0`
- `netReceivableTotal = sum(certifiedAmount || netPayable)` across non-`REJECTED` RA bills
- `pendingReceivables = max(0, r2(netReceivableTotal - totalReceived))`
- `vendorDues = sum(expense.amount where paymentStatus !== 'PAID')`
- `costOverrun = max(0, r2(totalExpenses - plannedBudget))`
- `openPoCommitments = sum(open POs in {ISSUED, PARTIAL_RECEIVED})`
- `overdueMaintenance = equipment where currentMeterHours >= nextServiceHours`
- **Format inconsistencies**: CSV omits `plannedBoqTotal` & `contractValue`; PDF omits `plannedBoqTotal` & `executedBasic`; XLSX omits `contractValue`. Unknown `?format=` silently defaults to `xlsx`.

---

### 5.10 Offline-First PWA & Sync Engine (`sync.routes.ts`, `offline/db.ts`, `offline/syncService.ts`)
- Pull snapshot: `GET /api/sync/projects/:projectId/bootstrap` returns `{ project, boqItems (active), materials (project+touched pool), equipment (project+active assigned), workerRoles, phrases }`. *(No incremental pull/delta cursor exists.)*
- Push batch: `POST /api/sync/projects/:projectId/batch` accepts `1..100` mutations processed sequentially in `try/catch`, returning HTTP `200 { applied, deduplicated, conflicts, errors }`.
- Idempotency key: `clientSyncId` (`@unique` on `DailySiteReport`, `MeasurementEntry`, `MaterialStockLedger`, `ManpowerLog`, `EquipmentLog`). Cross-project collision returns an entry in `errors[]` (not HTTP `409`).
- **Conflict detection**: implemented **only for `DSR`**. If `conflictResolution !== 'CLIENT_WINS' && clientUpdatedAt > 0 && server.updatedAt > clientUpdatedAt`, pushed to `conflicts[]` with `serverRecord` and `clientPayload`. On `CLIENT_WINS`, only `weather`, `summaryEn`, `summaryTa` (truthy fallback `||`), and `clientUpdatedAt` are updated.
- Other 4 entities (`MEASUREMENT`, `STOCK_MOVEMENT`, `MANPOWER_LOG`, `EQUIPMENT_LOG`): deduplicate-only.
  - *Notable sync quirks:* `STOCK_MOVEMENT.totalCost` omits `standardRate` fallback; `MANPOWER_LOG` skips auto-wage calculation and ignores `notes`; `EQUIPMENT_LOG` does not increment `currentMeterHours`; batch endpoint checks `offline:sync` only (not per-entity permissions like `inventory:grn_issue`).

---

### 5.11 V2 → V3 Legacy Migration Engine & Rollback (`v2MigrationEngine.ts`, `migration/*.ts`)
- **Source**: MariaDB SQL dump (`INSERT INTO \`table\` VALUES (...);`), **no Excel import parser**, **no post-migration reconciliation check**.
- **Deterministic UUID v4-formatted IDs**: `sha256('v2:' + table + ':' + legacyId)` formatted `8-4-4xxx-8xxx-12`.
- **Enum mappings**:
  - Roles: `super_admin|admin→ADMIN`, `manager→PROJECT_MANAGER`, `engineer→SITE_ENGINEER`, `investor→INVESTOR`, else `FINANCIER`.
  - Org types: `main_contractor→MAIN_CONTRACTOR`, `subcontractor→SUBCONTRACTOR`, `owner→OWNER`, else `CONSULTANT`.
  - Project status: `planned→PLANNED`, `on_hold→ON_HOLD`, `completed→COMPLETED`, `cancelled→CANCELLED`, else `ONGOING`.
  - RA stage: `draft→BILLABLE`, `submitted|under_review→SUBMITTED`, `certified→APPROVED`, `paid→PAID`, `partially_paid→PARTIALLY_PAID`, else `BILLABLE`.
  - Expense type: `labour→MANPOWER`, `material→MATERIAL`, `equipment→MACHINERY`, `transport→MOVEMENT`, `overhead→CAMP_OVERHEAD`, else `MISC`.
- **14 Transformed Datasets (column indices `r[i]`, exact insertion order in 30s `$transaction`)**:
  1. `organizations` (`r[0..9]`, skips `r[5]`)
  2. `users` (`r[0..6]`)
  3. `projects` (`r[0..12]`, skips `r[6]`; `plannedBudget = 0.9 * cv`, `plannedProfit = 0.1 * cv`; `ROADS` if name contains `'road'` or code contains `'TKTR'`, else `OTHER`; creates default `billingConfig`; tags `migrationBatchId`)
  4. `project_contracts` (`r[0..9]`, skips `r[7..8]`)
  5. Derived `boqVersions` (1 per project: v1 `'V2 Migrated Baseline'`, `isBaseline: true`, `isActive: true`)
  6. `boq_items` (`r[0..12]`, skips `r[10..11]`)
  7. `ra_bills` (`r[0..28]`, skips `r[14,16,18,20,25,26]`)
  8. `ra_bill_items` (`r[0..12]`, skips `r[9..10]`, deduped by `${raBillId}:${boqItemId}`)
  9. `measurements` (`r[0..15]`, skips `r[1]`, hardcoded `status: BILLED`, skips if `!projectId`)
  10. `investors` (`r[0..7]`, skips `r[6]`)
  11. `investments` (`r[0..11]`, skips `r[8,10]`)
  12. `project_expenses` (`r[0..10]`, skips `r[2,8]`)
  13. Derived unified `poolMaterials` + **4 `MaterialStockLedger` rows per `MATERIAL` expense** (`code: 'V2-' + slug(category,30)`, `unit: 'LOT'`, `referenceType: 'V2_MIGRATION'`, `unitRate = totalCost = exp.amount`): `OPENING (+1, pool)` → `ALLOCATE (+1, proj)` → `SITE_RECEIPT (+1, proj)` → `SITE_ISSUE (-1, proj)`. Net stock = `0`, consumed cost = exact parity with legacy `MATERIAL` expenses.
  14. Derived `poolEquipment` from `MACHINERY` expenses (`assetCode: 'V2-' + slug(category,30)`, `ownership: RENTED`, `status: ACTIVE`, `projectId: null`).
- **CLIs**:
  - `npx tsx migration/migrate_v2_to_v3.ts [--dry-run] [sqlPath]` (defaults to `migration/v2_legacy/database_backup_utf8.sql`; dry-run performs zero DB writes).
  - `npx tsx migration/rollback_v2_migration.ts <batchId>` (deletes `Project` rows from `summary.projectIds` via cascade, marks batch `ROLLED_BACK`; **leaves orgs, users, investors, global pool materials/equipment, and `OPENING` ledger rows untouched**).

---

## 6. Complete REST API Reference (All 15 Modules)

All endpoints (except `/api/health`, `/api/auth/login`, `/api/auth/refresh`, `/api/auth/logout`) require `Authorization: Bearer <accessToken>` (`authenticate`). Errors follow `{ success: false, error: string, details?: [...] }`.

### 6.1 Health (`app.ts`)
| Method & Path | Auth | Response |
| --- | --- | --- |
| `GET /api/health` | Public (under `apiRateLimiter`) | `200 { success: true, service: 'BillX V3 API', version: '3.0.0', timestamp }` |

### 6.2 Auth, Users, Orgs & Dynamic Permissions (`/api/auth`) — 12 Endpoints
| Method & Path | Middleware / Perm | Body / Params (Zod) | Logic, Audit & Errors | Response |
| --- | --- | --- | --- | --- |
| `POST /login` | `authRateLimiter` | `email`, `password` (1..200) | Lowercases/trims email; checks `isActive` & bcrypt; updates `lastLoginAt` + creates SHA-256 `RefreshToken` (+7d); sets `billx_refresh` & `billx_csrf` cookies; audits `AUTH_LOGIN_SUCCESS` / `AUTH_LOGIN_FAILED` | `200 { success, accessToken, csrfToken, user: { ..., permissions } }` / `401` |
| `POST /refresh` | `authRateLimiter`, `verifyCsrfDoubleSubmit` | Cookie `billx_refresh` or body `refreshToken` | Verifies active unrevoked unexpired hash; rotates refresh token (`revokedAt=now`, inserts new); updates `billx_refresh` cookie *(does not rotate CSRF cookie)* | `200 { success, accessToken }` / `401` / `403` |
| `POST /logout` | `verifyCsrfDoubleSubmit` | Cookie `billx_refresh` | Revokes refresh token hash if present; clears `billx_refresh` & `billx_csrf` cookies (`path: '/api/auth'`) | `200 { success: true }` |
| `GET /me` | `authenticate` | — | Returns profile + effective `permissions` + `projectMemberships` | `200 { success, data }` / `404` |
| `PATCH /me/preferences` | `authenticate` | `preferredLanguage: 'en' \| 'ta'` | Updates current user's language | `200 { success, data: { id, preferredLanguage } }` |
| `GET /users` | `admin:users:manage` | — | Lists all users (`createdAt desc`) with `organization` & `projectMembers.project` | `200 { success, data }` |
| `POST /users` | `admin:users:manage` | `name`, `email`, `password (min 8)`, `role`, `organizationId (uuid)`, `preferredLanguage ('en')` | Duplicate email → `409`; bcrypt 12 rounds; audits `USER_CREATED` | `201 { success, data }` / `409` |
| `PATCH /users/:userId` | `admin:users:manage` | Params `userId (uuid)`; partial `name, role, organizationId, isActive, preferredLanguage` | Audits `USER_ROLE_CHANGED` or `USER_UPDATED` with before/after | `200 { success, data }` / `404` |
| `GET /permissions` | `admin:roles:manage` | — | Returns `{ permissions: ALL_PERMISSIONS[44], matrix: Record<Role, Record<Perm, bool>> }` | `200 { success, data }` |
| `PUT /permissions` | `admin:roles:manage` | `role`, `permission (enum 44)`, `allowed (bool)` | Upserts `RolePermission` override; audits `PERMISSION_MATRIX_UPDATED` | `200 { success, data }` |
| `GET /organizations` | `authenticate` | — | Lists active orgs (`name asc`) | `200 { success, data }` |
| `POST /organizations` | `admin:orgs:manage` | `name`, `orgType`, optional `panNumber, gstNumber, address, contactPerson, contactPhone, contactEmail` | Empty strings → `null`; audits `ORGANIZATION_CREATED` | `201 { success, data }` |

### 6.3 Audit Logs (`/api/audit`) — 2 Endpoints
| Method & Path | Perm / Scope | Query | Role Filtering & Notes | Response |
| --- | --- | --- | --- | --- |
| `GET /` | `audit:read` | `projectId?`, `action?` (case-insensitive contains), `status?`, `limit (1..200, default 50)` | `ADMIN`: unrestricted. `STOREKEEPER`: `resourceType IN [Material, MaterialStockLedger, ProjectMaterialAllocation, Equipment, EquipmentAssignment, EquipmentMaintenance, SparePart, PurchaseRequisition, PurchaseOrder, GoodsReceiptNote, Worker, ManpowerAllocation, Location]`. `FINANCIER`: `[RaBill, ProjectExpense, ProjectBillingConfig, ProjectContract, Project]`. Others: restricted to `ProjectMember` IDs (`403` if foreign `projectId`; *does not check Investor funded investments*). No pagination/export/redaction. | `200 { success, data }` |
| `GET /projects/:projectId` | `audit:read`, Scope | — | Hard cap `take: 100`, ordered `createdAt desc`, includes `actor`. *(Skips Storekeeper/Financier `resourceType` filters.)* | `200 { success, data }` |

### 6.4 Projects (`/api/projects`) — 8 Endpoints
| Method & Path | Perm / Scope | Validation / Body | Logic & Notes | Response |
| --- | --- | --- | --- | --- |
| `GET /` | `project:read` | — | `ADMIN`/`STOREKEEPER`/`FINANCIER` see all; others see assigned (`INVESTOR` also funded). Computes `totalReceived`, `totalCertified`, `totalExpenses`, `budgetUsedPct`, `counts`. **Masks financials for `STOREKEEPER`.** | `200 { success, data }` |
| `POST /` | `project:create` | `code`, `name`, `projectType ('ROADS')`, `contractValue`, `plannedProfit`, optional `location, clientName, workOrderNumber, workOrderDate, startDate, endDate, status ('PLANNED'), description, contractorOrgId, billingConfig` | `plannedProfit > contractValue` → `400`; dup `code` → `409`; atomic tx creates `Project`, `ProjectBillingConfig`, creator `ProjectMember`, `MAIN` `ProjectContract`, 4 bilingual `WorkerRole`s, `AuditLog(PROJECT_CREATED)` | `201 { success, data }` |
| `GET /:projectId` | `project:read`, Scope | — | Includes `billingConfig`, `contracts`, `members`, `boqVersions`. **Masks financials/contracts for `STOREKEEPER`.** | `200 { success, data }` |
| `PUT /:projectId` | `project:update`, Scope | Partial create schema (omits `code`) | Recomputes `plannedBudget`; rejects `plannedProfit > contractValue`; audits `PROJECT_UPDATED`. *(Ignores `billingConfig` & `contractorOrgId` on body.)* | `200 { success, data }` |
| `PUT /:projectId/billing-config` | `billing:config:manage`, Scope | `taxMode, sgstPct(0..28), cgstPct(0..28), igstPct(0..28), retentionPct(0..25), retentionBase, tdsPct(0..20), labourCessPct(0..10), escalationEnabled, advanceRecoveryPct(0..50)` | Upserts `ProjectBillingConfig`; audits `BILLING_CONFIG_UPDATED` | `200 { success, data }` |
| `GET /:projectId/members` | `project:read`, Scope | — | Lists members with `user { id, name, email, role }` | `200 { success, data }` |
| `POST /:projectId/members` | `project:members:manage`, Scope | `userId (uuid)`, `roleInProject?` | Upserts `[projectId, userId]`; audits `PROJECT_MEMBER_ASSIGNED` | `201 { success, data }` |
| `DELETE /:projectId/members/:userId` | `project:members:manage`, Scope | — | Deletes membership; audits `PROJECT_MEMBER_REMOVED` | `200 { success: true }` |

### 6.5 BOQ & Templates (`/api/boq`) — 10 Endpoints
| Method & Path | Perm / Scope | Body / Query / Upload | Logic & Response |
| --- | --- | --- | --- |
| `GET /default-sections/:projectType` | `authenticate` | Params `projectType` enum | `200 { success, projectType, data: DefaultBoqSection[] }` |
| `GET /catalog` | `authenticate` | Query `projectType?` | DB `StandardWorkCatalog` (fallback to in-memory `STANDARD_WORK_CATALOG`) + `IS1200_UNITS` |
| `GET /templates/:projectType` | `authenticate` | Params `projectType` enum | Downloads `BillX_V3_BOQ_Template_${projectType}.xlsx` (3 sheets) |
| `GET /projects/:projectId/versions` | `boq:read`, Scope | — | Lists versions (`versionNumber desc`) with `_count.items` |
| `GET /projects/:projectId/items` | `boq:read`, Scope | Query `versionId?` | Foreign/missing `versionId` → `404`; computes `qtyUptoPrev`, `qtyThisPeriod` (unbilled `VERIFIED` MB), `qtyUptoDate`, `qtyBalance`, `amt*`, `completionPct` |
| `POST /projects/:projectId/inspect-columns` | `boq:write`, Scope | Multipart `.xlsx` (20 MB memory), optional `sheetName`, `headerRowIdx` | Returns detected sheet, header row, headers, `suggestedMapping`, up to 8 `sampleRows` |
| `POST /projects/:projectId/parse` | `boq:write`, Scope | Multipart `.xlsx` + optional JSON `columnMapping` | Runs `parseBoqWorkbook`; returns `{ sheetName, totalRowsScanned, items, sections, issues, hasBlockingErrors, hasAmbiguities, totalPlannedAmount }` |
| `POST /projects/:projectId/commit` | `boq:write`, Scope | `label`, `sourceFileName?`, `makeBaseline (true)`, `items[min 1]` | `saveBoqVersionInTransaction` (`BOQ_VERSION_COMMITTED`), generates monthly `BoqSchedule` rows; `201` |
| `POST /projects/:projectId/manual-save` | `boq:write`, Scope | `label`, `makeBaseline (true)`, `sections[min 1]{code?, title, items[min 1]}` | Flattens & calls `saveBoqVersionInTransaction` (`BOQ_MANUAL_SAVED`, `sourceFileName: 'Manual In-App BOQ Editor'`); `201` |
| `POST /projects/:projectId/versions/:versionId/lock` | `boq:baseline:lock`, Scope | — | Sets `isBaseline: true`; audits `BOQ_BASELINE_LOCKED` |

### 6.6 Daily Site Reports & Media Archive (`/api/site-reports`) — 12 Endpoints
| Method & Path | Perm / Scope | Body / Query / Upload | Logic, Guards & Response |
| --- | --- | --- | --- |
| `GET /phrases` | `authenticate` | — | Returns 6 bilingual `PREDEFINED_SITE_PHRASES` |
| `GET /stt-status` | `authenticate` | — | `{ engine: 'WEB_SPEECH_API', serverSttConfigured: bool, supportedLanguages: [en-IN, ta-IN], notes }` |
| `GET /projects/:projectId` | `dsr:read`, Scope | Query `status?` | Lists DSRs (`reportDate desc, createdAt desc`) with `workEntries`, `attachments`, `_count.measurements` |
| `GET /projects/:projectId/photos` | `dsr:read`, Scope | `dateFrom?`, `dateTo?`, `boqItemId?`, `reportId?`, `category?`, `q?`, `page (1)`, `limit (1..60, default 24)` | Paginated `PHOTO` gallery searching caption/fileName/BOQ/summary; includes linked `measurementEvidence` |
| `GET /projects/:projectId/:reportId` | `dsr:read`, Scope | — | Full report including linked `measurements`; `404` if missing |
| `POST /projects/:projectId` | `dsr:write`, Scope | `reportDate (strict YYYY-MM-DD)`, `weather?`, `summaryEn?`, `summaryTa?`, `predefinedTags[]`, `status ('DRAFT'\|'SUBMITTED')`, `allowDuplicate (false)`, `clientSyncId?`, `clientUpdatedAt?`, `workEntries[]` | Idempotent via `clientSyncId` (cross-proj → `409`, same-proj → `200 deduplicated`); validates BOQ items; duplicate date guard → `409 DUPLICATE_REPORT` / `DUPLICATE_REPORT_DATE`; audits `DSR_DRAFT_SAVED`/`DSR_CREATED`; `201` |
| `PATCH /projects/:projectId/:reportId` | `dsr:write`, Scope | Partial scalar fields + optional `workEntries[]` | Blocks `APPROVED` (`400`); blocks `SITE_ENGINEER` editing `SUBMITTED` (`403`); replaces `workEntries` if array provided; audits `DSR_UPDATED` |
| `POST /projects/:projectId/:reportId/attachments` | `dsr:write`, Scope | Multipart `file` (1, 15 MiB) + optional `thumbnail` (1), optional `caption, category, boqItemId, gpsLat, gpsLng, gpsAccuracy, width, height, capturedAt, transcript` | Validates BOQ in project; computes SHA-256; stores `PHOTO` or `VOICE_NOTE` (no status lock — allows attaching to `APPROVED`!); audits `DSR_PHOTO_ATTACHED`/`DSR_VOICE_ATTACHED`; unlinks files on error; `201` |
| `PATCH /projects/:projectId/attachments/:attachmentId` | `dsr:write`, Scope | `caption?`, `category?`, `boqItemId?`, `transcript?` | Updates metadata *(no report status check, no audit log)* |
| `DELETE /projects/:projectId/attachments/:attachmentId` | `dsr:write`, Scope | — | Blocks if `report.status !== DRAFT` (`400` permanent archive); orphan attachments (`reportId: null`) allowed; deletes DB then unlinks disk + thumb; audits `DSR_DRAFT_ATTACHMENT_REMOVED` |
| `GET /projects/:projectId/attachments/:attachmentId/file` | `dsr:read`, Scope | Query `variant=thumb`, `download=1` | Traversal-safe serve; `ETag: "<sha256>"` (full file), `Cache-Control: private, max-age=86400`, `inline` or `attachment`; falls back to original if thumb missing. *(Hardcodes `image/jpeg` for thumbs.)* |
| `PATCH /projects/:projectId/:reportId/approve` | `dsr:approve`, Scope | — | Sets `APPROVED`, `approvedById`, `approvedAt`; audits `DSR_APPROVED` *(no prior-status guard)* |

### 6.7 Digital Measurement Book (`/api/measurements`) — 5 Endpoints
| Method & Path | Perm / Scope | Body / Query | Logic & Response |
| --- | --- | --- | --- |
| `GET /projects/:projectId` | `measurement:read`, Scope | Query `boqItemId?`, `status?` | Ordered `measurementDate desc, serialNo asc` with `boqItem`, `raBill`, `report`, `photoEvidence` |
| `POST /projects/:projectId` | `measurement:write`, Scope | `boqItemId`, `reportId?`, `serialNo?`, `measurementDate`, `rfiNumber?`, `description?`, `locationFrom?`, `locationTo?`, `side?`, `nos?`, `length?`, `breadth?`, `depth?`, `quantity?`, `remarks?`, `clientSyncId?`, `evidenceAttachments (max 20)` | Idempotent on `clientSyncId`; validates BOQ, optional DSR, and `PHOTO` attachments in project; auto-computes `N×L×B×D` (`> 0` required); creates `DRAFT` + deduped evidence links; audits `MEASUREMENT_RECORDED`; `201` |
| `POST /projects/:projectId/:measurementId/evidence` | `measurement:write`, Scope | `attachmentId (uuid)`, `annotation? (max 500)` | Upserts `[measurementId, attachmentId]` for `PHOTO` in same project; audits `MEASUREMENT_PHOTO_EVIDENCE_LINKED`; `201` |
| `DELETE /projects/:projectId/:measurementId/evidence/:evidenceId` | `measurement:write`, Scope | — | Unlinks join row only; audits `MEASUREMENT_PHOTO_EVIDENCE_UNLINKED` |
| `PATCH /projects/:projectId/:measurementId/verify` | `measurement:verify`, Scope | — | Blocks `BILLED` (`400`); sets `VERIFIED`, `verifiedById`; audits `MEASUREMENT_VERIFIED` |

### 6.8 Running Account Billing (`/api/billing`) — 11 Endpoints
| Method & Path | Perm / Scope | Body | Logic & Response |
| --- | --- | --- | --- |
| `GET /abstract-template` | `authenticate` | — | Downloads `BillX_V3_RA_Abstract_Template.xlsx` (live formulas) |
| `GET /projects/:projectId/ra-bills` | `rabill:read`, Scope | — | Ordered `raNumber asc` with `contract.organization`, `_count { items, measurements }` |
| `GET /projects/:projectId/ra-bills/:raBillId` | `rabill:read`, Scope | — | Full bill with `project`, `contract`, `items.boqItem`, `measurements`, `approvals` |
| `POST /projects/:projectId/ra-bills` | `rabill:create`, Scope | `contractId?`, `raNumber?`, `raCode?`, `billPeriodFrom`, `billPeriodTo`, `escalationAmount (0)`, `extraItemsAmount (0)`, `advanceRecovery?`, `otherDeductions (0)`, `items[min 1]{boqItemId, qtyThisBill, unitRate?, measurementIds?}` | Validates contract, BOQ items & `measurementIds` in project *(does not verify `VERIFIED`/unbilled status)*; computes prior qty from non-`REJECTED` bills; runs `calculateRaBillTotals` (forces escalation `0` if `!escalationEnabled`); auto-numbers `RA-01`.. outside tx; marks linked measurements `BILLED`; audits `RA_BILL_CREATED`; `201` |
| `POST /projects/:projectId/ra-bills/:raBillId/submit` | `rabill:submit`, Scope | — | Guards `stage IN {BILLABLE, REJECTED}`; sets `SUBMITTED`; inserts `RaBillApproval(SUBMIT)` *(no `AuditLog`)* |
| `POST /projects/:projectId/ra-bills/:raBillId/approve` | Dynamic + Scope | `certifiedAmount?`, `comment?` | `INVESTOR`/`FINANCIER`/`ADMIN` checks `rabill:finance:approve` → `FINANCE_APPROVE`; others check `rabill:pm:approve` → `PM_APPROVE`. Sets `APPROVED`; audits `RA_BILL_APPROVED`. *(No prior-stage guard.)* |
| `POST /projects/:projectId/ra-bills/:raBillId/comment` | `rabill:comment`, Scope | `comment (1..1000)` | Inserts `RaBillApproval(INVESTOR_COMMENT)`, stage unchanged; `201` |
| `POST /projects/:projectId/ra-bills/:raBillId/reject` | `rabill:comment`, Scope | `comment (1..1000)` | Sets `REJECTED`; logs `RaBillApproval(REJECT)` + `AuditLog(RA_BILL_REJECTED)`. *(No prior-stage guard.)* |
| `POST /projects/:projectId/ra-bills/:raBillId/payment` | `rabill:payment:record`, Scope | `paymentAmount (>0)`, `comment?` | `totalPaid = paidAmount + paymentAmount`; `PAID` if `>= (certifiedAmount > 0 ? certifiedAmount : netPayable)` else `PARTIALLY_PAID`; logs `RECORD_PAYMENT` + `RA_BILL_PAYMENT_RECORDED`. *(No prior-stage guard.)* |
| `GET /projects/:projectId/ra-bills/:raBillId/export/excel` | `rabill:read`, Scope | — | Downloads `${project.code}_${raCode}.xlsx` (`Abstract` + `BOQ_Items`) |
| `GET /projects/:projectId/ra-bills/:raBillId/export/pdf` | `rabill:read`, Scope | — | Downloads `${project.code}_${raCode}.pdf` (A4, first 35 items) |

### 6.9 Project Inventory & Procurement (`/api/inventory`) — 16 Endpoints
All require `authenticate` + `requireProjectScope('projectId')`.

| Method & Path | Perm | Body / Query | Logic & Notes |
| --- | --- | --- | --- |
| `GET /projects/:projectId/vendors` | `inventory:read` | — | Project + company-wide (`projectId: null`) vendors (`name asc`) |
| `POST /projects/:projectId/vendors` | `inventory:req_po` | `name, gstNumber?, panNumber?, contactPerson?, phone?, email?, address?` | Creates project vendor; audits `VENDOR_CREATE`; `201` |
| `GET /projects/:projectId/materials` | `inventory:read` | — | Project-owned + touched pool materials; enriches with `isCompanyPool`, `currentStock`, `lowStock`, `summary`, `poolSummary`. *(Spread order quirk: `poolSummary` overwrites shared keys on owned items.)* |
| `POST /projects/:projectId/materials` | `inventory:req_po` | `materialSchema` | **ALWAYS BLOCKED (`403`)** after Zod validation; audits `PROJECT_MATERIAL_CREATE_BLOCKED (DENIED)` — direct users to `/api/pool/materials`. |
| `POST /projects/:projectId/materials/:materialId/rates` | `inventory:req_po` | `vendorId?, unitRate (>0), effectiveDate, sourceRef?, updateStandardRate (true)` | Adds `MaterialRateHistory`; updates `standardRate` only for project-owned material; `201` |
| `GET /projects/:projectId/requisitions` | `inventory:read` | — | Lists requisitions with `boqItem` & `items.material` |
| `POST /projects/:projectId/requisitions` | `inventory:requisition:create` | `reqNumber, boqItemId?, neededByDate?, notes?, items[min 1]{materialId, quantity, estimatedRate}` | Validates BOQ + materials (project or pool); status `PENDING`; audits `REQUISITION_CREATE`; `201` |
| `PATCH /projects/:projectId/requisitions/:reqId/status` | `inventory:req_po` | `status: 'APPROVED' \| 'REJECTED'` | Updates status *(no state guard)*; audits `REQUISITION_<status>` |
| `GET /projects/:projectId/purchase-orders` | `inventory:read` | — | Lists POs (`orderDate desc`) with vendor, items, GRNs |
| `POST /projects/:projectId/purchase-orders` | `inventory:req_po` | `poNumber, vendorId, requisitionId?, orderDate, expectedDate?, items[min 1]{materialId, orderedQty, unitRate}` | Creates `ISSUED` PO; if `requisitionId`, marks requisition `ORDERED`; audits `PO_CREATE`; `201` |
| `GET /projects/:projectId/grns` | `inventory:read` | — | Lists GRNs (`receivedDate desc`) with vendor, PO, items |
| `POST /projects/:projectId/grns` | `inventory:grn_issue` | `poId?, vendorId, locationId?, grnNumber, receivedDate, vehicleNo?, challanNo?, notes?, items[min 1]{materialId, orderedQty, deliveredQty, acceptedQty, rejectedQty, unitRate, batchNo?, remarks?}` | Quality check `accepted + rejected <= delivered`; PO line match & over-delivery guard under `Serializable` + `FOR UPDATE Material`; posts `GRN_RECEIPT` ledger rows & `MaterialRateHistory`; sets PO `COMPLETED` or `PARTIAL_RECEIVED`; audits `GRN_CREATE`; `201` |
| `GET /projects/:projectId/materials/:materialId/history` | `inventory:read` | — | Per-material filtered ledger + pool/direct summary |
| `GET /projects/:projectId/ledger` | `inventory:read` | Query `materialId?` | Latest `250` ledger rows touching project |
| `POST /projects/:projectId/stock-movement` | `inventory:grn_issue` | `materialId, boqItemId?, locationId?, batchNo?, movementType (SITE_RECEIPT\|SITE_ISSUE\|RETURN\|WASTE), quantity (>0), unitRate?, reason?, remarks?, clientSyncId?` | Idempotent; `Serializable` + `FOR UPDATE Material`; `SITE_RECEIPT <= allocatedQty` cap; negative-stock guard for `SITE_ISSUE`/`WASTE`/pool `RETURN`; audits `STOCK_<type>`; `201` |
| `POST /projects/:projectId/reconcile` | `inventory:grn_issue` | `materialId, physicalCount (>=0), remarks?` | `Serializable` + `FOR UPDATE Material`; computes `variance = physical - book`; no-op `200` if `|variance| < 0.001`; else posts `RECONCILIATION_ADJ` + audits `STOCK_RECONCILE`; `201` |

### 6.10 Unified Company Pool (`/api/pool`) — 32 Endpoints (14 Core + 10 Equipment + 8 Procurement)

#### Core (`pool.routes.ts` — 14)
| Method & Path | Perm | Body / Logic |
| --- | --- | --- |
| `GET /dashboard` | `pool:read` | Returns `equipmentSummary`, `equipmentByType`, `materialsSummary` (`totalSkus`, `totalRemainingUnits`, `totalStockValuation`, `lowStockCount`), `pendingAllocationsCount`, `openPoCount`, `latePoAlerts`, `maintenanceDueAlerts` |
| `GET /materials` | `pool:read` | All `projectId: null` materials with `computeCompanyPoolSummary`, `stockValue`, `lowStock` |
| `POST /materials` | `pool:manage` | Unique code check (`409`); creates pool material + optional `OPENING` ledger row; `COMPANY_MATERIAL_CREATE`; `201` |
| `POST /materials/receipt` | `pool:manage` | Locked tx; posts `GRN_RECEIPT` (`projectId: null`) + `MaterialRateHistory`; `COMPANY_MATERIAL_RECEIPT`; `201` |
| `POST /materials/allocate` | `pool:allocate` | Scope check target project; locked tx checks `qty <= companyRemainingQty`; posts `ALLOCATE` ledger row + `ProjectMaterialAllocation`; `MATERIAL_POOL_ALLOCATE`; `201` |
| `POST /materials/bulk-allocate` | `pool:allocate` | `allocations[1..100]`; scope-checks all projects; single atomic locked tx; `MATERIAL_BULK_ALLOCATE`; `201` |
| `POST /materials/transfer` | `pool:allocate` | Pool↔Project↔Project (`fromProjectId !== toProjectId` unless `locationId` set); locked tx checks source balance; posts `TRANSFER` ledger row *(does not check `userHasProjectAccess`!)*; `MATERIAL_TRANSFER`; `201` |
| `GET /materials/:materialId/history` | `pool:read` | Full company pool history, `allocations`, `ledger` |
| `POST /transactions/:txId/reverse` | `inventory:reverse` | Optional `{ reason }`; scope-checks `found.projectId`; locked tx blocks already-reversed (`400`) and simulates reversal to ensure neither pool nor project goes `< -0.001` (`400`); marks `isReversed=true`, inserts compensating `REVERSAL` row; `STOCK_TRANSACTION_REVERSE`; `201` |
| `GET /transactions` | `pool:read` | Latest `250` global ledger rows |
| `GET /projects/:projectId/materials-summary` | `inventory:read` | Manual `userHasProjectAccess`; returns `computeProjectPoolMaterialSummary` per material |
| `GET /workers` | `pool:read` | All company workers with `ACTIVE` allocations |
| `POST /workers` | `pool:manage` | Creates worker (`employeeCode` uppercased); `COMPANY_WORKER_CREATE`; `201` |
| `POST /workers/:workerId/allocate` | `pool:allocate` | Scope check; locked tx checks `datesOverlap`; sets worker `ASSIGNED`, creates `ManpowerAllocation`; `WORKER_ALLOCATE`; `201` |

#### Equipment & Maintenance (`poolEquipment.routes.ts` — 10)
| Method & Path | Perm | Body / Logic |
| --- | --- | --- |
| `GET /equipment` | `pool:read` | Pool assets + `summary` (`computeCompanyEquipmentSummary`) + `serviceDue`/`serviceWarning` + `insuranceExpiringSoon` (30d) + `activeAllocation` |
| `POST /equipment` | `pool:manage` | Uppercases `assetCode`/`assetType`; dup check `409`; `nextServiceHours = current + interval`; `ACTIVE`; `COMPANY_EQUIPMENT_CREATE`; `201` |
| `POST /equipment/:equipmentId/allocate` | `pool:allocate` | Scope check; `assignedTo >= assignedFrom`; validates `boqItemId`; locked tx requires `status === ACTIVE` (`400`), checks inclusive `datesOverlap` (`409`); `EQUIPMENT_ALLOCATE`; `201` |
| `POST /equipment/:equipmentId/release` | `pool:allocate` | Locked tx releases `ACTIVE` assignments (`status: COMPLETED`, `releasedAt`, `releaseReason`); `400` if none; `EQUIPMENT_RELEASE` |
| `PATCH /equipment/:equipmentId/status` | `pool:manage` | Locked tx sets any `EquipmentStatus`; non-`ACTIVE` auto-releases active assignments (`RELEASED_MAINTENANCE` / `RELEASED_BROKEN` / `COMPLETED`); `EQUIPMENT_STATUS_CHANGE` |
| `GET /equipment/:equipmentId/history` | `pool:read` | Assignments, maintenances (with spare parts), latest 50 logs |
| `GET /maintenance` | `pool:read` | Latest `200` maintenance records across company |
| `POST /maintenance` | `pool:manage` | Locked tx; consumes `partsUsed` into `SparePartUsage` + `SparePartLedger` (`ISSUE`, stock checked); `IN_PROGRESS` auto-releases assignments & sets `MAINTENANCE`; `COMPLETED` restores `ACTIVE` (and updates `nextServiceHours` for `PREVENTIVE`); `COMPANY_EQUIPMENT_MAINTENANCE`; `201` |
| `GET /spare-parts` | `pool:read` | Pool spare parts with live ledger `stockQty` & `lowStock` |
| `POST /spare-parts` | `pool:manage` | Creates pool spare part + optional `OPENING` ledger row; `201` |

#### Locations & Central Procurement (`poolProcurement.routes.ts` — 8)
| Method & Path | Perm | Body / Logic |
| --- | --- | --- |
| `GET /locations` | `pool:read` | Active `CENTRAL_WAREHOUSE` / `PROJECT_SITE` locations |
| `POST /locations` | `pool:manage` | Unique uppercase `code` (`409`); `LOCATION_CREATE`; `201` |
| `GET /vendors` | `pool:read` | Company-wide vendors (`projectId: null`) |
| `POST /vendors` | `pool:manage` | Creates company vendor; `COMPANY_VENDOR_CREATE`; `201` |
| `GET /requisitions` | `pool:read` | Latest `100` requisitions across ALL projects |
| `GET /purchase-orders` | `pool:read` | Company POs (`projectId: null`) |
| `POST /purchase-orders` | `pool:manage` | Dup check `poNumber` (`409`); creates `ISSUED` PO *(does not mark requisition `ORDERED`)*; `COMPANY_PO_CREATE`; `201` |
| `POST /grns` | `pool:manage` | Dup check `grnNumber` (`409`); locked tx mirrors project GRN scoped to `projectId: null`, `referenceType: 'COMPANY_GRN'`; `COMPANY_GRN_CREATE`; `201` |

### 6.11 Project Fleet (`/api/fleet`) — 9 Endpoints
All require `authenticate` + `requireProjectScope('projectId')`.

| Method & Path | Perm | Body / Logic |
| --- | --- | --- |
| `GET /projects/:projectId/equipment` | `fleet:read` | Project-owned or `ACTIVE`-assigned equipment with `isCompanyPool`, `serviceDue`, `utilization` |
| `POST /projects/:projectId/equipment` | `fleet:manage` | **ALWAYS BLOCKED (`403`)** after Zod validation; audits `PROJECT_EQUIPMENT_CREATE_BLOCKED (DENIED)` — direct users to `/api/pool/equipment`. |
| `POST /projects/:projectId/equipment/:equipmentId/assign` | `pool:allocate` | Locked tx double-booking check (`409`); creates `ACTIVE` assignment; `EQUIPMENT_ALLOCATE`; `201` |
| `GET /projects/:projectId/logs` | `fleet:read` | Latest `200` logs |
| `POST /projects/:projectId/logs` | `fleet:log` | Idempotent `clientSyncId`; validates BOQ & equipment; `rentalOrOpCost ?? prod*hourlyRate`; increments `currentMeterHours` by `prod + idle` *(plain `$transaction`, non-atomic write)*; `EQUIPMENT_LOG`; `201` |
| `GET /projects/:projectId/maintenance` | `fleet:read` | Maintenances for project or actively assigned assets |
| `POST /projects/:projectId/maintenance` | `fleet:manage` | Locked tx; spare part consumption; `PREVENTIVE` updates `nextServiceHours` & sets `ACTIVE` *(does not change status on `BREAKDOWN`/`REPAIR`)*; `EQUIPMENT_MAINTENANCE`; `201` |
| `GET /projects/:projectId/spare-parts` | `fleet:read` | Project + pool spare parts with live ledger stock |
| `POST /projects/:projectId/spare-parts` | `fleet:manage` | **Allowed**; creates project spare part + optional `OPENING` ledger row; `201` |

### 6.12 Manpower (`/api/manpower`) — 4 Endpoints
| Method & Path | Perm / Scope | Body / Logic |
| --- | --- | --- |
| `GET /projects/:projectId/roles` | `manpower:read`, Scope | Project `WorkerRole`s (`name asc`) |
| `POST /projects/:projectId/roles` | `manpower:log`, Scope | `name (2..100)`, `nameTa?`, `dailyWageRate (>=0)`; `201` |
| `GET /projects/:projectId/logs` | `manpower:read`, Scope | Latest `250` logs with `workerRole` & `boqItem` |
| `POST /projects/:projectId/logs` | `manpower:log`, Scope | `workerRoleId`, `boqItemId?`, `reportId?`, `logDate`, `workerCount (int >0)`, `hoursWorked (0..24, def 8)`, `overtimeHours (0..16, def 0)`, `wageCost?`, `notes?`, `clientSyncId?`. Idempotent; validates role/BOQ/DSR; computes `wage = workerCount * (hrs*rate/8 + ot*rate/8*1.5)`; `MANPOWER_LOG`; `201` |

### 6.13 Direct Site Expenses (`/api/expenses`) — 3 Endpoints
| Method & Path | Perm / Scope | Body / Logic |
| --- | --- | --- |
| `GET /projects/:projectId` | `expense:read`, Scope | Returns `{ summary: { totalAmount, paidAmount, pendingDues, plannedBudget, budgetOverrun, isOverBudget, byType, vendorDues }, data }` |
| `POST /projects/:projectId` | `expense:write`, Scope | `boqItemId?`, `vendorId?`, `expenseType`, `category`, `description?`, `amount (>0)`, `expenseDate`, `dueDate?`, `invoiceNumber?`, `paymentStatus ('PENDING')`. Validates BOQ & project vendor; `EXPENSE_CREATE`; `201` |
| `PATCH /projects/:projectId/:expenseId/payment` | `expense:write`, Scope | `paymentStatus: 'PENDING' \| 'PARTIAL' \| 'PAID'`; updates directly; `EXPENSE_PAYMENT_UPDATE` |

### 6.14 Analytics (`/api/analytics`) — 3 Endpoints
| Method & Path | Perm / Scope | Body / Logic |
| --- | --- | --- |
| `POST /projects/:projectId/schedules` | `boq:write`, Scope | `boqItemId`, `periodType ('MONTHLY')`, `periodStart`, `periodEnd`, `plannedQty`, `plannedAmount`. Upserts `[boqItemId, periodStart]`; `201` |
| `GET /projects/:projectId/4m` | `analytics:4m:read`, Scope | Returns `{ material, manpower, machine, method, dataLineage }` |
| `GET /projects/:projectId/evm` | `analytics:evm:read`, Scope | Returns `{ evm, sCurve, costBreakdown, lineage }` |

### 6.15 Executive Summary Reports (`/api/reports`) — 2 Endpoints
| Method & Path | Perm / Scope | Query / Response |
| --- | --- | --- |
| `GET /projects/:projectId/summary` | `report:export`, Scope | Returns `{ project, kpis, openPos, overdueMaintenance, raBills }` |
| `GET /projects/:projectId/export` | `report:export`, Scope | Query `format=csv\|xlsx\|pdf` (default/unknown → `xlsx`); buffered download `BillX_V3_Summary_${code}.${ext}` |

### 6.16 Offline Sync (`/api/sync`) — 2 Endpoints
| Method & Path | Perm / Scope | Body / Response |
| --- | --- | --- |
| `GET /projects/:projectId/bootstrap` | `offline:sync`, Scope | Pull snapshot `{ project, boqItems, materials, equipment, workerRoles, phrases }` |
| `POST /projects/:projectId/batch` | `offline:sync`, Scope | `{ mutations[1..100]: { clientSyncId (4..100), entityType, clientUpdatedAt?, conflictResolution?, payload } }` → `200 { success, applied, deduplicated, conflicts, errors }`; audits `OFFLINE_BATCH_SYNC` |

---

## 7. End-to-End Business Process Workflows

### 7.1 Full Construction-to-Billing Lifecycle

```mermaid
flowchart TD
  P0["1. Admin creates Project\n(+ default BillingConfig, Main Contract,\n4 bilingual WorkerRoles)"] --> P1["2. Admin assigns Team Members\n(PM, Site Engineer, Investor)"]
  P1 --> P2["3. PM establishes BOQ\n(Excel template / Auto-Parse / Column Map\n/ Manual Editor -> Lock Baseline\n-> Auto monthly BoqSchedules)"]
  P2 --> P3["4. Storekeeper manages Company Pool\n(Warehouse Purchase -> Materials/Locations\n-> Fleet Lorries -> Workers -> Bulk/Single Allocate)"]
  P3 --> P4["5. Site Operations\n(Site Receipt -> Discrepancy Check -> Requisition\n-> PO/GRN -> Site Issue/Waste/Return/Reconcile\n-> Undo Reversal if mistake)"]
  P3 --> P5["6. Fleet & Manpower & Expenses\n(Daily Equipment Hours/Fuel/Trip Logs,\nPM/Breakdown Maintenance + Spares,\nTrade Attendance + Direct Expenses)"]
  P4 --> P6["7. Daily Site Report (DSR)\n(Bilingual Phrases, Voice Dictation,\nPhotos w/ Thumb+GPS+SHA-256, Voice Note\n-> Save Draft / Reopen / Submit -> PM Approve)"]
  P5 --> P6
  P6 --> P7["8. Digital Measurement Book (MB)\n(RFI, Chainage, N x L x B x D,\nAttach Historical Site Photos\n-> PM Verify)"]
  P7 --> P8["9. RA Billing Cycle\n(Create from Verified Unbilled MB -> Submit\n-> PM/Finance Approve or Comment/Reject\n-> Record Partial/Full Payment -> Excel/PDF)"]
  P8 --> P9["10. 4M Analytics, EVM & Exports\n(Live PV/EV/AC, SPI/CPI, EAC, S-Curve,\nData Lineage, CSV/XLSX/PDF Summary)"]
```

### 7.2 Offline Field Capture & Conflict Resolution Sequence

```mermaid
sequenceDiagram
  participant Eng as Site Engineer (PWA)
  participant IDB as Dexie IndexedDB
  participant API as POST /api/sync/.../batch
  participant DB as PostgreSQL

  Eng->>IDB: Offline Submit DSR / Measurement (clientSyncId, PENDING)
  Note over Eng,IDB: Photos & Voice Notes NOT queued in IndexedDB (JSON only)
  Eng-->>IDB: window 'online' event OR manual "Sync Now"
  IDB->>API: POST batch { mutations[] } (active project only)
  API->>DB: Dedup by clientSyncId & check cross-project isolation
  alt New record
    DB-->>API: Insert row -> applied[]
    API-->>IDB: Delete local record
  else Existing record (DSR) & server.updatedAt > clientUpdatedAt
    API-->>IDB: Return conflicts[] (serverRecord, clientPayload)
    IDB-->>Eng: AppShell Conflict Banner ("Keep Local" / "Use Server")
    Eng->>API: CLIENT_WINS -> re-POST batch (updates weather/summaryEn/summaryTa)
    Eng->>IDB: SERVER_WINS -> discard local record
  else Existing record (same project, no newer server edit)
    API-->>IDB: Return deduplicated[]
    IDB-->>Eng: Delete local record
  end
```

### 7.3 Unified Inventory & Reversal Flow (Example from Seed)
1. Storekeeper buys `1000 BAG` Cement (`CEM-OPC53`) into Company Pool (`OPENING`, `projectId: null`, `₹400/bag`).
2. Storekeeper allocates `400 BAG` to `NH-45-BYPASS` and `300 BAG` to `MED-BLD-02` (`ALLOCATE` rows + `ProjectMaterialAllocation` rows). **Pool Remaining = `300 BAG`**.
3. Site Engineer on `NH-45` records physical receipt of `350 BAG` (`SITE_RECEIPT`). **Delivery Discrepancy Alert = `400 - 350 = 50 BAG`**.
4. Engineer issues `200 BAG` (`SITE_ISSUE`), returns `50 BAG` to pool (`RETURN`, `fromProjectId: NH-45, toProjectId: null`), and logs `10 BAG` rain damage (`WASTE`).
   - **NH-45 Remaining = `350 - 200 - 50 - 10 = 90 BAG`**.
   - **Company Pool Remaining = `300 + 50 = 350 BAG`**.
5. If `200 BAG` issue was entered by mistake, Storekeeper clicks **Undo** → `POST /api/pool/transactions/:txId/reverse`: validates neither pool nor project goes negative, flags original `isReversed: true`, appends compensating `REVERSAL +200` (`totalCost: -₹80,000`), restores NH-45 Remaining to `290 BAG`.

---

## 8. Frontend Application Blueprint (Every Route, Hook, Component & Page)

### 8.1 Bootstrap, Routing & Route Guard (`main.tsx`, `App.tsx`)
- `index.html`: `<title>BillX V3 — Construction Management & Billing</title>`, icon `/icon.svg`, body `bg-slate-50 text-slate-900 antialiased`.
- `main.tsx`: loads `./index.css`, `./i18n`, mounts `<StrictMode><App /></StrictMode>` to `#root`.
- `App.tsx`: `<AuthProvider><BrowserRouter><Routes>...</Routes></BrowserRouter></AuthProvider>`.
  - `Protected` redirects to `/login` only if `!user`; wraps children in `<AppShell>`. **No route-level permission guard** — gating occurs in sidebar nav visibility, per-page conditional rendering, and backend APIs.

| Path | Component | Protected | Sidebar Nav Permission |
| --- | --- | :---: | --- |
| `/login` | `LoginPage` | No | Public *(does not redirect signed-in users)* |
| `/` | `Navigate → /projects` | No | — |
| `/projects` | `ProjectsPage` | Yes | Always visible |
| `/pool` | `CompanyPoolPage` | Yes | `pool:read` |
| `/projects/:projectId/boq` | `BoqPage` | Yes | `boq:read` |
| `/projects/:projectId/site-reports` | `SiteReportsPage` | Yes | `dsr:read` |
| `/projects/:projectId/measurements` | `MeasurementsPage` | Yes | `measurement:read` |
| `/projects/:projectId/billing` | `BillingPage` | Yes | `rabill:read` |
| `/projects/:projectId/inventory` | `InventoryPage` | Yes | `inventory:read` |
| `/projects/:projectId/fleet` | `FleetPage` | Yes | `fleet:read` |
| `/projects/:projectId/manpower` | `ManpowerPage` | Yes | `manpower:read \|\| expense:read` |
| `/projects/:projectId/analytics` | `AnalyticsPage` | Yes | `analytics:4m:read \|\| analytics:evm:read \|\| report:export` |
| `/admin` | `AdminPage` | Yes | `admin:users:manage \|\| audit:read` |
| `*` | `Navigate → /projects` | No | — |

*(Project-scoped nav links fall back to `/projects` when `!effectiveProjectId`.)*

### 8.2 API Client, Errors, AuthContext & `localStorage` Keys

- **`api/client.ts`**:
  - `baseURL`: `VITE_API_URL` else localhost (`localhost`/`127.0.0.1`) → `'http://localhost:5000/api'`, else `'https://billx-v3-backend.onrender.com/api'`.
  - Timeout `30000 ms`, `withCredentials: true`.
  - Request interceptor attaches `Authorization: Bearer <billx_v3_token>` and `X-CSRF-Token: <billx_v3_csrf>`.
  - Response interceptor on `401` (excluding `/auth/login` and `/auth/refresh`, once via `_retry = true`, **no concurrent refresh mutex**): calls `POST ${baseURL}/auth/refresh` with `withCredentials: true` + `X-CSRF-Token`, stores new `accessToken`, retries original request. On failure clears `token`, `user`, `csrf` and redirects `window.location.href = '/login'`.
- **`api/errors.ts`**: `getApiErrorMessage(err, fallback)` and `formatLoadError(err, baseMessage)`.
- **`context/AuthContext.tsx`**:
  - State: `user`, `activeProjectId`, `setActiveProjectId`, `login(user, accessToken, csrfToken?)`, `logout()`, `can(permission)` (`false` if `!user`, `true` if `ADMIN`, else `user.permissions.includes(permission)`).
  - Initializes `user` via `JSON.parse(localStorage.getItem('billx_v3_user'))` (no try/catch).
  - Syncs `i18n.language` to `user.preferredLanguage` on `useEffect([user, i18n])`.
  - `logout()` calls `POST /auth/logout` (errors swallowed), clears `token`/`user`/`csrf` (leaves `project`, `lang`, IndexedDB, media cache).

| `localStorage` Key | Purpose |
| --- | --- |
| `billx_v3_token` | JWT Bearer access token |
| `billx_v3_user` | JSON-serialized `AuthUser` object |
| `billx_v3_csrf` | Double-submit CSRF token |
| `billx_v3_project` | Last active `projectId` |
| `billx_v3_lang` | UI language (`'en'` \| `'ta'`) |
| `billx_v3_dsr_draft_${projectId}` | Unsubmitted DSR JSON draft (`reportDate`, `weather`, `notes`, `selectedTags`, `workBoqId`, `workQty`) |

*(No `sessionStorage` usage.)*

### 8.3 Design System, Accessibility & PWA (`index.css`, `vite.config.ts`, `icon.svg`)
- **Theme**: Fixed light canvas (`bg-slate-50`, cards `bg-white`) + dark structural sidebar (`bg-slate-900`, border `slate-800`). **No dark mode toggle.**
- **Brand & Semantic Palette (Tailwind v4)**:
  - Brand/Primary: `amber-600` (CTAs/active), `amber-400` (dark-bg logo), `amber-50`/`300`/`900` (warnings/pending/conflicts)
  - Success/Online/Verified/Paid: `emerald-50`/`200`/`300`/`700`/`900`
  - Danger/Reject/Broken/Overrun: `red-50`/`300`/`700`/`900` (plus `rose` for broken KPI)
  - Info/Billed/Pool/Role: `blue-50`/`300`/`900`
- **Typography**: `system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans Tamil", sans-serif`, `16px` base; `font-mono` for codes, IDs, dimensions, emails, permissions, numbers.
- **WCAG Touch & Focus Rules (`index.css`)**:
  - `button, a, select, input, textarea { min-height: 44px; }`
  - `input[type="checkbox"], input[type="radio"] { min-height: 22px; min-width: 22px; }`
  - `:focus-visible { outline: 3px solid #B45309; outline-offset: 2px; }`
- **Icon (`public/icon.svg`)**: `128×128` rounded dark slate `#0F172A` badge with amber `#D97706` hard-hat dome and `#FDE68A` ridge.

### 8.4 Shared Components (`frontend/src/components/*`)
- **`AppShell.tsx`**:
  - Desktop fixed sidebar (`md:w-64`, `bg-slate-900`) with brand header, scrollable `<nav>` (11 items), user card, language toggle (`PATCH /auth/me/preferences`), sign-out.
  - Sticky top bar (`bg-white border-b`): mobile hamburger, `#workspace-project-select` active project switcher (re-routes `/projects/:oldId/<subpath>` → `/projects/:newId/<subpath>`), selected project chip (`projectType · ₹contractValue`), Online/Offline pill (`Wifi`/`WifiOff`), mobile language toggle.
  - Mobile drawer menu + fixed 4-column bottom nav (`grid-cols-4`, **renders only the first 4 visible nav items**).
  - Breadcrumb bar + context pill (`Company Context` on `/pool` vs `Project Context`).
  - **Offline Banners**: Conflict banner (`"Keep Local"` → `CLIENT_WINS`, `"Use Server"` → `SERVER_WINS`) + Pending banner (`"{N} offline entries waiting to sync."` + `"Sync Now"` button). Auto-flushes **active project queue** on `window` `'online'` event.
- **`AuthenticatedMedia.tsx`**:
  - Module-level `blobUrlCache = new Map<string, string>()` *(never revoked or cleared on logout)*.
  - `useAuthenticatedMediaUrl(url, lazy = true)` via `IntersectionObserver({ rootMargin: '120px' })` and `api.get(url, { responseType: 'blob' })`.
  - Exports `AuthenticatedImage`, `AuthenticatedAudio` (`lazy={false}`), and `downloadAuthenticatedMedia(url, filename)` (revokes blob URL after 1s timeout).
- **`ConfirmDialog.tsx`**: `role="dialog" aria-modal="true"`, `tone: 'amber' | 'red' | 'slate'` *(icon badge always amber; no Escape/backdrop/focus-trap handlers)*.
- **`HistoryModal.tsx`**: `max-w-3xl max-h-[85vh]`, `role="dialog" aria-modal="true"`, scrollable body *(no Escape/backdrop/focus-trap)*.
- **`StatusBadge.tsx`**: pill `rounded-full px-2.5 py-1 text-xs font-semibold border`; tones `slate`, `emerald`, `amber`, `red`, `blue`.
- **`FormAlert`**: `role="alert"`, `type: 'error' | 'success'`.

### 8.5 Offline IndexedDB Schema (`offline/db.ts`, `offline/syncService.ts`)
- **DB Name**: `'billx_v3_offline'` (Dexie v4, version `1`).
- **Stores**:
  - `mutations`: `'clientSyncId, projectId, entityType, status'` — `{ clientSyncId, projectId, entityType: 'DSR'|'MEASUREMENT'|'STOCK_MOVEMENT'|'MANPOWER_LOG'|'EQUIPMENT_LOG', clientUpdatedAt, payload, status: 'PENDING'|'CONFLICT', conflictReason?, serverRecord? }`.
  - `bootstrap`: `'projectId'` — `{ projectId, syncedAt, data }` *(schema defined, not actively read/written by pages yet)*.
- **Functions**: `queueOfflineMutation`, `listQueuedMutations`, `flushOfflineQueue(projectId)` (deletes `applied` & `deduplicated`, flags `conflicts` as `CONFLICT`; **no retry backoff**), `resolveConflictMutation(id, 'CLIENT_WINS'|'SERVER_WINS')`.

### 8.6 Internationalization (`i18n/index.ts`, `en.json`, `ta.json`)
- `i18next` + `react-i18next`, default `localStorage.getItem('billx_v3_lang') || 'en'`, `fallbackLng: 'en'`, `escapeValue: false`.
- **100% Parity: 166 leaf keys in `en.json` and 166 leaf keys in `ta.json`** across 16 namespaces:
  - `app` (12): `name`, `subtitle`, `online`, `offline`, `switchLang`, `logout`, `loading`, `save`, `cancel`, `back`, `download`, `upload`
  - `nav` (11): `projects`, `companyPool`, `boq`, `siteReports`, `measurements`, `billing`, `inventory`, `fleet`, `manpower`, `analytics`, `admin`
  - `auth` (6): `title`, `subtitle`, `email`, `password`, `signIn`, `demoTitle`
  - `roles` (6): `ADMIN`, `STOREKEEPER`, `PROJECT_MANAGER`, `SITE_ENGINEER`, `INVESTOR`, `FINANCIER`
  - `projects` (10): `title`, `newProject`, `code`, `name`, `type`, `contractValue`, `plannedProfit`, `plannedBudget`, `taxConfig`, `selectProject`
  - `boq` (15): `title`, `downloadTemplate`, `uploadExcel`, `reviewWarning`, `commitVersion`, `manualEditor`, `excelImport`, `loadDefaults`, `addSection`, `addRow`, `saveManualBoq`, `mapColumns`, `parseMapped`, `baselineLocked`, `lockBaseline`
  - `dsr` (19): `title`, `reportDate`, `weather`, `quickPhrases`, `workDone`, `notes`, `voiceDictate`, `stopListening`, `speechLang`, `photoAttach`, `voiceAttach`, `saveDraft`, `submitReport`, `approve`, `dailyReportTab`, `photoGalleryTab`, `reopenDraft`, `downloadOriginal`, `attachToMeasurement`
  - `measurements` (10): `title`, `addEntry`, `rfiNo`, `nos`, `length`, `breadth`, `depth`, `quantity`, `verify`, `photoEvidence`
  - `billing` (12): `title`, `createBill`, `periodFrom`, `periodTo`, `submit`, `approve`, `reject`, `comment`, `recordPayment`, `exportExcel`, `exportPdf`, `abstractTemplate`
  - `admin` (5): `title`, `users`, `matrix`, `audit`, `createUser`
  - `inventory` (22): `title`, `subtitle`, `stockBalance`, `poGrn`, `vendorsLedger`, `recordMovement`, `reconcile`, `requestMaterial`, `submitRequest`, `allocated`, `received`, `consumed`, `returned`, `wasted`, `remaining`, `discrepancy`, `history`, `undo`, `reversed`, `confirmMovementTitle`, `confirmUndoTitle`, `confirmUndoMessage`
  - `pool` (26): `title`, `subtitle`, `materialsTab`, `fleetTab`, `maintenanceTab`, `workersTab`, `ledgerTab`, `totalOwned`, `assigned`, `availablePool`, `underMaintenance`, `broken`, `workers`, `stockValue`, `allocateMaterial`, `transferMaterial`, `bulkAllocate`, `allocateAsset`, `releaseAsset`, `setMaintenance`, `markBroken`, `markActive`, `history`, `confirmAllocTitle`, `confirmStatusTitle`, `lowStockWarning`
  - `workspace` (4): `activeProject`, `noProjectSelected`, `companyContext`, `projectContext`
  - `fleet` (5): `title`, `subtitle`, `fuelLabel`, `hoursLabel`, `opCostLabel`
  - `manpower` (1): `title`
  - `analytics` (2): `title`, `projectScopeLabel`

*(Secondary subtitles, table headers, placeholders, and alerts are currently hardcoded English.)*

### 8.7 Page-by-Page Specifications (All 12 Pages + Sub-Panels)

#### 1. `LoginPage.tsx`
- Centered card (`max-w-md`), top-right `en`/`ta` toggle (does not call API).
- Form (`POST /auth/login`): `#login-email` (default `'admin@billxv3.com'`), `#login-password` (default `'Password@123'`), submit button. Network failure displays hardcoded hint mentioning `http://localhost:5000`.
- 2-column quick-fill grid of **6 demo accounts** (all fill password `Password@123`, no auto-submit): `admin@`, `storekeeper@`, `pm@`, `engineer@`, `finance@`, `investor@billxv3.com`.

#### 2. `ProjectsPage.tsx`
- Header + `New Project` toggle button (`project:create`).
- Create Project Form (`POST /projects`): `#p-code`, `#p-name`, `#p-type` (7 enum values), `#p-client`, `#p-loc`, `#p-val`, `#p-prof`, live computed `plannedBudget = max(0, contract - profit)`, `#p-start`, `#p-end`, expandable `showAdvancedTax` accordion (`taxMode`, `sgstPct=9`, `cgstPct=9`, `retentionPct=5`, `retentionBase='GROSS'`; **`igstPct=18`, `tdsPct=2`, `labourCessPct=1` sent in payload but lack inputs**). Navigates to `/projects/${createdId}/boq`.
- Responsive card grid (`1 / md:2 / lg:3`): active card highlighted with `ring-2 ring-amber-200`, `code`, `StatusBadge`, `name`, `type · location`, 2×2 KPI grid (`Contract`, `Received`, `BOQ Items`, `RA Bills`), `"Open Workspace"` button, `"Team"` button (`project:members:manage` → navigates to `/admin`).

#### 3. `BoqPage.tsx` (1,262 lines)
- Header: version dropdown (`GET /boq/.../items?versionId=...`), `Lock Baseline` (`boq:baseline:lock`, no confirm), `baselineLocked` badge.
- Project info strip (`Project`, `Code / ID`, `Category`, `Planned Budget`, `Contract Value`). Race-guarded via `loadSeqRef`; resets all transient states on `projectId` change.
- Editor (gated by `boq:write`), 2 tabs:
  - **`excel`**: `#tpl-type` select, Download Template (`/boq/templates/:type`), Upload Auto-Parse (`#boq-upload` → `POST .../parse`, auto-falls back to `inspect-columns` on error), Upload Map Columns (`#boq-upload-map` → `POST .../inspect-columns`).
  - **`manual`**: `#manual-tpl-type`, `Load Defaults` (`GET /boq/default-sections/:type`), `Add Section`, `#manual-ver-label` (`'Manual Baseline BOQ'`), `Save Manual BOQ` (`POST .../manual-save`). Per-section editable title, `Add Row`, table (`Code`, `Description`, `Unit` [`cum/sqm/rmt/MT/kg/nos/Ltr/LS`], `Qty`, `Rate`, computed `Amount`, Move Up / Move Down / Delete Row).
- **Column Mapping Wizard**: 6 selects (`#map-desc`, `#map-unit`, `#map-qty`, `#map-rate`, `#map-sec`, `#map-code`) + 5-row sample preview + `Parse Mapped` (`POST .../parse` with `columnMapping`). *(Sheet & headerRowIdx not exposed as UI controls.)*
- **Review Parsed BOQ Panel**: inline version label, `Commit Version` (disabled if `hasBlockingErrors`), shows count + **first 6 issues**, editable table (`Code`, `Description`, `Unit`, `Qty`, `Rate`, live `Amount`, `Match Status` badge). *(Issues not recomputed on edit.)*
- **Active BOQ Table (10 cols)**: `Code`, `Description` (+ section), `Unit`, `Baseline Qty`, `Prev Qty`, `This Period`, `Upto Date`, `Balance`, `Rate (₹)`, `Planned Amt`.

#### 4. `SiteReportsPage.tsx` (2,118 lines)
- Header with project pill & 2 segmented tabs: `capture` (Daily Report) & `gallery` (Photo Archive).
- Top banners: `error`, `projectError`, `warning` (`Retry Failed Uploads` button — *shown only if a photo failed, not voice-only failure!*), HTTP `409` duplicate-date card (`Submit Additional Report for {date}` / `Cancel`), `success`.
- **Tab `capture` Form (`dsr:write`)**:
  - Draft banner when reopening (`Editing Saved Draft` + `Start New Report`).
  - `#dsr-date` (default today), `#dsr-weather` (`Clear`/`Cloudy`/`Rainy`/`Hot`), Quick-Tap Bilingual Phrases grid (`GET /site-reports/phrases`, appends bullet to notes on activate).
  - Work Done Against BOQ card: `#dsr-boq` + `#dsr-qty` (single work entry row).
  - Notes + Voice Dictation: `#speech-lang-select` (`en-IN` | `ta-IN` | `mixed`), `#mixed-locale-select` (`ta-IN` | `en-IN`), `Speak`/`Stop` toggle (mutually exclusive with active audio recording), live interim `aria-live="polite"` banner, `#dsr-notes`. Maps `notes` to `summaryEn` (en) or `summaryTa` (ta).
  - Site Photos panel: checkboxes `Compress >2.5MB` (`true`) & `Tag GPS` (`true`), `#dsr-photo-upload` (`multiple`, `capture="environment"`), queued photo cards with 80×80 preview, metadata (KB, dimensions, GPS), `#photo-cap-i`, `#photo-cat-i` (11 `PhotoCategory` values), `#photo-boq-i`, upload progress bar.
  - Audio Voice Note panel: timer badge (`REC MM:SS` / `PAUSED MM:SS`), Start (auto-stops speech), Pause/Resume, Stop, Delete & Re-record, `<audio controls />`.
  - Actions: `Submit Report`, `Save Draft`, `Clear / Undo` (clears local state & `localStorage`, never deletes persisted media).
  - **Offline behavior**: writes draft to `localStorage`; when offline or network fails on `SUBMITTED`, queues JSON DSR via `queueOfflineMutation` (photos/voice blobs NOT queued).
  - Sequential attachment upload via `POST .../:reportId/attachments` with `onUploadProgress`; keeps `pendingReportId` on partial failure for duplicate-free retry.
- **Recent Reports Feed**: status badge (`APPROVED` emerald, `DRAFT` slate, `SUBMITTED` amber), `Reopen Draft` (`status === 'DRAFT' && dsr:write`), `Approve` (`status !== 'APPROVED' && dsr:approve`), photo thumbnail grid, inline `<AuthenticatedAudio>`.
- **Tab `gallery` (Historical Photo Archive)**: `Grouped by Date` vs `Grid View` toggle; 5 filters (`#gal-from`, `#gal-to`, `#gal-boq`, `#gal-cat`, `#gal-search`), `limit=24` pagination.
- **Photo Inspection Lightbox**: `Zoom out`/`in` (`1x..3x`, step `0.5x`), `Download Original` (`?download=1`), Prev/Next chevrons, metadata sidebar (date, uploader, timestamp, size, GPS 6 dp, SHA-256 first 24 chars), `Update Documentation Tags` (`PATCH .../attachments/:id`, `dsr:write`), linked measurements list, `Attach to Measurement` button (`measurement:write` → navigates to `/projects/:projectId/measurements?attachPhotoId=...&reportId=...&boqItemId=...`).

#### 5. `MeasurementsPage.tsx` (819 lines)
- Reads `?attachPhotoId=&reportId=&boqItemId=` query params.
- **Add Measurement Form (`measurement:write`)**: `#m-boq`, `#m-date`, `#m-rfi`, `#m-from`, `#m-to`, `#m-side` (`LHS`/`RHS`/`BOTH`/`CENTER`), `#m-nos` (`1`), `#m-length`, `#m-breadth`, `#m-depth`, `#m-qty` (auto-calculated via `recalcQty`; *quirk: `0` treated as `1` via `|| 1`*; `description` omitted from UI). Supporting Site Photo Evidence picker (`#m-photo-pick`, `#m-photo-note`, `Link Selected Photo`, removable linked thumbnails with inline annotation inputs). Offline submit queues via `queueOfflineMutation(projectId, 'MEASUREMENT', payload)`.
- **Measurement Book Table (9 cols)**: `Date`, `BOQ Code`, `RFI`, `Chainage / Side`, `Dimensions (N×L×B×D)`, `Quantity`, `Photo Evidence` (button opens modal), `Status` (`BILLED` blue, `VERIFIED` emerald, `DRAFT` amber), `Action` (`Verify` button for `DRAFT` when `measurement:verify`).
- **Photo Evidence Modal**: zoom (`1x..3x`), source DSR link, full-res photos with annotations, `Unlink` (`DELETE .../evidence/:id`), `Attach Photo Evidence` bar (`POST .../evidence`).

#### 6. `BillingPage.tsx` (542 lines)
- Header: `Abstract Template` download (`/billing/abstract-template`), `Create RA Bill` wizard toggle (`rabill:create`).
- **Create RA Bill Wizard**: `periodFrom`, `periodTo`, `Escalation (₹)`, `Extra Items (₹)`, scrollable BOQ qty table (pre-fills verified unbilled `qtyThisPeriod`), `POST .../ra-bills`.
- **Master-Detail Layout (`lg:grid-cols-3`)**: left list of bills (`raCode`, badge, `Net Payable`); right detail card with Export Excel/PDF, 4 KPI boxes (`Basic (This Bill)`, `Gross (+GST)`, `Total Deductions`, `Net Payable` — *individual GST/deduction lines & line-item table not rendered*), `#bill-comment` input, stage/perm-gated buttons (`Submit` on `BILLABLE|REJECTED`, `Approve`/`Reject` on `SUBMITTED`, `Comment`, Payment input + `Record Payment` on `APPROVED|PARTIALLY_PAID`), Approval & Comment Trail list.

#### 7. `InventoryPage.tsx` (1,011 lines)
- Header with `{lowCount} Low Stock Alerts` pill. **3 tabs**:
  - **`stock`**: 10-col Materials table (`Code`, `Material` + blue `POOL` badge, `Allocated`, `Received`, `Consumed`, `Returned`, `Wasted`, `Remaining`, `Status` + `Discrepancy: X` badge, `History`). Below: **Record Stock Movement** (`inventory:grn_issue`; `SITE_RECEIPT`/`SITE_ISSUE`/`RETURN`/`WASTE` + `<ConfirmDialog>`), **Physical Stock Reconciliation** (`inventory:grn_issue`; no confirm), **Material Requisition** (`inventory:requisition:create`; shows up to 5 recent status chips).
  - **`procurement`**: **Issue Purchase Order** (`inventory:req_po`; single-line), **GRN Quality Check** (`inventory:grn_issue`; `deliveredQty` auto-mirrors into `acceptedQty`), PO & GRN summary card lists.
  - **`vendors`**: **Add Vendor** (`inventory:req_po`; *no vendors table rendered*), **Immutable Stock Ledger** table (`Time`, `Material`, `Movement`, `Qty Delta`, `Total Cost`, `Remarks`, `Action`: `Undo` button calls `POST /pool/transactions/:txId/reverse` via `<ConfirmDialog tone="red">` with `#undo-reason`).
- `<HistoryModal>` for per-material project ledger.

#### 8. `CompanyPoolPage.tsx` (1,370 lines) & `PoolSubPanels.tsx` (280 lines)
- Company-wide console (`/pool`), loads 7 endpoints via `Promise.allSettled`. Header alert pills (`Low Stock`, `Service Due`). **6 KPI cards**: `Total Owned`, `Assigned`, `Available`, `Under Maintenance`, `Broken`, `Stock Value (₹)`. **5 tabs**:
  - **`materials`**: 8-col Company Materials table + `History`; forms: **Allocate to Site** (`pool:allocate`, client-side low-stock warning inside confirm dialog), **Warehouse Purchase Receipt** (`pool:manage`, optional `locationId`), **Transfer Material** (`pool:allocate`, Pool↔Project↔Project), **`<BulkAllocationPanel />`** (CSV upload/textarea `materialCode,projectCode,quantity,remarks` → `POST /pool/materials/bulk-allocate`), **Register New Material** (`pool:manage`, hidden defaults `category: 'Cement & Steel'`, `reorderLevel: '50'`).
  - **`fleet`**: 5-col Company Fleet table with `History`, `Release`, `Set Maintenance`/`Mark Active`, `Mark Broken` (confirm dialogs with reason input); forms: **Allocate Asset** (`pool:allocate`), **Register Pool Asset** (`pool:manage`).
  - **`maintenance`**: **`<PoolMaintenancePanel />`** (`POST /pool/maintenance`, `PREVENTIVE`/`BREAKDOWN`/`REPAIR`, `COMPLETED`/`IN_PROGRESS`/`SCHEDULED`, maintenance history table).
  - **`workers`**: 5-col Company Workers table; forms: **Assign Worker to Project** (`pool:allocate`), **Register Company Worker** (`pool:manage`). *(No release/edit/history actions.)*
  - **`ledger`**: Global Stock Movements table with `Undo` reversal (`inventory:reverse`).

#### 9. `FleetPage.tsx` (624 lines)
- Header with `Preventive Service Due` pill. **Always-visible Equipment Cards Grid** (`assetCode`, `POOL` badge, `SERVICE DUE`/`DUE SOON`/status badge — *note `DUE SOON` renders emerald*, 3-col strip `Meter`/`Utilization`/`Fuel`, actions: `History`, `Release Asset`, `Mark Broken`). **2 tabs**:
  - **`logs`**: Daily Hours/Fuel/Trip form (`fleet:log`) + Equipment Logs table.
  - **`maintenance`**: Log Service/Breakdown form (`fleet:manage`), Add Spare Part form (`fleet:manage`), Spare Parts Stock list. *(No maintenance list table on this tab; viewable in `HistoryModal`.)*

#### 10. `ManpowerPage.tsx` (424 lines)
- Header with `Budget Overrun` alert pill. **2 tabs**:
  - **`manpower`**: Log Daily Crew Attendance (`manpower:log`; *`overtimeHours` & `notes` hidden*), Add Worker Trade Role (`manpower:log`), Manpower Logs table (`Man-Hours` = `workerCount * hoursWorked`, excludes OT).
  - **`expenses`**: 4 KPI cards (`Total`, `Paid`, `Pending Dues`, `Planned Budget` — *`vendorDues` array not rendered*), Record Direct Site Expense (`expense:write`; *initial state `'LABOUR'` mapped to `'MANPOWER'` on submit*), Site Expenses table with `Mark Paid` (`PATCH .../payment`).

#### 11. `AnalyticsPage.tsx` (379 lines)
- Header with `Show Data Lineage` / `Hide Data Lineage` toggle (dark JSON panel dumping `evmData.lineage` and `fourM.dataLineage`). **3 tabs** *(default `'evm'` regardless of user perms)*:
  - **`evm`**: 4 KPI cards (`SPI`, `CPI`, `EV`, `EAC` + `statusFlag`) + Recharts 4-line `LineChart` (`pvCumulative`, `evCumulative`, `acCumulative`, `cashInCumulative`).
  - **`4m`**: 4 colored KPI cards (`Material`, `Manpower`, `Machine`, `Method`) + 2 Recharts `BarChart`s (`Manpower Hours by Trade`, `Machine Utilization (%)`).
  - **`summary`**: `Export CSV` / `Export Excel` / `Export PDF` buttons + 6 KPI cards (`Completion %`, `Pending Receivables`, `Pending Vendor Dues`, `Open PO Commitments`, `Cost Overrun vs Budget`, `Overdue Maint Alerts`).

#### 12. `AdminPage.tsx` (343 lines)
- **3 tabs** *(default `'users'` regardless of user perms)*:
  - **`users`** (`admin:users:manage`): Create User 5-col form (`POST /auth/users`) + Users table. *(No edit/deactivate/delete or project-member assignment UI.)*
  - **`matrix`** (`admin:roles:manage`): 44-row × 6-role toggle button grid (`PUT /auth/permissions` Allow/Deny).
  - **`audit`** (`audit:read`): 6-col Audit Trail table (`Timestamp`, `Actor`, `Action`, `Resource`, `Project`, `Status`). *(No filters, pagination, or export.)*

---

## 9. Testing Strategy, Acceptance-Test Matrix & Asset Inventory

### 9.1 Backend Test Suites (`backend/src/tests/` — 11 Vitest Files)

| Suite | Mode | Key Invariants Verified |
| --- | --- | --- |
| `acceptanceTestsAI.test.ts` | Mocked Prisma | **V3.1 Tests A–I** (matrix below) |
| `unifiedInventoryIntegration.test.ts` | Real PGlite DB + migrations | **Scenarios 1–8** including concurrency races & V2 migration (matrix below) |
| `analyticsAndEvm.test.ts` | Pure unit | Ahead (`spi=1.125, cpi=1.125, ON_TRACK`), behind (`spi=0.8, cpi=0.8, OVER_BUDGET_BEHIND`), zero-division safety (`spi=1, cpi=1, !NaN`) |
| `billingCalculator.test.ts` | Pure unit | `INTRA_STATE` (SGST 9% + CGST 9%, `GROSS` retention 5%, TDS 2% & Labour Cess 1% on `taxableValue`, `isNonBoq` → `extraItemsAmount`), `INTER_STATE` (IGST 18%, `BASIC` retention, `advanceRecoveryPct: 10`), Excel & `%PDF` export buffers |
| `boqParser.test.ts` | Pure unit | Round-trip template generation/parsing for all 6 civil types; `m3→cum`; `MATH_MISMATCH`; `AMBIGUOUS_UNIT`; `UNMATCHED_CATALOG`; `CUSTOM_OTHER`; malformed header error; non-numeric & duplicate code blocking errors |
| `inventoryAndFleet.test.ts` | Unit + Supertest | Direct stock summary (`100+200-180-20+10-5=105`, `avgRate=420`, `wastePct=10%`), GRN status (`ACCEPTED`/`PARTIAL`/`REJECTED`/over-verify throw), utilization (`87.5%`), `isServiceDue` (25h window), vendor RBAC, `P2022` schema error → `500` |
| `projectIsolation.test.ts` | Supertest | Foreign `versionId` (`404`), foreign BOQ/vendor/measurement across DSR/Analytics/Manpower/Expenses/RA Bill (`400`), foreign `clientSyncId` (`409`), batch sync cross-project isolation (`errors[]`), unassigned PM/Engineer (`403`) |
| `rbac.test.ts` | Unit + Supertest | All 6 roles' default grants/denies, unauth (`401`), denied (`403` + `AuditLog(DENIED)`), dynamic `RolePermission` override, Helmet headers (`nosniff`, `SAMEORIGIN`) |
| `siteReportsAndEvidence.test.ts` | Supertest | `stt-status`, invalid date `2026-02-31` (`400`), duplicate date `409` / `allowDuplicate: true` (`201`), locked `APPROVED` PATCH (`400`), reject `text/plain` (`400`), PNG+thumb+GPS+SHA-256 (`PHOTO`), `audio/webm;codecs=opus` (`VOICE_NOTE`), permanent delete guard (`400`), photo gallery filters, cross-project photo link (`400`) |
| `syncEngine.test.ts` | Supertest | Mixed batch: new `DSR` → `applied`, stale `DSR` (`08:00Z` vs `10:00Z`) → `conflicts`, existing `MEASUREMENT` → `deduplicated` |
| `v2Migration.test.ts` | Real SQL dump | Parses `database_backup_utf8.sql` (`orgs>=6, users>=5, projects>=8, boq>20, ra>=8, mb>50`), `TKTR-NIP-001` (`₹46.33M`, `ROADS`), `MATERIAL` expense == `SITE_ISSUE` cost parity, dry-run no-op, rollback deletes migrated projects, legacy V2 Excel parse regression |

#### Key Acceptance Matrices
- **`acceptanceTestsAI.test.ts` (Tests A–I):**
  - **A**: 10-lorry pool `{total:10, allocated:9, available:1}`; overlapping Dec dates → `409`; `MAINTENANCE` auto-releases assignment (`RELEASED_MAINTENANCE`) & blocks re-allocation (`400`).
  - **B**: Pool `1000 BAG` → `400 X`, `300 Y` → pool `300`; over-allocate `400` → `400`; Proj X receipt `350`, issue `200`, return `50`, waste `10` → remaining `90`, discrepancy `50`, pool `350`.
  - **C & G**: PM assigned X (`200`), denied Y (`403` + audit); `SITE_ENGINEER` blocked from `/pool/materials/allocate`; `INVESTOR` blocked from `manual-save`.
  - **D & E**: Distinct default BOQ sections (`ROADS` vs `BUILDINGS`); `manual-save` with `makeBaseline: true` (`201` + audit).
  - **F**: `inspect-columns` & mapped parse on shuffled headers (`Tariff, UoM, Work Particular, Scope Group, Est Qty, Cost`) → `₹975,000`.
  - **H**: 100 BOQ items totaling `₹1M`, 50 verified MBs (`EV=₹500k`), `PV=₹500k`, `AC=₹450k` → `SPI=1, CPI=1.111, ON_TRACK`.
  - **I**: Reversing `SITE_ISSUE -200` creates `REVERSAL +200`, restores remaining `90 → 290`; double reversal → `400`.
- **`unifiedInventoryIntegration.test.ts` (Real-DB Scenarios 1–8):**
  - **1–2**: 10 lorries seeded by `STOREKEEPER`, 5 allocated, Proj A strictly isolated (`[]`); `MAINTENANCE`/`BROKEN` blocked from allocation (`400`).
  - **3–4**: Overlapping dates `409`, non-overlapping `201`; cement receipt/issue/over-issue (`400`)/physical reconcile (`48` → `variance: -2`); 4M includes pool material.
  - **5–6**: Full 6-role matrix incl. `STOREKEEPER` blocked from project-local duplicate material/equipment creation (`403`); `FINANCIER` allowed `PUT /billing-config` (`200`).
  - **7 (Concurrency Races)**: 2 parallel allocations of last `1 COIL` → `[201, 400|409]`, remaining `0`; 2 parallel overlapping allocations of `LOR-008` → `[201, 409]`.
  - **8 (V2 Parity)**: `SUM(ProjectExpense.MATERIAL for invoices ['IOC/2025/4521','SRS/2025/0891','HP/2025/7712']) == SUM(MaterialStockLedger.SITE_ISSUE where referenceType='V2_MIGRATION')`.

### 9.2 Frontend Test Suites (`frontend/src/tests/` — 8 Files, Vitest + jsdom + axe-core)
- `setup.ts`: `@testing-library/jest-dom/vitest`, in-memory `localStorage` polyfill, `afterEach(cleanup)`.
- `dsrEnhanced.test.tsx`: continuous bilingual dictation (`ta-IN ↔ en-IN`, interim preview, dedup, `NotAllowedError`), photo format check, partial-upload retry without duplicate DSR `POST`, `Clear / Undo` safety, `MediaRecorder` pause/resume/re-record, reopen draft (`PATCH`), gallery → lightbox zoom `1.5x` → attach to Measurement Book; axe clean (`color-contrast` disabled).
- `e2e-flows.test.tsx`: offline DSR queue, MB `2×10×5×1.5=150` auto-calc, PM RA-01 approval. *(Note: fixture sets `labourCessAmount: 442.5` = 1% of gross instead of 1% of taxable `375`.)*
- `phase1.a11y.test.tsx`, `phase2.a11y.test.tsx`, `phase3.a11y.test.tsx`, `v3_1.a11y.test.tsx`: axe-core verification of Login (`en↔ta`), Projects, BOQ (incl. manual editor), DSR, MB, Billing, Admin, Inventory (incl. `Undo` reversal), Company Pool, Fleet (incl. `P2022` error display), Manpower, Analytics (Recharts + lineage toggle).
- `projectIsolation.test.tsx`: sidebar `"BOQ"` label check (`en`/`ta`), project-switch state resets & zero data leak on DSR and BOQ pages.

### 9.3 Sample Data, Legacy Migration & Docs Asset Inventory
- **`sample_data/` (8 `.xlsx` files)**: `BillX_V3_QA_Test_Cases_And_Data.xlsx`, `Sample_BOQ_Custom_Columns.xlsx`, `Sample_BOQ_Medical_Buildings.xlsx`, `Sample_BOQ_NH45_Roads.xlsx`, `Test_BOQ_Bridges_Thuraiyur.xlsx`, `Test_BOQ_Custom_Reordered_Buildings.xlsx`, `Test_BOQ_Parser_Validation_Cases.xlsx`, `Test_BOQ_WaterSupply_Standard.xlsx`.
- **`migration/v2_legacy/`**: `database_backup.sql` (997 KB), `database_backup_utf8.sql` (499 KB), `Standard_RA_Bill_Template.xlsx`, `standard_RA_Bill_Template (2).xlsx`, `backend_test_data/` (19 files: `Avengers_*`, `Manual_Test_*`, `RA_Bill_01..10_Test_V2.xlsx`, `Scratch_RA_01.xlsx`), `root_test_data/` (10 files: `Test_RA_Bill_01..10.xlsx`).
- **Root / `docs/` binaries**: `billxv2 document.pdf` (6.8 MB), `testflowafterinventoryupdate.pdf` (2.3 MB), `docs/BillX_V3_Detailed_Documentation.docx` (275 KB), `docs/billx_v3_workflow_diagram.jpg` (576 KB).

---

## 10. Known Quirks, Bugs, Caveats & Doc Drift Checklist

When rebuilding BillX V3 from scratch, consciously decide whether to preserve or fix each verified issue below:

### A. Backend Bugs, Security & Data-Integrity Gaps
1. **Nullable Composite Uniques**: `Material`, `PurchaseOrder`, `GoodsReceiptNote`, `Equipment`, `SparePart` use `@@unique([projectId, code])` without partial unique indexes for `projectId IS NULL` (PostgreSQL treats `NULL`s as distinct; uniqueness relies only on app pre-checks).
2. **Missing FK Constraints**: `createdById`/`verifiedById`/`recordedById`/`requestedById`/`allocatedById`/`assignedById`, `MaterialStockLedger.{fromProjectId,toProjectId}`, and `Project.migrationBatchId` have no FK constraints.
3. **RA Bill State Guards Missing**: `/submit` checks stage `{BILLABLE, REJECTED}`, whereas `/approve`, `/reject`, and `/payment` do **not** validate prior stage. `/reject` reuses `rabill:comment`. `/submit` & `/comment` do not write `AuditLog`. Auto-numbering (`RA-01`..) runs outside `$transaction`. `POST /ra-bills` does not verify linked measurements are `VERIFIED` and unbilled.
4. **Default IGST Mismatch**: `ProjectBillingConfig.igstPct` defaults to `18`, while `RaBill.igstPct` defaults to `0`.
5. **DSR Media Quirks**: `Unsupported thumbnail MIME type` is not matched in `app.ts` error handler (returns `500` instead of `400`). Thumbnail serving hardcodes `Content-Type: image/jpeg`. `POST .../attachments` and `PATCH .../attachments/:id` do not lock on `APPROVED` DSR status. Orphan attachments (`reportId: null`) can be deleted. No magic-byte verification. `DELETE .../attachments/:id` deletes DB row before disk unlink.
6. **Inventory & Pool Quirks**:
   - `GET /inventory/.../materials` spreads `...summary, ...poolSummary`, overwriting shared keys on non-pool items.
   - `POST /pool/materials/transfer` does **not** check `userHasProjectAccess` for `fromProjectId`/`toProjectId`.
   - `POST /pool/transactions/:txId/reverse` does not check `fromProjectId`/`toProjectId` separately, and does not revert `ProjectMaterialAllocation` / `GRN` / `PO` status.
   - `POST /pool/purchase-orders` does not mark linked `PurchaseRequisition` as `ORDERED`.
   - `POST /fleet/.../logs` increments `currentMeterHours` with a non-atomic read-modify-write outside `runLockedTransaction`.
   - `POST /fleet/.../maintenance` does not change equipment status on `BREAKDOWN`/`REPAIR`, and `partsUsed` executes even when `status === 'SCHEDULED'`.
   - `SparePart.stockQty` column is never updated (only `SparePartLedger` reflects live qty; `computeSparePartStock` doesn't filter `isReversed`).
   - `GET /pool/dashboard` skips `IDLE` in `equipmentByType` buckets and flags `RETIRED` assets for `serviceDue`.
7. **Analytics, Reports & Audit Quirks**:
   - `evm.ev` includes unbilled `VERIFIED` measurements, while `sCurve.evCumulative` excludes them.
   - `4m.material` costs/wastePct always use `computeStockSummary` even for pool materials.
   - `4m.method.billRejectionRate` counts `REJECT` approval actions / total bills (can exceed `100%`).
   - `expenses` & `reports` count `PARTIAL` payment status at 100% in `pendingDues`/`vendorDues`.
   - `reports` omits different KPIs across CSV/PDF/XLSX, does not sanitize `Content-Disposition` filename, defaults unknown `?format=` to `xlsx`, and logs no audit record.
   - `GET /audit` omits `INVESTOR` funded-investment check; `GET /audit/projects/:projectId` skips `STOREKEEPER`/`FINANCIER` `resourceType` filters. Zero pagination/export/redaction.
8. **Sync Quirks**: `POST /sync/.../batch` checks `offline:sync` only (not per-entity permissions); `STOCK_MOVEMENT.totalCost` omits `standardRate` fallback; `MANPOWER_LOG` skips auto-wage & ignores `notes`; `EQUIPMENT_LOG` skips meter increment; `DSR` `CLIENT_WINS` ignores `workEntries`/`predefinedTags`/`reportDate` and uses `||` (cannot clear text).
9. **Migration Caveats**: failed run leaves `MigrationBatch.status = 'IN_PROGRESS'`; rollback ignores orgs, users, investors, global pool materials/equipment, and `OPENING` ledger rows; upsert-on-code collision can leave pre-existing project ID mismatched from `summary.projectIds`.
10. **Auth/CSRF & Infra**: `verifyCsrfDoubleSubmit` passes if `billx_csrf` cookie is absent; `/refresh` does not rotate CSRF cookie; `docker-compose.yml` lacks a persistent volume for `/app/uploads`; `env.ts` skips `.env` if `.env.local` exists.

### B. Frontend Bugs & UX Gaps
1. `SiteReportsPage`: `Retry Failed Uploads` button only shows if a **photo** failed (hidden for voice-only failure); large PNGs (>2.5 MB) re-encoded to JPEG; lightbox lacks Escape/Arrow keyboard navigation & focus trap; offline queue does not store photos/voice blobs; `localStorage` draft not cleared on network-catch queue branch.
2. `MeasurementsPage`: `recalcQty` treats `0` as `1` (`|| 1`); `description` input missing; offline queue does not clear form.
3. `BillingPage`: payment fallback sends full `netPayable` ignoring already-paid balance; `selectedBill.items` and individual GST/deduction lines are not rendered.
4. `ProjectsPage`: `igstPct`, `tdsPct`, `labourCessPct` lack inputs despite being submitted and mentioned in accordion label; `"Team"` links to `/admin`, which has no project-member assignment UI.
5. `AdminPage` & `AnalyticsPage`: default tabs `'users'` / `'evm'` ignore whether the current user has permission for that tab.
6. `InventoryPage` / `ManpowerPage` / `FleetPage` / `CompanyPoolPage`: missing loading spinners on initial load/submit; `InventoryPage` omits a Vendors list table and hides PO/GRN line items; `ManpowerPage` hides `overtimeHours`, `notes`, and `vendorDues`, has stale `workerRoleId` on project switch, and initializes `expenseType` to `'LABOUR'` (mapped to `'MANPOWER'` on submit); `FleetPage` renders `DUE SOON` badge emerald instead of amber and omits maintenance table on tab; `BulkAllocationPanel` clears textarea before confirm dialog resolves.
7. `AuthenticatedMedia`: `blobUrlCache` never revoked/cleared on logout.
8. `api/client.ts`: no refresh mutex for concurrent 401s; refresh doesn't refresh CSRF token.
9. `App.tsx`: no route-level permission guard; `AppShell` mobile bottom nav only shows first 4 nav items; `syncService` only flushes active project on reconnect.
10. `ConfirmDialog` & `HistoryModal`: lack Escape/backdrop/focus-trap handlers. `index.css` forces `min-height: 44px` on all inline buttons/links. `react-i18next` lives in `devDependencies`.

### C. Outdated Repository Docs (Do Not Copy Blindly)
- `README.md`: says **Express 5** (actual runtime: `express@^4.21.2`).
- `docs/RBAC_MATRIX.md`: completely outdated (only 5 roles, omits `STOREKEEPER` & `pool:*` / `inventory:reverse`, misstates `INVESTOR`, `PM`, and `FINANCIER` permissions).
- `docs/BILLX_V3_COMPLETE_GUIDE_AND_TEST_PROCEDURE.md`: misstates `INVESTOR` finance-approve & field read access, `PM` `project:create`/`pool:allocate`, and calls voice notes `AUDIO` instead of `VOICE_NOTE`.
- `docs/BILLX_V3_STEP_BY_STEP_DATA_ENTRY_WALKTHROUGH.md`: title mentions "Phase 10", body ends at Phase 9.
- `docs/V2_TO_V3_MIGRATION.md`: only 5 roles and omits unified inventory `V2_MIGRATION` ledger ETL.
- `frontend/src/tests/e2e-flows.test.tsx`: mock fixture computes `labourCessAmount` as 1% of gross instead of 1% of taxable value.

---

## 11. From-Scratch Rebuild Execution Checklist

1. **Workspace & Infra**: Initialize monorepo (`backend/`, `frontend/`, `migration/`, `sample_data/`), Node 22, TypeScript 5.8, Docker Compose (`postgres:16-alpine`), CI workflow, `backend/scripts/{setup-local,local-pg,ensure-prisma}.mjs`, `.env.example`, `.env.local.example`.
2. **Database Layer**: Author `schema.prisma` (29 enums, 50 models; *add partial unique indexes for `projectId IS NULL` and FK constraints on actor/project ID columns if desired*), generate & deploy migrations `0001`–`0004`, build `seed.ts`.
3. **Core Backend Plumbing**: `env.ts`, `prisma.ts`, `expressAsyncPatch.ts`, `dbLocks.ts` (`Serializable` + `FOR UPDATE`), `security.ts` (Helmet, CORS, rate limits, CSRF), `authenticate.ts`, `validate.ts`, `audit.ts`, `projectScopeValidation.ts`, `permissions.ts` (44 perms × 6 roles), `rbac.ts`, `app.ts`, `server.ts`.
4. **Domain Pure Engines**: `catalogData.ts` (11 units, 40 aliases, 26 catalog items, 24 sections), `boqTemplates.ts`, `boqParser.ts`, `billingCalculator.ts`, `billingExporter.ts`, `inventoryLedger.ts`, `fleetMetrics.ts`, `analyticsEngine.ts`, `v2MigrationEngine.ts`.
5. **REST Route Modules (15)**: `auth`, `audit`, `projects`, `boq`, `site-reports`, `measurements`, `billing`, `inventory`, `pool` (`+poolEquipment`, `+poolProcurement`), `fleet`, `manpower`, `expenses`, `analytics`, `reports`, `sync`.
6. **Frontend Foundation**: Vite 6 + React 19 + Tailwind v4 + `vite-plugin-pwa`, `index.css` (WCAG 44px & amber focus ring), `i18n` (166 `en`/`ta` keys), `api/client.ts` & `errors.ts`, `AuthContext.tsx`, `offline/{db,syncService}.ts`, shared components (`AppShell`, `AuthenticatedMedia`, `ConfirmDialog`, `HistoryModal`, `StatusBadge`).
7. **Frontend Feature Pages (12) + Hooks**: `LoginPage`, `ProjectsPage`, `BoqPage`, `SiteReportsPage` (+ `imageUtils`, `useSpeechDictation`, `useVoiceNoteRecorder`), `MeasurementsPage`, `BillingPage`, `InventoryPage`, `CompanyPoolPage` (+ `PoolSubPanels`), `FleetPage`, `ManpowerPage`, `AnalyticsPage`, `AdminPage`.
8. **Migration CLIs & Verification**: `migration/{migrate_v2_to_v3,rollback_v2_migration}.ts`; pass `npm run typecheck && npm test && npm run build` across both backend (all 11 suites incl. real-DB concurrency & V2 parity) and frontend (all 8 suites incl. axe-core & project isolation).
