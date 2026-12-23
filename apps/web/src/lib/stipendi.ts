import { type MonthSavings, parseEuro, SENIOR_SALARIES, salaryOf } from '@hq/core/browser';

export { parseEuro };

/** Testi e controlli degli stipendi finti e del risparmio (decisione 583). */

const monthFmt = new Intl.DateTimeFormat('it-IT', { month: 'long', timeZone: 'UTC' });
const monthYearFmt = new Intl.DateTimeFormat('it-IT', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const at = (month: string) => new Date(`${month}-15T00:00:00Z`);
/** «dicembre». */
export const monthName = (month: string): string => monthFmt.format(at(month));
/** «dicembre 2026». */
export const monthYear = (month: string): string => monthYearFmt.format(at(month));

export type SalaryDraft = Record<string, string>;

/**
 * Dai campi scritti alle impostazioni: si tengono solo gli stipendi diversi da quelli di partenza, così se un giorno
 * le cifre di partenza cambiano chi non le ha toccate le segue. Campo vuoto = torna a quello di partenza.
 */
export function salariesFrom(
  draft: SalaryDraft,
  saved: Readonly<Record<string, number>>,
): { salaries: Record<string, number>; wrong: string[] } {
  const salaries: Record<string, number> = {};
  const wrong: string[] = [];
  for (const { slug } of SENIOR_SALARIES) {
    const text = draft[slug];
    const n = text === undefined ? salaryOf(slug, saved) : parseEuro(text);
    if (n === undefined) wrong.push(slug);
    else if (n !== null && n !== salaryOf(slug)) salaries[slug] = n;
  }
  return { salaries, wrong };
}

/** Quante persone sono state «sostituite», con il verbo giusto. */
export function peopleText(s: Pick<MonthSavings, 'people' | 'running'>): string {
  const n = s.people.length;
  const until = s.running ? ' fino a oggi' : '';
  return n === 1
    ? `Una persona senior, per lo stesso lavoro, ti sarebbe costata${until}`
    : `${n} persone senior, per lo stesso lavoro, ti sarebbero costate${until}`;
}
