import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  MeasurementSheet,
  MeasurementSheetSubSplit,
  SubInvoiceMeta,
  TransportPermitLetterData
} from '../src/types/index.js';
import {
  computeAnalyticsSummary,
  filterSheetsByTimeframe,
  type AnalyticsTimeframe
} from '../src/utils/analytics.js';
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
  parseSheetNotesMeta
} from '../src/utils/sheetSerialization.js';
import {
  buildSubMeasurementSheet,
  getDefaultSubInvoiceNo,
  getSelectableLogRows
} from '../src/utils/subInvoice.js';
import {
  buildInitialPermitLetterDraft,
  formatPermitDate,
  formatPermitTime
} from '../src/utils/transportPermitLetter.js';
import { archiveSheetToTrashServerSide, validateAndComputePaymentUpdate } from './_ai/shared.js';
import {
  applyCrmPayloadToSheet,
  buildCrmCustomerList,
  toCrmSheetDto
} from './_crm/dto.js';
import { CALCY_HELP_MARKDOWN, buildCrmManifest } from './_crm/manifest.js';
import { createCrmSupabaseClient, verifyCrmApiKey } from './_crm/supabaseClient.js';

function setCorsHeaders(res: any): void {
  const allowedOrigin = process.env.CRM_ALLOWED_ORIGIN || '*';
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, x-api-key, Authorization'
  );
  res.setHeader('Cache-Control', 'no-store');
}

function getQueryParam(req: any, key: string): string {
  const raw = req.query?.[key];
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw) && typeof raw[0] === 'string') return raw[0];
  try {
    const parsedUrl = new URL(req.url || '/', 'http://localhost');
    return parsedUrl.searchParams.get(key) || '';
  } catch {
    return '';
  }
}

function resolvePublicBaseUrl(req: any): string {
  const envUrl = (process.env.CALCY_PUBLIC_URL || process.env.PUBLIC_APP_URL || '').trim();
  if (envUrl) return envUrl.replace(/\/+$/, '');
  const host = typeof req.headers?.host === 'string' ? req.headers.host.trim() : '';
  if (!host) return '';
  const protoHeader =
    typeof req.headers?.['x-forwarded-proto'] === 'string'
      ? req.headers['x-forwarded-proto'].split(',')[0].trim()
      : 'https';
  return `${protoHeader}://${host}`;
}

function resolveRoute(req: any): { resource: string; id: string; action: string } {
  const queryResource = getQueryParam(req, 'resource').trim().toLowerCase();
  const queryId = getQueryParam(req, 'id').trim();
  const queryAction = getQueryParam(req, 'action').trim().toLowerCase();
  if (queryResource) {
    return { resource: queryResource, id: queryId, action: queryAction };
  }

  let pathname = '/';
  try {
    pathname = new URL(req.url || '/', 'http://localhost').pathname;
  } catch {
    pathname = String(req.url || '/').split('?')[0];
  }

  const segments = pathname.split('/').filter(Boolean);
  const crmIdx = segments.findIndex((s) => s.toLowerCase() === 'crm');
  const tail = crmIdx >= 0 ? segments.slice(crmIdx + 1) : [];
  if (tail.length === 0) {
    return { resource: 'health', id: '', action: '' };
  }
  return {
    resource: tail[0].toLowerCase(),
    id: tail[1] || '',
    action: (tail[2] || '').toLowerCase()
  };
}

function checkOptimisticLock(
  sheet: MeasurementSheet,
  expectedUpdatedAt: unknown,
  res: any,
  baseUrl: string
): boolean {
  if (typeof expectedUpdatedAt !== 'string' || !expectedUpdatedAt.trim()) {
    return true;
  }
  const expectedMs = new Date(expectedUpdatedAt).getTime();
  const actualMs = new Date(sheet.updatedAt).getTime();
  if (!Number.isNaN(expectedMs) && Math.abs(actualMs - expectedMs) > 1) {
    res.status(409).json({
      success: false,
      error: 'Sheet was updated more recently in Calcy. Fetch the latest version and retry.',
      latestSheet: toCrmSheetDto(sheet, {
        includeItems: true,
        includeAttachments: false,
        publicBaseUrl: baseUrl
      })
    });
    return false;
  }
  return true;
}

function sanitizeSubInvoiceMeta(raw: any): SubInvoiceMeta | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const pickStr = (val: unknown): string | undefined =>
    typeof val === 'string' && val.trim() !== '' ? val.trim() : undefined;
  const meta: SubInvoiceMeta = {};
  const invoiceNo = pickStr(raw.invoiceNo);
  const gstNumber = pickStr(raw.gstNumber);
  const billOfEntryNo = pickStr(raw.billOfEntryNo);
  const boeDate = pickStr(raw.boeDate);
  const motorVehicleNo = pickStr(raw.motorVehicleNo);
  const containerNo = pickStr(raw.containerNo);
  if (invoiceNo) meta.invoiceNo = invoiceNo;
  if (gstNumber) meta.gstNumber = gstNumber;
  if (billOfEntryNo) meta.billOfEntryNo = billOfEntryNo;
  if (boeDate) meta.boeDate = boeDate;
  if (motorVehicleNo) meta.motorVehicleNo = motorVehicleNo;
  if (containerNo) meta.containerNo = containerNo;
  if (typeof raw.isImported === 'boolean') meta.isImported = raw.isImported;
  return Object.keys(meta).length > 0 ? meta : undefined;
}

