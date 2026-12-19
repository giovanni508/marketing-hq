import type { SocialStageName } from '../contracts/index.ts';
import {
  canTransitionSocialPlan,
  type Id,
  SOCIAL_PLAN_TRANSITIONS,
  type SocialPlan,
  type SocialPlanStatus,
} from '../contracts/index.ts';
import type { HqStore } from '../store/extensions.ts';

/**
 * Flusso social in tre approvazioni, nell'ordine: piano interno → cliente → produzione → pubblicazione.
 * Il DB (trigger `social_plans_guard`) è la difesa finale; qui il runner si ferma prima, con un messaggio chiaro.
 */
export type SocialStage = SocialStageName;

export class SocialFlowError extends Error {
  readonly code:
    | 'transition_not_allowed'
    | 'stage_not_ready'
    | 'plan_not_found'
    | 'plan_mismatch'
    | 'plan_required';
  constructor(code: SocialFlowError['code'], message: string) {
    super(message);
    this.name = 'SocialFlowError';
    this.code = code;
  }
}

/** Stati del piano in cui ogni fase può partire. */
export const SOCIAL_STAGE_STATUSES: Readonly<Record<SocialStage, readonly SocialPlanStatus[]>> = {
  /** Scrivere o rivedere il piano testuale (anche solo i punti indicati dal cliente). */
  plan: ['draft', 'client_changes_requested'],
  /** Visual, reel e caption definitive: solo con il piano approvato dal cliente. */
  production: ['client_approved', 'production'],
  /** Pubblicazione: solo con i contenuti finiti approvati dal Capo. */
  publish: ['content_approved', 'publishing'],
};

export function assertSocialTransition(from: SocialPlanStatus, to: SocialPlanStatus): void {
  if (!canTransitionSocialPlan(from, to)) {
    const next = SOCIAL_PLAN_TRANSITIONS[from];
    throw new SocialFlowError(
      'transition_not_allowed',
      `piano social: passaggio non ammesso ${from} → ${to} (non si salta nessuna approvazione; da "${from}" si può andare a: ${next.length ? next.join(', ') : 'nessuno stato'})`,
    );
  }
}

/**
 * Verifica che il piano sia nello stato giusto per la fase richiesta e, se indicato, che appartenga
 * al workspace e al cliente della run: il piano approvato di un cliente non autorizza la produzione
 * o la pubblicazione per un altro.
 */
export async function assertSocialStage(
  store: HqStore,
  planId: Id,
  stage: SocialStage,
  expected?: { workspaceId: Id; clientId: Id | null },
): Promise<SocialPlan> {
  const plan = await store.socialReader.getPlan(planId);
  if (!plan) throw new SocialFlowError('plan_not_found', `piano social ${planId} non trovato`);
  if (expected && (plan.workspaceId !== expected.workspaceId || plan.clientId !== expected.clientId))
    throw new SocialFlowError(
      'plan_mismatch',
      `il piano social ${planId} è di un altro cliente o workspace: non vale per questa run`,
    );
  if (!SOCIAL_STAGE_STATUSES[stage].includes(plan.status)) {
    const needs = {
      plan: 'in bozza o con modifiche richieste dal cliente',
      production: 'approvato dal cliente (stato client_approved)',
      publish: 'con i contenuti approvati dal Capo (stato content_approved)',
    }[stage];
    throw new SocialFlowError(
      'stage_not_ready',
      `fase "${stage}" non consentita: il piano è in stato "${plan.status}", deve essere ${needs}`,
    );
  }
  return plan;
}

/** Fa avanzare un piano verificando prima il percorso (poi ruoli e assegnazioni li verifica il DB). */
export class SocialFlow {
  private readonly store: HqStore;

  constructor(store: HqStore) {
    this.store = store;
  }

  async advance(planId: Id, to: SocialPlanStatus, notes?: string): Promise<SocialPlan> {
    const plan = await this.store.socialReader.getPlan(planId);
    if (!plan) throw new SocialFlowError('plan_not_found', `piano social ${planId} non trovato`);
    assertSocialTransition(plan.status, to);
    return this.store.social.transition(planId, to, notes);
  }
}
