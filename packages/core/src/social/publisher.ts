import type {
  ActionSpec,
  Draft,
  EventBus,
  Id,
  Job,
  JsonObject,
  MetaAdsPort,
  SocialPlan,
  SocialPlanItem,
  SocialPost,
} from '../contracts/index.ts';
import { DEFAULT_TIME_ZONE } from '../defaults/time.ts';
import { ActionGate, GateError } from '../gate/gate.ts';
import type { JobHandler } from '../jobs/worker.ts';
import { JobSkipped } from '../jobs/worker.ts';
import { guardMetaAds } from '../ports/guarded.ts';
import type { LoadedAgent } from '../registry/manifests.ts';
import { AmbiguousOutcomeError, ApprovedActionExecutor } from '../runner/actions.ts';
import { decideDraft } from '../runner/draft-payload.ts';
import type { HqStore } from '../store/extensions.ts';
import { assertSocialStage, SocialFlowError } from './flow.ts';

/**
 * Pubblicazione dei post programmati (Wanda Maximoff, solo Facebook via Meta).
 *
 * Catena: piano approvato dal cliente (`clientDecisionAt`) → contenuti approvati dal Capo (`content_approved`) →
 * `schedulePlanPublications` (chiamata dal Capo quando approva i contenuti: una bozza di pubblicazione per post,
 * decisa dal Capo, e un job `publish` alla data e ora del piano) → alla data il job `publish` esegue la bozza
 * approvata dalla porta protetta (gate, presa in carico, chiave di idempotenza = id della bozza) e registra il post
 * con link, data e chi ha approvato. Nessuna pubblicazione parte senza questa catena.
 *
 * Meta non ha idempotenza: se l'esito di una pubblicazione è ignoto (timeout dopo l'invio) la bozza va in "da
 * verificare" e il job non ritenta da solo (il Capo conferma com'è andata): niente post doppi. Un errore certo
 * (richiesta rifiutata) si ritenta dal job. Ogni errore finale è un avviso nel feed attività (Caverna).
 */

export const PUBLISH_AGENT = 'wanda-maximoff';
export const PUBLISH_ACTION = 'pubblica-post';
const DEFAULT_PUBLISH_TIME = '10:00';

/** Errore di Meta con esito certo: la richiesta non è stata eseguita (token scaduto, permesso mancante, parametro). */
export class PublishRejectedError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'PublishRejectedError';
  }
}

export interface PublisherDeps {
  /** Store di chi agisce: per la programmazione il Capo, per il job il computer che lo esegue. */
  store: HqStore;
  agents: { get(slug: string): LoadedAgent | undefined };
  bus: EventBus;
  /** Porta Meta (finta nei test): la guardia la avvolge sempre, mai chiamata senza bozza approvata. */
  meta: MetaAdsPort;
  gate?: ActionGate;
  agentSlug?: string;
  actionId?: string;
  now?: () => Date;
}

/** Istante UTC di una data e ora locali nel fuso indicato (es. 2027-01-12 10:00 a Roma). */
export function zonedTimeToUtc(date: string, time: string, timeZone: string = DEFAULT_TIME_ZONE): Date {
  const [y, mo, d] = date.split('-').map(Number) as [number, number, number];
  const [h, mi] = time.split(':').map(Number) as [number, number];
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  const offsetAt = (ms: number): number => {
    const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
    const n = (k: string): number => Number(p[k] ?? 0);
    const asUtc = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'));
    return asUtc - ms;
  };
  let ms = guess - offsetAt(guess);
  ms = guess - offsetAt(ms); // seconda passata: attorno ai cambi d'ora
  return new Date(ms);
}

const isFacebook = (it: SocialPlanItem) => it.channels.includes('facebook');
const itemOf = (items: SocialPlanItem[], ref: string) => items.find((i) => i.ref === ref);

