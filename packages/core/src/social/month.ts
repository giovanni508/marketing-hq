import { z } from 'zod';
import { makeEvent } from '../bus/event-bus.ts';
import type {
  ClientAccount,
  Draft,
  DriveLink,
  EventBus,
  Id,
  JsonValue,
  SocialPlan,
  SocialPlanItem,
  SocialPlanStatus,
} from '../contracts/index.ts';
import { DEFAULT_TIME_ZONE, zonedDay } from '../defaults/time.ts';
import { mediaResultsOf, montageResultOf } from '../media/plan.ts';
import type { HqStore } from '../store/extensions.ts';
import { ensureMonthlySocialPlan, SocialFlow } from './flow.ts';
import {
  isSocialPostPayload,
  SOCIAL_POST_ACTION,
  type SocialPostAccount,
  type SocialPostChannel,
  type SocialPostFormat,
  type SocialPostMedia,
  type SocialPostPayload,
  socialPostIsAutomatic,
  socialPostIssues,
  withSocialPostCalls,
} from './ghl-post.ts';

/**
 * Il social di un mese, da cima a fondo (decisione 564): dal piano approvato ai post programmati. I passaggi li fa HQ, senza
 * Claude: le persone decidono solo il piano, la risposta del cliente, la spesa e i post finiti. Ogni funzione si può
 * rifare senza creare doppioni, perché un computer può fermarsi a metà.
 */
export const EDITORIAL_PLAN_ACTION = 'piano-editoriale';
export const SOCIAL_VISUALS_ACTION = 'visual-e-caption';
export const SOCIAL_REEL_ACTION = 'produzione-reel';
/** Chi firma i post: Sole. */
export const SOCIAL_AGENT = 'wanda-maximoff';

type Store = Pick<HqStore, 'social' | 'socialReader' | 'drafts' | 'clientExtras' | 'workspaces' | 'clients'>;

const FORMAT_OF = { post: 'post', carosello: 'carousel', reel: 'reel', storia: 'story' } as const;
const FORMAT_IT: Record<SocialPlanItem['format'], SocialPostFormat> = {
  post: 'post',
  carousel: 'carosello',
  reel: 'reel',
  story: 'storia',
};
const CHANNEL_NAME: Record<SocialPostChannel, string> = { facebook: 'Facebook', instagram: 'Instagram' };

const APPROVED: readonly string[] = ['approved', 'edited', 'executed', 'failed'];
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Ora locale "HH:MM" di un istante nel fuso dell'agenzia. */
const zonedTime = (d: Date, timeZone: string): string =>
  new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(
    d,
  );

// ---------------------------------------------------------------------------
// Dal piano approvato alle uscite

const Uscita = z.object({
  itemRef: z.string().min(1),
  data_ora: z.string().refine((s) => !Number.isNaN(Date.parse(s))),
  canali: z.array(z.enum(['facebook', 'instagram'])).min(1),
  formato: z.enum(['post', 'carosello', 'reel', 'storia']),
  rubrica: z.string().optional(),
  caption: z.string().min(1),
  hashtag: z.array(z.string()).optional(),
  visual: z
    .object({
      fonte: z.string().optional(),
      descrizione: z.string().optional(),
      materiali_drive: z.array(z.string()).optional(),
    })
    .optional(),
});

/** Le uscite di una bozza `piano-editoriale`, con ciò che non torna detto in parole semplici. */
export function editorialItems(
  payload: JsonValue | unknown,
  timeZone: string = DEFAULT_TIME_ZONE,
): { period: string; items: SocialPlanItem[]; issues: string[] } {
  const p = isObj(payload) ? payload : {};
  const period = str(p.mese) ?? '';
  const issues: string[] = [];
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) issues.push('manca il mese del piano (AAAA-MM)');
  const items: SocialPlanItem[] = [];
  const refs = new Set<string>();
  for (const [i, raw] of arr(p.uscite).entries()) {
    const r = Uscita.safeParse(raw);
    if (!r.success) {
      issues.push(`uscita ${i + 1}: servono itemRef, data e ora, canali, formato e testo`);
      continue;
    }
    const u = r.data;
    if (refs.has(u.itemRef)) issues.push(`uscita ${i + 1}: "${u.itemRef}" è già il nome di un'altra uscita`);
    refs.add(u.itemRef);
    const at = new Date(u.data_ora);
    const date = zonedDay(at, timeZone);
    if (period && date.slice(0, 7) !== period)
      issues.push(`uscita ${i + 1} ("${u.itemRef}"): la data ${date} non è nel mese ${period}`);
    const source = u.visual?.fonte;
    items.push({
      ref: u.itemRef,
      date,
      time: zonedTime(at, timeZone),
      channels: [...new Set(u.canali)],
      format: FORMAT_OF[u.formato],
      theme: str(u.rubrica) ?? oneLine(u.caption, 80),
      copy: u.caption,
      visualBrief: u.visual?.descrizione ?? '',
      ...(u.hashtag?.length ? { hashtags: u.hashtag } : {}),
      ...(u.visual?.materiali_drive?.length ? { materials: u.visual.materiali_drive } : {}),
      ...(source ? { visualSource: source === 'foto-cliente' ? ('client' as const) : ('new' as const) } : {}),
    });
  }
  if (items.length === 0 && issues.length === 0) issues.push('il piano non ha uscite');
  return { period, items, issues };
}

