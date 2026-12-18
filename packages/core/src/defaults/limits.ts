/** Limite del database nel piano gratuito Supabase (500 MB). */
export const SUPABASE_FREE_DB_LIMIT_BYTES = 500 * 1024 * 1024;
/** Soglia dell'avviso in Caverna. */
export const DB_SIZE_WARNING_RATIO = 0.8;
/** Pausa automatica del progetto gratuito dopo questi giorni senza attività. */
export const SUPABASE_FREE_PAUSE_AFTER_DAYS = 7;

export function dbSizeLevel(bytes: number): 'ok' | 'warning' | 'critical' {
  const ratio = bytes / SUPABASE_FREE_DB_LIMIT_BYTES;
  if (ratio >= 0.95) return 'critical';
  if (ratio >= DB_SIZE_WARNING_RATIO) return 'warning';
  return 'ok';
}
