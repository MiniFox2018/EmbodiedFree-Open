import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

export const isSupabaseConfigured = Boolean(
  supabaseUrl && (supabaseAnonKey || supabaseServiceRoleKey)
);

let cachedClient: { cacheKey: string; client: SupabaseClient } | null = null;
let cachedAdminClient: { cacheKey: string; client: SupabaseClient } | null = null;

export function isSupabaseAvailable(): boolean {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || supabaseUrl || '').trim();
  const anon = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || supabaseAnonKey || '').trim();
  const service = (process.env.SUPABASE_SERVICE_ROLE_KEY || supabaseServiceRoleKey || '').trim();
  return Boolean(url && (anon || service));
}

/**
 * Returns a public/browser-safe Supabase client when environment variables are configured,
 * or null in local Seed / Offline Tactical Console mode.
 */
export function getSupabaseClient(): SupabaseClient | null {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || supabaseUrl || '').trim();
  const key = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || supabaseAnonKey || '').trim();
  if (!url || !key) {
    return null;
  }
  const isBrowser = typeof window !== 'undefined';
  const cacheKey = `${url}\0${key}\0${isBrowser ? 'browser' : 'server'}`;
  if (!cachedClient || cachedClient.cacheKey !== cacheKey) {
    cachedClient = {
      cacheKey,
      client: createClient(url, key, {
        auth: {
          persistSession: isBrowser,
          autoRefreshToken: isBrowser,
        },
      }),
    };
  }
  return cachedClient.client;
}

/**
 * Returns a server-only Supabase admin client backed strictly by `SUPABASE_SERVICE_ROLE_KEY`
 * (bypasses RLS for trusted backend sync; never falls back to anon key silently).
 */
export function getSupabaseAdminClient(): SupabaseClient | null {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || supabaseUrl || '').trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || supabaseServiceRoleKey || '').trim();
  if (!url || !key) {
    return null;
  }
  const cacheKey = `${url}\0${key}`;
  if (!cachedAdminClient || cachedAdminClient.cacheKey !== cacheKey) {
    cachedAdminClient = {
      cacheKey,
      client: createClient(url, key, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      }),
    };
  }
  return cachedAdminClient.client;
}

export const supabaseAdmin: SupabaseClient | null =
  supabaseUrl && supabaseServiceRoleKey
    ? getSupabaseAdminClient()
    : null;
