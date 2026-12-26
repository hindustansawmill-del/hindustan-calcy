import type {
  DispatchStatusType,
  MeasurementItem,
  MeasurementSheet,
  MeasurementSheetAttachment,
  MeasurementSheetSubSplit,
  PaymentMethodType,
  PaymentModeType,
  PaymentSplitBreakdown,
  SubInvoiceMeta,
  TransportPermitLetterData
} from '../types/index.js';
import {
  calculateRFT,
  calculateRow,
  calculateSheetAmount,
  calculateTotals,
  isCftRftOnlyWood,
  isTimberRftBilled,
  isTimberSqftBilled,
  normalizeTeakGrade,
  resolveSheetRateUnit,
  resolveSheetWidth
} from './calculator.js';

export const TIMBER_META_PREFIX = '__TIMBER_META__';
export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const STAFF_PINS_SENTINEL_ID = '00000000-0000-4000-8000-000000000001';
export const STAFF_PINS_SENTINEL_NAME = '__HS_STAFF_PINS__';
export const SYSTEM_VISITORS_SENTINEL_ID = '00000000-0000-0000-0000-000000000001';
export const SYSTEM_VISITORS_SENTINEL_NAME = '__SYSTEM_APP_VISITORS__';

const roundCurrency = (val: unknown): number => {
  const num = typeof val === 'number' ? val : parseFloat(String(val ?? ''));
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * 100) / 100;
};

function sanitizePaymentMode(mode: unknown): PaymentModeType | undefined {
  return mode === 'full' || mode === 'advance' || mode === 'credit' ? mode : undefined;
}

function sanitizePaymentMethod(method: unknown): PaymentMethodType | undefined {
  return method === 'cash' || method === 'upi' || method === 'bank' || method === 'split'
    ? method
    : undefined;
}

export function sanitizeDispatchStatus(status: unknown): DispatchStatusType | undefined {
  return status === 'pending' || status === 'dispatched' ? status : undefined;
}

/**
 * Single source of truth for effective dispatch status:
 * - Unconfirmed or measurement-only sheets -> undefined
 * - Explicitly saved 'pending' -> 'pending' (Yet to Dispatch)
 * - Explicitly saved 'dispatched' OR legacy confirmed sheets without dispatchStatus -> 'dispatched'
 */
export function resolveEffectiveDispatchStatus(sheet?: {
  isConfirmed?: boolean;
  sheetMode?: string;
  dispatchStatus?: DispatchStatusType | string;
} | null): DispatchStatusType | undefined {
  if (!sheet || !sheet.isConfirmed || sheet.sheetMode === 'measurement') return undefined;
  if (sheet.dispatchStatus === 'pending') return 'pending';
  return 'dispatched';
}

function sanitizePaymentSplit(raw: unknown): PaymentSplitBreakdown | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const src = raw as Record<string, unknown>;
  const cash = roundCurrency(src.cash);
  const upi = roundCurrency(src.upi);
  const bank = roundCurrency(src.bank);
  if (cash === 0 && upi === 0 && bank === 0) return undefined;
  return { cash, upi, bank };
}

export function isSystemSentinelSheetRow(row: {
  id?: unknown;
  sheet_name?: unknown;
}): boolean {
  const id = typeof row.id === 'string' ? row.id : '';
  const name = typeof row.sheet_name === 'string' ? row.sheet_name : '';
  return (
    id === STAFF_PINS_SENTINEL_ID ||
    id === SYSTEM_VISITORS_SENTINEL_ID ||
    name === STAFF_PINS_SENTINEL_NAME ||
    name === SYSTEM_VISITORS_SENTINEL_NAME
  );
}

export function hasNonEmptySheetMetrics(sheet: {
  totalEntries?: number;
  totalPieces?: number;
  totalCft?: number;
  items?: unknown[];
  roundLogItems?: unknown[];
}): boolean {
  return (
    (sheet.totalEntries || 0) > 0 ||
    (sheet.totalPieces || 0) > 0 ||
    (sheet.totalCft || 0) > 0 ||
    (Array.isArray(sheet.items) && sheet.items.length > 0) ||
    (Array.isArray(sheet.roundLogItems) && sheet.roundLogItems.length > 0)
  );
}

/** Serializes data safely, stripping accidental DOM/React internal refs or true circular links (preserving shared non-circular references). */
export function safeJsonStringify(value: unknown): string {
  const ancestors: object[] = [];
  return JSON.stringify(value, function (key, val) {
    if (key.startsWith('__react')) return undefined;
    if (typeof val === 'object' && val !== null) {
      if (typeof Node !== 'undefined' && val instanceof Node) return undefined;
      if (typeof Event !== 'undefined' && val instanceof Event) return undefined;
      if (typeof Window !== 'undefined' && val === window) return undefined;
      while (ancestors.length > 0 && ancestors[ancestors.length - 1] !== this) {
        ancestors.pop();
      }
      if (ancestors.includes(val)) return undefined;
      ancestors.push(val);
    }
    return val;
  });
}

