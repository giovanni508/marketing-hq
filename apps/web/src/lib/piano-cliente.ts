/**
 * Il piano editoriale a sinistra nella pagina del cliente (decisione 584): il calendario di un mese, le sue uscite in
 * ordine e quale mese aprire. Logica senza React. Un'uscita sta nel giorno in cui esce davvero, anche se il piano era
 * di un altro mese: spostandola, nel calendario si sposta.
 */
import {
  type SocialItemState,
  type SocialMonth,
  type SocialMonthItem,
  socialFormatName,
} from '@hq/core/browser';
import type { SocialMonthsView } from '../data/types.ts';
import { localParts, openMonth, stateText, type Todo, type Tone, todosOf } from './social-mese.ts';

export interface PlanEntry {
  /** Unica tra i mesi: due piani possono chiamare le uscite allo stesso modo. */
  key: string;
  item: SocialMonthItem;
  /** Il piano da cui viene. */
  month: SocialMonth;
  /** Giorno e ora locali. */
  day: string;
  time: string;
}

export interface PlanDay<E extends PlanEntry = PlanEntry> {
  day: string;
  n: number;
  today: boolean;
  past: boolean;
  entries: E[];
}

/** Tutte le uscite, in ordine di data. Quelle di un mese annullato non escono: non si mostrano. */
export function entriesOf(months: readonly SocialMonth[]): PlanEntry[] {
  return months
    .filter((m) => m.step !== 'cancelled')
    .flatMap((month) =>
      month.items.map((item) => ({
        key: `${month.period}:${item.ref}`,
        item,
        month,
        ...localParts(item.at),
      })),
    )
    .sort((a, b) => a.item.at.localeCompare(b.item.at));
}

export const periodOf = (now: Date): string => localParts(now.toISOString()).day.slice(0, 7);

export function shiftPeriod(period: string, by: number): string {
  const [y = 0, m = 1] = period.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

/** Le settimane del mese, da lunedì; `null` = casella vuota prima del primo o dopo l'ultimo. */
export function weeksOf<E extends PlanEntry>(
  period: string,
  entries: readonly E[],
  today: string,
): (PlanDay<E> | null)[][] {
  const first = new Date(`${period}-01T00:00:00Z`);
  const lead = (first.getUTCDay() + 6) % 7;
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const cells: (PlanDay<E> | null)[] = Array.from({ length: lead }, () => null);
  for (let n = 1; n <= last; n++) {
    const day = `${period}-${String(n).padStart(2, '0')}`;
    cells.push({
      day,
      n,
      today: day === today,
      past: day < today,
      entries: entries.filter((e) => e.day === day),
    });
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}

/** Fin dove portano le frecce: dal primo mese con qualcosa a quello dopo l'ultimo, dove si può cominciare un piano. */
export function periodRange(
  months: readonly SocialMonth[],
  entries: readonly PlanEntry[],
  now: Date,
): { from: string; to: string } {
  const all = [
    periodOf(now),
    ...months.map((m) => m.period),
    ...entries.map((e) => e.day.slice(0, 7)),
  ].sort();
  return { from: all[0] as string, to: shiftPeriod(all.at(-1) as string, 1) };
}

/**
 * Il mese che si vede aprendo il cliente: quello della prossima uscita; se non ce ne sono, quello in cui c'è da fare; se
 * no quello che Sole scrive adesso (decisione 585): a fine dicembre un cliente nuovo si apre su gennaio.
 */
export function startPeriod(v: SocialMonthsView, entries: readonly PlanEntry[], now: Date): string {
  const next = entries.find((e) => e.item.at >= now.toISOString());
  if (next) return next.day.slice(0, 7);
  const open = openMonth(v, null, now);
  if (open && firstTodo(open, v)?.act) return open.period;
  return v.next?.period ?? open?.period ?? periodOf(now);
}

/** Ciò che è ancora da vedere, e ciò che è già passato (il più recente per primo). */
export function splitByTime<E extends PlanEntry>(entries: readonly E[], today: string) {
  return {
    next: entries.filter((e) => e.day >= today),
    past: entries.filter((e) => e.day < today).reverse(),
  };
}

/** La prossima cosa da fare per un mese: quella che tocca a chi guarda, se c'è. */
export function firstTodo(m: SocialMonth, can: Parameters<typeof todosOf>[1]): Todo | null {
  const all = todosOf(m, can);
  return all.find((t) => t.act !== null) ?? all[0] ?? null;
}

/** Gli altri mesi in cui tocca a chi guarda: con un piano di febbraio da approvare, gennaio lo dice. */
export function waitingElsewhere(
  months: readonly SocialMonth[],
  shown: string,
  can: Parameters<typeof todosOf>[1],
): string[] {
  return months.filter((m) => m.period !== shown && firstTodo(m, can)?.act).map((m) => m.period);
}

const URGENT: readonly Tone[] = ['bad', 'signal', 'info', 'ok', 'quiet'];
/** Il colore di un giorno: vince ciò che chiede più attenzione. */
export function dayTone(entries: readonly { item: { state: SocialItemState } }[]): Tone {
  const tones = entries.map((e) => stateText(e.item.state).tone);
  return URGENT.find((t) => tones.includes(t)) ?? 'quiet';
}

const fullDay = new Intl.DateTimeFormat('it-IT', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});
/** «martedì 5 gennaio». */
export const dayName = (day: string): string => fullDay.format(new Date(`${day}T00:00:00Z`));

/** Un giorno del calendario a voce: «martedì 5 gennaio, 2 uscite: Reel alle 18:00, Programmato; …». */
export function dayLabel(d: PlanDay): string {
  const what = d.entries.map(
    (e) =>
      `${socialFormatName(e.item.format)} alle ${e.time}, ${stateText(e.item.state).label.toLowerCase()}`,
  );
  return `${dayName(d.day)}, ${d.entries.length === 1 ? 'un’uscita' : `${d.entries.length} uscite`}: ${what.join('; ')}`;
}
