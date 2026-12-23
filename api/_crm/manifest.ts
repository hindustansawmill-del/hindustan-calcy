export interface CrmCapability {
  name: string;
  description: string;
  mode: 'read' | 'write';
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  parameters: Record<string, any>;
}

export interface CrmManifest {
  app: 'calcy';
  version: string;
  updatedAt: string;
  capabilities: CrmCapability[];
}

export const CRM_MANIFEST_VERSION = '1.0.0';

export const CALCY_HELP_MARKDOWN = `# Hindustan Calcy — Reference Guide

## 1. Timber & Sheet Volume Formulas
- **Sawn Timber (Cut Sizes):**
  - \`CFT = (Length_ft × Width_in × Thickness_in × Pieces) ÷ 144\`
  - \`SQFT = CFT × 12\` (standard 1-face area)
  - \`RFT = Length_ft × Pieces\`
- **Plywood (30kg / 34kg):**
  - Standard sheet size \`8 ft × 4 ft\` (\`32 SQFT\` per piece).
  - Brands: **Red Tag**, **Mine Gold**, **Magnus**, **K Board**.
- **Ready Boards (30kg / 34kg):**
  - Standard sizes: \`8 × 6\`, \`8 × 9\`, \`8 × 12\`, \`8 × 18\`, \`8 × 24\`, \`8 × 48\` (width in inches).
  - Brands: **Red Tag**, **Mine Gold**, **Magnus**, **K Board**.
- **Round Logs (Quarter-Girth / Hoppus Rule):**
  - In feet/inches (\`girth_in_length_ft\` / \`girth_ft_length_ft\`): \`CFT = ((Girth_in ÷ 4) × (Girth_in ÷ 4) × Length_ft × Pieces) ÷ 144\`.
  - In meters (\`girth_m_length_m\`): \`CBM = (Girth_m ÷ 4)² × Length_m × Pieces\`.
  - Conversion: \`1 CBM = 35.3147 CFT\`.
  - **Girth Slabs:** \`Upto 23"\`, \`Above 24"\`, \`Above 36"\`, \`Above 48"\`, \`Above 60"\`, or custom \`Above <N>"\` when girth > 48".
  - **Sub-Logs:** Round logs support sub-entries numbered \`logNo(a)\`, \`logNo(b)\`, etc.

## 2. GSTIN, B2B / B2C & Pricing
- **Automatic B2B / B2C Switching:** Entering a valid 15-digit **GSTIN** switches the sheet from **B2C** to **B2B** automatically and fetches party details via the GSTIN lookup API.
- **Optional GST (18% default):** If the user enters/enables GST, \`18%\` is applied by default and shown on the invoice. Skipping GST omits it from the bill completely.
- **Charges & Discount:** Additional charges support \`carpentry\`, \`transportation\`, \`planing\`, \`sawing\`, and \`other\`. Discounts support either flat \`rupees\` or \`percentage\`.

## 3. Payment Modes & Split Breakdown
- **Statuses (\`paymentMode\`):**
  - \`full\` (**Full Paid**) — Paid amount equals payable bill total; due is ₹0.
  - \`advance\` (**Advance**) — Part paid; remaining balance stays due.
  - \`credit\` (**Credit**) — Pay later; paid amount is ₹0 and full bill is due.
- **Methods (\`paymentMethod\`):** \`cash\`, \`upi\`, \`bank\`, or \`split\`.
- **Split Breakdown (\`paymentSplit\`):** \`{ cash, upi, bank }\`.
  - For \`full\`, \`cash + upi + bank\` must equal the payable total (within ₹0.01).
  - For \`advance\`, \`cash + upi + bank\` cannot exceed the payable total.

## 4. Form No. 29 Transit Permit Letter
Attached per measurement sheet via \`POST /api/crm/sheets/:id/letter\`.
- **Auto-defaults:**
  - Private depot: \`HINDUSTAN SAW MILLS AND WOOD INDUSTRIES\`
  - Check post: \`All forest checkpost through the route\`
  - Time allowed: \`48 hours\`
  - Station: \`Mysore\`
  - Route: \`Mysore to <Bill-To District>\`
  - To place: Ship-To details; Issued to: Bill-To details; Vehicle No.: sheet motor vehicle no.
  - Produce & volume: automatically computed from the sheet logs/items (total CBM for round logs / cut timber).
- **Manual fields:** \`formPassNo\`, \`formPassDate\`, \`whenceDate\` (plus optional overrides for any default field).

## 5. Sub-Invoices (Measurement Sheet Log Split)
Via \`POST /api/crm/sheets/:id/sub-invoice\`:
- Select a subset of log/item IDs (\`selectedItemIds\`) on a sheet.
- Splits the sheet inside the same record into 2 sub-invoices: **Selected (\`-A\`)** and **Remaining (\`-B\`)**, with optional per-sub-invoice metadata (\`invoiceNo\`, \`gstNumber\`, \`billOfEntryNo\`, \`boeDate\`, \`motorVehicleNo\`, \`containerNo\`, \`isImported\`, \`transportPermitLetter\`).

## 6. Imported Flag
Via \`POST /api/crm/sheets/:id/imported\`:
- Toggles \`isImported\` on a measurement sheet, controlling whether the 3 imported annexure images and letter section are appended to exported measurement sheets.

## 7. Safety & Optimistic Locking
- All write endpoints accept \`expectedUpdatedAt\` (ISO timestamp from the last GET). If the sheet changed in Calcy meanwhile, the API returns **HTTP 409** with \`latestSheet\`.
- System sentinel rows (\`__HS_STAFF_PINS__\`, \`__SYSTEM_APP_VISITORS__\`) are always filtered out and never exposed.
`;