/** Generates valid RFC 4122 v4 UUIDs (safe even in non-HTTPS contexts). */
export function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function sanitizeAttachedFiles(raw: unknown): MeasurementSheetAttachment[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const cleaned: MeasurementSheetAttachment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const dataUrl = typeof rec.dataUrl === 'string' ? rec.dataUrl.trim() : '';
    if (!dataUrl) continue;
    cleaned.push({
      id: typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : generateId(),
      name: typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : 'Attachment',
      sourceType: rec.sourceType === 'pdf' ? 'pdf' : 'image',
      dataUrl,
      width: typeof rec.width === 'number' && rec.width > 0 ? rec.width : 1000,
      height: typeof rec.height === 'number' && rec.height > 0 ? rec.height : 1414
    });
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

export function sanitizePageOrder(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const token = entry.trim();
    if (!token || seen.has(token)) continue;
    seen.add(token);
    cleaned.push(token);
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

export function sanitizeTransportPermitLetter(
  raw: unknown
): TransportPermitLetterData | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const rec = raw as Record<string, unknown>;
  if (!rec.attached) return undefined;
  const optStr = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  return {
    attached: true,
    passANo: optStr(rec.passANo),
    privateDepot: optStr(rec.privateDepot),
    toPlace: optStr(rec.toPlace),
    issuedToNameAddress: optStr(rec.issuedToNameAddress),
    whenceLocation: optStr(rec.whenceLocation),
    whenceDate: str(rec.whenceDate),
    route: optStr(rec.route),
    vehicleNo: optStr(rec.vehicleNo),
    checkPost: optStr(rec.checkPost),
    timeAllowed: optStr(rec.timeAllowed),
    formPassNo: str(rec.formPassNo),
    formPassDate: str(rec.formPassDate),
    produceDescription: optStr(rec.produceDescription),
    permitCreatedDate: str(rec.permitCreatedDate),
    permitCreatedTime: optStr(rec.permitCreatedTime),
    station: optStr(rec.station),
    updatedAt: optStr(rec.updatedAt)
  };
}

function sanitizeSubInvoiceMeta(raw: unknown): SubInvoiceMeta | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const rec = raw as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const transportPermitLetter = sanitizeTransportPermitLetter(rec.transportPermitLetter);
  const meta: SubInvoiceMeta = {
    invoiceNo: str(rec.invoiceNo),
    gstNumber: str(rec.gstNumber),
    billOfEntryNo: str(rec.billOfEntryNo),
    boeDate: str(rec.boeDate),
    motorVehicleNo: str(rec.motorVehicleNo),
    containerNo: str(rec.containerNo),
    isImported: typeof rec.isImported === 'boolean' ? rec.isImported : undefined,
    transportPermitLetter
  };
  const hasAny =
    meta.invoiceNo !== undefined ||
    meta.gstNumber !== undefined ||
    meta.billOfEntryNo !== undefined ||
    meta.boeDate !== undefined ||
    meta.motorVehicleNo !== undefined ||
    meta.containerNo !== undefined ||
    meta.isImported !== undefined ||
    meta.transportPermitLetter !== undefined;
  return hasAny ? meta : undefined;
}

export function sanitizeSubInvoiceSplit(raw: unknown): MeasurementSheetSubSplit | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const rec = raw as Record<string, unknown>;
  if (!Array.isArray(rec.selectedItemIds)) return undefined;
  const seen = new Set<string>();
  const selectedItemIds: string[] = [];
  for (const entry of rec.selectedItemIds) {
    if (typeof entry !== 'string') continue;
    const clean = entry.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    selectedItemIds.push(clean);
  }
  if (selectedItemIds.length === 0) return undefined;
  return {
    selectedItemIds,
    createdAt:
      typeof rec.createdAt === 'string' && rec.createdAt.trim()
        ? rec.createdAt.trim()
        : new Date().toISOString(),
    selectedMeta: sanitizeSubInvoiceMeta(rec.selectedMeta),
    remainingMeta: sanitizeSubInvoiceMeta(rec.remainingMeta)
  };
}

export function normalizeDefaultSheetName(name?: string): string {
  const trimmed = (name || '').trim();
  if (/^daily\s+timber\s+tally\s+sheet$/i.test(trimmed)) {
    return 'K Timber Tally Sheet';
  }
  return trimmed;
}

export function normalizeLoadedItem(raw: MeasurementItem, idx: number): MeasurementItem {
  const resolvedWood = raw.woodType || '';
  const itWood = resolvedWood.toUpperCase();
  const itDesc = (raw.remarks || '').toUpperCase();
  const isPlywood =
    (raw.itemCategory === 'plywood' || itWood.includes('PLYWOOD') || itDesc.includes('PLYWOOD')) &&
    raw.itemCategory !== 'timber';
  const isReady =
    (raw.itemCategory === 'ready_board' || itWood.includes('READY') || itDesc.includes('READY')) &&
    raw.itemCategory !== 'timber';

  if (isPlywood || isReady) {
    return {
      ...raw,
      id: raw.id || generateId(),
      serialNumber: raw.serialNumber || idx + 1,
      itemCategory: isPlywood ? 'plywood' : 'ready_board',
      woodType: resolvedWood,
      remarks: raw.remarks || ''
    };
  }

  const isCftRftOnly = isCftRftOnlyWood(resolvedWood);
  const isRftBilled = isTimberRftBilled(raw);
  const isSqftBilled = isTimberSqftBilled(raw);
  const l = typeof raw.lengthFeet === 'number' ? raw.lengthFeet : 0;
  const w = typeof raw.widthInches === 'number' ? raw.widthInches : 0;
  const t = typeof raw.thicknessInches === 'number' ? raw.thicknessInches : 0;
  const p = typeof raw.pieces === 'number' ? raw.pieces : 0;
  const calc = calculateRow(l, w, t, p);
  const cft = typeof raw.cft === 'number' ? raw.cft : calc.cft;
  const sqft = isCftRftOnly
    ? 0
    : typeof raw.sqft === 'number' && raw.sqft > 0
      ? raw.sqft
      : calc.sqft;
  const rft = typeof raw.rft === 'number' && raw.rft > 0 ? raw.rft : calculateRFT(l, p);
  const rawUnit = raw.rateUnit;
  const rateUnit: 'CFT' | 'SQFT' | 'PCS' | 'RFT' = isRftBilled
    ? 'RFT'
    : isCftRftOnly
      ? 'CFT'
      : rawUnit || (isSqftBilled ? 'SQFT' : 'CFT');
  const rate =
    typeof raw.rate === 'number' && raw.rate > 0
      ? raw.rate
      : isRftBilled && typeof raw.rate === 'number'
        ? raw.rate
        : undefined;
  const mult = rateUnit === 'RFT' ? rft : rateUnit === 'SQFT' ? sqft : rateUnit === 'PCS' ? p : cft;
  const amount =
    typeof raw.amount === 'number' && raw.amount > 0
      ? raw.amount
      : rate && rate > 0
        ? Math.round(mult * rate * 100) / 100
        : undefined;

  return {
    ...raw,
    id: raw.id || generateId(),
    serialNumber: raw.serialNumber || idx + 1,
    itemCategory: raw.itemCategory || 'timber',
    teakGrade: raw.teakGrade ? (normalizeTeakGrade(raw.teakGrade) as MeasurementItem['teakGrade']) : undefined,
    cft,
    sqft,
    rft,
    rate,
    rateUnit,
    amount,
    woodType: resolvedWood,
    remarks: raw.remarks || ''
  };
}