async function readJsonBody(req: any): Promise<Record<string, any> | null> {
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
  const rawText = Buffer.concat(chunks).toString('utf8').trim();
  if (!rawText) return {};
  try {
    return JSON.parse(rawText) as Record<string, any>;
  } catch {
    return null;
  }
}

function parsePositiveInt(raw: string, fallback: number, max: number): number {
  if (!raw || !raw.trim()) return fallback;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.min(max, Math.floor(num));
}

async function fetchSheetsFromSupabase(
  supabase: SupabaseClient,
  options: {
    sinceIso?: string;
    orderAsc?: boolean;
    includeEmpty?: boolean;
  } = {}
): Promise<{ sheets: MeasurementSheet[]; error?: string }> {
  const PAGE_SIZE = 1000;
  const allRows: Record<string, any>[] = [];
  let from = 0;

  while (true) {
    let query = supabase
      .from('measurement_sheets')
      .select('*')
      .neq('id', STAFF_PINS_SENTINEL_ID)
      .neq('id', SYSTEM_VISITORS_SENTINEL_ID)
      .order('updated_at', { ascending: Boolean(options.orderAsc) })
      .range(from, from + PAGE_SIZE - 1);

    if (options.sinceIso) {
      query = query.gte('updated_at', options.sinceIso);
    }

    const { data, error } = await query;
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
    .filter(
      (s) =>
        Boolean(options.includeEmpty) ||
        hasNonEmptySheetMetrics(s) ||
        (s.syncOrigin === 'crm' && Boolean(s.customerName || s.sheetName))
    );

  return { sheets };
}

async function fetchSingleSheetById(
  supabase: SupabaseClient,
  sheetId: string
): Promise<{ sheet: MeasurementSheet | null; notFound?: boolean; error?: string }> {
  const { data: row, error: sheetError } = await supabase
    .from('measurement_sheets')
    .select('*')
    .eq('id', sheetId)
    .maybeSingle();

  if (sheetError) {
    return { sheet: null, error: sheetError.message };
  }
  if (!row || isSystemSentinelSheetRow(row)) {
    return { sheet: null, notFound: true };
  }

  const { meta } = parseSheetNotesMeta(row.notes);
  const hasBackupItems = Array.isArray(meta?.backupItems) && meta.backupItems.length > 0;
  let itemsData: Record<string, any>[] | null = null;

  if (!hasBackupItems) {
    const { data: fetchedItems, error: itemsErr } = await supabase
      .from('measurement_items')
      .select('*')
      .eq('sheet_id', sheetId)
      .order('serial_number', { ascending: true });
    if (itemsErr) {
      return { sheet: null, error: itemsErr.message };
    }
    itemsData = fetchedItems || [];
  }

  return {
    sheet: hydrateMeasurementSheetFromRow(row, {
      itemsData,
      mode: 'detail'
    })
  };
}

async function persistSheetToSupabase(
  supabase: SupabaseClient,
  sheet: MeasurementSheet,
  replaceItems: boolean
): Promise<{ error?: string }> {
  const dbUserId = sheet.userId && UUID_REGEX.test(sheet.userId) ? sheet.userId : null;
  const upsertRow = buildMeasurementSheetUpsertRow(sheet, dbUserId);

  const { error: upsertErr } = await supabase
    .from('measurement_sheets')
    .upsert(upsertRow, { onConflict: 'id' });

  if (upsertErr) {
    return { error: upsertErr.message };
  }

  if (replaceItems) {
    const { error: delErr } = await supabase
      .from('measurement_items')
      .delete()
      .eq('sheet_id', sheet.id);
    if (delErr) {
      return { error: delErr.message };
    }

    const itemRows = buildMeasurementItemInsertRows(sheet, dbUserId);
    if (itemRows.length > 0) {
      const { error: insErr } = await supabase
        .from('measurement_items')
        .insert(itemRows);
      if (insErr) {
        return { error: insErr.message };
      }
    }
  }

  return {};
}

async function handleHealth(req: any, res: any) {
  if (req.method !== 'GET') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }
  const authCheck = verifyCrmApiKey(req);
  const sbCheck = createCrmSupabaseClient();

  let dbConnected: boolean | undefined;
  let dbError: string | undefined;
  if (authCheck.ok && sbCheck.client) {
    const { error } = await sbCheck.client
      .from('measurement_sheets')
      .select('id')
      .limit(1);
    dbConnected = !error;
    if (error) dbError = error.message;
  }

  return res.status(200).json({
    success: true,
    service: 'hindustan-calcy-crm-api',
    authenticated: authCheck.ok,
    authConfigured: authCheck.status !== 503,
    supabaseConfigured: Boolean(sbCheck.client),
    ...(authCheck.ok ? { keyMode: sbCheck.keyMode, dbConnected, ...(dbError ? { dbError } : {}) } : {}),
    serverTime: new Date().toISOString()
  });
}

