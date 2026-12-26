import type { MeasurementItem, MeasurementSheet, RoundLogItem } from '../types/index.js';
import {
  calculateRFT,
  calculateSheetSqft,
  getCutLogItemDescription,
  getCutLogItemSectionHeading,
  isTimberRftBilled,
  isTimberSqftBilled
} from './calculator.js';
import { resolveEffectiveDispatchStatus } from './sheetSerialization.js';

export type AnalyticsTimeframe = 'all' | 'today' | '7d' | '30d' | 'month';
export type PaymentStatus = 'paid' | 'partial' | 'due';
export type ProductCategoryKey = 'timber' | 'ready_board' | 'plywood' | 'round_log';

export interface SheetPaymentSummary {
  sheetId: string;
  billTotal: number;
  advanceAmount: number;
  paidAmount: number;
  dueAmount: number;
  status: PaymentStatus;
  paymentProgressPercent: number;
  hasExplicitPaidAmount: boolean;
  paymentUpdatedAt?: string;
  paymentNote?: string;
}

export interface ConfirmedOrderRecord {
  sheet: MeasurementSheet;
  payment: SheetPaymentSummary;
  dateKey: string;
  itemsSummary: string;
}

export interface UnconfirmedProductSummary {
  key: string;
  category: ProductCategoryKey;
  productName: string;
  ordersCount: number;
  rowCount: number;
  pieces: number;
  cft: number;
  cbm: number;
  sqft: number;
  amount: number;
  sampleSizes: string[];
  orderRefs: Array<{
    sheetId: string;
    sheetName: string;
    customerName: string;
    pieces: number;
    amount: number;
  }>;
}

export interface UnconfirmedOrderRecord {
  sheet: MeasurementSheet;
  dateKey: string;
  estimatedValue: number;
  productLineCount: number;
  pieces: number;
  cft: number;
  sqft: number;
  productsPreview: string;
  ageDays: number;
}

export interface CategoryBreakdownItem {
  category: ProductCategoryKey;
  label: string;
  lineCount: number;
  pieces: number;
  cft: number;
  sqft: number;
  amount: number;
  confirmedAmount: number;
  unconfirmedAmount: number;
  unconfirmedPieces: number;
}

export interface SpeciesBreakdownItem {
  species: string;
  ordersCount: number;
  confirmedCount: number;
  unconfirmedCount: number;
  pieces: number;
  cft: number;
  sqft: number;
  amount: number;
  sharePercent: number;
}

export interface CustomerLedgerItem {
  key: string;
  customerName: string;
  customerPhone: string;
  customerType: 'b2b' | 'b2c';
  totalOrders: number;
  confirmedOrders: number;
  unconfirmedOrders: number;
  confirmedBilled: number;
  paidAmount: number;
  dueAmount: number;
  unconfirmedAmount: number;
  lastDateKey: string;
}

export interface StaffPerformanceItem {
  staffName: string;
  totalSheets: number;
  confirmedCount: number;
  unconfirmedCount: number;
  confirmedAmount: number;
  collectedAmount: number;
  dueAmount: number;
}

export interface TimelineBucket {
  key: string;
  label: string;
  confirmedPaid: number;
  confirmedDue: number;
  unconfirmedAmount: number;
  ordersCount: number;
}

export interface AnalyticsSummary {
  totalSheets: number;
  confirmedCount: number;
  unconfirmedCount: number;
  confirmationRatePercent: number;

  // Confirmed Financials
  confirmedTotalAmount: number;
  confirmedPaidAmount: number;
  confirmedDueAmount: number;
  collectionRatePercent: number;
  avgConfirmedOrderValue: number;
  paidOrdersCount: number;
  partialOrdersCount: number;
  dueOrdersCount: number;
  toDispatchCount: number;
  toDispatchValue: number;
  toDispatchAdvance: number;
  dispatchedCount: number;
  dispatchedSalesAmount: number;

  // Unconfirmed / Pending Financials & Inventory
  unconfirmedTotalAmount: number;
  unconfirmedProductLines: number;
  unconfirmedDistinctProducts: number;
  unconfirmedTotalPieces: number;
  unconfirmedTotalCft: number;
  unconfirmedTotalSqft: number;

  // Overall Volume & Revenue Mix
  totalPieces: number;
  totalCft: number;
  totalSqft: number;
  salesCount: number;
  salesAmount: number;
  salesPaidAmount: number;
  salesDueAmount: number;
  purchaseCount: number;
  purchaseAmount: number;
  b2bCount: number;
  b2bAmount: number;
  b2cCount: number;
  b2cAmount: number;

  // Tax, Charges & Discounts across Confirmed Orders
  confirmedMaterialTotal: number;
  confirmedChargesTotal: number;
  confirmedDiscountTotal: number;
  confirmedGstTotal: number;
  confirmedAdvanceTotal: number;

  // Granular Lists
  confirmedOrders: ConfirmedOrderRecord[];
  unconfirmedProducts: UnconfirmedProductSummary[];
  unconfirmedOrders: UnconfirmedOrderRecord[];
  categoryBreakdown: CategoryBreakdownItem[];
  speciesBreakdown: SpeciesBreakdownItem[];
  customerLedger: CustomerLedgerItem[];
  staffPerformance: StaffPerformanceItem[];
  timelineMode: 'daily' | 'monthly';
  timeline: TimelineBucket[];
}