export function computeSheetSummaryGrandTotal(source: {
  sheetMode?: string;
  finalGrandTotal?: number;
  proformaExportData?: Record<string, any>;
  backupItems?: MeasurementItem[];
  items?: MeasurementItem[];
  roundLogItems?: any[];
  logType?: string;
  additionalCharges?: any;
  gstPercent?: number;
  customGstTaxableAmount?: number;
  discount?: any;
}): number | undefined {
  if (source.sheetMode === 'measurement') {
    return undefined;
  }
  if (typeof source.finalGrandTotal === 'number' && source.finalGrandTotal > 0) {
    return source.finalGrandTotal;
  }
  if (
    typeof source.proformaExportData?.finalGrandTotal === 'number' &&
    source.proformaExportData.finalGrandTotal > 0
  ) {
    return source.proformaExportData.finalGrandTotal;
  }
  const ac = source.additionalCharges;
  const acSum =
    (ac?.carpentry || 0) +
    (ac?.sawing || 0) +
    (ac?.transportation || 0) +
    (ac?.planing || 0) +
    (ac?.other || 0);
  let woodAmt = 0;
  const effectiveRoundLogs =
    Array.isArray(source.roundLogItems) && source.roundLogItems.length > 0
      ? source.roundLogItems
      : Array.isArray(source.proformaExportData?.roundLogItems) &&
          source.proformaExportData.roundLogItems.length > 0
        ? source.proformaExportData.roundLogItems
        : [];
  if (source.logType === 'round' && effectiveRoundLogs.length > 0) {
    woodAmt = effectiveRoundLogs.reduce((acc, it) => acc + (Number(it.amount) || 0), 0);
  } else {
    const rawItems = source.backupItems || source.items || [];
    if (rawItems.length > 0) {
      woodAmt = rawItems.reduce((acc, it) => {
        if (typeof it.amount === 'number' && it.amount > 0) return acc + it.amount;
        const rate = typeof it.rate === 'number' ? it.rate : 0;
        const mult = isTimberRftBilled(it)
          ? typeof it.rft === 'number' && it.rft > 0
            ? it.rft
            : calculateRFT(it.lengthFeet, it.pieces)
          : isTimberSqftBilled(it)
            ? it.sqft || 0
            : it.cft || 0;
        return acc + Math.round(mult * rate * 100) / 100;
      }, 0);
    }
  }
  const sub = woodAmt + acSum;
  if (sub <= 0) return undefined;
  const gstBase =
    source.customGstTaxableAmount !== undefined
      ? Math.max(0, source.customGstTaxableAmount)
      : sub;
  const gstAmt = source.gstPercent
    ? Math.round(gstBase * (source.gstPercent / 100) * 100) / 100
    : 0;
  const discAmt = source.discount?.amount || 0;
  return Math.max(0, Math.round((sub + gstAmt - discAmt) * 100) / 100);
}

/**
 * Normalizes and recalculates all items and totals on a sheet before persisting
 */
