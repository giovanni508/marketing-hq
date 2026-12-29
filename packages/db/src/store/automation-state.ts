import {
  type AutomationClientState,
  type AutomationStateReader,
  CLIENT_PLANS_TRIGGER,
  isClientKnown,
  type Job,
  neverStarted,
  type PlanProgressReader,
  type PlanStepRef,
} from '@hq/core';
import { type Filter, f, type Gateway, type Row } from './gateway.ts';

const RECEIVE_WORK = ['active', 'onboarding'];

/** Stato dei clienti per i lavori automatici (decisione 551): cinque letture sole, qualunque sia il numero di clienti. */
export function createAutomationStateReader(g: Gateway): AutomationStateReader {
  return async (workspaceId, only) => {
    const ofWorkspace = f.eq('workspace_id', workspaceId);
    const ofClient: Filter[] = only ? [ofWorkspace, f.eq('client_id', only)] : [ofWorkspace];
    const [clients, toggles, overrides, accounts, sectors] = await Promise.all([
      g.select('clients', {
        columns: ['id', 'website', 'description', 'brand_voice', 'services', 'price_list', 'offers'],
        where: [ofWorkspace, f.in('status', RECEIVE_WORK), ...(only ? [f.eq('id', only)] : [])],
        order: [{ column: 'created_at' }],
      }),
      g.select('client_agents', { columns: ['client_id', 'agent_slug', 'enabled'], where: ofClient }),
      g.select('client_automations', { columns: ['client_id', 'automation_id', 'enabled'], where: ofClient }),
      g.select('client_accounts', {
        columns: ['client_id', 'service', 'kind', 'external_id', 'label'],
        where: ofClient,
      }),
      g.select('client_sectors', { columns: ['client_id'], where: ofClient }),
    ]);
    return clients.map((c): AutomationClientState => {
      const mine = (r: { client_id?: unknown }) => r.client_id === c.id;
      return {
        clientId: c.id as string,
        agents: new Map(toggles.filter(mine).map((t) => [t.agent_slug as string, t.enabled === true])),
        overrides: new Map(
          overrides.filter(mine).map((o) => [o.automation_id as string, o.enabled === true]),
        ),
        accounts: accounts.filter(mine).map((a) => ({
          service: a.service as string,
          kind: a.kind as string,
          externalId: a.external_id as string,
          label: typeof a.label === 'string' ? a.label : null,
        })),
        known: isClientKnown({
          ...c,
          brandVoice: c.brand_voice,
          priceList: c.price_list,
          sectors: sectors.filter(mine).length,
        }),
      };
    });
  };
}

/** Passi di un piano di Zeno, quanto basta allo scheduler per non rifare ciò che il piano fa già (decisione 551). */
export function createPlanStepsReader(g: Gateway): (chainRunId: string) => Promise<PlanStepRef[]> {
  return async (chainRunId) =>
    (
      await g.select('chain_run_steps', {
        columns: ['position', 'agent_slug', 'automation_id', 'status', 'run_id'],
        where: [f.eq('chain_run_id', chainRunId)],
        order: [{ column: 'position' }],
      })
    ).map((s) => ({
      position: Number(s.position),
      agentSlug: s.agent_slug as string,
      automationId: typeof s.automation_id === 'string' ? s.automation_id : null,
      status: s.status as string,
      runId: typeof s.run_id === 'string' ? s.run_id : null,
    }));
}

/** Il lavoro o la run riguarda quel mese. Senza una scelta il mese lo decide chi parte: può essere questo. */
export function isAbout(options: unknown, period: string, planId: string | null): boolean {
  const { mese, socialPlanId } = (options ?? {}) as { mese?: unknown; socialPlanId?: unknown };
  if (typeof mese === 'string') return mese === period;
  return typeof socialPlanId === 'string' ? socialPlanId === planId : true;
}

/** Ciò che serve sapere di un lavoro per `isOpen` e `isSettled`. */
export const PLAN_JOB_COLUMNS = ['client_id', 'status', 'payload', 'last_error', 'result'];
export const isOpen = (j: Row): boolean => ['queued', 'claimed', 'running'].includes(String(j.status));
/** Un piano partito da solo che si è chiuso per davvero, o che una persona ha annullato: da solo non riparte. */
export const isSettled = (j: Row): boolean =>
  !isOpen(j) &&
  (j.payload as { trigger?: unknown } | null)?.trigger === CLIENT_PLANS_TRIGGER &&
  !neverStarted({
    status: j.status as Job['status'],
    lastError: typeof j.last_error === 'string' ? j.last_error : null,
    result: j.result as Job['result'],
  });

/**
 * A che punto è il piano di un cliente per un mese (decisione 585). Una run che c'è già stata vale come `done`, com'è
 * finita non conta: la proposta aspetta un ok, è stata rifiutata, o Sole ha fatto una domanda. Decide una persona.
 */
export function createPlanProgressReader(g: Gateway): PlanProgressReader {
  return async ({ workspaceId, clientId, period, automationId }) => {
    const mine = [f.eq('workspace_id', workspaceId), f.eq('client_id', clientId)];
    const ofPlan = [...mine, f.eq('automation_id', automationId)];
    const [plans, jobs, runs] = await Promise.all([
      g.select('social_plans', { columns: ['id', 'status'], where: [...mine, f.eq('period', period)] }),
      g.select('job_queue', {
        columns: PLAN_JOB_COLUMNS,
        where: ofPlan,
        order: [{ column: 'created_at', desc: true }],
        limit: 20,
      }),
      g.select('runs', {
        columns: ['input'],
        where: ofPlan,
        order: [{ column: 'created_at', desc: true }],
        limit: 20,
      }),
    ]);
    const plan = plans[0];
    if (plan && plan.status !== 'draft') return 'done';
    const planId = typeof plan?.id === 'string' ? plan.id : null;
    const optionsOf = (v: unknown) => (v as { options?: unknown } | null)?.options;
    const work = jobs.filter((j) => isAbout(optionsOf(j.payload), period, planId));
    if (work.some(isOpen)) return 'working';
    if (work.some(isSettled)) return 'done';
    return runs.some((r) => {
      const { mese } = (optionsOf(r.input) ?? {}) as { mese?: unknown };
      return mese === period;
    })
      ? 'done'
      : 'missing';
  };
}
