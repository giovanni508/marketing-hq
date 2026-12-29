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
  type SocialPostPayload,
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
  /** La data è appena arrivata: HQ controlla da sé se è uscito. */
  | 'due'
  /** HQ non può controllare, o non c'è riuscito per più di un giorno: lo dice una persona. */
  | 'unchecked'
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
  'unchecked',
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
  /** I nomi degli account con cui esce; vuoto se si pubblica a mano. */
  accounts: string[];
  automatic: boolean;
  state: SocialItemState;
  note: string | null;
  url: string | null;
  /** I canali su cui non è uscito: si possono riprogrammare con una data nuova. */
  missed: SocialPostChannel[];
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
  /** Sole sta scrivendo il piano, o è in coda per farlo. */
  writing: boolean;
  /** Il lavoro è ancora in coda: nessun computer l'ha preso. */
  waiting: boolean;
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
  /** Il piano di questo mese è in coda e nessun computer l'ha ancora preso. */
  planQueued?: boolean;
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

/** Un giorno per controllare, più le ore in cui il computer HQ può essere spento la notte. */
const UNCHECKED_AFTER_MS = 36 * 60 * 60_000;

/** I post di un'uscita, dal più nuovo. */
function postsOf(drafts: readonly Draft[], input: SocialMonthInput): SocialMonthPost[] {
  const taken = new Set<SocialPostChannel>();
  return drafts.flatMap((d) => {
    if (!isSocialPostPayload(d.payload)) return [];
    const { canali } = d.payload;
    // un canale su cui non era uscito e che si è riprogrammato è della bozza nuova: a quella vecchia restano gli altri
    const channels = d.status === 'executed' ? canali.filter((c) => !taken.has(c)) : canali;
    if (d.status !== 'rejected') for (const c of canali) taken.add(c);
    return channels.length > 0 ? [postOf(d, d.payload, channels, input)] : [];
  });
}

function postOf(
  d: Draft,
  p: SocialPostPayload,
  channels: SocialPostChannel[],
  input: SocialMonthInput,
): SocialMonthPost {
  const automatic = socialPostIsAutomatic(p);
  const rows = input.posts.filter((x) => x.itemRef === p.itemRef && channels.includes(x.channel));
  const progress = input.progress(d);
  const past = Date.parse(p.scheduledAt) <= input.now.getTime();
  const base = {
    draftId: d.id,
    channels,
    accounts: (p.account ?? []).filter((a) => channels.includes(a.canale)).map((a) => a.nome),
    automatic,
    note: null,
    url: rows.find((x) => x.publishedUrl)?.publishedUrl ?? null,
    missed: [],
  };
  if (d.status === 'rejected') return { ...base, state: 'refused', note: d.decisionReason };
  if (d.status === 'executed') {
    const failed = rows.filter((x) => x.status === 'failed');
    if (failed[0])
      return {
        ...base,
        state: 'not_published',
        note: failed[0].lastError,
        missed: failed.map((x) => x.channel),
      };
    if (rows.length > 0 && rows.every((x) => x.status === 'published'))
      return { ...base, state: 'published' };
    if (!past) return { ...base, state: 'scheduled' };
    // senza l'id di GoHighLevel (fatto a mano) HQ non può guardare: lo si chiede subito
    const readable = rows.some((x) => x.status === 'scheduled' && x.externalId);
    const waited = input.now.getTime() - Date.parse(p.scheduledAt);
    return { ...base, state: readable && waited < UNCHECKED_AFTER_MS ? 'due' : 'unchecked' };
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
  const posts = postsOf(postDrafts, input);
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
  if (!input.plan || !AGREED_PLAN.includes(input.plan.status))
    return { ...base, state: 'planned', note: null };
  if (input.working.has(reel ? REEL_AUTOMATION : VISUALS_AUTOMATION))
    return { ...base, state: 'making', note: null };
  return { ...base, state: 'missing', note: d?.decisionReason ?? null };
}

/** Il cliente ha detto sì: da qui in poi il piano non si riscrive. */
export const AGREED_PLAN: readonly SocialPlanStatus[] = [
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
  const early = !AGREED_PLAN.includes(status) && status !== 'cancelled';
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
    waiting: early && input.working.has(PLAN_AUTOMATION) && input.planQueued === true,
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
