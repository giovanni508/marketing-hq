import { z } from 'zod';
import { Id, IsoDateTime, JsonObject, JsonValue, Slug } from './common.ts';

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
