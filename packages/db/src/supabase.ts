/**
 * Uscita `@hq/db/supabase`: solo store e gateway su Supabase (supabase-js, RLS), senza migrazioni, seed, generatori
 * né PGlite. È quella che il server di produzione su Vercel importa (docs/PRODUZIONE.md §1, decisione 215).
 */
export * from './store/index.ts';
