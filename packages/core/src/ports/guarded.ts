import type { ActionSpec, Draft, GhlPort, Id, JsonValue, MetaAdsPort } from '../contracts/index.ts';
import { type ActionGate, GateError, type GateTarget } from '../gate/gate.ts';
import { draftPayloadIssues } from '../runner/draft-payload.ts';

export interface GuardContext {
  workspaceId: Id;
  clientId: Id | null;
  agentSlug: string;
  gate: ActionGate;
  /**
   * Manifest degli agenti (di solito l'`AgentRegistry`): serve a sapere quale operazione esegue l'azione della
   * bozza (`ActionSpec.operation`). Senza, le azioni reali sono bloccate (si fallisce chiusi).
   */
  agents?: { get(slug: string): { manifest: { actions: ActionSpec[] } } | undefined };
}

const mismatch = (reason: string): GateError =>
  new GateError({ allowed: false, code: 'draft_mismatch', reason });

/** Uguaglianza strutturale di due valori JSON (ordine delle chiavi indifferente). */
export function sameJson(a: JsonValue | undefined, b: JsonValue | undefined): boolean {
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((x, i) => sameJson(x, b[i]));
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    return ka.every((k) => k in b && sameJson(a[k], (b as Record<string, JsonValue>)[k]));
  }
  return false;
}

type Payload = Record<string, JsonValue>;

/** `params.body.type` della chiamata MCP approvata (in GHL il canale di `send-a-new-message`: SMS, Email…). */
const mcpBodyType = (p: Payload): JsonValue | undefined => {
  const mcp = p.mcp;
  if (typeof mcp !== 'object' || mcp === null || Array.isArray(mcp)) return undefined;
  const params = mcp.params;
  if (typeof params !== 'object' || params === null || Array.isArray(params)) return undefined;
  const body = params.body;
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return undefined;
  return body.type;
};

const sameChannel = (a: unknown, b: unknown): boolean =>
  typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();

/**
 * Valore del campo tra i suoi alias (i manifest usano nomi italiani, es. `testo`). Se il payload contiene due
 * nomi dello stesso campo con valori diversi non si sceglie: la chiamata è rifiutata (non si sa cosa è stato
 * approvato).
 */
const field = (p: Payload, ...names: string[]): JsonValue | undefined => {
  const present = names.filter((n) => n in p);
  const first = present[0];
  if (first === undefined) return undefined;
  for (const n of present.slice(1))
    if (!sameJson(p[first], p[n]))
      throw mismatch(
        `il payload approvato ha "${first}" e "${n}" con valori diversi: non si sa quale sia stato approvato`,
      );
  return p[first];
};

/**
 * Per ogni operazione reale: cosa della chiamata deve coincidere con il payload approvato.
 * Restituisce il motivo della differenza, o null se coincide. Un campo che il payload non ha (es. la Location)
 * non si confronta: lo controlla il gate sugli account agganciati al cliente.
 */
const BINDINGS: Record<string, (payload: Payload, input: Record<string, unknown>) => string | null> = {
  'ghl.replyToReview': (p, i) => {
    if (field(p, 'reviewId') !== i.reviewId) return 'la recensione non è quella della bozza approvata';
    if (field(p, 'testo', 'text') !== i.text) return 'il testo non è quello approvato';
    const loc = field(p, 'locationId');
    if (loc !== undefined && loc !== i.locationId) return 'la Location non è quella della bozza';
    return null;
  },
  'ghl.sendReviewRequest': (p, i) => {
    if (field(p, 'contactId') !== i.contactId) return 'il contatto non è quello della bozza approvata';
    // il canale può essere in cima al payload (`canale`) e/o nella chiamata MCP approvata (`mcp.params.body.type`)
    const shown = field(p, 'canale', 'channel');
    const mcpType = mcpBodyType(p);
    if (shown === undefined && mcpType === undefined)
      return 'il canale non è indicato nella bozza approvata (né canale né params.body.type): non verificabile';
    for (const v of [shown, mcpType])
      if (v !== undefined && !sameChannel(v, i.channel)) return 'il canale non è quello approvato';
    if (field(p, 'testo', 'text') !== i.text) return 'il testo non è quello approvato';
    const loc = field(p, 'locationId');
    if (loc !== undefined && loc !== i.locationId) return 'la Location non è quella della bozza';
    return null;
  },
  'meta-ads.createPausedCampaign': (p, i) => {
    if (field(p, 'adAccountId') !== i.adAccountId) return "l'ad account non è quello della bozza approvata";
    if (!sameJson(field(p, 'spec'), i.spec as JsonValue)) return 'la campagna non è quella approvata';
    return null;
  },
  'meta-ads.publishPost': (p, i) => {
    if (field(p, 'channel', 'canale') !== i.channel) return 'il canale non è quello approvato';
    if (field(p, 'pageOrIgId', 'pageId') !== i.pageOrIgId) return 'la pagina non è quella approvata';
    if (field(p, 'caption', 'testo') !== i.caption) return 'la didascalia non è quella approvata';
    if (!sameJson(field(p, 'mediaUrls') ?? [], (i.mediaUrls ?? []) as JsonValue))
      return 'i contenuti multimediali non sono quelli approvati';
    return null;
  },
};

