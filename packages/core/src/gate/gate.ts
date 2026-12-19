import {
  type ActionLevel,
  type ClientAccount,
  canDecideDraft,
  type Draft,
  type Id,
  levelRequiresApproval,
  type MemberRole,
  type SpendKind,
  type SpendPolicy,
} from '../contracts/index.ts';
import { DEFAULT_TIME_ZONE, romeMonth } from '../defaults/time.ts';
import type { HqStore } from '../store/extensions.ts';

export type GateCode =
  | 'draft_required'
  | 'draft_not_approved'
  | 'draft_already_executed'
  | 'draft_not_claimed'
  | 'draft_mismatch'
  | 'approver_not_allowed'
  | 'account_not_linked'
  | 'client_required'
  | 'needs_confirmation'
  | 'over_run_budget'
  | 'action_not_active';

export type GateDecision =
  | { allowed: true; note?: string }
  | { allowed: false; code: GateCode; reason: string; needsConfirmation?: boolean };

const deny = (code: GateCode, reason: string, needsConfirmation = false): GateDecision => ({
  allowed: false,
  code,
  reason,
  ...(needsConfirmation ? { needsConfirmation: true } : {}),
});

export class GateError extends Error {
  readonly code: GateCode;
  readonly needsConfirmation: boolean;
  constructor(decision: Extract<GateDecision, { allowed: false }>) {
    super(decision.reason);
    this.name = 'GateError';
    this.code = decision.code;
    this.needsConfirmation = decision.needsConfirmation ?? false;
  }
}

/** Account esterno verso cui sta per partire una chiamata (es. location GHL, ad account Meta). */
export interface GateTarget {
  service: string;
  externalId: string;
  /** Tipo di account agganciato (es. `location` per GHL, `ad_account` per Meta): se indicato deve coincidere. */
  kind?: string;
}

/** Controlla che l'account sia agganciato al cliente attivo. */
export function evaluateTarget(
  target: GateTarget,
  clientId: Id | null,
  accounts: readonly ClientAccount[],
): GateDecision {
  if (!clientId)
    return deny(
      'client_required',
      `chiamata a ${target.service} senza un cliente attivo: nessun account agganciato`,
    );
  const linked = accounts.some(
    (a) =>
      a.clientId === clientId &&
      a.service === target.service &&
      a.externalId === target.externalId &&
      (target.kind === undefined || a.kind === target.kind),
  );
  if (!linked)
    return deny(
      'account_not_linked',
      `l'account ${target.service} "${target.externalId}" non è agganciato a questo cliente: chiamata bloccata`,
    );
  return { allowed: true };
}

export interface ActionGateInput {
  /** Workspace della richiesta: la bozza deve essere dello stesso workspace (anche senza cliente). */
  workspaceId?: Id;
  action: { id: string; level: ActionLevel; publishes?: boolean };
  agentSlug: string;
  clientId: Id | null;
  /** La bozza che autorizza l'azione (obbligatoria per action e spend). */
  draft: Draft | null;
  /** Ruolo e assegnazione di chi ha deciso la bozza. */
  approver: { role: MemberRole; isAssigned: boolean } | null;
  /** Account verso cui parte la chiamata, se c'è. */
  target?: GateTarget | null;
  accounts: readonly ClientAccount[];
  /** La chiamata avviene dentro un'esecuzione: la bozza deve essere presa in carico (lease attivo). */
  requireExecutionClaim?: boolean;
  now?: Date;
}

/**
 * Gate sulle azioni: nessuna azione `action` o `spend` senza una bozza approvata da un ruolo abilitato
 * (stessa regola di `canDecideDraft` e del trigger `private.drafts_guard`), e nessuna chiamata verso
 * account non agganciati al cliente.
 */
export function evaluateAction(input: ActionGateInput): GateDecision {
  if (input.target) {
    const t = evaluateTarget(input.target, input.clientId, input.accounts);
    if (!t.allowed) return t;
  }
  const { action, draft } = input;
  if (!levelRequiresApproval(action.level))
    return { allowed: true, note: `livello ${action.level}: nessuna approvazione richiesta` };

  if (!draft)
    return deny('draft_required', `l'azione "${action.id}" (${action.level}) richiede una bozza approvata`);
  if (
    (input.workspaceId !== undefined && draft.workspaceId !== input.workspaceId) ||
    draft.agentSlug !== input.agentSlug ||
    draft.actionId !== action.id ||
    draft.clientId !== input.clientId ||
    draft.level !== action.level
  )
    return deny(
      'draft_mismatch',
      'la bozza non corrisponde a workspace, agente, azione, cliente o livello della richiesta',
    );
  if (action.publishes && !draft.isPublication)
    return deny(
      'draft_mismatch',
      'azione che pubblica: la bozza deve essere marcata come pubblicazione (approva solo il Capo)',
    );
  if (draft.status === 'executed')
    return deny('draft_already_executed', 'la bozza è già stata eseguita (executed): non si ripete');
  // "failed": un nuovo tentativo è ammesso, ma solo dopo una nuova presa in carico (al massimo 3 in tutto)
  if (draft.status !== 'approved' && draft.status !== 'edited' && draft.status !== 'failed')
    return deny('draft_not_approved', `la bozza è in stato "${draft.status}": serve l'approvazione`);
  if (!draft.decidedBy || !input.approver)
    return deny('approver_not_allowed', 'bozza senza approvatore verificabile');
  if (!canDecideDraft(input.approver.role, draft, input.approver.isAssigned))
    return deny(
      'approver_not_allowed',
      `chi ha approvato (${input.approver.role}) non è abilitato per questa bozza${draft.requiresCapo ? ' (spese e pubblicazioni le approva solo il Capo)' : ''}`,
    );
  if (input.requireExecutionClaim) {
    const until = draft.executionLeaseUntil ? new Date(draft.executionLeaseUntil).getTime() : 0;
    if (until <= (input.now ?? new Date()).getTime())
      return deny(
        'draft_not_claimed',
        "la bozza non è presa in carico da un'esecuzione (claimExecution): l'azione non parte",
      );
  }
  return { allowed: true };
}