async function actionOf(deps: PublisherDeps): Promise<{ agentSlug: string; action: ActionSpec }> {
  const agentSlug = deps.agentSlug ?? PUBLISH_AGENT;
  const actionId = deps.actionId ?? PUBLISH_ACTION;
  const action = deps.agents.get(agentSlug)?.manifest.actions.find((a) => a.id === actionId);
  if (!action) throw new Error(`azione "${actionId}" non nel manifest di ${agentSlug}`);
  if (!action.publishes || action.operation !== 'meta-ads.publishPost')
    throw new Error(
      `l'azione "${actionId}" non è la pubblicazione di un post (operation meta-ads.publishPost)`,
    );
  return { agentSlug, action };
}

/** Pagina Facebook agganciata al cliente: una sola, altrimenti non si sa dove pubblicare. */
async function pageOf(store: HqStore, clientId: Id): Promise<string> {
  const pages = (await store.clientExtras.listAccounts(clientId)).filter(
    (a) => a.service === 'meta-ads' && a.kind === 'page',
  );
  if (pages.length !== 1)
    throw new Error(
      pages.length === 0
        ? 'il cliente non ha una Pagina Facebook agganciata'
        : 'il cliente ha più Pagine Facebook agganciate: indica quale usare',
    );
  return (pages[0] as { externalId: string }).externalId;
}

/** Il piano può pubblicare: approvato dal cliente (decisione registrata) e contenuti approvati dal Capo. */
function assertPublishable(plan: SocialPlan): void {
  if (!plan.clientDecisionAt || plan.status === 'client_changes_requested')
    throw new SocialFlowError('stage_not_ready', 'il piano non risulta approvato dal cliente');
  if (!plan.contentApprovedBy || !plan.contentApprovedAt)
    throw new SocialFlowError('stage_not_ready', 'i contenuti non risultano approvati dal Capo');
}

export interface ScheduledPost {
  post: SocialPost;
  draft: Draft;
  job: Job | null;
}

/**
 * Da chiamare quando il Capo ha approvato i contenuti (piano `content_approved`), con lo store del Capo: per ogni
 * voce Facebook crea il post programmato, la bozza di pubblicazione (decisa dal Capo: spetta solo a lui) e il job
 * `publish` alla data e ora del piano. Si può richiamare: non crea doppioni (chiave del job e bozza per post).
 */
