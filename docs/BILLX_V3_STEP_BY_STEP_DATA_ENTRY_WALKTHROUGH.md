# BillX V3 — Step-by-Step Walkthrough With Exact Sample Data (Phase 0 to Phase 10)

This guide walks through creating and managing **one complete project from scratch** (`TR-HWY-2026 — Trichy Ring Road Widening`) across every screen and form field in BillX V3. Every field name, dropdown option, button label, and number below matches the live application.

![BillX V3 Workflow Diagram](./billx_v3_workflow_diagram.jpg)

---

## Phase 0 — Sign In (`http://localhost:5173/login`)

1. Open `http://localhost:5173` in Chrome/Edge.
2. Enter:
   - **Email**: `admin@billxv3.com`
   - **Password**: `Password@123`
3. Click **Sign In**.
4. You land on **Projects** (`/projects`), with the green **Online** pill at top-right.

> *Note on Roles*: `ADMIN` sees all projects and all modules. If you later sign in as `pm@billxv3.com` or `engineer@billxv3.com`, they only see projects explicitly assigned to them in `ProjectMember` (e.g. seeded `NH-45-BYPASS`).

---

## Phase 1 — Create a Project (`/projects`)

Click **New Project** and fill in every field as follows:

| Field Label | Exact Value to Enter | Notes |
| --- | --- | --- |
| **Project Code \*** | `TR-HWY-2026` | Unique project code |
| **Project Name \*** | `Trichy Ring Road Widening Pkg-1` | Shown in top project selector |
| **Project Type** | `ROADS` | Options: `ROADS`, `BUILDINGS`, `BRIDGES`, `CULVERTS_DRAINAGE`, `IRRIGATION_CANAL`, `WATER_SUPPLY`, `OTHER` |
| **Client / Owner** | `State Highways Department` | Optional text |
| **Location** | `Tiruchirappalli, Tamil Nadu` | Optional text |
| **Contract Value \*** | `10000000` | `₹1,00,00,000` |
| **Planned Profit \*** | `1500000` | `₹15,00,000` |
| **Planned Budget** | *(Auto-calculated)* `₹85,00,000` | Read-only (`Contract Value - Planned Profit`) |
| **Start Date** | `2026-01-01` | Used to spread BOQ monthly EVM `PV` schedules |
| **End Date** | `2026-12-31` | Used as schedule end date |

Click **Tax & Statutory Rules (GST, Retention, TDS, Labour Cess)** to expand it:

| Field Label | Exact Value to Enter | Notes |
| --- | --- | --- |
| **Tax Mode** | `Intra-State (SGST+CGST)` | Select `Inter-State (IGST)` for 18% IGST instead |
| **SGST %** | `9` | Default `9` |
| **CGST %** | `9` | Default `9` |
| **Retention % & Base** | `5` and `Gross` | `Gross` (5% on `Taxable + GST`) or `Basic` (5% on `Taxable`) |

*(TDS `2%` and Labour Cess `1%` are applied automatically by default.)*

Click **Save**.
- **What happens**: BillX creates the project + billing config, sets `TR-HWY-2026` as the active project, and automatically opens its **BOQ** page (`/projects/<id>/boq`).

---

## Phase 2 — Verify Team & Roles (Optional, `/admin`)

All 6 roles (`admin@billxv3.com`, `storekeeper@billxv3.com`, `pm@billxv3.com`, `engineer@billxv3.com`, `finance@billxv3.com`, `investor@billxv3.com`, password `Password@123`) are pre-seeded. To add extra team members:
1. Click **Admin & RBAC** in the left sidebar -> stay on **Users & Roles** tab.
2. Fill the **Create User** bar (`Full Name *`, `Email *`, `Password (min 8) *`, `Role *`, `Organization`) and click **Create User**.
3. *(Use **Permission Matrix** to toggle role overrides, and **Security & Audit Logs** to inspect `SUCCESS` / `DENIED` entries.)*

---

## Phase 3 — Build & Lock Baseline BOQ (`/projects/<id>/boq`)

You have **three ways** to populate BOQ items for `TR-HWY-2026`. Choose **one** (Option A is quickest to type, Option B/C use Excel):

