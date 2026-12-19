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
  deps: PublisherDeps & { enqueue: Enqueue },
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
    const changed =
      known !== undefined &&
      (new Date(known.scheduledAt).getTime() !== scheduledAt.getTime() || known.caption !== item.copy);
    const mine = known
      ? drafts.filter((d) => isPublishDraft(d, known.id, agentSlug, action.id) && !isSuperseded(d))
      : [];
    let draft = known && !changed ? mine.find((d) => matchesPost(d, known)) : undefined;
    if (known && !draft && mine.length > 0) {
      // serve una bozza nuova (orario o didascalia cambiati): prima le vecchie devono essere ferme per sempre.
      // Una pubblicazione eseguita, da verificare, in corso o interrotta a metà (presa in carico senza esito: Meta
      // potrebbe aver pubblicato) blocca la modifica finché il Capo non chiude l'esito.
      let busy = mine.find(isBusyPublication);
      if (!busy) {
        for (const old of mine) {
          // un job partito tra il controllo e qui prende la bozza prima di noi: allora non si supera e si blocca
          if (!(await supersedeDraft(store, old, 'orario o didascalia del piano cambiati'))) {
            busy = (await store.drafts.get(old.id)) ?? old;
            break;
          }
        }
      }
      if (busy) {
        await store.collaboration
          .logActivity({
            workspaceId: plan.workspaceId,
            clientId: plan.clientId,
            actor: { type: 'agent', agentSlug },
            type: 'social.publish_change_blocked',
            summary: `Il piano del post del ${known.scheduledAt.slice(0, 10)} è cambiato, ma una pubblicazione è in corso o da verificare: non cambio nulla finché il Capo non chiude l'esito.`,
            subject: { type: 'social_post', id: known.id },
            payload: { planId, itemRef: item.ref, draftId: busy.id },
          })
          .catch(() => undefined);
        out.push({ post: known, draft: busy, job: null });
        continue;
      }
    }
    // il post si aggiorna solo dopo che le bozze vecchie sono superate: un job vecchio non trova mai il post nuovo
    // con la sua bozza ancora eseguibile
    const post =
      known && !changed
        ? known
        : await store.social.upsertPost({
            workspaceId: plan.workspaceId,
            planId,
            clientId: plan.clientId,
            itemRef: item.ref,
            channel: 'facebook',
            scheduledAt: scheduledAt.toISOString(),
            caption: item.copy,
            assets: known?.assets ?? [],
            status: known && known.status !== 'failed' ? known.status : 'scheduled',
            approvedBy: plan.contentApprovedBy,
            externalId: known?.externalId ?? null,
            publishedUrl: known?.publishedUrl ?? null,
            publishedAt: known?.publishedAt ?? null,
            attempts: known?.attempts ?? 0,
            lastError: null,
          });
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
          scheduledAt: post.scheduledAt,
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
      drafts.push(draft);
    }
    const job = await deps.enqueue(publishJobInput(post, planId, draft, agentSlug));
    out.push({ post, draft, job });
  }
  return out;
}

type Enqueue = (input: Parameters<HqStore['jobs']['enqueue']>[0]) => Promise<Job | null>;

/** Chiave del job: una per revisione della bozza (orario e didascalia), più un suffisso per ogni ripresa. */
function publishKey(postId: Id, draftId: Id, retry?: { attempt: number; afterJobId?: Id }): string {
  const base = `publish:${postId}:${draftId}`;
  if (!retry) return base;
  return `${base}:try${retry.attempt}${retry.afterJobId ? `:after:${retry.afterJobId}` : ''}`;
}

function publishJobInput(
  post: SocialPost,
  planId: Id,
  draft: Draft,
  agentSlug: string,
  retry?: { attempt: number; afterJobId?: Id },
  runAt?: string,
): Parameters<HqStore['jobs']['enqueue']>[0] {
  return {
    workspaceId: post.workspaceId,
    kind: 'publish',
    source: 'after_approval',
    clientId: post.clientId,
    agentSlug,
    payload: { postId: post.id, planId, draftId: draft.id, scheduledAt: post.scheduledAt },
    runAt: runAt ?? post.scheduledAt,
    requiredCapabilities: ['meta-ads'],
    dedupeKey: publishKey(post.id, draft.id, retry),
  };
}