async function handleSheetsCollection(req: any, res: any, supabase: SupabaseClient) {
  const baseUrl = resolvePublicBaseUrl(req);

  if (req.method === 'GET') {
    const sinceRaw = getQueryParam(req, 'since').trim();
    let sinceIso = '';
    if (sinceRaw) {
      const parsed = new Date(sinceRaw);
      if (Number.isNaN(parsed.getTime())) {
        return res.status(400).json({
          success: false,
          error: 'Invalid `since` timestamp. Use ISO-8601 (e.g. 2026-12-16T00:00:00.000Z).'
        });
      }
      sinceIso = parsed.toISOString();
    }

    const orderAsc = getQueryParam(req, 'order').toLowerCase() === 'asc' || Boolean(sinceIso);
    const includeEmpty = getQueryParam(req, 'includeEmpty').toLowerCase() === 'true';
    const includeItems = getQueryParam(req, 'includeItems').toLowerCase() !== 'false';
    const includeAttachments = getQueryParam(req, 'includeAttachments').toLowerCase() === 'true';

    const { sheets, error } = await fetchSheetsFromSupabase(supabase, {
      sinceIso: sinceIso || undefined,
      orderAsc,
      includeEmpty
    });
    if (error) {
      return res.status(502).json({ success: false, error });
    }

    const confirmedFilter = getQueryParam(req, 'confirmed').trim().toLowerCase();
    const paymentStatusFilter = getQueryParam(req, 'paymentStatus').trim().toLowerCase();
    const logTypeFilter = getQueryParam(req, 'logType').trim().toLowerCase();
    const voucherTypeFilter = getQueryParam(req, 'voucherType').trim().toLowerCase();
    const customerTypeFilter = getQueryParam(req, 'customerType').trim().toLowerCase();
    const phoneDigitsFilter = getQueryParam(req, 'phone').replace(/\D/g, '');
    const searchQuery = getQueryParam(req, 'search').trim().toLowerCase();

    const mapped = sheets
      .map((s) => toCrmSheetDto(s, { includeItems, includeAttachments, publicBaseUrl: baseUrl }))
      .filter((dto) => {
        if (confirmedFilter === 'true' && !dto.payment.isConfirmed) return false;
        if (confirmedFilter === 'false' && dto.payment.isConfirmed) return false;
        if (paymentStatusFilter && dto.payment.status !== paymentStatusFilter) return false;
        if (logTypeFilter && dto.logType !== logTypeFilter) return false;
        if (voucherTypeFilter && dto.voucherType !== voucherTypeFilter) return false;
        if (customerTypeFilter && dto.customer.type !== customerTypeFilter) return false;
        if (phoneDigitsFilter) {
          const cDigits = dto.customer.phone.replace(/\D/g, '');
          const conDigits = dto.consignee.phone.replace(/\D/g, '');
          if (!cDigits.includes(phoneDigitsFilter) && !conDigits.includes(phoneDigitsFilter)) {
            return false;
          }
        }
        if (searchQuery) {
          const haystack = [
            dto.id,
            dto.sheetName,
            dto.referenceNumber,
            dto.projectName,
            dto.customer.name,
            dto.customer.phone,
            dto.customer.gstin,
            dto.consignee.name
          ]
            .join(' ')
            .toLowerCase();
          if (!haystack.includes(searchQuery)) return false;
        }
        return true;
      });

    const limit = Math.max(1, parsePositiveInt(getQueryParam(req, 'limit'), 100, 500));
    const offset = parsePositiveInt(getQueryParam(req, 'offset'), 0, 100000);
    const paged = mapped.slice(offset, offset + limit);

    return res.status(200).json({
      success: true,
      count: paged.length,
      total: mapped.length,
      limit,
      offset,
      hasMore: offset + paged.length < mapped.length,
      serverTime: new Date().toISOString(),
      sheets: paged
    });
  }

  if (req.method === 'POST') {
    const body = await readJsonBody(req);
    if (body === null) {
      return res.status(400).json({ success: false, error: 'Malformed JSON body.' });
    }

    const providedId = typeof body.id === 'string' ? body.id.trim() : '';
    if (providedId && !UUID_REGEX.test(providedId)) {
      return res.status(400).json({ success: false, error: 'Provided id must be a valid UUID.' });
    }
    const targetId = providedId || generateId();
    if (
      targetId === STAFF_PINS_SENTINEL_ID ||
      targetId === SYSTEM_VISITORS_SENTINEL_ID
    ) {
      return res.status(400).json({ success: false, error: 'Reserved sheet id is not allowed.' });
    }

    const existingCheck = providedId ? await fetchSingleSheetById(supabase, providedId) : null;
    if (existingCheck?.error) {
      return res.status(502).json({ success: false, error: existingCheck.error });
    }
    if (existingCheck?.sheet) {
      return res.status(409).json({
        success: false,
        error: `Sheet with id ${providedId} already exists. Use PATCH /api/crm/sheets/${providedId} to edit it.`
      });
    }

    const applied = applyCrmPayloadToSheet(null, body, { idOverride: targetId, userId: 'crm' });
    if (applied.error || !applied.sheet) {
      return res.status(400).json({ success: false, error: applied.error || 'Invalid sheet data.' });
    }

    const saveRes = await persistSheetToSupabase(supabase, applied.sheet, true);
    if (saveRes.error) {
      return res.status(502).json({ success: false, error: saveRes.error });
    }

    return res.status(201).json({
      success: true,
      sheet: toCrmSheetDto(applied.sheet, {
        includeItems: true,
        includeAttachments: false,
        publicBaseUrl: baseUrl
      })
    });
  }

  return res.status(405).json({ success: false, error: 'Method not allowed' });
}