### Option A — Manual BOQ Editor (No Excel needed)
1. Switch to the **Manual BOQ Editor** tab.
2. **Version Label**: `Baseline BOQ v1`
3. Add / keep the following line items across sections (so all downstream Phase 4–9 numbers match):

| Section | Item Code | Description | Unit | Planned Qty | Unit Rate (`₹`) | Planned Amount (`₹`) |
| --- | --- | --- | --- | ---: | ---: | ---: |
| `1. Site Clearing & Earthwork` | `DSR-16.1` | `Clearing and grubbing road land` | `sqm` | `10000` | `45` | `4,50,000` |
| `1. Site Clearing & Earthwork` | `DSR-16.2` | `Earthwork in excavation in ordinary soil` | `cum` | `5000` | `260` | `13,00,000` |
| `2. Granular Sub-base (GSB & WMM)` | `MORTH-401` | `Granular Sub-Base (GSB) Grading-I` | `cum` | `2000` | `1850` | `37,00,000` |
| `2. Granular Sub-base (GSB & WMM)` | `MORTH-406` | `Wet Mix Macadam (WMM) base course` | `cum` | `1500` | `2350` | `35,25,000` |
| `4. Drainage, Shoulders & Road Furniture` | `OTHER-01` | `Other — Temporary barricading and traffic diversion` | `ls` | `1` | `1025000` | `10,25,000` |

4. Click **Save Manual BOQ**.
   - **What happens**: Saves `v1` as `Baseline` (`isBaseline: true`), total **`₹1,00,00,000`**, and generates 12 monthly `BoqSchedule` rows across `2026-01`..`2026-12` for EVM Planned Value (`PV`).

