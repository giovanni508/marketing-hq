import type { NextConfig } from 'next';
import { assertPublicSupabaseKey, TRACING_EXCLUDES } from './build-checks.mjs';

// la build si ferma se la chiave "pubblica" è in realtà una chiave segreta (finirebbe nel browser)
assertPublicSupabaseKey(process.env);

/**
 * Su un hosting (Vercel) non c'è il server di HQ: il backend simulato vive sul computer (PGlite, Drive su disco,
 * agenti con Claude Code). Lì, se nessuno ha scelto diversamente, l'app parte con i dati dimostrativi nel browser
 * invece di chiamare un server che non c'è.
 */
const supabaseConfigured = Boolean(
  process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim(),
);
// la demo di ripiego vale solo SENZA Supabase: con le variabili di produzione i dati sono quelli veri (decisione 220)
const hostedDemo =
  !process.env.NEXT_PUBLIC_HQ_DATA &&
  Boolean(process.env.VERCEL) &&
  process.env.HQ_MODE !== 'simulated' &&
  !supabaseConfigured &&
  process.env.HQ_MODE !== 'supabase';

const config: NextConfig = {
  // I pacchetti interni sono "just-in-time": esportano TypeScript, Next.js li transpila.
  // (`@hq/db` e `@hq/costs` servono al server di produzione, importato staticamente dalle route)
  transpilePackages: ['@hq/connectors', '@hq/core', '@hq/costs', '@hq/db', '@hq/ui'],
  reactStrictMode: true,
  poweredByHeader: false,
  // l'indicatore di sviluppo copre la barra dei connettori negli screenshot
  devIndicators: false,
  experimental: {},
  // la funzione /api/hq/* non porta con sé i sorgenti della simulazione né i test
  outputFileTracingExcludes: TRACING_EXCLUDES,
  ...(hostedDemo ? { env: { NEXT_PUBLIC_HQ_DATA: 'fixture' } } : {}),
};

export default config;