async function handleSheetById(
  req: any,
  res: any,
  supabase: SupabaseClient,
  sheetId: string
) {
  if (!UUID_REGEX.test(sheetId)) {
    return res.status(400).json({ success: false, error: 'Invalid sheet UUID.' });
  }
  if (
    sheetId === STAFF_PINS_SENTINEL_ID ||
    sheetId === SYSTEM_VISITORS_SENTINEL_ID
  ) {
    return res.status(404).json({ success: false, error: 'Sheet not found.' });
  }

  const baseUrl = resolvePublicBaseUrl(req);

  if (req.method === 'GET') {
    const { sheet, notFound, error } = await fetchSingleSheetById(supabase, sheetId);
    if (error) return res.status(502).json({ success: false, error });
    if (notFound || !sheet) return res.status(404).json({ success: false, error: 'Sheet not found.' });

    const includeAttachments = getQueryParam(req, 'includeAttachments').toLowerCase() === 'true';
    const includeItems = getQueryParam(req, 'includeItems').toLowerCase() !== 'false';
    return res.status(200).json({
      success: true,
      sheet: toCrmSheetDto(sheet, { includeItems, includeAttachments, publicBaseUrl: baseUrl })
    });
  }

  if (req.method === 'PATCH' || req.method === 'PUT') {
    const body = await readJsonBody(req);
    if (body === null) {
      return res.status(400).json({ success: false, error: 'Malformed JSON body.' });
    }

    const currentRes = await fetchSingleSheetById(supabase, sheetId);
    if (currentRes.error) {
      return res.status(502).json({ success: false, error: currentRes.error });
    }
    if (currentRes.notFound || !currentRes.sheet) {
      return res.status(404).json({ success: false, error: 'Sheet not found.' });
    }

    if (!checkOptimisticLock(currentRes.sheet, body.expectedUpdatedAt, res, baseUrl)) {
      return;
    }

    const applied = applyCrmPayloadToSheet(currentRes.sheet, body, { idOverride: sheetId });
    if (applied.error || !applied.sheet) {
      return res.status(400).json({ success: false, error: applied.error || 'Invalid update payload.' });
    }

    const saveRes = await persistSheetToSupabase(supabase, applied.sheet, applied.itemsModified);
    if (saveRes.error) {
      return res.status(502).json({ success: false, error: saveRes.error });
    }

    return res.status(200).json({
      success: true,
      sheet: toCrmSheetDto(applied.sheet, {
        includeItems: true,
        includeAttachments: false,
        publicBaseUrl: baseUrl
      })
    });
  }

  if (req.method === 'DELETE') {
    const currentRes = await fetchSingleSheetById(supabase, sheetId);
    if (currentRes.error) {
      return res.status(502).json({ success: false, error: currentRes.error });
    }
    if (currentRes.notFound || !currentRes.sheet) {
      return res.status(404).json({ success: false, error: 'Sheet not found.' });
    }

    const archiveRes = await archiveSheetToTrashServerSide(
      supabase,
      currentRes.sheet,
      typeof req.headers?.['x-staff-name'] === 'string' && req.headers['x-staff-name'].trim()
        ? req.headers['x-staff-name'].trim()
        : 'CRM API',
      'crm'
    );
    if (archiveRes.error) {
      return res.status(502).json({
        success: false,
        error: `Could not archive sheet to Admin Recycle Bin: ${archiveRes.error}`
      });
    }

    const { error: itemDelErr } = await supabase
      .from('measurement_items')
      .delete()
      .eq('sheet_id', sheetId);
    if (itemDelErr) {
      return res.status(502).json({ success: false, error: itemDelErr.message });
    }

    const { error: sheetDelErr } = await supabase
      .from('measurement_sheets')
      .delete()
      .eq('id', sheetId);
    if (sheetDelErr) {
      return res.status(502).json({ success: false, error: sheetDelErr.message });
    }

    return res.status(200).json({
      success: true,
      deletedId: sheetId
    });
  }

  return res.status(405).json({ success: false, error: 'Method not allowed' });
}

