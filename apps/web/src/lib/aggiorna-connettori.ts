/**
 * "Aggiorna i connettori" (decisioni 377 e 378): regole pure, usate dalla pagina, dal server e dalle fixture.
 * Un job `health_check` senza `connectorId` fa ricontrollare al MIO computer tutti i connettori del mio Claude Code.
 */
import { offFor } from './connections-matrix.ts';

/** All'apertura di Collega Claude / Connessioni il controllo riparte da solo se l'ultimo ha più di così. */
export const AUTO_REFRESH_AFTER_MS = 10 * 60_000;
/** Un `health_check` in coda o in corso da più di così non conta più come "già in corso" (il computer non lo ha preso). */
export const REFRESH_STALE_AFTER_MS = 10 * 60_000;
/** Dopo tanto senza una spia nuova smettiamo di dire "controllo in corso". */
export const REFRESH_GIVE_UP_AFTER_MS = 3 * 60_000;

export const REFRESH_PENDING_TEXT = 'Controllo in corso… (circa un minuto)';
export const NO_COMPUTER_MESSAGE =
  'Nessun computer tuo è collegato a questa agenzia: avvia HQ Lab sul tuo computer (pagina Collega Claude) e riprova.';
export const COMPUTER_OFF_MESSAGE =
  'Il tuo computer è spento: accendilo (icona di HQ Lab in basso a destra) e poi aggiorna i connettori.';
export const VIEWER_MESSAGE = 'Il ruolo Viewer guarda soltanto: non ha un computer da controllare.';

const ms = (iso: string): number => new Date(iso).getTime();

/** True se non c'è un controllo, o l'ultimo ha più di 10 minuti. */
export function needsAutoRefresh(lastCheckedAt: string | null, nowMs: number): boolean {
  if (!lastCheckedAt) return true;
  const t = ms(lastCheckedAt);
  return !Number.isFinite(t) || nowMs - t > AUTO_REFRESH_AFTER_MS;
}

/** Il controllo accodato alle `startedAt` è finito se una spia è stata scritta da allora. */
export function refreshDone(startedAt: string, lastCheckedAt: string | null): boolean {
  return lastCheckedAt != null && ms(lastCheckedAt) >= ms(startedAt);
}

/** Si sta ancora aspettando: né finito né scaduto il tempo massimo. */
export function refreshPending(
  startedAt: string | null,
  lastCheckedAt: string | null,
  nowMs: number,
): boolean {
  if (!startedAt) return false;
  if (refreshDone(startedAt, lastCheckedAt)) return false;
  return nowMs - ms(startedAt) < REFRESH_GIVE_UP_AFTER_MS;
}

/** "Ultimo controllo: 3 minuti fa" / "Ultimo controllo: adesso" / "Mai controllato". */
export function lastCheckText(lastCheckedAt: string | null, nowMs: number): string {
  if (!lastCheckedAt) return 'Non ancora controllato';
  const diff = nowMs - ms(lastCheckedAt);
  if (diff < 45_000) return 'Ultimo controllo: adesso';
  return `Ultimo controllo: ${offFor(lastCheckedAt, nowMs)} fa`;
}

/** Ha un job di controllo "vivo" (in coda o in corso, e non vecchio) tra i suoi? Usato dal server. */
export function isLiveRefreshJob(job: { status: string; createdAt: string }, nowMs: number): boolean {
  return (
    (job.status === 'queued' || job.status === 'claimed' || job.status === 'running') &&
    nowMs - ms(job.createdAt) < REFRESH_STALE_AFTER_MS
  );
}
