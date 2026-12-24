import type { MeasurementSheet } from '../src/types/index.js';
import {
  isSystemSentinelSheetRow,
  parseSheetNotesMeta,
  sanitizeAndComputeSheet
} from '../src/utils/sheetSerialization.js';
import { createCrmSupabaseClient } from './_crm/supabaseClient.js';
import {
  archiveSheetToTrashServerSide,
  buildComputedSheetDraftFromAiInput,
  fetchSheetDetailForAi,
  formatINR,
  isSheetRowSentinelOrInvalid,
  persistAiSheetToSupabase,
  readAiJsonBody,
  setAiCorsHeaders,
  validateAndComputePaymentUpdate,
  verifyStaffPinServerSide,
  type PendingAiAction
} from './_ai/shared.js';

function appendAuditNote(existingNote: string | undefined, entry: string): string {
  const base = (existingNote || '').trim();
  if (!base) return entry;
  return `${base} | ${entry}`;
}

export default async function handler(req: any, res: any) {
  setAiCorsHeaders(res);

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const body = await readAiJsonBody(req);
  if (!body || !body.pendingAction || typeof body.pendingAction !== 'object') {
    return res.status(400).json({ ok: false, error: 'Missing valid pendingAction payload.' });
  }

  const action = body.pendingAction as PendingAiAction;
  const payload = action.payload && typeof action.payload === 'object' ? action.payload : {};

  const sb = createCrmSupabaseClient();
  if (!sb.client) {
    return res.status(503).json({ ok: false, error: sb.error || 'Supabase is not configured on the server.' });
  }
  const supabase = sb.client;

  // Verify active staff PIN server-side (do not blindly trust client staffName)
  const staffAuth = await verifyStaffPinServerSide(supabase, req, body);
  if (!staffAuth.ok) {
    return res.status(staffAuth.status || 401).json({
      ok: false,
      error: staffAuth.error || 'Invalid staff PIN session.'
    });
  }
  const staffName = staffAuth.staffName;
  const nowIso = new Date().toISOString();

  // 1. CREATE SHEET (Measurement Only / Sawn Timber / Round Logs)
  if (action.type === 'create_sheet') {
    const built = buildComputedSheetDraftFromAiInput(payload, staffName);
    if (built.error) {
      return res.status(400).json({ ok: false, error: built.error });
    }
    const { error } = await persistAiSheetToSupabase(supabase, built.sheet, true);
    if (error) {
      return res.status(502).json({ ok: false, error });
    }
    return res.status(200).json({
      ok: true,
      sheetId: built.sheet.id,
      summary: `Created ${built.sheet.sheetName} (${built.sheet.referenceNumber})`,
      result: {
        id: built.sheet.id,
        referenceNumber: built.sheet.referenceNumber,
        sheetMode: built.sheet.sheetMode || 'invoice',
        logType: built.sheet.logType || 'cut',
        grandTotal: built.sheet.finalGrandTotal
      }
    });
  }

  // All remaining actions operate on an existing sheet with strict UUID + optimistic locking
  const sheetId = String(payload.sheetId || action.targetSheetId || '').trim();
  if (isSheetRowSentinelOrInvalid(sheetId)) {
    return res.status(400).json({ ok: false, error: 'Missing or invalid target sheetId.' });
  }

  if (!action.expectedUpdatedAt || typeof action.expectedUpdatedAt !== 'string') {
    return res.status(400).json({
      ok: false,
      error: 'Missing optimistic lock timestamp (expectedUpdatedAt). Please regenerate the confirmation card.'
    });
  }

  const { sheet: existing, notFound, error: fetchErr } = await fetchSheetDetailForAi(supabase, sheetId);
  if (fetchErr) {
    return res.status(502).json({ ok: false, error: fetchErr });
  }
  if (notFound || !existing) {
    return res.status(404).json({ ok: false, error: 'Target sheet no longer exists.' });
  }

  // Optimistic concurrency check: reject if modified since proposal was rendered
  if (
    existing.updatedAt &&
    new Date(existing.updatedAt).getTime() !== new Date(action.expectedUpdatedAt).getTime()
  ) {
    return res.status(409).json({
      ok: false,
      error: 'This sheet was modified after the preview was generated. Please ask Calcy AI again to refresh.'
    });
  }

  // 2. RECORD PAYMENT
  if (action.type === 'record_payment') {
    if (existing.sheetMode === 'measurement') {
      return res.status(400).json({ ok: false, error: 'Cannot record payment on a Measurement Only sheet.' });
    }
    const calc = validateAndComputePaymentUpdate(existing, payload);
    if (calc.error) {
      return res.status(400).json({ ok: false, error: calc.error });
    }

    const modeNote =
      calc.paymentMode === 'credit'
        ? 'Credit'
        : calc.paymentMethod === 'split' && calc.paymentSplit
          ? `Split: Cash ${formatINR(calc.paymentSplit.cash)}, UPI ${formatINR(calc.paymentSplit.upi)}, Bank ${formatINR(calc.paymentSplit.bank)}`
          : `Paid by ${(calc.paymentMethod || 'cash').toUpperCase()}`;

    const userNote = typeof payload.paymentNote === 'string' ? payload.paymentNote.trim() : '';
    const auditLine = `Confirmed via Calcy AI by ${staffName}`;
    const mergedNote = appendAuditNote(userNote || modeNote, auditLine);

    const updated: MeasurementSheet = sanitizeAndComputeSheet(
      {
        ...existing,
        paymentMode: calc.paymentMode,
        paymentMethod: calc.paymentMethod,
        paymentSplit: calc.paymentSplit,
        paidAmount: calc.paidAmount,
        advanceAmount: calc.advanceAmount,
        paymentUpdatedAt: nowIso,
        paymentNote: mergedNote,
        syncOrigin: 'calcy',
        syncUpdatedAt: nowIso
      },
      existing.userId || 'public'
    );

    const { error } = await persistAiSheetToSupabase(supabase, updated, false);
    if (error) return res.status(502).json({ ok: false, error });

    return res.status(200).json({
      ok: true,
      sheetId: updated.id,
      summary: `Payment updated on ${updated.referenceNumber || updated.sheetName}: ${formatINR(calc.paidAmount)} paid, ${formatINR(calc.dueAmount)} due.`,
      result: { id: updated.id, paidAmount: calc.paidAmount, dueAmount: calc.dueAmount }
    });
  }

  // 3. CONFIRM / UNCONFIRM SHEET
  if (action.type === 'confirm_sheet') {
    if (existing.sheetMode === 'measurement') {
      return res.status(400).json({ ok: false, error: 'Measurement Only sheets cannot be confirmed as invoices.' });
    }
    const nextConfirmed = Boolean(payload.isConfirmed);
    const auditLine = `${nextConfirmed ? 'Confirmed' : 'Unconfirmed'} via Calcy AI by ${staffName}`;
    const updated: MeasurementSheet = sanitizeAndComputeSheet(
      {
        ...existing,
        isConfirmed: nextConfirmed,
        paymentNote: appendAuditNote(existing.paymentNote, auditLine),
        syncOrigin: 'calcy',
        syncUpdatedAt: nowIso
      },
      existing.userId || 'public'
    );

    const { error } = await persistAiSheetToSupabase(supabase, updated, false);
    if (error) return res.status(502).json({ ok: false, error });

    return res.status(200).json({
      ok: true,
      sheetId: updated.id,
      summary: `${updated.referenceNumber || updated.sheetName} marked as ${nextConfirmed ? 'Confirmed' : 'Pending / Unconfirmed'}.`,
      result: { id: updated.id, isConfirmed: nextConfirmed }
    });
  }

  // 4. UPDATE CUSTOMER ON SHEET
  if (action.type === 'update_customer') {
    const nextGstin = typeof payload.gstin === 'string' ? payload.gstin.trim().toUpperCase() : existing.customerGstin || '';
    const updated: MeasurementSheet = sanitizeAndComputeSheet(
      {
        ...existing,
        customerName: typeof payload.customerName === 'string' && payload.customerName.trim() ? payload.customerName.trim() : existing.customerName,
        customerPhone: typeof payload.customerPhone === 'string' ? payload.customerPhone.trim() : existing.customerPhone,
        customerAddress: typeof payload.billToAddress === 'string' ? payload.billToAddress.trim() : existing.customerAddress,
        consigneeAddress: typeof payload.shipToAddress === 'string' && payload.shipToAddress.trim() ? payload.shipToAddress.trim() : existing.consigneeAddress,
        customerGstin: nextGstin,
        customerType: nextGstin ? 'b2b' : existing.customerType,
        notes: appendAuditNote(existing.notes, `Customer updated via Calcy AI by ${staffName}`),
        syncOrigin: 'calcy',
        syncUpdatedAt: nowIso
      },
      existing.userId || 'public'
    );

    const { error } = await persistAiSheetToSupabase(supabase, updated, false);
    if (error) return res.status(502).json({ ok: false, error });

    return res.status(200).json({
      ok: true,
      sheetId: updated.id,
      summary: `Customer details updated on ${updated.referenceNumber || updated.sheetName}.`,
      result: { id: updated.id }
    });
  }

  // 5. DELETE SHEET (strictly limited to measurement-only or unconfirmed enquiries)
  if (action.type === 'delete_sheet') {
    // Re-check directly against the live Supabase row right before deleting
    const { data: liveRow, error: liveErr } = await supabase
      .from('measurement_sheets')
      .select('id, sheet_name, notes, updated_at')
      .eq('id', existing.id)
      .maybeSingle();

    if (liveErr) return res.status(502).json({ ok: false, error: liveErr.message });
    if (!liveRow || isSystemSentinelSheetRow(liveRow)) {
      return res.status(404).json({ ok: false, error: 'Target sheet no longer exists.' });
    }
    if (
      liveRow.updated_at &&
      new Date(liveRow.updated_at).getTime() !== new Date(action.expectedUpdatedAt).getTime()
    ) {
      return res.status(409).json({
        ok: false,
        error: 'This sheet was modified right before deleting. Please refresh and try again.'
      });
    }

    const { meta: liveMeta } = parseSheetNotesMeta(liveRow.notes);
    const liveIsMeasurement = liveMeta?.sheetMode === 'measurement';
    const liveIsConfirmed = Boolean(liveMeta?.isConfirmed);
    if (liveIsConfirmed && !liveIsMeasurement) {
      return res.status(403).json({
        ok: false,
        error: 'Deleting confirmed invoices via AI is blocked for safety.'
      });
    }

    const archiveRes = await archiveSheetToTrashServerSide(supabase, existing, staffName, 'ai');
    if (archiveRes.error) {
      return res.status(502).json({
        ok: false,
        error: `Could not move sheet to Admin Recycle Bin: ${archiveRes.error}`
      });
    }

    const { error: delItemsErr } = await supabase
      .from('measurement_items')
      .delete()
      .eq('sheet_id', existing.id);
    if (delItemsErr) return res.status(502).json({ ok: false, error: delItemsErr.message });

    const { error: delSheetErr } = await supabase
      .from('measurement_sheets')
      .delete()
      .eq('id', existing.id);
    if (delSheetErr) return res.status(502).json({ ok: false, error: delSheetErr.message });

    return res.status(200).json({
      ok: true,
      sheetId: existing.id,
      summary: `Deleted ${existing.referenceNumber || existing.sheetName}.`,
      result: { id: existing.id, deleted: true, deletedBy: staffName }
    });
  }

  return res.status(400).json({ ok: false, error: `Unsupported action type: ${String(action.type)}` });
}
