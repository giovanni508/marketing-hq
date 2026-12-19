import type { ActionSpec, Draft, Id, JsonValue } from '../contracts/index.ts';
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

/** Errori del payload contro lo schema completo dell'azione (anche dentro `mcp`). Vuoto = conforme. */
export function draftPayloadIssues(
  action: Pick<ActionSpec, 'id' | 'inputSchema'>,
  payload: JsonValue,
): string[] {
  return checkPayload(action, payload);
}

export function assertDraftPayload(
  action: Pick<ActionSpec, 'id' | 'inputSchema'>,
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
  decision: Parameters<HqStore['drafts']['decide']>[1],
): Promise<Draft> {
  if (decision.status !== 'rejected') {
    const draft = await deps.store.drafts.get(draftId);
    if (!draft) throw new Error(`bozza ${draftId} non trovata`);
    const action = deps.agents.get(draft.agentSlug)?.manifest.actions.find((a) => a.id === draft.actionId);
    if (!action)
      throw new DraftPayloadError('approvazione', [
        `azione "${draft.actionId}" non nel manifest di ${draft.agentSlug}`,
      ]);
    assertDraftPayload(action, decision.payload ?? draft.payload, 'approvazione');
  }
  return deps.store.drafts.decide(draftId, decision);
}