const oneLine = (s: string, n: number): string => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

const timeZoneOf = (store: Store, workspaceId: Id): Promise<string> =>
  store.workspaces.getSettings(workspaceId).then(
    (s) => s.timezone,
    () => DEFAULT_TIME_ZONE,
  );

export type AcceptPlanResult = { ok: true; plan: SocialPlan } | { ok: false; reason: string };

/**
 * Perché questo piano non si può approvare, o `null`: si dice prima dell'ok, non dopo. Se il cliente ha già approvato il
 * piano di quel mese non si tocca: le immagini sono già partite da quella versione.
 */
export async function editorialPlanProblem(
  store: Store,
  draft: Pick<Draft, 'workspaceId' | 'clientId' | 'payload'>,
): Promise<string | null> {
  if (!draft.clientId) return 'il piano non è di un cliente';
  const { period, issues } = editorialItems(draft.payload, await timeZoneOf(store, draft.workspaceId));
  if (issues.length > 0) return issues.slice(0, 3).join('; ');
  const plan = (await store.socialReader.listPlans(draft.clientId)).find(
    (p) => p.period === period && p.workspaceId === draft.workspaceId,
  );
  return plan && !TO_CLIENT[plan.status]
    ? `il piano di ${monthName(period)} è già stato ${plan.status === 'cancelled' ? 'annullato' : 'approvato dal cliente'}`
    : null;
}

/** L'ok interno al piano (Capo o Manager): le uscite diventano una versione del piano del mese e il piano va al cliente. */
export async function acceptEditorialPlan(store: Store, draft: Draft): Promise<AcceptPlanResult> {
  const reason = await editorialPlanProblem(store, draft);
  if (reason !== null || !draft.clientId) return { ok: false, reason: reason ?? '' };
  const { period, items } = editorialItems(draft.payload, await timeZoneOf(store, draft.workspaceId));
  const { plan } = await ensureMonthlySocialPlan(store, {
    workspaceId: draft.workspaceId,
    clientId: draft.clientId,
    period,
  });
  const steps = TO_CLIENT[plan.status] ?? [];
  const last = await store.socialReader.latestVersion(plan.id);
  if (JSON.stringify(last?.items) !== JSON.stringify(items))
    await store.social.addVersion({
      workspaceId: draft.workspaceId,
      planId: plan.id,
      items,
      clientFeedback: plan.status === 'client_changes_requested' ? plan.clientNotes : null,
      createdByAgent: draft.agentSlug,
      createdBy: null,
    });
  const flow = new SocialFlow(store as HqStore);
  let now = plan;
  for (const to of steps) now = await flow.advance(plan.id, to);
  return { ok: true, plan: now };
}

/** I passaggi che restano fino al cliente, da ogni stato in cui il piano si può ancora cambiare. */
const TO_CLIENT: Partial<Record<SocialPlanStatus, readonly SocialPlanStatus[]>> = {
  draft: ['internal_review', 'internal_approved', 'client_review'],
  client_changes_requested: ['internal_review', 'internal_approved', 'client_review'],
  internal_review: ['internal_approved', 'client_review'],
  internal_approved: ['client_review'],
  client_review: [],
};

/** "gennaio 2027". */
export function monthName(period: string): string {
  const d = new Date(`${period}-01T12:00:00Z`);
  return Number.isNaN(d.getTime())
    ? period
    : new Intl.DateTimeFormat('it-IT', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d);
}

// ---------------------------------------------------------------------------
// La risposta del cliente

/** La registra il Capo o il Manager del cliente (lo controlla il database). Con il sì parte la produzione. */
export async function recordClientDecision(
  store: Store,
  planId: Id,
  decision: { answer: 'yes' } | { answer: 'changes'; notes: string },
): Promise<SocialPlan> {
  const flow = new SocialFlow(store as HqStore);
  if (decision.answer === 'changes') {
    const notes = decision.notes.trim();
    if (!notes) throw new Error('scrivi cosa vuole cambiare il cliente');
    return flow.advance(planId, 'client_changes_requested', notes);
  }
  const plan = await store.socialReader.getPlan(planId);
  // chi ha premuto e poi ha perso la connessione riparte da dove era arrivato
  if (plan?.status === 'production') return plan;
  if (plan?.status !== 'client_approved') await flow.advance(planId, 'client_approved');
  return flow.advance(planId, 'production');
}

/** La bozza del piano che il cliente ha approvato: da qui partono immagini e reel. */
export async function approvedPlanDraft(
  store: Pick<Store, 'drafts'>,
  plan: Pick<SocialPlan, 'workspaceId' | 'clientId' | 'period'>,
): Promise<Draft | null> {
  const list = await store.drafts.list(plan.workspaceId, {
    clientId: plan.clientId,
    actionId: EDITORIAL_PLAN_ACTION,
  });
  return approvedDraft(list, plan.period);
}