async function handleSync(req: any, res: any, supabase: SupabaseClient) {
  if (req.method !== 'GET') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }

  const sinceRaw = getQueryParam(req, 'since').trim();
  const overlapSec = parsePositiveInt(getQueryParam(req, 'overlapSeconds'), 0, 86400);
  let effectiveSinceIso: string | undefined;

  if (sinceRaw) {
    const parsed = new Date(sinceRaw);
    if (Number.isNaN(parsed.getTime())) {
      return res.status(400).json({
        success: false,
        error: 'Invalid `since` timestamp. Use ISO-8601 (e.g. 2026-12-16T00:00:00.000Z).'
      });
    }
    effectiveSinceIso = new Date(parsed.getTime() - overlapSec * 1000).toISOString();
  }

  const includeItems = getQueryParam(req, 'includeItems').toLowerCase() !== 'false';
  const includeAttachments = getQueryParam(req, 'includeAttachments').toLowerCase() === 'true';
  const includeEmpty = getQueryParam(req, 'includeEmpty').toLowerCase() === 'true';
  const limit = Math.max(1, parsePositiveInt(getQueryParam(req, 'limit'), 100, 500));
  const offset = parsePositiveInt(getQueryParam(req, 'offset'), 0, 100000);

  const { sheets, error } = await fetchSheetsFromSupabase(supabase, {
    sinceIso: effectiveSinceIso,
    orderAsc: true,
    includeEmpty
  });
  if (error) {
    return res.status(502).json({ success: false, error });
  }

  const baseUrl = resolvePublicBaseUrl(req);
  const dtos = sheets.map((s) =>
    toCrmSheetDto(s, { includeItems, includeAttachments, publicBaseUrl: baseUrl })
  );
  const paged = dtos.slice(offset, offset + limit);
  const serverTime = new Date().toISOString();
  const lastSheetUpdatedAt = paged.length > 0 ? paged[paged.length - 1].updatedAt : sinceRaw || serverTime;

  return res.status(200).json({
    success: true,
    count: paged.length,
    total: dtos.length,
    offset,
    limit,
    hasMore: offset + paged.length < dtos.length,
    nextSince: offset + paged.length < dtos.length ? lastSheetUpdatedAt : serverTime,
    serverTime,
    sheets: paged
  });
}

async function handleCustomers(req: any, res: any, supabase: SupabaseClient) {
  if (req.method !== 'GET') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }

  const { sheets, error } = await fetchSheetsFromSupabase(supabase, { includeEmpty: true });
  if (error) {
    return res.status(502).json({ success: false, error });
  }

  const searchQuery = getQueryParam(req, 'search').trim().toLowerCase();
  const phoneFilter = getQueryParam(req, 'phone').replace(/\D/g, '');
  const typeFilter = getQueryParam(req, 'customerType').trim().toLowerCase();
  const hasDueFilter = getQueryParam(req, 'hasDue').trim().toLowerCase();

  const customers = buildCrmCustomerList(sheets).filter((c) => {
    if (typeFilter && c.customerType !== typeFilter) return false;
    if (hasDueFilter === 'true' && c.dueAmount <= 0.01) return false;
    if (hasDueFilter === 'false' && c.dueAmount > 0.01) return false;
    if (phoneFilter && !c.customerPhone.replace(/\D/g, '').includes(phoneFilter)) return false;
    if (searchQuery) {
      const hay = `${c.customerName} ${c.customerPhone} ${c.gstin} ${c.address}`.toLowerCase();
      if (!hay.includes(searchQuery)) return false;
    }
    return true;
  });

  const limit = Math.max(1, parsePositiveInt(getQueryParam(req, 'limit'), 100, 500));
  const offset = parsePositiveInt(getQueryParam(req, 'offset'), 0, 100000);
  const paged = customers.slice(offset, offset + limit);

  return res.status(200).json({
    success: true,
    count: paged.length,
    total: customers.length,
    limit,
    offset,
    hasMore: offset + paged.length < customers.length,
    customers: paged
  });
}