const MS_PER_DAY = 86400000;

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function toNum(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export function formatLocalDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function resolveSheetDateKey(sheet: MeasurementSheet): string {
  const mDate = (sheet.measurementDate || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(mDate)) {
    return mDate.slice(0, 10);
  }
  const isoCandidate = sheet.createdAt || sheet.updatedAt || '';
  if (isoCandidate) {
    const parsed = new Date(isoCandidate);
    if (!Number.isNaN(parsed.getTime())) {
      return formatLocalDateKey(parsed);
    }
  }
  return formatLocalDateKey(new Date());
}

export function filterSheetsByTimeframe(
  sheets: MeasurementSheet[],
  timeframe: AnalyticsTimeframe,
  referenceDate: Date = new Date()
): MeasurementSheet[] {
  if (timeframe === 'all') return sheets;

  const todayStart = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  );
  const todayKey = formatLocalDateKey(todayStart);

  if (timeframe === 'today') {
    return sheets.filter((s) => resolveSheetDateKey(s) === todayKey);
  }

  if (timeframe === 'month') {
    const monthPrefix = todayKey.slice(0, 7);
    return sheets.filter((s) => resolveSheetDateKey(s).startsWith(monthPrefix));
  }

  const daysBack = timeframe === '7d' ? 6 : 29;
  const cutoffDate = new Date(todayStart.getTime() - daysBack * MS_PER_DAY);
  const cutoffKey = formatLocalDateKey(cutoffDate);
  return sheets.filter((s) => {
    const dk = resolveSheetDateKey(s);
    return dk >= cutoffKey && dk <= todayKey;
  });
}

function classifyCutItem(item: MeasurementItem): {
  category: 'timber' | 'plywood' | 'ready_board';
  isSheetProduct: boolean;
  isPlywood: boolean;
} {
  const woodUpper = (item.woodType || '').toUpperCase();
  const remarksUpper = (item.remarks || '').toUpperCase();
  const isExplicitSheetWood = woodUpper.includes('PLYWOOD') || woodUpper.includes('READY');
  const isPlywood =
    (item.itemCategory === 'plywood' ||
      woodUpper.includes('PLYWOOD') ||
      remarksUpper.includes('PLYWOOD')) &&
    item.itemCategory !== 'timber' &&
    (isExplicitSheetWood || !item.woodType || woodUpper === 'PLYWOOD' || woodUpper === 'PLYWOODS');
  const isReadyBoard =
    !isPlywood &&
    (item.itemCategory === 'ready_board' ||
      woodUpper.includes('READY') ||
      remarksUpper.includes('READY')) &&
    item.itemCategory !== 'timber' &&
    (isExplicitSheetWood ||
      !item.woodType ||
      woodUpper === 'READY BOARD' ||
      woodUpper === 'READYWOOD' ||
      woodUpper === 'READYBOARDS');

  if (isPlywood) {
    return { category: 'plywood', isSheetProduct: true, isPlywood: true };
  }
  if (isReadyBoard) {
    return { category: 'ready_board', isSheetProduct: true, isPlywood: false };
  }
  return { category: 'timber', isSheetProduct: false, isPlywood: false };
}

function computeCutItemAmount(item: MeasurementItem): {
  pieces: number;
  cft: number;
  sqft: number;
  amount: number;
} {
  const { isSheetProduct, isPlywood } = classifyCutItem(item);
  const pieces = Math.max(0, toNum(item.pieces));
  if (isSheetProduct) {
    const sqft =
      toNum(item.sqft) > 0
        ? toNum(item.sqft)
        : calculateSheetSqft(isPlywood, pieces, item.widthInches, item.boardSize);
    const rate = Math.max(0, toNum(item.rate));
    const explicitAmt = toNum(item.amount);
    const mult = item.rateUnit === 'PCS' ? pieces : sqft;
    const amount = explicitAmt > 0 ? explicitAmt : round2(mult * rate);
    return { pieces, cft: 0, sqft, amount };
  }

  const cft = Math.max(0, toNum(item.cft));
  const sqft = Math.max(0, toNum(item.sqft));
  const explicitAmt = toNum(item.amount);
  if (explicitAmt > 0) {
    return { pieces, cft, sqft, amount: explicitAmt };
  }
  const rate = Math.max(0, toNum(item.rate));
  if (rate <= 0) {
    return { pieces, cft, sqft, amount: 0 };
  }
  if (isTimberRftBilled(item)) {
    const rft = toNum(item.rft) > 0 ? toNum(item.rft) : calculateRFT(item.lengthFeet || '', item.pieces);
    return { pieces, cft, sqft, amount: round2(rft * rate) };
  }
  const mult = isTimberSqftBilled(item) ? sqft : cft;
  return { pieces, cft, sqft, amount: round2(mult * rate) };
}

function computeRoundItemStats(item: RoundLogItem, sheetOutputUnit?: 'CFT' | 'CBM'): {
  pieces: number;
  cft: number;
  cbm: number;
  amount: number;
} {
  const pieces = Math.max(0, toNum(item.pieces));
  const unit = item.outputUnit || sheetOutputUnit || 'CFT';
  const vol = Math.max(0, toNum(item.volume));
  const cft =
    toNum(item.cft) > 0
      ? toNum(item.cft)
      : unit === 'CFT'
        ? vol
        : round2(vol * 35.3147 * 10) / 10;
  const cbm =
    toNum(item.cbm) > 0 ? toNum(item.cbm) : unit === 'CBM' ? vol : 0;
  const explicitAmt = toNum(item.amount);
  const rate = Math.max(0, toNum(item.rate));
  const amount = explicitAmt > 0 ? explicitAmt : rate > 0 ? round2(vol * rate) : 0;
  return { pieces, cft, cbm, amount };
}

export function resolveSheetChargesTotal(sheet: MeasurementSheet): number {
  const c = sheet.additionalCharges;
  if (!c) return 0;
  return round2(
    Math.max(0, toNum(c.carpentry)) +
      Math.max(0, toNum(c.transportation)) +
      Math.max(0, toNum(c.planing)) +
      Math.max(0, toNum(c.sawing)) +
      Math.max(0, toNum(c.other))
  );
}

