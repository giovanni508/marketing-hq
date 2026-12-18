import { fileURLToPath } from 'node:url';

/** Cartella `supabase/` alla radice del repository. */
export const SUPABASE_DIR = fileURLToPath(new URL('../../../supabase/', import.meta.url));
export const MIGRATIONS_DIR = fileURLToPath(new URL('../../../supabase/migrations/', import.meta.url));
