import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Safe Supabase client setup for RMED V3.
 * Reads Vite public environment variables without crashing when unset,
 * allowing safe side-by-side fallback to Firebase Firestore during migration.
 */
function isSupabaseSecretApiKey(key: string): boolean {
  const clean = String(key || '').trim();
  if (!clean) return false;
  if (/^sb_secret_/i.test(clean)) return true;
  const parts = clean.split('.');
  if (parts.length === 3) {
    try {
      const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
      const json = JSON.parse(atob(padded)) as { role?: string };
      if (json && typeof json.role === 'string' && json.role.toLowerCase() === 'service_role') {
        return true;
      }
    } catch {
      // Ignore malformed non-JWT keys
    }
  }
  return false;
}

const rawUrl = String(import.meta.env.VITE_SUPABASE_URL || '').trim();
const rawAnonKey = String(import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();
const hasForbiddenSecretKey = isSupabaseSecretApiKey(rawAnonKey);

export const SUPABASE_KEY_CONFIG_ERROR: string | null = hasForbiddenSecretKey
  ? 'مفتاح VITE_SUPABASE_ANON_KEY المضبوط حالياً هو Secret API Key (sb_secret_ / service_role) ومحظور استخدامه في المتصفح. يرجى حذفه فوراً من لوحة Supabase واستبداله بمفتاح Publishable (sb_publishable_...) أو anon العام في إعدادات Secrets.'
  : null;

if (hasForbiddenSecretKey) {
  console.warn('[SB CONFIG]', SUPABASE_KEY_CONFIG_ERROR);
}

console.log('[SB INIT]', {
  urlSet: Boolean(rawUrl),
  keySet: Boolean(rawAnonKey),
  keyType: hasForbiddenSecretKey ? 'forbidden_secret_key' : rawAnonKey ? 'public_key' : 'unset',
});

export const SUPABASE_URL = rawUrl;
export const SUPABASE_ANON_KEY = hasForbiddenSecretKey ? '' : rawAnonKey;

/**
 * Feature flag: routes all 19+ HSE collections to Supabase (PostgreSQL)
 * whenever both `VITE_SUPABASE_URL` and a safe public `VITE_SUPABASE_ANON_KEY` are configured.
 */
export const USE_SUPABASE: boolean = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY && !hasForbiddenSecretKey);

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
  if (SUPABASE_KEY_CONFIG_ERROR) {
    throw new Error(SUPABASE_KEY_CONFIG_ERROR);
  }
  if (!supabase) {
    throw new Error(
      'متغيرات Supabase غير مهيّأة (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY).',
    );
  }
  return supabase;
}
