import type { DraftStatus, JsonObject, RunStatus } from '@hq/core';
import { f, type Gateway, type Row } from './gateway.ts';

/**
 * Piano di Zeno in sequenza (decisioni 463-469, migrazione `20261220002900`). Il servizio web avvia, riprende e ferma il
 * piano con le RPC `start_plan` e `stop_plan`, come la persona; i passi successivi li mette in coda il DB quando il job
 * del passo prima finisce (trigger su `job_queue`). Qui si legge lo stato di un piano per la sua scheda.
 */

/** Un passo come lo prepara il servizio: il job pronto da mettere in coda, o il motivo per cui si salta. */
export interface PlanStepInput {
  n: number;
  agentSlug: string;
  automationId: string | null;
  title: string;
  /** Istruzioni del passo (≤ 2000): il DB ci aggiunge il risultato del passo precedente. */
  instructions: string;
  kind: 'agent_run' | 'automation';
  options: JsonObject;
  requiredCapabilities: string[];
  launchable: boolean;
  reason: string | null;
  /** Solo alla ripresa: la risposta alle domande del passo da cui si riparte (≤ 1000). */
  answer?: string | null;
}

export type PlanStepStatus =
  | 'waiting'
  | 'queued'
  | 'running'
  | 'done'
  | 'awaiting_approval'
  | 'skipped'
  | 'needs_input'
  | 'failed'
  | 'stopped';

export interface PlanRunStep {
  position: number;
  n: number;
  agentSlug: string;
  automationId: string | null;
  title: string;
  status: PlanStepStatus;
  reason: string | null;
  /** La domanda dell'agente che aspetta ancora una risposta (stato `needs_input`); dopo la risposta è vuota. */
  question: string | null;
  launchable: boolean;
  attempt: number;
  jobId: string | null;
  runId: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  /** Bozze prodotte dalla run del passo. */
  drafts: Array<{ id: string; title: string; status: DraftStatus }>;
}

export interface PlanRun {
  id: string;
  workspaceId: string;
  clientId: string | null;
  draftId: string;
  status: RunStatus;
  error: string | null;
  startedBy: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  steps: PlanRunStep[];
}

export interface PlanRunRepository {
  /**
   * Avvia il piano approvato (o lo riprende da `fromPosition` se è fermo o fallito). Restituisce l'id del piano. A piano
   * in corso un secondo avvio restituisce lo stesso piano, una ripresa è rifiutata; un piano finito non riparte.
   */
  start(
    draftId: string,
    steps: PlanStepInput[],
    deviceId: string | null,
    fromPosition?: number,
  ): Promise<string>;
  /** Ferma il piano: il passo in coda o al lavoro si annulla, i successivi non partono. */
  stop(planId: string): Promise<void>;
  /** Il piano nato da una bozza, con i passi e le bozze dei passi; null se non è mai partito (o non si vede). */
  get(draftId: string): Promise<PlanRun | null>;
  /** I piani di un'agenzia in coda o in corso, e quelli finiti da `since`. */
  list(workspaceId: string, since: string): Promise<PlanRun[]>;
}

const iso = (v: unknown): string | null =>
  v == null ? null : v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString();
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

export function createPlanRunRepository(g: Gateway): PlanRunRepository {
  /** Passi e bozze di più piani con due letture sole. */
  const withSteps = async (plans: Row[]): Promise<PlanRun[]> => {
    if (plans.length === 0) return [];
    const allSteps = await g.select('chain_run_steps', {
      where: [
        f.in(
          'chain_run_id',
          plans.map((p) => p.id),
        ),
      ],
      order: [{ column: 'position' }],
    });
    const runIds = allSteps.map((s) => s.run_id).filter((x): x is string => typeof x === 'string');
    const drafts: Row[] = runIds.length
      ? await g.select('drafts', {
          // si rilegge a ogni cambio di una run: il contenuto delle bozze qui non serve
          columns: ['id', 'run_id', 'title', 'status'],
          where: [f.eq('workspace_id', plans[0]?.workspace_id), f.in('run_id', runIds)],
          order: [{ column: 'created_at' }],
        })
      : [];
    return plans.map((plan) => ({
      id: plan.id as string,
      workspaceId: plan.workspace_id as string,
      clientId: str(plan.client_id),
      draftId: plan.plan_draft_id as string,
      status: plan.status as RunStatus,
      error: str(plan.error),
      startedBy: str(plan.started_by),
      startedAt: iso(plan.started_at),
      finishedAt: iso(plan.finished_at),
      steps: allSteps
        .filter((s) => s.chain_run_id === plan.id)
        .map((s) => ({
          position: Number(s.position),
          n: Number(s.n),
          agentSlug: s.agent_slug as string,
          automationId: str(s.automation_id),
          title: s.title as string,
          status: s.status as PlanStepStatus,
          reason: str(s.reason),
          question: str(s.question),
          launchable: s.launchable === true,
          attempt: Number(s.attempt ?? 0),
          jobId: str(s.job_id),
          runId: str(s.run_id),
          startedAt: iso(s.started_at),
          finishedAt: iso(s.finished_at),
          drafts: drafts
            .filter((d) => s.run_id != null && d.run_id === s.run_id)
            .map((d) => ({ id: d.id as string, title: d.title as string, status: d.status as DraftStatus })),
        })),
    }));
  };
  return {
    async start(draftId, steps, deviceId, fromPosition = 0) {
      const id = await g.rpc(
        'start_plan',
        {
          p_draft_id: draftId,
          p_steps: steps.map((s) => ({
            n: s.n,
            agentSlug: s.agentSlug,
            automationId: s.automationId,
            title: s.title,
            instructions: s.instructions,
            kind: s.kind,
            options: s.options,
            requiredCapabilities: s.requiredCapabilities,
            launchable: s.launchable,
            reason: s.reason,
            answer: s.answer ?? null,
          })),
          p_device_id: deviceId,
          p_from_position: fromPosition,
        },
        'scalar',
        {
          casts: { p_draft_id: 'uuid', p_steps: 'jsonb', p_device_id: 'uuid', p_from_position: 'integer' },
          json: ['p_steps'],
        },
      );
      if (typeof id !== 'string') throw new Error('piano non avviato');
      return id;
    },
    async stop(planId) {
      await g.rpc('stop_plan', { p_chain_run_id: planId }, 'scalar', { casts: { p_chain_run_id: 'uuid' } });
    },
    async get(draftId) {
      const plans = await g.select('chain_runs', { where: [f.eq('plan_draft_id', draftId)], limit: 1 });
      return (await withSteps(plans))[0] ?? null;
    },
    async list(workspaceId, since) {
      const base = [f.eq('workspace_id', workspaceId), f.notNull('plan_draft_id')];
      const order = [{ column: 'started_at', desc: true }];
      const [open, ended] = await Promise.all([
        g.select('chain_runs', { where: [...base, f.in('status', ['queued', 'running'])], order, limit: 20 }),
        g.select('chain_runs', { where: [...base, f.gte('finished_at', since)], order, limit: 20 }),
      ]);
      return withSteps([...new Map([...open, ...ended].map((p) => [p.id as string, p])).values()]);
    },
  };
}
