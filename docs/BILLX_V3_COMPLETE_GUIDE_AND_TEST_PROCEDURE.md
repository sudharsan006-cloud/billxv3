# BillX V3 — Complete Application Guide, Project Management Flow & Excel QA Procedure

BillX V3 is a full-stack, mobile-first, bilingual (**English + Tamil**), offline-capable PWA platform for infrastructure and building construction contractors. It integrates IS 1200 / CPWD-DSR BOQ management, centralized Company Pool resource allocation, site operations (Inventory, Fleet, Manpower, Direct Expenses), Daily Site Reports with photo/voice evidence, Digital Measurement Books, Running Account (RA) Billing, and 4M + Earned Value Management (EVM) analytics.

---

## 1. System Architecture & Local Environment

| Layer | Technology | Local Address / Location |
| --- | --- | --- |
| **Frontend Web / PWA** | React 19, TypeScript, Vite 6, Tailwind CSS v4, `i18next` (`en`/`ta`), Recharts, Dexie (IndexedDB) | `http://localhost:5173` (`frontend/`) |
| **Backend API** | Node.js, Express 5, TypeScript, Prisma ORM, ExcelJS, SheetJS (`xlsx`), PDFKit, Multer | `http://localhost:5000/api` (`backend/`, health check `/api/health`) |
| **Database** | Embedded PostgreSQL (`PGlite` socket server via `npm run db:local`) or external/Docker PostgreSQL 16 | `127.0.0.1:5433` (`backend/.local-pgdata/`) or `5432` |
| **Uploads Storage** | Local disk storage (photos, thumbnails, audio voice notes) | `backend/uploads/site-reports/` |

### Authentication & 3-Layer Security
Every protected API route enforces:
1. **JWT Authentication (`authenticate`)**: Short-lived access token + HTTP-only refresh cookie (`billx_refresh`) with CSRF double-submit protection (`billx_csrf` / `X-CSRF-Token`).
2. **Role-Based Access Control (`authorize`)**: Evaluates `RolePermission` DB overrides first, falling back to `DEFAULT_ROLE_PERMISSIONS` (deny-by-default; `SUCCESS` and `DENIED` actions are written to `AuditLog`).
3. **Project Scope Isolation (`requireProjectScope`)**: Non-`ADMIN` users can only access projects where they hold a `ProjectMember` record (or `Investment` record for `INVESTOR`). Cross-project BOQ items, DSRs, photos, or offline `clientSyncId` collisions are rejected server-side.

---

## 2. Roles, Permissions & Seeded Accounts

All seeded demo accounts use password **`Password@123`**:

| Account Email | Role | Default Language | Scope & Primary Responsibilities |
| --- | --- | --- | --- |
| `admin@billxv3.com` | `ADMIN` | English (`en`) | Full access across all projects; manage users, organizations, RBAC permission matrix, and Audit Logs (`/admin`). |
| `storekeeper@billxv3.com` | `STOREKEEPER` | English (`en`) | Manages Company Pool (`/pool`), Warehouse Locations, Stock Allocations, Fleet/Maintenance, and Project Stores across sites (no Billing/EVM/Project creation). |
| `pm@billxv3.com` | `PROJECT_MANAGER` | English (`en`) | Assigned to `NH-45-BYPASS`. Creates/uploads/locks BOQs, manages POs & fleet logs, approves DSRs, verifies Measurements, generates/submits/PM-approves RA Bills, views 4M/EVM & exports. |
| `engineer@billxv3.com` | `SITE_ENGINEER` | Tamil (`ta`) | Assigned to `NH-45-BYPASS`. Submits field DSRs (photos, voice notes, dictation), creates Measurement entries, logs GRNs/Site Issues, logs Fleet & Manpower, works offline and syncs. |
| `investor@billxv3.com` | `INVESTOR` | English (`en`) | Scoped via `Investment` on `NH-45-BYPASS`. Read-only field visibility + comments, rejects, or finance-approves RA Bills + views 4M/EVM and exports. |
| `finance@billxv3.com` | `FINANCIER` | English (`en`) | Reads BOQ/RA Bills across projects, configures project GST/tax rules, comments/rejects/finance-approves RA Bills, records payments (`PAID` / `PARTIALLY_PAID`), logs direct expenses, views 4M/EVM & exports. |

