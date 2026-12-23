# Hindustan Calcy — Saw Mill Calculator, Billing & Timber Management Suite

Production web application for **Hindustan Saw Mills and Wood Industries** covering timber measurement calculations (**Sawn Sizes**, **Plywood**, **Ready Boards**, and **Round Logs**), GST invoicing, payment tracking with **Split (Cash / UPI / Bank)** breakdowns, phone-based **Customer profiles**, **Measurement Sheets** (with Form No. 29 Transit Permit letters & Sub-Invoice splitting), **Business Analytics**, **Supabase cloud sync**, and a **CRM REST API**.

Built with **React 19**, **TypeScript**, **Vite 8**, **Supabase (PostgreSQL + Realtime)**, **jsPDF / pdf.js**, and **Vercel Serverless Functions** — styled in the **Warm Walnut Wood & Soft Ivory Cream** theme and optimized for mobile phones and desktop use.

---

## Table of Contents

1. [What This Calculator Can Do](#what-this-calculator-can-do)
2. [Pages & Routes](#pages--routes)
3. [Calculation Formulas](#calculation-formulas)
4. [How the Database Is Connected](#how-the-database-is-connected)
5. [Serverless API & CRM Sync](#serverless-api--crm-sync)
6. [Environment Variables](#environment-variables)
7. [Project Structure](#project-structure)
8. [Setup, Scripts & Deployment](#setup-scripts--deployment)

---

## What This Calculator Can Do

### 1. Sawn Sizes, Plywood & Ready Boards
- **Timber Calculation**: Enter Length (ft), Width (in), Thickness (in), Pieces, and Rate to calculate **CFT**, **SQFT**, **RFT**, and line amounts live on every keystroke.
- **Plywood & Ready Boards**: Dedicated sheet billing modes supporting **SQFT** or **PCS** pricing, brand presets, and board sizes (including **8×6** ready boards and **K Board** options).
- **Mobile-First Quick Entry**: Compact keyboard-attached quick-dimension entry dock on phones (`Done` / `+ Add Row`) with zero horizontal overflow.

### 2. Round Logs (Hoppus Formula)
- **3-Stage Round Log Workflow**: **Entry** → **Girth Sorting** → **Slab Pricing**.
- Supports **CFT** and **CBM** output units, girth sorting in ascending order by length & girth, and formatted girth display (e.g. `2' 11''`).
- **Sub-Logs**: Add sub-log rows inline directly from the calculator (`log no (a)`, `log no (b)`, etc.).
- **Custom Above-Girth Slabs**: For logs above `48"`, shows the girth in inches so staff can enter a custom slab threshold (e.g. `Above 58"`, `Above 60"`) and price each slab separately.
- **Measurement Sheet View**: Displays round log girth and length in meters when generating measurement-only sheets.

### 3. Unified Customer Setup & GST Automation
- Single compact **Step 1** screen with **`Sales` | `Purchase`** toggle in the top dark-walnut navbar, **Bill To** / **Ship To** (with District & State), Date, and bottom **`Continue With`** dock (**`Round Logs`** | **`Sawn Sizes`**).
- Entering a **15-digit GSTIN** automatically switches the bill from **B2C** to **B2B** and fetches taxpayer name/address through `/api/gstin`.

### 4. Charges, GST, Discount & Payment Tracking (Last Section)
- **Compact Horizontal Additional Charges**: `Plaining & Milling` (per-unit or flat total toggle with volume summary), `Carpentry`, `Transportation`, and `Other charges`.
- **Optional GST**: Defaults to **18%** taxable calculation when a taxable base is entered; leave blank to omit GST from the invoice.
- **Enquiry vs Confirm**:
  - **`Enquiry`**: Saves as an unconfirmed pending quote and starts a fresh sheet.
  - **`Confirm`**: Permanently marks confirmed (requires explicit manual unconfirm if reverted) and expands the inline payment & discount panel.
- **Discount / Target Payable**: Switch between entering a final **`To Pay`** target amount or a direct **`Discount`** (`₹`).
- **Payment Status & Split Mode**:
  - **`Full Paid`** | **`Advance`** (part paid) | **`Credit`** (pay later)
  - **`Paid by`** selector: **`Cash`** | **`UPI`** | **`Bank`** | **`Split`**
  - **`Split`** opens a 3-row **Cash + UPI + Bank** breakdown card with live remaining/excess/matched validation against `Payable` (and sums into `Received` / `Balance due` for `Advance` splits).
  - Automatically syncs a readable `paymentNote` summary (`Paid by ...` or `Split: ...`) for Analytics & CRM without overwriting custom notes.

### 5. Invoicing, Sharing & Exports
- **Proforma Invoice Modal & Print View**: Crisp A4 black-and-white printable invoice (`@media print` hides app chrome), amount in Indian words, bank details, UPI QR code, and average length/girth summary for round logs.
- **WhatsApp Integration**: Direct customer chat redirect with shareable public invoice link (`/?invoice=<id>`) or payment QR / UPI request message.
- **PDF & CSV Exports**: Client-side PDF generation (`jsPDF` + `pdfjs-dist` preview), native PDF file sharing (`Share PDF`), and UTF-8 Excel-compatible CSV exports.
- **Refresh-Safe Drafts**: Active sheet draft, current calculator step, round-log stage, and scroll position persist in `localStorage` and flush on page hide so accidental refreshes restore right where you left off. Re-logging in via PIN always starts fresh on Step 1.

### 6. Measurement Sheets (No Price), Sub-Invoices & Form No. 29 Letter
- Create dedicated **Measurement Only** sheets (without rates/prices) via **New Measurement Sheet** / **New Measure**.
- **Imported Flag**: Toggle `Imported` on any card to append the 3 Forest Dept. exemption pages and letter attachments.
- **Form No. 29 Transit Permit Request Letter**: Click **Attach Letter / Edit Letter** to fill pass number, date, auto-populated depot/customer/destination/vehicle/wood/quantity/CBM/timestamp fields, and attach the official permit letter to the PDF.
- **Sub-Invoice Split**: Inside any Measurement Sheet card, open **Sub Invoice**, select specific logs, and generate **2 in-card sub-invoices** (Selected Logs + Remaining Logs) — each with its own preview, PDF download, and letter attachment.
- **Attach Extra Files & Reorder Pages**: Append images or PDFs to the end of a sheet and drag/move pages in the live PDF preview modal.

---

## Pages & Routes

Navigation lives in the **slide-over left sidebar drawer** (searchable via `Search menu...`) opened from the top-left menu button.

| Sidebar / Route | File | What It Does |
| :--- | :--- | :--- |
| **PIN Login Gate** *(when signed out)* | `src/components/PinLoginScreen.tsx` | 4-digit staff PIN login screen. Tracks the active staff name on every created sheet and clears drafts on fresh PIN login to start on an empty Step 1. |
| **Dashboard** | `src/pages/DashboardPage.tsx` | Dark-walnut welcome hero, quick **New Measurement Sheet** / **Create New Sheet** buttons, portfolio totals (Total Sheets, Pieces, CFT, SQFT), and recent sheets with search, open, PDF export, duplicate, and delete. |
| **Calculator** | `src/pages/CalculatorPage.tsx` | Main workflow: Step 1 (`Sales`/`Purchase` in top navbar, Bill To / Ship To, GSTIN fetch, Date, bottom `Round Logs` / `Sawn Sizes` dock) → Step 6 (Sawn or Round Log entry/sorting/pricing) → Step 7 (Charges, GST, Enquiry/Confirm, Discount, `Full Paid`/`Advance`/`Credit`, `Cash`/`UPI`/`Bank`/`Split`, Save Bill, WhatsApp, Share PDF, Print, Preview) → Step 8 (Measurement Sheet preview). |
| **Sales** | `src/pages/HistoryPage.tsx` | Dedicated **Sales** sheets view (`activeVoucherView="sales"`). Separate **Timber** and **Round Logs** tabs with sales-only counts, search, date filter, sort, status pills (`All`, `Confirmed`, `Pending`), **New Measure** / **New Sheet** buttons, open, rename, confirm/unconfirm, WhatsApp/UPI QR prompt, share PDF, and delete. |
| **Purchase** | `src/pages/HistoryPage.tsx` | Dedicated **Purchase** sheets view (`activeVoucherView="purchase"`) with the exact same management features scoped strictly to purchase entries. |
| **Customers** | `src/pages/CustomersPage.tsx` | Phone-number-based customer profiles (normalizes to last 10 digits so `+91` / spacing variations merge into one profile; falls back to customer name when no phone is saved). Directory shows Profiles, Collected, Total Due, search/sort/filters. Tapping a customer opens their full profile with GSTIN/address/alt-names, Confirmed Billed/Paid/Due/Pending KPIs, Cash/UPI/Bank breakdown, species tags, all linked invoices & sheets (filterable by status/voucher), **Call / WhatsApp / Copy No / + New Bill** prefill, and per-invoice Open/Preview/Share/WhatsApp actions. |
| **Measurement Sheet** | `src/pages/MeasurementSheetsPage.tsx` | Dedicated measurement-only management view with **Sawn Sizes** and **Round Logs** tabs, BOE / GST Invoice / Vehicle / Container dispatch details, **Imported** toggle, **Attach/Edit Form No. 29 Letter**, **Add Files**, live **Preview PDF** with page reordering, **Sub Invoice** splitter, print/download, edit, and delete (for measurement-only cards). |
| **Analytics** | `src/pages/AnalyticsPage.tsx` | Business Analytics & Ledger: timeframes (`All Time`, `Today`, `Last 7 Days`, `Last 30 Days`, `This Month`), voucher filter (`All`, `Sales`, `Purchase`), KPI cards (Confirmed Paid, Confirmed Due, Unconfirmed Products, Order Conversion), payment recovery progress bar, installment/payment update modal (updates `paidAmount` & `paymentNote`), WhatsApp due reminders, customer/staff/species breakdowns, and CSV export. |
| **Settings & DB** | `src/pages/SettingsPage.tsx` | Edit business profile, tagline, address, phone, GSTIN, logo upload, bank details, UPI ID & QR code generation/upload, calculation formula reference, **Supabase URL / Anon Key** live switcher, and one-click **Copy SQL Schema** helper. |
| **`/admin`** *(Admin Route)* | `src/pages/AdminDashboardPage.tsx` | Password-protected admin panel (verified via `/api/verify-admin`) to manage **4-digit staff PINs** and monitor/manage visitor devices (`app_visitors`). |
| **`/?invoice=<sheetId>`** *(Public Route)* | `src/components/PublicInvoicePage.tsx` | Read-only public invoice viewer & PDF generator (and UPI QR payment mode) opened when customers click the link sent via WhatsApp. |

---

## Calculation Formulas

- **Sawn Timber CFT**:
  $$\text{CFT} = \frac{\text{Length (ft)} \times \text{Width (in)} \times \text{Thickness (in)} \times \text{Pieces}}{144}$$
- **Sawn Timber SQFT**:
  $$\text{SQFT} = \text{CFT} \times 12$$
  *(Row calculations preserve full precision internally and format commercially as needed.)*
- **Running Feet (RFT)**:
  $$\text{RFT} = \text{Length (ft)} \times \text{Pieces}$$
- **Round Log Volume (Hoppus Formula)**:
  - **CFT**:
    $$\text{CFT} = \left(\frac{\text{Girth (in)}}{4}\right)^2 \times \frac{\text{Length (ft)}}{144}$$
  - **CBM**:
    $$\text{CBM} = \frac{\text{CFT}}{35.3147}$$
- **Plywood & Ready Boards**: Calculated from sheet count (`PCS`) or surface area (`SQFT`) based on board size and selected rate unit.

---

## How the Database Is Connected

The app uses a **dual-mode local-first + Supabase cloud architecture** implemented in `src/lib/supabase.ts`, `src/services/db.ts`, and `src/utils/sheetSerialization.ts`.

```mermaid
flowchart LR
  UI["React UI (Calculator, Sales, Purchase, Customers, Analytics)"] --> DB["dbService (src/services/db.ts)"]
  DB --> LS["localStorage Mirror & Drafts\n(timberpro_local_sheets, pending sync queue)"]
  DB --> SUPA["Supabase PostgreSQL\n(measurement_sheets, measurement_items, profiles, app_visitors)"]
  SUPA -- "Realtime changes\n(timberpro_cloud_sheets_updated)" --> UI
  CRM["External CRM Node Backend"] -- "x-api-key" --> API["Vercel Serverless API\n(/api/crm/*)"]
  API --> SUPA
```

### 1. Credential Resolution (`src/lib/supabase.ts`)
Credentials are resolved in this order:
1. Build-time env vars: `VITE_SUPABASE_URL` & `VITE_SUPABASE_ANON_KEY` (also checks `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`).
2. Browser-saved overrides in `localStorage` (`timberpro_supabase_url` & `timberpro_supabase_anon_key`), configurable inside **Settings & DB** or by clicking the database badge in the desktop navbar.
3. If neither is configured (or the device is offline), the app automatically operates in **Demo / Offline Mode** using `localStorage`, tracks unsynced sheet IDs in `timberpro_pending_sync_ids`, and retries uploading whenever the browser comes back online (`window` `online` event).

### 2. Save Pipeline & Concurrency Safety (`src/services/db.ts`)
- Every save mirrors the sheet to `localStorage` **immediately** so navigation, refreshes, and mobile typing stay fast and never stall on network latency.
- Cloud writes are **serialized per `sheetId`** via an in-memory promise queue (`sheetSaveQueues`) so rapid auto-saves and modal edits never race `DELETE` + `INSERT` on `measurement_items`.
- Saving updates `measurement_sheets` via `upsert` (`onConflict: 'id'`), replaces cut-timber rows in `measurement_items`, and broadcasts `timberpro_cloud_sheets_updated` when Supabase Realtime delivers remote/CRM changes.

### 3. Tables & Metadata Serialization (`supabase/schema.sql`, `src/utils/sheetSerialization.ts`)
| Table | Purpose |
| :--- | :--- |
| `public.measurement_sheets` | Core sheet record (`id`, `user_id`, `sheet_name`, `customer_name`, `project_name`, `reference_number`, `measurement_date`, `notes`, `total_entries`, `total_pieces`, `total_cft`, `total_sqft`, `created_at`, `updated_at`). |
| `public.measurement_items` | Individual sawn-timber measurement rows (`sheet_id` FK `ON DELETE CASCADE`, `serial_number`, `length_feet`, `width_inches`, `thickness_inches`, `number_of_pieces`, `cft`, `sqft`, `wood_type`, `remarks`). |
| `public.profiles` | Optional user profile table (`id`, `email`, `full_name`, `role`, `company_name`). |
| `public.app_visitors` | Device/visitor access tracking table from `supabase/migrations/20261125_create_app_visitors.sql`. |

**Zero-migration extended metadata (`__TIMBER_META__`)**:
All rich fields — `voucherType`, `sheetMode`, `customerType`, Bill To / Ship To phones, addresses, GSTINs, District/State, `logType`, `roundLogItems`, `roundLogSlabRates`, `additionalCharges`, `discount`, `gstPercent`, `isConfirmed`, `finalGrandTotal`, `advanceAmount`, `paidAmount`, `paymentMode`, `paymentMethod`, `paymentSplit` (`{ cash, upi, bank }`), `paymentNote`, `proformaExportData`, `attachedFiles`, `pageOrder`, `isImported`, `transportPermitLetter`, `subInvoiceSplit`, `createdByName`, and `backupItems` — are serialized as JSON with the prefix `__TIMBER_META__` inside `measurement_sheets.notes` and hydrated automatically on load.

**System sentinel rows**:
- Staff 4-digit PINs (`src/services/staffPinService.ts`) are stored in a sentinel row (`id: 00000000-0000-4000-8000-000000000001`, `sheet_name: __HS_STAFF_PINS__`) and mirrored in `localStorage` (`hs_staff_pins_v1`).
- Visitor records also use a sentinel check (`00000000-0000-0000-0000-000000000001`, `__SYSTEM_APP_VISITORS__`).
- Both sentinel rows are automatically filtered out of user sheet lists, analytics, customer profiles, and CRM API responses via `isSystemSentinelSheetRow()`.

### 4. One-Time Database Setup
1. Open your Supabase project → **SQL Editor**.
2. Paste and run **`supabase/schema.sql`** (and optionally **`supabase/migrations/20261125_create_app_visitors.sql`**).
3. You can also copy the SQL directly inside the app under **Settings & DB**.
4. Note: `schema.sql` enables open-access RLS policies (`using (true) with check (true)`) and drops `auth.users` FK constraints so staff can work directly with 4-digit PIN access.

---

## Serverless API & CRM Sync

Vercel serverless functions live in `api/` and are routed by `vercel.json`:

| Endpoint | File | Purpose |
| :--- | :--- | :--- |
| `GET /api/crm/health` | `api/crm.ts` | Checks API configuration & optional database connectivity. |
| `GET /api/crm/sheets` | `api/crm.ts` | List/filter sheets (`since`, `confirmed`, `paymentStatus`, `logType`, `voucherType`, `customerType`, `phone`, `search`, `includeItems`, `includeAttachments`, pagination). |
| `GET /api/crm/sheets/:id` | `api/crm.ts` | Fetch single sheet with full items and computed payment summary. |
| `POST /api/crm/sheets` | `api/crm.ts` | Create a new sheet/quote from an external CRM (recomputes totals automatically). |
| `PATCH /api/crm/sheets/:id` | `api/crm.ts` | Update customer details, confirm status, record/increment payments, with optional optimistic locking (`expectedUpdatedAt`). |
| `DELETE /api/crm/sheets/:id` | `api/crm.ts` | Delete a sheet and its items. |
| `GET /api/crm/sync` | `api/crm.ts` | Incremental sync endpoint (`since`, `overlapSeconds`, `nextSince`, `hasMore`) for syncing a separate CRM database. |
| `GET /api/crm/customers` | `api/crm.ts` | Aggregated customer directory with billed/paid/due balances and linked `sheetIds`. |
| `GET /api/crm/analytics` | `api/crm.ts` | Live analytics summary (`timeframe`, `voucher`). |
| `GET /api/gstin?gstin=...` | `api/gstin.ts` | Server-side proxy for GSTIN taxpayer lookup (`gstinapi.in`). |
| `POST /api/verify-admin` | `api/verify-admin.ts` | Verifies the `/admin` dashboard password server-side. |

For full CRM request/response payloads and sync examples, see **[CRM_API.md](./CRM_API.md)**.

---

## Environment Variables

Configure these locally in `.env` / `.env.local` and for production in **Vercel → Project Settings → Environment Variables** (see `.env.example`):

| Variable | Scope | Purpose |
| :--- | :--- | :--- |
| `VITE_SUPABASE_URL` | Frontend & API | Supabase project URL (`https://<project>.supabase.co`). |
| `VITE_SUPABASE_ANON_KEY` | Frontend & API | Supabase anon/publishable key. |
| `CRM_API_KEY` | Server-only | Secret key required by `/api/crm/*` via `x-api-key` or `Authorization: Bearer`. Never expose as `VITE_*`. |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only *(optional)* | Used by `/api/crm/*` if set (otherwise falls back to `VITE_SUPABASE_ANON_KEY`). |
| `CALCY_PUBLIC_URL` | Server-only *(optional)* | Base public URL used for generating `invoiceUrl` links in CRM responses. |
| `CRM_ALLOWED_ORIGIN` | Server-only *(optional)* | CORS allow-origin for CRM requests (defaults to `*`). |
| `GSTIN_API_KEY` | Server-only *(optional)* | API key for `/api/gstin` GSTIN lookups. |
| `ADMIN_PASSWORD` | Server-only *(optional)* | Password checked by `/api/verify-admin` for `/admin` access. |

---

## Project Structure

```text
api/
  _crm/                          # CRM DTO mapping & Supabase server client
  crm.ts                         # CRM REST API & incremental sync handler
  gstin.ts                       # GSTIN lookup proxy
  verify-admin.ts                # Admin password verification endpoint
scripts/                         # Calculation tests & utility scripts
src/
  components/
    AttachLetterModal.tsx        # Form No. 29 permit letter modal
    ConfirmModal.tsx             # Reusable confirmation dialog
    MeasurementSheetPreviewPanel.tsx # Measurement sheet PDF preview & page reorder
    MeasurementTable.tsx         # Sawn timber, plywood & ready board entry table
    Navbar.tsx                   # Dark walnut top navbar + slide-over sidebar drawer
    PinLoginScreen.tsx           # 4-digit staff PIN gate
    PrintableProformaInvoice.tsx # A4 print invoice layout
    ProformaInvoiceModal.tsx     # Interactive invoice preview & edit modal
    PublicInvoicePage.tsx        # Public shared invoice & UPI QR route (?invoice=)
    RoundLogGirthSorting.tsx     # Round log girth sorting stage
    RoundLogSlabPricing.tsx      # Round log slab rate pricing stage
    RoundLogTable.tsx            # Round log entry table (sub-logs, custom >48" slabs)
    SubInvoiceModal.tsx          # Split logs into 2 in-card sub-invoices
    SupabaseConfigModal.tsx      # In-app Supabase URL/key setup modal
  contexts/
    AuthContext.tsx              # Auth/profile context
  lib/
    supabase.ts                  # Supabase client & credential resolution
  pages/
    AdminDashboardPage.tsx       # /admin PIN & visitor manager
    AnalyticsPage.tsx            # Analytics, ledger & payment updates
    CalculatorPage.tsx           # Unified billing & measurement calculator
    CustomersPage.tsx            # Phone-number-based customer profiles & invoices
    DashboardPage.tsx            # Portfolio summary & recent sheets
    HistoryPage.tsx              # Dedicated Sales & Purchase sheet records
    MeasurementSheetsPage.tsx    # Measurement-only sheets, Form 29 & sub-invoices
    SettingsPage.tsx             # Business branding, logo, bank/UPI QR & DB settings
  services/
    db.ts                        # Local-first cache, save queue & Supabase sync
    gstinService.ts              # GSTIN lookup client helper
    staffPinService.ts           # Staff PIN persistence & session
    visitorService.ts            # Visitor logging
  types/
    index.ts                     # Shared TypeScript interfaces (PaymentSplit, Sheet, etc.)
  utils/
    analytics.ts                 # Payment summary & analytics aggregation
    businessSettings.ts          # Branding/settings storage & QR helpers
    calculator.ts                # Sawn/plywood/ready board math & sorting
    exportCsv.ts                 # CSV export
    exportPdf.ts                 # Proforma & measurement PDF generation / sharing
    roundLogCalculator.ts        # Hoppus CFT/CBM & slab grouping
    sessionDraft.ts              # Active view & calculator refresh persistence
    sheetAttachments.ts          # PDF/image attachment processing
    sheetSerialization.ts        # __TIMBER_META__ encoding/hydration & sanitizers
    subInvoice.ts                # Sub-invoice split builder
    transportPermitLetter.ts     # Form No. 29 permit letter data & builder
    transportPermitPdf.ts        # Form No. 29 PDF renderer
supabase/
  schema.sql                     # Core schema & open-access policies
  migrations/                    # Visitor tracking migration
vercel.json                      # API rewrites (/api/crm/*) & SPA fallback
CRM_API.md                       # Detailed CRM integration API reference
```

---

## Setup, Scripts & Deployment

### Prerequisites
- Node.js **18+**
- npm

### Install & Run Locally
```bash
npm install
npm run dev
```

### Available npm Scripts (`package.json`)
| Command | Action |
| :--- | :--- |
| `npm run dev` | Starts Vite dev server |
| `npm run build` | Runs TypeScript check (`tsc -b`) and builds production bundle into `dist/` |
| `npm run lint` | Runs `oxlint` across the codebase |
| `npm run preview` | Previews the built `dist/` bundle locally |

### Helper Scripts (`scripts/`)
```bash
node scripts/test_calc.js
node scripts/test_supabase.mjs
```

### Deployment (Vercel)
1. Import the GitHub repository into **Vercel**.
2. Set the required environment variables listed above in **Project Settings → Environment Variables**.
3. `vercel.json` automatically rewrites `/api/crm/sheets/:id` and `/api/crm/:resource` to `/api/crm`, and routes all other non-`/api/` paths to `/index.html` for SPA navigation (`/admin`, `/?invoice=<id>`).
4. Push to `main` to trigger automatic builds and deployments.