export function sanitizeAndComputeSheet(
  sheet: Partial<MeasurementSheet>,
  userId: string
): MeasurementSheet {
  const isMeasurementOnly = sheet.sheetMode === 'measurement';
  const items: MeasurementItem[] = (sheet.items || []).map((item, index) => {
    const itDesc = (item.remarks || '').toUpperCase();
    const itWood = (item.woodType || '').toUpperCase();
    const isPlywood =
      (item.itemCategory === 'plywood' || itWood.includes('PLYWOOD') || itDesc.includes('PLYWOOD')) &&
      item.itemCategory !== 'timber';
    const isReady =
      (item.itemCategory === 'ready_board' || itWood.includes('READY') || itDesc.includes('READY')) &&
      item.itemCategory !== 'timber';
    const isSheet = isPlywood || isReady;

    if (isSheet) {
      const p =
        typeof item.pieces === 'number' ? item.pieces : parseFloat(String(item.pieces)) || 0;
      const r = isMeasurementOnly
        ? 0
        : typeof item.rate === 'number'
          ? item.rate
          : typeof item.rate === 'string' && item.rate !== ''
            ? parseFloat(item.rate)
            : 0;
      const sheetW = resolveSheetWidth(isPlywood, item.widthInches, item.boardSize);
      const rateUnit = resolveSheetRateUnit(item.rateUnit);
      const sheetCalc = calculateSheetAmount(isPlywood, p, r, rateUnit, sheetW, item.boardSize);
      let resolvedWoodType = item.woodType || '';
      if (isPlywood) {
        resolvedWoodType = resolvedWoodType.includes('34') ? 'Plywood(34kg)' : 'Plywood(30kg)';
      } else if (isReady) {
        resolvedWoodType = resolvedWoodType.includes('34')
          ? 'ReadyBoard(34kg)'
          : 'ReadyBoard(30kg)';
      }
      return {
        id: item.id || generateId(),
        serialNumber: index + 1,
        itemCategory: isPlywood ? 'plywood' : 'ready_board',
        brand: item.brand || (isPlywood ? 'Red Tag' : 'Mine Gold'),
        boardSize:
          item.boardSize ||
          (isReady
            ? typeof item.widthInches === 'number'
              ? `8 × ${item.widthInches}`
              : '8 × 12'
            : undefined),
        teakGrade: item.teakGrade
          ? (normalizeTeakGrade(item.teakGrade) as MeasurementItem['teakGrade'])
          : undefined,
        lengthFeet: 8,
        widthInches: sheetW,
        thicknessInches: 0,
        pieces: p,
        cft: 0,
        sqft: sheetCalc.sqft,
        rate: r,
        rateUnit: sheetCalc.rateUnit,
        amount: sheetCalc.amount,
        woodType: resolvedWoodType,
        remarks: item.remarks || ''
      };
    }

    const l = typeof item.lengthFeet === 'number' ? item.lengthFeet : '';
    const w = typeof item.widthInches === 'number' ? item.widthInches : '';
    const t = typeof item.thicknessInches === 'number' ? item.thicknessInches : '';
    const p = typeof item.pieces === 'number' ? item.pieces : '';

    const calc = calculateRow(l, w, t, p);
    const rft = calculateRFT(l, p);

    const isCftRftOnly = isCftRftOnlyWood(item.woodType);
    const isRftBilled = isTimberRftBilled(item);
    const isSqftBilled = isTimberSqftBilled(item);
    const rateUnit: 'CFT' | 'SQFT' | 'PCS' | 'RFT' = isRftBilled
      ? 'RFT'
      : isCftRftOnly
        ? 'CFT'
        : isSqftBilled
          ? 'SQFT'
          : item.rateUnit === 'CFT' || item.rateUnit === 'SQFT'
            ? item.rateUnit
            : 'CFT';
    const r =
      typeof item.rate === 'number'
        ? item.rate
        : typeof item.rate === 'string' && item.rate !== ''
          ? parseFloat(item.rate)
          : '';
    const defaultRowRate = isRftBilled ? 0 : isSqftBilled ? 120 : 1200;
    const rateNum = isMeasurementOnly
      ? 0
      : typeof r === 'number' && !isNaN(r) && r > 0
        ? r
        : defaultRowRate;
    const multiplier = isRftBilled ? rft : isSqftBilled ? calc.sqft : calc.cft;
    const amount = isMeasurementOnly
      ? 0
      : typeof item.amount === 'number' && item.amount > 0
        ? item.amount
        : Math.round(multiplier * rateNum * 100) / 100;

    const isExplicitSheetWood = itWood.includes('PLYWOOD') || itWood.includes('READY');
    const resolvedCategory: 'timber' | 'plywood' | 'ready_board' = isExplicitSheetWood
      ? item.itemCategory === 'plywood' || item.itemCategory === 'ready_board'
        ? item.itemCategory
        : 'timber'
      : 'timber';

    return {
      id: item.id || generateId(),
      serialNumber: index + 1,
      itemCategory: resolvedCategory,
      brand: isExplicitSheetWood ? item.brand : undefined,
      boardSize: isExplicitSheetWood ? item.boardSize : undefined,
      teakGrade: item.teakGrade
        ? (normalizeTeakGrade(item.teakGrade) as MeasurementItem['teakGrade'])
        : undefined,
      lengthFeet: l,
      widthInches: w,
      thicknessInches: t,
      pieces: p,
      cft: calc.cft,
      sqft: isCftRftOnly ? 0 : calc.sqft,
      rft,
      rate: rateNum,
      rateUnit,
      amount,
      woodType: item.woodType || '',
      remarks: item.remarks || ''
    };
  });

  const totals = calculateTotals(items, undefined, isMeasurementOnly ? 0 : 1200, isMeasurementOnly);
  const now = new Date().toISOString();
  const baseRoundLogItems = Array.isArray(sheet.roundLogItems)
    ? sheet.roundLogItems
    : Array.isArray(sheet.proformaExportData?.roundLogItems)
      ? sheet.proformaExportData.roundLogItems
      : undefined;
  const sanitizedRoundLogItems = isMeasurementOnly && Array.isArray(baseRoundLogItems)
    ? baseRoundLogItems.map((it) => ({ ...it, rate: 0, amount: 0 }))
    : baseRoundLogItems;

  return {
    id: sheet.id || generateId(),
    userId,
    sheetName: normalizeDefaultSheetName(sheet.sheetName) || 'Untitled Measurement Sheet',
    sheetMode: isMeasurementOnly ? 'measurement' : undefined,
    voucherType: sheet.voucherType || 'sales',
    customerType: sheet.customerType || 'b2c',
    customerName: sheet.customerName?.trim() || '',
    customerPhone: sheet.customerPhone?.trim() || '',
    customerAddress: sheet.customerAddress?.trim() || '',
    customerGstin: sheet.customerGstin?.trim() || '',
    customerState: sheet.customerState?.trim() || '',
    customerStateCode: sheet.customerStateCode?.trim() || '',
    destination: sheet.destination?.trim() || '',
    consigneeName: sheet.consigneeName?.trim() || '',
    consigneePhone: sheet.consigneePhone?.trim() || '',
    consigneeAddress: sheet.consigneeAddress?.trim() || '',
    consigneeGstin: sheet.consigneeGstin?.trim() || '',
    consigneeDistrict: sheet.consigneeDistrict?.trim() || '',
    consigneeState: sheet.consigneeState?.trim() || '',
    consigneeStateCode: sheet.consigneeStateCode?.trim() || '',
    motorVehicleNo: sheet.motorVehicleNo?.trim() || '',
    gstNumber: sheet.gstNumber?.trim() || '',
    billOfEntryNo: sheet.billOfEntryNo?.trim() || '',
    boeDate: sheet.boeDate?.trim() || '',
    containerNo: sheet.containerNo?.trim() || '',
    termsOfDelivery: sheet.termsOfDelivery?.trim() || '',
    paymentTerms: sheet.paymentTerms?.trim() || '',
    buyerOrderNo: sheet.buyerOrderNo?.trim() || '',
    buyerOrderDate: sheet.buyerOrderDate?.trim() || '',
    projectName: sheet.projectName?.trim() || '',
    referenceNumber: sheet.referenceNumber?.trim() || `REF-${Date.now().toString().slice(-6)}`,
    measurementDate: sheet.measurementDate || new Date().toISOString().split('T')[0],
    notes: sheet.notes || '',
    logType: sheet.logType === 'round' ? 'round' : 'cut',
    roundLogOutputUnit:
      sheet.roundLogOutputUnit === 'CBM'
        ? 'CBM'
        : sheet.roundLogOutputUnit === 'CFT'
          ? 'CFT'
          : undefined,
    roundLogInputUnit: typeof sheet.roundLogInputUnit === 'string' ? sheet.roundLogInputUnit : undefined,
    roundLogItems: sanitizedRoundLogItems,
    roundLogSlabRates: isMeasurementOnly
      ? undefined
      : (sheet.roundLogSlabRates ?? sheet.proformaExportData?.roundLogSlabRates),
    items,
    additionalCharges: isMeasurementOnly ? undefined : sheet.additionalCharges,
    discount: isMeasurementOnly ? undefined : sheet.discount,
    customGstTaxableAmount: isMeasurementOnly ? 0 : sheet.customGstTaxableAmount,
    gstPercent: isMeasurementOnly ? 0 : sheet.gstPercent,
    isConfirmed: isMeasurementOnly ? false : Boolean(sheet.isConfirmed),
    finalGrandTotal: isMeasurementOnly ? undefined : sheet.finalGrandTotal,
    advanceAmount: isMeasurementOnly ? undefined : (() => {
      const parsedAdv =
        typeof sheet.advanceAmount === 'number'
          ? sheet.advanceAmount
          : typeof sheet.advanceAmount === 'string' && sheet.advanceAmount !== ''
            ? parseFloat(sheet.advanceAmount)
            : 0;
      return !isNaN(parsedAdv) && parsedAdv > 0 ? Math.round(parsedAdv * 100) / 100 : undefined;
    })(),
    paidAmount: isMeasurementOnly ? undefined : (() => {
      if (
        sheet.paidAmount === undefined ||
        sheet.paidAmount === null ||
        (sheet.paidAmount as unknown) === ''
      ) {
        return undefined;
      }
      const parsedPaid =
        typeof sheet.paidAmount === 'number'
          ? sheet.paidAmount
          : parseFloat(String(sheet.paidAmount));
      return !isNaN(parsedPaid) && parsedPaid >= 0
        ? Math.round(parsedPaid * 100) / 100
        : undefined;
    })(),
    paymentMode: isMeasurementOnly ? undefined : sanitizePaymentMode(sheet.paymentMode),
    paymentMethod: isMeasurementOnly ? undefined : sanitizePaymentMethod(sheet.paymentMethod),
    paymentSplit: isMeasurementOnly ? undefined : sanitizePaymentSplit(sheet.paymentSplit),
    paymentUpdatedAt: sheet.paymentUpdatedAt?.trim() || undefined,
    paymentNote: sheet.paymentNote?.trim() || undefined,
    dispatchStatus: isMeasurementOnly ? undefined : sanitizeDispatchStatus(sheet.dispatchStatus),
    expectedDispatchDate: isMeasurementOnly ? undefined : (sheet.expectedDispatchDate?.trim() || undefined),
    dispatchedAt: isMeasurementOnly ? undefined : (sheet.dispatchedAt?.trim() || undefined),
    proformaExportData: sheet.proformaExportData,
    attachedFiles: sanitizeAttachedFiles(sheet.attachedFiles),
    pageOrder: sanitizePageOrder(sheet.pageOrder),
    isImported: Boolean(sheet.isImported),
    transportPermitLetter: sanitizeTransportPermitLetter(sheet.transportPermitLetter),
    subInvoiceSplit: sanitizeSubInvoiceSplit(sheet.subInvoiceSplit),
    createdByName: sheet.createdByName?.trim() || '',
    invoiceStartedAt: sheet.invoiceStartedAt?.trim() || sheet.createdAt || now,
    syncOrigin: sheet.syncOrigin === 'crm' ? 'crm' : sheet.syncOrigin === 'calcy' ? 'calcy' : undefined,
    syncUpdatedAt: sheet.syncUpdatedAt || now,
    totalEntries:
      sheet.logType === 'round' && sheet.roundLogItems
        ? sheet.roundLogItems.length
        : totals.totalEntries,
    totalPieces:
      sheet.logType === 'round' && sheet.roundLogItems
        ? sheet.roundLogItems.reduce((acc, it) => acc + (Number(it.pieces) || 0), 0)
        : totals.totalPieces,
    totalCft:
      sheet.logType === 'round' && sheet.roundLogItems
        ? sheet.roundLogOutputUnit === 'CFT'
          ? sheet.roundLogItems.reduce((acc, it) => acc + (Number(it.volume) || 0), 0)
          : sheet.roundLogItems.reduce((acc, it) => acc + (Number(it.volume) || 0), 0) * 35.3147
        : totals.totalCft,
    totalSqft: totals.totalSqft,
    createdAt: sheet.createdAt || now,
    updatedAt: now
  };
}

