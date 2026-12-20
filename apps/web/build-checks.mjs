/**
 * Controlli della build di `apps/web` (decisione 324), in JavaScript semplice perché li carica `next.config.ts` prima
 * di qualunque trascrizione dei pacchetti interni.
 */

/** Il ruolo dentro un JWT (`role`), o null se la chiave non è un JWT leggibile. */
export function jwtRoleOf(key) {
  const parts = String(key).split('.');
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return typeof payload?.role === 'string' ? payload.role : null;
  } catch {
    return null;
  }
}

/** Vero se la chiave sembra una service-role / secret key (JWT con role=service_role o prefisso `sb_secret_`). */
export function looksLikeServiceRoleKey(key) {
  const k = String(key ?? '').trim();
  return k.startsWith('sb_secret_') || jwtRoleOf(k) === 'service_role';
}

/**
 * `NEXT_PUBLIC_*` finisce nel codice che arriva al browser: se per errore ci va la chiave segreta, la build deve
 * fallire PRIMA di pubblicarla, con un messaggio che dice cosa fare.
 */
export function assertPublicSupabaseKey(env) {
  const key = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (key && looksLikeServiceRoleKey(key))
    throw new Error(
      'NEXT_PUBLIC_SUPABASE_ANON_KEY contiene una chiave SEGRETA (service role o sb_secret_…): le variabili NEXT_PUBLIC_ ' +
        'finiscono nel browser di chiunque. Metti la chiave PUBBLICA (publishable, sb_publishable_…) e, se quella ' +
        'segreta è stata usata in un deploy, ruotala subito dalla dashboard di Supabase.',
    );
}

/**
 * La funzione `/api/hq/*` (e le route di accesso) non deve portarsi dietro i sorgenti del simulatore (PGlite, Drive su
 * disco, Claude finto, bot e telefono finti) né i test: in produzione non girano mai (lo prova `prod/imports.test.ts`).
 */
export const TRACING_EXCLUDES = {
  '/api/hq/**': [
    './server/runtime.ts',
    './server/backend.ts',
    './server/fake-*.ts',
    './server/**/*.test.ts',
    './server/**/test-support.ts',
    './src/**/*.test.ts',
    './src/**/*.test.tsx',
    './screenshots/**',
    '../../packages/runtime/**',
    '../../packages/db/test/**',
    '../../packages/*/test/**',
    '../../node_modules/.pnpm/@electric-sql+pglite*/**',
    '../../node_modules/.pnpm/@electric-sql+pglite*/node_modules/**',
  ],
};
