import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AdditionalCharges,
  MeasurementItem,
  MeasurementSheet,
  PaymentMethodType,
  PaymentModeType,
  PaymentSplitBreakdown,
  RoundLogInputUnitType,
  RoundLogItem,
  RoundLogOutputUnit
} from '../../src/types/index.js';
import {
  resolveSheetGrandTotal,
  resolveSheetPaymentSummary
} from '../../src/utils/analytics.js';
import {
  calculateRFT,
  calculateRow,
  calculateTotals
} from '../../src/utils/calculator.js';
import {
  calculateRoundLogRow,
  calculateRoundLogTotals
} from '../../src/utils/roundLogCalculator.js';
import {
  STAFF_PINS_SENTINEL_ID,
  SYSTEM_VISITORS_SENTINEL_ID,
  UUID_REGEX,
  buildMeasurementItemInsertRows,
  buildMeasurementSheetUpsertRow,
  generateId,
  hasNonEmptySheetMetrics,
  hydrateMeasurementSheetFromRow,
  isSystemSentinelSheetRow,
  parseSheetNotesMeta,
  sanitizeAndComputeSheet
} from '../../src/utils/sheetSerialization.js';

export type PendingAiActionType =
  | 'create_sheet'
  | 'record_payment'
  | 'confirm_sheet'
  | 'update_customer'
  | 'delete_sheet';

export interface PendingAiDiffRow {
  label: string;
  before: string;
  after: string;
}

export interface PendingAiLinePreview {
  title: string;
  subtitle: string;
  metric: string;
  amount?: string;
}

export interface PendingAiAction {
  id: string;
  type: PendingAiActionType;
  badge: string;
  title: string;
  summary: string;
  targetSheetId?: string;
  targetRef?: string;
  expectedUpdatedAt?: string;
  warning?: string;
  highlights: Array<{ label: string; value: string }>;
  diffs?: PendingAiDiffRow[];
  lines?: PendingAiLinePreview[];
  /** Strict normalized payload passed to /api/ai-execute only after user confirms */
  payload: Record<string, any>;
}

export const AI_REFUSAL_TEXT =
  "I can only answer questions and perform actions related to Hindustan Calcy and your company's records.";

export function setAiCorsHeaders(res: any): void {
  const allowedOrigin = process.env.CRM_ALLOWED_ORIGIN || '*';
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Content-Type, Authorization, x-staff-pin'
  );
  res.setHeader('Cache-Control', 'no-store');
}

export function getAiTenantId(): string {
  return (process.env.AI_TENANT_ID || 'hindustan-saw-mills').trim() || 'hindustan-saw-mills';
}

export interface VerifiedStaffResult {
  ok: boolean;
  staffName: string;
  staffPinId?: string;
  verified: boolean;
  status?: number;
  error?: string;
}

/**
 * Verifies the active 4-digit staff PIN directly against the Supabase
 * `__HS_STAFF_PINS__` sentinel row instead of trusting client-sent `staffName`.
 * If no PINs are configured in Supabase yet, falls back gracefully with verified=false.
 */