### Seeded Workspace Data (`npm run prisma:seed`)
- **Projects**:
  - `NH-45-BYPASS` (`ROADS`, Contract Value `₹2,50,00,000`) — 8 Baseline BOQ items, monthly schedules, sample DSR & work entry.
  - `MED-BLD-02` (`BUILDINGS`, Contract Value `₹1,80,00,000`) — 4 Baseline BOQ items, monthly schedules, sample DSR & work entry.
  - `Thuraiyur_001` (`BRIDGES`, Contract Value `₹1,20,00,000`) — Empty BOQ project (ready for testing fresh BOQ upload or manual creation).
- **Company Pool**: Central material (`CEM-OPC53`), 10 Company Lorries (`LOR-001`..`LOR-010`), and sample worker (`WRK-001`).

---

## 3. End-to-End Application Flow

```mermaid
flowchart TD
    A["1. Create Project & Tax Rules (/projects)"] --> B["2. Assign Team & Investors (/admin)"]
    B --> C["3. Define & Lock Baseline BOQ (/boq)"]
    C --> D["4. Allocate Pool Resources (/pool)"]
    C --> E["5. Site Procurement, Fleet & Manpower (/inventory, /fleet, /manpower)"]
    D --> E
    C --> F["6. Daily Site Reports + Photos/Voice (/site-reports)"]
    F --> G["7. Measurement Book Nos x L x B x D + Photo Evidence (/measurements)"]
    G -->|"PM Verify (DRAFT -> VERIFIED)"| H["8. Generate & Submit RA Bill (/billing)"]
    H -->|"Approve -> Record Payment"| I["9. 4M Analytics, EVM S-Curve & Exports (/analytics)"]
    E --> I
```

### Stage-by-Stage Lifecycle

1. **Project Creation & Statutory Billing Configuration (`/projects`)**
   - `Contract Value` and `Planned Profit` automatically compute **`Planned Budget = max(0, Contract Value - Planned Profit)`** (used as `BAC` for EVM if no BOQ baseline overrides it).
   - Progressive disclosure panel (`Tax & Statutory Rules`) configures:
     - **Tax Mode**: `INTRA_STATE` (`SGST % + CGST %`, default `9% + 9%`) or `INTER_STATE` (`IGST %`, default `18%`).
     - **Retention**: `retentionPct` (default `5%`) computed on either `GROSS` or `BASIC` (`taxableValue`).
     - **Statutory Deductions**: `TDS %` (default `2%`) and `Labour Cess %` (default `1%`), both computed on `Taxable Value`.

2. **Bill of Quantities (BOQ) & Baseline Scheduling (`/projects/:projectId/boq`)**
   - Supports **three creation paths**:
     1. **Standard 6-Column Excel Upload**: Download a project-type template (`Item No`, `Description`, `Unit`, `Quantity`, `Rate`, `Amount` + `CPWD_DSR_Catalog` + `IS1200_Units`), fill it, and upload.
     2. **Map Columns & Import (`inspect-columns` -> `parse`)**: Upload any contractor `.xlsx` with custom sheet names, multi-row title banners, or reordered/renamed columns; map columns interactively and parse.
     3. **Manual BOQ Editor**: Starts from project-type default sections (`/api/boq/default-sections/:projectType`) and saves directly via `/manual-save`.
   - **Strict Non-Guessing Parser Rules**:
     - Extracts `[DSR-CODE]` prefixes from descriptions or matches keywords against the project-type catalog.
     - Normalizes IS 1200 unit aliases (`cu.m`/`m3` -> `cum`, `sq.m`/`m2` -> `sqm`, `rm`/`m` -> `rmt`, `ton`/`tonne` -> `mt`, etc.).
     - Never silently guesses: flags `AMBIGUOUS_UNIT`, `UNMATCHED_CATALOG`, `AMBIGUOUS_CATALOG`, `MATH_MISMATCH` (`WARNING` when sheet `Amount` differs from `Qty × Rate` by `> 1`), and blocking `ERROR`s (`MISSING_FIELD`, `INVALID_NUMERIC`, `DUPLICATE_ITEM_CODE`).
     - Custom rows prefixed with `Other` (e.g. `Other — Site guard shed`) are labeled `CUSTOM_OTHER` without blocking.
   - **Immutable Versioning & Monthly Schedule**:
     - Committing creates a new `BoqVersion` (`v1`, `v2`, ...). The first committed baseline is marked `isBaseline: true`; subsequent versions deactivate prior active flags without overwriting history.
     - Automatically distributes `plannedQty` and `plannedAmount` evenly across months between `plannedStartDate` and `plannedEndDate` into `BoqSchedule` rows (driving the **EVM Planned Value `PV` S-Curve**).