export async function schedulePlanPublications(
  deps: PublisherDeps & {
    enqueue: (input: Parameters<HqStore['jobs']['enqueue']>[0]) => Promise<Job | null>;
  },
  planId: Id,
  options: { timeZone?: string; defaultTime?: string } = {},
): Promise<ScheduledPost[]> {
  const { store } = deps;
  const { agentSlug, action } = await actionOf(deps);
  const plan = await assertSocialStage(store, planId, 'publish');
  assertPublishable(plan);
  const version = await store.socialReader.latestVersion(planId);
  if (!version) throw new SocialFlowError('plan_not_found', 'il piano non ha nessuna versione');
  const pageId = await pageOf(store, plan.clientId);
  const existingPosts = await store.social.listPosts(planId);
  const drafts = await store.drafts.list(plan.workspaceId, { clientId: plan.clientId });
  const out: ScheduledPost[] = [];
  for (const item of version.items.filter(isFacebook)) {
    const scheduledAt = zonedTimeToUtc(
      item.date,
      item.time ?? options.defaultTime ?? DEFAULT_PUBLISH_TIME,
      options.timeZone,
    );
    const known = existingPosts.find((p) => p.itemRef === item.ref && p.channel === 'facebook');
    // un post già pubblicato o annullato non si riprogramma
    if (known && (known.status === 'published' || known.status === 'cancelled')) continue;
    const post = await store.social.upsertPost({
      workspaceId: plan.workspaceId,
      planId,
      clientId: plan.clientId,
      itemRef: item.ref,
      channel: 'facebook',
      scheduledAt: scheduledAt.toISOString(),
      caption: item.copy,
      assets: known?.assets ?? [],
      status: known?.status ?? 'scheduled',
      approvedBy: plan.contentApprovedBy,
      externalId: known?.externalId ?? null,
      publishedUrl: known?.publishedUrl ?? null,
      publishedAt: known?.publishedAt ?? null,
      attempts: known?.attempts ?? 0,
      lastError: known?.lastError ?? null,
    });
    let draft = drafts.find(
      (d) =>
        d.agentSlug === agentSlug &&
        d.actionId === action.id &&
        (d.payload as JsonObject | null)?.postId === post.id &&
        d.status !== 'rejected',
    );
    if (!draft) {
      const mediaUrls = post.assets.map((a) => a.url).filter((u): u is string => Boolean(u));
      const created = await store.drafts.create({
        workspaceId: plan.workspaceId,
        runId: null,
        clientId: plan.clientId,
        agentSlug,
        actionId: action.id,
        level: action.level,
        isPublication: true,
        title: `Post Facebook ${item.date}: ${item.theme}`,
        rationale: `Contenuti del piano ${plan.period} approvati dal cliente e dal Capo.`,
        estimatedImpact: null,
        estimatedCostEur: null,
        payload: {
          channel: 'facebook',
          pageOrIgId: pageId,
          caption: item.copy,
          mediaUrls,
          socialPlanId: planId,
          postId: post.id,
          itemRef: item.ref,
        },
        originalPayload: null,
        diff: null,
        status: 'pending',
        decisionReason: null,
        createdBy: null,
        executedAt: null,
        executionResult: null,
        driveLinks: [],
        lockedBy: null,
        lockedUntil: null,
      });
      // l'approvazione dei contenuti da parte del Capo è l'approvazione di questa pubblicazione
      draft = await decideDraft({ store, agents: deps.agents }, created.id, { status: 'approved' });
    }
    const job = await deps.enqueue({
      workspaceId: plan.workspaceId,
      kind: 'publish',
      source: 'after_approval',
      clientId: plan.clientId,
      agentSlug,
      payload: { postId: post.id, planId, draftId: draft.id },
      runAt: scheduledAt.toISOString(),
      requiredCapabilities: ['meta-ads'],
      dedupeKey: `publish:${post.id}`,
    });
    out.push({ post, draft, job });
  }
  return out;
}

const clip = (s: string, n = 300) => (s.length > n ? `${s.slice(0, n)}…` : s);

/**
 * Job `publish`: pubblica un post programmato eseguendo la sua bozza approvata dalla porta protetta.
 * - post già pubblicato (o con `externalId`): si chiude senza ripubblicare (nessun duplicato);
 * - Instagram o piano non più pubblicabile: il job si chiude senza fare nulla;
 * - esito ignoto: bozza "da verificare", avviso in Caverna, nessun nuovo tentativo automatico;
 * - errore certo: avviso e nuovo tentativo del job (fino a `max_attempts`), con la stessa chiave di idempotenza.
 */
