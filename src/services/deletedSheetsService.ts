import { getSupabase } from '../lib/supabase';
import type { MeasurementSheet } from '../types';
import { computeSheetSummaryGrandTotal, isSystemSentinelSheetRow } from '../utils/sheetSerialization';
import { staffPinService } from './staffPinService';

export interface DeletedSheetEntry {
  id: string;
  originalSheetId: string;
  referenceNumber: string;
  sheetName: string;
  customerName: string;
  customerPhone: string;
  voucherType: 'sales' | 'purchase';
  logType: 'cut' | 'round';
  billTotal: number;
  createdByName: string;
  deletedByName: string;
  deleteSource: 'calcy' | 'ai' | 'crm' | 'db_trigger';
  deletedAt: string;
  sheetSnapshot: MeasurementSheet;
}

const LOCAL_TRASH_KEY = 'hs_deleted_sheets_trash_v1';

function readLocalTrash(): DeletedSheetEntry[] {
  try {
    const raw = localStorage.getItem(LOCAL_TRASH_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalTrash(list: DeletedSheetEntry[]): void {
  try {
    localStorage.setItem(LOCAL_TRASH_KEY, JSON.stringify(list.slice(0, 100)));
  } catch {
    // ignore storage quota errors
  }
}

function mapRowToEntry(row: Record<string, any>): DeletedSheetEntry {
  return {
    id: String(row.id),
    originalSheetId: String(row.original_sheet_id || row.sheet_snapshot?.id || ''),
    referenceNumber: String(row.reference_number || ''),
    sheetName: String(row.sheet_name || ''),
    customerName: String(row.customer_name || ''),
    customerPhone: String(row.customer_phone || ''),
    voucherType: row.voucher_type === 'purchase' ? 'purchase' : 'sales',
    logType: row.log_type === 'round' ? 'round' : 'cut',
    billTotal: Number(row.bill_total) || 0,
    createdByName: String(row.created_by_name || ''),
    deletedByName: String(row.deleted_by_name || 'Unknown'),
    deleteSource:
      row.delete_source === 'ai' || row.delete_source === 'crm' || row.delete_source === 'db_trigger'
        ? row.delete_source
        : 'calcy',
    deletedAt: String(row.deleted_at || new Date().toISOString()),
    sheetSnapshot: row.sheet_snapshot as MeasurementSheet
  };
}

export const deletedSheetsService = {
  async archiveSheet(
    sheet: MeasurementSheet,
    options?: { deletedByName?: string; source?: 'calcy' | 'ai' | 'crm' }
  ): Promise<{ ok: boolean; error?: string }> {
    if (!sheet || !sheet.id || isSystemSentinelSheetRow({ id: sheet.id, sheet_name: sheet.sheetName })) {
      return { ok: false, error: 'Cannot archive sentinel or empty sheet.' };
    }

    const session = staffPinService.getActiveSession();
    const deletedByName = (options?.deletedByName || session?.name || 'Unknown').trim() || 'Unknown';
    const deleteSource = options?.source || 'calcy';
    const billTotal = Number(computeSheetSummaryGrandTotal(sheet) ?? sheet.finalGrandTotal ?? 0) || 0;
    const nowIso = new Date().toISOString();

    const localEntry: DeletedSheetEntry = {
      id: typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `trash_${Date.now()}`,
      originalSheetId: sheet.id,
      referenceNumber: sheet.referenceNumber || '',
      sheetName: sheet.sheetName || '',
      customerName: sheet.customerName || '',
      customerPhone: sheet.customerPhone || '',
      voucherType: sheet.voucherType === 'purchase' ? 'purchase' : 'sales',
      logType: sheet.logType === 'round' ? 'round' : 'cut',
      billTotal,
      createdByName: sheet.createdByName || '',
      deletedByName,
      deleteSource,
      deletedAt: nowIso,
      sheetSnapshot: sheet
    };

    const supabase = getSupabase();
    if (!supabase) {
      writeLocalTrash([localEntry, ...readLocalTrash()]);
      return { ok: true };
    }

    const { error } = await supabase.from('deleted_sheets_trash').insert({
      id: localEntry.id,
      original_sheet_id: sheet.id,
      reference_number: localEntry.referenceNumber,
      sheet_name: localEntry.sheetName,
      customer_name: localEntry.customerName,
      customer_phone: localEntry.customerPhone,
      voucher_type: localEntry.voucherType,
      log_type: localEntry.logType,
      bill_total: billTotal,
      created_by_name: localEntry.createdByName,
      deleted_by_name: deletedByName,
      delete_source: deleteSource,
      deleted_at: nowIso,
      sheet_snapshot: sheet
    });

    if (error) {
      console.warn('Supabase archiveSheet error (storing locally):', error);
      writeLocalTrash([localEntry, ...readLocalTrash()]);
      return { ok: false, error: error.message };
    }

    return { ok: true };
  },

  async getAll(): Promise<DeletedSheetEntry[]> {
    const supabase = getSupabase();
    if (!supabase) {
      return readLocalTrash();
    }

    const { data, error } = await supabase
      .from('deleted_sheets_trash')
      .select('*')
      .order('deleted_at', { ascending: false })
      .limit(200);

    if (error) {
      console.warn('Supabase getAll deleted_sheets_trash error:', error);
      return readLocalTrash();
    }

    const cloudEntries = (data || []).map(mapRowToEntry);
    writeLocalTrash(cloudEntries);
    return cloudEntries;
  },

  async removePermanently(trashId: string): Promise<{ ok: boolean; error?: string }> {
    const supabase = getSupabase();
    writeLocalTrash(readLocalTrash().filter((e) => e.id !== trashId));

    if (!supabase) return { ok: true };

    const { error } = await supabase
      .from('deleted_sheets_trash')
      .delete()
      .eq('id', trashId);

    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true };
  }
};
