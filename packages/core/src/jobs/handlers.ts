import type { ActivityEvent, Id, JobKind } from '../contracts/index.ts';
import { dbSizeLevel, SUPABASE_FREE_DB_LIMIT_BYTES, whenInWords } from '../defaults/index.ts';
import { ClaudeLimitError } from '../executor/limit.ts';
import { parsePreviousSteps } from '../runner/previous-steps.ts';
import { type Runner, RunnerRefusal } from '../runner/runner.ts';
import { smsSendAt } from '../runner/sms.ts';
import { SocialFlowError } from '../social/flow.ts';
import { createPublishHandler, type PublisherDeps } from '../social/publisher.ts';
import type { HqStore } from '../store/extensions.ts';
import { type JobHandler, JobPostponed, JobSkipped } from './worker.ts';

/**
 * Esecuzione di una bozza approvata rifiutata prima di partire (azione non attiva, nessuno strumento verificabile,
 * conferma di spesa mancante, cliente senza ad account…): l'esito va sulla bozza («non riuscita», con il motivo) e nel
 * feed, così chi ha approvato sa che non è avvenuta e perché (decisione 477). Una bozza già in esecuzione o già chiusa
 * non si tocca: la presa in carico fallisce e basta. Mai bloccante.
 */
export async function recordExecutionRefusal(
  store: Pick<HqStore, 'drafts' | 'collaboration'>,
  job: { workspaceId: Id; clientId: Id | null; agentSlug: string | null },
  draftId: Id,
  refusal: Pick<RunnerRefusal, 'code' | 'message'> | SocialFlowError,
): Promise<void> {
  try {
    const claimed = await store.drafts.claimExecution(draftId, 60, { idempotent: true });
    if (!claimed) return;
    await store.drafts.markExecuted(draftId, {
      ok: false,
      attempt: claimed.executionAttempts ?? 0,
      executionResult: {
        nonPartita: true,
        codice: refusal.code,
        errore: refusal.message,
        // ciò che un tentativo prima aveva già fatto (immagini pagate e salvate) non si perde
        ...(claimed.executionResult ? { esitoPrecedente: claimed.executionResult } : {}),
      },
    });
    await store.collaboration.logActivity({
      workspaceId: job.workspaceId,
      clientId: job.clientId,
      actor: { type: 'system' },
      type: 'draft.execution_failed',
      summary: `Esecuzione non partita: ${claimed.title}. Motivo: ${refusal.message}`,
      subject: { type: 'draft', id: draftId },
      payload: { code: refusal.code },
    });
  } catch {
    /* l'esito resta da registrare a mano: il job si chiude comunque */
  }
}

/**
 * Un SMS approvato troppo presto o di sera non parte e non fallisce: il lavoro torna in coda per l'ora giusta (decisione
 * 577). Si guarda qui, prima di accendere Claude e di prendere in carico la bozza.
 */
async function waitForSmsHours(
  store: Pick<HqStore, 'drafts' | 'workspaces'>,
  draftId: Id,
  now: Date,
): Promise<void> {
  const draft = await store.drafts.get(draftId);
  if (!draft) return;
  const { timezone } = await store.workspaces.getSettings(draft.workspaceId);
  const at = smsSendAt(draft.payload, now, timezone);
  if (at) throw new JobPostponed(`L’SMS parte ${whenInWords(at, now, timezone)}.`, at.toISOString());
}

