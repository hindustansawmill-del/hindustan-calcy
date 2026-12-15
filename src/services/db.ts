import { getSupabase, getSupabaseCredentials } from '../lib/supabase';
import type { MeasurementItem, MeasurementSheet, MeasurementSheetAttachment } from '../types';
import { calculateRFT, calculateRow, calculateSheetAmount, calculateTotals, isCftRftOnlyWood, isTimberRftBilled, isTimberSqftBilled, normalizeTeakGrade, resolveSheetRateUnit, resolveSheetWidth } from '../utils/calculator';

const LOCAL_SHEETS_KEY = 'timberpro_local_sheets';
const ACTIVE_DRAFT_KEY = 'timberpro_active_draft';
const PENDING_SYNC_KEY = 'timberpro_pending_sync_ids';
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Serialize cloud save operations per sheet ID so auto-save/proforma edits never race DELETE+INSERT
const sheetSaveQueues = new Map<string, Promise<unknown>>();

function enqueueSheetSave<T>(sheetId: string, task: () => Promise<T>): Promise<T> {
  const prev = sheetSaveQueues.get(sheetId) || Promise.resolve();
  const next = prev.then(task, task);
  const tracked = next.then(
    () => {
      if (sheetSaveQueues.get(sheetId) === tracked) {
        sheetSaveQueues.delete(sheetId);
      }
    },
    () => {
      if (sheetSaveQueues.get(sheetId) === tracked) {
        sheetSaveQueues.delete(sheetId);
      }
    }
  );
  sheetSaveQueues.set(sheetId, tracked);
  return next;
}

export async function flushPendingSheetSaves(): Promise<void> {
  while (sheetSaveQueues.size > 0) {
    await Promise.allSettled(Array.from(sheetSaveQueues.values()));
  }
}

function getPendingSyncSet(): Set<string> {
  try {
    const raw = localStorage.getItem(PENDING_SYNC_KEY);
    return raw ? new Set<string>(JSON.parse(raw)) : new Set<string>();
  } catch {
    return new Set<string>();
  }
}

function setPendingSync(sheetId: string, pending: boolean): void {
  try {
    const set = getPendingSyncSet();
    if (pending) {
      set.add(sheetId);
    } else {
      set.delete(sheetId);
    }
    localStorage.setItem(PENDING_SYNC_KEY, JSON.stringify(Array.from(set)));
  } catch {
    // Ignore storage quota errors on pending-sync metadata
  }
}