export function resolveSheetMaterialSubtotal(sheet: MeasurementSheet): number {
  if (sheet.sheetMode === 'measurement') return 0;
  if (sheet.logType === 'round' && sheet.roundLogItems && sheet.roundLogItems.length > 0) {
    let sum = 0;
    for (const rItem of sheet.roundLogItems) {
      sum += computeRoundItemStats(rItem, sheet.roundLogOutputUnit).amount;
    }
    if (sum > 0) return round2(sum);
  }

  if (sheet.items && sheet.items.length > 0) {
    let sum = 0;
    for (const item of sheet.items) {
      sum += computeCutItemAmount(item).amount;
    }
    if (sum > 0) return round2(sum);
  }

  const proformaMat = toNum(sheet.proformaExportData?.materialAmount);
  if (proformaMat > 0) return round2(proformaMat);

  if (sheet.proformaExportData?.timberSummary && sheet.proformaExportData.timberSummary.length > 0) {
    const sum = (
      sheet.proformaExportData.timberSummary as Array<{ amount?: unknown }>
    ).reduce((acc: number, row) => acc + Math.max(0, toNum(row.amount)), 0);
    if (sum > 0) return round2(sum);
  }

  return 0;
}

function resolveSheetGstAmount(sheet: MeasurementSheet, fallbackBase: number): number {
  const gstPct = Math.max(0, toNum(sheet.gstPercent));
  if (gstPct <= 0) return 0;
  const taxableBase =
    sheet.customGstTaxableAmount !== undefined && sheet.customGstTaxableAmount !== null
      ? Math.max(0, toNum(sheet.customGstTaxableAmount))
      : fallbackBase;
  return round2((taxableBase * gstPct) / 100);
}

export function resolveSheetGrandTotal(sheet: MeasurementSheet): number {
  if (sheet.sheetMode === 'measurement') return 0;
  const explicit = toNum(sheet.finalGrandTotal);
  if (explicit > 0) return round2(explicit);

  const proformaGrand = toNum(sheet.proformaExportData?.finalGrandTotal);
  if (proformaGrand > 0) return round2(proformaGrand);

  const material = resolveSheetMaterialSubtotal(sheet);
  const charges = resolveSheetChargesTotal(sheet);
  const discountAmt = Math.max(0, toNum(sheet.discount?.amount));
  const preTax = Math.max(0, material + charges - discountAmt);
  return round2(preTax + resolveSheetGstAmount(sheet, preTax));
}

export function resolveSheetPaymentSummary(sheet: MeasurementSheet): SheetPaymentSummary {
  const billTotal = Math.max(0, resolveSheetGrandTotal(sheet));
  const advanceAmount = Math.max(0, round2(toNum(sheet.advanceAmount)));
  const hasExplicitPaidAmount =
    typeof sheet.paidAmount === 'number' && !Number.isNaN(sheet.paidAmount) && sheet.paidAmount >= 0;
  const rawPaid = hasExplicitPaidAmount ? Number(sheet.paidAmount) : advanceAmount;
  const roundedRawPaid = Math.max(0, round2(rawPaid));
  const paidAmount = billTotal > 0 ? Math.min(billTotal, roundedRawPaid) : roundedRawPaid;
  const dueAmount = Math.max(0, round2(billTotal - paidAmount));

  const status: PaymentStatus =
    billTotal > 0 && dueAmount <= 0.01
      ? 'paid'
      : paidAmount > 0 && dueAmount > 0.01
        ? 'partial'
        : 'due';

  const paymentProgressPercent =
    billTotal > 0 ? Math.min(100, Math.max(0, Math.round((paidAmount / billTotal) * 100))) : 0;

  return {
    sheetId: sheet.id,
    billTotal,
    advanceAmount,
    paidAmount,
    dueAmount,
    status,
    paymentProgressPercent,
    hasExplicitPaidAmount,
    paymentUpdatedAt: sheet.paymentUpdatedAt,
    paymentNote: sheet.paymentNote
  };
}

interface ExtractedLineItem {
  category: ProductCategoryKey;
  key: string;
  productName: string;
  speciesLabel: string;
  sizeLabel: string;
  pieces: number;
  cft: number;
  cbm: number;
  sqft: number;
  amount: number;
}

