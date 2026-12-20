import { assertNotServiceRoleKey } from '@hq/db/supabase';

/**
 * Configurazione del server di produzione (docs/PRODUZIONE.md §4.1). Su Vercel arrivano solo l'indirizzo del progetto
 * e la chiave PUBBLICA (publishable/anon): la service role non esiste qui e, se per errore ci fosse, si rifiuta.
 */
export interface ProdConfig {
  /** `https://<ref>.supabase.co` */
  url: string;
  /** Chiave pubblica (`sb_publishable_…` o la vecchia `anon`). */
  anonKey: string;
  /**
   * Indirizzo pubblico dell'app (`HQ_APP_URL`), senza barra finale. OBBLIGATORIO: gli indirizzi dei link di accesso non si
   * costruiscono dalla richiesta (l'intestazione Host la può scegliere chi chiama).
   */
  appUrl: string;
}

export type ProdConfigResult = { ok: true; config: ProdConfig } | { ok: false; message: string };

/** `HQ_MODE=supabase`: il server di produzione (identità dalla sessione di Supabase Auth, mai dal browser). */
export const isProductionMode = (env: Record<string, string | undefined> = process.env): boolean =>
  env.HQ_MODE === 'supabase';

const isLocalHost = (host: string): boolean =>
  host === 'localhost' || host === '127.0.0.1' || host === '[::1]';

export function prodConfigFromEnv(env: Record<string, string | undefined> = process.env): ProdConfigResult {
  const url = (env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL)?.trim();
  const anonKey = (env.SUPABASE_ANON_KEY ?? env.NEXT_PUBLIC_SUPABASE_ANON_KEY)?.trim();
  if (!url || !anonKey)
    return {
      ok: false,
      message:
        'Configurazione incompleta: servono NEXT_PUBLIC_SUPABASE_URL e NEXT_PUBLIC_SUPABASE_ANON_KEY (chiave pubblica).',
    };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, message: 'NEXT_PUBLIC_SUPABASE_URL non è un indirizzo valido.' };
  }
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocalHost(parsed.hostname)))
    return { ok: false, message: 'NEXT_PUBLIC_SUPABASE_URL deve iniziare con https://.' };
  try {
    assertNotServiceRoleKey(anonKey);
  } catch {
    return {
      ok: false,
      message:
        'La chiave configurata è la service role: non va mai su Vercel. Usa la chiave pubblica (publishable).',
    };
  }
  const raw = env.HQ_APP_URL?.trim();
  if (!raw)
    return {
      ok: false,
      message:
        'Configurazione incompleta: manca HQ_APP_URL, l’indirizzo pubblico dell’app (ad esempio https://hq.tuodominio.it). Senza, i link di accesso non possono essere costruiti in modo sicuro.',
    };
  let appUrl: string;
  try {
    const a = new URL(raw);
    if (a.protocol !== 'https:' && !(a.protocol === 'http:' && isLocalHost(a.hostname)))
      return { ok: false, message: 'HQ_APP_URL deve iniziare con https://.' };
    appUrl = a.origin;
  } catch {
    return { ok: false, message: 'HQ_APP_URL non è un indirizzo valido.' };
  }
  return { ok: true, config: { url: parsed.origin, anonKey, appUrl } };
}
