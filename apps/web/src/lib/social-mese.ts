/**
 * La scheda «Social» del cliente (decisione 566): a che punto è il mese, cosa tocca fare e a chi. Logica senza React; gli
 * stati li calcola `socialMonth`, i permessi li ricontrolla il server.
 */
import {
  type ClientAccount,
  DEFAULT_TIME_ZONE,
  itemInstant,
  type SocialItemState,
  type SocialMonth,
  type SocialMonthItem,
  type SocialPostMedia,
  socialChannelNames,
  socialFormatName,
} from '@hq/core/browser';
import type { SocialMonthsView } from '../data/types.ts';
import { monthChoices, monthName } from './launch.ts';
import { linkedSocial } from './social-accounts.ts';

export type Tone = 'signal' | 'info' | 'ok' | 'bad' | 'quiet';
export const TONE_COLOR: Record<Tone, string | undefined> = {
  signal: 'var(--color-signal)',
  info: 'var(--color-info)',
  ok: 'var(--color-ok)',
  bad: 'var(--color-bad)',
  quiet: undefined,
};

const STATE: Record<SocialItemState, { label: string; tone: Tone }> = {
  planned: { label: 'Nel piano', tone: 'quiet' },
  making: { label: 'In preparazione', tone: 'info' },
  missing: { label: 'Da far preparare', tone: 'signal' },
  media_ok: { label: 'File da approvare', tone: 'signal' },
  rendering: { label: 'File in arrivo', tone: 'info' },
  media_failed: { label: 'File non riusciti', tone: 'bad' },
  media_check: { label: 'File da controllare', tone: 'signal' },
  files_ready: { label: 'File pronti', tone: 'signal' },
  post_ok: { label: 'Da approvare', tone: 'signal' },
  late: { label: 'Data passata', tone: 'signal' },
  by_hand: { label: 'Da pubblicare a mano', tone: 'signal' },
  scheduling: { label: 'Si sta programmando', tone: 'info' },
  post_failed: { label: 'Non programmato', tone: 'bad' },
  check: { label: 'Da controllare', tone: 'signal' },
  refused: { label: 'Rifiutato', tone: 'quiet' },
  scheduled: { label: 'Programmato', tone: 'ok' },
  due: { label: 'In uscita', tone: 'info' },
  unchecked: { label: 'Da verificare', tone: 'signal' },
  published: { label: 'Pubblicato', tone: 'ok' },
  not_published: { label: 'Non uscito', tone: 'bad' },
};
export const stateText = (s: SocialItemState) => STATE[s];

/** «Reel su Facebook e Instagram». */
export const itemKind = (i: Pick<SocialMonthItem, 'format' | 'channels'>): string =>
  `${socialFormatName(i.format)} su ${socialChannelNames(i.channels)}`;

/** I nomi degli account con cui esce: quelli scritti nei post o, finché non ci sono, quelli collegati adesso. */
export function accountNames(i: SocialMonthItem, accounts: readonly ClientAccount[]): string[] {
  const posts = i.posts.filter((p) => p.state !== 'refused');
  if (posts.length > 0) return posts.flatMap((p) => p.accounts);
  const linked = linkedSocial(accounts);
  return i.channels.flatMap((c) => linked[c]?.name ?? []);
}

// ------------------------------------------------------------ i quattro passi
export interface MonthStep {
  label: string;
  state: 'fatto' | 'adesso' | 'dopo';
}
const STEPS = ['Piano', 'Risposta del cliente', 'Immagini e reel', 'Post'] as const;
const AT: Record<SocialMonth['step'], number> = {
  write: 0,
  approve_plan: 0,
  client: 1,
  produce: 2,
  publish: 3,
  done: STEPS.length,
  cancelled: -1,
};
export function stepsOf(step: SocialMonth['step']): MonthStep[] {
  const at = AT[step];
  return STEPS.map((label, i) => ({ label, state: i < at ? 'fatto' : i === at ? 'adesso' : 'dopo' }));
}