export async function verifyStaffPinServerSide(
  supabase: SupabaseClient,
  req: any,
  body?: Record<string, any> | null
): Promise<VerifiedStaffResult> {
  const fallbackName =
    String(body?.staffName || 'Staff')
      .replace(/[^\p{L}\p{N} ._-]/gu, '')
      .trim()
      .slice(0, 60) || 'Staff';

  const headerPin =
    typeof req?.headers?.['x-staff-pin'] === 'string'
      ? req.headers['x-staff-pin'].trim()
      : '';
  const bodyPin = typeof body?.staffPin === 'string' ? body.staffPin.trim() : '';
  const submittedPin = headerPin || bodyPin;

  try {
    const { data, error } = await supabase
      .from('measurement_sheets')
      .select('notes')
      .eq('id', STAFF_PINS_SENTINEL_ID)
      .maybeSingle();

    if (error || !data || typeof data.notes !== 'string') {
      return { ok: true, staffName: fallbackName, verified: false };
    }

    const parsed = JSON.parse(data.notes);
    const validPins = Array.isArray(parsed)
      ? parsed.filter(
          (item: any) =>
            item &&
            typeof item.name === 'string' &&
            item.name.trim() &&
            typeof item.pin === 'string' &&
            /^\d{4}$/.test(item.pin.trim())
        )
      : [];

    // If no staff PINs are configured yet, allow fallback mode cleanly
    if (validPins.length === 0) {
      return { ok: true, staffName: fallbackName, verified: false };
    }

    if (!/^\d{4}$/.test(submittedPin)) {
      return {
        ok: false,
        staffName: '',
        verified: false,
        status: 401,
        error: 'Valid 4-digit staff PIN session is required. Please sign in again.'
      };
    }

    const matched = validPins.find((item: any) => item.pin.trim() === submittedPin);
    if (!matched) {
      return {
        ok: false,
        staffName: '',
        verified: false,
        status: 401,
        error: 'Your staff PIN session is invalid or expired. Please sign in again.'
      };
    }

    return {
      ok: true,
      staffName: String(matched.name).trim().slice(0, 80),
      staffPinId: typeof matched.id === 'string' ? matched.id : undefined,
      verified: true
    };
  } catch {
    return { ok: true, staffName: fallbackName, verified: false };
  }
}

export function isSheetRowSentinelOrInvalid(sheetId: string): boolean {
  const clean = String(sheetId || '').trim();
  if (!UUID_REGEX.test(clean)) return true;
  if (clean === STAFF_PINS_SENTINEL_ID || clean === SYSTEM_VISITORS_SENTINEL_ID) return true;
  return false;
}

/**
 * Archives a full snapshot of a sheet into `public.deleted_sheets_trash`
 * before removing it from `measurement_sheets` so admins can restore or permanently delete it.
 */
export async function archiveSheetToTrashServerSide(
  supabase: SupabaseClient,
  sheet: MeasurementSheet,
  deletedByName: string,
  source: 'ai' | 'crm'
): Promise<{ error?: string }> {
  if (!sheet?.id || isSheetRowSentinelOrInvalid(sheet.id)) {
    return { error: 'Cannot archive sentinel or invalid sheet.' };
  }
  const billTotal = Number(resolveSheetGrandTotal(sheet) || 0);
  const { error } = await supabase.from('deleted_sheets_trash').insert({
    original_sheet_id: sheet.id,
    reference_number: sheet.referenceNumber || '',
    sheet_name: sheet.sheetName || '',
    customer_name: sheet.customerName || '',
    customer_phone: sheet.customerPhone || '',
    voucher_type: sheet.voucherType === 'purchase' ? 'purchase' : 'sales',
    log_type: sheet.logType === 'round' ? 'round' : 'cut',
    bill_total: Number.isFinite(billTotal) ? billTotal : 0,
    created_by_name: sheet.createdByName || '',
    deleted_by_name: (deletedByName || 'Unknown').trim() || 'Unknown',
    delete_source: source,
    deleted_at: new Date().toISOString(),
    sheet_snapshot: sheet
  });
  return error ? { error: error.message } : {};
}

export async function readAiJsonBody(req: any): Promise<Record<string, any> | null> {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
      return req.body as Record<string, any>;
    }
    const text = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body);
    if (!text.trim()) return {};
    try {
      return JSON.parse(text) as Record<string, any>;
    } catch {
      return null;
    }
  }
  if (typeof req.on !== 'function') return {};
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, any>;
  } catch {
    return null;
  }
}

