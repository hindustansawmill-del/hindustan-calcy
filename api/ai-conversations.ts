import { UUID_REGEX } from '../src/utils/sheetSerialization.js';
import { createCrmSupabaseClient } from './_crm/supabaseClient.js';
import {
  getAiTenantId,
  readAiJsonBody,
  setAiCorsHeaders,
  verifyStaffPinServerSide
} from './_ai/shared.js';

function getQueryParam(req: any, key: string): string {
  const raw = req.query?.[key];
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw) && typeof raw[0] === 'string') return raw[0];
  try {
    return new URL(req.url || '/', 'http://localhost').searchParams.get(key) || '';
  } catch {
    return '';
  }
}

function isMissingTableError(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('ai_conversations') && (msg.includes('does not exist') || msg.includes('could not find'))
  );
}

/**
 * Persistent conversation storage for Calcy AI (`ai_conversations` table).
 * Scoped by `(tenant_id, staff_name)` and verified via server-side staff PIN check.
 * If the `ai_conversations` table hasn't been created in Supabase yet, returns
 * `{ ok: true, storage: 'local', tableMissing: true }` so the UI seamlessly uses localStorage.
 */
export default async function handler(req: any, res: any) {
  setAiCorsHeaders(res);

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const sb = createCrmSupabaseClient();
  if (!sb.client) {
    return res.status(200).json({
      ok: true,
      storage: 'local',
      tableMissing: false,
      conversations: []
    });
  }
  const supabase = sb.client;
  const tenantId = getAiTenantId();

  const body = req.method === 'GET' ? null : await readAiJsonBody(req);
  if (req.method !== 'GET' && body === null) {
    return res.status(400).json({ ok: false, error: 'Invalid JSON request body.' });
  }

  const staffParam = getQueryParam(req, 'staffName').trim();
  const staffAuth = await verifyStaffPinServerSide(supabase, req, body || { staffName: staffParam });
  if (!staffAuth.ok) {
    return res.status(staffAuth.status || 401).json({
      ok: false,
      error: staffAuth.error || 'Invalid staff PIN session.'
    });
  }
  const staffName = staffAuth.staffName;

  if (req.method === 'GET') {
    const requestedId = getQueryParam(req, 'id').trim();
    if (requestedId) {
      if (!UUID_REGEX.test(requestedId)) {
        return res.status(400).json({ ok: false, error: 'Invalid conversation UUID.' });
      }
      const { data, error } = await supabase
        .from('ai_conversations')
        .select('id, title, messages, seen_sheet_ids, created_at, updated_at')
        .eq('id', requestedId)
        .eq('tenant_id', tenantId)
        .eq('staff_name', staffName)
        .maybeSingle();

      if (error) {
        if (isMissingTableError(error)) {
          return res.status(200).json({ ok: true, storage: 'local', tableMissing: true, conversation: null });
        }
        return res.status(502).json({ ok: false, error: error.message });
      }
      if (!data) {
        return res.status(404).json({ ok: false, error: 'Conversation not found.' });
      }
      return res.status(200).json({
        ok: true,
        storage: 'cloud',
        conversation: {
          id: data.id,
          title: data.title,
          messages: Array.isArray(data.messages) ? data.messages : [],
          knownSheetIds: Array.isArray(data.seen_sheet_ids) ? data.seen_sheet_ids : [],
          createdAt: data.created_at,
          updatedAt: data.updated_at
        }
      });
    }

    const { data, error } = await supabase
      .from('ai_conversations')
      .select('id, title, messages, seen_sheet_ids, created_at, updated_at')
      .eq('tenant_id', tenantId)
      .eq('staff_name', staffName)
      .order('updated_at', { ascending: false })
      .limit(50);

    if (error) {
      if (isMissingTableError(error)) {
        return res.status(200).json({ ok: true, storage: 'local', tableMissing: true, conversations: [] });
      }
      return res.status(502).json({ ok: false, error: error.message });
    }

    return res.status(200).json({
      ok: true,
      storage: 'cloud',
      conversations: (data || []).map((row: any) => ({
        id: row.id,
        title: String(row.title || 'Untitled Chat'),
        messages: Array.isArray(row.messages) ? row.messages : [],
        knownSheetIds: Array.isArray(row.seen_sheet_ids) ? row.seen_sheet_ids : [],
        messageCount: Array.isArray(row.messages) ? row.messages.length : 0,
        createdAt: row.created_at,
        updatedAt: row.updated_at
      }))
    });
  }

  if (req.method === 'POST') {
    const convId = typeof body?.id === 'string' && UUID_REGEX.test(body.id.trim()) ? body.id.trim() : '';
    if (!convId) {
      return res.status(400).json({ ok: false, error: 'Valid conversation UUID `id` is required.' });
    }
    const title = String(body?.title || 'New Chat').trim().slice(0, 80) || 'New Chat';
    const messages = Array.isArray(body?.messages) ? body.messages.slice(-120) : [];
    const seenSheetIds = Array.isArray(body?.knownSheetIds)
      ? body.knownSheetIds
          .map((v: any) => String(v || '').trim().toLowerCase())
          .filter((v: string) => UUID_REGEX.test(v))
          .slice(-40)
      : [];
    const now = new Date().toISOString();

    const { error } = await supabase
      .from('ai_conversations')
      .upsert(
        {
          id: convId,
          tenant_id: tenantId,
          staff_name: staffName,
          title,
          messages,
          seen_sheet_ids: seenSheetIds,
          updated_at: now
        },
        { onConflict: 'id' }
      );

    if (error) {
      if (isMissingTableError(error)) {
        return res.status(200).json({ ok: true, storage: 'local', tableMissing: true });
      }
      return res.status(502).json({ ok: false, error: error.message });
    }

    return res.status(200).json({
      ok: true,
      storage: 'cloud',
      id: convId,
      updatedAt: now
    });
  }

  if (req.method === 'DELETE') {
    const convId = (getQueryParam(req, 'id') || String(body?.id || '')).trim();
    if (!UUID_REGEX.test(convId)) {
      return res.status(400).json({ ok: false, error: 'Valid conversation UUID `id` is required.' });
    }

    const { error } = await supabase
      .from('ai_conversations')
      .delete()
      .eq('id', convId)
      .eq('tenant_id', tenantId)
      .eq('staff_name', staffName);

    if (error) {
      if (isMissingTableError(error)) {
        return res.status(200).json({ ok: true, storage: 'local', tableMissing: true });
      }
      return res.status(502).json({ ok: false, error: error.message });
    }

    return res.status(200).json({ ok: true, storage: 'cloud', deletedId: convId });
  }

  return res.status(405).json({ ok: false, error: 'Method not allowed' });
}