/** Controlla che la bozza esegua proprio questa operazione, verso questo destinatario, con questo contenuto. */
function bindDraft(ctx: GuardContext, draft: Draft, operation: string, input: Record<string, unknown>): void {
  const action = ctx.agents?.get(draft.agentSlug)?.manifest.actions.find((a) => a.id === draft.actionId);
  if (!action)
    throw mismatch(
      `azione "${draft.actionId}" non verificabile nel manifest di ${draft.agentSlug}: chiamata bloccata`,
    );
  if (action.operation !== operation)
    throw mismatch(
      `la bozza approva "${action.operation ?? action.id}", non "${operation}": metodo diverso da quello approvato`,
    );
  const payload = draft.payload;
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload))
    throw mismatch('payload della bozza non verificabile');
  // schema dell'azione: assente (azione/spesa) o non rispettato = chiamata bloccata
  const schemaIssues = draftPayloadIssues(action, payload);
  if (schemaIssues.length > 0)
    throw mismatch(`payload non conforme allo schema dell'azione: ${schemaIssues.slice(0, 3).join('; ')}`);
  const check = BINDINGS[operation];
  if (!check) throw mismatch(`operazione "${operation}" senza controllo del contenuto: chiamata bloccata`);
  const why = check(payload, input);
  if (why) throw mismatch(`${why}: la chiamata deve eseguire esattamente la bozza approvata`);
}

/** Controlla l'account e, per le azioni reali, la bozza approvata, presa in carico e identica alla chiamata. */
async function guard(
  ctx: GuardContext,
  target: GateTarget,
  real: { draftId: Id; publishes: boolean; operation: string; input: Record<string, unknown> } | null,
): Promise<void> {
  if (!real) {
    const d = await ctx.gate.authorize({
      workspaceId: ctx.workspaceId,
      agentSlug: ctx.agentSlug,
      clientId: ctx.clientId,
      action: { id: 'lettura', level: 'read' },
      target,
    });
    if (!d.allowed) throw new GateError(d);
    return;
  }
  const draft = await ctx.gate.loadDraft(real.draftId);
  if (!draft) throw new GateError({ allowed: false, code: 'draft_required', reason: 'bozza inesistente' });
  if (draft.level !== 'action' && draft.level !== 'spend')
    throw mismatch(`la bozza è di livello "${draft.level}": non autorizza azioni reali`);
  // prima stato, approvatore, workspace, cliente e presa in carico; poi metodo e contenuto
  await ctx.gate.assertAllowed({
    workspaceId: ctx.workspaceId,
    agentSlug: ctx.agentSlug,
    clientId: ctx.clientId,
    action: { id: draft.actionId, level: draft.level, publishes: real.publishes },
    draftId: real.draftId,
    target,
    requireExecutionClaim: true,
  });
  bindDraft(ctx, draft, real.operation, real.input);
}

/** GHL protetto: account agganciato al cliente per ogni chiamata, bozza approvata per le azioni reali. */
export function guardGhl(inner: GhlPort, ctx: GuardContext): GhlPort {
  const t = (locationId: string): GateTarget => ({
    service: 'ghl',
    externalId: locationId,
    kind: 'location',
  });
  return {
    async listReviews(input) {
      await guard(ctx, t(input.locationId), null);
      return inner.listReviews(input);
    },
    async replyToReview(input) {
      // La risposta a una recensione è pubblica: la approva solo il Capo.
      await guard(ctx, t(input.locationId), {
        draftId: input.draftId,
        publishes: true,
        operation: 'ghl.replyToReview',
        input,
      });
      return inner.replyToReview(input);
    },
    async listAppointments(input) {
      await guard(ctx, t(input.locationId), null);
      return inner.listAppointments(input);
    },
    async listNewLeads(input) {
      await guard(ctx, t(input.locationId), null);
      return inner.listNewLeads(input);
    },
    async sendReviewRequest(input) {
      await guard(ctx, t(input.locationId), {
        draftId: input.draftId,
        publishes: false,
        operation: 'ghl.sendReviewRequest',
        input,
      });
      return inner.sendReviewRequest(input);
    },
  };
}

/**
 * Meta Ads protetto. `publishPost` non ha un `draftId` nella firma del contratto: lo si lega qui
 * (`draftId`), e la bozza deve essere una pubblicazione approvata dal Capo. La chiave di idempotenza del post
 * deve essere l'id della bozza: un nuovo tentativo non duplica.
 */
export function guardMetaAds(
  inner: MetaAdsPort,
  ctx: GuardContext,
  options: { draftId?: Id } = {},
): MetaAdsPort {
  const t = (externalId: string): GateTarget => ({ service: 'meta-ads', externalId });
  return {
    async getInsights(input) {
      await guard(ctx, t(input.adAccountId), null);
      return inner.getInsights(input);
    },
    async listCampaigns(adAccountId) {
      await guard(ctx, t(adAccountId), null);
      return inner.listCampaigns(adAccountId);
    },
    async createPausedCampaign(input) {
      await guard(ctx, t(input.adAccountId), {
        draftId: input.draftId,
        publishes: false,
        operation: 'meta-ads.createPausedCampaign',
        input,
      });
      return inner.createPausedCampaign(input);
    },
    async publishPost(input) {
      if (!options.draftId)
        throw new GateError({
          allowed: false,
          code: 'draft_required',
          reason: 'pubblicazione senza bozza approvata',
        });
      await guard(ctx, t(input.pageOrIgId), {
        draftId: options.draftId,
        publishes: true,
        operation: 'meta-ads.publishPost',
        input,
      });
      if (input.idempotencyKey !== options.draftId)
        throw mismatch("la chiave di idempotenza del post deve essere l'id della bozza approvata");
      return inner.publishPost(input);
    },
    async listComments(input) {
      await guard(ctx, t(input.pageOrIgId), null);
      return inner.listComments(input);
    },
  };
}
