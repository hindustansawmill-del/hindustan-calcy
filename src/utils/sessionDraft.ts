import type { ReadyBoardSize, SheetBrand } from '../types';

export type AppNavView = 'dashboard' | 'calculator' | 'sales' | 'purchase' | 'customers' | 'measurement_sheets' | 'analytics' | 'ai' | 'settings';

export type CalcStepValue = 1 | 3 | 4 | 5 | 6 | 7 | 8 | 12 | 15;

export interface CalculatorSessionState {
  sheetId: string;
  sheetMode?: 'invoice' | 'measurement';
  currentStep: CalcStepValue;
  roundLogStage: 'entry' | 'sorting' | 'pricing';
  invoiceNo?: string;
  eWayBillNo?: string;
  invoiceDate?: string;
  discountMode?: 'target_payable' | 'rupees' | 'percentage';
  targetPayableAmount?: string;
  hasProceededPastStep1?: boolean;
  isSheetPersisted?: boolean;
  scrollY?: number;
}

export interface CutQuickEntryDraft {
  sheetId?: string;
  selectedWoodOption: string;
  customWoodType: string;
  selectedTeakGrade: string;
  selectedBrand: SheetBrand;
  selectedReadyBoardSize: ReadyBoardSize;
  quickLength: string;
  quickWidth: string;
  quickThickness: string;
  quickPieces: string;
  quickRate: string;
  quickRateUnit: 'CFT' | 'SQFT' | 'RFT';
  quickSheetRateUnit: 'SQFT' | 'PCS';
  quickRateCft: string;
  quickRateSqft: string;
  quickRateRft: string;
}

export interface RoundQuickEntryDraft {
  sheetId?: string;
  quickGirth: string;
  quickGirthInPart: string;
  quickLength: string;
  selectedWoodOption: string;
  customWoodType: string;
}

export interface HistoryFilterDraft {
  searchQuery: string;
  filterOption: 'all' | 'confirmed' | 'unconfirmed' | 'today' | 'week' | 'month';
  sortBy: 'newest' | 'oldest' | 'cft_desc' | 'pieces_desc';
  visibleLimit: number;
  sheetLogType?: 'cut' | 'round';
  voucherFilter?: 'all' | 'sales' | 'purchase';
}

const ACTIVE_VIEW_KEY = 'timberpro_active_view';
const CALC_SESSION_KEY = 'timberpro_calc_session';
const CUT_QUICK_DRAFT_KEY = 'timberpro_cut_quick_draft';
const ROUND_QUICK_DRAFT_KEY = 'timberpro_round_quick_draft';
const HISTORY_FILTER_KEY = 'timberpro_history_filters';
const MEASUREMENT_LOG_TYPE_KEY = 'timberpro_measurement_log_type';

const VALID_VIEWS: ReadonlySet<string> = new Set([
  'dashboard',
  'calculator',
  'sales',
  'purchase',
  'customers',
  'measurement_sheets',
  'analytics',
  'ai',
  'settings'
]);

const VALID_STEPS: ReadonlySet<string | number> = new Set([
  1, 3, 4, 5, 6, 7, 8, 12, 15
]);

function readStorageJson<T>(key: string): T | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeStorageJson(key: string, value: unknown): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors for lightweight UI draft persistence
  }
}

function removeStorageKey(key: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(key);
  } catch {
    // Ignore storage removal errors
  }
}

export function loadActiveView(): AppNavView | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(ACTIVE_VIEW_KEY);
    if (raw === 'history') return 'sales';
    return raw && VALID_VIEWS.has(raw) ? (raw as AppNavView) : null;
  } catch {
    return null;
  }
}

export function saveActiveView(view: AppNavView): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(ACTIVE_VIEW_KEY, view);
  } catch {
    // Ignore storage quota errors
  }
}

export function isValidCalcStep(step: unknown): step is CalcStepValue {
  return VALID_STEPS.has(step as string | number);
}

