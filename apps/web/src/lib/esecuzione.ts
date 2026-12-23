import { type Draft, maxExecutionAttempts } from '@hq/core/browser';
import type { DraftExecution, DraftView } from '../data/types.ts';

/** Il lavoro che esegue una bozza approvata, come sta in coda. */
export interface ExecutionJob {
  status: string;
  error: string | null;
}

/** Dopo l'ok ci pensa il computer: con un connettore, nel browser o generando i file. */
export const runsByItself = (mode: DraftView['executionMode']): mode is 'mcp' | 'browser' | 'generate' =>
  mode === 'mcp' || mode === 'browser' || mode === 'generate';

const obj = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Perché l'ultima esecuzione non è riuscita, con le parole di chi l'ha fatta. */
export function failureNote(executionResult: unknown): string | null {
  const r = obj(executionResult);
  const done = obj(r.esito);
  // un «non è avvenuta» del Capo: conta ciò che era successo prima
  if (r.conferma) return null;
  return text(r.errore) ?? text(done.errore) ?? text(done.summary) ?? text(r.esito);
}

function jobNote(job: ExecutionJob): string | null {
  if (job.status === 'cancelled') return 'È stata tolta dalla coda prima di partire.';
  if (job.error?.startsWith('needs_device'))
    return 'Per tre giorni non si è acceso nessun computer che potesse farla.';
  return job.error;
}

const OPEN = new Set(['queued', 'claimed', 'running']);

/** A che punto è una bozza approvata che si esegue da sola; `null` se non ne ha bisogno o è già riuscita. */
export function executionOf(
  d: Draft,
  mode: DraftView['executionMode'],
  job: ExecutionJob | null,
  now: number,
): DraftExecution | null {
  if (!runsByItself(mode) || (d.status !== 'approved' && d.status !== 'edited' && d.status !== 'failed'))
    return null;
  if (d.executionUnverifiedAt) return { state: 'unverified', note: d.executionUnverifiedNote ?? null };
  const lease = d.executionLeaseUntil ? new Date(d.executionLeaseUntil).getTime() : null;
  if (lease !== null && lease > now) return { state: 'running', note: null };
  if (job && OPEN.has(job.status))
    return { state: job.status === 'queued' ? 'queued' : 'running', note: null };
  // presa in carico scaduta senza un esito: chi riprova passa dal database, che si ferma se c'è un dubbio
  if (lease !== null)
    return {
      state: 'failed',
      note: 'Il computer si è fermato a metà. Se riprovi e non si sa cosa era già partito, HQ te lo chiede prima di rifarla.',
    };
  if (d.status === 'failed') return { state: 'failed', note: failureNote(d.executionResult) };
  return { state: 'not_started', note: job ? jobNote(job) : null };
}

/** Si può chiedere di nuovo: non è andata, non c'è un dubbio in sospeso, restano tentativi. */
export const canRetryExecution = (d: Draft, e: DraftExecution | null): boolean =>
  (e?.state === 'failed' || e?.state === 'not_started') &&
  (d.executionAttempts ?? 0) < maxExecutionAttempts(d);