3. **Company Pool & Site Operations (`/pool`, `/inventory`, `/fleet`, `/manpower`)**
   - **Company Pool (`/pool`)**: Central warehouse materials (`projectId: null`), company machinery (`OWNED`/`RENTED`), and company workers.
     - Allocating material creates an `ALLOCATE` ledger movement (`projectId` / `toProjectId`).
     - Allocating equipment or workers checks for **overlapping assignment date ranges** to prevent double-booking across sites.
   - **Project Inventory (`/inventory`)**:
     - Tabs: `Stock Balance`, `PO & GRN Procurement`, `Vendors & Ledger`.
     - **Pool Delivery Verification**: When materials are allocated from Company Pool, the project records a `SITE_RECEIPT`. Any gap (`allocatedQty - siteReceivedQty`) triggers a **Delivery Discrepancy Alert**.
     - **Procurement Cycle**: Create **Vendor** -> **Purchase Requisition** (linked to BOQ) -> **Purchase Order (PO)** -> **Goods Receipt Note (GRN)** with quality check (`ACCEPTED`, `PARTIAL`, `REJECTED`). Accepted quantities post `GRN_RECEIPT` to the immutable `MaterialStockLedger` and record `MaterialRateHistory`.
     - **Consumption & Reconciliation**: Log `SITE_ISSUE` (against a BOQ item), `WASTE` (`wastePct = wasted / (issued + wasted)`), `RETURN`, and `RECONCILIATION_ADJ`. Errors are corrected via `REVERSAL`, never deleted.
   - **Fleet & Machinery (`/fleet`)**:
     - Tabs: `Daily Logs & Assets`, `Maintenance & Spares`.
     - Logs `productiveHours`, `idleHours`, `downtimeHours`, `fuelLitres`, `fuelCost`, `rentalOrOpCost` (optionally linked to a BOQ item).
     - Auto-computes `utilizationPct = productive / totalHours * 100`, increments `currentMeterHours`, and triggers `SERVICE DUE` (`nextServiceHours - currentMeterHours <= 0`) or `DUE SOON` (`<= 25` hrs).
   - **Manpower & Expenses (`/manpower`)**:
     - Tabs: `Manpower Attendance`, `Direct Expenses & Vendor Dues`.
     - Defines `WorkerRole` (`dailyWageRate`) and logs daily `workerCount`, `hoursWorked`, `overtimeHours`, `wageCost`.
     - Logs project expenses across `MATERIAL`, `MANPOWER`, `MACHINERY`, `MOVEMENT`, `LAB_TESTING`, `CAMP_OVERHEAD`, `SUBCONTRACT`, `MISC` with payment status (`PENDING`, `PAID`, `PARTIAL`), tracking vendor dues and budget overruns.

