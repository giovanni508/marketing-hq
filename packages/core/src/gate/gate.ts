import {
  type ActionLevel,
  type ClientAccount,
  canDecideDraft,
  type Draft,
  type Id,
  levelRequiresApproval,
  type MemberRole,
} from '../contracts/index.ts';
import type { HqStore } from '../store/extensions.ts';

export type GateCode =
  | 'draft_required'
  | 'draft_not_approved'
  | 'draft_already_executed'
  | 'draft_mismatch'
  | 'approver_not_allowed'
  | 'account_not_linked'
  | 'client_required'
  | 'needs_confirmation'
  | 'over_run_budget';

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
    (a) => a.clientId === clientId && a.service === target.service && a.externalId === target.externalId,
  );
  if (!linked)
    return deny(
      'account_not_linked',
      `l'account ${target.service} "${target.externalId}" non è agganciato a questo cliente: chiamata bloccata`,
    );
  return { allowed: true };
}

export interface ActionGateInput {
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
    draft.agentSlug !== input.agentSlug ||
    draft.actionId !== action.id ||
    draft.clientId !== input.clientId ||
    draft.level !== action.level
  )
    return deny(
      'draft_mismatch',
      'la bozza non corrisponde ad agente, azione, cliente o livello della richiesta',
    );
  if (action.publishes && !draft.isPublication)
    return deny(
      'draft_mismatch',
      'azione che pubblica: la bozza deve essere marcata come pubblicazione (approva solo il Capo)',
    );
  if (draft.status === 'executed' || draft.status === 'failed')
    return deny('draft_already_executed', `la bozza è già stata eseguita (${draft.status}): non si ripete`);
  if (draft.status !== 'approved' && draft.status !== 'edited')
    return deny('draft_not_approved', `la bozza è in stato "${draft.status}": serve l'approvazione`);
  if (!draft.decidedBy || !input.approver)
    return deny('approver_not_allowed', 'bozza senza approvatore verificabile');
  if (!canDecideDraft(input.approver.role, draft, input.approver.isAssigned))
    return deny(
      'approver_not_allowed',
      `chi ha approvato (${input.approver.role}) non è abilitato per questa bozza${draft.requiresCapo ? ' (spese e pubblicazioni le approva solo il Capo)' : ''}`,
    );
  return { allowed: true };
}

// -----------------------------------------------------------------------------
// Spese a consumo
// -----------------------------------------------------------------------------

export type SpendKind = 'image' | 'video' | 'audio' | 'other';

export interface SpendGateInput {
  kind: SpendKind;
  estimatedEur: number;
  /** Tetto mensile del workspace e del cliente (0 = ogni generazione chiede conferma). */
  workspaceCapEur: number;
  clientCapEur: number;
  spentThisMonthEur: number;
  /** Tetto per singola run dal manifest. */
  maxPerRunEur?: number;
  /** Persona che ha confermato esplicitamente la spesa. */
  confirmedBy?: Id | null;
}

/**
 * Regole di spesa: i video chiedono sempre conferma; con tetto a 0 € ogni spesa chiede conferma;
 * le immagini partono in autonomia solo entro il tetto mensile. Una spesa gratuita non serve confermarla.
 */
export function evaluateSpend(input: SpendGateInput): GateDecision {
  if (input.estimatedEur <= 0) return { allowed: true, note: 'nessun costo' };
  const confirmed = Boolean(input.confirmedBy);
  let needs: string | null = null;
  if (input.kind === 'video') needs = 'i video richiedono sempre conferma';
  else if (input.workspaceCapEur <= 0 || input.clientCapEur <= 0)
    needs = 'tetto di spesa a 0 €: ogni spesa richiede conferma';
  else if (input.spentThisMonthEur + input.estimatedEur > Math.min(input.workspaceCapEur, input.clientCapEur))
    needs = `la spesa supera il tetto mensile (${Math.min(input.workspaceCapEur, input.clientCapEur)} €)`;
  else if (input.maxPerRunEur !== undefined && input.estimatedEur > input.maxPerRunEur)
    needs = `la spesa supera il tetto per run dell'agente (${input.maxPerRunEur} €)`;

  if (needs && !confirmed)
    return deny('needs_confirmation', `${needs}: stima ${input.estimatedEur.toFixed(2)} €`, true);
  if (needs) return { allowed: true, note: `confermata da ${input.confirmedBy}` };
  return { allowed: true, note: 'entro il tetto mensile' };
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
}

export interface AuthorizeSpendParams {
  workspaceId: Id;
  clientId: Id | null;
  kind: SpendKind;
  estimatedEur: number;
  maxPerRunEur?: number;
  confirmedBy?: Id | null;
  now?: Date;
}

/** Gate collegato al DataStore: carica bozza, approvatore, account e tetti, poi decide. */
export class ActionGate {
  private readonly store: HqStore;

  constructor(store: HqStore) {
    this.store = store;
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

  async authorizeSpend(params: AuthorizeSpendParams): Promise<GateDecision> {
    const settings = await this.store.workspaces.getSettings(params.workspaceId);
    const client = params.clientId ? await this.store.clients.get(params.clientId) : null;
    const month = (params.now ?? new Date()).toISOString().slice(0, 7);
    const spent = await this.store.costs.monthTotalEur(
      params.workspaceId,
      month,
      params.clientId ? { clientId: params.clientId } : {},
    );
    return evaluateSpend({
      kind: params.kind,
      estimatedEur: params.estimatedEur,
      workspaceCapEur: settings.monthlySpendCapEur,
      clientCapEur: client ? client.monthlySpendCapEur : settings.monthlySpendCapEur,
      spentThisMonthEur: spent,
      maxPerRunEur: params.maxPerRunEur,
      confirmedBy: params.confirmedBy,
    });
  }
}