export function createPublishHandler(deps: PublisherDeps): JobHandler {
  return async (job, ctx): Promise<JsonObject> => {
    const { store } = deps;
    const now = () => deps.now?.() ?? new Date();
    const payload = job.payload as { postId?: string; planId?: string; draftId?: string };
    if (!payload.postId || !payload.planId || !payload.draftId)
      throw new Error('job di pubblicazione senza post');
    const { agentSlug, action } = await actionOf(deps);
    const plan = await store.socialReader.getPlan(payload.planId);
    if (!plan) throw new JobSkipped('piano social non trovato');
    const post = (await store.social.listPosts(plan.id)).find((p) => p.id === payload.postId);
    if (!post) throw new JobSkipped('post programmato non trovato');
    if (post.status === 'published' || post.externalId)
      return { esito: 'già pubblicato', externalId: post.externalId };
    if (post.status === 'cancelled') throw new JobSkipped('post annullato');
    if (post.channel !== 'facebook')
      throw new JobSkipped(
        `il canale "${post.channel}" non è pubblicabile dal connettore Meta (solo Facebook)`,
      );
    if (new Date(post.scheduledAt).getTime() > now().getTime() + 30_000)
      throw new Error(`troppo presto: il post è programmato per ${post.scheduledAt}`);

    const alert = async (type: string, summary: string, extra: JsonObject = {}) =>
      store.collaboration
        .logActivity({
          workspaceId: post.workspaceId,
          clientId: post.clientId,
          actor: { type: 'agent', agentSlug },
          type,
          summary,
          subject: { type: 'social_post', id: post.id },
          payload: { planId: plan.id, itemRef: post.itemRef, ...extra },
        })
        .catch(() => undefined);

    try {
      assertPublishable(plan);
      await assertSocialStage(store, plan.id, 'publish', {
        workspaceId: post.workspaceId,
        clientId: post.clientId,
      });
    } catch (e) {
      await alert(
        'social.publish_blocked',
        `Post del ${post.scheduledAt.slice(0, 10)} non pubblicato: ${(e as Error).message}`,
      );
      throw new JobSkipped((e as Error).message);
    }
    const draft = await store.drafts.get(payload.draftId);
    if (!draft || (draft.payload as JsonObject | null)?.postId !== post.id)
      throw new JobSkipped('bozza di pubblicazione non trovata per questo post');
    if (draft.status === 'executed') {
      await recordPublished(deps, post, plan, draft);
      return { esito: 'già pubblicato', draftId: draft.id };
    }

    // il piano entra in "publishing" alla prima pubblicazione
    if (plan.status === 'content_approved')
      await store.social.transition(plan.id, 'publishing').catch(() => undefined);

    const gate = deps.gate ?? new ActionGate(store);
    const guarded = guardMetaAds(
      deps.meta,
      { workspaceId: post.workspaceId, clientId: post.clientId, agentSlug, gate, agents: deps.agents },
      { draftId: draft.id },
    );
    await store.social.upsertPost({ ...stripIds(post), status: 'publishing', attempts: post.attempts + 1 });
    const executor = new ApprovedActionExecutor({
      store,
      bus: deps.bus,
      agents: deps.agents,
      gate,
      nonIdempotentActions: [`${agentSlug}.${action.id}`],
      handlers: {
        [`${agentSlug}.${action.id}`]: async ({ payload: p, idempotencyKey }) => {
          const body = p as JsonObject;
          try {
            const r = await guarded.publishPost({
              channel: 'facebook',
              pageOrIgId: String(body.pageOrIgId),
              caption: String(body.caption),
              mediaUrls: (body.mediaUrls as string[] | undefined) ?? [],
              idempotencyKey,
            });
            return { result: { externalId: r.externalId, url: r.url } };
          } catch (e) {
            // un errore di porta/gate o un rifiuto certo di Meta: non è avvenuto. Ogni altro errore: esito ignoto.
            if (e instanceof GateError || e instanceof PublishRejectedError) throw e;
            throw new AmbiguousOutcomeError(
              `esito della pubblicazione sconosciuto: ${(e as Error).message}`,
              { cause: e },
            );
          }
        },
      },
    });
    let done: Draft;
    try {
      done = await executor.execute(draft.id, ctx.userId);
    } catch (e) {
      // già eseguita da un altro computer, o in attesa che il Capo verifichi l'esito: il job non serve più
      if (e instanceof GateError && e.code === 'draft_already_executed') {
        const executed = await store.drafts.get(draft.id);
        if (executed) await recordPublished(deps, post, plan, executed);
        return { esito: 'già pubblicato', draftId: draft.id };
      }
      if (e instanceof GateError && e.code === 'draft_not_claimed' && /da verificare/.test(e.message)) {
        await alert(
          'social.publish_unverified',
          `Il post del ${post.scheduledAt.slice(0, 10)} è in attesa che il Capo verifichi l'esito della pubblicazione precedente: non lo ritento.`,
          { draftId: draft.id },
        );
        throw new JobSkipped(e.message);
      }
      await store.social.upsertPost({
        ...stripIds(post),
        status: 'failed',
        attempts: post.attempts + 1,
        lastError: clip((e as Error).message),
      });
      await alert(
        'social.publish_failed',
        `Pubblicazione del post del ${post.scheduledAt.slice(0, 10)} non riuscita: ${clip((e as Error).message)}. Nuovo tentativo automatico.`,
      );
      throw e;
    }
    if (done.status === 'executed') {
      await recordPublished(deps, post, plan, done);
      await finishPlanIfDone(deps, plan.id);
      return { esito: 'pubblicato', draftId: done.id };
    }
    // il gestore ha fallito: l'esecutore ha registrato l'esito sulla bozza
    const unverified = Boolean(done.executionUnverifiedAt);
    const why = clip(JSON.stringify(done.executionResult));
    await store.social.upsertPost({
      ...stripIds(post),
      status: 'failed',
      attempts: post.attempts + 1,
      lastError: unverified ? `esito da verificare: ${why}` : why,
    });
    await alert(
      unverified ? 'social.publish_unverified' : 'social.publish_failed',
      unverified
        ? `Esito da verificare: non so se il post del ${post.scheduledAt.slice(0, 10)} è stato pubblicato su Facebook. Controlla la Pagina e conferma l'esito in Approvazioni: finché non lo fai non ritento (rischio di un post doppio).`
        : `Pubblicazione del post del ${post.scheduledAt.slice(0, 10)} non riuscita: ${why}. Nuovo tentativo automatico.`,
      { draftId: done.id },
    );
    // esito ignoto: il job si chiude senza ritentare; errore certo: ritenta (la bozza resta riprendibile)
    if (unverified) throw new JobSkipped(`esito da verificare: ${why}`);
    throw new Error(`pubblicazione non riuscita: ${why}`);
  };
}