// ------------------------------------------------------------ cosa tocca fare
export type TodoAct =
  /** `turnOn`: spenti, si accendono con lo stesso pulsante. */
  | { type: 'write'; turnOn: readonly Mate[] }
  | { type: 'approve_plan'; draftId: string }
  | { type: 'client' }
  | { type: 'resume'; turnOn: readonly Mate[] }
  | { type: 'approve_posts'; draftIds: string[] }
  /** Un tocco solo: sono usciti tutti. Se uno manca si apre l'uscita. */
  | { type: 'confirm_out'; draftIds: string[] }
  /** Si apre in Approvazioni: lì ci sono prezzo, prompt e «Riprova». */
  | { type: 'drafts'; label: string; draftIds: string[] }
  /** Si apre l'uscita. */
  | { type: 'item'; label: string; ref: string };

export interface Todo {
  key: string;
  text: string;
  detail?: string;
  tone: Tone;
  act: TodoAct | null;
}

const some = (n: number, one: string, many: string) => (n === 1 ? one : many.replace('#', String(n)));
const uniq = (ids: (string | null)[]) => [...new Set(ids.filter((x) => x !== null))];

/** Chi prepara il mese: Sole scrive piano, immagini e testi, Pia i reel. */
export interface Mate {
  slug: string;
  name: string;
}
const SOLE: Mate = { slug: 'wanda-maximoff', name: 'Sole' };
const PIA: Mate = { slug: 'kara-danvers', name: 'Pia' };
/** Quali di loro sono spenti per questo cliente. */
export const matesOff = (agents: readonly { entry: { slug: string }; enabled: boolean }[]): Mate[] =>
  [SOLE, PIA].filter((m) => agents.some((a) => a.entry.slug === m.slug && !a.enabled));

type Can = Pick<SocialMonthsView, 'canLead' | 'canPublish' | 'canPrepare'> & {
  /** Spenti per questo cliente: finché non si accendono non parte niente. */
  off?: readonly Mate[];
  /** Può accenderli chi guarda. */
  canTurnOn?: boolean;
  /** C'è un computer HQ acceso: se no, ciò che è in coda aspetta. */
  computerOn?: boolean;
};

const names = (m: readonly Mate[]) => m.map((x) => x.name).join(' e ');
/** Chi serve ed è spento: lo si accende dallo stesso pulsante, oppure si legge chi può farlo. */
function asleep(can: Can, needed: readonly Mate[]) {
  const off = needed.filter((m) => can.off?.some((x) => x.slug === m.slug));
  if (off.length === 0) return null;
  const what = `${names(off)} ${off.length > 1 ? 'sono spente' : 'è spenta'} per questo cliente`;
  return {
    off,
    detail: can.canTurnOn
      ? `${what}.`
      : `${what}: ${off.length > 1 ? 'le' : 'la'} accende il Capo, o il Manager che lo segue.`,
  };
}
/** «Accendi Pia e riprendi». */
export const turnOnLabel = (off: readonly Mate[], then: string): string =>
  off.length > 0 ? `Accendi ${names(off)} e ${then}` : `${then.charAt(0).toUpperCase()}${then.slice(1)}`;