4. **Daily Site Reports — DSR (`/projects/:projectId/site-reports`)**
   - Tabs: `Daily Report & Capture`, `Historical Photo Gallery`.
   - **Capture Features**:
     - Bilingual quick status phrases (English + Tamil) that append cleanly to notes.
     - **Speak Note** (`useSpeechDictation`): Continuous Web Speech API dictation (`en-IN` / `ta-IN`) into editable notes without overwriting existing text.
     - **Voice Note** (`useVoiceNoteRecorder`): Independent audio recording (record/pause/resume/preview/delete) uploaded as `AUDIO` attachment (`webm`/`ogg`/`m4a`/`mp3`/`wav`).
     - **Site Photos** (`imageUtils.ts`): Client-side compression for images `> 2.5 MB`, optional browser GPS tagging (`gpsLat`, `gpsLng`, `gpsAccuracy`), `PhotoCategory` classification (`GENERAL`, `EXCAVATION`, `FOUNDATION`, `REINFORCEMENT`, `CONCRETING`, `MASONRY`, `FINISHING`, `ROADWORK`, `QUALITY_CHECK`, `SAFETY`, `ISSUE_DELAY`), BOQ item link, caption, archival thumbnail, and SHA-256 checksum.
     - **Draft / Undo / Approval**: Save as `DRAFT` (reopenable later) or `SUBMITTED`; `Clear / Undo` resets unsaved edits while preserving already persisted photos; PM/Admin transitions `SUBMITTED -> APPROVED`.
   - **Historical Photo Gallery**: Filterable, paginated archive across the project by date range, BOQ item, DSR, category, and search query, with authenticated media previews (`AuthenticatedMedia.tsx`).

5. **Digital Measurement Book — MB (`/projects/:projectId/measurements`)**
   - Records `Serial No`, `Measurement Date`, `RFI Number`, `Chainage From/To`, `Side`, and **`Nos × L × B × D`** (auto-computed to 4 decimal places).
   - **Photo Evidence Linkage**: Attach project site photos (from DSRs or gallery) with optional annotations into `MeasurementPhotoEvidence`.
   - **Verification Gate**: Entries start as `DRAFT`. Only **PM or Admin** can click **Verify** (`DRAFT -> VERIFIED`). Only `VERIFIED` entries with `raBillId = null` flow into new RA Bills.

6. **RA Billing & Payment Lifecycle (`/projects/:projectId/billing`)**
   - **Generate RA Bill**: Pre-populates unbilled `VERIFIED` measurements per BOQ item as `qtyThisBill`; allows adding `Escalation` and `Extra / Non-BOQ Items`.
   - **Server-Side Calculation (`billingCalculator.ts`)**:
     - `Taxable Value = Basic This Bill + Escalation + Extra Items`
     - `Gross Amount = Taxable Value + SGST + CGST + IGST`
     - `Total Deductions = Retention + TDS + Labour Cess + Advance Recovery + Other Deductions`
     - `Net Payable = Gross Amount - Total Deductions`
   - **Stage Machine**:
     - `BILLABLE` -> `SUBMITTED` (`Submit`, PM/Admin) -> `APPROVED` (`PM Approve` or `Finance Approve` by Investor/Financier/Admin) -> `PARTIALLY_PAID` / `PAID` (`Record Payment` by Financier/Admin).
     - `REJECTED` (with mandatory reviewer comment by Investor/Financier/PM) can be resubmitted (`REJECTED -> SUBMITTED`).
   - **Exports**: Per-bill `.xlsx` and `.pdf` download.

7. **4M Analytics, EVM & Executive Exports (`/projects/:projectId/analytics`)**
   - Tabs: `EVM & S-Curve`, `4M Breakdown`, `Summary & Exports`.
   - **4M Breakdown**: Aggregates Material issued/wasted cost, Manpower wages, Machinery fuel/operating cost, and Method/BOQ progress.
   - **EVM Metrics (`analyticsEngine.ts`)**:
     - `BAC` (Baseline BOQ total or `plannedBudget`), `PV` (from `BoqSchedule` to date), `EV` (verified/billed work at BOQ rates), `AC` (material consumption + manpower + fleet + direct expenses).
     - `SV = EV - PV`, `CV = EV - AC`, `SPI = EV / PV`, `CPI = EV / AC`, `EAC = BAC / CPI`, `ETC = max(0, EAC - AC)`, `VAC = BAC - EAC`.
     - `statusFlag`: `ON_TRACK`, `AT_RISK` (`SPI < 0.95` or `CPI < 0.95`), or `OVER_BUDGET_BEHIND` (`SPI < 0.9` and `CPI < 0.9`).
   - **Show Data Lineage**: Reveals exact database record counts backing each metric.
   - **Summary Exports**: Download Executive Project Summary in `CSV`, `XLSX`, or `PDF`.

