import type {
  Draft,
  Id,
  SocialPlan,
  SocialPlanItem,
  SocialPlanStatus,
  SocialPost,
} from '../contracts/index.ts';
import { DEFAULT_TIME_ZONE } from '../defaults/time.ts';
import { mediaResultsOf, montageResultOf } from '../media/plan.ts';
import {
  isSocialPostPayload,
  SOCIAL_POST_ACTION,
  type SocialPostChannel,
  type SocialPostMedia,
  socialPostIsAutomatic,
  socialPostIsLate,
} from './ghl-post.ts';
import {
  approvedDraft,
  editorialItems,
  itemInstant,
  monthName,
  readyFromDrafts,
  refsOf,
  type SocialAccounts,
  socialDateText,
  withHashtags,
} from './month.ts';

/**
 * Il mese di social di un cliente come lo guarda una persona (decisione 566): a che punto è ogni uscita e cosa tocca fare
 * adesso, ricavato dalle bozze. Funzioni pure: le usano il server, la demo e le prove.
 */
export type SocialItemState =
  /** Il piano non è ancora approvato dal cliente. */
  | 'planned'
  /** Sole o Pia ci stanno lavorando. */
  | 'making'
  /** Nessuno ci sta lavorando e manca: è da far preparare. */
  | 'missing'
  /** Immagini o reel da approvare. */
  | 'media_ok'
  /** Approvati: i file li prepara il computer. */
  | 'rendering'
  | 'media_failed'
  /** Non si sa se MuAPI li ha generati: si guarda lì, prima di rifarli. */
  | 'media_check'
  /** File pronti, post non ancora composto. */
  | 'files_ready'
  | 'post_ok'
  /** Il giorno è passato prima che il post partisse: serve una data nuova. */
  | 'late'
  | 'by_hand'
  | 'scheduling'
  | 'post_failed'
  /** Potrebbe essere partito: il Capo controlla. */
  | 'check'
  | 'refused'
  | 'scheduled'
  /** Il giorno è passato, ma nessuno ha ancora controllato che sia uscito. */
  | 'due'
  | 'published'
  | 'not_published';

/** Dal più urgente: se un'uscita ha due post, vale lo stato di quello che chiede qualcosa. */
const URGENCY: readonly SocialItemState[] = [
  'check',
  'not_published',
  'post_failed',
  'late',
  'by_hand',
  'post_ok',
  'scheduling',
  'due',
  'scheduled',
  'published',
  'refused',
];

/** A che punto è l'esecuzione di una bozza approvata. `null` = finita, o niente da eseguire. */
export type DraftProgress = {
  state: 'queued' | 'running' | 'not_started' | 'failed' | 'unverified';
  note: string | null;
} | null;

export interface SocialMonthPost {
  draftId: Id;
  channels: SocialPostChannel[];
  automatic: boolean;
  state: SocialItemState;
  note: string | null;
  url: string | null;
}

export interface SocialMonthItem {
  ref: string;
  at: string;
  channels: SocialPostChannel[];
  format: SocialPlanItem['format'];
  theme: string;
  caption: string;
  visualBrief: string;
  /** Foto o video del cliente, invece di immagini nuove. */
  fromClient: boolean;
  state: SocialItemState;
  /** Perché è ferma, in parole semplici. */
  note: string | null;
  files: SocialPostMedia[];
  posts: SocialMonthPost[];
  /** La bozza di immagini o reel da cui nasce. */
  mediaDraftId: Id | null;
}

export type SocialMonthStep =
  /** Sole deve scrivere il piano (o riscriverlo con le modifiche del cliente). */
  'write' | 'approve_plan' | 'client' | 'produce' | 'publish' | 'done' | 'cancelled';

export interface SocialMonth {
  planId: Id | null;
  period: string;
  status: SocialPlanStatus;
  step: SocialMonthStep;
  /** Le modifiche chieste dal cliente. */
  clientNotes: string | null;
  /** La bozza del piano: da approvare, o approvata. */
  planDraftId: Id | null;
  /** Sole sta scrivendo il piano. */
  writing: boolean;
  items: SocialMonthItem[];
  /** Post da pubblicare a mano che adesso si possono programmare da soli: gli account sono arrivati dopo. */
  canRelink: number;
}

