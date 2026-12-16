# Hindustan Calcy — CRM Integration API

Base URL (Production): `https://calcy.hindustansawmills.com/api/crm`  
*(Also reachable via query parameter style, e.g. `/api/crm?resource=sheets`)*

---

## 1. Setup on Calcy (One-Time Environment Variables)

Add these variables in **Vercel Project Settings -> Environment Variables** (and redeploy):

| Variable | Required | Purpose |
| :--- | :--- | :--- |
| `CRM_API_KEY` | **Yes** | Secret API key your CRM Node backend sends on every request |
| `SUPABASE_SERVICE_ROLE_KEY` | Optional | Server-only Supabase key (used automatically if set; falls back to existing `VITE_SUPABASE_ANON_KEY`) |
| `CALCY_PUBLIC_URL` | Optional | Public URL used to build `invoiceUrl` links (e.g. `https://calcy.hindustansawmills.com`) |
| `CRM_ALLOWED_ORIGIN` | Optional | Restrict browser CORS origin if needed (defaults to `*`) |

> **Security:** Keep `CRM_API_KEY` and `SUPABASE_SERVICE_ROLE_KEY` only inside your **CRM Node server** and **Vercel Environment Variables**—never expose them in frontend React code (`VITE_*`).

---

## 2. Authentication

Send your `CRM_API_KEY` in every API request (except `GET /api/crm/health`) using either header:

```http
x-api-key: YOUR_CRM_API_KEY
```
or
```http
Authorization: Bearer YOUR_CRM_API_KEY
```

---

## 3. Endpoints

### `GET /api/crm/health`
Connectivity & configuration check. Without auth it returns setup status only (`authConfigured`, `supabaseConfigured`); with valid `x-api-key` it also tests database reachability (`dbConnected`).

---

### `GET /api/crm/sheets`
Fetch, search, and filter measurement sheets / quotes / orders.

**Query Parameters:**
- `since` — ISO-8601 timestamp (`2026-12-16T00:00:00.000Z`). Filters `updated_at >= since` and defaults sort to ascending.
- `confirmed` — `true` | `false`
- `paymentStatus` — `paid` | `partial` | `due`
- `logType` — `cut` | `round`
- `voucherType` — `sales` | `purchase`
- `customerType` — `b2b` | `b2c`
- `phone` — Filter by customer or consignee phone digits
- `search` — Search sheet name, reference number, project name, customer name, phone, or GSTIN
- `includeItems` — `true` (default) | `false`
- `includeAttachments` — `false` (default, returns metadata only) | `true` (includes base64 `dataUrl`)
- `includeEmpty` — `false` (default) | `true`
- `order` — `desc` (default) | `asc`
- `limit` — default `100`, max `500`
- `offset` — pagination offset (default `0`)

---

### `GET /api/crm/sheets/:id`
Fetch a single sheet/invoice with full line items (`items` or `roundLogItems`) and computed totals/payment status.

---

### `POST /api/crm/sheets`
Create a new customer sheet / quote from the CRM. Recomputes CFT/SQFT/totals automatically.

**Example Body:**
```json
{
  "sheetName": "Teak Quote - Ravi Kumar",
  "customerName": "Ravi Kumar",
  "customerPhone": "9876543210",
  "customerAddress": "JP Nagar, Bengaluru",
  "customerState": "Karnataka",
  "customerStateCode": "29",
  "voucherType": "sales",
  "isConfirmed": false,
  "gstPercent": 18,
  "items": [
    {
      "lengthFeet": 8,
      "widthInches": 4,
      "thicknessInches": 3,
      "pieces": 10,
      "woodType": "Teak Wood",
      "rate": 2500,
      "rateUnit": "CFT"
    }
  ]
}
```

---

### `PATCH /api/crm/sheets/:id` (or `PUT`)
Edit an existing sheet from the CRM without losing Calcy measurements (`items`, `roundLogItems`), proforma data, or attachments. Supports both flat fields (`customerPhone`, `paidAmount`, `isConfirmed`) and nested fields (`customer: { phone }`, `payment: { addPaymentAmount }`).

**Common CRM Edit Examples:**
- **Confirm an order & record partial payment:**
  ```json
  {
    "isConfirmed": true,
    "paidAmount": 25000,
    "paymentNote": "Advance via UPI"
  }
  ```
- **Add an installment on top of existing paid amount:**
  ```json
  {
    "addPaymentAmount": 10000,
    "paymentNote": "Second installment received"
  }
  ```
- **Update customer details:**
  ```json
  {
    "customerName": "Ravi Kumar Enterprises",
    "customerPhone": "9876543210",
    "customerGstin": "29ABCDE1234F1Z5"
  }
  ```