### Option B — Standard Excel Upload
1. Stay on **Upload Excel BOQ** tab -> choose [Sample_BOQ_NH45_Roads.xlsx](file:///c:/Users/LENOVO/Downloads/billxv3/sample_data/Sample_BOQ_NH45_Roads.xlsx) (or [Test_BOQ_Bridges_Thuraiyur.xlsx](file:///c:/Users/LENOVO/Downloads/billxv3/sample_data/Test_BOQ_Bridges_Thuraiyur.xlsx) if creating a `BRIDGES` project).
2. Review the parsed preview table (green `EXACT` DSR matches) -> set Version Label `Baseline BOQ` -> click **Commit BOQ**.

### Option C — Custom Excel Column Mapping
1. Click **Map Columns & Import** -> upload [Sample_BOQ_Custom_Columns.xlsx](file:///c:/Users/LENOVO/Downloads/billxv3/sample_data/Sample_BOQ_Custom_Columns.xlsx) (for `ROADS`) or [Test_BOQ_Custom_Reordered_Buildings.xlsx](file:///c:/Users/LENOVO/Downloads/billxv3/sample_data/Test_BOQ_Custom_Reordered_Buildings.xlsx) (for `BUILDINGS`).
2. Confirm detected sheet & header row -> adjust any dropdown mappings if needed -> click **Parse** -> **Commit BOQ**.

---

## Phase 4 — Allocate Central Resources from Company Pool (`/pool`)

> All materials and fleet equipment are centrally registered in **Company Pool** first and allocated to projects (`POST /api/inventory/projects/:id/materials` and `/fleet/projects/:id/equipment` are blocked with `403` to prevent duplicate local items).

1. Click **Company Pool** in the sidebar.
2. **Register & Allocate Materials (`Materials Pool` tab)**:
   - Under **Register New Company Pool Material**:
     - **Code \***: `AGG-20MM` | **Name \***: `20mm Blue Metal Aggregate` | **Unit \***: `cum` | **Rate (₹)**: `1150` | **Opening Stock**: `500` -> click **Add Material**.
   - Under **Allocate Material to Project** (1st allocation):
     - **Pool Material**: `CEM-OPC53` *(seeded pool starts with 350 bags remaining)*
     - **Target Project**: `TR-HWY-2026 — Trichy Ring Road Widening Pkg-1`
     - **Quantity \***: `200` | **Batch / Lot**: `LOT-CEM-01` | **Challan / Remarks**: `DC-2026-001` -> click **Allocate to Site** -> confirm.
   - Under **Allocate Material to Project** (2nd allocation):
     - **Pool Material**: `AGG-20MM` | **Target Project**: `TR-HWY-2026` | **Quantity \***: `200` | **Batch / Lot**: `LOT-AGG-01` | **Challan / Remarks**: `DC-2026-002` -> click **Allocate to Site** -> confirm.
3. **Allocate Lorry (`Fleet & Lorries` tab)**:
   - Under **Allocate Fleet Asset to Project**:
     - **Asset**: `LOR-010 — Tipper Lorry #10 (ACTIVE)` *(LOR-001..009 are already assigned to seeded projects)*
     - **Target Project**: `TR-HWY-2026 — Trichy Ring Road Widening Pkg-1`
     - **From \***: `2026-12-16` | **To**: `2026-12-31` | **Driver / Operator**: `Murugan`
   - Click **Allocate Asset** -> confirm.

---

## Phase 5 — Site Inventory, Procurement & Stores (`/projects/<id>/inventory`)

Ensure `TR-HWY-2026` is selected in the top bar, then open **Inventory**:

### 5A. Verify Pool Deliveries (`Stock & Issues` tab)
Notice `CEM-OPC53` and `AGG-20MM` show delivery discrepancy alerts (`Allocated 200` vs `Received 0`).
1. Under **Issue / Receipt / Return / Waste**:
   - **Material**: `CEM-OPC53 — OPC 53 Grade Cement` | **Movement Type**: `Site Receipt (+)` | **Quantity \***: `195` | **BOQ Item**: `General Store` | **Batch / Lot**: `LOT-CEM-01` | **Remarks**: `5 bags torn during unloading` -> click **Record Movement** -> confirm (`Site Received = 195`, `Discrepancy: 5` remains flagged).
   - **Material**: `AGG-20MM — 20mm Blue Metal Aggregate` | **Movement Type**: `Site Receipt (+)` | **Quantity \***: `200` | **BOQ Item**: `General Store` | **Batch / Lot**: `LOT-AGG-01` | **Remarks**: `Full load verified` -> click **Record Movement** -> confirm (`Remaining = 200`).

### 5B. Add Vendor (`Vendors & Ledger` tab)
- **Vendor Name \***: `Sri Amman Blue Metals` | **GSTIN**: `33AABCS1429B1Z5` | **Contact Person**: `Senthil` | **Phone**: `9876543210` -> click **Add Vendor**.

### 5C. Issue PO & Verify GRN (`Purchase Orders & GRN` tab)
1. **Issue PO**:
   - **PO Number \***: `PO-2026-101` | **Vendor \***: `Sri Amman Blue Metals` | **Material \***: `AGG-20MM — 20mm Blue Metal Aggregate` | **Qty \***: `100` | **Rate (₹) \***: `1150` -> click **Issue PO** (`Total = ₹1,15,000`).
2. **Goods Receipt Note (GRN Quality Check)**:
   - **GRN No \***: `GRN-101` | **Against PO**: `PO-2026-101 (Sri Amman Blue Metals)` | **Vendor \***: `Sri Amman Blue Metals` | **Material \***: `AGG-20MM — 20mm Blue Metal Aggregate`
   - **Delivered Qty \***: `100` | **Accepted Qty \***: `95` | **Rejected Qty**: `5` | **Unit Rate (₹) \***: `1150` -> click **Verify Quality & Post GRN**.
   - **Result**: GRN quality evaluates as `PARTIAL`, and `95` cum enters the `MaterialStockLedger` (`₹1,09,250`).

### 5D. Issue Stock to Work (`Stock & Issues` tab)
- Under **Issue / Receipt / Return / Waste**:
  - **Material**: `AGG-20MM — 20mm Blue Metal Aggregate` | **Movement Type**: `Site Issue (-)` | **Quantity \***: `100` | **BOQ Item**: `MORTH-401` | **Remarks**: `GSB Layer 1 spreading` -> click **Record Movement** -> confirm.
  - **Result**: Remaining stock drops by `100` cum; `₹1,15,000` is tracked into Material Cost (`4M` & EVM `AC`).

---

## Phase 6 — Fleet & Manpower Logs (`/fleet` and `/manpower`)

### 6A. Fleet Daily Log (`Fleet` -> `Daily Logs & Assets` tab)
1. Under **Log Daily Hours, Fuel & Trips**:
   - **Equipment \***: `LOR-010 — Tipper Lorry #10`
   - **Date \***: `2026-12-16`
   - **Productive Hrs**: `6.5`
   - **Idle / Downtime Hrs**: `1.0` (left box) and `0.5` (right box)
   - **Fuel (Litres)**: `35`
   - **Fuel Cost (₹)**: `3325`
   - **Trip Origin**: `Crusher Yard`
   - **Trip Destination**: `Ch. 0+500`
2. Click **Save Equipment Log**.
   - **Result**: Total hours = `8.0`, Utilization = **`81.25%`**, Meter Hours increment by `+7.5` (`productive + idle`), Machine Op Cost (`6.5 × ₹1,850` = `₹12,025`) + Fuel (`₹3,325`) = `₹15,350` feeds 4M Machine & EVM `AC`.

### 6B. Manpower & Direct Expense (`Manpower`)
1. On **Manpower Attendance** tab -> **Add Role**:
   - **Trade Name (EN) \***: `Mason`
   - **Trade Name (Tamil)**: `கொத்தனார்`
   - **Daily Wage (₹) \***: `950`
   - Click **Add Role**.
2. Under **Log Daily Crew Attendance**:
   - **Trade Role \***: `Mason (₹950/d)`
   - **Date \***: `2026-12-16`
   - **Workers \***: `6`
   - **Hours / Worker**: `8`
   - **BOQ Item**: `MORTH-401`
   - Click **Save Attendance Log** (`Wage Cost = 6 × 950 = ₹5,700`).
3. Switch to **Direct Expenses & Vendor Dues** tab:
   - **Type**: `Lab / QA Testing`
   - **Category \***: `Proctor & Cube Strength Test`
   - **Amount (₹) \***: `12500`
   - **Vendor**: `Sri Amman Blue Metals`
   - Click **Add Expense Entry**.
   - **Result**: Shows `₹12,500` under `Pending Dues` and adds to `AC`.

---

## Phase 7 — Daily Site Report + Photo/Voice (`/projects/<id>/site-reports`)

1. Open **Site Reports** -> **Daily Report & Capture** tab.
2. Enter:
   - **Report Date**: `2026-12-16`
   - **Site Weather**: `Clear / Sunny`
   - **Quick Status Phrases**: Click `Excavation work in progress`
   - **Work Done Today (BOQ Item)**: `DSR-16.2 — Earthwork in excavation in ordinary soil`
   - **Quantity Executed**: `360`
   - **Site Notes**: Type `Completed subgrade excavation Ch. 0+000 to Ch. 0+060 both sides.` (or click **Speak Note** to dictate)
3. **Site Photo Documentation**:
   - Leave `Compress >2.5MB` and `Tag GPS` checked -> click **Add Site Photo** -> choose a `.jpg` or `.png` image.
   - Enter **Caption**: `Excavation Ch. 0+000 to 0+060`, **Category**: `EXCAVATION`, **BOQ Item**: `DSR-16.2`.
4. **Audio Voice Note** (optional): Click **Add Voice Note** -> record -> **Stop** -> preview playback.
5. Click **Save Draft**, verify it appears under `Recent Daily Reports` as `DRAFT`, click **Reopen Draft** to confirm everything restores, then click **Submit Report** (`SUBMITTED`).
6. As PM/Admin, click **Approve** on the submitted report (`APPROVED`).
7. Switch to **Historical Photo Gallery** tab -> filter by `EXCAVATION` or `DSR-16.2` to verify your archived photo + metadata.

---

## Phase 8 — Measurement Book & Verification (`/projects/<id>/measurements`)

1. Open **Measurements**.
2. **Entry 1 (`DSR-16.2`)**:
   - **BOQ Item \***: `DSR-16.2 — Earthwork in excavation in ordinary soil (cum)`
   - **Measurement Date \***: `2026-12-16`
   - **RFI No.**: `RFI-101`
   - **Chainage From**: `0.000`
   - **Chainage To**: `0.060`
   - **Side**: `Both Sides` (`BOTH`)
   - **Nos**: `2`, **Length**: `60`, **Breadth**: `3`, **Depth**: `1`
   - **Quantity \*** *(auto-computed)*: `360` (`2 × 60 × 3 × 1`)
   - **Supporting Site Photo Evidence**: Select your `Excavation Ch. 0+000 to 0+060` photo from the dropdown, add annotation `Verified trench depth 1.0m`, click **Link Selected Photo**.
   - Click **Add Measurement** -> appears as `DRAFT`.
3. **Entry 2 (`MORTH-401`)**:
   - **BOQ Item \***: `MORTH-401 — Granular Sub-Base (GSB) Grading-I (cum)`
   - **Measurement Date \***: `2026-12-16`
   - **RFI No.**: `RFI-102`
   - **Chainage From**: `0.000`, **Chainage To**: `0.100`, **Side**: `LHS`
   - **Nos**: `1`, **Length**: `100`, **Breadth**: `7.5`, **Depth**: `0.2`
   - **Quantity \*** *(auto-computed)*: `150` (`1 × 100 × 7.5 × 0.2`)
   - Click **Add Measurement**.
4. **Verify Measurements (PM / Admin)**:
   - Click **Verify** on both entries -> both transition from `DRAFT` to **`VERIFIED`**.

---

## Phase 9 — Generate RA Bill, Collect Payment & Check 4M/EVM (`/billing` & `/analytics`)

### 9A. RA Billing (`/projects/<id>/billing`)
1. Open **RA Billing** -> click **Create RA Bill**.
2. Notice `DSR-16.2` auto-fills `360` (`Verified Unbilled`) and `MORTH-401` auto-fills `150`!
3. Keep:
   - **Period From**: `2026-12-01`
   - **Period To**: `2026-12-31`
   - **Escalation (₹)**: `0`
   - **Extra Items (₹)**: `0`
4. Click **Generate RA Bill** (`RA-01`, stage `BILLABLE`).
5. **Verify Calculated Totals** (matching `billingCalculator.ts`):
   - `Basic (This Bill)` = `(360 × ₹260) + (150 × ₹1,850)` = `₹93,600 + ₹2,77,500` = **`₹3,71,100.00`**
   - `SGST (9%)` = **`₹33,399.00`** | `CGST (9%)` = **`₹33,399.00`**
   - `Gross (+GST)` = **`₹4,37,898.00`**
   - `Retention (5% of Gross)` = `₹21,894.90` | `TDS (2%)` = `₹7,422.00` | `Labour Cess (1%)` = `₹3,711.00`
   - `Total Deductions` = **`- ₹33,027.90`**
   - `Net Payable` = **`₹4,04,870.10`**
6. **Workflow Transitions**:
   - Click **Submit for Approval** -> stage becomes `SUBMITTED`.
   - Enter remark `Verified against RFI-101 and RFI-102` -> click **Approve & Certify** -> stage becomes `APPROVED`.
   - Enter `404870.10` in the `Paid INR` box -> click **Record Payment** -> stage becomes **`PAID`**.
   - Click **Export Excel** and **Download PDF** to download the RA Bill abstract.

### 9B. 4M & EVM Analytics (`/projects/<id>/analytics`)
1. Open **4M & EVM**:
   - **EVM & S-Curve** tab: Inspect `BAC` (`₹1,00,00,000`), `PV`, `EV` (`₹3,71,100`), `AC` (`₹1,15,000` material + `₹12,025` op + `₹3,325` fuel + `₹5,700` manpower + `₹12,500` testing = `₹1,48,550`), `SPI`, `CPI`, `EAC`, `ETC`, `VAC`, and monthly S-Curve chart.
   - Click **Show Data Lineage** to audit the exact record counts behind each metric.
   - **4M Breakdown** tab: Inspect Material, Manpower, Machine, and Method distribution.
   - **Summary & Exports** tab: Download executive reports in **CSV**, **XLSX**, or **PDF**.