export function buildCrmManifest(): CrmManifest {
  const capabilities: CrmCapability[] = [
    // ---------- READ CAPABILITIES ----------
    {
      name: 'calcy_health',
      description: 'Check Hindustan Calcy CRM API health, auth status, and Supabase connectivity.',
      mode: 'read',
      method: 'GET',
      path: '/api/crm/health',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false
      }
    },
    {
      name: 'calcy_get_manifest',
      description: 'Return this versioned capability manifest describing all Calcy API tools.',
      mode: 'read',
      method: 'GET',
      path: '/api/crm/manifest',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false
      }
    },
    {
      name: 'calcy_get_help',
      description:
        'Get concise Markdown documentation for Calcy formulas (Sawn, Plywood, Ready Board, Hoppus CFT/CBM), GSTIN B2B/B2C switching, Form No. 29, Sub-Invoices, and Split Payments.',
      mode: 'read',
      method: 'GET',
      path: '/api/crm/help',
      parameters: {
        type: 'object',
        properties: {
          format: {
            type: 'string',
            enum: ['json', 'markdown'],
            description: 'Use "markdown" for raw text/markdown or omit/"json" for JSON wrapper.'
          }
        }
      }
    },
    {
      name: 'calcy_get_analytics',
      description:
        'Get sales vs purchase totals, paid/due balances, CFT/SQFT/CBM volumes, confirmed/pending order counts, and customer ledger for a timeframe.',
      mode: 'read',
      method: 'GET',
      path: '/api/crm/analytics',
      parameters: {
        type: 'object',
        properties: {
          timeframe: {
            type: 'string',
            enum: ['all', 'today', '7d', '30d', 'month'],
            description: 'Time window to aggregate (default: "all").'
          },
          voucher: {
            type: 'string',
            enum: ['all', 'sales', 'purchase'],
            description: 'Filter by voucher type (default: "all").'
          }
        }
      }
    },
    {
      name: 'calcy_get_customers',
      description:
        'Search customer profiles grouped by phone number with total billed, paid, due balance, GSTIN, and invoice counts.',
      mode: 'read',
      method: 'GET',
      path: '/api/crm/customers',
      parameters: {
        type: 'object',
        properties: {
          search: { type: 'string', description: 'Match name, phone, GSTIN, or address.' },
          phone: { type: 'string', description: 'Filter by phone digits.' },
          customerType: { type: 'string', enum: ['b2b', 'b2c'] },
          hasDue: { type: 'boolean', description: 'true = only customers with unpaid balance.' },
          limit: { type: 'integer', minimum: 1, maximum: 500, default: 100 },
          offset: { type: 'integer', minimum: 0, default: 0 }
        }
      }
    },
    {
      name: 'calcy_list_sheets',
      description:
        'List and filter measurement sheets, sales invoices, purchase bills, and round log sheets.',
      mode: 'read',
      method: 'GET',
      path: '/api/crm/sheets',
      parameters: {
        type: 'object',
        properties: {
          search: { type: 'string', description: 'Search sheet name, ref, customer, phone, or GSTIN.' },
          phone: { type: 'string', description: 'Filter by customer or consignee phone digits.' },
          voucherType: { type: 'string', enum: ['sales', 'purchase'] },
          logType: { type: 'string', enum: ['cut', 'round'] },
          customerType: { type: 'string', enum: ['b2b', 'b2c'] },
          confirmed: { type: 'boolean', description: 'true = confirmed invoices, false = enquiries.' },
          paymentStatus: { type: 'string', enum: ['paid', 'partial', 'due', 'unconfirmed'] },
          since: { type: 'string', description: 'ISO-8601 updated_at filter.' },
          order: { type: 'string', enum: ['asc', 'desc'] },
          includeItems: { type: 'boolean', default: true },
          includeAttachments: { type: 'boolean', default: false },
          includeEmpty: { type: 'boolean', default: false },
          limit: { type: 'integer', minimum: 1, maximum: 500, default: 100 },
          offset: { type: 'integer', minimum: 0, default: 0 }
        }
      }
    },
    {
      name: 'calcy_get_sheet',
      description:
        'Fetch full details of a single sheet/invoice by UUID including items, round logs, payment breakdown, Form No. 29 letter, and sub-invoice split.',
      mode: 'read',
      method: 'GET',
      path: '/api/crm/sheets/:id',
      parameters: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'string', description: 'Sheet UUID.' },
          includeItems: { type: 'boolean', default: true },
          includeAttachments: { type: 'boolean', default: false }
        }
      }
    },
    {
      name: 'calcy_sync_sheets',
      description:
        'Incremental sync feed returning sheets updated since an ISO-8601 cursor timestamp with nextSince for polling.',
      mode: 'read',
      method: 'GET',
      path: '/api/crm/sync',
      parameters: {
        type: 'object',
        properties: {
          since: { type: 'string', description: 'ISO-8601 cursor from previous nextSince.' },
          overlapSeconds: { type: 'integer', minimum: 0, maximum: 86400, default: 0 },
          includeItems: { type: 'boolean', default: true },
          includeAttachments: { type: 'boolean', default: false },
          includeEmpty: { type: 'boolean', default: false },
          limit: { type: 'integer', minimum: 1, maximum: 500, default: 100 },
          offset: { type: 'integer', minimum: 0, default: 0 }
        }
      }
    },

    // ---------- WRITE CAPABILITIES (REQUIRE USER CONFIRMATION) ----------
    {
      name: 'calcy_create_sheet',
      description:
        'Create a new measurement sheet, sawn/plywood/ready-board bill, or round log bill (sales or purchase). All CFT/SQFT/CBM/GST totals are computed server-side.',
      mode: 'write',
      method: 'POST',
      path: '/api/crm/sheets',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Optional client UUID.' },
          sheetName: { type: 'string' },
          sheetMode: { type: 'string', enum: ['invoice', 'measurement'] },
          voucherType: { type: 'string', enum: ['sales', 'purchase'], default: 'sales' },
          logType: { type: 'string', enum: ['cut', 'round'], default: 'cut' },
          roundLogOutputUnit: { type: 'string', enum: ['CFT', 'CBM'] },
          roundLogInputUnit: {
            type: 'string',
            enum: ['girth_in_length_ft', 'girth_ft_length_ft', 'girth_m_length_m', 'girth_cm_length_cm']
          },
          measurementDate: { type: 'string', description: 'YYYY-MM-DD' },
          referenceNumber: { type: 'string' },
          projectName: { type: 'string' },
          notes: { type: 'string' },
          customer: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              phone: { type: 'string' },
              address: { type: 'string' },
              gstin: { type: 'string', description: '15-digit GSTIN automatically switches to B2B.' },
              state: { type: 'string' },
              stateCode: { type: 'string' }
            }
          },
          consignee: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              phone: { type: 'string' },
              address: { type: 'string' },
              gstin: { type: 'string' },
              district: { type: 'string' },
              state: { type: 'string' }
            }
          },
          motorVehicleNo: { type: 'string' },
          items: {
            type: 'array',
            description: 'Cut timber, plywood, or ready board line items.',
            items: { type: 'object' }
          },
          roundLogItems: {
            type: 'array',
            description: 'Round log girth & length line items.',
            items: { type: 'object' }
          },
          roundLogSlabRates: { type: 'object' },
          additionalCharges: { type: 'object' },
          discount: {
            type: 'object',
            properties: {
              type: { type: 'string', enum: ['rupees', 'percentage'] },
              value: { type: 'number' }
            }
          },
          gstPercent: { type: 'number', description: 'Default 0 when omitted; use 18 for GST bills.' },
          isConfirmed: { type: 'boolean', default: false },
          isImported: { type: 'boolean', default: false },
          createdByName: { type: 'string' }
        }
      }
    },
    {
      name: 'calcy_update_sheet',
      description:
        'Update an existing sheet/invoice (customer, consignee, items, round logs, charges, discount, GST, vehicle, notes). Supports expectedUpdatedAt optimistic locking.',
      mode: 'write',
      method: 'PATCH',
      path: '/api/crm/sheets/:id',
      parameters: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'string', description: 'Sheet UUID.' },
          expectedUpdatedAt: {
            type: 'string',
            description: 'Last known updatedAt ISO timestamp; returns HTTP 409 if modified.'
          },
          sheetName: { type: 'string' },
          voucherType: { type: 'string', enum: ['sales', 'purchase'] },
          customer: { type: 'object' },
          consignee: { type: 'object' },
          items: { type: 'array', items: { type: 'object' } },
          roundLogItems: { type: 'array', items: { type: 'object' } },
          roundLogSlabRates: { type: 'object' },
          additionalCharges: { type: 'object' },
          discount: { type: 'object' },
          gstPercent: { type: 'number' },
          notes: { type: 'string' },
          motorVehicleNo: { type: 'string' }
        }
      }
    },
    {
      name: 'calcy_delete_sheet',
      description: 'Permanently delete a sheet/invoice and its line items by UUID.',
      mode: 'write',
      method: 'DELETE',
      path: '/api/crm/sheets/:id',
      parameters: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'string', description: 'Sheet UUID to delete.' }
        }
      }
    },
    {
      name: 'calcy_record_payment',
      description:
        'Record or update payment on a sheet: Full Paid / Advance / Credit via Cash / UPI / Bank / Split ({ cash, upi, bank }). Server validates split totals against payable amount.',
      mode: 'write',
      method: 'POST',
      path: '/api/crm/sheets/:id/payment',
      parameters: {
        type: 'object',
        required: ['id', 'paymentMode'],
        properties: {
          id: { type: 'string', description: 'Sheet UUID.' },
          paymentMode: { type: 'string', enum: ['full', 'advance', 'credit'] },
          paymentMethod: {
            type: 'string',
            enum: ['cash', 'upi', 'bank', 'split'],
            description: 'Required for full or advance; ignored for credit.'
          },
          paidAmount: {
            type: 'number',
            minimum: 0,
            description: 'Amount paid for advance when method is cash/upi/bank.'
          },
          paymentSplit: {
            type: 'object',
            description: 'Required when paymentMethod is "split".',
            properties: {
              cash: { type: 'number', minimum: 0 },
              upi: { type: 'number', minimum: 0 },
              bank: { type: 'number', minimum: 0 }
            }
          },
          paymentNote: { type: 'string', description: 'Optional note or reference.' },
          staffName: { type: 'string', description: 'Optional actor name for audit note.' },
          expectedUpdatedAt: {
            type: 'string',
            description: 'Last known updatedAt ISO timestamp; returns HTTP 409 if modified.'
          }
        }
      }
    },
    {
      name: 'calcy_confirm_sheet',
      description: 'Confirm an enquiry into a confirmed invoice, or unconfirm it back to pending.',
      mode: 'write',
      method: 'POST',
      path: '/api/crm/sheets/:id/confirm',
      parameters: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'string', description: 'Sheet UUID.' },
          isConfirmed: { type: 'boolean', default: true, description: 'true to confirm, false to unconfirm.' },
          staffName: { type: 'string', description: 'Optional actor name.' },
          expectedUpdatedAt: { type: 'string', description: 'Optimistic lock ISO timestamp.' }
        }
      }
    },
    {
      name: 'calcy_attach_letter',
      description:
        'Attach or update Karnataka Forest Form No. 29 Transit Permit letter fields on a measurement sheet, auto-filling depot, route, check post, time allowed, station, and timber volume.',
      mode: 'write',
      method: 'POST',
      path: '/api/crm/sheets/:id/letter',
      parameters: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'string', description: 'Sheet UUID.' },
          attached: { type: 'boolean', default: true },
          formPassNo: { type: 'string', description: 'Manual Form 27/28/Imp pass number (point 10).' },
          formPassDate: { type: 'string', description: 'Manual pass date (points 4 & 10).' },
          whenceDate: { type: 'string', description: 'Optional override for point 4 date (defaults to formPassDate).' },
          privateDepot: { type: 'string' },
          toPlace: { type: 'string' },
          issuedToNameAddress: { type: 'string' },
          whenceLocation: { type: 'string' },
          route: { type: 'string', description: 'Defaults to "Mysore to <Bill-To District>".' },
          vehicleNo: { type: 'string' },
          checkPost: { type: 'string' },
          timeAllowed: { type: 'string' },
          produceDescription: { type: 'string' },
          permitCreatedDate: { type: 'string' },
          permitCreatedTime: { type: 'string' },
          station: { type: 'string', description: 'Defaults to "Mysore".' },
          expectedUpdatedAt: { type: 'string', description: 'Optimistic lock ISO timestamp.' }
        }
      }
    },
    {
      name: 'calcy_create_sub_invoice',
      description:
        'Split selected log/row IDs on a measurement sheet into 2 sub-invoices (Selected -A and Remaining -B) stored on the same sheet.',
      mode: 'write',
      method: 'POST',
      path: '/api/crm/sheets/:id/sub-invoice',
      parameters: {
        type: 'object',
        required: ['id', 'selectedItemIds'],
        properties: {
          id: { type: 'string', description: 'Sheet UUID.' },
          selectedItemIds: {
            type: 'array',
            items: { type: 'string' },
            minItems: 1,
            description: 'Row/log IDs assigned to Sub-Invoice A; all remaining rows go to Sub-Invoice B.'
          },
          selectedMeta: {
            type: 'object',
            description: 'Optional overrides for Sub-Invoice A (invoiceNo, gstNumber, billOfEntryNo, boeDate, motorVehicleNo, containerNo, isImported).'
          },
          remainingMeta: {
            type: 'object',
            description: 'Optional overrides for Sub-Invoice B (same fields).'
          },
          expectedUpdatedAt: { type: 'string', description: 'Optimistic lock ISO timestamp.' }
        }
      }
    },
    {
      name: 'calcy_set_imported',
      description:
        'Toggle or explicitly set the Imported flag on a measurement sheet (controls annexure images & letter on export).',
      mode: 'write',
      method: 'POST',
      path: '/api/crm/sheets/:id/imported',
      parameters: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'string', description: 'Sheet UUID.' },
          isImported: {
            type: 'boolean',
            description: 'Explicit boolean; if omitted, toggles the current value.'
          },
          expectedUpdatedAt: { type: 'string', description: 'Optimistic lock ISO timestamp.' }
        }
      }
    }
  ];

  return {
    app: 'calcy',
    version: CRM_MANIFEST_VERSION,
    updatedAt: new Date().toISOString(),
    capabilities
  };
}