/** Tra le bozze del piano di un mese, l'ultima approvata. */
export const approvedDraft = (list: readonly Draft[], period: string): Draft | null =>
  list
    .filter((d) => APPROVED.includes(d.status) && isObj(d.payload) && d.payload.mese === period)
    .sort((a, b) => (b.decidedAt ?? '').localeCompare(a.decidedAt ?? ''))[0] ?? null;

/** Il piano su cui si sta producendo, se chi lancia Sole o Pia a mano non lo dice: il più vicino tra quelli approvati. */
export async function planInProduction(
  store: Pick<Store, 'socialReader'>,
  scope: { workspaceId: Id; clientId: Id },
): Promise<SocialPlan | null> {
  const plans = (await store.socialReader.listPlans(scope.clientId)).filter(
    (p) =>
      p.workspaceId === scope.workspaceId && (p.status === 'client_approved' || p.status === 'production'),
  );
  return plans.sort((a, b) => a.period.localeCompare(b.period))[0] ?? null;
}

/** Le uscite del piano che quell'azione deve ancora preparare: i reel a Pia, il resto a Sole. */
export async function itemsToProduce(
  store: Pick<Store, 'socialReader' | 'drafts'>,
  plan: Pick<SocialPlan, 'id' | 'workspaceId' | 'clientId'>,
  actionId: string,
): Promise<SocialPlanItem[]> {
  if (actionId !== SOCIAL_VISUALS_ACTION && actionId !== SOCIAL_REEL_ACTION) return [];
  const [version, drafts] = await Promise.all([
    store.socialReader.latestVersion(plan.id),
    planDrafts(store, plan),
  ]);
  const reel = actionId === SOCIAL_REEL_ACTION;
  // rifiutata = da rifare
  const done = new Set(
    (reel ? drafts.reels : drafts.visuals).filter((d) => d.status !== 'rejected').flatMap(refsOf),
  );
  return (version?.items ?? []).filter((i) => (i.format === 'reel') === reel && !done.has(i.ref));
}

/** Le uscite di cui parla una bozza di immagini, di reel o di un post. */
export function refsOf(d: Pick<Draft, 'payload' | 'actionId'>): string[] {
  if (!isObj(d.payload)) return [];
  const list = d.actionId === SOCIAL_VISUALS_ACTION ? arr(d.payload.contenuti) : [d.payload];
  return list.flatMap((c) => (isObj(c) ? (str(c.itemRef) ?? []) : []));
}

/**
 * Le bozze di immagini o reel confrontate con il piano approvato dal cliente: nessuna uscita inventata, nessuna dimenticata.
 * Un'uscita che non si può preparare va detta in un avviso che la nomina.
 */
export function productionIssues(
  drafts: ReadonlyArray<Pick<Draft, 'actionId' | 'payload'>>,
  plan: { items: readonly SocialPlanItem[]; todo: readonly SocialPlanItem[] },
  said: string,
): string[] {
  const issues: string[] = [];
  const done = new Set<string>();
  for (const [i, d] of drafts.entries()) {
    if (d.actionId !== SOCIAL_VISUALS_ACTION && d.actionId !== SOCIAL_REEL_ACTION) continue;
    const reel = d.actionId === SOCIAL_REEL_ACTION;
    for (const ref of refsOf(d)) {
      const item = plan.items.find((x) => x.ref === ref);
      if (!item) issues.push(`bozza ${i + 1}: l'uscita "${ref}" non è nel piano approvato dal cliente`);
      else if ((item.format === 'reel') !== reel)
        issues.push(
          `bozza ${i + 1}: l'uscita "${ref}" ${reel ? 'non è un reel' : 'è un reel: lo prepara Kara Danvers'}`,
        );
      if (done.has(ref)) issues.push(`bozza ${i + 1}: l'uscita "${ref}" è già in un'altra bozza`);
      done.add(ref);
    }
  }
  const missing = plan.todo.filter((x) => !done.has(x.ref) && !said.includes(x.ref));
  if (missing.length > 0)
    issues.push(
      `mancano le uscite del piano: ${missing.map((x) => x.ref).join(', ')}. Preparale, o se non si può scrivi il motivo in un avviso che le nomina`,
    );
  return issues;
}

/** Ciò che parte da sé dopo il sì del cliente: in un piano di Zeno si fermerebbe, perché quel sì non c'è ancora. */
const CLIENT_GATED = [
  'wanda-maximoff.visual-e-caption',
  'kara-danvers.produzione-reel',
  'wanda-maximoff.pubblicazione-fb-ig',
];

/** I passi di un piano di Zeno che non possono stare in un piano. */
export function clientGatedSteps(payload: JsonValue | unknown): string[] {
  if (!isObj(payload)) return [];
  const steps = [...arr(payload.passi), ...arr(payload.prime_analisi)];
  const ids = steps.flatMap((s) => (isObj(s) && typeof s.automationId === 'string' ? [s.automationId] : []));
  return CLIENT_GATED.filter((id) => ids.includes(id));
}

