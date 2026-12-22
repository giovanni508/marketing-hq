import type { ClientImport, ClientImportItem } from '@hq/core/browser';
import { HISTORY_IMPORT_LIMITS } from '@hq/core/browser';

/** Etichette e calcoli del pannello "Storico" (nessun accesso ai dati: solo funzioni pure). */

export const STATUS_LABEL: Record<ClientImport['status'], string> = {
  uploading: 'In caricamento',
  queued: 'In coda',
  running: 'In corso',
  done: 'Finito',
  failed: 'Non riuscito',
  cancelled: 'Annullato',
  purged: 'Cancellato',
};

export const STATUS_COLOR: Record<ClientImport['status'], string | undefined> = {
  uploading: 'var(--color-info)',
  queued: 'var(--color-signal)',
  running: 'var(--color-info)',
  done: 'var(--color-ok)',
  failed: 'var(--color-bad)',
  cancelled: undefined,
  purged: undefined,
};

export const PHASE_LABEL: Record<NonNullable<ClientImport['phase']>, string> = {
  collecting: 'Raccolgo i file',
  reading: 'Alfred legge',
  summarizing: 'Preparo il riepilogo',
};

export const REASON_LABEL: Record<string, string> = {
  duplicate: 'già importato',
  metadata_only: 'solo nome (non è testo)',
  unsupported: 'formato non leggibile',
  zip_limits: 'archivio non sicuro o troppo grande',
  empty: 'nessun testo',
  cancelled: 'annullato',
  interrupted: 'interrotto',
  too_large: 'troppo grande',
};
export const reasonLabel = (r: string | null): string | null => (r ? (REASON_LABEL[r] ?? r) : null);

export const ITEM_STATUS_LABEL: Record<ClientImportItem['status'], string> = {
  pending: 'da leggere',
  done: 'letto',
  skipped: 'saltato',
  failed: 'non riuscito',
};

export const isOpen = (i: Pick<ClientImport, 'status'>): boolean =>
  i.status === 'uploading' || i.status === 'queued' || i.status === 'running';

/** Avanzamento: file chiusi su file trovati (null finché non si sa quanti sono). */
export function progressOf(i: ClientImport): { value: number; max: number } | null {
  if (i.filesTotal === 0) return null;
  return { value: i.filesDone + i.filesSkipped + i.filesFailed, max: i.filesTotal };
}

/**
 * Stima prima di partire (decisione 249): un pezzo da 60.000 caratteri per lettura, 12 letture all'ora. I byte dei file di
 * testo sono una buona misura dei caratteri; per pdf e documenti è un tetto.
 */
export function estimateImport(totalBytes: number): { reads: number; hours: number } {
  const reads =
    totalBytes > 0 ? Math.max(1, Math.ceil(totalBytes / HISTORY_IMPORT_LIMITS.maxCharsPerChunk)) : 0;
  return { reads, hours: Math.round((reads / HISTORY_IMPORT_LIMITS.maxChunksPerHour) * 10) / 10 };
}

export function estimateText(totalBytes: number): string | null {
  const { reads, hours } = estimateImport(totalBytes);
  if (reads === 0) return null;
  const when =
    hours < 0.1
      ? 'pochi minuti'
      : hours < 1
        ? `circa ${Math.round(hours * 60)} minuti`
        : `circa ${String(hours).replace('.', ',')} ore`;
  return `circa ${reads} ${reads === 1 ? 'lettura' : 'letture'} di Alfred, ${when}`;
}

/** Cosa resta fuori da HQ quando si cancella lo storico (la conferma lo dice). */
export function purgeWarning(sources: ClientImport['sources']): string {
  const where = [
    sources.some((s) => s.kind === 'upload')
      ? 'i file caricati, spostati su Drive in 01_Materiali cliente/Storico'
      : null,
    sources.some((s) => s.kind === 'drive') ? 'i file della cartella Drive' : null,
    sources.some((s) => s.kind === 'dropbox') ? 'i file della cartella Dropbox' : null,
  ].filter(Boolean);
  const summary =
    sources.length > 0
      ? ' Il riepilogo che HQ ha scritto su Drive (file «_riepilogo…», cartella 01_Materiali cliente/Storico) resta lì: eliminalo da Drive se non serve.'
      : '';
  return `Toglie da HQ tutte le voci di memoria nate da questo import, la bozza di riepilogo in Approvazioni e i nomi dei file. Restano dove sono ${where.join(', ')}: li cancella chi gestisce quelle cartelle.${summary}`;
}