8. **Offline Mode & Conflict-Safe Sync (`sync.routes.ts`)**
   - Bootstraps project BOQ, materials, equipment, worker roles, and bilingual phrases into IndexedDB (`dexie`).
   - Offline `DSR`, `MEASUREMENT`, `STOCK_MOVEMENT`, `MANPOWER_LOG`, and `EQUIPMENT_LOG` mutations queue locally with a unique `clientSyncId` and `clientUpdatedAt`.
   - Reconnecting flushes the batch to `/api/sync/projects/:projectId/batch` with idempotent deduplication, cross-project conflict rejection, and `CLIENT_WINS` / `SERVER_WINS` conflict resolution.

---

## 4. How to Manage a Project Day-to-Day (Operational Playbook)

| Frequency | Role | Module | Recommended Workflow |
| --- | --- | --- | --- |
| **Day 0 (Setup)** | `ADMIN` / `PM` | Projects, Admin, BOQ | Create project & GST/retention config -> Assign PM, Site Engineer & Investor -> Upload/create & lock Baseline BOQ -> Allocate Pool stock/fleet. |
| **Weekly / As Needed** | `PM` | Inventory, Pool | Raise Purchase Requisitions & POs for shortfalls; monitor Pool delivery discrepancies and Equipment service warnings (`<= 25 hrs`). |
| **Daily (Morning/Evening)** | `SITE_ENGINEER` | DSR, Inventory, Fleet, Manpower | Log GRNs / Site Receipts & Site Issues; record Daily Site Report with photos + GPS + voice note/dictation; log machinery hours/fuel & labour attendance. |
| **Daily / Per Pour or Stretch** | `SITE_ENGINEER` -> `PM` | Measurements | Enter `Nos × L × B × D` + chainage + photo evidence -> PM reviews DSRs & clicks **Verify** on valid MB entries. |
| **Fortnightly / Monthly** | `PM` -> `INVESTOR` / `FINANCIER` | RA Billing, Analytics | Generate RA Bill from verified MBs -> Submit -> Finance/Investor Approve -> Record Payment -> Export PDF/XLSX & review EVM S-Curve / CPI / SPI. |

---

## 5. Excel Test Material Catalog (`sample_data/`)

