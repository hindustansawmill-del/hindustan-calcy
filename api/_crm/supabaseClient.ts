import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface CrmAuthResult {
  ok: boolean;
  status?: number;
  error?: string;
}

export interface CrmServerSupabaseResult {
  client: SupabaseClient | null;
  url: string;
  keyMode: 'service_role' | 'anon' | 'none';
  error?: string;
}

function extractBearerToken(headerValue: unknown): string {
  if (typeof headerValue !== 'string') return '';
  const match = headerValue.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

function timingSafeMatch(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Verifies the CRM API key sent via `x-api-key` or `Authorization: Bearer <key>`.
 * Fails closed with 503 if `CRM_API_KEY` is not configured on the server.
 */
export function verifyCrmApiKey(
  req: { headers?: Record<string, unknown> },
  env: NodeJS.ProcessEnv = process.env
): CrmAuthResult {
  const configuredKey = (env.CRM_API_KEY || env.HINDUSTAN_CRM_API_KEY || '').trim();
  if (!configuredKey) {
    return {
      ok: false,
      status: 503,
      error:
        'CRM API key is not configured on the server. Set CRM_API_KEY in Vercel Environment Variables.'
    };
  }

  const headers = req.headers || {};
  const headerKey =
    typeof headers['x-api-key'] === 'string' ? headers['x-api-key'].trim() : '';
  const bearerKey = extractBearerToken(headers['authorization']);
  const providedKey = headerKey || bearerKey;

  if (!providedKey || !timingSafeMatch(configuredKey, providedKey)) {
    return {
      ok: false,
      status: 401,
      error: 'Unauthorized: provide a valid x-api-key or Authorization Bearer token.'
    };
  }

  return { ok: true };
}

/**
 * Creates a non-persisting server-side Supabase client from environment variables.
 */
export function createCrmSupabaseClient(
  env: NodeJS.ProcessEnv = process.env
): CrmServerSupabaseResult {
  const url = (
    env.SUPABASE_URL ||
    env.VITE_SUPABASE_URL ||
    env.NEXT_PUBLIC_SUPABASE_URL ||
    ''
  ).trim();

  const serviceRoleKey = (
    env.SUPABASE_SERVICE_ROLE_KEY ||
    env.SUPABASE_SECRET_KEY ||
    ''
  ).trim();

  const anonKey = (
    env.SUPABASE_ANON_KEY ||
    env.VITE_SUPABASE_ANON_KEY ||
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    ''
  ).trim();

  const apiKey = serviceRoleKey || anonKey;
  const keyMode: 'service_role' | 'anon' | 'none' = serviceRoleKey
    ? 'service_role'
    : anonKey
      ? 'anon'
      : 'none';

  if (!url || !url.startsWith('http') || !apiKey) {
    return {
      client: null,
      url,
      keyMode,
      error:
        'Supabase server credentials are missing. Configure SUPABASE_URL (or VITE_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY (or VITE_SUPABASE_ANON_KEY).'
    };
  }

  const client = createClient(url, apiKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    }
  });

  return { client, url, keyMode };
}
