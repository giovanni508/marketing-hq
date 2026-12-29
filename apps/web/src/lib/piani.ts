/**
 * La pagina «Piani» (decisione 588): il calendario social di tutti i clienti insieme e, a sinistra, a che punto è
 * ognuno. Logica senza React; le regole di un cliente solo restano in `piano-cliente.ts`.
 */
import { socialFormatName } from '@hq/core/browser';
import type { ClientSocialPlans } from '../data/types.ts';
import {
  dayName,
  entriesOf,
  firstTodo,
  type PlanEntry,
  periodOf,
  periodRange,
  startPeriod,
  waitingElsewhere,
} from './piano-cliente.ts';
import { planLine } from './piano-clienti.ts';
import { linkedSocial } from './social-accounts.ts';
import { type Mate, matesOff, monthName, stateText, type Tone } from './social-mese.ts';

export interface AgendaEntry extends PlanEntry {
  client: ClientSocialPlans['client'];
}

/** Il social di un cliente con chi è spento, come lo vogliono i pulsanti della sua scheda. */
export const canOf = (
  r: ClientSocialPlans,
): ClientSocialPlans['social'] & { off: Mate[]; canTurnOn: boolean } => ({
  ...r.social,
  off: matesOff(
    ['wanda-maximoff', 'kara-danvers'].map((slug) => ({
      entry: { slug },
      enabled: r.agentsOn.includes(slug),
    })),
  ),
  canTurnOn: r.canTurnOn,
});

/** Le uscite di tutti, in ordine di data. */
export const agendaOf = (rows: readonly ClientSocialPlans[]): AgendaEntry[] =>
  rows
    .flatMap((r) =>
      entriesOf(r.social.months).map((e) => ({ ...e, key: `${r.client.id}:${e.key}`, client: r.client })),
    )
    .sort((a, b) => a.item.at.localeCompare(b.item.at) || a.client.name.localeCompare(b.client.name, 'it'));

/** Il mese da aprire: quello della prossima uscita di chiunque; se non ce ne sono, quello che conta adesso. */
export function agendaStart(rows: readonly ClientSocialPlans[], now: Date): string {
  const next = agendaOf(rows).find((e) => e.item.at >= now.toISOString());
  if (next) return next.day.slice(0, 7);
  return rows.map((r) => startPeriod(canOf(r), [], now)).sort()[0] ?? periodOf(now);
}

export const agendaRange = (rows: readonly ClientSocialPlans[], now: Date) =>
  periodRange(
    rows.flatMap((r) => r.social.months),
    agendaOf(rows),
    now,
  );

/** Dove escono i post di un cliente (decisione 589). */
export interface PostAccounts {
  /** Il nome dell'account; null: non è collegato. */
  instagram: string | null;
  facebook: string | null;
  /** C'è un utente a nome di cui programmarli: senza, si pubblica a mano anche con gli account collegati. */
  user: boolean;
  /** Chi guarda può collegare ciò che manca. */
  canConnect: boolean;
}

export function postAccountsOf(r: ClientSocialPlans): PostAccounts {
  const l = linkedSocial(r.social.accounts);
  return {
    instagram: l.instagram ? (l.instagram.name ?? l.instagram.externalId) : null,
    facebook: l.facebook ? (l.facebook.name ?? l.facebook.externalId) : null,
    user: l.user !== undefined,
    canConnect: r.canTurnOn,
  };
}

/** Manca Instagram, e chi guarda può collegarlo. */
export const toConnect = (a: PostAccounts): boolean => a.instagram === null && a.canConnect;

export interface PlanRow {
  id: string;
  name: string;
  accounts: PostAccounts;
  /** Uscite nel mese che si guarda. */
  n: number;
  text: string;
  tone: Tone;
  /** Una seconda riga, se conta anche un altro mese. */
  also: { text: string; tone: Tone } | null;
  /** C'è qualcosa che aspetta chi guarda, in questo mese o in un altro. */
  mine: boolean;
}

const upper = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;

/** Nell'elenco basta il nome della cosa: come si fa si legge scegliendo il cliente. */
const SHORT: Readonly<Record<string, string>> = {
  approve_plan: 'Piano da approvare.',
  client: 'Il cliente deve rispondere.',
};

/** A che punto è un cliente nel mese che si guarda, e se c'è da fare altrove. */
export function rowOf(r: ClientSocialPlans, period: string): PlanRow {
  const can = canOf(r);
  const { months, next } = r.social;
  const month = months.find((m) => m.period === period);
  const n = entriesOf(months).filter((e) => e.day.startsWith(period)).length;
  const others = waitingElsewhere(months, period, can);
  const line = next ? planLine(next, r.canTurnOn) : null;
  const todo = month ? firstTodo(month, can) : null;
  const here = todo
    ? { text: (todo.act && SHORT[todo.key]) || todo.text, tone: todo.tone, act: todo.act !== null }
    : line && next?.period === period
      ? { text: `${upper(line.text)}.`, tone: line.tone, act: line.tone === 'signal' }
      : {
          text: n > 0 ? 'Niente da fare.' : 'Nessuna uscita in questo mese.',
          tone: 'quiet' as Tone,
          act: false,
        };
  const also = others[0]
    ? { text: `Da fare ${here.act ? 'anche ' : ''}per ${monthName(others[0])}`, tone: 'signal' as Tone }
    : line && next && next.period > period && !['done', 'cancelled'].includes(next.state)
      ? { text: `${line.month}: ${line.text}`, tone: line.tone }
      : null;
  return {
    id: r.client.id,
    name: r.client.name,
    accounts: postAccountsOf(r),
    n,
    text: here.text,
    tone: here.tone,
    also,
    mine: here.act || also?.tone === 'signal',
  };
}

/** Prima chi aspetta te, e tra loro chi ha già un piano; poi chi ha uscite nel mese, poi gli altri. Alfabetico. */
export const sortRows = (rows: readonly PlanRow[]): PlanRow[] => {
  const rank = (r: PlanRow) => (r.mine ? 0 : 2) + (r.n > 0 ? 0 : 1);
  return [...rows].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'it'));
};

/** «PP» per Palestra Pilota: nelle caselle strette il nome non ci sta. */
export const initialsOf = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');

/** Un'uscita a voce: «Palestra Pilota, Reel di martedì 5 gennaio alle 18:00, programmato: Lo squat, spiegato bene». */
export const entryLabel = (e: AgendaEntry): string =>
  `${e.client.name}, ${socialFormatName(e.item.format)} di ${dayName(e.day)} alle ${e.time}, ${stateText(e.item.state).label.toLowerCase()}: ${e.item.theme}`;