export function parseSheetNotesMeta(rawNotes?: string | null): {
  meta: Record<string, any> | null;
  cleanNotes: string;
} {
  const raw = rawNotes || '';
  if (!raw.startsWith(TIMBER_META_PREFIX)) {
    return { meta: null, cleanNotes: raw };
  }
  try {
    const parsed = JSON.parse(raw.slice(TIMBER_META_PREFIX.length)) as Record<string, any>;
    return {
      meta: parsed && typeof parsed === 'object' ? parsed : null,
      cleanNotes: typeof parsed?.rawNotes === 'string' ? parsed.rawNotes : ''
    };
  } catch {
    return { meta: null, cleanNotes: '' };
  }
}

export function buildSheetMetaPayload(sheet: MeasurementSheet): Record<string, any> {
  return {
    sheetMode: sheet.sheetMode === 'measurement' ? 'measurement' : undefined,
    voucherType: sheet.voucherType || 'sales',
    customerType: sheet.customerType,
    customerPhone: sheet.customerPhone,
    customerAddress: sheet.customerAddress,
    customerGstin: sheet.customerGstin,
    customerState: sheet.customerState,
    customerStateCode: sheet.customerStateCode,
    destination: sheet.destination,
    consigneeName: sheet.consigneeName,
    consigneePhone: sheet.consigneePhone,
    consigneeAddress: sheet.consigneeAddress,
    consigneeGstin: sheet.consigneeGstin,
    consigneeDistrict: sheet.consigneeDistrict,
    consigneeState: sheet.consigneeState,
    consigneeStateCode: sheet.consigneeStateCode,
    motorVehicleNo: sheet.motorVehicleNo,
    gstNumber: sheet.gstNumber,
    billOfEntryNo: sheet.billOfEntryNo,
    boeDate: sheet.boeDate,
    containerNo: sheet.containerNo,
    termsOfDelivery: sheet.termsOfDelivery,
    paymentTerms: sheet.paymentTerms,
    buyerOrderNo: sheet.buyerOrderNo,
    buyerOrderDate: sheet.buyerOrderDate,
    additionalCharges: sheet.additionalCharges,
    discount: sheet.discount,
    customGstTaxableAmount: sheet.customGstTaxableAmount,
    gstPercent: sheet.gstPercent,
    isConfirmed: Boolean(sheet.isConfirmed),
    finalGrandTotal: sheet.finalGrandTotal,
    advanceAmount: sheet.advanceAmount,
    paidAmount: sheet.paidAmount,
    paymentMode: sheet.paymentMode,
    paymentMethod: sheet.paymentMethod,
    paymentSplit: sheet.paymentSplit,
    paymentUpdatedAt: sheet.paymentUpdatedAt,
    paymentNote: sheet.paymentNote,
    dispatchStatus: sheet.dispatchStatus,
    expectedDispatchDate: sheet.expectedDispatchDate,
    dispatchedAt: sheet.dispatchedAt,
    attachedFiles: sheet.attachedFiles,
    pageOrder: sheet.pageOrder,
    isImported: Boolean(sheet.isImported),
    transportPermitLetter: sheet.transportPermitLetter,
    subInvoiceSplit: sheet.subInvoiceSplit,
    createdByName: sheet.createdByName,
    invoiceStartedAt: sheet.invoiceStartedAt,
    logType: sheet.logType,
    roundLogOutputUnit: sheet.roundLogOutputUnit,
    roundLogInputUnit: sheet.roundLogInputUnit,
    roundLogItems: sheet.roundLogItems,
    roundLogSlabRates: sheet.roundLogSlabRates,
    proformaExportData: sheet.proformaExportData,
    syncOrigin: sheet.syncOrigin,
    syncUpdatedAt: sheet.syncUpdatedAt,
    rawNotes: sheet.notes || '',
    backupItems: sheet.items
  };
}