function extractSheetLineItems(sheet: MeasurementSheet): ExtractedLineItem[] {
  const lines: ExtractedLineItem[] = [];

  if (sheet.logType === 'round' && sheet.roundLogItems && sheet.roundLogItems.length > 0) {
    for (const rItem of sheet.roundLogItems) {
      const stats = computeRoundItemStats(rItem, sheet.roundLogOutputUnit);
      if (stats.pieces <= 0 && stats.cft <= 0 && stats.amount <= 0) continue;
      const wood = (rItem.woodType || 'ROUND LOG').trim().toUpperCase();
      const slab = (rItem.slabLabel || rItem.slabId || 'Standard Slab').trim();
      const sizeStr =
        rItem.girthFtInStr ||
        (toNum(rItem.girth) > 0 && toNum(rItem.length) > 0 ? `G:${rItem.girth} × L:${rItem.length}` : slab);
      lines.push({
        category: 'round_log',
        key: `round_log::${wood}::${slab}`,
        productName: `${wood} (${slab})`,
        speciesLabel: wood,
        sizeLabel: sizeStr,
        pieces: stats.pieces,
        cft: stats.cft,
        cbm: stats.cbm,
        sqft: 0,
        amount: stats.amount
      });
    }
    return lines;
  }

  if (sheet.items && sheet.items.length > 0) {
    for (const item of sheet.items) {
      const stats = computeCutItemAmount(item);
      if (
        stats.pieces <= 0 &&
        stats.cft <= 0 &&
        stats.sqft <= 0 &&
        stats.amount <= 0
      ) {
        continue;
      }

      const { category } = classifyCutItem(item);
      const heading = getCutLogItemSectionHeading(item);
      const desc = getCutLogItemDescription(item);

      if (category === 'plywood') {
        const brand = (item.brand || 'Red Tag').trim();
        const productName = `${heading} • 8 × 4 (${brand})`;
        lines.push({
          category: 'plywood',
          key: `plywood::${heading}::${brand}`,
          productName,
          speciesLabel: heading,
          sizeLabel: `8 × 4 (${brand})`,
          pieces: stats.pieces,
          cft: 0,
          cbm: 0,
          sqft: stats.sqft,
          amount: stats.amount
        });
      } else if (category === 'ready_board') {
        const labelDesc = desc || `8 × ${item.widthInches || 12} (${item.brand || 'Mine Gold'})`;
        const productName = `${heading} • ${labelDesc}`;
        lines.push({
          category: 'ready_board',
          key: `ready_board::${heading}::${labelDesc}`,
          productName,
          speciesLabel: heading,
          sizeLabel: labelDesc,
          pieces: stats.pieces,
          cft: 0,
          cbm: 0,
          sqft: stats.sqft,
          amount: stats.amount
        });
      } else {
        lines.push({
          category: 'timber',
          key: `timber::${heading}`,
          productName: heading,
          speciesLabel: heading,
          sizeLabel: desc,
          pieces: stats.pieces,
          cft: stats.cft,
          cbm: 0,
          sqft: stats.sqft,
          amount: stats.amount
        });
      }
    }
    return lines;
  }

  // Fallback for legacy sheets that only stored proformaExportData.timberSummary
  if (sheet.proformaExportData?.timberSummary && sheet.proformaExportData.timberSummary.length > 0) {
    for (const row of sheet.proformaExportData.timberSummary) {
      const pieces = Math.max(0, toNum(row.pieces));
      const cft = Math.max(0, toNum(row.cft));
      const sqft = Math.max(0, toNum(row.sqft));
      const amount = Math.max(0, toNum(row.amount));
      if (pieces <= 0 && cft <= 0 && sqft <= 0 && amount <= 0) continue;

      const labelUpper = (row.woodType || 'TIMBER').toUpperCase();
      const category: ProductCategoryKey = labelUpper.includes('PLYWOOD')
        ? 'plywood'
        : labelUpper.includes('READY')
          ? 'ready_board'
          : sheet.logType === 'round'
            ? 'round_log'
            : 'timber';

      lines.push({
        category,
        key: `${category}::${labelUpper}`,
        productName: labelUpper,
        speciesLabel: labelUpper,
        sizeLabel: row.description || '',
        pieces,
        cft,
        cbm: 0,
        sqft,
        amount
      });
    }
  }

  return lines;
}

function summarizeSheetProducts(lines: ExtractedLineItem[], sheet: MeasurementSheet): string {
  if (lines.length === 0) {
    return sheet.logType === 'round' ? 'Round Logs (Draft)' : 'Cut Timber (Draft)';
  }
  const counts = new Map<string, number>();
  for (const line of lines) {
    counts.set(line.speciesLabel, (counts.get(line.speciesLabel) || 0) + line.pieces);
  }
  const top = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([label, pcs]) => (pcs > 0 ? `${label} (${pcs} pcs)` : label));
  const extraCount = counts.size - top.length;
  return extraCount > 0 ? `${top.join(', ')} +${extraCount} more` : top.join(', ');
}

function formatMonthLabel(monthKey: string): string {
  const [yStr, mStr] = monthKey.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (!y || !m) return monthKey;
  const d = new Date(y, m - 1, 1);
  return d.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });
}