const stripIds = (p: SocialPost): Omit<SocialPost, 'id' | 'createdAt' | 'updatedAt'> => {
  const { id: _i, createdAt: _c, updatedAt: _u, ...rest } = p;
  return rest;
};

/** Registra il post pubblicato: link, data e chi ha approvato (i contenuti: il Capo). */
async function recordPublished(
  deps: PublisherDeps,
  post: SocialPost,
  plan: SocialPlan,
  draft: Draft,
): Promise<void> {
  const res = (draft.executionResult ?? {}) as { externalId?: string; url?: string };
  const now = deps.now?.() ?? new Date();
  await deps.store.social.upsertPost({
    ...stripIds(post),
    status: 'published',
    externalId: res.externalId ?? post.externalId,
    publishedUrl: res.url ?? post.publishedUrl,
    publishedAt: draft.executedAt ?? now.toISOString(),
    approvedBy: plan.contentApprovedBy,
    attempts: Math.max(post.attempts, 1),
    lastError: null,
  });
  await deps.store.collaboration
    .logActivity({
      workspaceId: post.workspaceId,
      clientId: post.clientId,
      actor: { type: 'agent', agentSlug: deps.agentSlug ?? PUBLISH_AGENT },
      type: 'social.published',
      summary: `Post del ${post.scheduledAt.slice(0, 10)} pubblicato su Facebook${res.url ? `: ${res.url}` : ''}`,
      subject: { type: 'social_post', id: post.id },
      payload: { planId: plan.id, itemRef: post.itemRef, approvedBy: plan.contentApprovedBy },
    })
    .catch(() => undefined);
}

/** Quando tutti i post del piano sono pubblicati (o annullati) il piano passa a "published". */
async function finishPlanIfDone(deps: PublisherDeps, planId: Id): Promise<void> {
  const posts = await deps.store.social.listPosts(planId);
  if (posts.length > 0 && posts.every((p) => p.status === 'published' || p.status === 'cancelled'))
    await deps.store.social.transition(planId, 'published').catch(() => undefined);
}

/** Per i test e per l'interfaccia: l'item del piano di un post. */
export { itemOf as planItemOf };
