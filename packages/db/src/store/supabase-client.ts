import { createClient } from '@supabase/supabase-js';
import { HqStoreError } from './gateway.ts';

export interface SupabaseConfig {
  url: string;
  /** Chiave anon/publishable: mai la service role. */
  anonKey: string;
}

/** Legge il ruolo dal payload di un JWT, senza verificarlo (serve solo a rifiutare la service role). */
function jwtRole(token: string): string | null {
  const part = token.split('.')[1];
  if (!part) return null;
  try {
    const json = JSON.parse(
      Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'),
    );
    return typeof json.role === 'string' ? json.role : null;
  } catch {
    return null;
  }
}

/**
 * La chiave service role bypassa le RLS e non deve MAI stare nel client (app locale, browser).
 * Rifiuta sia il JWT con ruolo `service_role` sia le nuove chiavi segrete `sb_secret_...`.
 */
export function assertNotServiceRoleKey(key: string): void {
  if (key.startsWith('sb_secret_') || jwtRole(key) === 'service_role') {
    throw new HqStoreError(
      'la chiave service role non può essere usata nel client: serve la chiave anon con la sessione della persona',
      'HQ_SERVICE_ROLE',
    );
  }
}

/** Configurazione da variabili d'ambiente (`.env.local`): SUPABASE_URL e SUPABASE_ANON_KEY (o NEXT_PUBLIC_*). */
export function supabaseConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): SupabaseConfig | null {
  const url = env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = env.SUPABASE_ANON_KEY ?? env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

/** Client supabase-js con chiave anon. La sessione della persona si imposta con `client.auth.signIn...`. */
export function createSupabaseClient(config: SupabaseConfig) {
  assertNotServiceRoleKey(config.anonKey);
  return createClient(config.url, config.anonKey, {
    auth: { persistSession: true, autoRefreshToken: true },
  });
}