/** Prima ciò che aspetta chi guarda, poi ciò che aspetta altri, poi ciò che va avanti da solo. */
export function todosOf(m: SocialMonth, can: Can): Todo[] {
  switch (m.step) {
    case 'cancelled':
      return [{ key: 'cancelled', text: 'Questo mese è stato annullato.', tone: 'quiet', act: null }];
    case 'write':
      return [writeTodo(m, can)];
    case 'approve_plan':
      return [
        can.canLead && m.planDraftId
          ? {
              key: 'approve_plan',
              text: 'Il piano è pronto: leggi le uscite e approvalo.',
              detail: 'Con il tuo ok non esce ancora niente: il passo dopo è mostrarlo al cliente.',
              tone: 'signal',
              act: { type: 'approve_plan', draftId: m.planDraftId },
            }
          : {
              key: 'approve_plan',
              text: 'Il piano è pronto.',
              detail: 'Lo approva il Capo, o il Manager che segue questo cliente.',
              tone: 'info',
              act: null,
            },
      ];
    case 'client':
      return [
        can.canLead
          ? {
              key: 'client',
              text: 'Mostra il piano al cliente, poi segna cosa risponde.',
              detail:
                'Con il suo sì partono da soli immagini e reel. Se vuole cambiare qualcosa, Sole riscrive il piano.',
              tone: 'signal',
              act: { type: 'client' },
            }
          : {
              key: 'client',
              text: 'Il piano è dal cliente.',
              detail: 'La sua risposta la segna il Capo, o il Manager che lo segue.',
              tone: 'info',
              act: null,
            },
      ];
    default:
      return workTodos(m, can);
  }
}

function writeTodo(m: SocialMonth, can: Can): Todo {
  const again = m.clientNotes !== null;
  if (m.waiting)
    return {
      key: 'write',
      text: again ? 'La riscrittura del piano è in coda.' : 'Il piano è in coda.',
      detail:
        can.computerOn === false
          ? 'Il computer HQ è spento: appena si accende, Sole comincia.'
          : 'Sole comincia appena si libera.',
      tone: 'info',
      act: null,
    };
  if (m.writing)
    return {
      key: 'write',
      text: again ? 'Sole riscrive il piano con le modifiche del cliente.' : 'Sole sta scrivendo il piano.',
      detail: 'Appena è pronto lo trovi qui da approvare.',
      tone: 'info',
      act: null,
    };
  const sleeping = asleep(can, [SOLE]);
  const able = can.canPrepare && (!sleeping || can.canTurnOn === true);
  return {
    key: 'write',
    text: again ? 'Il piano va riscritto con le modifiche del cliente.' : 'Il piano non è ancora scritto.',
    ...(sleeping ? { detail: sleeping.detail } : {}),
    tone: able ? 'signal' : 'quiet',
    act: able ? { type: 'write', turnOn: sleeping?.off ?? [] } : null,
  };
}