// -----------------------------------------------------------------------------
// Gate con accesso ai dati
// -----------------------------------------------------------------------------

export interface AuthorizeActionParams {
  workspaceId: Id;
  agentSlug: string;
  clientId: Id | null;
  action: { id: string; level: ActionLevel; publishes?: boolean };
  draftId?: Id | null;
  target?: GateTarget | null;
  /** Vedi `ActionGateInput.requireExecutionClaim`. */
  requireExecutionClaim?: boolean;
}

export interface AuthorizeSpendParams {
  workspaceId: Id;
  clientId: Id | null;
  kind: SpendKind;
  /** Stima in euro; null = non stimabile. */
  estimatedEur: number | null;
  unverified?: boolean;
  maxPerRunEur?: number | null;
  spentInRunEur?: number;
  /** Persona che ha confermato esplicitamente la spesa. */
  confirmedBy?: Id | null;
  now?: Date;
}

export interface ActionGateOptions {
  /** Regola di spesa (di solito `costsSpendPolicy` di @hq/costs). Senza, ogni spesa chiede conferma. */
  spendPolicy?: SpendPolicy;
  /** Fuso del mese di spesa (default Europe/Rome). */
  timeZone?: string;
}

/** Gate collegato al DataStore: carica bozza, approvatore, account e tetti, poi decide. */
export class ActionGate {
  private readonly store: HqStore;
  private readonly options: ActionGateOptions;

  constructor(store: HqStore, options: ActionGateOptions = {}) {
    this.store = store;
    this.options = options;
  }

  loadDraft(draftId: Id): Promise<Draft | null> {
    return this.store.drafts.get(draftId);
  }

  async authorize(params: AuthorizeActionParams): Promise<GateDecision> {
    const draft = params.draftId ? await this.store.drafts.get(params.draftId) : null;
    const accounts = params.clientId ? await this.store.clientExtras.listAccounts(params.clientId) : [];
    let approver: ActionGateInput['approver'] = null;
    if (draft?.decidedBy) {
      approver = await this.store.clientExtras.memberAccess(
        params.workspaceId,
        draft.decidedBy,
        draft.clientId,
      );
    }
    return evaluateAction({
      workspaceId: params.workspaceId,
      requireExecutionClaim: params.requireExecutionClaim ?? false,
      action: params.action,
      agentSlug: params.agentSlug,
      clientId: params.clientId,
      draft,
      approver,
      target: params.target ?? null,
      accounts,
    });
  }

  async assertAllowed(params: AuthorizeActionParams): Promise<void> {
    const d = await this.authorize(params);
    if (!d.allowed) throw new GateError(d);
  }

  /**
   * Spese a consumo: decide la regola iniettata (`SpendPolicy`, una sola in tutto il progetto). Il tetto è
   * quello del workspace; quello del cliente, se impostato, è un sotto-tetto. Mese nel fuso di Roma.
   * Senza regola configurata si fallisce chiusi: ogni spesa chiede conferma.
   */
  async authorizeSpend(params: AuthorizeSpendParams): Promise<GateDecision> {
    const confirmed = Boolean(params.confirmedBy);
    const policy = this.options.spendPolicy;
    if (!policy) {
      return confirmed
        ? { allowed: true, note: `confermata da ${params.confirmedBy} (nessuna regola di spesa configurata)` }
        : deny('needs_confirmation', 'nessuna regola di spesa configurata: ogni spesa chiede conferma', true);
    }
    const settings = await this.store.workspaces.getSettings(params.workspaceId);
    const client = params.clientId ? await this.store.clients.get(params.clientId) : null;
    const timeZone = this.options.timeZone ?? DEFAULT_TIME_ZONE;
    const month = romeMonth(params.now ?? new Date(), timeZone);
    // stesso fuso per il mese e per i suoi confini: altrimenti a cavallo del mese si somma il mese sbagliato
    const spent = await this.store.costs.monthTotalEur(params.workspaceId, month, { timeZone });
    const clientCapEur = client?.monthlySpendCapEur ?? null;
    const spentClient =
      clientCapEur != null && params.clientId
        ? await this.store.costs.monthTotalEur(params.workspaceId, month, {
            clientId: params.clientId,
            timeZone,
          })
        : 0;
    const decision = policy.decide({
      kind: params.kind,
      estimatedEur: params.estimatedEur,
      unverified: params.unverified ?? false,
      workspaceCapEur: settings.monthlySpendCapEur,
      spentThisMonthEur: spent,
      clientCapEur,
      spentThisMonthClientEur: spentClient,
      maxPerRunEur: params.maxPerRunEur ?? null,
      spentInRunEur: params.spentInRunEur ?? 0,
    });
    if (decision.mode === 'autonomous') return { allowed: true, note: 'entro il tetto mensile' };
    const amount =
      params.estimatedEur == null ? 'costo non stimabile' : `stima ${params.estimatedEur.toFixed(2)} €`;
    if (!confirmed) return deny('needs_confirmation', `${decision.reasons.join('; ')}: ${amount}`, true);
    return {
      allowed: true,
      note: `confermata da ${params.confirmedBy}${decision.exceedsCap ? ' (oltre il tetto: lo segnala il registro)' : ''}`,
    };
  }
}
