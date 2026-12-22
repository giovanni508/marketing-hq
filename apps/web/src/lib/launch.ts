/** Il foglio «Lancia» della pagina dell'agente (decisione 541): quale lavoro, per quale mese. Senza React. */
import { defaultSocialPeriod, nextMonth, romeMonth } from '@hq/core/browser';
import type { AutomationRow } from '../data/types.ts';

/** Come `AgentLaunchRequest.instructions`. */
export const MAX_INSTRUCTIONS = 4000;

/** L'unico lavoro che chiede per quale mese (decisione 530). */
const MONTHLY = 'wanda-maximoff.piano-editoriale';
export const asksMonth = (automationId: string | null): boolean => automationId === MONTHLY;

type Job = Pick<AutomationRow, 'automation'>;

/** I lavori che si possono lanciare adesso: quelli «in arrivo» no. */
export const launchable = <T extends Job>(rows: readonly T[]): T[] =>
  rows.filter((r) => r.automation.phase1 === 'active');

/** Il lavoro già scelto quando si apre il foglio: il primo a richiesta, o il primo che prepara una bozza. */
export function defaultJob(rows: readonly Job[]): string | null {
  const autos = launchable(rows).map((r) => r.automation);
  return (
    autos.find((a) => a.trigger.type === 'manual')?.id ??
    autos.find((a) => a.level !== 'read')?.id ??
    autos[0]?.id ??
    null
  );
}

const monthFmt = new Intl.DateTimeFormat('it-IT', { month: 'long', year: 'numeric', timeZone: 'UTC' });
export const monthName = (month: string): string => monthFmt.format(new Date(`${month}-01T00:00:00Z`));

/** Dal mese in corso in avanti; `suggested` è quello che il sistema sceglierebbe da solo. */
export function monthChoices(now: Date, n = 6): { months: string[]; suggested: string } {
  const months = [romeMonth(now)];
  while (months.length < n) months.push(nextMonth(months[months.length - 1] as string));
  return { months, suggested: defaultSocialPeriod(now) };
}
