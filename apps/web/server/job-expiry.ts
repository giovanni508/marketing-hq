import type { Id, Job } from '@hq/core';
import type { Hub } from './hub.ts';

/** Dopo quanto un job che nessun computer idoneo ha preso viene chiuso (minimo del DB: 60 s). */
export const JOB_EXPIRY_SECONDS_DEFAULT = 15 * 60;

export interface JobExpiryDeps {
  workspaces: readonly Id[];
  /** Ruolo di servizio: chiude i job di tutti i workspace. */
  jobs: { expireUnclaimed(workspaceId: Id, maxAgeSeconds?: number): Promise<Job[]> };
  /** Riga in chat (dal sistema, frasi pronte). */
  narrator: { jobExpired(job: Job): Promise<unknown> };
  /** Notifica push a chi lo aveva lanciato (o al Capo); assente = notifiche spente. */
  notifier: {
    notifyJobExpired(job: Pick<Job, 'workspaceId' | 'clientId' | 'createdBy'>): Promise<void>;
  } | null;
  hub: Pick<Hub, 'topics'>;
  /** Il bot Telegram deve rileggere la coda (i trigger del DB hanno già messo in coda l'esito). */
  telegramChanged?: () => void;
  maxAgeSeconds?: number;
  onLog?: (line: string) => void;
}

/**
 * Chiude i job rimasti in coda perché nessun computer idoneo li ha presi (RPC `expire_unclaimed_jobs`, decisioni
 * 174-176) e fa arrivare l'avviso: riga nel canale del cliente, aggiornamento in tempo reale, notifica push a chi li
 * aveva lanciati (o al Capo senza lanciatore). Il gruppo Telegram dell'ordine lo avvisano i trigger del DB. Ogni
 * errore su un job o un workspace si registra e non ferma gli altri. Restituisce quanti job ha chiuso.
 */
export async function sweepExpiredJobs(d: JobExpiryDeps): Promise<number> {
  let closed = 0;
  for (const ws of d.workspaces) {
    let expired: Job[];
    try {
      expired = await d.jobs.expireUnclaimed(ws, d.maxAgeSeconds ?? JOB_EXPIRY_SECONDS_DEFAULT);
    } catch (e) {
      d.onLog?.(`job scaduti: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    if (expired.length === 0) continue;
    closed += expired.length;
    d.hub.topics(ws, 'runs', 'agents', 'wall', 'activity', 'chat');
    for (const job of expired) {
      await d.narrator.jobExpired(job).catch((e) => d.onLog?.(`chat del job scaduto: ${msg(e)}`));
      await d.notifier?.notifyJobExpired(job).catch((e) => d.onLog?.(`push del job scaduto: ${msg(e)}`));
    }
  }
  if (closed > 0) d.telegramChanged?.();
  return closed;
}

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));
