import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Safe Supabase client setup for RMED V3.
 * Reads Vite public environment variables without crashing when unset,
 * allowing safe side-by-side fallback to Firebase Firestore during migration.
 */
const rawUrl = String(import.meta.env.VITE_SUPABASE_URL || '').trim();
const rawAnonKey = String(import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

console.log('[SB INIT]', {
  urlSet: Boolean(import.meta.env.VITE_SUPABASE_URL),
  keySet: Boolean(import.meta.env.VITE_SUPABASE_ANON_KEY),
});

export const SUPABASE_URL = rawUrl;
export const SUPABASE_ANON_KEY = rawAnonKey;

/**
 * Feature flag: routes all 19+ HSE collections to Supabase (PostgreSQL)
 * whenever both `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are configured.
 */
export const USE_SUPABASE: boolean = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

export const supabase: SupabaseClient | null = USE_SUPABASE
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    })
  : null;

export function getSupabaseClientOrThrow(): SupabaseClient {
  if (!supabase) {
    throw new Error(
      'متغيرات Supabase غير مهيّأة (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY).',
    );
  }
  return supabase;
}