All test workbooks in [sample_data/](file:///c:/Users/LENOVO/Downloads/billxv3/sample_data) have been verified directly against `parseBoqWorkbook` and `inspectBoqColumns` in [boqParser.ts](file:///c:/Users/LENOVO/Downloads/billxv3/backend/src/modules/boq/boqParser.ts):

| Workbook File | Purpose | Target Project / Mode | Verified Parser Behavior |
| --- | --- | --- | --- |
| [Sample_BOQ_NH45_Roads.xlsx](file:///c:/Users/LENOVO/Downloads/billxv3/sample_data/Sample_BOQ_NH45_Roads.xlsx) | Standard 6-column `ROADS` BOQ | `NH-45-BYPASS` (`Upload Excel BOQ`) | Direct upload & DSR match |
| [Sample_BOQ_Medical_Buildings.xlsx](file:///c:/Users/LENOVO/Downloads/billxv3/sample_data/Sample_BOQ_Medical_Buildings.xlsx) | Standard 6-column `BUILDINGS` BOQ | `MED-BLD-02` (`Upload Excel BOQ`) | Direct upload & DSR match |
| [Sample_BOQ_Custom_Columns.xlsx](file:///c:/Users/LENOVO/Downloads/billxv3/sample_data/Sample_BOQ_Custom_Columns.xlsx) | Custom headers (`Tariff`, `UoM`, `Work Particular`, `Scope Group`, `Est Qty`, `Code`, `Cost`) | `ROADS` (`Map Columns & Import`) | Tests column remapping UI |
| [Test_BOQ_Bridges_Thuraiyur.xlsx](file:///c:/Users/LENOVO/Downloads/billxv3/sample_data/Test_BOQ_Bridges_Thuraiyur.xlsx) | Standard 6-column `BRIDGES` BOQ (`BR-20.1`..`BR-24.1` + 2 `Other` rows) | `Thuraiyur_001` (`Upload Excel BOQ`) | **6 items**, `₹1,09,58,000`, `0` errors, `0` ambiguities |
| [Test_BOQ_WaterSupply_Standard.xlsx](file:///c:/Users/LENOVO/Downloads/billxv3/sample_data/Test_BOQ_WaterSupply_Standard.xlsx) | Standard 6-column `WATER_SUPPLY` BOQ (`WS-1.1`..`WS-3.4` + `Other` row) | New `WATER_SUPPLY` project | **4 items**, `₹96,50,600`, `0` errors, `0` ambiguities |
| [Test_BOQ_Custom_Reordered_Buildings.xlsx](file:///c:/Users/LENOVO/Downloads/billxv3/sample_data/Test_BOQ_Custom_Reordered_Buildings.xlsx) | Multi-row banner + sheet `Estimate_Summary` + header on Row 3 (`S.No`, `Category`, `BOQ Ref`, `Work Item`, `UOM`, `Scope Qty`, `Unit Price`, `Line Total`) | `BUILDINGS` (`Map Columns & Import`) | Inspect detects `Estimate_Summary`, `headerRowIdx: 2`, **6 items**, `₹1,31,67,250`, `0` errors (map `BOQ Ref` manually to Item Code if desired) |
| [Test_BOQ_Parser_Validation_Cases.xlsx](file:///c:/Users/LENOVO/Downloads/billxv3/sample_data/Test_BOQ_Parser_Validation_Cases.xlsx) | Two-sheet strict parser QA pack (`BOQ` + `Blocking_Errors_Test`) | `ROADS` (`Upload` + `Map Columns`) | Sheet `BOQ`: flags `MATH_MISMATCH` (`WARNING`), `AMBIGUOUS_UNIT` (`boxes`), `UNMATCHED_CATALOG`; Sheet `Blocking_Errors_Test`: blocks with `DUPLICATE_ITEM_CODE`, `MISSING_FIELD` (desc & unit), `INVALID_NUMERIC` (`ABC`) |
| [BillX_V3_QA_Test_Cases_And_Data.xlsx](file:///c:/Users/LENOVO/Downloads/billxv3/sample_data/BillX_V3_QA_Test_Cases_And_Data.xlsx) | 5-sheet QA test pack (`1_E2E_Test_Procedure`, `2_Measurement_Test_Cases`, `3_RA_Billing_Math_Check`, `4_Inventory_Fleet_Manpower`, `5_RBAC_Test_Matrix`) | Human QA reference workbook | Copy-pasteable values & expected math/status assertions across all modules |

---

## 6. Step-by-Step QA & Test Procedure

### Pre-Flight Verification
1. Ensure embedded local DB (`npm.cmd run db:local` on `127.0.0.1:5433`), backend API (`http://localhost:5000`), and frontend (`http://localhost:5173`) are running.
2. Open `http://localhost:5173/` and sign in as `admin@billxv3.com` / `Password@123`.

### Phase A — BOQ Import, Column Mapping & Strict Validation
1. **Bridges Standard Upload (`Thuraiyur_001`)**:
   - Select `Thuraiyur_001` in the top project switcher -> open **BOQ**.
   - Click **Upload Excel BOQ** and select [Test_BOQ_Bridges_Thuraiyur.xlsx](file:///c:/Users/LENOVO/Downloads/billxv3/sample_data/Test_BOQ_Bridges_Thuraiyur.xlsx).
   - Verify 6 items parse cleanly (`Total = ₹1,09,58,000`), 4 matched as `EXACT` and 2 `Other` rows as `CUSTOM_OTHER`.
   - Click **Commit BOQ** -> verify `Baseline BOQ (v1)` locks and displays in the BOQ table.
2. **Custom Column Mapping (`BUILDINGS`)**:
   - Switch to `MED-BLD-02` (or a new `BUILDINGS` project) -> **BOQ** -> **Map Columns & Import**.
   - Upload [Test_BOQ_Custom_Reordered_Buildings.xlsx](file:///c:/Users/LENOVO/Downloads/billxv3/sample_data/Test_BOQ_Custom_Reordered_Buildings.xlsx).
   - Confirm sheet `Estimate_Summary` and Header Row `3` (index `2`) are auto-detected, optionally map **Item Code** -> `BOQ Ref`, click **Parse**, and verify `₹1,31,67,250` across 6 items with 0 errors.
3. **Strict Validation & Blocking Errors**:
   - On a `ROADS` project, upload [Test_BOQ_Parser_Validation_Cases.xlsx](file:///c:/Users/LENOVO/Downloads/billxv3/sample_data/Test_BOQ_Parser_Validation_Cases.xlsx) via **Upload Excel BOQ**.
   - Confirm Sheet `BOQ` flags: Row 4 `MATH_MISMATCH` (`199999` vs computed `185000`), Row 5 `AMBIGUOUS_UNIT` (`boxes`), and Row 6 `UNMATCHED_CATALOG` (confirming unit/custom status before commit).
   - Re-upload via **Map Columns & Import**, switch sheet to `Blocking_Errors_Test` (Header Row `1` / index `0`), click **Parse**, and verify commit is **blocked** due to `DUPLICATE_ITEM_CODE`, `MISSING_FIELD`, and `INVALID_NUMERIC`.

### Phase B — Pool Allocation, Stores, Fleet & Manpower
1. Open **Company Pool** -> **Materials** -> allocate `200` bags of `CEM-OPC53` (out of 350 remaining) to `Thuraiyur_001` (or a new project).
2. Switch to that project -> **Inventory** -> verify the **Delivery Discrepancy Alert** (`Allocated 200 vs Site Received 0`), then record a **Site Receipt** for `195` bags (confirming `5` bag discrepancy remains flagged).
3. In **PO & GRN**, create a Vendor, PO, and GRN (`Delivered = 200`, `Accepted = 190`, `Rejected = 10`) -> verify GRN status = `PARTIAL` and stock increases by `+190`.
4. In **Fleet**, log `6.5` productive hrs, `1.0` idle, `0.5` downtime, `35 L` fuel for an asset -> verify Utilization `81.25%` and meter hours increment by `+7.5`.
5. In **Manpower**, log worker attendance and a direct expense -> verify both reflect in **4M & EVM** Actual Cost (`AC`).

### Phase C — DSR Media, Measurement Evidence & RA Billing Flow
1. Open **Site Reports** on `NH-45-BYPASS`:
   - Select a BOQ item, enter executed qty, test **Speak Note** dictation and/or **Voice Note** audio recorder, upload a `.jpg`/`.png` photo with GPS tag & category, click **Save Draft**, reopen draft, then **Submit Report**.
   - Switch to **Historical Photo Gallery**, filter by BOQ item/category, and verify the photo + metadata render cleanly.
2. Open **Measurements**:
   - Create entry (`Nos = 2`, `L = 50`, `B = 3`, `D = 1.2`) -> verify auto-computed quantity = `360.0000`.
   - Link the DSR photo as **Photo Evidence** with annotation, save, then click **Verify** (`DRAFT -> VERIFIED`).
3. Open **RA Billing**:
   - Click **Generate RA Bill** -> verify `360` unbilled verified units pre-fill.
   - Verify tax/deduction math against Sheet `3_RA_Billing_Math_Check` in [BillX_V3_QA_Test_Cases_And_Data.xlsx](file:///c:/Users/LENOVO/Downloads/billxv3/sample_data/BillX_V3_QA_Test_Cases_And_Data.xlsx).
   - Transition: **Submit** -> **Approve** -> **Record Payment** -> export **Excel** and **PDF**.
4. Open **4M & EVM** -> toggle **Show Data Lineage** -> export `CSV`, `XLSX`, and `PDF` executive summaries.

### Phase D — RBAC & Offline Verification
1. Sign out and sign in using `engineer@billxv3.com` (`Password@123`) -> verify Tamil UI loads, `Thuraiyur_001` is hidden (project isolation), and BOQ commit / RA approval actions are hidden/forbidden.
2. Toggle browser network to **Offline** (`Online` pill turns `Offline`), submit a DSR, switch back to **Online**, and verify **Sync Now** clears the IndexedDB queue without duplicating records.
