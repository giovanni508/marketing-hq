import type { SocialStageName } from '../contracts/index.ts';
import {
  canTransitionSocialPlan,
  type Id,
  SOCIAL_PLAN_TRANSITIONS,
  type SocialPlan,
  type SocialPlanStatus,
} from '../contracts/index.ts';
import { DEFAULT_TIME_ZONE, romeMonth } from '../defaults/time.ts';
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

/**
 * Stati in cui si esegue una bozza già approvata dal Capo (decisione 555): i post si approvano uno per uno mentre gli
 * altri sono ancora in lavorazione, e un «Riprova» delle immagini può arrivare quando il piano è già più avanti.
 */
const APPROVED_DRAFT_STATUSES: readonly SocialPlanStatus[] = [
  'client_approved',
  'production',
  'content_review',
  'content_approved',
  'publishing',
];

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
  /** Si esegue una bozza già approvata: vale l'ok del Capo su quella bozza. */
  approvedDraft = false,
): Promise<SocialPlan> {
  const plan = await store.socialReader.getPlan(planId);
  if (!plan) throw new SocialFlowError('plan_not_found', `piano social ${planId} non trovato`);
  if (expected && (plan.workspaceId !== expected.workspaceId || plan.clientId !== expected.clientId))
    throw new SocialFlowError(
      'plan_mismatch',
      `il piano social ${planId} è di un altro cliente o workspace: non vale per questa run`,
    );
  const allowed = approvedDraft && stage !== 'plan' ? APPROVED_DRAFT_STATUSES : SOCIAL_STAGE_STATUSES[stage];
  if (!allowed.includes(plan.status)) {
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

/** Mese `AAAA-MM` successivo. */
export function nextMonth(month: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) throw new Error(`mese non valido: ${month} (atteso AAAA-MM)`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
}

/**
 * Mese del piano editoriale di una run programmata: con l'opzione `periodo: "mese successivo"` (Sole, il 24 del
 * mese) il mese dopo quello dello scatto, altrimenti quello dello scatto. Sempre nel fuso del workspace.
 */
export function socialPlanPeriod(
  options: Record<string, unknown> | undefined,
  at: Date,
  timeZone: string = DEFAULT_TIME_ZONE,
): string {
  const month = romeMonth(at, timeZone);
  return options?.periodo === 'mese successivo' ? nextMonth(month) : month;
}

/** Dal giorno 20 un piano chiesto a mano (o da un piano di Zeno) è quello del mese dopo (decisione 530). */
export const SOCIAL_NEXT_MONTH_FROM_DAY = 20;

/** La scelta esplicita di chi lancia: `mese` o `periodo` "AAAA-MM", "mese corrente" o "mese successivo". */
export function chosenSocialPeriod(
  options: Record<string, unknown> | undefined,
  at: Date,
  timeZone: string = DEFAULT_TIME_ZONE,
): string | null {
  for (const v of [options?.mese, options?.periodo]) {
    if (typeof v !== 'string') continue;
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) return v;
    if (v === 'mese corrente') return romeMonth(at, timeZone);
    if (v === 'mese successivo') return nextMonth(romeMonth(at, timeZone));
  }
  return null;
}

/** Mese del piano senza una scelta: il corrente, o il prossimo dal giorno 20 in poi (nel fuso del workspace). */
export function defaultSocialPeriod(at: Date, timeZone: string = DEFAULT_TIME_ZONE): string {
  const day = Number(new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric' }).format(at));
  const month = romeMonth(at, timeZone);
  return day >= SOCIAL_NEXT_MONTH_FROM_DAY ? nextMonth(month) : month;
}

export type EnsureSocialPlanResult =
  | { ok: true; plan: SocialPlan; created: boolean }
  | { ok: false; plan: SocialPlan; reason: 'stage_not_ready' };

/**
 * Bozza del piano editoriale del mese per un cliente (decisione 134): la trova o la crea in stato `draft`, mai due per
 * lo stesso mese e cliente (vincolo `unique (client_id, period)` del DB; se due computer la creano insieme, il
 * secondo rilegge quella del primo). Se il piano del mese esiste ma è già oltre la fase "plan" (es. approvato dal
 * cliente), non si rifà: `ok: false`.
 */
export async function ensureMonthlySocialPlan(
  store: Pick<HqStore, 'social' | 'socialReader'>,
  input: { workspaceId: Id; clientId: Id; period: string },
): Promise<EnsureSocialPlanResult> {
  const find = async () =>
    (await store.socialReader.listPlans(input.clientId)).find(
      (p) => p.period === input.period && p.workspaceId === input.workspaceId,
    ) ?? null;
  let plan = await find();
  let created = false;
  if (!plan) {
    try {
      plan = await store.social.createPlan(input);
      created = true;
    } catch (e) {
      plan = await find();
      if (!plan) throw e;
    }
  }
  if (!SOCIAL_STAGE_STATUSES.plan.includes(plan.status))
    return { ok: false, plan, reason: 'stage_not_ready' };
  return { ok: true, plan, created };
}