function normalizeLoadedItem(raw: MeasurementItem, idx: number): MeasurementItem {
  const resolvedWood = raw.woodType || '';
  const itWood = resolvedWood.toUpperCase();
  const itDesc = (raw.remarks || '').toUpperCase();
  const isPlywood = (raw.itemCategory === 'plywood' || itWood.includes('PLYWOOD') || itDesc.includes('PLYWOOD')) && raw.itemCategory !== 'timber';
  const isReady = (raw.itemCategory === 'ready_board' || itWood.includes('READY') || itDesc.includes('READY')) && raw.itemCategory !== 'timber';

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
  const sqft = isCftRftOnly ? 0 : (typeof raw.sqft === 'number' && raw.sqft > 0 ? raw.sqft : calc.sqft);
  const rft = typeof raw.rft === 'number' && raw.rft > 0 ? raw.rft : calculateRFT(l, p);
  const rawUnit = raw.rateUnit;
  const rateUnit: 'CFT' | 'SQFT' | 'PCS' | 'RFT' = isRftBilled
    ? 'RFT'
    : isCftRftOnly
      ? 'CFT'
      : (rawUnit || (isSqftBilled ? 'SQFT' : 'CFT'));
  const rate = typeof raw.rate === 'number' && raw.rate > 0
    ? raw.rate
    : (isRftBilled && typeof raw.rate === 'number' ? raw.rate : undefined);
  const mult = rateUnit === 'RFT' ? rft : rateUnit === 'SQFT' ? sqft : rateUnit === 'PCS' ? p : cft;
  const amount = typeof raw.amount === 'number' && raw.amount > 0
    ? raw.amount
    : (rate && rate > 0 ? Math.round(mult * rate * 100) / 100 : undefined);

  return {
    ...raw,
    id: raw.id || generateId(),
    serialNumber: raw.serialNumber || idx + 1,
    itemCategory: raw.itemCategory || 'timber',
    teakGrade: raw.teakGrade ? (normalizeTeakGrade(raw.teakGrade) as any) : undefined,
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

/** Serializes data safely, stripping accidental DOM/React internal refs or circular links. */
function safeJsonStringify(value: unknown): string {
  const seen = new WeakSet<object>();
  return JSON.stringify(value, (key, val) => {
    if (key.startsWith('__react')) return undefined;
    if (typeof val === 'object' && val !== null) {
      if (typeof Node !== 'undefined' && val instanceof Node) return undefined;
      if (typeof Event !== 'undefined' && val instanceof Event) return undefined;
      if (typeof Window !== 'undefined' && val === window) return undefined;
      if (seen.has(val)) return undefined;
      seen.add(val);
    }
    return val;
  });
}

// Helper to generate valid RFC 4122 v4 UUIDs (safe even in non-HTTPS contexts)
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

function sanitizeAttachedFiles(raw: unknown): MeasurementSheetAttachment[] | undefined {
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

function sanitizePageOrder(raw: unknown): string[] | undefined {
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

export function normalizeDefaultSheetName(name?: string): string {
  const trimmed = (name || '').trim();
  if (/^daily\s+timber\s+tally\s+sheet$/i.test(trimmed)) {
    return 'K Timber Tally Sheet';
  }
  return trimmed;
}

/**
 * Normalizes and recalculates all items and totals on a sheet before persisting
 */
export function sanitizeAndComputeSheet(
  sheet: Partial<MeasurementSheet>,
  userId: string
): MeasurementSheet {
  const items: MeasurementItem[] = (sheet.items || []).map((item, index) => {
    const itDesc = (item.remarks || '').toUpperCase();
    const itWood = (item.woodType || '').toUpperCase();
    const isPlywood = (item.itemCategory === 'plywood' || itWood.includes('PLYWOOD') || itDesc.includes('PLYWOOD')) && item.itemCategory !== 'timber';
    const isReady = (item.itemCategory === 'ready_board' || itWood.includes('READY') || itDesc.includes('READY')) && item.itemCategory !== 'timber';
    const isSheet = isPlywood || isReady;

    if (isSheet) {
      const p = typeof item.pieces === 'number' ? item.pieces : (parseFloat(String(item.pieces)) || 0);
      const r = typeof item.rate === 'number' ? item.rate : (typeof item.rate === 'string' && item.rate !== '' ? parseFloat(item.rate) : 0);
      const sheetW = resolveSheetWidth(isPlywood, item.widthInches, item.boardSize);
      const rateUnit = resolveSheetRateUnit(item.rateUnit);
      const sheetCalc = calculateSheetAmount(isPlywood, p, r, rateUnit, sheetW, item.boardSize);
      let resolvedWoodType = item.woodType || '';
      if (isPlywood) {
        resolvedWoodType = resolvedWoodType.includes('34') ? 'Plywoods(34kg)' : 'Plywoods(30kg)';
      } else if (isReady) {
        resolvedWoodType = resolvedWoodType.includes('34') ? 'ReadyBoards(34kg)' : 'ReadyBoards(30kg)';
      }
      return {
        id: item.id || generateId(),
        serialNumber: index + 1,
        itemCategory: isPlywood ? 'plywood' : 'ready_board',
        brand: item.brand || (isPlywood ? 'Red Tag' : 'Mine Gold'),
        boardSize: item.boardSize || (isReady ? (typeof item.widthInches === 'number' ? `8 × ${item.widthInches}` : '8 × 12') : undefined),
        teakGrade: item.teakGrade ? (normalizeTeakGrade(item.teakGrade) as any) : undefined,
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
        : (isSqftBilled ? 'SQFT' : (item.rateUnit === 'CFT' || item.rateUnit === 'SQFT' ? item.rateUnit : 'CFT'));
    const r = typeof item.rate === 'number' ? item.rate : (typeof item.rate === 'string' && item.rate !== '' ? parseFloat(item.rate) : '');
    const defaultRowRate = isRftBilled ? 0 : (isSqftBilled ? 120 : 1200);
    const rateNum = typeof r === 'number' && !isNaN(r) && r > 0 ? r : defaultRowRate;
    const multiplier = isRftBilled ? rft : (isSqftBilled ? calc.sqft : calc.cft);
    const amount = typeof item.amount === 'number' && item.amount > 0 ? item.amount : Math.round(multiplier * rateNum * 100) / 100;

    const isExplicitSheetWood = itWood.includes('PLYWOOD') || itWood.includes('READY');
    const resolvedCategory: 'timber' | 'plywood' | 'ready_board' = isExplicitSheetWood
      ? (item.itemCategory === 'plywood' || item.itemCategory === 'ready_board' ? item.itemCategory : 'timber')
      : 'timber';

    return {
      id: item.id || generateId(),
      serialNumber: index + 1,
      itemCategory: resolvedCategory,
      brand: isExplicitSheetWood ? item.brand : undefined,
      boardSize: isExplicitSheetWood ? item.boardSize : undefined,
      teakGrade: item.teakGrade ? (normalizeTeakGrade(item.teakGrade) as any) : undefined,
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

  const totals = calculateTotals(items);
  const now = new Date().toISOString();

  return {
    id: sheet.id || generateId(),
    userId,
    sheetName: normalizeDefaultSheetName(sheet.sheetName) || 'Untitled Measurement Sheet',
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
    roundLogOutputUnit: sheet.roundLogOutputUnit === 'CBM' ? 'CBM' : (sheet.roundLogOutputUnit === 'CFT' ? 'CFT' : undefined),
    roundLogInputUnit: typeof sheet.roundLogInputUnit === 'string' ? sheet.roundLogInputUnit : undefined,
    roundLogItems: sheet.roundLogItems,
    roundLogSlabRates: sheet.roundLogSlabRates,
    items,
    additionalCharges: sheet.additionalCharges,
    discount: sheet.discount,
    customGstTaxableAmount: sheet.customGstTaxableAmount,
    gstPercent: sheet.gstPercent,
    isConfirmed: Boolean(sheet.isConfirmed),
    finalGrandTotal: sheet.finalGrandTotal,
    advanceAmount: (() => {
      const parsedAdv = typeof sheet.advanceAmount === 'number'
        ? sheet.advanceAmount
        : (typeof sheet.advanceAmount === 'string' && sheet.advanceAmount !== '' ? parseFloat(sheet.advanceAmount) : 0);
      return !isNaN(parsedAdv) && parsedAdv > 0 ? Math.round(parsedAdv * 100) / 100 : undefined;
    })(),
    paidAmount: (() => {
      if (sheet.paidAmount === undefined || sheet.paidAmount === null || (sheet.paidAmount as unknown) === '') {
        return undefined;
      }
      const parsedPaid = typeof sheet.paidAmount === 'number'
        ? sheet.paidAmount
        : parseFloat(String(sheet.paidAmount));
      return !isNaN(parsedPaid) && parsedPaid >= 0 ? Math.round(parsedPaid * 100) / 100 : undefined;
    })(),
    paymentUpdatedAt: sheet.paymentUpdatedAt?.trim() || undefined,
    paymentNote: sheet.paymentNote?.trim() || undefined,
    proformaExportData: sheet.proformaExportData,
    attachedFiles: sanitizeAttachedFiles(sheet.attachedFiles),
    pageOrder: sanitizePageOrder(sheet.pageOrder),
    createdByName: sheet.createdByName?.trim() || '',
    invoiceStartedAt: sheet.invoiceStartedAt?.trim() || sheet.createdAt || now,
    totalEntries: sheet.logType === 'round' && sheet.roundLogItems ? sheet.roundLogItems.length : totals.totalEntries,
    totalPieces: sheet.logType === 'round' && sheet.roundLogItems ? sheet.roundLogItems.reduce((acc, it) => acc + (Number(it.pieces) || 0), 0) : totals.totalPieces,
    totalCft: sheet.logType === 'round' && sheet.roundLogItems ? (sheet.roundLogOutputUnit === 'CFT' ? sheet.roundLogItems.reduce((acc, it) => acc + (Number(it.volume) || 0), 0) : sheet.roundLogItems.reduce((acc, it) => acc + (Number(it.volume) || 0), 0) * 35.3147) : totals.totalCft,
    totalSqft: totals.totalSqft,
    createdAt: sheet.createdAt || now,
    updatedAt: now
  };
}

function computeSheetSummaryGrandTotal(source: {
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
  if (typeof source.finalGrandTotal === 'number' && source.finalGrandTotal > 0) {
    return source.finalGrandTotal;
  }
  if (typeof source.proformaExportData?.finalGrandTotal === 'number' && source.proformaExportData.finalGrandTotal > 0) {
    return source.proformaExportData.finalGrandTotal;
  }
  const ac = source.additionalCharges;
  const acSum = ((ac?.carpentry || 0) + (ac?.sawing || 0)) + (ac?.transportation || 0) + (ac?.planing || 0) + (ac?.other || 0);
  let woodAmt = 0;
  if (source.logType === 'round' && Array.isArray(source.roundLogItems) && source.roundLogItems.length > 0) {
    woodAmt = source.roundLogItems.reduce((acc, it) => acc + (Number(it.amount) || 0), 0);
  } else {
    const rawItems = source.backupItems || source.items || [];
    if (rawItems.length > 0) {
      woodAmt = rawItems.reduce((acc, it) => {
        if (typeof it.amount === 'number' && it.amount > 0) return acc + it.amount;
        const rate = typeof it.rate === 'number' ? it.rate : 0;
        const mult = isTimberRftBilled(it)
          ? (typeof it.rft === 'number' && it.rft > 0 ? it.rft : calculateRFT(it.lengthFeet, it.pieces))
          : (isTimberSqftBilled(it) ? (it.sqft || 0) : (it.cft || 0));
        return acc + Math.round(mult * rate * 100) / 100;
      }, 0);
    }
  }
  const sub = woodAmt + acSum;
  if (sub <= 0) return undefined;
  const gstBase = source.customGstTaxableAmount !== undefined
    ? Math.max(0, source.customGstTaxableAmount)
    : sub;
  const gstAmt = source.gstPercent ? Math.round((gstBase * (source.gstPercent / 100)) * 100) / 100 : 0;
  const discAmt = source.discount?.amount || 0;
  return Math.max(0, Math.round((sub + gstAmt - discAmt) * 100) / 100);
}

/**
 * Local Storage database fallback implementation with raw-string parse cache
 */
let cachedLocalSheetsRaw: string | null = null;
let cachedLocalSheetsList: MeasurementSheet[] | null = null;

function setCachedLocalSheetsJson(json: string, parsed: MeasurementSheet[]): void {
  cachedLocalSheetsRaw = json;
  cachedLocalSheetsList = parsed;
}

const localDb = {
  getSheets(userId: string, role?: string): MeasurementSheet[] {
    try {
      const sheets = this.getAllRawSheets();
      const enriched = sheets.map((s) => {
        const computedTotal = computeSheetSummaryGrandTotal(s);
        return computedTotal !== undefined && computedTotal !== s.finalGrandTotal
          ? { ...s, finalGrandTotal: computedTotal }
          : s;
      });

      // Admin/manager can view all; normal user views only their own
      if (role === 'admin' || role === 'manager') {
        return enriched.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
      }
      return enriched
        .filter((s) => s.userId === userId)
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    } catch (e) {
      console.error('Error reading local sheets:', e);
      return [];
    }
  },

  getSheetById(sheetId: string, _userId?: string, _role?: string): MeasurementSheet | null {
    const raw = this.getAllRawSheets();
    const found = raw.find((s) => s.id === sheetId);
    if (found) return found;
    return null;
  },

  saveSheet(sheet: MeasurementSheet): void {
    try {
      const sheets = [...this.getAllRawSheets()];
      const existingIndex = sheets.findIndex((s) => s.id === sheet.id);
      if (existingIndex >= 0) {
        sheets[existingIndex] = sheet;
      } else {
        sheets.unshift(sheet);
      }

      try {
        const json = safeJsonStringify(sheets);
        localStorage.setItem(LOCAL_SHEETS_KEY, json);
        setCachedLocalSheetsJson(json, sheets);
        return;
      } catch {
        // Quota exceeded: strip heavy export payloads from older cached sheets first
      }

      const compact = sheets.map((s) =>
        s.id === sheet.id ? s : { ...s, proformaExportData: undefined, attachedFiles: undefined }
      );
      try {
        const json = safeJsonStringify(compact);
        localStorage.setItem(LOCAL_SHEETS_KEY, json);
        setCachedLocalSheetsJson(json, compact);
        return;
      } catch {
        // Still over quota: evict oldest cached entries while keeping the active sheet
      }

      const others = compact
        .filter((s) => s.id !== sheet.id)
        .sort((a, b) => new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime());

      let trimmed = [sheet, ...others];
      while (others.length > 0) {
        others.shift();
        trimmed = [sheet, ...others];
        try {
          const json = safeJsonStringify(trimmed);
          localStorage.setItem(LOCAL_SHEETS_KEY, json);
          setCachedLocalSheetsJson(json, trimmed);
          return;
        } catch {
          // Continue evicting oldest entries until within localStorage quota
        }
      }

      // Ultra-last resort if a single sheet's heavy payloads overflow localStorage (cloud save still proceeds)
      try {
        const minimal = [{ ...sheet, attachedFiles: undefined }];
        const json = safeJsonStringify(minimal);
        localStorage.setItem(LOCAL_SHEETS_KEY, json);
        setCachedLocalSheetsJson(json, minimal);
      } catch {
        cachedLocalSheetsRaw = null;
        cachedLocalSheetsList = null;
      }
    } catch (e) {
      console.warn('Local sheet cache skipped (storage quota):', e);
    }
  },

  deleteSheet(sheetId: string): boolean {
    try {
      const sheets = this.getAllRawSheets();
      const filtered = sheets.filter((s) => s.id !== sheetId);
      const json = JSON.stringify(filtered);
      localStorage.setItem(LOCAL_SHEETS_KEY, json);
      setCachedLocalSheetsJson(json, filtered);
    } catch {
      cachedLocalSheetsRaw = null;
      cachedLocalSheetsList = null;
    }
    setPendingSync(sheetId, false);
    return true;
  },

  getAllRawSheets(): MeasurementSheet[] {
    try {
      const data = localStorage.getItem(LOCAL_SHEETS_KEY);
      if (!data) {
        cachedLocalSheetsRaw = null;
        cachedLocalSheetsList = null;
        return [];
      }
      if (data === cachedLocalSheetsRaw && cachedLocalSheetsList) {
        return cachedLocalSheetsList;
      }
      const parsed: MeasurementSheet[] = JSON.parse(data);
      const validSheets = parsed.filter((s) => {
        const hasItems = Array.isArray(s.items) && s.items.length > 0;
        const hasPieces = typeof s.totalPieces === 'number' && s.totalPieces > 0;
        const hasCft = typeof s.totalCft === 'number' && s.totalCft > 0;
        return hasItems || hasPieces || hasCft;
      });

      const normalized = validSheets.map((s) => ({
        ...s,
        sheetName: normalizeDefaultSheetName(s.sheetName) || s.sheetName
      }));

      if (validSheets.length !== parsed.length) {
        try {
          const prunedJson = JSON.stringify(normalized);
          localStorage.setItem(LOCAL_SHEETS_KEY, prunedJson);
          setCachedLocalSheetsJson(prunedJson, normalized);
          return normalized;
        } catch {
          // Ignore quota errors while pruning ghost sheets
        }
      }

      setCachedLocalSheetsJson(data, normalized);
      return normalized;
    } catch {
      cachedLocalSheetsRaw = null;
      cachedLocalSheetsList = null;
      return [];
    }
  }
};

/**
 * Unified Database Service API
 */
export const dbService = {
  /**
   * Fetches all measurement sheets for current user
   */
  async getSheets(userId: string, role?: string): Promise<MeasurementSheet[]> {
    await flushPendingSheetSaves();
    const { isConfigured } = getSupabaseCredentials();
    const supabase = getSupabase();

    if (!isConfigured || !supabase) {
      return localDb.getSheets(userId, role);
    }

    try {
      let query = supabase
        .from('measurement_sheets')
        .select('*')
        .order('updated_at', { ascending: false });

      if (role !== 'admin' && role !== 'manager' && role !== 'public' && UUID_REGEX.test(userId)) {
        query = query.eq('user_id', userId);
      }

      const { data, error } = await query;

      if (error) {
        console.error('Supabase getSheets error:', error);
        return localDb.getSheets(userId, role);
      }

      const pendingSet = getPendingSyncSet();
      const localMap = new Map(localDb.getAllRawSheets().map((ls) => [ls.id, ls]));

      return (data || [])
        .filter((row) => row.id !== '00000000-0000-4000-8000-000000000001' && row.sheet_name !== '__HS_STAFF_PINS__')
        .map((row) => {
          let meta: Record<string, any> | null = null;
          let isConfirmed = Boolean(row.is_confirmed);
          let proformaExportData: Record<string, any> | undefined;
          let attachedFiles: MeasurementSheetAttachment[] | undefined;
          let pageOrder: string[] | undefined;
          let createdByName = '';
          let invoiceStartedAt = '';
          let motorVehicleNo = '';
          let gstNumber = '';
          let billOfEntryNo = '';
          let boeDate = '';
          let containerNo = '';
          let finalGrandTotal: number | undefined;
          let cleanNotes = row.notes || '';
          if (cleanNotes.startsWith('__TIMBER_META__')) {
            try {
              meta = JSON.parse(cleanNotes.replace('__TIMBER_META__', ''));
              if (meta?.isConfirmed !== undefined) isConfirmed = Boolean(meta.isConfirmed);
              if (meta?.proformaExportData && typeof meta.proformaExportData === 'object') {
                proformaExportData = meta.proformaExportData;
              }
              attachedFiles = sanitizeAttachedFiles(meta?.attachedFiles);
              pageOrder = sanitizePageOrder(meta?.pageOrder);
              createdByName = meta?.createdByName || '';
              invoiceStartedAt = meta?.invoiceStartedAt || '';
              motorVehicleNo = meta?.motorVehicleNo || proformaExportData?.motorVehicleNo || '';
              gstNumber = meta?.gstNumber || proformaExportData?.gstNumber || '';
              billOfEntryNo = meta?.billOfEntryNo || proformaExportData?.billOfEntryNo || '';
              boeDate = meta?.boeDate || proformaExportData?.boeDate || '';
              containerNo = meta?.containerNo || proformaExportData?.containerNo || '';
              finalGrandTotal = meta ? computeSheetSummaryGrandTotal(meta) : undefined;
              cleanNotes = meta?.rawNotes || '';
            } catch {}
          }

          const localCandidate = localMap.get(row.id);
          const remoteMs = row.updated_at ? new Date(row.updated_at).getTime() : 0;
          const localMs = localCandidate?.updatedAt ? new Date(localCandidate.updatedAt).getTime() : 0;
          if (pendingSet.has(row.id) && localCandidate && localMs >= remoteMs) {
            return localCandidate;
          }

          return {
            id: row.id,
            userId: row.user_id,
            sheetName: normalizeDefaultSheetName(row.sheet_name) || row.sheet_name,
            voucherType: meta?.voucherType || 'sales',
            customerType: meta?.customerType || 'b2c',
            customerName: row.customer_name || '',
            customerPhone: meta?.customerPhone || '',
            customerAddress: meta?.customerAddress || '',
            customerGstin: meta?.customerGstin || '',
            customerState: meta?.customerState || 'Karnataka',
            customerStateCode: meta?.customerStateCode || '29',
            destination: meta?.destination || '',
            consigneeName: meta?.consigneeName || '',
            consigneePhone: meta?.consigneePhone || '',
            consigneeAddress: meta?.consigneeAddress || '',
            consigneeGstin: meta?.consigneeGstin || '',
            consigneeDistrict: meta?.consigneeDistrict || '',
            consigneeState: meta?.consigneeState || '',
            consigneeStateCode: meta?.consigneeStateCode || '',
            logType: ((meta?.logType === 'round' || localCandidate?.logType === 'round') ? 'round' : 'cut') as MeasurementSheet['logType'],
            roundLogOutputUnit: meta?.roundLogOutputUnit || localCandidate?.roundLogOutputUnit,
            roundLogInputUnit: meta?.roundLogInputUnit || localCandidate?.roundLogInputUnit,
            roundLogItems: Array.isArray(meta?.roundLogItems) ? meta.roundLogItems : localCandidate?.roundLogItems,
            roundLogSlabRates: meta?.roundLogSlabRates || localCandidate?.roundLogSlabRates,
            projectName: row.project_name || '',
            referenceNumber: row.reference_number || '',
            measurementDate: row.measurement_date,
            notes: cleanNotes,
            items: Array.isArray(meta?.backupItems) ? meta.backupItems : (localCandidate?.items || []),
            additionalCharges: meta?.additionalCharges ?? localCandidate?.additionalCharges,
            discount: meta?.discount ?? localCandidate?.discount,
            customGstTaxableAmount: meta?.customGstTaxableAmount ?? localCandidate?.customGstTaxableAmount,
            gstPercent: meta?.gstPercent !== undefined ? meta.gstPercent : localCandidate?.gstPercent,
            isConfirmed,
            motorVehicleNo,
            gstNumber,
            billOfEntryNo,
            boeDate,
            containerNo,
            finalGrandTotal,
            advanceAmount: meta?.advanceAmount !== undefined ? meta.advanceAmount : localCandidate?.advanceAmount,
            paidAmount: meta?.paidAmount !== undefined ? meta.paidAmount : localCandidate?.paidAmount,
            paymentUpdatedAt: meta?.paymentUpdatedAt || localCandidate?.paymentUpdatedAt,
            paymentNote: meta?.paymentNote || localCandidate?.paymentNote,
            proformaExportData,
            attachedFiles,
            pageOrder,
            createdByName: createdByName || localCandidate?.createdByName || '',
            invoiceStartedAt: invoiceStartedAt || localCandidate?.invoiceStartedAt || row.created_at,
            totalEntries: row.total_entries || 0,
            totalPieces: Number(row.total_pieces) || 0,
            totalCft: Number(row.total_cft) || 0,
            totalSqft: Number(row.total_sqft) || 0,
            createdAt: row.created_at,
            updatedAt: row.updated_at
          };
        })
        .filter((s) => s.totalEntries > 0 || s.totalPieces > 0 || s.totalCft > 0);
    } catch (err) {
      console.error('Error fetching sheets:', err);
      return localDb.getSheets(userId, role);
    }
  },

  /**
   * Fetches a specific measurement sheet along with all of its measurement items
   */
  async getSheetById(
    sheetId: string,
    userId: string,
    role?: string
  ): Promise<MeasurementSheet | null> {
    if (sheetSaveQueues.has(sheetId)) {
      await Promise.allSettled([sheetSaveQueues.get(sheetId)!]);
    }
    const { isConfigured } = getSupabaseCredentials();
    const supabase = getSupabase();

    if (!isConfigured || !supabase) {
      return localDb.getSheetById(sheetId, userId, role);
    }

    try {
      let sheetQuery = supabase
        .from('measurement_sheets')
        .select('*')
        .eq('id', sheetId);

      if (role !== 'admin' && role !== 'manager' && role !== 'public' && UUID_REGEX.test(userId)) {
        sheetQuery = sheetQuery.eq('user_id', userId);
      }

      const { data: sheetData, error: sheetError } = await sheetQuery.single();

      if (sheetError || !sheetData) {
        console.error('Supabase fetch sheet error:', sheetError);
        return localDb.getSheetById(sheetId, userId, role);
      }

      // Parse metadata envelope from notes if present (authoritative full item + proforma snapshot)
      let parsedMeta: any = null;
      let cleanNotes = sheetData.notes || '';
      if (cleanNotes.startsWith('__TIMBER_META__')) {
        try {
          parsedMeta = JSON.parse(cleanNotes.replace('__TIMBER_META__', ''));
          cleanNotes = parsedMeta.rawNotes || '';
        } catch {}
      }

      const localSheet = localDb.getSheetById(sheetId, userId, role);
      const remoteUpdatedMs = sheetData.updated_at ? new Date(sheetData.updated_at).getTime() : 0;
      const localUpdatedMs = localSheet?.updatedAt ? new Date(localSheet.updatedAt).getTime() : 0;
      const hasUnsyncedLocal =
        getPendingSyncSet().has(sheetId) &&
        Boolean(localSheet) &&
        localUpdatedMs >= remoteUpdatedMs &&
        Array.isArray(localSheet?.items) &&
        localSheet!.items.length > 0;

      if (hasUnsyncedLocal && localSheet) {
        return localSheet;
      }

      const hasBackupItems = Array.isArray(parsedMeta?.backupItems) && parsedMeta.backupItems.length > 0;
      let finalItems: MeasurementItem[];

      if (hasBackupItems) {
        finalItems = (parsedMeta.backupItems as MeasurementItem[]).map((it, idx) =>
          normalizeLoadedItem(it, idx)
        );
      } else {
        const { data: itemsData, error: itemsError } = await supabase
          .from('measurement_items')
          .select('*')
          .eq('sheet_id', sheetId)
          .order('serial_number', { ascending: true });

        if (itemsError) {
          console.error('Supabase fetch items error:', itemsError);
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

        finalItems = items.length > 0
          ? items.map((it, idx) => {
              const localMatch = localMap.get(it.id) || localMap.get(`sn_${it.serialNumber || idx + 1}`);
              return normalizeLoadedItem(
                {
                  ...localMatch,
                  ...it,
                  woodType: it.woodType || localMatch?.woodType || '',
                  remarks: it.remarks || localMatch?.remarks || ''
                },
                idx
              );
            })
          : (localSheet?.items ? localSheet.items.map((it, idx) => normalizeLoadedItem(it, idx)) : []);
      }

      const loadedSheet: MeasurementSheet = {
        id: sheetData.id,
        userId: sheetData.user_id,
        sheetName: normalizeDefaultSheetName(sheetData.sheet_name) || sheetData.sheet_name,
        voucherType: parsedMeta ? (parsedMeta.voucherType || 'sales') : (localSheet?.voucherType || 'sales'),
        customerType: parsedMeta ? (parsedMeta.customerType || 'b2c') : (localSheet?.customerType || 'b2c'),
        customerName: sheetData.customer_name || localSheet?.customerName || '',
        customerPhone: parsedMeta ? (parsedMeta.customerPhone || '') : (localSheet?.customerPhone || ''),
        customerAddress: parsedMeta ? (parsedMeta.customerAddress || '') : (localSheet?.customerAddress || ''),
        customerGstin: parsedMeta ? (parsedMeta.customerGstin || '') : (localSheet?.customerGstin || ''),
        customerState: parsedMeta ? (parsedMeta.customerState || 'Karnataka') : (localSheet?.customerState || 'Karnataka'),
        customerStateCode: parsedMeta ? (parsedMeta.customerStateCode || '29') : (localSheet?.customerStateCode || '29'),
        destination: parsedMeta ? (parsedMeta.destination || '') : (localSheet?.destination || ''),
        consigneeName: parsedMeta ? (parsedMeta.consigneeName || '') : (localSheet?.consigneeName || ''),
        consigneePhone: parsedMeta ? (parsedMeta.consigneePhone || '') : (localSheet?.consigneePhone || ''),
        consigneeAddress: parsedMeta ? (parsedMeta.consigneeAddress || '') : (localSheet?.consigneeAddress || ''),
        consigneeGstin: parsedMeta ? (parsedMeta.consigneeGstin || '') : (localSheet?.consigneeGstin || ''),
        consigneeDistrict: parsedMeta ? (parsedMeta.consigneeDistrict || '') : (localSheet?.consigneeDistrict || ''),
        consigneeState: parsedMeta ? (parsedMeta.consigneeState || '') : (localSheet?.consigneeState || ''),
        consigneeStateCode: parsedMeta ? (parsedMeta.consigneeStateCode || '') : (localSheet?.consigneeStateCode || ''),
        motorVehicleNo: parsedMeta ? (parsedMeta.motorVehicleNo || '') : (localSheet?.motorVehicleNo || ''),
        gstNumber: parsedMeta ? (parsedMeta.gstNumber || '') : (localSheet?.gstNumber || ''),
        billOfEntryNo: parsedMeta ? (parsedMeta.billOfEntryNo || '') : (localSheet?.billOfEntryNo || ''),
        boeDate: parsedMeta ? (parsedMeta.boeDate || '') : (localSheet?.boeDate || ''),
        containerNo: parsedMeta ? (parsedMeta.containerNo || '') : (localSheet?.containerNo || ''),
        termsOfDelivery: parsedMeta ? (parsedMeta.termsOfDelivery || '') : (localSheet?.termsOfDelivery || ''),
        paymentTerms: parsedMeta ? (parsedMeta.paymentTerms || '') : (localSheet?.paymentTerms || ''),
        buyerOrderNo: parsedMeta ? (parsedMeta.buyerOrderNo || '') : (localSheet?.buyerOrderNo || ''),
        buyerOrderDate: parsedMeta ? (parsedMeta.buyerOrderDate || '') : (localSheet?.buyerOrderDate || ''),
        projectName: sheetData.project_name || localSheet?.projectName || '',
        referenceNumber: sheetData.reference_number || localSheet?.referenceNumber || '',
        measurementDate: sheetData.measurement_date,
        notes: cleanNotes,
        logType: parsedMeta?.logType || localSheet?.logType || 'cut',
        roundLogOutputUnit: parsedMeta?.roundLogOutputUnit || localSheet?.roundLogOutputUnit,
        roundLogInputUnit: parsedMeta?.roundLogInputUnit || localSheet?.roundLogInputUnit,
        roundLogItems: parsedMeta?.roundLogItems || localSheet?.roundLogItems,
        roundLogSlabRates: parsedMeta?.roundLogSlabRates || localSheet?.roundLogSlabRates,
        items: finalItems,
        additionalCharges: parsedMeta ? parsedMeta.additionalCharges : localSheet?.additionalCharges,
        discount: parsedMeta ? parsedMeta.discount : localSheet?.discount,
        customGstTaxableAmount: parsedMeta?.customGstTaxableAmount !== undefined ? parsedMeta.customGstTaxableAmount : localSheet?.customGstTaxableAmount,
        gstPercent: parsedMeta?.gstPercent !== undefined ? parsedMeta.gstPercent : localSheet?.gstPercent,
        isConfirmed: parsedMeta?.isConfirmed !== undefined ? Boolean(parsedMeta.isConfirmed) : (localSheet?.isConfirmed ?? Boolean(sheetData.is_confirmed)),
        finalGrandTotal: parsedMeta ? parsedMeta.finalGrandTotal : localSheet?.finalGrandTotal,
        advanceAmount: parsedMeta ? parsedMeta.advanceAmount : localSheet?.advanceAmount,
        paidAmount: parsedMeta?.paidAmount !== undefined ? parsedMeta.paidAmount : localSheet?.paidAmount,
        paymentUpdatedAt: parsedMeta?.paymentUpdatedAt || localSheet?.paymentUpdatedAt,
        paymentNote: parsedMeta?.paymentNote || localSheet?.paymentNote,
        proformaExportData: parsedMeta ? parsedMeta.proformaExportData : localSheet?.proformaExportData,
        attachedFiles: sanitizeAttachedFiles(parsedMeta?.attachedFiles ?? localSheet?.attachedFiles),
        pageOrder: sanitizePageOrder(parsedMeta?.pageOrder ?? localSheet?.pageOrder),
        createdByName: parsedMeta ? (parsedMeta.createdByName || '') : (localSheet?.createdByName || ''),
        invoiceStartedAt: parsedMeta?.invoiceStartedAt || localSheet?.invoiceStartedAt || sheetData.created_at,
        totalEntries: sheetData.total_entries || finalItems.length,
        totalPieces: Number(sheetData.total_pieces) || localSheet?.totalPieces || 0,
        totalCft: Number(sheetData.total_cft) || localSheet?.totalCft || 0,
        totalSqft: Number(sheetData.total_sqft) || localSheet?.totalSqft || 0,
        createdAt: sheetData.created_at,
        updatedAt: sheetData.updated_at
      };

      // Refresh local cache with authoritative cloud snapshot so local offline view stays up to date
      localDb.saveSheet(loadedSheet);
      setPendingSync(sheetId, false);
      return loadedSheet;
    } catch (err) {
      console.error('Error fetching sheet by ID:', err);
      return localDb.getSheetById(sheetId, userId, role);
    }
  },

  /**
   * Fetches a shared invoice/sheet publicly by its UUID (for WhatsApp PDF links)
   */
  async getPublicSheetById(sheetId: string): Promise<MeasurementSheet | null> {
    const found = await this.getSheetById(sheetId, 'public', 'public');
    if (found) return found;
    const draft = this.loadDraft();
    if (draft && draft.id === sheetId) return sanitizeAndComputeSheet(draft, 'public');
    return null;
  },

  /**
   * Saves or updates a measurement sheet and all associated items
   */
  async saveSheet(
    sheetData: Partial<MeasurementSheet>,
    userId: string
  ): Promise<{ sheet: MeasurementSheet; error?: string }> {
    const existingLocal = sheetData.id ? localDb.getSheetById(sheetData.id) : null;
    const normalizedInput: Partial<MeasurementSheet> = {
      ...sheetData,
      ...(sheetData.isConfirmed === undefined && existingLocal?.isConfirmed ? { isConfirmed: true } : {}),
      ...(sheetData.paidAmount === undefined && existingLocal?.paidAmount !== undefined
        ? {
            paidAmount: existingLocal.paidAmount,
            paymentUpdatedAt: existingLocal.paymentUpdatedAt,
            paymentNote: existingLocal.paymentNote
          }
        : {})
    };
    const sanitized = sanitizeAndComputeSheet(normalizedInput, userId);

    // Mirror to local storage immediately before queueing cloud sync so fast navigation/reloads never stall or see stale data
    localDb.saveSheet(sanitized);

    return enqueueSheetSave(sanitized.id, async () => {
      const { isConfigured } = getSupabaseCredentials();
      const supabase = getSupabase();

      if (!isConfigured || !supabase) {
        setPendingSync(sanitized.id, true);
        return { sheet: sanitized };
      }

      try {
        // Format valid UUID or null for open public entries
        const isValidUuid = UUID_REGEX.test(userId);
        const dbUserId = isValidUuid ? userId : null;

        // Encode full metadata envelope into notes for 100% cloud schema compatibility
        const metaPayload = {
          voucherType: sanitized.voucherType || 'sales',
          customerType: sanitized.customerType,
          customerPhone: sanitized.customerPhone,
          customerAddress: sanitized.customerAddress,
          customerGstin: sanitized.customerGstin,
          customerState: sanitized.customerState,
          customerStateCode: sanitized.customerStateCode,
          destination: sanitized.destination,
          consigneeName: sanitized.consigneeName,
          consigneePhone: sanitized.consigneePhone,
          consigneeAddress: sanitized.consigneeAddress,
          consigneeGstin: sanitized.consigneeGstin,
          consigneeDistrict: sanitized.consigneeDistrict,
          consigneeState: sanitized.consigneeState,
          consigneeStateCode: sanitized.consigneeStateCode,
          motorVehicleNo: sanitized.motorVehicleNo,
          gstNumber: sanitized.gstNumber,
          billOfEntryNo: sanitized.billOfEntryNo,
          boeDate: sanitized.boeDate,
          containerNo: sanitized.containerNo,
          termsOfDelivery: sanitized.termsOfDelivery,
          paymentTerms: sanitized.paymentTerms,
          buyerOrderNo: sanitized.buyerOrderNo,
          buyerOrderDate: sanitized.buyerOrderDate,
          additionalCharges: sanitized.additionalCharges,
          discount: sanitized.discount,
          customGstTaxableAmount: sanitized.customGstTaxableAmount,
          gstPercent: sanitized.gstPercent,
          isConfirmed: Boolean(sanitized.isConfirmed),
          finalGrandTotal: sanitized.finalGrandTotal,
          advanceAmount: sanitized.advanceAmount,
          paidAmount: sanitized.paidAmount,
          paymentUpdatedAt: sanitized.paymentUpdatedAt,
          paymentNote: sanitized.paymentNote,
          proformaExportData: sanitized.proformaExportData,
          attachedFiles: sanitized.attachedFiles,
          pageOrder: sanitized.pageOrder,
          createdByName: sanitized.createdByName,
          invoiceStartedAt: sanitized.invoiceStartedAt,
          logType: sanitized.logType,
          roundLogOutputUnit: sanitized.roundLogOutputUnit,
          roundLogInputUnit: sanitized.roundLogInputUnit,
          roundLogItems: sanitized.roundLogItems,
          roundLogSlabRates: sanitized.roundLogSlabRates,
          rawNotes: sanitized.notes || '',
          backupItems: sanitized.items
        };
        const encodedNotes = `__TIMBER_META__${safeJsonStringify(metaPayload)}`;

        // 1. Upsert Sheet Record
        const { error: sheetUpsertError } = await supabase
          .from('measurement_sheets')
          .upsert(
            {
              id: sanitized.id,
              user_id: dbUserId,
              sheet_name: sanitized.sheetName,
              customer_name: sanitized.customerName,
              project_name: sanitized.projectName,
              reference_number: sanitized.referenceNumber,
              measurement_date: sanitized.measurementDate,
              notes: encodedNotes,
              total_entries: sanitized.totalEntries,
              total_pieces: sanitized.totalPieces,
              total_cft: sanitized.totalCft,
              total_sqft: sanitized.totalSqft,
              updated_at: sanitized.updatedAt
            },
            { onConflict: 'id' }
          );

        if (sheetUpsertError) {
          console.error('Supabase sheet upsert notice:', sheetUpsertError);
          setPendingSync(sanitized.id, true);
          if (sheetUpsertError.code === '42501' || sheetUpsertError.message.includes('row-level security policy')) {
            return {
              sheet: sanitized,
              error: 'Saved locally to this device! (Supabase Cloud sync requires running the 10-second open-access SQL script in your Supabase SQL editor).'
            };
          }
          return { sheet: sanitized, error: sheetUpsertError.message };
        }

        // 2. Delete existing items for this sheet to replace cleanly
        await supabase.from('measurement_items').delete().eq('sheet_id', sanitized.id);

        // 3. Insert cut-timber items with strictly positive dimensions into measurement_items
        // (Plywood/ReadyBoard rows use thicknessInches = 0 and are persisted in metaPayload.backupItems;
        // Postgres enforces CHECK (> 0) on length_feet, width_inches, thickness_inches, number_of_pieces)
        if (sanitized.items.length > 0) {
          const rowsToInsert = sanitized.items
            .filter(
              (it) =>
                it.itemCategory !== 'plywood' &&
                it.itemCategory !== 'ready_board' &&
                typeof it.lengthFeet === 'number' && it.lengthFeet > 0 &&
                typeof it.widthInches === 'number' && it.widthInches > 0 &&
                typeof it.thicknessInches === 'number' && it.thicknessInches > 0 &&
                typeof it.pieces === 'number' && it.pieces > 0
            )
            .map((it, idx) => ({
              id: it.id && UUID_REGEX.test(it.id) ? it.id : generateId(),
              sheet_id: sanitized.id,
              user_id: dbUserId,
              serial_number: typeof it.serialNumber === 'number' && it.serialNumber > 0 ? it.serialNumber : idx + 1,
              length_feet: it.lengthFeet,
              width_inches: it.widthInches,
              thickness_inches: it.thicknessInches,
              number_of_pieces: it.pieces,
              cft: typeof it.cft === 'number' && Number.isFinite(it.cft) ? it.cft : 0,
              sqft: typeof it.sqft === 'number' && Number.isFinite(it.sqft) ? it.sqft : 0,
              wood_type: it.woodType || '',
              remarks: it.remarks || ''
            }));

          if (rowsToInsert.length > 0) {
            const { error: itemsInsertError } = await supabase
              .from('measurement_items')
              .insert(rowsToInsert);

            if (itemsInsertError) {
              console.error('Supabase items insert failed:', itemsInsertError);
              setPendingSync(sanitized.id, true);
              return { sheet: sanitized, error: itemsInsertError.message };
            }
          }
        }

        setPendingSync(sanitized.id, false);
        return { sheet: sanitized };
      } catch (err: any) {
        console.error('Error saving sheet to Supabase:', err);
        setPendingSync(sanitized.id, true);
        return { sheet: sanitized, error: err.message || 'Database error occurred' };
      }
    });
  },

  /**
   * Deletes a measurement sheet and all its items
   */
  async deleteSheet(sheetId: string, _userId?: string): Promise<boolean> {
    const { isConfigured } = getSupabaseCredentials();
    const supabase = getSupabase();

    // 1. Immediately delete from local storage
    localDb.deleteSheet(sheetId);

    // 2. Clear draft if active
    try {
      const activeDraft = this.loadDraft();
      if (activeDraft && activeDraft.id === sheetId) {
        this.clearDraft();
      }
    } catch {}

    // 3. Supabase deletion
    if (isConfigured && supabase) {
      try {
        // Delete child items first to prevent foreign key errors
        await supabase
          .from('measurement_items')
          .delete()
          .eq('sheet_id', sheetId);

        const { error } = await supabase
          .from('measurement_sheets')
          .delete()
          .eq('id', sheetId);

        if (error) {
          console.warn('Supabase delete notice (local delete succeeded):', error);
        }
      } catch (err) {
        console.warn('Supabase delete notice (local delete succeeded):', err);
      }
    }

    return true;
  },

  /**
   * Duplicates an existing measurement sheet with a new ID and "(Copy)" in title
   */
  async duplicateSheet(sheetId: string, userId: string, role?: string): Promise<MeasurementSheet | null> {
    const original = await this.getSheetById(sheetId, userId, role);
    if (!original) return null;

    const attachmentIdMap = new Map<string, string>();
    const clonedAttachments = original.attachedFiles?.map((att) => {
      const nextId = generateId();
      attachmentIdMap.set(att.id, nextId);
      return {
        ...att,
        id: nextId
      };
    });

    const newSheet: MeasurementSheet = {
      ...original,
      id: generateId(),
      sheetName: `${original.sheetName} (Copy)`,
      referenceNumber: `REF-${Date.now().toString().slice(-6)}`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      invoiceStartedAt: new Date().toISOString(),
      items: original.items.map((it) => ({
        ...it,
        id: generateId()
      })),
      attachedFiles: clonedAttachments,
      pageOrder: original.pageOrder?.map((token) => {
        if (token.startsWith('att:')) {
          const mapped = attachmentIdMap.get(token.slice(4));
          return mapped ? `att:${mapped}` : token;
        }
        return token;
      })
    };

    const res = await this.saveSheet(newSheet, userId);
    return res.sheet;
  },

  // ----------------------------------------------------
  // Draft Recovery for Preventing Work Loss
  // ----------------------------------------------------
  saveDraft(sheet: Partial<MeasurementSheet>): void {
    try {
      localStorage.setItem(ACTIVE_DRAFT_KEY, safeJsonStringify(sheet));
    } catch (e) {
      console.warn('Failed to save draft:', e);
    }
  },

  loadDraft(): Partial<MeasurementSheet> | null {
    try {
      const data = localStorage.getItem(ACTIVE_DRAFT_KEY);
      if (!data) return null;
      const parsed = JSON.parse(data) as Partial<MeasurementSheet>;
      if (parsed.sheetName) {
        parsed.sheetName = normalizeDefaultSheetName(parsed.sheetName);
      }
      return parsed;
    } catch {
      return null;
    }
  },

  clearDraft(): void {
    try {
      localStorage.removeItem(ACTIVE_DRAFT_KEY);
    } catch (e) {
      console.warn('Failed to clear draft:', e);
    }
  }
};
