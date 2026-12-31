# BillX V3 — Enterprise Construction PM, Inventory, 4M Analytics & RA Billing Platform

BillX V3 is a full-stack, mobile-first, bilingual (**English + Tamil**), offline-capable PWA platform for infrastructure and building contractors.

## Architecture Overview

- **Backend (`backend/`)**: Node.js + TypeScript + Express 5 + PostgreSQL + Prisma ORM (`prisma/schema.prisma`)
  - **RBAC & Tenant Isolation**: 6 canonical roles (`ADMIN`, `STOREKEEPER`, `PROJECT_MANAGER`, `SITE_ENGINEER`, `FINANCIER`, `INVESTOR`) with server-side permission checks (`authorize`) + `projectId` membership/investor scope enforcement (`requireProjectScope`) and security audit logs (`AuditLog` for both `SUCCESS` and `DENIED` actions).
  - **IS 1200 BOQ Templates & Strict Parser**: ExcelJS templates for 6 project types (`ROADS`, `BUILDINGS`, `BRIDGES`, `CULVERTS_DRAINAGE`, `IRRIGATION_CANAL`, `WATER_SUPPLY`) + `"OTHER"` fallback; strict non-guessing parser flagging ambiguous units, unmatched catalog rows, and math errors; immutable baseline versioning.
  - **Field & Billing Workflows**: Bilingual Daily Site Reports (quick phrases, photo/voice upload, voice dictation, draft/undo), Digital Measurement Book (`Nos × L × B × D`), RA Billing lifecycle (`BILLABLE -> SUBMITTED -> APPROVED -> PAID/PARTIALLY_PAID/REJECTED`), Excel/PDF exports.
  - **Operations (Phase 2)**: Vendors, Material Rate History, BOQ-linked Purchase Requisitions, POs, GRNs with quality verification (`ACCEPTED | PARTIAL | REJECTED`), immutable `MaterialStockLedger`, Stock Reconciliation, Fleet & Machinery utilization/fuel/maintenance alerts & spare parts, Manpower attendance, and Direct Expenses/Vendor Dues.
  - **Intelligence & Offline Sync (Phase 3)**: 4M Analytics (Material, Manpower, Machine, Method), live EVM (`PV`, `EV`, `AC`, `SV`, `CV`, `SPI`, `CPI`, `EAC`, `ETC`, `VAC`, monthly S-Curve) with Data Lineage transparency, Summary Exports (`CSV`, `XLSX`, `PDF`), and IndexedDB offline sync batch engine with timestamp conflict detection.
- **Frontend (`frontend/`)**: React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + Recharts + `i18next` (`en`/`ta`) + `vite-plugin-pwa` + `dexie` IndexedDB.
- **Migration (`migration/`)**: Non-destructive V2 MariaDB SQL dump ETL (`migrate_v2_to_v3.ts`) & batch rollback (`rollback_v2_migration.ts`).

## Local Setup (Quick Start — No External PostgreSQL Required)

You can run BillX V3 completely locally using **Node.js 20+** and the built-in embedded PostgreSQL (`PGlite`) server, or with Docker/external PostgreSQL 16.

### Option A: Zero-Install Embedded PostgreSQL (Recommended for Quick Local Run)

1. **Terminal 1 — Setup & Start Local Database** (applies all Prisma migrations automatically):
   ```bash
   cd backend
   npm install
   npm run setup:local
   npm run db:local
   ```
   *(Keep Terminal 1 running. It stores local DB files in `backend/.local-pgdata/` and listens on `127.0.0.1:5433`.)*

2. **Terminal 2 — Generate Prisma Client, Seed Data & Start Backend API**:
   ```bash
   cd backend
   npm run prisma:generate
   npm run prisma:seed
   npm run dev
   ```
   *(API runs at `http://localhost:5000`.)*

3. **Terminal 3 — Start Frontend Web App**:
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
   Open **`http://localhost:5173/`** in your browser.

---

### Option B: Docker Compose / External PostgreSQL 16

1. Start PostgreSQL via `docker compose up -d postgres` (or point `backend/.env` from `backend/.env.example` to your PostgreSQL server on port `5432`).
   If running the full stack via `docker compose up`, you must export or provide a `.env` file with `JWT_SECRET` and `JWT_REFRESH_SECRET` (minimum 32 random characters each); `docker-compose.yml` rejects startup if either variable is unset.
2. Run backend setup & start:
   ```bash
   cd backend
   npm install
   npx prisma migrate deploy
   npm run prisma:generate
   npm run prisma:seed
   npm run dev
   ```
3. Start frontend (`cd frontend && npm install && npm run dev`).

### Updating After `git pull` (Existing Team Clones)

If you already cloned earlier and pulled new commits (including migrations such as `0004_unified_company_inventory`):

1. Stop any running `db:local`, backend, and frontend terminals (`Ctrl+C`).
2. Update dependencies, regenerate Prisma Client, and restart local DB (migrations apply automatically on startup):
   ```bash
   cd backend
   npm install
   npm run setup:local
   npm run db:local
   ```
3. In Terminal 2, re-run the idempotent seed and start the backend (`npm run dev` also auto-regenerates Prisma Client if `schema.prisma` changed):
   ```bash
   cd backend
   npm run prisma:generate
   npm run prisma:seed
   npm run dev
   ```
4. In Terminal 3, install any new frontend packages and start Vite:
   ```bash
   cd frontend
   npm install
   npm run dev
   ```

---

### Seeded Demo Accounts & Data (Password: `Password@123`)
- **Admin** (access to all seeded projects): `admin@billxv3.com`
- **Storekeeper / Fleet Manager** (Company Pool, Inventory, Fleet, Manpower): `storekeeper@billxv3.com`
- **Project Manager** (scoped to `NH-45-BYPASS`): `pm@billxv3.com`
- **Site Engineer** (scoped to `NH-45-BYPASS`, Tamil UI default): `engineer@billxv3.com`
- **Financier** (RA Bill approvals, payments, billing config): `finance@billxv3.com`
- **Investor** (read-only + billing approvals on funded projects): `investor@billxv3.com`

**Seeded Projects & Modules (`npm run prisma:seed`)**:
- `NH-45-BYPASS` (`ROADS`) — 8 Baseline BOQ items, schedules, sample DSR + work entry
- `MED-BLD-02` (`BUILDINGS`) — 4 Baseline BOQ items, schedules, sample DSR + work entry
- `Thuraiyur_001` (`BRIDGES`) — Empty BOQ project for testing fresh BOQ creation
- Central Warehouse pool stock (`CEM-OPC53`), locations (`WH-CENTRAL`, `SITE-NH45`), 10 Company Lorries (`LOR-001`..`LOR-010`), and sample worker (`WRK-001`)
- Global Master Data (`Units`, `Categories`, `GST Slabs`, `Warehouses`, `Materials`, `Vendors/Suppliers`, `Material-Vendor Mappings`), plus sample **Organization Address Detail** (`Vaigai Infra Developers Pvt Ltd`, `Kaveri Civil Subcontractors Pvt Ltd`) and **Investor Address Detail** (`Pandiyan Capital Holdings Pvt Ltd`, `Temasek Venture LLP`)
- Ready-to-upload Excel test files are included under `sample_data/` and workflow walkthroughs under `docs/` (`docs/billx_v3_workflow_diagram.jpg`).

## Verification Commands

- Backend: `cd backend && npm run typecheck && npm test && npm run build`
- Frontend: `cd frontend && npm run typecheck && npm test && npm run build`
