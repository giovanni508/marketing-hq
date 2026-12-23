import { z } from 'zod';
import { Id, IsoDateTime, JsonObject, JsonValue, Slug } from './common.ts';
import { Run } from './run.ts';

export const JobStatus = z.enum(['queued', 'claimed', 'running', 'succeeded', 'failed', 'cancelled']);
export type JobStatus = z.infer<typeof JobStatus>;

export const JobKind = z.enum([
  'agent_run',
  'automation',
  'drive_sync',
  'health_check',
  'heartbeat',
  'learning',
  'publish',
  /** Trascrizione di un vocale di Telegram (contratti 1.6): solo computer con la capacità `transcriber`. */
  'transcription',
  /**
   * Import dello storico di un cliente (contratti 1.8, docs/IMPORT-E-CONNETTORI.md §2): lo prende solo il computer di
   * chi l'ha chiesto (`targetUserId`), con Claude Code e, se servono, Drive o Dropbox. Payload `{ importId }`.
   */
  'history_import',
  /**
   * Rilevamento degli account GHL e Meta di un cliente (contratti 1.10, decisioni 390-397): lo prende solo il computer
   * di chi l'ha chiesto (`targetUserId`), con Claude Code in sola lettura. Payload `{ discoveryId }`.
   */
  'account_discovery',
  /**
   * «Passa a Claude Code» (contratti 1.12, decisioni 510-514): apre (o riapre) Claude Code sul computer di chi l'ha
   * chiesto (`targetDeviceId` e `targetUserId`), capacità `claude-code`. Payload `{ sessionId }`. Il job finisce appena
   * la finestra è aperta: la sessione resta aperta.
   */
  'claude_code_session',
  /**
   * Ricerca attiva di un cliente (contratti 1.16, decisione 582): dati pubblici dal web e lavoro già fatto in
   * GoHighLevel, in sola lettura, sul computer di chi l'ha chiesta (`targetUserId`). Payload `{ requestId }`.
   */
  'client_research',
]);
export type JobKind = z.infer<typeof JobKind>;

/** Da dove nasce il job; i job `schedule` rispettano il computer preferito del workspace. */
export const JobSource = z.enum(['schedule', 'event', 'manual', 'after_approval', 'system']);
export type JobSource = z.infer<typeof JobSource>;

/**
 * Job della coda condivisa (tabella `job_queue`).
 * Il claim è atomico (`claim_job`, FOR UPDATE SKIP LOCKED) con lease:
 * se il computer si spegne a metà, alla scadenza del lease il job torna disponibile.
 */
export const Job = z.object({
  id: Id,
  workspaceId: Id,
  clientId: Id.nullable(),
  kind: JobKind,
  agentSlug: Slug.nullable(),
  automationId: z.string().nullable(),
  payload: JsonObject,
  status: JobStatus,
  /** Più alto = prima. */
  priority: z.number().int(),
  runAt: IsoDateTime,
  attempts: z.number().int().nonnegative(),
  maxAttempts: z.number().int().positive(),
  /** Connettori che il computer deve avere funzionanti per prenderlo. */
  requiredCapabilities: z.array(z.string()),
  /** Se valorizzato, solo quel computer può prenderlo (es. Lancia premuto da una persona). */
  targetDeviceId: Id.nullable(),
  /**
   * Se valorizzato, solo un computer di questa persona può prenderlo (contratti 1.4): i job che leggono una casella
   * personale (Gmail) vanno ai computer della proprietaria della casella, non a qualunque computer con Gmail.
   * Assente sui job precedenti = nessun vincolo.
   */
  targetUserId: Id.nullable().optional(),
  source: JobSource,
  /** Evita doppioni dei job programmati (unico per workspace). */
  dedupeKey: z.string().nullable(),
  claimedBy: Id.nullable(),
  claimedAt: IsoDateTime.nullable(),
  leaseUntil: IsoDateTime.nullable(),
  lastError: z.string().nullable(),
  result: JsonValue.nullable(),
  runId: Id.nullable(),
  createdBy: Id.nullable(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  completedAt: IsoDateTime.nullable(),
});
export type Job = z.infer<typeof Job>;

/** Durata di default del lease (secondi); il heartbeat lo rinnova. */
export const DEFAULT_LEASE_SECONDS = 300;
/** Un computer è "online" (per il computer preferito) se ha dato segni di vita negli ultimi N secondi. */
export const DEVICE_ONLINE_SECONDS = 120;

// ---------------------------------------------------------------------------
// Lancio di un agente: si accoda un job; la run nasce quando un computer lo prende
// ---------------------------------------------------------------------------

/** Richiesta di lancio (pulsante Lancia o ordine a Nick Fury). */
export const AgentLaunchRequest = z.object({
  workspaceId: Id,
  agentSlug: Slug,
  clientId: Id.nullable(),
  automationId: z.string().nullable().optional(),
  options: JsonObject.optional(),
  /** Istruzioni libere di chi lancia (per Nick Fury: il testo dell'ordine). */
  instructions: z.string().max(4000).optional(),
  /** Esecuzione di una bozza approvata (azione reale via MCP). */
  approvedDraftId: Id.nullable().optional(),
  /**
   * Bozza approvata da cui parte il lavoro (contratti 1.13, decisione 552). Senza: l'ultima approvata per quel cliente.
   * Null: nessuna, chi lancia spiega tutto nelle istruzioni.
   */
  sourceDraftId: Id.nullable().optional(),
  /** Computer che deve eseguirlo (default: il primo con i connettori richiesti; la UI di solito indica il proprio). */
  targetDeviceId: Id.nullable().optional(),
  /**
   * Chiave anti-doppione del job (contratti 1.6): un secondo lancio con la stessa chiave non accoda un altro job ma
   * restituisce quello esistente. La usa l'ordine da Telegram (`telegram:order:<proposta>`), così un "Vai" ripetuto o
   * ripreso dopo un'interruzione non lancia Zeno due volte.
   */
  dedupeKey: z.string().min(1).max(200).nullable().optional(),
});
export type AgentLaunchRequest = z.infer<typeof AgentLaunchRequest>;

/**
 * Stato del lancio per la UI: `queued` (in coda), `claimed` (preso da un computer), `running`,
 * `awaiting_approval` (bozze pronte), `done`, `failed`, `cancelled`.
 */
export const AgentLaunchState = z.enum([
  'queued',
  'claimed',
  'running',
  'awaiting_approval',
  'done',
  'failed',
  'cancelled',
]);
export type AgentLaunchState = z.infer<typeof AgentLaunchState>;

/** Esito immediato di un lancio: il job in coda e, quando esiste, la run. */
export const AgentLaunchResult = z.object({
  job: Job,
  /** Null finché nessun computer ha preso il job. */
  run: Run.nullable(),
  state: AgentLaunchState,
});
export type AgentLaunchResult = z.infer<typeof AgentLaunchResult>;

/** Stato del lancio dal job e, se c'è, dalla run. */
export function launchStateOf(job: Job, run: Run | null): AgentLaunchState {
  if (run) {
    if (run.status === 'running' || run.status === 'queued') return 'running';
    if (run.status === 'awaiting_approval') return 'awaiting_approval';
    if (run.status === 'succeeded') return 'done';
    if (run.status === 'failed') return 'failed';
    if (run.status === 'cancelled') return 'cancelled';
  }
  switch (job.status) {
    case 'queued':
      return 'queued';
    case 'claimed':
      return 'claimed';
    case 'running':
      return 'running';
    case 'succeeded':
      return 'done';
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
  }
}