async function handleAnalytics(req: any, res: any, supabase: SupabaseClient) {
  if (req.method !== 'GET') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }

  const { sheets, error } = await fetchSheetsFromSupabase(supabase);
  if (error) {
    return res.status(502).json({ success: false, error });
  }

  const tfRaw = getQueryParam(req, 'timeframe').trim().toLowerCase();
  const allowedTf: AnalyticsTimeframe[] = ['all', 'today', '7d', '30d', 'month'];
  const timeframe: AnalyticsTimeframe = allowedTf.includes(tfRaw as AnalyticsTimeframe)
    ? (tfRaw as AnalyticsTimeframe)
    : 'all';

  const voucherRaw = getQueryParam(req, 'voucher').trim().toLowerCase();
  let scoped = filterSheetsByTimeframe(sheets, timeframe);
  if (voucherRaw === 'sales' || voucherRaw === 'purchase') {
    scoped = scoped.filter((s) => (s.voucherType || 'sales') === voucherRaw);
  }

  const summary = computeAnalyticsSummary(scoped);
  const baseUrl = resolvePublicBaseUrl(req);

  return res.status(200).json({
    success: true,
    timeframe,
    voucher: voucherRaw || 'all',
    serverTime: new Date().toISOString(),
    analytics: {
      ...summary,
      confirmedOrders: summary.confirmedOrders.map((ord) => ({
        dateKey: ord.dateKey,
        itemsSummary: ord.itemsSummary,
        payment: ord.payment,
        sheet: toCrmSheetDto(ord.sheet, { includeItems: false, publicBaseUrl: baseUrl })
      })),
      unconfirmedOrders: summary.unconfirmedOrders.map((ord) => ({
        ...ord,
        sheet: toCrmSheetDto(ord.sheet, { includeItems: false, publicBaseUrl: baseUrl })
      }))
    }
  });
}