- **Optional optimistic concurrency lock:** pass `"expectedUpdatedAt": "<sheet.updatedAt>"`. If Calcy edited the sheet more recently, the API returns `409 Conflict` with `latestSheet` so nothing gets overwritten blindly.

---

### `DELETE /api/crm/sheets/:id`
Deletes a sheet and its line items from Calcy.

---

### `GET /api/crm/sync`
Dedicated **incremental sync endpoint** for your CRM Node server so CRM DB #2 stays in sync every time.

**Query Parameters:**
- `since` — ISO-8601 checkpoint timestamp from the last successful sync
- `overlapSeconds` — optional lookback overlap (e.g. `120`) to protect against device clock skew
- `limit` (default `100`, max `500`), `offset` (default `0`)
- `includeItems` (`true`/`false`, default `true`), `includeAttachments` (`false`/`true`, default `false`)

**Response:** Returns `{ success, count, total, hasMore, nextSince, serverTime, sheets }` sorted oldest-to-newest by `updatedAt`.

---

### `GET /api/crm/customers`
Unique customer directory aggregated across all sheets with order counts, billed/paid/due balances, latest address/GSTIN/state, and linked `sheetIds`.  
**Query Parameters:** `search`, `phone`, `customerType` (`b2b`|`b2c`), `hasDue` (`true`|`false`), `limit`, `offset`.

---

### `GET /api/crm/analytics`
Returns live confirmed billed/paid/due totals, unconfirmed pipeline & product demand, customer ledger, staff stats, and category/species breakdowns.  
**Query Parameters:** `timeframe` (`all` | `today` | `7d` | `30d` | `month`), `voucher` (`all` | `sales` | `purchase`).

---

## 4. Recommended Node.js Sync Worker for Your CRM (Every 1–2 Minutes + Instant Webhook)

Run this inside your **CRM Node server** so your separate CRM database (`CRM DB #2`) stays synced **100% automatically**:

```js
// Example CRM Node.js background sync + webhook handler
const CALCY_API_URL = 'https://calcy.hindustansawmills.com/api/crm';
const CALCY_API_KEY = process.env.CALCY_API_KEY;

async function syncFromCalcy() {
  // 1. Read last saved `lastSyncedAt` checkpoint from your CRM DB (e.g. sync_state table)
  const lastSyncedAt = await getCrmSyncCheckpoint();
  const params = new URLSearchParams({
    limit: '200',
    overlapSeconds: '120',
    includeItems: 'true'
  });
  if (lastSyncedAt) params.set('since', lastSyncedAt);

  let offset = 0;
  let latestNextSince = lastSyncedAt;

  while (true) {
    params.set('offset', String(offset));
    const res = await fetch(`${CALCY_API_URL}/sync?${params.toString()}`, {
      headers: { 'x-api-key': CALCY_API_KEY }
    });
    if (!res.ok) throw new Error(`Calcy sync failed: ${res.status}`);
    const data = await res.json();

    for (const sheet of data.sheets) {
      // Idempotently upsert customer (by phone/gstin) and order (by calcy_sheet_id = sheet.id) in CRM DB #2
      await upsertCustomerAndOrderInCrmDb(sheet);
    }

    latestNextSince = data.nextSince;
    if (!data.hasMore) break;
    offset += data.limit;
  }

  if (latestNextSince) {
    await saveCrmSyncCheckpoint(latestNextSince);
  }
}

// 2. Run on startup + every 60 seconds
syncFromCalcy().catch(console.error);
setInterval(() => syncFromCalcy().catch(console.error), 60_000);

// 3. (Optional instant push) Also point a Supabase DB Webhook (INSERT/UPDATE on measurement_sheets)
// to your Node endpoint POST /api/webhooks/calcy, and fetch `/sheets/${record.id}`:
async function handleCalcyWebhook(req, res) {
  const sheetId = req.body?.record?.id;
  if (sheetId) {
    const r = await fetch(`${CALCY_API_URL}/sheets/${sheetId}`, {
      headers: { 'x-api-key': CALCY_API_KEY }
    });
    if (r.ok) {
      const { sheet } = await r.json();
      await upsertCustomerAndOrderInCrmDb(sheet);
    }
  }
  res.status(200).json({ ok: true });
}
```

### Editing from CRM Node Back into Calcy
```js
async function markPaymentInCalcy(sheetId, amountPaid, note) {
  const res = await fetch(`${CALCY_API_URL}/sheets/${sheetId}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': CALCY_API_KEY
    },
    body: JSON.stringify({
      isConfirmed: true,
      addPaymentAmount: amountPaid,
      paymentNote: note
    })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to update Calcy');
  return data.sheet;
}
```
