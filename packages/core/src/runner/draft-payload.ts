import type { ActionSpec, Draft, Id, JsonValue } from '../contracts/index.ts';
import { payloadCoherenceIssue, reconcileEditedPayload } from '../guard/expected-call.ts';
import type { LoadedAgent } from '../registry/manifests.ts';
import type { HqStore } from '../store/extensions.ts';
import { browserPayloadIssues } from './browser-payload.ts';
import { checkPayload } from './output.ts';
import { checkDraftSemantics, type DraftStage, type SpendPricer } from './spend-check.ts';

/** Il payload di una bozza non rispetta lo schema (`inputSchema`) dell'azione del manifest. */
export class DraftPayloadError extends Error {
  readonly code = 'payload_invalid';
  readonly issues: string[];
  constructor(stage: 'creazione' | 'approvazione' | 'esecuzione' | 'modifica', issues: string[]) {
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
/** Costo stimato salvato sulla bozza e listino per ricalcolarlo (il core non dipende da `@hq/costs`). */
export interface DraftSpendContext {
  estimatedCostEur?: number | null;
  pricer?: SpendPricer | undefined;
}

export function draftPayloadIssues(
  action: Pick<ActionSpec, 'id' | 'inputSchema'> & Partial<Pick<ActionSpec, 'level' | 'cost' | 'browser'>>,
  payload: JsonValue,
  ctx?: DraftSpendContext & { stage?: DraftStage },
): string[] {
  if (!action.inputSchema && (action.level === 'action' || action.level === 'spend'))
    return [
      `l'azione "${action.id}" (livello ${action.level}) non ha lo schema del payload (inputSchema): non si approva né si esegue senza`,
    ];
  const schema = [...checkPayload(action, payload), ...browserPayloadIssues(action, payload)];
  // senza contesto (nessuna stima né listino) i controlli sul costo non hanno cosa confrontare: solo lo schema e il budget
  if (
    schema.length > 0 ||
    !action.level ||
    (!ctx && action.level === 'spend' && action.id !== 'ribilanciamento-budget')
  )
    return schema;
  // controlli che lo schema non sa fare: variazioni di budget, conteggi, costo della bozza sotto il tetto
  return checkDraftSemantics({ ...action, level: action.level }, payload, {
    stage: ctx?.stage ?? 'approvazione',
    estimatedCostEur: ctx?.estimatedCostEur ?? null,
    pricer: ctx?.pricer,
  }).issues.map((m) => `payload di "${action.id}": ${m}`);
}

export function assertDraftPayload(
  action: Pick<ActionSpec, 'id' | 'inputSchema'> & Partial<Pick<ActionSpec, 'level' | 'cost'>>,
  payload: JsonValue,
  stage: 'creazione' | 'approvazione' | 'esecuzione',
  ctx?: DraftSpendContext,
): void {
  const issues = draftPayloadIssues(action, payload, { ...ctx, stage });
  if (issues.length > 0) throw new DraftPayloadError(stage, issues);
}

/** Azioni che producono creatività da un pacchetto annunci (`pacchetto` nel payload). */
const PACKAGE_LINKED_ACTIONS = new Set(['creativita-statiche', 'script-video-ads']);
const PACKAGE_ACTION = 'pacchetto-annunci';

/**
 * `creativita-statiche` e `script-video-ads` non si approvano se il pacchetto annunci collegato non è approvato: bozza
 * `pacchetto-annunci` dello stesso cliente (per `draftId` se indicato, altrimenti per titolo) in stato approvato o
 * modificato. Senza `pacchetto` nel payload non c'è nulla da verificare.
 */
async function linkedPackageIssue(
  store: HqStore,
  draft: Draft,
  actionId: string,
  payload: JsonValue,
): Promise<string | null> {
  if (!PACKAGE_LINKED_ACTIONS.has(actionId)) return null;
  const pkg =
    typeof payload === 'object' && payload !== null && !Array.isArray(payload) ? payload.pacchetto : null;
  if (typeof pkg !== 'object' || pkg === null || Array.isArray(pkg)) return null;
  const fail = (why: string) =>
    `il pacchetto annunci collegato non è approvato (${why}): approva prima il pacchetto, poi la spesa`;
  const ok = (d: Draft | null | undefined) =>
    d != null &&
    d.workspaceId === draft.workspaceId &&
    d.clientId === draft.clientId &&
    d.actionId === PACKAGE_ACTION &&
    (d.status === 'approved' || d.status === 'edited' || d.status === 'executed');
  if (typeof pkg.draftId === 'string' && pkg.draftId) {
    // un id che non è nemmeno un id valido (errore del DB) vale come "non trovato"
    const d = await store.drafts.get(pkg.draftId).catch(() => null);
    return ok(d) ? null : fail(`la bozza ${pkg.draftId} non è un pacchetto approvato di questo cliente`);
  }
  const title = typeof pkg.titolo === 'string' ? pkg.titolo : '';
  const all = await store.drafts.list(draft.workspaceId, draft.clientId ? { clientId: draft.clientId } : {});
  return all.some((d) => ok(d) && d.title === title)
    ? null
    : fail(`nessun pacchetto approvato intitolato "${title}"`);
}

/**
 * Decisione su una bozza con il controllo dello schema: approvare (o approvare con modifiche) è possibile solo se il
 * payload finale rispetta `inputSchema` dell'azione, anche dentro `mcp` annidato. Il DB non conosce i manifest, quindi
 * l'app deve decidere le bozze da qui (e non con `store.drafts.decide` diretto); il runner e l'esecutore delle porte
 * ricontrollano comunque prima di eseguire. Il rifiuto passa sempre.
 */
export async function decideDraft(
  deps: {
    store: HqStore;
    agents: { get(slug: string): LoadedAgent | undefined };
    /** Listino (`@hq/costs`) per ricalcolare il costo delle bozze di spesa; senza, la stima è sconosciuta. */
    spendPricer?: SpendPricer;
  },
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
    const linked = await linkedPackageIssue(deps.store, draft, action.id, payload);
    if (linked) throw new DraftPayloadError('approvazione', [linked]);
    assertDraftPayload(action, payload, 'approvazione', {
      estimatedCostEur: draft.estimatedCostEur,
      pricer: deps.spendPricer,
    });
    // una modifica non rende "sconosciuta" una stima che il listino conosceva (modello fuori listino, servizio a
    // crediti): chi approva vedrebbe un importo che nessuno può più verificare. La bozza va rifatta.
    if (decision.status === 'edited' && action.level === 'spend' && deps.spendPricer) {
      const ctx = {
        stage: 'approvazione' as const,
        estimatedCostEur: draft.estimatedCostEur,
        pricer: deps.spendPricer,
      };
      const before = checkDraftSemantics(action, draft.originalPayload ?? draft.payload, ctx);
      const after = checkDraftSemantics(action, payload, ctx);
      if (after.costUnknown && !before.costUnknown)
        throw new DraftPayloadError('approvazione', [
          `payload di "${action.id}": la modifica usa un modello o un servizio che il listino non conosce, la stima salvata (${draft.estimatedCostEur ?? '?'} €) non è più verificabile: rifai la bozza`,
        ]);
    }
  }
  return deps.store.drafts.decide(draftId, decision);
}

/**
 * "Salva" di una bozza in attesa (decisione 135): gli stessi controlli di `decideDraft` con modifiche, senza
 * approvare. La chiamata annidata (`mcp`) si riallinea al testo mostrato o la modifica si rifiuta; il payload deve
 * rispettare lo schema dell'azione (anche dentro `mcp`) e i controlli di spesa (costo ricalcolato dal listino, mai
 * un modello che il listino non conosce se la stima era verificabile). Poi `store.drafts.updatePayload`: il DB ammette
 * chi opera sul cliente (spese e pubblicazioni: solo il Capo) e rispetta il lock morbido di un'altra persona.
 */
export async function updateDraftPayload(
  deps: {
    store: HqStore;
    agents: { get(slug: string): LoadedAgent | undefined };
    spendPricer?: SpendPricer;
  },
  draftId: Id,
  payload: JsonValue,
  options: { expectedUpdatedAt?: string | null } = {},
): Promise<Draft> {
  const draft = await deps.store.drafts.get(draftId);
  if (!draft) throw new Error(`bozza ${draftId} non trovata`);
  if (draft.status !== 'pending')
    throw new DraftPayloadError('modifica', ['bozza già decisa: il contenuto non si modifica']);
  const action = deps.agents.get(draft.agentSlug)?.manifest.actions.find((a) => a.id === draft.actionId);
  if (!action)
    throw new DraftPayloadError('modifica', [
      `azione "${draft.actionId}" non nel manifest di ${draft.agentSlug}`,
    ]);
  const r = reconcileEditedPayload(draft.payload, payload);
  if (r.issue)
    throw new DraftPayloadError('modifica', [
      `la modifica rende incoerente ciò che vedi con la chiamata che si eseguirebbe: ${r.issue}`,
    ]);
  const next = r.payload as JsonValue;
  const issues = draftPayloadIssues(action, next, {
    stage: 'approvazione',
    estimatedCostEur: draft.estimatedCostEur,
    pricer: deps.spendPricer,
  });
  if (issues.length > 0) throw new DraftPayloadError('modifica', issues);
  if (action.level === 'spend' && deps.spendPricer) {
    const ctx = {
      stage: 'approvazione' as const,
      estimatedCostEur: draft.estimatedCostEur,
      pricer: deps.spendPricer,
    };
    const before = checkDraftSemantics(action, draft.originalPayload ?? draft.payload, ctx);
    const after = checkDraftSemantics(action, next, ctx);
    if (after.costUnknown && !before.costUnknown)
      throw new DraftPayloadError('modifica', [
        `payload di "${action.id}": la modifica usa un modello o un servizio che il listino non conosce, la stima salvata (${draft.estimatedCostEur ?? '?'} €) non è più verificabile`,
      ]);
  }
  return deps.store.drafts.updatePayload(draftId, next, options);
}