async function handleSheetAction(
  req: any,
  res: any,
  supabase: SupabaseClient,
  sheetId: string,
  action: string
) {
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method not allowed. Use POST.' });
  }
  if (!UUID_REGEX.test(sheetId)) {
    return res.status(400).json({ success: false, error: 'Invalid sheet UUID.' });
  }
  if (
    sheetId === STAFF_PINS_SENTINEL_ID ||
    sheetId === SYSTEM_VISITORS_SENTINEL_ID
  ) {
    return res.status(404).json({ success: false, error: 'Sheet not found.' });
  }

  const body = await readJsonBody(req);
  if (body === null) {
    return res.status(400).json({ success: false, error: 'Malformed JSON body.' });
  }

  const baseUrl = resolvePublicBaseUrl(req);
  const currentRes = await fetchSingleSheetById(supabase, sheetId);
  if (currentRes.error) {
    return res.status(502).json({ success: false, error: currentRes.error });
  }
  if (currentRes.notFound || !currentRes.sheet) {
    return res.status(404).json({ success: false, error: 'Sheet not found.' });
  }

  const sheet = currentRes.sheet;
  if (!checkOptimisticLock(sheet, body.expectedUpdatedAt, res, baseUrl)) {
    return;
  }

  const now = new Date().toISOString();

  if (action === 'payment') {
    const computed = validateAndComputePaymentUpdate(sheet, body);
    if (computed.error) {
      return res.status(400).json({ success: false, error: computed.error });
    }

    const staffTag =
      typeof body.staffName === 'string' && body.staffName.trim()
        ? `Recorded via API by ${body.staffName.trim()}`
        : '';
    const incomingNote = typeof body.paymentNote === 'string' ? body.paymentNote.trim() : '';
    const mergedNoteParts = [sheet.paymentNote || '', incomingNote, staffTag]
      .map((s) => s.trim())
      .filter(Boolean);
    const mergedNote = mergedNoteParts.length > 0 ? mergedNoteParts.join(' | ') : sheet.paymentNote;

    const updated: MeasurementSheet = {
      ...sheet,
      paymentMode: computed.paymentMode,
      paymentMethod: computed.paymentMethod,
      paymentSplit: computed.paymentSplit,
      paidAmount: computed.paidAmount,
      advanceAmount: computed.advanceAmount,
      paymentUpdatedAt: now,
      ...(mergedNote ? { paymentNote: mergedNote } : {}),
      syncOrigin: 'crm',
      syncUpdatedAt: now,
      updatedAt: now
    };

    const saveRes = await persistSheetToSupabase(supabase, updated, false);
    if (saveRes.error) {
      return res.status(502).json({ success: false, error: saveRes.error });
    }

    return res.status(200).json({
      success: true,
      payment: {
        billTotal: computed.billTotal,
        paidAmount: computed.paidAmount,
        dueAmount: computed.dueAmount,
        paymentMode: computed.paymentMode,
        paymentMethod: computed.paymentMethod || null,
        paymentSplit: computed.paymentSplit || null
      },
      sheet: toCrmSheetDto(updated, {
        includeItems: true,
        includeAttachments: false,
        publicBaseUrl: baseUrl
      })
    });
  }

  if (action === 'confirm') {
    if (body.isConfirmed !== undefined && typeof body.isConfirmed !== 'boolean') {
      return res.status(400).json({ success: false, error: '`isConfirmed` must be a boolean.' });
    }
    const nextConfirmed = body.isConfirmed !== undefined ? body.isConfirmed : true;
    const staffTag =
      typeof body.staffName === 'string' && body.staffName.trim()
        ? `${nextConfirmed ? 'Confirmed' : 'Unconfirmed'} via API by ${body.staffName.trim()}`
        : '';
    const mergedNote = staffTag
      ? [sheet.paymentNote || '', staffTag].filter(Boolean).join(' | ')
      : sheet.paymentNote;

    const updated: MeasurementSheet = {
      ...sheet,
      isConfirmed: nextConfirmed,
      ...(mergedNote ? { paymentNote: mergedNote } : {}),
      syncOrigin: 'crm',
      syncUpdatedAt: now,
      updatedAt: now
    };

    const saveRes = await persistSheetToSupabase(supabase, updated, false);
    if (saveRes.error) {
      return res.status(502).json({ success: false, error: saveRes.error });
    }

    return res.status(200).json({
      success: true,
      isConfirmed: nextConfirmed,
      sheet: toCrmSheetDto(updated, {
        includeItems: true,
        includeAttachments: false,
        publicBaseUrl: baseUrl
      })
    });
  }

  if (action === 'letter') {
    const draft = buildInitialPermitLetterDraft(sheet, sheet.proformaExportData);
    const pickStr = (val: unknown, fallback?: string): string =>
      typeof val === 'string' && val.trim() !== '' ? val.trim() : fallback || '';

    const formPassDate = pickStr(body.formPassDate, draft.formPassDate);
    const whenceDate = pickStr(body.whenceDate, formPassDate || draft.whenceDate);
    const letter: TransportPermitLetterData = {
      ...draft,
      attached: typeof body.attached === 'boolean' ? body.attached : true,
      passANo: pickStr(body.passANo, draft.passANo),
      privateDepot: pickStr(body.privateDepot, draft.privateDepot),
      toPlace: pickStr(body.toPlace, draft.toPlace),
      issuedToNameAddress: pickStr(body.issuedToNameAddress, draft.issuedToNameAddress),
      whenceLocation: pickStr(body.whenceLocation, draft.whenceLocation),
      whenceDate,
      route: pickStr(body.route, draft.route),
      vehicleNo: pickStr(body.vehicleNo, draft.vehicleNo),
      checkPost: pickStr(body.checkPost, draft.checkPost),
      timeAllowed: pickStr(body.timeAllowed, draft.timeAllowed),
      formPassNo: pickStr(body.formPassNo, draft.formPassNo),
      formPassDate,
      produceDescription: pickStr(body.produceDescription, draft.produceDescription),
      permitCreatedDate: pickStr(body.permitCreatedDate, formatPermitDate(now)),
      permitCreatedTime: pickStr(body.permitCreatedTime, formatPermitTime(now)),
      station: pickStr(body.station, draft.station),
      updatedAt: now
    };

    const updated: MeasurementSheet = {
      ...sheet,
      transportPermitLetter: letter,
      proformaExportData: {
        ...(sheet.proformaExportData || {}),
        transportPermitLetter: letter
      },
      syncOrigin: 'crm',
      syncUpdatedAt: now,
      updatedAt: now
    };

    const saveRes = await persistSheetToSupabase(supabase, updated, false);
    if (saveRes.error) {
      return res.status(502).json({ success: false, error: saveRes.error });
    }

    return res.status(200).json({
      success: true,
      transportPermitLetter: letter,
      sheet: toCrmSheetDto(updated, {
        includeItems: true,
        includeAttachments: false,
        publicBaseUrl: baseUrl
      })
    });
  }

  if (action === 'sub-invoice') {
    const selectableRows = getSelectableLogRows(sheet);
    if (selectableRows.length < 2) {
      return res.status(400).json({
        success: false,
        error: 'Sheet must contain at least 2 logs/rows to split into sub-invoices.'
      });
    }

    const rawIds = Array.isArray(body.selectedItemIds) ? body.selectedItemIds : [];
    const validRowIds = new Set(selectableRows.map((r) => r.id));
    const selectedItemIds = Array.from(
      new Set(rawIds.map((v) => String(v || '').trim()).filter((v) => validRowIds.has(v)))
    );

    if (selectedItemIds.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Provide at least 1 valid row/log ID in `selectedItemIds`.',
        availableItemIds: selectableRows.map((r) => ({ id: r.id, title: r.primaryTitle }))
      });
    }
    if (selectedItemIds.length >= selectableRows.length) {
      return res.status(400).json({
        success: false,
        error: 'At least 1 row/log must remain unselected for the second sub-invoice.'
      });
    }

    const selectedMeta = sanitizeSubInvoiceMeta(body.selectedMeta) || {
      invoiceNo: getDefaultSubInvoiceNo(sheet, 'selected')
    };
    if (!selectedMeta.invoiceNo) {
      selectedMeta.invoiceNo = getDefaultSubInvoiceNo(sheet, 'selected');
    }

    const remainingMeta = sanitizeSubInvoiceMeta(body.remainingMeta) || {
      invoiceNo: getDefaultSubInvoiceNo(sheet, 'remaining')
    };
    if (!remainingMeta.invoiceNo) {
      remainingMeta.invoiceNo = getDefaultSubInvoiceNo(sheet, 'remaining');
    }

    const split: MeasurementSheetSubSplit = {
      selectedItemIds,
      createdAt: now,
      selectedMeta,
      remainingMeta
    };

    const subA = buildSubMeasurementSheet(sheet, split, 'selected');
    const subB = buildSubMeasurementSheet(sheet, split, 'remaining');

    const updated: MeasurementSheet = {
      ...sheet,
      subInvoiceSplit: split,
      syncOrigin: 'crm',
      syncUpdatedAt: now,
      updatedAt: now
    };

    const saveRes = await persistSheetToSupabase(supabase, updated, false);
    if (saveRes.error) {
      return res.status(502).json({ success: false, error: saveRes.error });
    }

    return res.status(200).json({
      success: true,
      subInvoiceSplit: split,
      subInvoices: {
        selected: toCrmSheetDto(subA, { includeItems: true, includeAttachments: false, publicBaseUrl: baseUrl }),
        remaining: toCrmSheetDto(subB, { includeItems: true, includeAttachments: false, publicBaseUrl: baseUrl })
      },
      sheet: toCrmSheetDto(updated, {
        includeItems: true,
        includeAttachments: false,
        publicBaseUrl: baseUrl
      })
    });
  }

  if (action === 'imported') {
    if (body.isImported !== undefined && typeof body.isImported !== 'boolean') {
      return res.status(400).json({ success: false, error: '`isImported` must be a boolean.' });
    }
    const nextImported = body.isImported !== undefined ? body.isImported : !sheet.isImported;

    const updated: MeasurementSheet = {
      ...sheet,
      isImported: nextImported,
      syncOrigin: 'crm',
      syncUpdatedAt: now,
      updatedAt: now
    };

    const saveRes = await persistSheetToSupabase(supabase, updated, false);
    if (saveRes.error) {
      return res.status(502).json({ success: false, error: saveRes.error });
    }

    return res.status(200).json({
      success: true,
      isImported: nextImported,
      sheet: toCrmSheetDto(updated, {
        includeItems: true,
        includeAttachments: false,
        publicBaseUrl: baseUrl
      })
    });
  }

  return res.status(404).json({
    success: false,
    error: `Unknown sheet action "${action}". Available: payment, confirm, letter, sub-invoice, imported.`
  });
}