const isPublishDraft = (d: Draft, postId: Id, agentSlug: string, actionId: string): boolean =>
  d.agentSlug === agentSlug &&
  d.actionId === actionId &&
  (d.payload as JsonObject | null)?.postId === postId &&
  d.status !== 'rejected';

/** Bozza superata da una modifica del piano (vedi `supersedeDraft`): non si esegue e non si riusa. */
const isSuperseded = (d: Draft): boolean =>
  d.status === 'failed' && (d.executionResult as JsonObject | null)?.superseded === true;

/** La bozza dice ciò che il post dice ora (didascalia e, se registrata, data e ora). */
function matchesPost(d: Draft, post: SocialPost): boolean {
  const p = (d.payload ?? {}) as JsonObject;
  if (p.caption !== post.caption) return false;
  return (
    typeof p.scheduledAt !== 'string' ||
    new Date(p.scheduledAt).getTime() === new Date(post.scheduledAt).getTime()
  );
}

/**
 * Pubblicazione che potrebbe essere avvenuta o in corso: eseguita, da verificare, oppure con una presa in carico
 * ancora aperta (in corso o interrotta senza esito: la presa in carico si chiude sempre con l'esito).
 */
const isBusyPublication = (d: Draft): boolean =>
  d.status === 'executed' || Boolean(d.executionUnverifiedAt) || Boolean(d.executionLeaseUntil);

/** Bozza che nessuno può più eseguire: rifiutata, o fallita senza tentativi rimasti, esito noto e nessuna presa in carico. */
const isDeadDraft = (d: Draft): boolean =>
  d.status === 'rejected' ||
  (d.status === 'failed' &&
    (d.executionAttempts ?? 0) >= 3 &&
    !d.executionUnverifiedAt &&
    !d.executionLeaseUntil);

/**
 * Rende non più eseguibile una bozza di pubblicazione superata. Una bozza decisa non si modifica né si rifiuta
 * (il DB lo vieta): si esauriscono i tentativi registrando "superata" come esito, così `claimExecution` non la
 * concede più a nessuno ("esegui ora" compreso). Una bozza ancora in attesa si rifiuta.
 * Restituisce `true` solo se alla fine la bozza è davvero ferma: se un job l'ha presa in carico nel frattempo, o è
 * diventata "da verificare", `false` (e chi chiama non crea la bozza nuova: sarebbe un possibile doppione).
 */