// ---------------------------------------------------------------------------
// Dai file pronti ai post

export interface SocialMonthDeps {
  store: Store;
  /** Chi sta agendo: la bozza nasce a suo nome (lo impone il database). */
  userId: Id | null;
}

/** Tutto ciò che serve a un'uscita per diventare un post. */
export interface ReadyItem {
  ref: string;
  theme: string;
  format: SocialPostFormat;
  channels: SocialPostChannel[];
  at: string;
  caption: string;
  media: SocialPostMedia[];
}

const TYPE_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  mp4: 'video/mp4',
};
export const socialMediaType = (name: string): string | null =>
  TYPE_BY_EXT[name.split('.').pop()?.toLowerCase() ?? ''] ?? null;

const mediaOf = (f: { id: string; nome: string; url: string }): SocialPostMedia => ({
  driveFileId: f.id,
  nome: f.nome,
  tipo: socialMediaType(f.nome) ?? 'application/octet-stream',
  url: f.url,
});

export function withHashtags(caption: string, hashtags: readonly unknown[]): string {
  const tags = hashtags.filter((h): h is string => typeof h === 'string' && !caption.includes(h));
  return tags.length > 0 ? `${caption.trimEnd()}\n\n${tags.join(' ')}` : caption;
}

const planOf = (d: Pick<Draft, 'payload'>): string | null =>
  isObj(d.payload) ? str(d.payload.socialPlanId) : null;
const refOf = (d: Pick<Draft, 'payload'>): string | null =>
  isObj(d.payload) ? str(d.payload.itemRef) : null;
const channelsOf = (d: Pick<Draft, 'payload'>): string[] =>
  isObj(d.payload) ? arr(d.payload.canali).filter((c): c is string => typeof c === 'string') : [];