/** `agent_run` e `automation`: lanciano il runner sul computer che ha preso il job. */
export function createRunnerHandler(
  runner: Runner,
  store?: Pick<HqStore, 'drafts' | 'collaboration' | 'workspaces'>,
  now: () => Date = () => new Date(),
): JobHandler {
  return async (job, ctx) => {
    if (!job.agentSlug) throw new Error('job senza agente');
    const payload = job.payload as {
      options?: Record<string, never>;
      instructions?: string;
      approvedDraftId?: string;
      spendConfirmedBy?: string;
      /** Passo di un piano di Zeno in sequenza (lo scrive il DB, `private.plan_advance`). */
      chain?: { chainRunId?: unknown; steps?: unknown };
      /** Bozza approvata che ha fatto partire il lavoro: `after_approval`, o l'evento `draft.approved`. */
      draftId?: unknown;
      event?: unknown;
      eventPayload?: { draftId?: unknown };
      /** Lancio a mano: la bozza scelta, o null per «nessuna». */
      sourceDraftId?: unknown;
      /** Lavoro a orario: da quando c'è quello dopo. */
      validUntil?: unknown;
    };
    // un lavoro a orario rimasto in coda fino al successivo non serve più: lo fa quello nuovo (decisione 551)
    if (
      job.source === 'schedule' &&
      typeof payload.validUntil === 'string' &&
      Date.now() >= new Date(payload.validUntil).getTime()
    )
      throw new JobSkipped("Saltato: è rimasto in attesa fino all'orario successivo, che lo rifà da capo.");
    const sourceDraftId =
      job.source === 'after_approval'
        ? payload.draftId
        : job.source === 'event' && payload.event === 'draft.approved'
          ? payload.eventPayload?.draftId
          : job.source === 'manual'
            ? payload.sourceDraftId
            : undefined;
    const chainRunId = typeof payload.chain?.chainRunId === 'string' ? payload.chain.chainRunId : null;
    if (store && typeof payload.approvedDraftId === 'string')
      await waitForSmsHours(store, payload.approvedDraftId, now());
    let attached: Promise<void> = Promise.resolve();
    try {
      const result = await runner.launch({
        workspaceId: job.workspaceId,
        agentSlug: job.agentSlug,
        clientId: job.clientId,
        automationId: job.automationId,
        options: (payload.options ?? {}) as never,
        instructions: typeof payload.instructions === 'string' ? payload.instructions : undefined,
        launchedBy: job.source === 'manual' ? (job.createdBy ?? ctx.userId) : null,
        deviceId: ctx.deviceId,
        deviceUserId: ctx.userId,
        jobId: job.id,
        chainRunId,
        previousSteps: parsePreviousSteps(payload.chain?.steps),
        // senza, la cerca il Runner
        sourceDraftId:
          typeof sourceDraftId === 'string' || sourceDraftId === null ? sourceDraftId : undefined,
        approvedDraftId: typeof payload.approvedDraftId === 'string' ? payload.approvedDraftId : null,
        // la conferma di spesa vale solo se il Capo che la dà è chi ha messo il job in coda (il Runner ne verifica il ruolo)
        spendConfirmedBy:
          typeof payload.spendConfirmedBy === 'string' && payload.spendConfirmedBy === job.createdBy
            ? payload.spendConfirmedBy
            : null,
        signal: ctx.signal,
        onStart: (run) => {
          attached = ctx.attachRun?.(run.id).catch(() => undefined) ?? Promise.resolve();
        },
      });
      await attached;
      // Una run bocciata dal controllo qualità si segnala, ma non si ritenta (brucerebbe quota inutilmente).
      if (result.outcome === 'failed') {
        const message = result.run.error ?? 'run fallita';
        throw result.limit ? new ClaudeLimitError(result.limit, message) : new Error(message);
      }
      return { runId: result.run.id, outcome: result.outcome, draftId: result.draft?.id ?? null };
    } catch (e) {
      // Agente spento o non attivo nel frattempo: il job si chiude senza errore. Se era l'esecuzione di una bozza
      // approvata, l'esito (non partita, con il motivo) va sulla bozza e nel feed; una bozza già presa resta com'è.
      if (e instanceof RunnerRefusal || e instanceof SocialFlowError) {
        const draftId = typeof payload.approvedDraftId === 'string' ? payload.approvedDraftId : null;
        if (store && draftId) await recordExecutionRefusal(store, job, draftId, e);
        throw new JobSkipped(e.message);
      }
      throw e;
    }
  };
}

export type DbSizeReport = {
  dbSizeBytes: number;
  ratio: number;
  level: 'ok' | 'warning' | 'critical';
  warned: boolean;
};

/**
 * Job "heartbeat": una query leggera che tiene vivo il progetto gratuito (si ferma dopo 7 giorni senza attività)
 * e controlla `db_size_bytes()`: sopra l'80% di 0,5 GB scrive un avviso nel feed attività (al massimo uno al giorno).
 */
export function createHeartbeatHandler(deps: { store: HqStore; now?: () => Date }): JobHandler {
  return async (job): Promise<DbSizeReport> => {
    const report = await checkDbSize(deps.store, job.workspaceId, deps.now?.() ?? new Date());
    return report;
  };
}

export async function checkDbSize(store: HqStore, workspaceId: Id, now: Date): Promise<DbSizeReport> {
  const bytes = await store.workspaces.dbSizeBytes();
  const level = dbSizeLevel(bytes);
  const ratio = bytes / SUPABASE_FREE_DB_LIMIT_BYTES;
  let warned = false;
  if (level !== 'ok') {
    const recent: ActivityEvent[] = await store.collaboration.listActivity(workspaceId, { limit: 50 });
    const dayAgo = now.getTime() - 24 * 3600_000;
    const already = recent.some(
      (a) => a.type === 'system.db_size_warning' && new Date(a.createdAt).getTime() > dayAgo,
    );
    if (!already) {
      const mb = (bytes / 1024 / 1024).toFixed(0);
      await store.collaboration.logActivity({
        workspaceId,
        clientId: null,
        actor: { type: 'system' },
        type: 'system.db_size_warning',
        summary: `Il database usa ${mb} MB su 500 MB del piano gratuito (${Math.round(ratio * 100)}%): ripulisci gli eventi vecchi o passa i dati su Drive.`,
        subject: { type: 'database', id: 'supabase' },
        payload: { bytes, level },
      });
      warned = true;
    }
  }
  return { dbSizeBytes: bytes, ratio, level, warned };
}

/** Handler pronti per i tipi di job che il core sa eseguire da solo. */
export function createDefaultHandlers(deps: {
  runner: Runner;
  store: HqStore;
  now?: () => Date;
  /** Pubblicazione dei post programmati (job `publish`): porta Meta, agenti, bus. Senza, il job non è gestito qui. */
  publish?: PublisherDeps;
}): Partial<Record<JobKind, JobHandler>> {
  const run = createRunnerHandler(deps.runner, deps.store, deps.now);
  return {
    agent_run: run,
    automation: run,
    heartbeat: createHeartbeatHandler({ store: deps.store, now: deps.now }),
    ...(deps.publish ? { publish: createPublishHandler(deps.publish) } : {}),
  };
}
