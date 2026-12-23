import { makeEvent } from '../bus/event-bus.ts';
import {
  type ActionSpec,
  type Draft,
  type DriveLink,
  type EventBus,
  type Id,
  isActionActive,
  type JsonValue,
  maxExecutionAttempts,
} from '../contracts/index.ts';
import { ActionGate, GateError } from '../gate/gate.ts';
import type { LoadedAgent } from '../registry/manifests.ts';
import type { HqStore } from '../store/extensions.ts';
import { assertDraftPayload } from './draft-payload.ts';
import type { SpendPricer } from './spend-check.ts';
import { connectorIsIdempotent } from './write-outcome.ts';

/** Esegue un'azione reale (con le porte già protette dal gate). Restituisce il risultato da registrare. */
export type ActionHandler = (input: {
  draft: Draft;
  action: ActionSpec;
  /** Payload approvato (se la bozza è stata modificata, quello modificato). */
  payload: JsonValue;
  /** Chiave di idempotenza verso il servizio esterno: l'id della bozza (un nuovo tentativo non duplica). */
  idempotencyKey: string;
}) => Promise<{ result: JsonValue; driveLinks?: DriveLink[] }>;

/**
 * L'esecutore non sa se l'azione è avvenuta (timeout dopo l'invio, risposta persa). Con un servizio senza
 * idempotenza un nuovo tentativo potrebbe duplicarla: la bozza va in "da verificare" (`executionUnverifiedAt`) e
 * solo il Capo la chiude (`confirmExecutionOutcome`).
 */
export class AmbiguousOutcomeError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'AmbiguousOutcomeError';
  }
}

export interface ApprovedActionExecutorDeps {
  store: HqStore;
  bus: EventBus;
  agents: { get(slug: string): LoadedAgent | undefined };
  /** Un handler per ogni azione reale, chiave `"<agente>.<azione>"`. */
  handlers: Record<string, ActionHandler>;
  gate?: ActionGate;
  /**
   * Azioni (`"<agente>.<azione>"`) il cui servizio NON ha idempotenza, in aggiunta alla regola del connettore
   * (`connectorIsIdempotent`: solo GHL lo è; Meta e i connettori ignoti no): una presa in carico scaduta senza esito
   * non si riprende, diventa "da verificare".
   */
  nonIdempotentActions?: readonly string[];
  /** Listino per ricalcolare il costo delle bozze di spesa prima dell'esecuzione (senza: stima sconosciuta). */
  spendPricer?: SpendPricer;
  now?: () => Date;
}

/**
 * Esegue le azioni reali SOLO dopo il gate: bozza approvata (o modificata) da un ruolo abilitato,
 * mai due volte, mai per account non agganciati. Prima prende in carico l'esecuzione in modo atomico
 * (`claimExecution`): due computer insieme non la eseguono entrambi. Un'esecuzione fallita si può ritentare
 * (al massimo 3 tentativi) con la stessa chiave di idempotenza. Registra l'esito sulla bozza.
 */
export class ApprovedActionExecutor {
  private readonly d: ApprovedActionExecutorDeps;
  private readonly gate: ActionGate;

  constructor(deps: ApprovedActionExecutorDeps) {
    this.d = deps;
    this.gate = deps.gate ?? new ActionGate(deps.store);
  }

