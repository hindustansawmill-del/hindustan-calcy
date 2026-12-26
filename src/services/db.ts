import { getSupabase, getSupabaseCredentials } from '../lib/supabase';
import { deletedSheetsService } from './deletedSheetsService';
import type { MeasurementSheet } from '../types';
import {
  UUID_REGEX,
  buildMeasurementItemInsertRows,
  buildMeasurementSheetUpsertRow,
  computeSheetSummaryGrandTotal,
  generateId,
  hasNonEmptySheetMetrics,
  hydrateMeasurementSheetFromRow,
  isSystemSentinelSheetRow,
  normalizeDefaultSheetName,
  safeJsonStringify,
  sanitizeAndComputeSheet
} from '../utils/sheetSerialization.js';

export { generateId, normalizeDefaultSheetName, sanitizeAndComputeSheet };

const LOCAL_SHEETS_KEY = 'timberpro_local_sheets';
const ACTIVE_DRAFT_KEY = 'timberpro_active_draft';
const PENDING_SYNC_KEY = 'timberpro_pending_sync_ids';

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

/**
 * Local Storage database fallback implementation with raw-string parse cache
 */
let cachedLocalSheetsRaw: string | null = null;
let cachedLocalSheetsList: MeasurementSheet[] | null = null;

function setCachedLocalSheetsJson(json: string, parsed: MeasurementSheet[]): void {
  cachedLocalSheetsRaw = json;
  cachedLocalSheetsList = parsed;
}

