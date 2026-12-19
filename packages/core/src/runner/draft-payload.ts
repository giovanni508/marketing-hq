import type { ActionSpec, Draft, Id, JsonValue } from '../contracts/index.ts';
import { payloadCoherenceIssue, reconcileEditedPayload } from '../guard/expected-call.ts';
import type { LoadedAgent } from '../registry/manifests.ts';
import type { HqStore } from '../store/extensions.ts';
import { checkPayload } from './output.ts';

/** Il payload di una bozza non rispetta lo schema (`inputSchema`) dell'azione del manifest. */
export class DraftPayloadError extends Error {
  readonly code = 'payload_invalid';
  readonly issues: string[];
  constructor(stage: 'creazione' | 'approvazione' | 'esecuzione', issues: string[]) {
    super(
      `il payload della bozza non rispetta lo schema dell'azione (${stage}): ${issues.slice(0, 5).join('; ')}`,
    );
    this.name = 'DraftPayloadError';
    this.issues = issues;
  }
}

/**
 * Errori del payload contro lo schema completo dell'azione (anche dentro `mcp`). Vuoto = conforme.
 * Fuori dalle run (approvazione, esecuzione, porte protette) un'azione `action`/`spend` senza `inputSchema` fallisce
 * chiusa: niente schema = niente modo di sapere cosa si approva o si esegue.
 */
export function draftPayloadIssues(
  action: Pick<ActionSpec, 'id' | 'inputSchema'> & Partial<Pick<ActionSpec, 'level'>>,
  payload: JsonValue,
): string[] {
  if (!action.inputSchema && (action.level === 'action' || action.level === 'spend'))
    return [
      `l'azione "${action.id}" (livello ${action.level}) non ha lo schema del payload (inputSchema): non si approva né si esegue senza`,
    ];
  return checkPayload(action, payload);
}

export function assertDraftPayload(
  action: Pick<ActionSpec, 'id' | 'inputSchema'> & Partial<Pick<ActionSpec, 'level'>>,
  payload: JsonValue,
  stage: 'creazione' | 'approvazione' | 'esecuzione',
): void {
  const issues = draftPayloadIssues(action, payload);
  if (issues.length > 0) throw new DraftPayloadError(stage, issues);
}

/**
 * Decisione su una bozza con il controllo dello schema: approvare (o approvare con modifiche) è possibile solo se il
 * payload finale rispetta `inputSchema` dell'azione, anche dentro `mcp` annidato. Il DB non conosce i manifest, quindi
 * l'app deve decidere le bozze da qui (e non con `store.drafts.decide` diretto); il runner e l'esecutore delle porte
 * ricontrollano comunque prima di eseguire. Il rifiuto passa sempre.
 */
export async function decideDraft(
  deps: { store: HqStore; agents: { get(slug: string): LoadedAgent | undefined } },
  draftId: Id,
  decisionInput: Parameters<HqStore['drafts']['decide']>[1],
): Promise<Draft> {
  let decision = decisionInput;
  if (decision.status !== 'rejected') {
    const draft = await deps.store.drafts.get(draftId);
    if (!draft) throw new Error(`bozza ${draftId} non trovata`);
    const action = deps.agents.get(draft.agentSlug)?.manifest.actions.find((a) => a.id === draft.actionId);
    if (!action)
      throw new DraftPayloadError('approvazione', [
        `azione "${draft.actionId}" non nel manifest di ${draft.agentSlug}`,
      ]);
    let payload: JsonValue = decision.payload ?? draft.payload;
    if (decision.status === 'edited' && decision.payload !== undefined) {
      // chi approva modifica il testo mostrato: la chiamata annidata (mcp) si riallinea, o la modifica si rifiuta
      const r = reconcileEditedPayload(draft.payload, decision.payload);
      if (r.issue)
        throw new DraftPayloadError('approvazione', [
          `la modifica rende incoerente ciò che vedi con la chiamata che si eseguirebbe: ${r.issue}`,
        ]);
      payload = r.payload as JsonValue;
      decision = { ...decision, payload };
    } else {
      const issue = payloadCoherenceIssue(payload);
      if (issue) throw new DraftPayloadError('approvazione', [issue]);
    }
    assertDraftPayload(action, payload, 'approvazione');
  }
  return deps.store.drafts.decide(draftId, decision);
}