  async execute(draftId: Id, executedBy: Id | null): Promise<Draft> {
    const { store } = this.d;
    const draft = await store.drafts.get(draftId);
    if (!draft) throw new Error(`bozza ${draftId} non trovata`);
    const agent = this.d.agents.get(draft.agentSlug);
    const action = agent?.manifest.actions.find((a) => a.id === draft.actionId);
    if (!agent || !action)
      throw new Error(`azione "${draft.actionId}" non nel manifest di ${draft.agentSlug}`);
    // Fase 1: un'azione usata solo da automazioni "in arrivo" non si esegue, nemmeno con una bozza approvata
    if (!isActionActive(agent.manifest, action.id))
      throw new GateError({
        allowed: false,
        code: 'action_not_active',
        reason: `l'azione "${action.name}" di ${agent.manifest.name} non è attiva in Fase 1: la bozza non si esegue`,
      });

    // schema completo dell'azione sul payload approvato: fallisce chiuso, prima del gate e della presa in carico
    assertDraftPayload(action, draft.payload, 'esecuzione', {
      estimatedCostEur: draft.estimatedCostEur,
      pricer: this.d.spendPricer,
    });
    await this.gate.assertAllowed({
      workspaceId: draft.workspaceId,
      agentSlug: draft.agentSlug,
      clientId: draft.clientId,
      action: { id: action.id, level: action.level, publishes: action.publishes },
      draftId: draft.id,
    });

    const handler = this.d.handlers[`${draft.agentSlug}.${draft.actionId}`];
    if (!handler) throw new Error(`nessun esecutore registrato per ${draft.agentSlug}.${draft.actionId}`);

    // Idempotenza dal connettore dell'azione (come nel Runner: solo GHL accetta la chiave), più l'elenco esplicito.
    // Un esecutore costruito senza `nonIdempotentActions` non deve riprendere una presa in carico scaduta di Meta.
    const connector = action.connector ?? action.operation?.split('.')[0] ?? null;
    const idempotent =
      connectorIsIdempotent(connector) &&
      !(this.d.nonIdempotentActions ?? []).includes(`${draft.agentSlug}.${draft.actionId}`);
    const claimed = await store.drafts.claimExecution(draft.id, 300, { idempotent });
    if (!claimed) {
      const now = await store.drafts.get(draft.id);
      if (now?.status === 'executed')
        throw new GateError({
          allowed: false,
          code: 'draft_already_executed',
          reason: 'la bozza è già stata eseguita (executed): non si ripete',
        });
      throw new GateError({
        allowed: false,
        code: 'draft_not_claimed',
        reason: now?.executionUnverifiedAt
          ? `esito dell'esecuzione da verificare (${now.executionUnverifiedNote ?? 'esito ignoto'}): nessun nuovo tentativo finché il Capo non conferma com'è andata`
          : (now?.executionAttempts ?? 0) >= maxExecutionAttempts(draft)
            ? `tentativi di esecuzione esauriti (${maxExecutionAttempts(draft)}): serve una nuova bozza`
            : "un'altra esecuzione di questa bozza è in corso: non si duplica",
      });
    }

    let outcome: Awaited<ReturnType<ActionHandler>>;
    let ok = true;
    let unverified: { note: string } | undefined;
    try {
      outcome = await handler({
        draft: claimed,
        action,
        payload: claimed.payload,
        idempotencyKey: claimed.id,
      });
    } catch (e) {
      ok = false;
      if (e instanceof AmbiguousOutcomeError)
        unverified = {
          note: `${e.message}. Controlla sul servizio se l'azione è avvenuta, poi conferma l'esito: nessun nuovo tentativo prima`,
        };
      outcome = {
        result: {
          errore: (e as Error).message,
          ...(e instanceof GateError ? { codice: e.code } : {}),
        },
      };
    }
    const done = await store.drafts.markExecuted(draft.id, {
      // si chiude solo la propria presa in carico
      attempt: claimed.executionAttempts ?? 0,
      ok,
      executionResult: outcome.result,
      driveLinks: outcome.driveLinks,
      ...(unverified ? { unverified } : {}),
    });
    try {
      await store.collaboration.logActivity({
        workspaceId: draft.workspaceId,
        clientId: draft.clientId,
        actor: executedBy ? { type: 'person', userId: executedBy } : { type: 'system' },
        type: 'draft.executed',
        summary: ok ? `Azione eseguita: ${draft.title}` : `Azione non riuscita: ${draft.title}`,
        subject: { type: 'draft', id: draft.id },
        payload: {},
      });
    } catch {
      /* il feed è best effort */
    }
    await this.d.bus.publish(
      makeEvent(
        'draft.executed',
        draft.workspaceId,
        executedBy ? { type: 'person', userId: executedBy } : { type: 'system' },
        {
          draftId: draft.id,
          runId: draft.runId,
          agentSlug: draft.agentSlug,
          clientId: draft.clientId,
          ok,
          driveLinks: outcome.driveLinks ?? [],
        },
        this.d.now?.(),
      ),
    );
    return done;
  }
}
