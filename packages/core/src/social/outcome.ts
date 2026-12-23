import type { Id, SocialPlan, SocialPost } from '../contracts/index.ts';
import type { HqStore } from '../store/extensions.ts';
import { SocialFlow } from './flow.ts';
import { planDrafts, refsOf, SOCIAL_AGENT, socialDateText } from './month.ts';
import { socialChannelNames } from './month-view.ts';

/**
 * Il post è uscito davvero? (decisione 569). Passata la data, il computer HQ rilegge il post in GoHighLevel e segna
 * com'è andata; dove non può, lo dice una persona. Conta la risposta del servizio, mai il racconto di un agente.
 */

/** Prima di questo tempo dalla data non si guarda: GoHighLevel e i social ci mettono qualche minuto. */
export const SOCIAL_CHECK_AFTER_MS = 15 * 60_000;
/** Un giorno dopo la data chi non è uscito non esce più, e chi non si è potuto controllare va chiesto a una persona. */
export const SOCIAL_CHECK_UNTIL_MS = 24 * 60 * 60_000;

/** Un post come lo descrive `get-post`, già ridotto dalla guardia. */
export interface PlannerPost {
  status: string;
  platform: string | null;
  publishedAt: string | null;
  url: string | null;
  error: string | null;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

function httpsUrl(v: unknown): string | null {
  const s = text(v);
  if (!s) return null;
  try {
    return new URL(s).protocol === 'https:' ? s : null;
  } catch {
    return null;
  }
}

/** Il post dentro la risposta (`results.post`, `post` o la risposta stessa); null se non dice a che punto è. */
export function plannerPost(data: unknown): PlannerPost | null {
  let v: unknown = data;
  for (const key of ['results', 'post']) if (isObj(v) && isObj(v[key])) v = v[key];
  if (!isObj(v)) return null;
  const status = text(v.status)?.toLowerCase();
  if (!status) return null;
  const at = text(v.publishedAt);
  return {
    status,
    platform: text(v.platform)?.toLowerCase() ?? null,
    publishedAt: at && !Number.isNaN(Date.parse(at)) ? new Date(at).toISOString() : null,
    url: [v.permalink, v.postUrl, v.postLink, v.link].map(httpsUrl).find((x) => x !== null) ?? null,
    error: text(v.error),
  };
}

export type SocialPostVerdict =
  | { outcome: 'published'; at: string | null; url: string | null; platform: string | null }
  | { outcome: 'failed'; reason: string }
  /** Non si sa ancora: si riguarda più tardi. */
  | { outcome: 'waiting' };

const LATE = 'Un giorno dopo la data GoHighLevel non lo ha ancora pubblicato';
const STUCK: Readonly<Record<string, string>> = {
  deleted: 'In GoHighLevel qualcuno lo ha eliminato',
  draft: `${LATE}: lì è rimasto in bozza`,
  in_review: `${LATE}: lì aspetta un’approvazione`,
  scheduled: `${LATE}: lì risulta ancora programmato`,
};

/** Cosa vuol dire quello stato, a quest'ora. */
export function socialPostVerdict(post: PlannerPost, scheduledAt: string, now: Date): SocialPostVerdict {
  if (post.status === 'published')
    return { outcome: 'published', at: post.publishedAt, url: post.url, platform: post.platform };
  if (post.status === 'failed')
    return {
      outcome: 'failed',
      reason: post.error
        ? `GoHighLevel risponde: ${post.error.slice(0, 300)}`
        : 'GoHighLevel non è riuscito a pubblicarlo e non dice perché',
    };
  const late = now.getTime() - Date.parse(scheduledAt) >= SOCIAL_CHECK_UNTIL_MS;
  if (post.status === 'deleted' || late)
    return { outcome: 'failed', reason: STUCK[post.status] ?? `${LATE} (stato «${post.status}»)` };
  return { outcome: 'waiting' };
}

export interface SocialOutcomeDeps {
  store: Pick<HqStore, 'drafts' | 'social' | 'socialReader' | 'collaboration'>;
  /** Chi lo dice: la persona, o Sole quando lo legge il computer HQ. */
  actor?: { type: 'person'; userId: Id };
  now?: Date;
}

/** Il collegamento è del canale che lo ha pubblicato: con due canali non si mette su quello sbagliato. */
function urlFor(row: SocialPost, rows: readonly SocialPost[], url: string | null, platform: string | null) {
  if (!url) return null;
  if (platform === 'facebook' || platform === 'instagram') return platform === row.channel ? url : null;
  if (rows.length === 1) return url;
  return new URL(url).hostname.includes(row.channel) ? url : null;
}

/**
 * Segna com'è andata su tutti i canali di quel post. Le righe si rileggono: se un altro computer o una persona le ha già
 * segnate non si toccano, e si restituisce null.
 */
export async function recordSocialOutcome(
  deps: SocialOutcomeDeps,
  target: { planId: Id; itemRef: string; channels: readonly SocialPost['channel'][] },
  verdict: Exclude<SocialPostVerdict, { outcome: 'waiting' }>,
  /** Stati da cui si passa: una persona può correggere un «non uscito», il computer no. */
  from: readonly SocialPost['status'][] = ['scheduled'],
): Promise<{ rows: SocialPost[]; plan: SocialPlan | null } | null> {
  const { store } = deps;
  const now = deps.now ?? new Date();
  const rows = (await store.social.listPosts(target.planId)).filter(
    (r) => r.itemRef === target.itemRef && target.channels.includes(r.channel) && from.includes(r.status),
  );
  const first = rows[0];
  if (!first) return null;
  const saved: SocialPost[] = [];
  for (const row of rows) {
    const { id: _id, createdAt: _created, updatedAt: _updated, ...rest } = row;
    saved.push(
      await store.social.upsertPost(
        verdict.outcome === 'published'
          ? {
              ...rest,
              status: 'published',
              publishedAt: verdict.at ?? now.toISOString(),
              publishedUrl: urlFor(row, rows, verdict.url, verdict.platform),
              lastError: null,
            }
          : { ...rest, status: 'failed', lastError: verdict.reason },
      ),
    );
  }
  const what = `Il post di ${socialDateText(first.scheduledAt)} su ${socialChannelNames(rows.map((r) => r.channel))}`;
  await store.collaboration
    .logActivity({
      workspaceId: first.workspaceId,
      clientId: first.clientId,
      actor: deps.actor ?? { type: 'agent', agentSlug: SOCIAL_AGENT },
      // il non uscito è un avviso come gli altri: entra nel briefing del giorno dopo
      type: verdict.outcome === 'published' ? 'social.published' : 'agent.alert',
      summary:
        verdict.outcome === 'published' ? `${what} è uscito.` : `${what} non è uscito. ${verdict.reason}.`,
      subject: { type: 'client', id: first.clientId },
      payload: { planId: target.planId, itemRef: target.itemRef, channels: rows.map((r) => r.channel) },
    })
    .catch(() => {});
  return { rows: saved, plan: await finishPlan(store, target.planId) };
}

/** Il report della settimana parla delle uscite vere: quante e quali, con l'esito controllato. */
export const SOCIAL_REPORT_AUTOMATION = 'wanda-maximoff.report-social';
const REPORT_DAYS = 14;

export async function recentOutcomes(
  store: Pick<HqStore, 'social' | 'socialReader'>,
  clientId: Id,
  now = new Date(),
): Promise<
  Array<Record<'uscita' | 'canale' | 'data_ora' | 'testo' | 'esito', string> & { dettaglio: string | null }>
> {
  const from = now.getTime() - REPORT_DAYS * 24 * 60 * 60_000;
  const plans = (await store.socialReader.listPlans(clientId)).sort((a, b) =>
    b.period.localeCompare(a.period),
  );
  // una data spostata resta comunque vicina al suo mese
  const posts = (await Promise.all(plans.slice(0, 6).map((p) => store.social.listPosts(p.id)))).flat();
  return posts
    .filter((p) => {
      const at = Date.parse(p.scheduledAt);
      return at >= from && at <= now.getTime() && p.status !== 'cancelled';
    })
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))
    .map((p) => ({
      uscita: p.itemRef,
      canale: p.channel,
      data_ora: p.scheduledAt,
      testo: p.caption.slice(0, 200),
      esito: p.status === 'published' ? 'uscito' : p.status === 'failed' ? 'non uscito' : 'da verificare',
      dettaglio: p.status === 'failed' ? p.lastError : p.publishedUrl,
    }));
}

/** Tutte le uscite sono fuori: il mese è pubblicato. */
async function finishPlan(store: SocialOutcomeDeps['store'], planId: Id): Promise<SocialPlan | null> {
  const plan = await store.socialReader.getPlan(planId);
  if (plan?.status !== 'publishing') return plan;
  const [version, rows, { posts }] = await Promise.all([
    store.socialReader.latestVersion(planId),
    store.social.listPosts(planId),
    planDrafts(store, plan),
  ]);
  // un post può avere due bozze, una per canale: contano quelle non rifiutate, e ognuna ha la sua riga dopo l'esecuzione
  const done = (ref: string) => {
    const live = posts.filter((d) => refsOf(d).includes(ref) && d.status !== 'rejected');
    return (
      live.every((d) => d.status === 'executed') &&
      rows.filter((r) => r.itemRef === ref).every((r) => r.status === 'published') &&
      posts.some((d) => refsOf(d).includes(ref))
    );
  };
  if (!version?.items.every((i) => done(i.ref))) return plan;
  // un altro computer può averlo già chiuso
  return new SocialFlow(store as HqStore).advance(planId, 'published').catch(() => plan);
}