export interface SocialMonthInput {
  plan: SocialPlan | null;
  period: string;
  items: readonly SocialPlanItem[];
  /** Tutte le bozze social del cliente. */
  drafts: readonly Draft[];
  posts: readonly SocialPost[];
  accounts: SocialAccounts;
  progress(draft: Draft): DraftProgress;
  /** Automazioni di questo cliente in coda o al lavoro. */
  working: ReadonlySet<string>;
  now: Date;
  timeZone?: string;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const planIdOf = (d: Draft) => (isObj(d.payload) ? d.payload.socialPlanId : null);
const newest = (a: Draft, b: Draft) => b.createdAt.localeCompare(a.createdAt);

export const PLAN_AUTOMATION = 'wanda-maximoff.piano-editoriale';
export const VISUALS_AUTOMATION = 'wanda-maximoff.visual-e-caption';
export const REEL_AUTOMATION = 'kara-danvers.produzione-reel';

function postOf(d: Draft, input: SocialMonthInput): SocialMonthPost | null {
  if (!isSocialPostPayload(d.payload)) return null;
  const p = d.payload;
  const automatic = socialPostIsAutomatic(p);
  const rows = input.posts.filter((x) => x.itemRef === p.itemRef && p.canali.includes(x.channel));
  const progress = input.progress(d);
  const past = Date.parse(p.scheduledAt) <= input.now.getTime();
  const base = {
    draftId: d.id,
    channels: p.canali,
    automatic,
    note: null,
    url: rows.find((x) => x.publishedUrl)?.publishedUrl ?? null,
  };
  if (d.status === 'rejected') return { ...base, state: 'refused', note: d.decisionReason };
  if (d.status === 'executed') {
    const failed = rows.find((x) => x.status === 'failed');
    if (failed) return { ...base, state: 'not_published', note: failed.lastError };
    if (rows.length > 0 && rows.every((x) => x.status === 'published'))
      return { ...base, state: 'published' };
    return { ...base, state: past ? 'due' : 'scheduled' };
  }
  if (progress?.state === 'unverified') return { ...base, state: 'check', note: progress.note };
  if (progress?.state === 'running') return { ...base, state: 'scheduling' };
  if (socialPostIsLate(p, input.now)) return { ...base, state: 'late' };
  if (d.status === 'pending') return { ...base, state: 'post_ok' };
  if (!automatic) return { ...base, state: 'by_hand' };
  return d.status === 'failed' || progress?.state === 'failed' || progress?.state === 'not_started'
    ? { ...base, state: 'post_failed', note: progress?.note ?? null }
    : { ...base, state: 'scheduling' };
}

/** Perché i file di un'uscita non sono pronti, dal loro esito. */
function mediaNote(d: Draft, item: SocialPlanItem, progress: DraftProgress): string | null {
  const mine = mediaResultsOf(d.executionResult).filter(
    (r) => r.stato !== 'salvata' && (item.format === 'reel' || r.id.startsWith(`${item.ref}_`)),
  );
  return mine[0]?.motivo ?? montageResultOf(d.executionResult)?.motivo ?? progress?.note ?? null;
}

function itemOf(item: SocialPlanItem, input: SocialMonthInput, mine: readonly Draft[]): SocialMonthItem {
  const timeZone = input.timeZone ?? DEFAULT_TIME_ZONE;
  const planned = itemInstant(item, timeZone);
  const reel = item.format === 'reel';
  const media = mine
    .filter((d) => d.actionId !== SOCIAL_POST_ACTION && refsOf(d).includes(item.ref))
    .sort(newest);
  const ready = readyFromDrafts(item, planned, {
    visuals: reel ? [] : media,
    reels: reel ? media : [],
  });
  const all = mine
    .filter((d) => d.actionId === SOCIAL_POST_ACTION && refsOf(d).includes(item.ref))
    .sort(newest);
  // un post rifiutato conta solo se non ce n'è uno nuovo
  const live = all.filter((d) => d.status !== 'rejected');
  const postDrafts = live.length > 0 ? live : all.slice(0, 1);
  const posts = postDrafts.flatMap((d) => postOf(d, input) ?? []);
  const shown = postDrafts.find((d) => isSocialPostPayload(d.payload))?.payload;
  const post = isSocialPostPayload(shown) ? shown : null;
  const base = {
    ref: item.ref,
    at: post?.scheduledAt ?? ready?.at ?? planned,
    channels: item.channels,
    format: item.format,
    theme: item.theme,
    caption: post?.caption ?? ready?.caption ?? withHashtags(item.copy, item.hashtags ?? []),
    visualBrief: item.visualBrief,
    fromClient: item.visualSource === 'client',
    files: post?.media ?? ready?.media ?? [],
    posts,
    mediaDraftId: media[0]?.id ?? null,
  };
  if (posts.length > 0) {
    const state = URGENCY.find((s) => posts.some((p) => p.state === s)) ?? 'scheduling';
    return { ...base, state, note: posts.find((p) => p.state === state)?.note ?? null };
  }
  if (ready) return { ...base, state: 'files_ready', note: null };
  const d = media[0];
  if (d && d.status !== 'rejected') {
    if (d.status === 'pending') return { ...base, state: 'media_ok', note: null };
    const progress = input.progress(d);
    if (progress?.state === 'unverified')
      return { ...base, state: 'media_check', note: mediaNote(d, item, progress) };
    if (d.status === 'approved' || d.status === 'edited') {
      if (progress?.state !== 'not_started' && progress?.state !== 'failed')
        return { ...base, state: 'rendering', note: null };
    }
    return { ...base, state: 'media_failed', note: mediaNote(d, item, progress) };
  }
  if (!input.plan || !PRODUCING.includes(input.plan.status)) return { ...base, state: 'planned', note: null };
  if (input.working.has(reel ? REEL_AUTOMATION : VISUALS_AUTOMATION))
    return { ...base, state: 'making', note: null };
  return { ...base, state: 'missing', note: d?.decisionReason ?? null };
}

const PRODUCING: readonly SocialPlanStatus[] = [
  'client_approved',
  'production',
  'content_review',
  'content_approved',
  'publishing',
  'published',
];

const FINISHED: readonly SocialItemState[] = ['scheduled', 'due', 'published', 'refused'];

export function socialMonth(input: SocialMonthInput): SocialMonth {
  const { plan, period } = input;
  const timeZone = input.timeZone ?? DEFAULT_TIME_ZONE;
  const planDrafts = input.drafts
    .filter((d) => d.actionId === 'piano-editoriale' && isObj(d.payload) && d.payload.mese === period)
    .sort(newest);
  const pending = planDrafts.find((d) => d.status === 'pending') ?? null;
  const status = plan?.status ?? 'draft';
  const early = !PRODUCING.includes(status) && status !== 'cancelled';
  // finché si discute, si guarda la proposta che aspetta; dal sì in poi, la versione che il cliente ha approvato
  const proposal = early && pending ? editorialItems(pending.payload, timeZone).items : [];
  const mine = plan ? input.drafts.filter((d) => planIdOf(d) === plan.id) : [];
  const items = (proposal.length > 0 ? proposal : input.items)
    .map((i) => itemOf(i, input, mine))
    .sort((a, b) => a.at.localeCompare(b.at));
  const step: SocialMonthStep =
    status === 'cancelled'
      ? 'cancelled'
      : early && pending
        ? 'approve_plan'
        : status === 'client_review'
          ? 'client'
          : early
            ? 'write'
            : items.length > 0 && items.every((i) => FINISHED.includes(i.state))
              ? 'done'
              : items.some((i) => i.posts.length > 0 && i.state !== 'refused')
                ? 'publish'
                : 'produce';
  const { accounts } = input;
  const linked = (p: SocialMonthPost) =>
    !p.automatic &&
    (p.state === 'post_ok' || p.state === 'late') &&
    accounts.location !== null &&
    accounts.user !== null &&
    p.channels.every((c) => accounts.channels[c]);
  return {
    planId: plan?.id ?? null,
    period,
    status,
    step,
    clientNotes: status === 'client_changes_requested' ? (plan?.clientNotes ?? null) : null,
    planDraftId: pending?.id ?? approvedDraft(planDrafts, period)?.id ?? null,
    writing: early && input.working.has(PLAN_AUTOMATION),
    items,
    canRelink: items.flatMap((i) => i.posts).filter(linked).length,
  };
}

const CHANNEL: Record<SocialPostChannel, string> = { facebook: 'Facebook', instagram: 'Instagram' };
const FORMAT: Record<SocialPlanItem['format'], string> = {
  post: 'Post',
  carousel: 'Carosello',
  reel: 'Reel',
  story: 'Storia',
};
export const socialFormatName = (f: SocialPlanItem['format']): string => FORMAT[f];
export const socialChannelNames = (c: readonly SocialPostChannel[]): string =>
  c.map((x) => CHANNEL[x]).join(' e ');

/** Il messaggio da mandare al cliente con il piano del mese: si copia e si incolla dove si vuole. */
export function clientPlanMessage(
  month: Pick<SocialMonth, 'period' | 'items'>,
  o: { driveUrl?: string | null; timeZone?: string } = {},
): string {
  const n = month.items.length;
  const list = month.items.map((i, k) =>
    [
      `${k + 1}. ${socialDateText(i.at, o.timeZone)}: ${FORMAT[i.format].toLowerCase()} su ${socialChannelNames(i.channels)}`,
      i.format === 'story' ? i.theme : i.caption,
    ].join('\n'),
  );
  return [
    `Ciao! Ecco il piano dei social di ${monthName(month.period)}: ${n === 1 ? 'un’uscita' : `${n} uscite`}.`,
    ...list,
    ...(o.driveUrl ? [`Il piano completo è qui: ${o.driveUrl}`] : []),
    'Va bene così, o vuoi cambiare qualcosa? Se cambi, scrivimi il numero dell’uscita e cosa preferisci.',
  ].join('\n\n');
}
