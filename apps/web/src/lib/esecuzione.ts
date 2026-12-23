import { type Draft, maxExecutionAttempts } from '@hq/core/browser';
import { connectorName } from '../data/connectors-meta.ts';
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

const NEEDS: Record<string, string> = { media: 'MuAPI', browser: 'il browser degli agenti' };

function jobNote(job: ExecutionJob): string | null {
  if (job.status === 'cancelled') return 'È stata tolta dalla coda prima di partire.';
  if (!job.error?.startsWith('needs_device')) return job.error;
  // il motivo del database cita le capacità richieste tra parentesi
  const needs = (/connettori richiesti \(([^)]*)\)/.exec(job.error)?.[1] ?? '')
    .split(', ')
    .filter((id) => id && id !== 'claude')
    .map((id) => NEEDS[id] ?? connectorName(id));
  return needs.length > 0
    ? `Per 3 giorni nessun computer acceso aveva ciò che serve: ${needs.join(', ')}.`
    : 'Per 3 giorni il computer di chi l’ha approvata è rimasto spento.';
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