export function round2(val: unknown): number {
  const n = typeof val === 'number' ? val : parseFloat(String(val ?? ''));
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

export function formatINR(val: number): string {
  const n = round2(val);
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatQty(val: number, digits = 3): string {
  const n = Number.isFinite(val) ? val : 0;
  return n.toFixed(digits).replace(/\.?0+$/, '') || '0';
}

export function normalizePhoneDigits(raw?: string): string {
  const digits = (raw || '').replace(/\D/g, '');
  if (!digits) return '';
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

export async function fetchAllSheetsForAi(
  supabase: SupabaseClient,
  options: { includeEmpty?: boolean } = {}
): Promise<{ sheets: MeasurementSheet[]; error?: string }> {
  const PAGE_SIZE = 1000;
  const allRows: Record<string, any>[] = [];
  let from = 0;

  while (true) {
    const { data, error } = await supabase
      .from('measurement_sheets')
      .select('*')
      .neq('id', STAFF_PINS_SENTINEL_ID)
      .neq('id', SYSTEM_VISITORS_SENTINEL_ID)
      .order('updated_at', { ascending: false })
      .range(from, from + PAGE_SIZE - 1);

    if (error) {
      return { sheets: [], error: error.message };
    }
    const batch = data || [];
    allRows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  const sheets = allRows
    .filter((row) => !isSystemSentinelSheetRow(row))
    .map((row) => hydrateMeasurementSheetFromRow(row, { mode: 'summary' }))
    .filter((s) => Boolean(options.includeEmpty) || hasNonEmptySheetMetrics(s));

  return { sheets };
}

export async function fetchSheetDetailForAi(
  supabase: SupabaseClient,
  sheetIdOrRef: string
): Promise<{ sheet: MeasurementSheet | null; notFound?: boolean; error?: string }> {
  const query = String(sheetIdOrRef || '').trim();
  if (!query) return { sheet: null, notFound: true };

  let targetRow: Record<string, any> | null = null;

  if (UUID_REGEX.test(query)) {
    const { data, error } = await supabase
      .from('measurement_sheets')
      .select('*')
      .eq('id', query)
      .maybeSingle();
    if (error) return { sheet: null, error: error.message };
    if (data && !isSystemSentinelSheetRow(data)) targetRow = data;
  }

  if (!targetRow) {
    const cleanedRef = query.replace(/^#/i, '').trim();
    const { data: exactMatches, error } = await supabase
      .from('measurement_sheets')
      .select('*')
      .neq('id', STAFF_PINS_SENTINEL_ID)
      .neq('id', SYSTEM_VISITORS_SENTINEL_ID)
      .or(`reference_number.ilike.%${cleanedRef}%,sheet_name.ilike.%${cleanedRef}%,customer_name.ilike.%${cleanedRef}%`)
      .order('updated_at', { ascending: false })
      .limit(10);

    if (error) return { sheet: null, error: error.message };
    const candidates = (exactMatches || []).filter((r) => !isSystemSentinelSheetRow(r));
    targetRow =
      candidates.find((r) => String(r.reference_number || '').toLowerCase() === cleanedRef.toLowerCase()) ||
      candidates.find((r) => String(r.reference_number || '').replace(/^REF-/i, '').toLowerCase() === cleanedRef.replace(/^REF-/i, '').toLowerCase()) ||
      candidates.find((r) => String(r.sheet_name || '').toLowerCase() === cleanedRef.toLowerCase()) ||
      candidates[0] ||
      null;
  }

  if (!targetRow) return { sheet: null, notFound: true };

  const { meta } = parseSheetNotesMeta(targetRow.notes);
  const hasBackupItems = Array.isArray(meta?.backupItems) && meta.backupItems.length > 0;
  let itemsData: Record<string, any>[] | null = null;

  if (!hasBackupItems) {
    const { data: fetchedItems, error: itemsErr } = await supabase
      .from('measurement_items')
      .select('*')
      .eq('sheet_id', targetRow.id)
      .order('serial_number', { ascending: true });
    if (itemsErr) return { sheet: null, error: itemsErr.message };
    itemsData = fetchedItems || [];
  }

  return {
    sheet: hydrateMeasurementSheetFromRow(targetRow, { itemsData, mode: 'detail' })
  };
}

export async function persistAiSheetToSupabase(
  supabase: SupabaseClient,
  sheet: MeasurementSheet,
  replaceItems: boolean
): Promise<{ error?: string }> {
  const dbUserId = sheet.userId && UUID_REGEX.test(sheet.userId) ? sheet.userId : null;
  const upsertRow = buildMeasurementSheetUpsertRow(sheet, dbUserId);

  const { error: upsertErr } = await supabase
    .from('measurement_sheets')
    .upsert(upsertRow, { onConflict: 'id' });

  if (upsertErr) return { error: upsertErr.message };

  if (replaceItems) {
    const { error: delErr } = await supabase
      .from('measurement_items')
      .delete()
      .eq('sheet_id', sheet.id);
    if (delErr) return { error: delErr.message };

    const itemRows = buildMeasurementItemInsertRows(sheet, dbUserId);
    if (itemRows.length > 0) {
      const { error: insErr } = await supabase
        .from('measurement_items')
        .insert(itemRows);
      if (insErr) return { error: insErr.message };
    }
  }

  return {};
}

export function buildComputedSheetDraftFromAiInput(
  input: Record<string, any>,
  staffName: string,
  forcedSheetId?: string
): {
  sheet: MeasurementSheet;
  highlights: Array<{ label: string; value: string }>;
  lines: PendingAiLinePreview[];
  error?: string;
} {
  const sheetMode: 'invoice' | 'measurement' =
    input.sheetMode === 'measurement' ? 'measurement' : 'invoice';
  const isMeasurement = sheetMode === 'measurement';
  const voucherType: 'sales' | 'purchase' =
    input.voucherType === 'purchase' ? 'purchase' : 'sales';
  const logType: 'cut' | 'round' = input.logType === 'round' ? 'round' : 'cut';
  const roundOutputUnit: RoundLogOutputUnit =
    input.roundLogOutputUnit === 'CBM' ? 'CBM' : 'CFT';
  const roundInputUnit: RoundLogInputUnitType =
    input.roundLogInputUnit === 'girth_ft_in_length_ft' ||
    input.roundLogInputUnit === 'girth_m_length_m' ||
    input.roundLogInputUnit === 'girth_cm_length_m'
      ? input.roundLogInputUnit
      : 'girth_in_length_ft';

  const customerName = String(input.customerName || '').trim();
  const customerPhone = String(input.customerPhone || '').trim();
  const billToAddress = String(input.billToAddress || '').trim();
  const gstin = String(input.gstin || '').trim().toUpperCase();
  const date =
    typeof input.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.date.trim())
      ? input.date.trim()
      : new Date().toISOString().split('T')[0];
  const remarks = String(input.remarks || '').trim();

  const cutItems: MeasurementItem[] = [];
  const roundItems: RoundLogItem[] = [];
  const slabRates: Record<string, number> = {};
  const lines: PendingAiLinePreview[] = [];

  if (logType === 'round') {
    const rawRound = Array.isArray(input.roundLogItems) ? input.roundLogItems : [];
    if (input.roundLogSlabRates && typeof input.roundLogSlabRates === 'object') {
      for (const [k, v] of Object.entries(input.roundLogSlabRates)) {
        const rateNum = Number(v);
        if (Number.isFinite(rateNum) && rateNum > 0) {
          slabRates[k.trim().toUpperCase()] = round2(rateNum);
        }
      }
    }

    if (rawRound.length === 0) {
      return {
        sheet: sanitizeAndComputeSheet({}, 'ai'),
        highlights: [],
        lines: [],
        error: 'At least one round log entry is required (girth & length).'
      };
    }

    rawRound.forEach((raw: any, idx: number) => {
      const girth = Number(raw?.girth) || 0;
      const girthInPart = Number(raw?.girthInPart) || 0;
      const length = Number(raw?.length) || 0;
      const pieces = Math.max(1, Number(raw?.pieces) || 1);
      const woodType = String(raw?.woodType || 'Teak Wood').trim();
      if (girth <= 0 || length <= 0) return;

      const calc = calculateRoundLogRow(
        girth,
        length,
        pieces,
        roundOutputUnit,
        roundInputUnit,
        girthInPart,
        raw?.customAboveGirth || raw?.slabOverride
      );

      const slabKey = `${woodType.toUpperCase()}__${calc.slab.id.toUpperCase()}`;
      const explicitRate = Number(raw?.rate);
      const rate = isMeasurement
        ? 0
        : Number.isFinite(explicitRate) && explicitRate > 0
          ? round2(explicitRate)
          : slabRates[slabKey] || 0;
      if (!isMeasurement && rate > 0 && !slabRates[slabKey]) {
        slabRates[slabKey] = rate;
      }
      const amount = isMeasurement ? 0 : round2(calc.volume * rate);

      roundItems.push({
        id: generateId(),
        serialNumber: idx + 1,
        girth,
        girthInPart,
        length,
        pieces,
        inputUnit: roundInputUnit,
        outputUnit: roundOutputUnit,
        girthInches: calc.girthInches,
        girthFtInStr: calc.girthFtInStr,
        cft: calc.cft,
        cbm: calc.cbm,
        volume: calc.volume,
        slabId: calc.slab.id,
        slabLabel: calc.slab.label,
        rate,
        amount,
        woodType,
        remarks: String(raw?.remarks || '').trim()
      });

      lines.push({
        title: `${woodType} (${calc.slab.label})`,
        subtitle: `G: ${calc.girthFtInStr} × L: ${length}' × ${pieces} pc${pieces === 1 ? '' : 's'}`,
        metric: `${formatQty(calc.volume, 3)} ${roundOutputUnit}`,
        ...(isMeasurement ? {} : { amount: amount > 0 ? formatINR(amount) : 'Rate pending' })
      });
    });

    if (roundItems.length === 0) {
      return {
        sheet: sanitizeAndComputeSheet({}, 'ai'),
        highlights: [],
        lines: [],
        error: 'Round log items must have positive girth and length.'
      };
    }
  } else {
    const rawItems = Array.isArray(input.items) ? input.items : [];
    if (rawItems.length === 0) {
      return {
        sheet: sanitizeAndComputeSheet({}, 'ai'),
        highlights: [],
        lines: [],
        error: 'At least one timber measurement item is required (length, width, thickness, pieces).'
      };
    }

    rawItems.forEach((raw: any, idx: number) => {
      const lengthFeet = Number(raw?.lengthFeet ?? raw?.length) || 0;
      const widthInches = Number(raw?.widthInches ?? raw?.width) || 0;
      const thicknessInches = Number(raw?.thicknessInches ?? raw?.thickness) || 0;
      const pieces = Number(raw?.pieces) || 0;
      const woodType = String(raw?.woodType || 'Teak Wood').trim();
      const rawRate = isMeasurement ? 0 : Math.max(0, Number(raw?.rate) || 0);
      const rateUnit: 'CFT' | 'SQFT' | 'RFT' | 'PCS' =
        raw?.rateUnit === 'SQFT' || raw?.rateUnit === 'RFT' || raw?.rateUnit === 'PCS'
          ? raw.rateUnit
          : 'CFT';

      if (lengthFeet <= 0 || widthInches <= 0 || thicknessInches <= 0 || pieces <= 0) return;

      const calc = calculateRow(lengthFeet, widthInches, thicknessInches, pieces);
      const rft = calculateRFT(lengthFeet, pieces);
      const mult =
        rateUnit === 'SQFT' ? calc.sqft : rateUnit === 'RFT' ? rft : rateUnit === 'PCS' ? pieces : calc.cft;
      const amount = isMeasurement ? 0 : round2(mult * rawRate);

      cutItems.push({
        id: generateId(),
        serialNumber: idx + 1,
        lengthFeet,
        widthInches,
        thicknessInches,
        pieces,
        cft: calc.cft,
        sqft: calc.sqft,
        rft,
        rate: rawRate,
        rateUnit,
        amount,
        woodType,
        remarks: String(raw?.remarks || '').trim()
      });

      lines.push({
        title: woodType,
        subtitle: `${lengthFeet}' × ${widthInches}" × ${thicknessInches}" × ${pieces} pcs`,
        metric: `${formatQty(calc.cft, 3)} CFT`,
        ...(isMeasurement ? {} : { amount: amount > 0 ? formatINR(amount) : 'Rate pending' })
      });
    });

    if (cutItems.length === 0) {
      return {
        sheet: sanitizeAndComputeSheet({}, 'ai'),
        highlights: [],
        lines: [],
        error: 'Timber items must have positive length, width, thickness, and pieces.'
      };
    }
  }

  const materialSubtotal =
    logType === 'round'
      ? round2(calculateRoundLogTotals(roundItems, roundOutputUnit).totalAmount || 0)
      : round2(cutItems.reduce((sum, it) => sum + (Number(it.amount) || 0), 0));

  const acRaw = input.additionalCharges && typeof input.additionalCharges === 'object' ? input.additionalCharges : {};
  const additionalCharges: AdditionalCharges | undefined = isMeasurement
    ? undefined
    : {
        planing: Math.max(0, round2(acRaw.planing)),
        carpentry: Math.max(0, round2(acRaw.carpentry)),
        transportation: Math.max(0, round2(acRaw.transportation)),
        sawing: Math.max(0, round2(acRaw.sawing)),
        other: Math.max(0, round2(acRaw.other)),
        otherLabel: String(acRaw.otherLabel || 'Other Charges').trim()
      };

  const chargesTotal = isMeasurement
    ? 0
    : round2(
        (additionalCharges?.planing || 0) +
          (additionalCharges?.carpentry || 0) +
          (additionalCharges?.transportation || 0) +
          (additionalCharges?.sawing || 0) +
          (additionalCharges?.other || 0)
      );

  const discRaw = input.discount && typeof input.discount === 'object' ? input.discount : null;
  const preDisc = round2(materialSubtotal + chargesTotal);
  let discountAmount = 0;
  let discountObj: MeasurementSheet['discount'] = undefined;
  if (!isMeasurement && discRaw) {
    if (discRaw.type === 'percentage') {
      const pct = Math.max(0, Math.min(100, Number(discRaw.value) || 0));
      discountAmount = round2((preDisc * pct) / 100);
      discountObj = { type: 'percentage', value: pct, amount: discountAmount };
    } else {
      const val = Math.max(0, Math.min(preDisc, round2(discRaw.value ?? discRaw.amount)));
      discountAmount = val;
      discountObj = { type: 'rupees', value: val, amount: val };
    }
  }

  const taxableBase = Math.max(0, round2(preDisc - discountAmount));
  const gstPercent = isMeasurement ? 0 : Math.max(0, Math.min(28, Number(input.gstPercent) || 0));
  const gstAmount = isMeasurement || gstPercent <= 0 ? 0 : round2((taxableBase * gstPercent) / 100);
  const grandTotal = isMeasurement ? undefined : round2(taxableBase + gstAmount);

  const sheetId = forcedSheetId && UUID_REGEX.test(forcedSheetId) ? forcedSheetId : generateId();
  const refNo = `AI-${Date.now().toString().slice(-6)}`;
  const now = new Date().toISOString();
  const baseLabel = customerName || (logType === 'round' ? 'Round Log Sheet' : 'Timber Sheet');
  const sheetName = isMeasurement ? `${baseLabel} (Measurement)` : `${baseLabel} — ${voucherType === 'purchase' ? 'Purchase' : 'Sales'}`;

  const draft = sanitizeAndComputeSheet(
    {
      id: sheetId,
      sheetName,
      sheetMode: isMeasurement ? 'measurement' : undefined,
      voucherType,
      customerType: gstin ? 'b2b' : 'b2c',
      customerName,
      customerPhone,
      customerAddress: billToAddress,
      customerGstin: gstin,
      customerState: 'Karnataka',
      customerStateCode: '29',
      referenceNumber: refNo,
      measurementDate: date,
      notes: remarks ? `${remarks} | Created via Calcy AI by ${staffName}` : `Created via Calcy AI by ${staffName}`,
      logType,
      roundLogOutputUnit: logType === 'round' ? roundOutputUnit : undefined,
      roundLogInputUnit: logType === 'round' ? roundInputUnit : undefined,
      roundLogItems: logType === 'round' ? roundItems : undefined,
      roundLogSlabRates: logType === 'round' && !isMeasurement ? slabRates : undefined,
      items: logType === 'cut' ? cutItems : [],
      additionalCharges,
      discount: discountObj,
      customGstTaxableAmount: !isMeasurement && gstPercent > 0 ? taxableBase : 0,
      gstPercent,
      isConfirmed: false,
      finalGrandTotal: grandTotal,
      paidAmount: isMeasurement ? undefined : 0,
      paymentMode: isMeasurement ? undefined : 'credit',
      createdByName: staffName || 'Calcy AI',
      invoiceStartedAt: now,
      syncOrigin: 'calcy',
      syncUpdatedAt: now
    },
    'public'
  );

  const highlights: Array<{ label: string; value: string }> = [
    { label: 'Type', value: `${isMeasurement ? 'Measurement Only' : voucherType === 'purchase' ? 'Purchase' : 'Sales'} • ${logType === 'round' ? 'Round Logs' : 'Sawn Sizes'}` },
    { label: 'Customer', value: customerName || 'Walk-in / Direct' },
    { label: 'Date', value: date }
  ];
  if (customerPhone) highlights.push({ label: 'Phone', value: customerPhone });
  if (gstin) highlights.push({ label: 'GSTIN (B2B)', value: gstin });

  if (logType === 'round') {
    const rTot = calculateRoundLogTotals(roundItems, roundOutputUnit);
    highlights.push({ label: 'Total Volume', value: `${formatQty(rTot.totalVolume, 3)} ${roundOutputUnit} (${rTot.totalPieces} logs)` });
  } else {
    const cTot = calculateTotals(cutItems);
    highlights.push({ label: 'Total Volume', value: `${formatQty(cTot.totalCft, 3)} CFT • ${formatQty(cTot.totalSqft, 2)} SQFT (${cTot.totalPieces} pcs)` });
  }

  if (!isMeasurement && grandTotal !== undefined) {
    highlights.push({ label: 'Material + Charges', value: formatINR(preDisc) });
    if (discountAmount > 0) highlights.push({ label: 'Discount', value: `- ${formatINR(discountAmount)}` });
    if (gstPercent > 0) highlights.push({ label: `GST (${gstPercent}%)`, value: formatINR(gstAmount) });
    highlights.push({ label: 'Grand Total', value: formatINR(grandTotal) });
  }

  return { sheet: draft, highlights, lines };
}

export function validateAndComputePaymentUpdate(
  sheet: MeasurementSheet,
  input: Record<string, any>
): {
  paymentMode: PaymentModeType;
  paymentMethod?: PaymentMethodType;
  paymentSplit?: PaymentSplitBreakdown;
  paidAmount: number;
  advanceAmount?: number;
  dueAmount: number;
  billTotal: number;
  diffs: PendingAiDiffRow[];
  highlights: Array<{ label: string; value: string }>;
  error?: string;
} {
  const prev = resolveSheetPaymentSummary(sheet);
  const billTotal = Math.max(0, resolveSheetGrandTotal(sheet));

  const modeRaw = String(input.paymentMode || '').toLowerCase();
  const paymentMode: PaymentModeType =
    modeRaw === 'full' || modeRaw === 'advance' || modeRaw === 'credit'
      ? modeRaw
      : Number(input.paidAmount) >= billTotal - 0.01 && billTotal > 0
        ? 'full'
        : Number(input.paidAmount) > 0
          ? 'advance'
          : 'credit';

  const methodRaw = String(input.paymentMethod || '').toLowerCase();
  const paymentMethod: PaymentMethodType | undefined =
    paymentMode === 'credit'
      ? undefined
      : methodRaw === 'cash' || methodRaw === 'upi' || methodRaw === 'bank' || methodRaw === 'split'
        ? methodRaw
        : 'cash';

  let paymentSplit: PaymentSplitBreakdown | undefined;
  let paidAmount = 0;

  if (paymentMode === 'credit') {
    paidAmount = 0;
  } else if (paymentMethod === 'split') {
    const rawSplit = input.paymentSplit && typeof input.paymentSplit === 'object' ? input.paymentSplit : {};
    const cash = Math.max(0, round2(rawSplit.cash));
    const upi = Math.max(0, round2(rawSplit.upi));
    const bank = Math.max(0, round2(rawSplit.bank));
    const sum = round2(cash + upi + bank);

    if (paymentMode === 'full' && billTotal > 0 && Math.abs(sum - billTotal) > 0.01) {
      return {
        paymentMode,
        paymentMethod,
        paidAmount: sum,
        dueAmount: Math.max(0, round2(billTotal - sum)),
        billTotal,
        diffs: [],
        highlights: [],
        error: `Split total (${formatINR(sum)}) must equal Payable (${formatINR(billTotal)}) for Full Paid.`
      };
    }
    if (paymentMode === 'advance' && sum > billTotal + 0.01) {
      return {
        paymentMode,
        paymentMethod,
        paidAmount: sum,
        dueAmount: 0,
        billTotal,
        diffs: [],
        highlights: [],
        error: `Advance split (${formatINR(sum)}) cannot exceed Payable (${formatINR(billTotal)}).`
      };
    }
    paymentSplit = { cash, upi, bank };
    paidAmount = paymentMode === 'full' ? billTotal : sum;
  } else if (paymentMode === 'full') {
    paidAmount = billTotal;
  } else {
    paidAmount = Math.max(0, round2(input.paidAmount));
    if (paidAmount > billTotal + 0.01 && billTotal > 0) {
      return {
        paymentMode,
        paymentMethod,
        paidAmount,
        dueAmount: 0,
        billTotal,
        diffs: [],
        highlights: [],
        error: `Advance paid (${formatINR(paidAmount)}) cannot exceed Payable (${formatINR(billTotal)}).`
      };
    }
  }

  const dueAmount = Math.max(0, round2(billTotal - paidAmount));
  const modeLabel =
    paymentMode === 'full' ? 'Full Paid' : paymentMode === 'advance' ? 'Advance' : 'Credit';
  const methodLabel =
    !paymentMethod
      ? '—'
      : paymentMethod === 'split' && paymentSplit
        ? `Split (Cash ${formatINR(paymentSplit.cash)} + UPI ${formatINR(paymentSplit.upi)} + Bank ${formatINR(paymentSplit.bank)})`
        : paymentMethod.toUpperCase();

  const highlights: Array<{ label: string; value: string }> = [
    { label: 'Sheet', value: `${sheet.referenceNumber || sheet.sheetName} (${sheet.customerName || 'Direct'})` },
    { label: 'Bill Total', value: formatINR(billTotal) },
    { label: 'Status', value: `${modeLabel}${paymentMethod ? ` • ${methodLabel}` : ''}` },
    { label: 'Paid / Due', value: `${formatINR(paidAmount)} paid • ${formatINR(dueAmount)} due` }
  ];

  const diffs: PendingAiDiffRow[] = [
    { label: 'Paid Amount', before: formatINR(prev.paidAmount), after: formatINR(paidAmount) },
    { label: 'Balance Due', before: formatINR(prev.dueAmount), after: formatINR(dueAmount) },
    { label: 'Payment Status', before: prev.status.toUpperCase(), after: dueAmount <= 0.01 && billTotal > 0 ? 'PAID' : paidAmount > 0 ? 'PARTIAL' : 'DUE' }
  ];

  return {
    paymentMode,
    paymentMethod,
    paymentSplit,
    paidAmount,
    advanceAmount: paymentMode === 'advance' && paidAmount > 0 ? paidAmount : undefined,
    dueAmount,
    billTotal,
    diffs,
    highlights
  };
}