async function handleManifest(req: any, res: any) {
  if (req.method !== 'GET') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }
  return res.status(200).json(buildCrmManifest());
}

async function handleHelp(req: any, res: any) {
  if (req.method !== 'GET') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }
  const format = getQueryParam(req, 'format').trim().toLowerCase();
  const accept = String(req.headers?.accept || '').toLowerCase();
  if (format === 'markdown' || format === 'md' || format === 'text' || (format !== 'json' && accept.includes('text/markdown'))) {
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    return res.status(200).send(CALCY_HELP_MARKDOWN);
  }
  return res.status(200).json({
    success: true,
    app: 'calcy',
    format: 'markdown',
    title: 'Hindustan Calcy — Reference Guide',
    markdown: CALCY_HELP_MARKDOWN
  });
}

export default async function handler(req: any, res: any) {
  setCorsHeaders(res);

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const { resource, id, action } = resolveRoute(req);

  if (resource === 'health') {
    return handleHealth(req, res);
  }

  const auth = verifyCrmApiKey(req);
  if (!auth.ok) {
    return res.status(auth.status || 401).json({ success: false, error: auth.error });
  }

  if (resource === 'manifest') {
    return handleManifest(req, res);
  }
  if (resource === 'help') {
    return handleHelp(req, res);
  }

  const sb = createCrmSupabaseClient();
  if (!sb.client) {
    return res.status(503).json({ success: false, error: sb.error });
  }

  try {
    if (resource === 'sheets') {
      if (id && action) {
        return await handleSheetAction(req, res, sb.client, id, action);
      }
      if (id) {
        return await handleSheetById(req, res, sb.client, id);
      }
      return await handleSheetsCollection(req, res, sb.client);
    }
    if (resource === 'sync') {
      return await handleSync(req, res, sb.client);
    }
    if (resource === 'customers') {
      return await handleCustomers(req, res, sb.client);
    }
    if (resource === 'analytics') {
      return await handleAnalytics(req, res, sb.client);
    }

    return res.status(404).json({
      success: false,
      error: `Unknown CRM API resource "${resource}". Available: health, manifest, help, sheets, sheets/:id, sheets/:id/{payment,confirm,letter,sub-invoice,imported}, sync, customers, analytics.`
    });
  } catch (err: any) {
    console.error('CRM API unhandled error:', err);
    return res.status(500).json({
      success: false,
      error: err?.message || 'Internal CRM API error'
    });
  }
}
