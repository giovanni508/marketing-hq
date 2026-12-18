import { makeEvent } from '../bus/event-bus.ts';
import type { ActionSpec, Draft, DriveLink, EventBus, Id, JsonValue } from '../contracts/index.ts';
import { ActionGate, GateError } from '../gate/gate.ts';
import type { LoadedAgent } from '../registry/manifests.ts';
import type { HqStore } from '../store/extensions.ts';

/** Esegue un'azione reale (con le porte già protette dal gate). Restituisce il risultato da registrare. */
export type ActionHandler = (input: {
  draft: Draft;
  action: ActionSpec;
  /** Payload approvato (se la bozza è stata modificata, quello modificato). */
  payload: JsonValue;
}) => Promise<{ result: JsonValue; driveLinks?: DriveLink[] }>;

export interface ApprovedActionExecutorDeps {
  store: HqStore;
  bus: EventBus;
  agents: { get(slug: string): LoadedAgent | undefined };
  /** Un handler per ogni azione reale, chiave `"<agente>.<azione>"`. */
  handlers: Record<string, ActionHandler>;
  gate?: ActionGate;
  now?: () => Date;
}

/**
 * Esegue le azioni reali SOLO dopo il gate: bozza approvata (o modificata) da un ruolo abilitato,
 * mai due volte, mai per account non agganciati. Registra l'esito sulla bozza.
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

    await this.gate.assertAllowed({
      workspaceId: draft.workspaceId,
      agentSlug: draft.agentSlug,
      clientId: draft.clientId,
      action: { id: action.id, level: action.level, publishes: action.publishes },
      draftId: draft.id,
    });

    const handler = this.d.handlers[`${draft.agentSlug}.${draft.actionId}`];
    if (!handler) throw new Error(`nessun esecutore registrato per ${draft.agentSlug}.${draft.actionId}`);

    let outcome: Awaited<ReturnType<ActionHandler>>;
    let ok = true;
    try {
      outcome = await handler({ draft, action, payload: draft.payload });
    } catch (e) {
      if (e instanceof GateError) throw e;
      ok = false;
      outcome = { result: { errore: (e as Error).message } };
    }
    const done = await store.drafts.markExecuted(draft.id, {
      ok,
      executionResult: outcome.result,
      driveLinks: outcome.driveLinks,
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
