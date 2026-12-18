import type { GhlPort, Id, MetaAdsPort } from '../contracts/index.ts';
import { type ActionGate, GateError, type GateTarget } from '../gate/gate.ts';

export interface GuardContext {
  workspaceId: Id;
  clientId: Id | null;
  agentSlug: string;
  gate: ActionGate;
}

/** Controlla l'account e, per le azioni reali, la bozza approvata. */
async function guard(
  ctx: GuardContext,
  target: GateTarget,
  real: { draftId: Id; publishes: boolean } | null,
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
    throw new GateError({
      allowed: false,
      code: 'draft_mismatch',
      reason: `la bozza è di livello "${draft.level}": non autorizza azioni reali`,
    });
  await ctx.gate.assertAllowed({
    workspaceId: ctx.workspaceId,
    agentSlug: ctx.agentSlug,
    clientId: ctx.clientId,
    action: { id: draft.actionId, level: draft.level, publishes: real.publishes },
    draftId: real.draftId,
    target,
  });
}

/** GHL protetto: account agganciato al cliente per ogni chiamata, bozza approvata per le azioni reali. */
export function guardGhl(inner: GhlPort, ctx: GuardContext): GhlPort {
  const t = (locationId: string): GateTarget => ({ service: 'ghl', externalId: locationId });
  return {
    async listReviews(input) {
      await guard(ctx, t(input.locationId), null);
      return inner.listReviews(input);
    },
    async replyToReview(input) {
      // La risposta a una recensione è pubblica: la approva solo il Capo.
      await guard(ctx, t(input.locationId), { draftId: input.draftId, publishes: true });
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
      await guard(ctx, t(input.locationId), { draftId: input.draftId, publishes: false });
      return inner.sendReviewRequest(input);
    },
  };
}

/**
 * Meta Ads protetto. `publishPost` non ha un `draftId` nella firma del contratto: lo si lega qui
 * (`draftId`), e la bozza deve essere una pubblicazione approvata dal Capo.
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
      await guard(ctx, t(input.adAccountId), { draftId: input.draftId, publishes: false });
      return inner.createPausedCampaign(input);
    },
    async publishPost(input) {
      if (!options.draftId)
        throw new GateError({
          allowed: false,
          code: 'draft_required',
          reason: 'pubblicazione senza bozza approvata',
        });
      await guard(ctx, t(input.pageOrIgId), { draftId: options.draftId, publishes: true });
      return inner.publishPost(input);
    },
    async listComments(input) {
      await guard(ctx, t(input.pageOrIgId), null);
      return inner.listComments(input);
    },
  };
}
