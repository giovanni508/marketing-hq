import type { ClientAccount, Id, SocialPlan, SocialPlanVersion, SocialPost } from '@hq/core';
import { type Filter, f, type Gateway } from './gateway.ts';
import { mapAccount, mapPlan, mapPlanVersion, mapPost } from './mappers.ts';

/** Un lavoro in coda o in corso, quanto basta per sapere quale mese tocca. */
export interface OpenSocialJob {
  clientId: Id;
  automationId: string;
  queued: boolean;
  options: Record<string, unknown>;
}

export interface SocialCalendarRows {
  plans: SocialPlan[];
  accounts: ClientAccount[];
  jobs: OpenSocialJob[];
}

export interface SocialCalendarReader {
  /** Piani, account e lavori aperti di tutta l'agenzia, o di un cliente solo. */
  rows(q: { workspaceId: Id; clientId?: Id }): Promise<SocialCalendarRows>;
  /** L'ultima versione e i post di ogni piano. */
  content(planIds: readonly Id[]): Promise<{ versions: Map<Id, SocialPlanVersion>; posts: SocialPost[] }>;
}

/** Quanti piani per lettura: con più di così i post potrebbero superare le 1000 righe che Supabase dà in una volta. */
const PLANS_PER_READ = 20;

/**
 * Ciò che serve a disegnare il calendario social di tutti i clienti insieme (decisione 588): poche letture, qualunque
 * sia il numero di clienti, invece di due per ogni mese di ognuno.
 */
export function createSocialCalendarReader(g: Gateway): SocialCalendarReader {
  const content: SocialCalendarReader['content'] = async (planIds) => {
    const groups: Id[][] = [];
    for (let i = 0; i < planIds.length; i += PLANS_PER_READ)
      groups.push(planIds.slice(i, i + PLANS_PER_READ));
    const read = await Promise.all(
      groups.map((ids) =>
        Promise.all([
          g.select('social_plan_versions', {
            where: [f.in('plan_id', ids)],
            order: [{ column: 'version', desc: true }],
          }),
          g.select('social_posts', { where: [f.in('plan_id', ids)], order: [{ column: 'scheduled_at' }] }),
        ]),
      ),
    );
    const versions = new Map<Id, SocialPlanVersion>();
    for (const v of read.flatMap(([rows]) => rows.map(mapPlanVersion)))
      if (!versions.has(v.planId)) versions.set(v.planId, v);
    return { versions, posts: read.flatMap(([, rows]) => rows.map(mapPost)) };
  };
  const rows: SocialCalendarReader['rows'] = async ({ workspaceId, clientId }) => {
    const mine: Filter[] = [
      f.eq('workspace_id', workspaceId),
      ...(clientId ? [f.eq('client_id', clientId)] : []),
    ];
    const [plans, accounts, jobs] = await Promise.all([
      g.select('social_plans', { where: mine, order: [{ column: 'period', desc: true }] }),
      g.select('client_accounts', { where: [...mine, f.eq('service', 'ghl')] }),
      g.select('job_queue', {
        columns: ['client_id', 'automation_id', 'status', 'payload'],
        where: [...mine, f.in('status', ['queued', 'claimed', 'running'])],
      }),
    ]);
    return {
      plans: plans.map(mapPlan),
      accounts: accounts.map(mapAccount),
      jobs: jobs.flatMap((j) =>
        typeof j.client_id === 'string' && typeof j.automation_id === 'string'
          ? [
              {
                clientId: j.client_id,
                automationId: j.automation_id,
                queued: j.status === 'queued',
                options: (j.payload as { options?: Record<string, unknown> } | null)?.options ?? {},
              },
            ]
          : [],
      ),
    };
  };
  return { rows, content };
}