async function supersedeDraft(store: HqStore, draft: Draft, reason: string): Promise<boolean> {
  if (draft.status === 'pending') {
    await store.drafts.decide(draft.id, { status: 'rejected', reason });
  } else {
    for (let i = 0; i < 3; i++) {
      const claimed = await store.drafts.claimExecution(draft.id, 60, { idempotent: false });
      if (!claimed) break;
      await store.drafts.markExecuted(draft.id, {
        ok: false,
        executionResult: { superseded: true, reason },
        attempt: claimed.executionAttempts ?? 0,
      });
    }
  }
  const now = await store.drafts.get(draft.id);
  return now !== null && isDeadDraft(now);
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
    const payload = job.payload as {
      postId?: string;
      planId?: string;
      draftId?: string;
      scheduledAt?: string;
    };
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
    // job di una programmazione superata (orario cambiato dopo): ne esiste uno nuovo per il nuovo orario
    if (
      typeof payload.scheduledAt === 'string' &&
      new Date(payload.scheduledAt).getTime() !== new Date(post.scheduledAt).getTime()
    )
      throw new JobSkipped('post riprogrammato: questo job è superato');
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
    // bozza superata da una modifica del piano (didascalia o orario): non si esegue mai
    if (isSuperseded(draft) || !matchesPost(draft, post))
      throw new JobSkipped('bozza di pubblicazione superata da una modifica del piano');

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

/** Link e id del post pubblicato, dall'esito della bozza (anche dentro la prova di una conferma del Capo). */
function publishedInfo(draft: Draft): { externalId?: string; url?: string } {
  const r = (draft.executionResult ?? {}) as JsonObject;
  const prev = (r.esitoPrecedente ?? {}) as JsonObject;
  const out: { externalId?: string; url?: string } = {};
  for (const c of [r, r.result, prev, prev.result]) {
    if (typeof c !== 'object' || c === null || Array.isArray(c)) continue;
    const o = c as JsonObject;
    if (!out.externalId && typeof o.externalId === 'string') out.externalId = o.externalId;
    if (!out.url && typeof o.url === 'string') out.url = o.url;
  }
  return out;
}

/** Registra il post pubblicato: link, data e chi ha approvato (i contenuti: il Capo). */
async function recordPublished(
  deps: PublisherDeps,
  post: SocialPost,
  plan: SocialPlan,
  draft: Draft,
  override: { publishedUrl?: string; externalId?: string } = {},
): Promise<void> {
  const res = publishedInfo(draft);
  const url = override.publishedUrl ?? res.url;
  const externalId = override.externalId ?? res.externalId;
  const now = deps.now?.() ?? new Date();
  await deps.store.social.upsertPost({
    ...stripIds(post),
    status: 'published',
    externalId: externalId ?? post.externalId,
    publishedUrl: url ?? post.publishedUrl,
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
      summary: `Post del ${post.scheduledAt.slice(0, 10)} pubblicato su Facebook${url ? `: ${url}` : ''}`,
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

export type ResumeOutcome =
  | 'published' // la bozza risulta eseguita: il post è registrato come pubblicato
  | 'requeued' // nuovo job in coda
  | 'already_queued' // un job per questo tentativo esiste già
  | 'awaiting_verification' // esito da verificare: prima lo chiude il Capo
  | 'in_progress' // un'esecuzione è in corso
  | 'exhausted' // tentativi finiti: serve una persona
  | 'not_needed' // già pubblicato o annullato
  | 'blocked'; // piano non pubblicabile o bozza non trovata

export interface ResumeResult {
  postId: Id;
  outcome: ResumeOutcome;
  job: Job | null;
  draftId?: Id;
  message?: string;
}

/**
 * Riprende la pubblicazione di un post rimasta ferma, senza mai duplicarla:
 * - bozza `executed` (anche confermata dal Capo): il post risulta pubblicato, con il link se noto;
 * - esito ancora da verificare: niente (prima lo chiude il Capo, `confirmPublicationOutcome`);
 * - bozza ritentabile (`not_executed` confermata, errore certo, job scaduto per `needs_device`): nuovo job `publish`
 *   con una chiave per tentativo (`publish:<post>:<bozza>:try<n>`, più `:after:<job>` se il precedente è scaduto),
 *   quindi richiamare la funzione non crea job doppi; la presa in carico atomica della bozza impedisce comunque
 *   due pubblicazioni insieme.
 */
export async function resumePostPublication(
  deps: PublisherDeps & { enqueue: Enqueue },
  planId: Id,
  postId: Id,
  options: { afterJobId?: Id; publishedUrl?: string; externalId?: string } = {},
): Promise<ResumeResult> {
  const { store } = deps;
  const { agentSlug, action } = await actionOf(deps);
  const plan = await store.socialReader.getPlan(planId);
  const post = plan ? (await store.social.listPosts(planId)).find((p) => p.id === postId) : undefined;
  if (!plan || !post) return { postId, outcome: 'blocked', job: null, message: 'piano o post non trovato' };
  if (post.status === 'published' || post.status === 'cancelled')
    return { postId, outcome: 'not_needed', job: null };
  try {
    assertPublishable(plan);
  } catch (e) {
    return { postId, outcome: 'blocked', job: null, message: (e as Error).message };
  }
  // tutte le bozze di pubblicazione del post contano (anche quelle con orario o didascalia vecchi): se una è
  // eseguita, da verificare o presa in carico, il post potrebbe essere già uscito e non si ritenta
  const all = (await store.drafts.list(post.workspaceId, { clientId: post.clientId })).filter(
    (d) => isPublishDraft(d, post.id, agentSlug, action.id) && !isSuperseded(d),
  );
  const fresh = (await Promise.all(all.map((d) => store.drafts.get(d.id)))).filter(
    (d): d is Draft => d !== null,
  );
  const executed = fresh.find((d) => d.status === 'executed');
  if (executed) {
    await recordPublished(deps, post, plan, executed, options);
    await finishPlanIfDone(deps, plan.id);
    return { postId, outcome: 'published', job: null, draftId: executed.id };
  }
  const unverified = fresh.find((d) => d.executionUnverifiedAt);
  if (unverified) return { postId, outcome: 'awaiting_verification', job: null, draftId: unverified.id };
  // presa in carico aperta: in corso; se è scaduta ed è la bozza attuale, il nuovo job la trova scaduta e la mette
  // "da verificare" (Meta non è idempotente) invece di pubblicare; su una bozza vecchia si aspetta e basta
  const claimed = fresh.find(
    (d) =>
      d.executionLeaseUntil &&
      (new Date(d.executionLeaseUntil).getTime() > Date.now() || !matchesPost(d, post)),
  );
  if (claimed) return { postId, outcome: 'in_progress', job: null, draftId: claimed.id };
  // la più recente che dice ciò che il post dice ora (l'elenco è dal più recente)
  const draft = fresh.find((d) => matchesPost(d, post));
  if (!draft) return { postId, outcome: 'blocked', job: null, message: 'bozza di pubblicazione non trovata' };
  const attempts = draft.executionAttempts ?? 0;
  if (attempts >= 3) {
    await store.collaboration
      .logActivity({
        workspaceId: post.workspaceId,
        clientId: post.clientId,
        actor: { type: 'agent', agentSlug },
        type: 'social.publish_failed',
        summary: `Il post del ${post.scheduledAt.slice(0, 10)} non è stato pubblicato: i tentativi sono finiti (3). Serve una persona.`,
        subject: { type: 'social_post', id: post.id },
        payload: { planId, itemRef: post.itemRef, draftId: draft.id },
      })
      .catch(() => undefined);
    return { postId, outcome: 'exhausted', job: null, draftId: draft.id };
  }
  const now = deps.now?.() ?? new Date();
  const runAt = new Date(Math.max(now.getTime(), new Date(post.scheduledAt).getTime())).toISOString();
  const retry = { attempt: attempts + 1, ...(options.afterJobId ? { afterJobId: options.afterJobId } : {}) };
  const job = await deps.enqueue(publishJobInput(post, planId, draft, agentSlug, retry, runAt));
  return { postId, outcome: job ? 'requeued' : 'already_queued', job, draftId: draft.id };
}

/**
 * Il Capo dice com'è andata una pubblicazione "da verificare" (RPC `confirm_draft_execution_outcome`, solo Capo) e
 * la pubblicazione riparte di conseguenza: `not_executed` la rimette in coda, `executed` registra il post come
 * pubblicato (con il link, se il Capo lo indica). `deps.store` deve essere quello del Capo.
 */
export async function confirmPublicationOutcome(
  deps: PublisherDeps & { enqueue: Enqueue },
  planId: Id,
  postId: Id,
  outcome: 'executed' | 'not_executed',
  note?: string,
  options: { publishedUrl?: string; externalId?: string } = {},
): Promise<ResumeResult> {
  const { store } = deps;
  const { agentSlug, action } = await actionOf(deps);
  const post = (await store.social.listPosts(planId)).find((p) => p.id === postId);
  if (!post) throw new SocialFlowError('plan_not_found', 'post programmato non trovato');
  // la bozza da verificare di questo post (non "l'ultima": possono esserci bozze vecchie esaurite)
  const all = await store.drafts.list(post.workspaceId, { clientId: post.clientId });
  const draft = all.find(
    (d) => isPublishDraft(d, post.id, agentSlug, action.id) && Boolean(d.executionUnverifiedAt),
  );
  if (!draft) throw new Error('nessuna pubblicazione da verificare per questo post');
  await store.drafts.confirmExecutionOutcome(draft.id, outcome, note);
  return resumePostPublication(deps, planId, postId, outcome === 'executed' ? options : {});
}

/**
 * Per lo scheduler, subito dopo `JobQueue.expireUnclaimed`: i job `publish` scaduti per `needs_device` si
 * riprogrammano (un nuovo job, chiave legata al job scaduto: richiamare con la stessa lista non crea doppioni).
 */
export async function resumeExpiredPublications(
  deps: PublisherDeps & { enqueue: Enqueue },
  expired: Job[],
): Promise<ResumeResult[]> {
  const out: ResumeResult[] = [];
  for (const job of expired) {
    if (job.kind !== 'publish') continue;
    const p = job.payload as { planId?: string; postId?: string };
    if (!p.planId || !p.postId) continue;
    try {
      out.push(await resumePostPublication(deps, p.planId, p.postId, { afterJobId: job.id }));
    } catch (e) {
      out.push({ postId: p.postId, outcome: 'blocked', job: null, message: (e as Error).message });
    }
  }
  return out;
}

/** Per i test e per l'interfaccia: l'item del piano di un post. */
export { itemOf as planItemOf };