function workTodos(m: SocialMonth, can: Can): Todo[] {
  const items = (...s: SocialItemState[]) => m.items.filter((i) => s.includes(i.state));
  const posts = (s: SocialItemState) => m.items.flatMap((i) => i.posts).filter((p) => p.state === s);
  const mine: Todo[] = [];
  const others: Todo[] = [];
  const add = (allowed: boolean, todo: Todo, who = 'Ci pensa il Capo.') => {
    if (allowed) mine.push(todo);
    else others.push({ key: todo.key, text: todo.text, detail: who, tone: 'info', act: null });
  };
  const drafts = (label: string, ids: (string | null)[]): TodoAct => ({
    type: 'drafts',
    label,
    draftIds: uniq(ids),
  });

  const check = posts('check');
  if (check.length)
    add(can.canPublish, {
      key: 'check',
      text: some(
        check.length,
        'Un post potrebbe essere già programmato.',
        '# post potrebbero essere già programmati.',
      ),
      detail: 'Controlla in GoHighLevel prima di rifarli, per non farli uscire due volte.',
      tone: 'signal',
      act: drafts(
        'Di’ com’è andata',
        check.map((p) => p.draftId),
      ),
    });
  const doubt = items('media_check');
  if (doubt.length)
    add(can.canPublish, {
      key: 'media_check',
      text: `Non si sa se i file di ${some(doubt.length, 'un’uscita', '# uscite')} sono stati generati.`,
      detail: 'Controlla su MuAPI prima di rifarli, per non pagarli due volte.',
      tone: 'signal',
      act: drafts(
        'Di’ com’è andata',
        doubt.map((i) => i.mediaDraftId),
      ),
    });
  const out = items('not_published');
  if (out[0])
    add(can.canPublish, {
      key: 'not_published',
      text: some(out.length, 'Un post non è uscito.', '# post non sono usciti.'),
      detail: 'Dentro leggi perché, e puoi scegliere una data nuova.',
      tone: 'bad',
      act: { type: 'item', label: 'Vedi perché', ref: out[0].ref },
    });
  const unseen = posts('unchecked');
  if (unseen.length)
    add(
      can.canLead,
      {
        key: 'unchecked',
        text: some(unseen.length, 'Un post è uscito?', '# post sono usciti?'),
        detail:
          'HQ non ha potuto controllare. Guarda sulla pagina del cliente; se uno manca, aprilo qui sotto e segnalo.',
        tone: 'signal',
        act: { type: 'confirm_out', draftIds: unseen.map((p) => p.draftId) },
      },
      'Lo segna chi segue questo cliente.',
    );
  const failed = posts('post_failed');
  if (failed.length)
    add(can.canPublish, {
      key: 'post_failed',
      text: some(failed.length, 'Un post non si è programmato.', '# post non si sono programmati.'),
      tone: 'bad',
      act: drafts(
        'Riprova',
        failed.map((p) => p.draftId),
      ),
    });
  const files = items('media_failed');
  if (files.length)
    add(can.canPublish, {
      key: 'media_failed',
      text: some(
        files.length,
        'I file di un’uscita non sono riusciti.',
        'I file di # uscite non sono riusciti.',
      ),
      detail: 'Si possono rifare, oppure scegli tu un file dalla cartella del cliente.',
      tone: 'bad',
      act: drafts(
        'Riprova',
        files.map((i) => i.mediaDraftId),
      ),
    });
  const late = items('late');
  if (late[0])
    add(can.canPublish, {
      key: 'late',
      text: some(late.length, 'Un’uscita ha la data già passata.', '# uscite hanno la data già passata.'),
      detail: 'Scegli un giorno nuovo, poi si approva.',
      tone: 'signal',
      act: { type: 'item', label: 'Scegli la data', ref: late[0].ref },
    });
  const ready = posts('post_ok');
  if (ready.length) {
    const hand = ready.filter((p) => !p.automatic).length;
    add(can.canPublish, {
      key: 'post_ok',
      text: some(ready.length, 'Un post è pronto da approvare.', '# post sono pronti da approvare.'),
      detail:
        hand === 0
          ? 'Con il tuo ok si programmano da soli, ognuno al suo giorno.'
          : hand === ready.length
            ? 'Mancano gli account social: dopo l’ok vanno pubblicati a mano.'
            : `Dopo l’ok si programmano da soli; ${some(hand, 'uno va pubblicato', '# vanno pubblicati')} a mano.`,
      tone: 'signal',
      act: { type: 'approve_posts', draftIds: ready.map((p) => p.draftId) },
    });
  }
  const media = items('media_ok');
  if (media.length) {
    const reel = media.filter((i) => i.format === 'reel').length;
    const what = reel === 0 ? 'Le immagini' : reel === media.length ? 'I reel' : 'Immagini e reel';
    add(can.canPublish, {
      key: 'media_ok',
      text: `${what} di ${some(media.length, 'un’uscita', '# uscite')} aspettano l’ok.`,
      detail: 'Prima di approvare vedi quanto costano.',
      tone: 'signal',
      act: drafts(
        'Guarda e approva',
        media.map((i) => i.mediaDraftId),
      ),
    });
  }
  const hand = items('by_hand');
  if (hand[0])
    add(can.canPublish, {
      key: 'by_hand',
      text: some(hand.length, 'Un post va pubblicato a mano.', '# post vanno pubblicati a mano.'),
      detail: 'Dentro ci sono testo, file e passi.',
      tone: 'signal',
      act: { type: 'item', label: 'Apri', ref: hand[0].ref },
    });
  const stuck = items('missing', 'files_ready');
  const missing = items('missing');
  const sleeping = asleep(can, [
    ...(missing.some((i) => i.format !== 'reel') ? [SOLE] : []),
    ...(missing.some((i) => i.format === 'reel') ? [PIA] : []),
  ]);
  // chi non può accenderli riprende il resto, se c'è
  const blocked =
    sleeping !== null &&
    !can.canTurnOn &&
    !m.canRelink &&
    stuck.every((i) => i.state === 'missing' && sleeping.off.includes(i.format === 'reel' ? PIA : SOLE));
  if (stuck.length || (m.canRelink && can.canPublish))
    add(
      can.canPrepare && !blocked,
      {
        key: 'resume',
        text: stuck.length
          ? some(stuck.length, 'Un’uscita è ferma.', '# uscite sono ferme.')
          : some(
              m.canRelink,
              'Ora un post si può programmare da solo.',
              'Ora # post si possono programmare da soli.',
            ),
        detail:
          sleeping?.detail ??
          (stuck.length
            ? 'Con «Riprendi» riparte chi deve prepararle.'
            : 'Gli account social sono arrivati dopo: con «Riprendi» i post li usano.'),
        tone: 'signal',
        act: { type: 'resume', turnOn: can.canTurnOn ? (sleeping?.off ?? []) : [] },
      },
      blocked ? sleeping.detail : 'Le fa ripartire chi segue questo cliente.',
    );

  const auto: Todo[] = [];
  const doing = (key: string, n: number, one: string, many: string) => {
    if (n) auto.push({ key, text: some(n, one, many), tone: 'info', act: null });
  };
  const making = items('making');
  const reels = making.filter((i) => i.format === 'reel').length;
  const who = reels === 0 ? 'Sole prepara' : reels === making.length ? 'Pia prepara' : 'Sole e Pia preparano';
  doing('making', making.length, `${who} un’uscita.`, `${who} # uscite.`);
  doing(
    'rendering',
    items('rendering').length,
    'Il computer prepara i file di un’uscita.',
    'Il computer prepara i file di # uscite.',
  );
  doing(
    'scheduling',
    posts('scheduling').length,
    'Il computer sta programmando un post.',
    'Il computer sta programmando # post.',
  );
  const all = [...mine, ...others, ...auto];
  if (all.length > 0) return all;
  const next = items('scheduled')[0];
  const last = items('due')[0];
  const outside = items('published');
  return [
    {
      key: 'done',
      text: next
        ? 'È tutto programmato: i post escono da soli.'
        : last
          ? 'Gli ultimi post stanno uscendo: HQ controlla da solo che ci siano.'
          : outside.length > 0
            ? 'I post di questo mese sono usciti.'
            : 'Per questo mese non resta niente da fare.',
      tone: 'ok',
      act: null,
    },
  ];
}