function formatDayLabel(dateKey: string): string {
  const [yStr, mStr, dStr] = dateKey.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const day = Number(dStr);
  if (!y || !m || !day) return dateKey;
  const d = new Date(y, m - 1, day);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

export function computeAnalyticsSummary(
  sheets: MeasurementSheet[],
  referenceDate: Date = new Date()
): AnalyticsSummary {
  const todayMidnight = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  ).getTime();

  let confirmedCount = 0;
  let unconfirmedCount = 0;

  let confirmedTotalAmount = 0;
  let confirmedPaidAmount = 0;
  let confirmedDueAmount = 0;
  let paidOrdersCount = 0;
  let partialOrdersCount = 0;
  let dueOrdersCount = 0;
  let toDispatchCount = 0;
  let toDispatchValue = 0;
  let toDispatchAdvance = 0;
  let dispatchedCount = 0;
  let dispatchedSalesAmount = 0;

  let unconfirmedTotalAmount = 0;
  let unconfirmedProductLines = 0;
  let unconfirmedTotalPieces = 0;
  let unconfirmedTotalCft = 0;
  let unconfirmedTotalSqft = 0;

  let totalPieces = 0;
  let totalCft = 0;
  let totalSqft = 0;

  let salesCount = 0;
  let salesAmount = 0;
  let salesPaidAmount = 0;
  let salesDueAmount = 0;
  let purchaseCount = 0;
  let purchaseAmount = 0;
  let b2bCount = 0;
  let b2bAmount = 0;
  let b2cCount = 0;
  let b2cAmount = 0;

  let confirmedMaterialTotal = 0;
  let confirmedChargesTotal = 0;
  let confirmedDiscountTotal = 0;
  let confirmedGstTotal = 0;
  let confirmedAdvanceTotal = 0;

  const confirmedOrders: ConfirmedOrderRecord[] = [];
  const unconfirmedOrders: UnconfirmedOrderRecord[] = [];

  const unconfirmedProductMap = new Map<
    string,
    UnconfirmedProductSummary & { sizeSet: Set<string>; sheetPcsMap: Map<string, { sheetName: string; customerName: string; pieces: number; amount: number }> }
  >();

  const categoryMap = new Map<ProductCategoryKey, CategoryBreakdownItem>([
    [
      'timber',
      {
        category: 'timber',
        label: 'Cut Timber',
        lineCount: 0,
        pieces: 0,
        cft: 0,
        sqft: 0,
        amount: 0,
        confirmedAmount: 0,
        unconfirmedAmount: 0,
        unconfirmedPieces: 0
      }
    ],
    [
      'ready_board',
      {
        category: 'ready_board',
        label: 'ReadyBoard',
        lineCount: 0,
        pieces: 0,
        cft: 0,
        sqft: 0,
        amount: 0,
        confirmedAmount: 0,
        unconfirmedAmount: 0,
        unconfirmedPieces: 0
      }
    ],
    [
      'plywood',
      {
        category: 'plywood',
        label: 'Plywood',
        lineCount: 0,
        pieces: 0,
        cft: 0,
        sqft: 0,
        amount: 0,
        confirmedAmount: 0,
        unconfirmedAmount: 0,
        unconfirmedPieces: 0
      }
    ],
    [
      'round_log',
      {
        category: 'round_log',
        label: 'Round Logs',
        lineCount: 0,
        pieces: 0,
        cft: 0,
        sqft: 0,
        amount: 0,
        confirmedAmount: 0,
        unconfirmedAmount: 0,
        unconfirmedPieces: 0
      }
    ]
  ]);

  const speciesMap = new Map<
    string,
    SpeciesBreakdownItem & { sheetIds: Set<string>; confirmedSheetIds: Set<string>; unconfirmedSheetIds: Set<string> }
  >();
  const customerMap = new Map<string, CustomerLedgerItem>();
  const staffMap = new Map<string, StaffPerformanceItem>();
  const dayBuckets = new Map<string, TimelineBucket>();
  const monthBuckets = new Map<string, TimelineBucket>();

  for (const sheet of sheets) {
    if (sheet.sheetMode === 'measurement') continue;
    const isConfirmed = Boolean(sheet.isConfirmed);
    const dateKey = resolveSheetDateKey(sheet);
    const monthKey = dateKey.slice(0, 7);
    const lines = extractSheetLineItems(sheet);
    const itemsSummary = summarizeSheetProducts(lines, sheet);

    const sheetPieces =
      toNum(sheet.totalPieces) > 0
        ? toNum(sheet.totalPieces)
        : lines.reduce((acc, l) => acc + l.pieces, 0);
    const sheetCft =
      toNum(sheet.totalCft) > 0
        ? toNum(sheet.totalCft)
        : lines.reduce((acc, l) => acc + l.cft, 0);
    const sheetSqft =
      toNum(sheet.totalSqft) > 0
        ? toNum(sheet.totalSqft)
        : lines.reduce((acc, l) => acc + l.sqft, 0);

    totalPieces += sheetPieces;
    totalCft += sheetCft;
    totalSqft += sheetSqft;

    const payment = resolveSheetPaymentSummary(sheet);
    const sheetAmount = payment.billTotal;

    const vType = sheet.voucherType === 'purchase' ? 'purchase' : 'sales';
    if (vType === 'purchase') {
      purchaseCount++;
      purchaseAmount += sheetAmount;
    } else {
      salesCount++;
      salesAmount += sheetAmount;
    }

    if (sheet.customerType === 'b2b') {
      b2bCount++;
      b2bAmount += sheetAmount;
    } else {
      b2cCount++;
      b2cAmount += sheetAmount;
    }

    // Customer Ledger Accumulation
    const rawCustomer = (sheet.customerName || '').trim() || 'Direct / Cash Customer';
    const rawPhone = (sheet.customerPhone || '').trim();
    const custKey = `${rawCustomer.toLowerCase()}::${rawPhone.replace(/\D/g, '').slice(-10)}`;
    const existingCust = customerMap.get(custKey) || {
      key: custKey,
      customerName: rawCustomer,
      customerPhone: rawPhone,
      customerType: sheet.customerType === 'b2b' ? 'b2b' : 'b2c',
      totalOrders: 0,
      confirmedOrders: 0,
      unconfirmedOrders: 0,
      confirmedBilled: 0,
      paidAmount: 0,
      dueAmount: 0,
      unconfirmedAmount: 0,
      lastDateKey: dateKey
    };
    existingCust.totalOrders++;
    if (!existingCust.customerPhone && rawPhone) existingCust.customerPhone = rawPhone;
    if (sheet.customerType === 'b2b') existingCust.customerType = 'b2b';
    if (dateKey > existingCust.lastDateKey) existingCust.lastDateKey = dateKey;

    // Staff Ledger Accumulation
    const staffName = (sheet.createdByName || '').trim() || 'Unassigned';
    const existingStaff = staffMap.get(staffName) || {
      staffName,
      totalSheets: 0,
      confirmedCount: 0,
      unconfirmedCount: 0,
      confirmedAmount: 0,
      collectedAmount: 0,
      dueAmount: 0
    };
    existingStaff.totalSheets++;

    // Timeline Buckets
    const ensureBucket = (map: Map<string, TimelineBucket>, key: string, label: string) => {
      let bucket = map.get(key);
      if (!bucket) {
        bucket = {
          key,
          label,
          confirmedPaid: 0,
          confirmedDue: 0,
          unconfirmedAmount: 0,
          ordersCount: 0
        };
        map.set(key, bucket);
      }
      return bucket;
    };
    const dBucket = ensureBucket(dayBuckets, dateKey, formatDayLabel(dateKey));
    const mBucket = ensureBucket(monthBuckets, monthKey, formatMonthLabel(monthKey));
    dBucket.ordersCount++;
    mBucket.ordersCount++;

    if (isConfirmed) {
      const dispStatus = resolveEffectiveDispatchStatus(sheet);
      confirmedCount++;
      confirmedTotalAmount += payment.billTotal;
      confirmedPaidAmount += payment.paidAmount;
      confirmedDueAmount += payment.dueAmount;

      if (dispStatus === 'pending') {
        toDispatchCount++;
        toDispatchValue += payment.billTotal;
        toDispatchAdvance += payment.paidAmount;
      } else {
        dispatchedCount++;
        if (vType === 'sales') {
          dispatchedSalesAmount += payment.billTotal;
        }
      }

      if (payment.status === 'paid') paidOrdersCount++;
      else if (payment.status === 'partial') partialOrdersCount++;
      else dueOrdersCount++;

      if (vType === 'sales') {
        salesPaidAmount += payment.paidAmount;
        salesDueAmount += payment.dueAmount;
      }

      const mat = resolveSheetMaterialSubtotal(sheet);
      const chg = resolveSheetChargesTotal(sheet);
      const disc = Math.max(0, toNum(sheet.discount?.amount));
      const preTax = Math.max(0, mat + chg - disc);
      const gstAmt = resolveSheetGstAmount(sheet, preTax);

      confirmedMaterialTotal += mat;
      confirmedChargesTotal += chg;
      confirmedDiscountTotal += disc;
      confirmedGstTotal += gstAmt;
      confirmedAdvanceTotal += payment.advanceAmount;

      existingCust.confirmedOrders++;
      existingCust.confirmedBilled += payment.billTotal;
      existingCust.paidAmount += payment.paidAmount;
      existingCust.dueAmount += payment.dueAmount;

      existingStaff.confirmedCount++;
      existingStaff.confirmedAmount += payment.billTotal;
      existingStaff.collectedAmount += payment.paidAmount;
      existingStaff.dueAmount += payment.dueAmount;

      dBucket.confirmedPaid += payment.paidAmount;
      dBucket.confirmedDue += payment.dueAmount;
      mBucket.confirmedPaid += payment.paidAmount;
      mBucket.confirmedDue += payment.dueAmount;

      confirmedOrders.push({
        sheet,
        payment,
        dateKey,
        itemsSummary
      });
    } else {
      unconfirmedCount++;
      unconfirmedTotalAmount += sheetAmount;
      unconfirmedProductLines += lines.length;
      unconfirmedTotalPieces += sheetPieces;
      unconfirmedTotalCft += sheetCft;
      unconfirmedTotalSqft += sheetSqft;

      existingCust.unconfirmedOrders++;
      existingCust.unconfirmedAmount += sheetAmount;
      existingStaff.unconfirmedCount++;

      dBucket.unconfirmedAmount += sheetAmount;
      mBucket.unconfirmedAmount += sheetAmount;

      const parsedDate = new Date(`${dateKey}T00:00:00`);
      const ageDays = Number.isNaN(parsedDate.getTime())
        ? 0
        : Math.max(0, Math.floor((todayMidnight - parsedDate.getTime()) / MS_PER_DAY));

      unconfirmedOrders.push({
        sheet,
        dateKey,
        estimatedValue: sheetAmount,
        productLineCount: lines.length,
        pieces: sheetPieces,
        cft: sheetCft,
        sqft: sheetSqft,
        productsPreview: itemsSummary,
        ageDays
      });

      // Aggregate Unconfirmed Products across items
      for (const line of lines) {
        let entry = unconfirmedProductMap.get(line.key);
        if (!entry) {
          entry = {
            key: line.key,
            category: line.category,
            productName: line.productName,
            ordersCount: 0,
            rowCount: 0,
            pieces: 0,
            cft: 0,
            cbm: 0,
            sqft: 0,
            amount: 0,
            sampleSizes: [],
            orderRefs: [],
            sizeSet: new Set<string>(),
            sheetPcsMap: new Map()
          };
          unconfirmedProductMap.set(line.key, entry);
        }
        entry.rowCount++;
        entry.pieces += line.pieces;
        entry.cft += line.cft;
        entry.cbm += line.cbm;
        entry.sqft += line.sqft;
        entry.amount += line.amount;
        if (line.sizeLabel) entry.sizeSet.add(line.sizeLabel);

        const prevRef = entry.sheetPcsMap.get(sheet.id) || {
          sheetName: sheet.sheetName,
          customerName: rawCustomer,
          pieces: 0,
          amount: 0
        };
        prevRef.pieces += line.pieces;
        prevRef.amount += line.amount;
        entry.sheetPcsMap.set(sheet.id, prevRef);
      }
    }

    customerMap.set(custKey, existingCust);
    staffMap.set(staffName, existingStaff);

    // Aggregate Category & Species breakdowns across ALL sheets
    for (const line of lines) {
      const cat = categoryMap.get(line.category);
      if (cat) {
        cat.lineCount++;
        cat.pieces += line.pieces;
        cat.cft += line.cft;
        cat.sqft += line.sqft;
        cat.amount += line.amount;
        if (isConfirmed) {
          cat.confirmedAmount += line.amount;
        } else {
          cat.unconfirmedAmount += line.amount;
          cat.unconfirmedPieces += line.pieces;
        }
      }

      let sp = speciesMap.get(line.speciesLabel);
      if (!sp) {
        sp = {
          species: line.speciesLabel,
          ordersCount: 0,
          confirmedCount: 0,
          unconfirmedCount: 0,
          pieces: 0,
          cft: 0,
          sqft: 0,
          amount: 0,
          sharePercent: 0,
          sheetIds: new Set<string>(),
          confirmedSheetIds: new Set<string>(),
          unconfirmedSheetIds: new Set<string>()
        };
        speciesMap.set(line.speciesLabel, sp);
      }
      sp.sheetIds.add(sheet.id);
      if (isConfirmed) sp.confirmedSheetIds.add(sheet.id);
      else sp.unconfirmedSheetIds.add(sheet.id);
      sp.pieces += line.pieces;
      sp.cft += line.cft;
      sp.sqft += line.sqft;
      sp.amount += line.amount;
    }
  }

  // Finalize Sorted Collections
  confirmedOrders.sort((a, b) => {
    const aHasDue = a.payment.dueAmount > 0.01 ? 1 : 0;
    const bHasDue = b.payment.dueAmount > 0.01 ? 1 : 0;
    if (aHasDue !== bHasDue) return bHasDue - aHasDue;
    if (aHasDue === 1 && Math.abs(b.payment.dueAmount - a.payment.dueAmount) > 0.01) {
      return b.payment.dueAmount - a.payment.dueAmount;
    }
    return b.dateKey.localeCompare(a.dateKey);
  });

  unconfirmedOrders.sort((a, b) => {
    const dCmp = b.dateKey.localeCompare(a.dateKey);
    if (dCmp !== 0) return dCmp;
    return b.estimatedValue - a.estimatedValue;
  });

  const unconfirmedProducts: UnconfirmedProductSummary[] = Array.from(unconfirmedProductMap.values())
    .map(({ sizeSet, sheetPcsMap, ...rest }) => ({
      ...rest,
      cft: round2(rest.cft * 10) / 10,
      cbm: round2(rest.cbm * 10) / 10,
      sqft: round2(rest.sqft),
      amount: round2(rest.amount),
      ordersCount: sheetPcsMap.size,
      sampleSizes: Array.from(sizeSet).slice(0, 4),
      orderRefs: Array.from(sheetPcsMap.entries())
        .map(([sheetId, info]) => ({
          sheetId,
          sheetName: info.sheetName,
          customerName: info.customerName,
          pieces: info.pieces,
          amount: round2(info.amount)
        }))
        .sort((a, b) => b.amount - a.amount || b.pieces - a.pieces)
    }))
    .sort((a, b) => b.amount - a.amount || b.pieces - a.pieces);

  const categoryBreakdown = Array.from(categoryMap.values())
    .filter((c) => c.lineCount > 0 || c.pieces > 0 || c.amount > 0)
    .map((c) => ({
      ...c,
      cft: Math.round(c.cft * 1000) / 1000,
      sqft: Math.round(c.sqft * 100) / 100,
      amount: round2(c.amount),
      confirmedAmount: round2(c.confirmedAmount),
      unconfirmedAmount: round2(c.unconfirmedAmount)
    }))
    .sort((a, b) => b.amount - a.amount || b.pieces - a.pieces);

  const totalSpeciesAmount = Array.from(speciesMap.values()).reduce((sum, s) => sum + s.amount, 0);
  const speciesBreakdown: SpeciesBreakdownItem[] = Array.from(speciesMap.values())
    .map(({ sheetIds, confirmedSheetIds, unconfirmedSheetIds, ...rest }) => ({
      ...rest,
      ordersCount: sheetIds.size,
      confirmedCount: confirmedSheetIds.size,
      unconfirmedCount: unconfirmedSheetIds.size,
      cft: Math.round(rest.cft * 1000) / 1000,
      sqft: Math.round(rest.sqft * 100) / 100,
      amount: round2(rest.amount),
      sharePercent:
        totalSpeciesAmount > 0 ? Math.round((rest.amount / totalSpeciesAmount) * 1000) / 10 : 0
    }))
    .sort((a, b) => b.amount - a.amount || b.cft - a.cft || b.pieces - a.pieces);

  const customerLedger = Array.from(customerMap.values())
    .map((c) => ({
      ...c,
      confirmedBilled: round2(c.confirmedBilled),
      paidAmount: round2(c.paidAmount),
      dueAmount: round2(c.dueAmount),
      unconfirmedAmount: round2(c.unconfirmedAmount)
    }))
    .sort(
      (a, b) =>
        b.dueAmount - a.dueAmount ||
        b.confirmedBilled - a.confirmedBilled ||
        b.unconfirmedAmount - a.unconfirmedAmount
    );

  const staffPerformance = Array.from(staffMap.values())
    .map((s) => ({
      ...s,
      confirmedAmount: round2(s.confirmedAmount),
      collectedAmount: round2(s.collectedAmount),
      dueAmount: round2(s.dueAmount)
    }))
    .sort((a, b) => b.confirmedAmount - a.confirmedAmount || b.totalSheets - a.totalSheets);

  const sortedDays = Array.from(dayBuckets.values()).sort((a, b) => a.key.localeCompare(b.key));
  const sortedMonths = Array.from(monthBuckets.values()).sort((a, b) => a.key.localeCompare(b.key));
  const useDaily = sortedDays.length <= 16;
  const timelineMode: 'daily' | 'monthly' = useDaily ? 'daily' : 'monthly';
  const timeline = (useDaily ? sortedDays.slice(-14) : sortedMonths.slice(-12)).map((b) => ({
    ...b,
    confirmedPaid: round2(b.confirmedPaid),
    confirmedDue: round2(b.confirmedDue),
    unconfirmedAmount: round2(b.unconfirmedAmount)
  }));

  const totalSheets = confirmedCount + unconfirmedCount;
  const confirmationRatePercent =
    totalSheets > 0 ? Math.round((confirmedCount / totalSheets) * 1000) / 10 : 0;
  const collectionRatePercent =
    confirmedTotalAmount > 0
      ? Math.min(100, Math.round((confirmedPaidAmount / confirmedTotalAmount) * 1000) / 10)
      : 0;
  const avgConfirmedOrderValue =
    confirmedCount > 0 ? round2(confirmedTotalAmount / confirmedCount) : 0;

  return {
    totalSheets,
    confirmedCount,
    unconfirmedCount,
    confirmationRatePercent,
    confirmedTotalAmount: round2(confirmedTotalAmount),
    confirmedPaidAmount: round2(confirmedPaidAmount),
    confirmedDueAmount: round2(confirmedDueAmount),
    collectionRatePercent,
    avgConfirmedOrderValue,
    paidOrdersCount,
    partialOrdersCount,
    dueOrdersCount,
    toDispatchCount,
    toDispatchValue: round2(toDispatchValue),
    toDispatchAdvance: round2(toDispatchAdvance),
    dispatchedCount,
    dispatchedSalesAmount: round2(dispatchedSalesAmount),
    unconfirmedTotalAmount: round2(unconfirmedTotalAmount),
    unconfirmedProductLines,
    unconfirmedDistinctProducts: unconfirmedProducts.length,
    unconfirmedTotalPieces,
    unconfirmedTotalCft: Math.round(unconfirmedTotalCft * 1000) / 1000,
    unconfirmedTotalSqft: Math.round(unconfirmedTotalSqft * 100) / 100,
    totalPieces,
    totalCft: Math.round(totalCft * 1000) / 1000,
    totalSqft: Math.round(totalSqft * 100) / 100,
    salesCount,
    salesAmount: round2(salesAmount),
    salesPaidAmount: round2(salesPaidAmount),
    salesDueAmount: round2(salesDueAmount),
    purchaseCount,
    purchaseAmount: round2(purchaseAmount),
    b2bCount,
    b2bAmount: round2(b2bAmount),
    b2cCount,
    b2cAmount: round2(b2cAmount),
    confirmedMaterialTotal: round2(confirmedMaterialTotal),
    confirmedChargesTotal: round2(confirmedChargesTotal),
    confirmedDiscountTotal: round2(confirmedDiscountTotal),
    confirmedGstTotal: round2(confirmedGstTotal),
    confirmedAdvanceTotal: round2(confirmedAdvanceTotal),
    confirmedOrders,
    unconfirmedProducts,
    unconfirmedOrders,
    categoryBreakdown,
    speciesBreakdown,
    customerLedger,
    staffPerformance,
    timelineMode,
    timeline
  };
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildAnalyticsCsv(summary: AnalyticsSummary, timeframeLabel: string): string {
  const rows: Array<Array<string | number>> = [];
  rows.push(['Hindustan Saw Mills Analytics Report', timeframeLabel]);
  rows.push(['Metric', 'Value']);
  rows.push(['Total Sheets', summary.totalSheets]);
  rows.push(['Confirmed Orders', summary.confirmedCount]);
  rows.push(['Unconfirmed Orders', summary.unconfirmedCount]);
  rows.push(['Confirmed Total Billed (INR)', summary.confirmedTotalAmount.toFixed(2)]);
  rows.push(['Confirmed Amount Paid (INR)', summary.confirmedPaidAmount.toFixed(2)]);
  rows.push(['Confirmed Amount Due (INR)', summary.confirmedDueAmount.toFixed(2)]);
  rows.push(['Collection Rate (%)', summary.collectionRatePercent.toFixed(1)]);
  rows.push(['Unconfirmed Pipeline Value (INR)', summary.unconfirmedTotalAmount.toFixed(2)]);
  rows.push(['Unconfirmed Product Pieces', summary.unconfirmedTotalPieces]);
  rows.push(['Unconfirmed Timber Volume (CFT)', summary.unconfirmedTotalCft.toFixed(3)]);
  rows.push(['Unconfirmed Sheet Area (SQFT)', summary.unconfirmedTotalSqft.toFixed(2)]);
  rows.push([]);

  rows.push(['CONFIRMED ORDERS PAYMENT LEDGER']);
  rows.push([
    'Date',
    'Sheet Name',
    'Reference',
    'Customer',
    'Phone',
    'Bill Total (INR)',
    'Paid (INR)',
    'Due (INR)',
    'Status',
    'Payment Note'
  ]);
  for (const ord of summary.confirmedOrders) {
    rows.push([
      ord.dateKey,
      ord.sheet.sheetName,
      ord.sheet.referenceNumber || '',
      ord.sheet.customerName || 'Direct Cash Customer',
      ord.sheet.customerPhone || '',
      ord.payment.billTotal.toFixed(2),
      ord.payment.paidAmount.toFixed(2),
      ord.payment.dueAmount.toFixed(2),
      ord.payment.status.toUpperCase(),
      ord.payment.paymentNote || ''
    ]);
  }
  rows.push([]);

  rows.push(['UNCONFIRMED PRODUCTS INVENTORY']);
  rows.push([
    'Category',
    'Product / Species',
    'Pending Orders',
    'Line Entries',
    'Pieces',
    'CFT',
    'SQFT',
    'Estimated Value (INR)',
    'Sample Sizes'
  ]);
  for (const prod of summary.unconfirmedProducts) {
    rows.push([
      prod.category.toUpperCase(),
      prod.productName,
      prod.ordersCount,
      prod.rowCount,
      prod.pieces,
      prod.cft.toFixed(3),
      prod.sqft.toFixed(2),
      prod.amount.toFixed(2),
      prod.sampleSizes.join('; ')
    ]);
  }

  return rows.map((r) => r.map(escapeCsvCell).join(',')).join('\r\n');
}