export function loadCalcSession(): CalculatorSessionState | null {
  const parsed = readStorageJson<CalculatorSessionState>(CALC_SESSION_KEY);
  if (!parsed || typeof parsed !== 'object' || !parsed.sheetId) return null;
  const restoredStep = isValidCalcStep(parsed.currentStep) ? parsed.currentStep : 1;
  // Normalize legacy Order Type (1) / Bill To (3) / Log Type (5) steps into unified Step 1
  const normalizedStep: CalcStepValue =
    restoredStep === 3 || restoredStep === 5 ? 1 : restoredStep;
  return {
    ...parsed,
    currentStep: normalizedStep,
    roundLogStage:
      parsed.roundLogStage === 'sorting' || parsed.roundLogStage === 'pricing'
        ? parsed.roundLogStage
        : 'entry'
  };
}

export function saveCalcSession(session: CalculatorSessionState): void {
  writeStorageJson(CALC_SESSION_KEY, session);
}

export function clearCalcSession(): void {
  removeStorageKey(CALC_SESSION_KEY);
}

export function loadCutQuickDraft(sheetId?: string): CutQuickEntryDraft | null {
  const parsed = readStorageJson<CutQuickEntryDraft>(CUT_QUICK_DRAFT_KEY);
  if (!parsed || typeof parsed !== 'object') return null;
  if (sheetId && parsed.sheetId && parsed.sheetId !== sheetId) return null;
  return parsed;
}

export function saveCutQuickDraft(draft: CutQuickEntryDraft): void {
  writeStorageJson(CUT_QUICK_DRAFT_KEY, draft);
}

export function clearCutQuickDraft(): void {
  removeStorageKey(CUT_QUICK_DRAFT_KEY);
}

export function loadRoundQuickDraft(sheetId?: string): RoundQuickEntryDraft | null {
  const parsed = readStorageJson<RoundQuickEntryDraft>(ROUND_QUICK_DRAFT_KEY);
  if (!parsed || typeof parsed !== 'object') return null;
  if (sheetId && parsed.sheetId && parsed.sheetId !== sheetId) return null;
  return parsed;
}

export function saveRoundQuickDraft(draft: RoundQuickEntryDraft): void {
  writeStorageJson(ROUND_QUICK_DRAFT_KEY, draft);
}

export function clearRoundQuickDraft(): void {
  removeStorageKey(ROUND_QUICK_DRAFT_KEY);
}

export function clearAllCalculatorSession(): void {
  clearCalcSession();
  clearCutQuickDraft();
  clearRoundQuickDraft();
}

export function loadHistoryFilterDraft(): HistoryFilterDraft | null {
  return readStorageJson<HistoryFilterDraft>(HISTORY_FILTER_KEY);
}

export function saveHistoryFilterDraft(draft: HistoryFilterDraft): void {
  writeStorageJson(HISTORY_FILTER_KEY, draft);
}

export function loadMeasurementLogType(): 'cut' | 'round' {
  try {
    if (typeof localStorage === 'undefined') return 'cut';
    return localStorage.getItem(MEASUREMENT_LOG_TYPE_KEY) === 'round' ? 'round' : 'cut';
  } catch {
    return 'cut';
  }
}

export function saveMeasurementLogType(logType: 'cut' | 'round'): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(MEASUREMENT_LOG_TYPE_KEY, logType);
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Registers `pagehide`, `beforeunload`, and `visibilitychange` (hidden) listeners
 * so pending in-memory drafts flush synchronously before a browser refresh.
 */
export function attachPageHideFlush(flush: () => void): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }
  const handleVisibility = () => {
    if (document.visibilityState === 'hidden') {
      flush();
    }
  };
  window.addEventListener('pagehide', flush);
  window.addEventListener('beforeunload', flush);
  document.addEventListener('visibilitychange', handleVisibility);
  return () => {
    window.removeEventListener('pagehide', flush);
    window.removeEventListener('beforeunload', flush);
    document.removeEventListener('visibilitychange', handleVisibility);
  };
}