export function encodeSheetNotesMeta(sheet: MeasurementSheet): string {
  return `${TIMBER_META_PREFIX}${safeJsonStringify(buildSheetMetaPayload(sheet))}`;
}

export function buildMeasurementSheetUpsertRow(
  sheet: MeasurementSheet,
  dbUserId: string | null
): Record<string, any> {
  return {
    id: sheet.id,
    user_id: dbUserId,
    sheet_name: sheet.sheetName,
    customer_name: sheet.customerName,
    project_name: sheet.projectName,
    reference_number: sheet.referenceNumber,
    measurement_date: sheet.measurementDate,
    notes: encodeSheetNotesMeta(sheet),
    total_entries: sheet.totalEntries,
    total_pieces: sheet.totalPieces,
    total_cft: sheet.totalCft,
    total_sqft: sheet.totalSqft,
    updated_at: sheet.updatedAt
  };
}

export function buildMeasurementItemInsertRows(
  sheet: MeasurementSheet,
  dbUserId: string | null
): Record<string, any>[] {
  if (!Array.isArray(sheet.items) || sheet.items.length === 0) {
    return [];
  }
  return sheet.items
    .filter(
      (it) =>
        it.itemCategory !== 'plywood' &&
        it.itemCategory !== 'ready_board' &&
        typeof it.lengthFeet === 'number' &&
        it.lengthFeet > 0 &&
        typeof it.widthInches === 'number' &&
        it.widthInches > 0 &&
        typeof it.thicknessInches === 'number' &&
        it.thicknessInches > 0 &&
        typeof it.pieces === 'number' &&
        it.pieces > 0
    )
    .map((it, idx) => ({
      id: it.id && UUID_REGEX.test(it.id) ? it.id : generateId(),
      sheet_id: sheet.id,
      user_id: dbUserId,
      serial_number:
        typeof it.serialNumber === 'number' && it.serialNumber > 0 ? it.serialNumber : idx + 1,
      length_feet: it.lengthFeet,
      width_inches: it.widthInches,
      thickness_inches: it.thicknessInches,
      number_of_pieces: it.pieces,
      cft: typeof it.cft === 'number' && Number.isFinite(it.cft) ? it.cft : 0,
      sqft: typeof it.sqft === 'number' && Number.isFinite(it.sqft) ? it.sqft : 0,
      wood_type: it.woodType || '',
      remarks: it.remarks || ''
    }));
}