/** Quante uscite ci sono e a che punto sono, in una riga. */
export function monthLine(m: SocialMonth): string {
  const n = m.items.length;
  if (n === 0) return '';
  const count = (...s: SocialItemState[]) => m.items.filter((i) => s.includes(i.state)).length;
  const parts = [
    some(count('published'), 'una pubblicata', '# pubblicate'),
    some(count('scheduled', 'due', 'unchecked'), 'una programmata', '# programmate'),
    some(count('not_published'), 'una non uscita', '# non uscite'),
  ].filter((t) => !t.startsWith('0 '));
  return [some(n, 'Un’uscita', '# uscite'), ...parts].join(', ');
}

// ------------------------------------------------------------ cambiare un'uscita
const CLOSED: readonly SocialItemState[] = ['scheduled', 'due', 'unchecked', 'published'];

/** Data e file di un'uscita si possono cambiare adesso, da chi guarda. */
export function canChange(i: SocialMonthItem, m: SocialMonth, can: Can): boolean {
  if (!m.planId || (m.step !== 'produce' && m.step !== 'publish' && m.step !== 'done')) return false;
  if (!can.canLead) return false;
  const live = i.posts.filter((p) => p.state !== 'refused');
  if (live.length === 0) return true;
  return (
    can.canPublish &&
    !live.some((p) => p.state === 'check' || p.state === 'scheduling') &&
    live.some((p) => !CLOSED.includes(p.state))
  );
}