/** Le bozze di questo piano, per tipo: le più recenti per prime. */
export async function planDrafts(
  store: Pick<Store, 'drafts'>,
  plan: Pick<SocialPlan, 'id' | 'workspaceId' | 'clientId'>,
): Promise<{ visuals: Draft[]; reels: Draft[]; posts: Draft[] }> {
  const of = async (actionId: string) =>
    (await store.drafts.list(plan.workspaceId, { clientId: plan.clientId, actionId }))
      .filter((d) => planOf(d) === plan.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const [visuals, reels, posts] = await Promise.all([
    of(SOCIAL_VISUALS_ACTION),
    of(SOCIAL_REEL_ACTION),
    of(SOCIAL_POST_ACTION),
  ]);
  return { visuals, reels, posts };
}

/** I file già su Drive di un'uscita, dal lavoro approvato più recente. */
export function readyFromDrafts(
  item: SocialPlanItem,
  at: string,
  drafts: { visuals: Draft[]; reels: Draft[] },
): ReadyItem | null {
  const base = { ref: item.ref, theme: item.theme, format: FORMAT_IT[item.format] };
  if (item.format === 'reel') {
    for (const d of drafts.reels) {
      if (refOf(d) !== item.ref || !APPROVED.includes(d.status)) continue;
      const file = montageResultOf(d.executionResult)?.file;
      const p = isObj(d.payload) ? d.payload : {};
      if (file)
        return {
          ...base,
          channels: item.channels,
          at: isoOf(p.data_pubblicazione) ?? at,
          caption: withHashtags(item.copy, item.hashtags ?? []),
          media: [mediaOf(file)],
        };
    }
    return null;
  }
  for (const d of drafts.visuals) {
    if (!APPROVED.includes(d.status) || !isObj(d.payload)) continue;
    const c = arr(d.payload.contenuti).find((x) => isObj(x) && x.itemRef === item.ref);
    if (!isObj(c) || !isObj(c.visual)) continue;
    const count = typeof c.visual.immagini === 'number' ? c.visual.immagini : 0;
    const results = new Map(mediaResultsOf(d.executionResult).map((r) => [r.id, r.file]));
    const files = Array.from({ length: count }, (_, k) => results.get(`${item.ref}_${k + 1}`) ?? null);
    if (count === 0 || files.some((f) => !f?.id)) continue;
    const channels = arr(c.canali).filter(
      (x): x is SocialPostChannel => x === 'facebook' || x === 'instagram',
    );
    return {
      ...base,
      channels: channels.length > 0 ? channels : item.channels,
      at: isoOf(c.data_ora) ?? at,
      caption: withHashtags(str(c.caption) ?? item.copy, arr(c.hashtag)),
      media: files.flatMap((f) => (f ? [mediaOf(f)] : [])),
    };
  }
  return null;
}

const isoOf = (v: unknown): string | null => {
  const t = typeof v === 'string' ? Date.parse(v) : Number.NaN;
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};

/** Istante UTC di un'uscita del piano (data e ora locali). Senza ora: mezzogiorno. */
export function itemInstant(item: Pick<SocialPlanItem, 'date' | 'time'>, timeZone: string): string {
  const guess = Date.parse(`${item.date}T${item.time ?? '12:00'}:00Z`);
  const local = Date.parse(
    `${zonedDay(new Date(guess), timeZone)}T${zonedTime(new Date(guess), timeZone)}:00Z`,
  );
  return new Date(guess - (local - guess)).toISOString();
}

export interface SocialAccounts {
  location: string | null;
  user: { id: string; nome: string } | null;
  channels: Partial<Record<SocialPostChannel, SocialPostAccount>>;
}

/** Gli account del pianificatore social agganciati al cliente. */
export async function socialAccountsOf(
  store: Pick<Store, 'clientExtras'>,
  clientId: Id,
): Promise<SocialAccounts> {
  return socialAccountsFrom(await store.clientExtras.listAccounts(clientId));
}

/** Gli stessi account, quando quelli del cliente sono già stati letti. */
export function socialAccountsFrom(accounts: readonly ClientAccount[]): SocialAccounts {
  const list = accounts.filter((a) => a.service === 'ghl');
  const one = (kind: string) => list.find((a) => a.kind === kind) ?? null;
  const channel = (canale: SocialPostChannel): SocialPostAccount | null => {
    const a = one(canale);
    return a ? { id: a.externalId, canale, nome: a.label ?? CHANNEL_NAME[canale] } : null;
  };
  const user = one('user');
  const facebook = channel('facebook');
  const instagram = channel('instagram');
  return {
    location: one('location')?.externalId ?? null,
    user: user ? { id: user.externalId, nome: user.label ?? 'utente di GoHighLevel' } : null,
    channels: { ...(facebook ? { facebook } : {}), ...(instagram ? { instagram } : {}) },
  };
}

const joinIt = (list: readonly string[]) =>
  list.length < 2 ? (list[0] ?? '') : `${list.slice(0, -1).join(', ')} e ${list.at(-1)}`;

/** "martedì 5 gennaio alle 18:00". */
export function socialDateText(iso: string, timeZone: string = DEFAULT_TIME_ZONE): string {
  const d = new Date(iso);
  const day = new Intl.DateTimeFormat('it-IT', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(d);
  return `${day} alle ${zonedTime(d, timeZone)}`;
}

const NOUN: Record<SocialPostFormat, string> = {
  post: 'Post',
  carosello: 'Carosello',
  reel: 'Reel',
  storia: 'Storia',
};

/** Il contenuto di un post per quei canali: con gli account si programma da solo, senza si fa a mano. */
export function socialPostPayload(input: {
  planId: Id;
  item: Omit<ReadyItem, 'theme'>;
  channels: SocialPostChannel[];
  accounts: SocialAccounts;
}): { payload: SocialPostPayload; automatic: boolean; why: string | null } {
  const { item, channels, accounts, planId } = input;
  const base: SocialPostPayload = {
    socialPlanId: planId,
    itemRef: item.ref,
    canali: channels,
    formato: item.format,
    scheduledAt: item.at,
    ...(item.format === 'storia' ? {} : { caption: item.caption }),
    media: item.media,
  };
  const linked = channels.flatMap((c) => accounts.channels[c] ?? []);
  const names = channels.map((c) => CHANNEL_NAME[c]);
  const issues = socialPostIssues(base);
  const why =
    issues.length > 0
      ? issues.join('; ')
      : linked.length < channels.length
        ? `${joinIt(names)} non ${names.length > 1 ? 'sono collegati' : 'è collegato'} al pianificatore social di GoHighLevel`
        : !accounts.user || !accounts.location
          ? 'manca l’utente di GoHighLevel con cui programmare'
          : null;
  if (why === null && accounts.user && accounts.location)
    return {
      payload: withSocialPostCalls({
        ...base,
        account: linked,
        utente: accounts.user,
        locationId: accounts.location,
      }),
      automatic: true,
      why: null,
    };
  const noun = NOUN[item.format].toLowerCase();
  return {
    payload: {
      ...base,
      istruzioni_operatore: [
        `Scarica ${item.media.length === 1 ? 'il file' : `i ${item.media.length} file, in ordine`}: ${item.media.map((m) => m.nome).join(', ')}.`,
        `Apri Meta Business Suite e crea ${item.format === 'storia' ? 'una storia' : `un ${noun}`} per ${joinIt(names)}.`,
        ...(item.format === 'storia' ? [] : ['Copia il testo da qui e incollalo com’è.']),
        'Programma per il giorno e l’ora scritti qui.',
        'Torna qui e premi «L’ho fatta a mano».',
      ],
    },
    automatic: false,
    why,
  };
}

export interface ComposeOptions {
  /** Solo questa uscita, anche se una sua bozza era stata rifiutata. */
  onlyRef?: string;
  /** File scelto da una persona al posto di quelli prodotti (un reel montato fuori, una foto propria). */
  files?: SocialPostMedia[];
  /** Nuova data per quell'uscita. */
  at?: string;
  /** Bozze di prima che non contano più: chi chiama le elimina appena c'è quella nuova. */
  replace?: readonly Id[];
}

/**
 * Prepara una bozza per ogni uscita con i file pronti e senza un post. Se è collegato un solo canale ne nascono due: una che
 * si programma da sola e una da fare a mano. Quando ogni uscita ha il suo post, il piano passa all'ultimo ok.
 */
export async function composeSocialPosts(
  deps: SocialMonthDeps,
  planId: Id,
  options: ComposeOptions = {},
): Promise<Draft[]> {
  const { store } = deps;
  const plan = await store.socialReader.getPlan(planId);
  if (!plan || !PRODUCING.includes(plan.status)) return [];
  const version = await store.socialReader.latestVersion(plan.id);
  if (!version) return [];
  const [drafts, accounts, timeZone] = await Promise.all([
    planDrafts(store, plan),
    socialAccountsOf(store, plan.clientId),
    timeZoneOf(store, plan.workspaceId),
  ]);
  // un post non uscito si rifà solo se lo chiede una persona, e solo per i canali su cui manca
  const lost = options.onlyRef
    ? (await store.social.listPosts(plan.id)).filter(
        (p) => p.itemRef === options.onlyRef && p.status === 'failed',
      )
    : [];
  const created: Draft[] = [];
  for (const item of version.items) {
    if (options.onlyRef && item.ref !== options.onlyRef) continue;
    const mine = drafts.posts.filter((d) => refOf(d) === item.ref);
    // rifiutato = la persona non lo vuole: si rifà solo se lo chiede
    const covering = options.onlyRef
      ? mine.filter((d) => d.status !== 'rejected' && !options.replace?.includes(d.id))
      : mine;
    const covered = new Set(
      covering.flatMap((d) =>
        channelsOf(d).filter((c) => d.status !== 'executed' || !lost.some((p) => p.channel === c)),
      ),
    );
    const at = itemInstant(item, timeZone);
    const found = readyFromDrafts(item, at, drafts);
    const ready: ReadyItem | null = options.files
      ? {
          ref: item.ref,
          theme: item.theme,
          format: FORMAT_IT[item.format],
          channels: item.channels,
          at,
          caption: withHashtags(item.copy, item.hashtags ?? []),
          ...found,
          media: options.files,
        }
      : found;
    if (!ready) continue;
    if (options.at) ready.at = options.at;
    const todo = ready.channels.filter((c) => !covered.has(c));
    const auto = todo.filter((c) => accounts.channels[c] && accounts.user && accounts.location);
    const byHand = todo.filter((c) => !auto.includes(c));
    for (const channels of [auto, byHand]) {
      if (channels.length === 0) continue;
      created.push(await createPost(deps, plan, ready, channels, accounts, timeZone));
    }
  }
  await settlePlan(store, plan.id);
  return created;
}

/**
 * I post «a mano» che con gli account di adesso si programmano da soli (decisione 571). Le immagini possono essere pronte
 * prima che la ricerca degli account finisca: il post nuovo ha gli stessi testo, file e data, e prende il posto di quello
 * vecchio. Solo il Capo può togliere una pubblicazione; se il vecchio non si toglie si toglie il nuovo, o uscirebbero in due.
 */
export async function relinkSocialPosts(
  deps: SocialMonthDeps,
  workspaceId: Id,
  clientId: Id,
): Promise<Draft[]> {
  const { store } = deps;
  const remove = store.drafts.remove?.bind(store.drafts);
  if (!remove) return [];
  const accounts = await socialAccountsOf(store, clientId);
  if (!accounts.location || !accounts.user) return [];
  const role = (await store.workspaces.listMine()).find((w) => w.id === workspaceId)?.role;
  if (role !== 'capo') return [];
  const old = (
    await store.drafts.list(workspaceId, { clientId, actionId: SOCIAL_POST_ACTION, status: ['pending'] })
  ).filter(
    (d) =>
      isSocialPostPayload(d.payload) &&
      !socialPostIsAutomatic(d.payload) &&
      // qualcuno la sta modificando: la ritrova com'era, e «Riprendi» resta
      !(d.lockedBy && d.lockedBy !== deps.userId && Date.parse(d.lockedUntil ?? '') > Date.now()),
  );
  const timeZone = old.length > 0 ? await timeZoneOf(store, workspaceId) : DEFAULT_TIME_ZONE;
  const made: Array<{ from: Id; draft: Draft }> = [];
  for (const d of old) {
    const p = d.payload as unknown as SocialPostPayload;
    const plan = await store.socialReader.getPlan(p.socialPlanId);
    if (!plan || !PRODUCING.includes(plan.status)) continue;
    const item: ReadyItem = {
      ref: p.itemRef,
      theme: postTheme(d.title) ?? d.title,
      format: p.formato,
      channels: p.canali,
      at: p.scheduledAt,
      caption: p.caption ?? '',
      media: p.media,
    };
    // manca ancora un account, o i file non vanno bene per GoHighLevel: resta a mano
    if (!socialPostPayload({ planId: plan.id, item, channels: p.canali, accounts }).automatic) continue;
    made.push({ from: d.id, draft: await createPost(deps, plan, item, p.canali, accounts, timeZone) });
  }
  if (made.length === 0) return [];
  const kept = new Set(
    (
      await remove(
        workspaceId,
        made.map((m) => m.from),
      )
    ).map((k) => k.id),
  );
  const extra = made.filter((m) => kept.has(m.from)).map((m) => m.draft.id);
  if (extra.length > 0) await remove(workspaceId, extra);
  return made.filter((m) => !kept.has(m.from)).map((m) => m.draft);
}

/** Una notizia sola per tutti i post appena preparati: sedici avvisi insieme non li legge nessuno. */
export async function announcePosts(
  d: { store: Pick<HqStore, 'collaboration'>; bus: Pick<EventBus, 'publish'> },
  created: readonly Draft[],
  now: Date = new Date(),
): Promise<void> {
  const first = created[0];
  if (!first) return;
  const actor = { type: 'agent', agentSlug: SOCIAL_AGENT } as const;
  const n = created.length;
  await d.bus
    .publish(
      makeEvent(
        'draft.created',
        first.workspaceId,
        actor,
        {
          draftId: first.id,
          runId: null,
          agentSlug: SOCIAL_AGENT,
          clientId: first.clientId,
          title: first.title,
          requiresCapo: first.requiresCapo,
          ...(n > 1 ? { more: n - 1 } : {}),
        },
        now,
      ),
    )
    .catch(() => {});
  await d.store.collaboration
    .logActivity({
      workspaceId: first.workspaceId,
      clientId: first.clientId,
      actor,
      type: 'social.posts_ready',
      summary: n === 1 ? `Post pronto da approvare: ${first.title}` : `${n} post pronti da approvare`,
      subject: { type: 'draft', id: first.id },
      payload: { draftIds: created.map((x) => x.id) },
    })
    .catch(() => {});
}

/** Stati in cui i post si preparano: dal sì del cliente in poi. */
const PRODUCING: readonly SocialPlanStatus[] = [
  'client_approved',
  'production',
  'content_review',
  'content_approved',
  'publishing',
];

const postTitle = (
  p: Pick<SocialPostPayload, 'formato' | 'scheduledAt' | 'canali'>,
  theme: string,
  timeZone?: string,
): string =>
  oneLine(
    `${NOUN[p.formato]} di ${socialDateText(p.scheduledAt, timeZone)} su ${joinIt(p.canali.map((c) => CHANNEL_NAME[c]))}: ${theme}`,
    200,
  );

/** Il tema dentro il titolo di un post («Reel di … su …: tema»). */
const postTheme = (title: string): string | null =>
  /^(?:Post|Carosello|Reel|Storia) di .+? su [^:]+: ([\s\S]+)$/.exec(title)?.[1] ?? null;

/** Il titolo di un post con la data che ha adesso: chi la cambia prima dell'ok deve leggere quella nuova. */
export function socialPostTitle(d: Pick<Draft, 'actionId' | 'title' | 'payload'>, timeZone?: string): string {
  const theme = postTheme(d.title);
  return d.actionId === SOCIAL_POST_ACTION && theme && isSocialPostPayload(d.payload)
    ? postTitle(d.payload, theme, timeZone)
    : d.title;
}

async function createPost(
  deps: SocialMonthDeps,
  plan: SocialPlan,
  item: ReadyItem,
  channels: SocialPostChannel[],
  accounts: SocialAccounts,
  timeZone: string,
): Promise<Draft> {
  const { payload, automatic, why } = socialPostPayload({
    planId: plan.id,
    item,
    channels,
    accounts,
  });
  const where = joinIt(channels.map((c) => CHANNEL_NAME[c]));
  const files = await driveLinksOf(deps.store, plan.clientId, item.media);
  return deps.store.drafts.create({
    workspaceId: plan.workspaceId,
    runId: null,
    clientId: plan.clientId,
    agentSlug: SOCIAL_AGENT,
    actionId: SOCIAL_POST_ACTION,
    level: 'action',
    isPublication: true,
    title: postTitle(payload, item.theme, timeZone),
    rationale: automatic
      ? `Testo e ${item.format === 'reel' ? 'video' : 'immagini'} sono quelli del piano approvato dal cliente. Con il tuo ok si programma da solo su ${where}: non devi aprire altro.`
      : `Da pubblicare a mano su ${where}: ${why}. Qui trovi file, testo e passi.`,
    estimatedImpact: null,
    estimatedCostEur: null,
    payload: payload as unknown as JsonValue,
    originalPayload: null,
    diff: null,
    status: 'pending',
    decisionReason: null,
    createdBy: deps.userId,
    executedAt: null,
    executionResult: null,
    driveLinks: files,
    lockedBy: null,
    lockedUntil: null,
  });
}

/** I collegamenti ai file, con la loro cartella se il cliente li ha nell'indice. */
async function driveLinksOf(
  store: Pick<Store, 'clients'>,
  clientId: Id,
  media: readonly SocialPostMedia[],
): Promise<DriveLink[]> {
  const known = await store.clients.listDriveFiles(clientId).catch(() => []);
  return media.map((m) => {
    const f = known.find((x) => x.driveFileId === m.driveFileId);
    return {
      fileId: m.driveFileId,
      name: m.nome,
      url: m.url ?? f?.url ?? '',
      mimeType: m.tipo,
      logicalPath: f ? f.logicalPath : '',
    };
  });
}

/**
 * Porta avanti il piano se i fatti lo permettono: ogni uscita ha il suo post → ultimo ok; tutti i post decisi e almeno uno
 * approvato → in pubblicazione. Chi non ha il ruolo per un passaggio lo lascia a chi ce l'ha.
 */
export async function settlePlan(store: Store, planId: Id): Promise<SocialPlan | null> {
  let plan = await store.socialReader.getPlan(planId);
  if (!plan) return null;
  if (plan.status !== 'production' && plan.status !== 'content_review' && plan.status !== 'content_approved')
    return plan;
  const [version, { posts }] = await Promise.all([
    store.socialReader.latestVersion(planId),
    planDrafts(store, plan),
  ]);
  const covered = new Set(posts.map(refOf));
  const all = (version?.items ?? []).every((i) => covered.has(i.ref));
  if (!version || !all) return plan;
  const flow = new SocialFlow(store as HqStore);
  const decided =
    posts.every((d) => d.status !== 'pending') && posts.some((d) => APPROVED.includes(d.status));
  const steps: SocialPlanStatus[] = decided
    ? ['content_review', 'content_approved', 'publishing']
    : ['content_review'];
  const from = steps.indexOf(plan.status);
  for (const to of steps.slice(from + 1)) {
    try {
      plan = await flow.advance(planId, to);
    } catch {
      break; // ruolo mancante o un altro computer l'ha già fatto: niente si perde, si rifà al prossimo passaggio
    }
  }
  return plan;
}

// ---------------------------------------------------------------------------
// Dopo una decisione o un'esecuzione

export type SocialStep =
  | { kind: 'plan'; plan: SocialPlan }
  | { kind: 'plan_refused'; reason: string }
  | { kind: 'posts'; created: Draft[] }
  | { kind: 'scheduled'; planId: Id }
  | null;

/** Da chiamare dopo l'ok o il rifiuto di una bozza, con i permessi di chi ha deciso. */
export async function afterSocialDecision(deps: SocialMonthDeps, draft: Draft): Promise<SocialStep> {
  if (draft.actionId === EDITORIAL_PLAN_ACTION && draft.status !== 'rejected') {
    const r = await acceptEditorialPlan(deps.store, draft);
    return r.ok ? { kind: 'plan', plan: r.plan } : { kind: 'plan_refused', reason: r.reason };
  }
  const planId = planOf(draft);
  if (draft.actionId === SOCIAL_POST_ACTION && planId) await settlePlan(deps.store, planId);
  return null;
}

/**
 * Da chiamare quando una bozza approvata è stata eseguita, da un computer o a mano: i file pronti diventano post, un post
 * programmato si segna nel calendario del cliente.
 */
export async function afterSocialExecution(deps: SocialMonthDeps, draftId: Id): Promise<SocialStep> {
  const draft = await deps.store.drafts.get(draftId);
  const planId = draft ? planOf(draft) : null;
  if (!draft || !planId) return null;
  if (draft.actionId === SOCIAL_VISUALS_ACTION || draft.actionId === SOCIAL_REEL_ACTION)
    return { kind: 'posts', created: await composeSocialPosts(deps, planId) };
  if (draft.actionId !== SOCIAL_POST_ACTION || draft.status !== 'executed') return null;
  await recordScheduledPost(deps.store, draft);
  return { kind: 'scheduled', planId };
}

/** Il post programmato, uno per canale, nel calendario: con l'id di GoHighLevel si può controllare se è uscito. */
async function recordScheduledPost(store: Store, draft: Draft, now = new Date()): Promise<void> {
  const p = draft.payload as unknown as SocialPostPayload;
  const result = isObj(draft.executionResult) ? draft.executionResult : {};
  const externalId = str(result.idEsterno);
  // fatto a mano quando la data era già passata: è già fuori, non c'è niente da ricontrollare
  const out = result.manuale === true && Date.parse(p.scheduledAt) <= now.getTime();
  for (const channel of p.canali)
    await store.social.upsertPost({
      workspaceId: draft.workspaceId,
      planId: p.socialPlanId,
      clientId: draft.clientId as Id,
      itemRef: p.itemRef,
      channel,
      scheduledAt: p.scheduledAt,
      caption: p.caption ?? '',
      assets: draft.driveLinks,
      status: out ? 'published' : 'scheduled',
      approvedBy: draft.decidedBy,
      externalId,
      publishedUrl: null,
      publishedAt: out ? now.toISOString() : null,
      attempts: draft.executionAttempts ?? 1,
      lastError: null,
    });
}

/** File scelto da una persona su Drive, come lo vuole un post. */
export function socialMediaFromFile(f: {
  driveFileId: string;
  name: string;
  url: string;
}): SocialPostMedia | null {
  const tipo = socialMediaType(f.name);
  return tipo ? { driveFileId: f.driveFileId, nome: f.name, tipo, url: f.url } : null;
}