function hydrateItemsFromMetaOrRows(
  meta: Record<string, any> | null,
  itemsData: Record<string, any>[] | null | undefined,
  localSheet: MeasurementSheet | null | undefined,
  mode: 'summary' | 'detail'
): MeasurementItem[] {
  const hasBackupItems = Array.isArray(meta?.backupItems) && meta.backupItems.length > 0;
  if (hasBackupItems) {
    return (meta!.backupItems as MeasurementItem[]).map((it, idx) =>
      mode === 'detail' ? normalizeLoadedItem(it, idx) : it
    );
  }

  if (mode === 'summary') {
    return Array.isArray(meta?.backupItems)
      ? meta.backupItems
      : localSheet?.items || [];
  }

  const items: MeasurementItem[] = (itemsData || []).map((it) => ({
    id: it.id,
    serialNumber: it.serial_number,
    lengthFeet: Number(it.length_feet),
    widthInches: Number(it.width_inches),
    thicknessInches: Number(it.thickness_inches),
    pieces: Number(it.number_of_pieces),
    cft: Number(it.cft),
    sqft: Number(it.sqft),
    woodType: it.wood_type || '',
    remarks: it.remarks || ''
  }));

  const localMap = new Map<string, MeasurementItem>();
  if (localSheet?.items && Array.isArray(localSheet.items)) {
    localSheet.items.forEach((b: MeasurementItem, i: number) => {
      if (b.id) localMap.set(b.id, b);
      localMap.set(`sn_${b.serialNumber || i + 1}`, b);
    });
  }

  if (items.length > 0) {
    return items.map((it, idx) => {
      const localMatch =
        localMap.get(it.id) || localMap.get(`sn_${it.serialNumber || idx + 1}`);
      return normalizeLoadedItem(
        {
          ...localMatch,
          ...it,
          woodType: it.woodType || localMatch?.woodType || '',
          remarks: it.remarks || localMatch?.remarks || ''
        },
        idx
      );
    });
  }

  return localSheet?.items
    ? localSheet.items.map((it, idx) => normalizeLoadedItem(it, idx))
    : [];
}

/**
 * Unified mapper converting a Supabase `measurement_sheets` row (+ optional `measurement_items` & local cache)
 * into a hydrated `MeasurementSheet` domain object.
 */