/** I post di cui chi guarda può dire se sono usciti. */
export const askableOut = (i: SocialMonthItem, can: Pick<Can, 'canLead'>) =>
  can.canLead ? i.posts.filter((p) => ['due', 'unchecked', 'not_published'].includes(p.state)) : [];

/** Quanti file accetta un'uscita: un carosello da 2 a 10, il resto uno. */
export const filesOf = (i: Pick<SocialMonthItem, 'format'>): { min: number; max: number } =>
  i.format === 'carousel' ? { min: 2, max: 10 } : { min: 1, max: 1 };

/** I file adatti al formato: un reel vuole un video, post e carosello immagini, una storia tutti e due. */
export const suits = (i: Pick<SocialMonthItem, 'format'>, f: Pick<SocialPostMedia, 'tipo'>): boolean =>
  i.format === 'story' || f.tipo.startsWith(i.format === 'reel' ? 'video/' : 'image/');

/** Giorno e ora locali di un istante, per i campi del modulo. */
export function localParts(iso: string, timeZone = DEFAULT_TIME_ZONE): { day: string; time: string } {
  const p = new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(iso));
  const [day = '', time = ''] = p.split(' ');
  return { day, time };
}
/** L'istante di un giorno e un'ora scritti da una persona; null se non sono validi. */
export function instantOf(day: string, time: string, timeZone = DEFAULT_TIME_ZONE): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(time)) return null;
  if (Number.isNaN(Date.parse(`${day}T${time}:00Z`))) return null;
  return itemInstant({ date: day, time }, timeZone);
}

/** Il nome di un file come lo legge una persona: i file di HQ senza data, agente e codici, quelli del cliente com'è. */
export function fileName(name: string): string {
  const own = /^\d{4}-\d{2}-\d{2}_[a-z0-9-]+_(.+?)(?: [0-9a-f]{6})?\.[a-z0-9]+$/i.exec(name);
  return own?.[1] ?? name;
}

// ------------------------------------------------------------ mesi
/** I mesi per cui si può ancora chiedere un piano, e quello da proporre. */
export function freeMonths(
  months: readonly SocialMonth[],
  now: Date,
): { months: string[]; suggested: string } {
  const taken = new Set(months.map((m) => m.period));
  const c = monthChoices(now, 4);
  const free = c.months.filter((p) => !taken.has(p));
  // il mese in corso sta per finire: si propone il prossimo libero, e quello di adesso solo se non resta altro
  return { months: free, suggested: free.find((p) => p >= c.suggested) ?? free[0] ?? c.suggested };
}

/** Il mese che si apre: quello chiesto, se c'è; se no il primo in cui tocca a chi guarda, poi il più vicino. */
export function openMonth(v: SocialMonthsView, asked: string | null, now: Date): SocialMonth | null {
  const wanted = v.months.find((m) => m.period === asked);
  if (wanted) return wanted;
  const current = localParts(now.toISOString()).day.slice(0, 7);
  const ahead = v.months.filter((m) => m.period >= current);
  return ahead.find((m) => todosOf(m, v).some((t) => t.act !== null)) ?? ahead[0] ?? v.months.at(-1) ?? null;
}

export { monthName };

/** Com'è andata approvando uno o più post, con il primo motivo di quelli che non passano. */
export function approvedPostsText(ok: number, failed: readonly string[]): { ok: boolean; message: string } {
  const done = ok === 0 ? '' : some(ok, 'Post approvato.', '# post approvati.');
  if (failed.length === 0) return { ok: true, message: done };
  const no = some(failed.length, 'Uno non è passato', '# non sono passati');
  return { ok: false, message: `${done ? `${done} ` : ''}${no}: ${failed[0]}` };
}
