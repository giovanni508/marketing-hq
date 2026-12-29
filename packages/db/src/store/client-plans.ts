import {
  type ClientPlan,
  clientPlan,
  defaultSocialPeriod,
  EDITORIAL_PLAN_ACTION,
  type Id,
  PLAN_AUTOMATION,
  type SocialPlanStatus,
  type WorkspaceSettings,
} from '@hq/core';
import {
  createAutomationStateReader,
  isAbout,
  isOpen,
  isSettled,
  PLAN_JOB_COLUMNS,
} from './automation-state.ts';
import { type Filter, f, type Gateway } from './gateway.ts';

const optionsOf = (v: unknown): unknown => (v as { options?: unknown } | null)?.options;
const monthOf = (v: unknown): unknown => (v as { mese?: unknown } | null | undefined)?.mese;

export type ClientPlansReader = (q: {
  workspaceId: Id;
  settings: Pick<WorkspaceSettings, 'clientPlans' | 'timezone'>;
  /** Un cliente solo. */
  clientId?: Id;
  now?: Date;
}) => Promise<Map<Id, ClientPlan>>;

/**
 * A che punto è il piano di ogni cliente per il mese che conta adesso (decisione 585): poche letture per tutta
 * l'agenzia, qualunque sia il numero di clienti. Chi è in pausa o archiviato non riceve lavoro e qui non c'è.
 */
export function createClientPlansReader(g: Gateway): ClientPlansReader {
  const states = createAutomationStateReader(g);
  return async ({ workspaceId, settings, clientId, now = new Date() }) => {
    const period = defaultSocialPeriod(now, settings.timezone);
    const mine: Filter[] = [
      f.eq('workspace_id', workspaceId),
      ...(clientId ? [f.eq('client_id', clientId)] : []),
    ];
    const ofPlan = [...mine, f.eq('automation_id', PLAN_AUTOMATION)];
    const since = new Date(now.getTime() - 62 * 86_400_000).toISOString();
    const [clients, plans, drafts, jobs, runs] = await Promise.all([
      states(workspaceId, clientId),
      g.select('social_plans', {
        columns: ['id', 'client_id', 'status'],
        where: [...mine, f.eq('period', period)],
      }),
      g.select('drafts', {
        columns: ['client_id', 'payload'],
        where: [...mine, f.eq('action_id', EDITORIAL_PLAN_ACTION), f.eq('status', 'pending')],
        order: [{ column: 'created_at', desc: true }],
      }),
      g.select('job_queue', {
        columns: PLAN_JOB_COLUMNS,
        where: [...ofPlan, f.gte('created_at', since)],
      }),
      g.select('runs', { columns: ['client_id', 'input'], where: [...ofPlan, f.gte('created_at', since)] }),
    ]);
    const versions =
      plans.length > 0
        ? await g.select('social_plan_versions', {
            columns: ['plan_id', 'version', 'items'],
            where: [
              f.in(
                'plan_id',
                plans.map((p) => p.id),
              ),
            ],
            order: [{ column: 'version', desc: true }],
          })
        : [];
    return new Map(
      clients.map((c) => {
        const of = (r: { client_id?: unknown }) => r.client_id === c.clientId;
        const plan = plans.find(of);
        const planId = typeof plan?.id === 'string' ? plan.id : null;
        const work = jobs.filter((j) => of(j) && isAbout(optionsOf(j.payload), period, planId));
        const queue = work.filter(isOpen);
        const items = versions.find((v) => v.plan_id === planId)?.items;
        return [
          c.clientId,
          clientPlan({
            period,
            status: (plan?.status as SocialPlanStatus | undefined) ?? null,
            saved: Array.isArray(items) ? items.length : 0,
            proposal: drafts.find((d) => of(d) && monthOf(d.payload) === period)?.payload ?? null,
            job: queue.length === 0 ? null : queue.every((j) => j.status === 'queued') ? 'queued' : 'working',
            tried: work.some(isSettled) || runs.some((r) => of(r) && monthOf(optionsOf(r.input)) === period),
            agentOn: c.agents.get(PLAN_AUTOMATION.split('.')[0] as string) === true,
            known: c.known,
            automatic: settings.clientPlans && c.overrides.get(PLAN_AUTOMATION) !== false,
            timeZone: settings.timezone,
          }),
        ] as const;
      }),
    );
  };
}