export function hydrateMeasurementSheetFromRow(
  row: Record<string, any>,
  options?: {
    itemsData?: Record<string, any>[] | null;
    localCandidate?: MeasurementSheet | null;
    mode?: 'summary' | 'detail';
  }
): MeasurementSheet {
  const mode = options?.mode || 'summary';
  const localSheet = options?.localCandidate;
  const { meta, cleanNotes } = parseSheetNotesMeta(row.notes);

  const proformaExportData =
    meta?.proformaExportData && typeof meta.proformaExportData === 'object'
      ? meta.proformaExportData
      : mode === 'detail'
        ? localSheet?.proformaExportData
        : undefined;

  const isConfirmed =
    meta?.isConfirmed !== undefined
      ? Boolean(meta.isConfirmed)
      : mode === 'detail'
        ? localSheet?.isConfirmed ?? Boolean(row.is_confirmed)
        : Boolean(row.is_confirmed);

  const attachedFiles = sanitizeAttachedFiles(
    meta?.attachedFiles ?? (mode === 'detail' ? localSheet?.attachedFiles : undefined)
  );
  const pageOrder = sanitizePageOrder(
    meta?.pageOrder ?? (mode === 'detail' ? localSheet?.pageOrder : undefined)
  );
  const isImported =
    meta?.isImported !== undefined
      ? Boolean(meta.isImported)
      : Boolean(localSheet?.isImported);
  const transportPermitLetter = sanitizeTransportPermitLetter(
    meta && 'transportPermitLetter' in meta
      ? meta.transportPermitLetter
      : proformaExportData?.transportPermitLetter ?? localSheet?.transportPermitLetter
  );
  const subInvoiceSplit = sanitizeSubInvoiceSplit(
    meta && 'subInvoiceSplit' in meta ? meta.subInvoiceSplit : localSheet?.subInvoiceSplit
  );

  const motorVehicleNo =
    meta?.motorVehicleNo ||
    proformaExportData?.motorVehicleNo ||
    (mode === 'detail' ? localSheet?.motorVehicleNo || '' : '');
  const gstNumber =
    meta?.gstNumber ||
    proformaExportData?.gstNumber ||
    (mode === 'detail' ? localSheet?.gstNumber || '' : '');
  const billOfEntryNo =
    meta?.billOfEntryNo ||
    proformaExportData?.billOfEntryNo ||
    (mode === 'detail' ? localSheet?.billOfEntryNo || '' : '');
  const boeDate =
    meta?.boeDate ||
    proformaExportData?.boeDate ||
    (mode === 'detail' ? localSheet?.boeDate || '' : '');
  const containerNo =
    meta?.containerNo ||
    proformaExportData?.containerNo ||
    (mode === 'detail' ? localSheet?.containerNo || '' : '');

  const isMeasurementOnly =
    meta?.sheetMode === 'measurement' || localSheet?.sheetMode === 'measurement';
  const rawFinalItems = hydrateItemsFromMetaOrRows(meta, options?.itemsData, localSheet, mode);
  const finalItems = isMeasurementOnly
    ? rawFinalItems.map((it) => ({ ...it, rate: 0, amount: 0 }))
    : rawFinalItems;

  const computedGrandTotal = isMeasurementOnly
    ? undefined
    : meta
      ? computeSheetSummaryGrandTotal(meta)
      : localSheet?.finalGrandTotal;

  const resolvedTotalEntries =
    mode === 'detail'
      ? row.total_entries || finalItems.length
      : row.total_entries || 0;

  return {
    id: row.id,
    userId: row.user_id,
    sheetName: normalizeDefaultSheetName(row.sheet_name) || row.sheet_name,
    sheetMode: isMeasurementOnly ? 'measurement' : undefined,
    voucherType: meta?.voucherType || localSheet?.voucherType || 'sales',
    customerType: meta?.customerType || localSheet?.customerType || 'b2c',
    customerName: row.customer_name || (mode === 'detail' ? localSheet?.customerName || '' : ''),
    customerPhone: meta ? meta.customerPhone || '' : localSheet?.customerPhone || '',
    customerAddress: meta ? meta.customerAddress || '' : localSheet?.customerAddress || '',
    customerGstin: meta ? meta.customerGstin || '' : localSheet?.customerGstin || '',
    customerState: meta ? meta.customerState || 'Karnataka' : localSheet?.customerState || 'Karnataka',
    customerStateCode: meta ? meta.customerStateCode || '29' : localSheet?.customerStateCode || '29',
    destination: meta ? meta.destination || '' : localSheet?.destination || '',
    consigneeName: meta ? meta.consigneeName || '' : localSheet?.consigneeName || '',
    consigneePhone: meta ? meta.consigneePhone || '' : localSheet?.consigneePhone || '',
    consigneeAddress: meta ? meta.consigneeAddress || '' : localSheet?.consigneeAddress || '',
    consigneeGstin: meta ? meta.consigneeGstin || '' : localSheet?.consigneeGstin || '',
    consigneeDistrict: meta ? meta.consigneeDistrict || '' : localSheet?.consigneeDistrict || '',
    consigneeState: meta ? meta.consigneeState || '' : localSheet?.consigneeState || '',
    consigneeStateCode: meta ? meta.consigneeStateCode || '' : localSheet?.consigneeStateCode || '',
    motorVehicleNo,
    gstNumber,
    billOfEntryNo,
    boeDate,
    containerNo,
    termsOfDelivery: meta ? meta.termsOfDelivery || '' : localSheet?.termsOfDelivery || '',
    paymentTerms: meta ? meta.paymentTerms || '' : localSheet?.paymentTerms || '',
    buyerOrderNo: meta ? meta.buyerOrderNo || '' : localSheet?.buyerOrderNo || '',
    buyerOrderDate: meta ? meta.buyerOrderDate || '' : localSheet?.buyerOrderDate || '',
    projectName: row.project_name || (mode === 'detail' ? localSheet?.projectName || '' : ''),
    referenceNumber: row.reference_number || (mode === 'detail' ? localSheet?.referenceNumber || '' : ''),
    measurementDate: row.measurement_date,
    notes: cleanNotes,
    logType: (meta?.logType === 'round' || localSheet?.logType === 'round'
      ? 'round'
      : 'cut') as MeasurementSheet['logType'],
    roundLogOutputUnit: meta?.roundLogOutputUnit || localSheet?.roundLogOutputUnit,
    roundLogInputUnit: meta?.roundLogInputUnit || localSheet?.roundLogInputUnit,
    roundLogItems:
      Array.isArray(meta?.roundLogItems) && meta.roundLogItems.length > 0
        ? meta.roundLogItems
        : Array.isArray(proformaExportData?.roundLogItems) && proformaExportData.roundLogItems.length > 0
          ? proformaExportData.roundLogItems
          : Array.isArray(meta?.roundLogItems)
            ? meta.roundLogItems
            : localSheet?.roundLogItems,
    roundLogSlabRates:
      meta?.roundLogSlabRates &&
      typeof meta.roundLogSlabRates === 'object' &&
      Object.keys(meta.roundLogSlabRates).length > 0
        ? meta.roundLogSlabRates
        : proformaExportData?.roundLogSlabRates &&
            typeof proformaExportData.roundLogSlabRates === 'object' &&
            Object.keys(proformaExportData.roundLogSlabRates).length > 0
          ? proformaExportData.roundLogSlabRates
          : meta?.roundLogSlabRates || localSheet?.roundLogSlabRates,
    items: finalItems,
    additionalCharges: meta?.additionalCharges ?? proformaExportData?.additionalCharges ?? localSheet?.additionalCharges,
    discount: meta?.discount ?? proformaExportData?.discount ?? localSheet?.discount,
    customGstTaxableAmount:
      meta?.customGstTaxableAmount !== undefined
        ? meta.customGstTaxableAmount
        : localSheet?.customGstTaxableAmount,
    gstPercent: meta?.gstPercent !== undefined ? meta.gstPercent : localSheet?.gstPercent,
    isConfirmed,
    finalGrandTotal: computedGrandTotal,
    advanceAmount:
      meta?.advanceAmount !== undefined ? meta.advanceAmount : localSheet?.advanceAmount,
    paidAmount: meta?.paidAmount !== undefined ? meta.paidAmount : localSheet?.paidAmount,
    paymentMode: sanitizePaymentMode(meta?.paymentMode ?? localSheet?.paymentMode),
    paymentMethod: sanitizePaymentMethod(meta?.paymentMethod ?? localSheet?.paymentMethod),
    paymentSplit: sanitizePaymentSplit(meta?.paymentSplit ?? localSheet?.paymentSplit),
    paymentUpdatedAt: meta?.paymentUpdatedAt || localSheet?.paymentUpdatedAt,
    paymentNote: meta?.paymentNote || localSheet?.paymentNote,
    dispatchStatus: sanitizeDispatchStatus(meta?.dispatchStatus ?? localSheet?.dispatchStatus),
    expectedDispatchDate: meta?.expectedDispatchDate || localSheet?.expectedDispatchDate,
    dispatchedAt: meta?.dispatchedAt || localSheet?.dispatchedAt,
    proformaExportData,
    attachedFiles,
    pageOrder,
    isImported,
    transportPermitLetter,
    subInvoiceSplit,
    createdByName: meta ? meta.createdByName || '' : localSheet?.createdByName || '',
    invoiceStartedAt: meta?.invoiceStartedAt || localSheet?.invoiceStartedAt || row.created_at,
    syncOrigin: meta?.syncOrigin === 'crm' ? 'crm' : meta?.syncOrigin === 'calcy' ? 'calcy' : localSheet?.syncOrigin,
    syncUpdatedAt: meta?.syncUpdatedAt || localSheet?.syncUpdatedAt || row.updated_at,
    totalEntries: resolvedTotalEntries,
    totalPieces: Number(row.total_pieces) || (mode === 'detail' ? localSheet?.totalPieces || 0 : 0),
    totalCft: Number(row.total_cft) || (mode === 'detail' ? localSheet?.totalCft || 0 : 0),
    totalSqft: Number(row.total_sqft) || (mode === 'detail' ? localSheet?.totalSqft || 0 : 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}