function getSheetCreatedMs(s: { invoiceStartedAt?: string; createdAt?: string; updatedAt?: string }): number {
  const raw = s.invoiceStartedAt || s.createdAt || s.updatedAt || '';
  const ms = raw ? new Date(raw).getTime() : 0;
  return Number.isFinite(ms) ? ms : 0;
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
        return enriched.sort((a, b) => getSheetCreatedMs(b) - getSheetCreatedMs(a));
      }
      return enriched
        .filter((s) => s.userId === userId)
        .sort((a, b) => getSheetCreatedMs(b) - getSheetCreatedMs(a));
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
        .order('created_at', { ascending: false });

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
        .filter((row) => !isSystemSentinelSheetRow(row))
        .map((row) => {
          const localCandidate = localMap.get(row.id);
          const remoteMs = row.updated_at ? new Date(row.updated_at).getTime() : 0;
          const localMs = localCandidate?.updatedAt ? new Date(localCandidate.updatedAt).getTime() : 0;
          if (pendingSet.has(row.id) && localCandidate && localMs >= remoteMs) {
            return localCandidate;
          }

          return hydrateMeasurementSheetFromRow(row, {
            localCandidate,
            mode: 'summary'
          });
        })
        .filter((s) => hasNonEmptySheetMetrics(s))
        .sort((a, b) => getSheetCreatedMs(b) - getSheetCreatedMs(a));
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

      let itemsData: Record<string, any>[] | null = null;
      const hasBackupItemsInNotes =
        typeof sheetData.notes === 'string' &&
        sheetData.notes.startsWith('__TIMBER_META__') &&
        (() => {
          try {
            const parsed = JSON.parse(sheetData.notes.slice('__TIMBER_META__'.length));
            return Array.isArray(parsed?.backupItems) && parsed.backupItems.length > 0;
          } catch {
            return false;
          }
        })();

      if (!hasBackupItemsInNotes) {
        const { data: fetchedItems, error: itemsError } = await supabase
          .from('measurement_items')
          .select('*')
          .eq('sheet_id', sheetId)
          .order('serial_number', { ascending: true });

        if (itemsError) {
          console.error('Supabase fetch items error:', itemsError);
        }
        itemsData = fetchedItems || [];
      }

      const loadedSheet = hydrateMeasurementSheetFromRow(sheetData, {
        itemsData,
        localCandidate: localSheet,
        mode: 'detail'
      });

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
      syncOrigin: sheetData.syncOrigin || 'calcy',
      ...(sheetData.isConfirmed === undefined && existingLocal?.isConfirmed ? { isConfirmed: true } : {}),
      ...(sheetData.sheetMode !== 'measurement' &&
      sheetData.paidAmount === undefined &&
      existingLocal?.paidAmount !== undefined
        ? {
            paidAmount: existingLocal.paidAmount,
            paymentMode: sheetData.paymentMode ?? existingLocal.paymentMode,
            paymentMethod: sheetData.paymentMethod ?? existingLocal.paymentMethod,
            paymentSplit: sheetData.paymentSplit ?? existingLocal.paymentSplit,
            paymentUpdatedAt: existingLocal.paymentUpdatedAt,
            paymentNote: existingLocal.paymentNote
          }
        : {}),
      ...(sheetData.sheetMode !== 'measurement' &&
      sheetData.dispatchStatus === undefined &&
      existingLocal?.dispatchStatus !== undefined
        ? {
            dispatchStatus: existingLocal.dispatchStatus,
            expectedDispatchDate: sheetData.expectedDispatchDate ?? existingLocal.expectedDispatchDate,
            dispatchedAt: sheetData.dispatchedAt ?? existingLocal.dispatchedAt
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

        // 1. Upsert Sheet Record
        const { error: sheetUpsertError } = await supabase
          .from('measurement_sheets')
          .upsert(buildMeasurementSheetUpsertRow(sanitized, dbUserId), { onConflict: 'id' });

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
        const rowsToInsert = buildMeasurementItemInsertRows(sanitized, dbUserId);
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
   * Moves a measurement sheet to the Admin Recycle Bin (`deleted_sheets_trash`)
   * with full snapshot + staff name, then removes it from active Calcy tables.
   */
  async deleteSheet(sheetId: string, userId?: string): Promise<boolean> {
    const { isConfigured } = getSupabaseCredentials();
    const supabase = getSupabase();

    // 0. Archive full sheet snapshot to Admin Recycle Bin before deleting
    if (!isSystemSentinelSheetRow({ id: sheetId })) {
      try {
        const snapshot =
          (await this.getSheetById(sheetId, userId || 'guest', 'admin')) ||
          localDb.getSheetById(sheetId, userId || 'guest', 'admin');
        if (snapshot) {
          await deletedSheetsService.archiveSheet(snapshot, { source: 'calcy' });
        }
      } catch (err) {
        console.warn('Archive sheet to Admin Recycle Bin warning:', err);
      }
    }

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
  },

  /**
   * Pushes any offline-queued local sheets up to Supabase as soon as connectivity is available.
   */
  async syncPendingSheets(): Promise<number> {
    const pendingIds = Array.from(getPendingSyncSet());
    if (pendingIds.length === 0) return 0;
    const { isConfigured } = getSupabaseCredentials();
    const supabase = getSupabase();
    if (!isConfigured || !supabase) return 0;

    let syncedCount = 0;
    for (const sheetId of pendingIds) {
      const localSheet = localDb.getSheetById(sheetId);
      if (!localSheet) {
        setPendingSync(sheetId, false);
        continue;
      }
      const res = await this.saveSheet(localSheet, localSheet.userId || 'guest');
      if (!res.error) syncedCount++;
    }
    return syncedCount;
  },

  /**
   * Subscribes to live Supabase Postgres Changes on `measurement_sheets` so edits from CRM or other devices propagate immediately.
   */
  subscribeToCloudSheetChanges(onChange: (sheetId?: string) => void): () => void {
    const { isConfigured } = getSupabaseCredentials();
    const supabase = getSupabase();
    if (!isConfigured || !supabase) {
      return () => {};
    }

    const channel = supabase
      .channel(`measurement_sheets_sync_${Date.now()}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'measurement_sheets' },
        (payload: any) => {
          const record = payload?.new || payload?.old;
          if (record && isSystemSentinelSheetRow(record)) {
            return;
          }
          onChange(typeof record?.id === 'string' ? record.id : undefined);
        }
      )
      .subscribe();

    return () => {
      try {
        supabase.removeChannel(channel);
      } catch {
        // Ignore cleanup errors
      }
    };
  }
};
