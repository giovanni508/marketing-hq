/** Il foglio «Lancia» della pagina dell'agente (decisione 541): quale lavoro, per quale mese. Senza React. */
import { defaultSocialPeriod, draftSources, nextMonth, romeMonth } from '@hq/core/browser';
import { automationsOf } from '../data/agent-manifests.ts';
import type { AutomationRow, StartingDraft } from '../data/types.ts';
import { heroOf } from './lavori-automatici.ts';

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

/** La scelta «Nessuna» tra le bozze di partenza: chi lancia spiega tutto da sé. */
export const NO_DRAFT = 'nessuna';

type Starts = AutomationRow['automation'];

/** Ciò che segue un ok non ha senso senza la sua bozza; gli altri possono partire anche da due righe di chi lancia. */
export const canStartEmpty = (a: Pick<Starts, 'trigger'>): boolean => a.trigger.type !== 'after_approval';

const dayFmt = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', timeZone: 'Europe/Rome' });

/** «Pacchetto Trimestrale (Kai, 21 dicembre)». */
export function startingDraftText(d: StartingDraft): string {
  const who = heroOf(d.agentSlug);
  return `${d.title} (${d.decidedAt ? `${who}, ${dayFmt.format(new Date(d.decidedAt))}` : who})`;
}

/** Per questo cliente non c'è ancora niente di approvato da cui partire: si dice che cosa serve e di chi. */
export function nothingToStartText(a: Starts): string {
  const names = draftSources(a).flatMap((s) => {
    const name = s.agentSlug
      ? automationsOf(s.agentSlug).find((x) => x.id === `${s.agentSlug}.${s.actionId}`)?.name
      : null;
    return name ? [`«${name}» di ${heroOf(s.agentSlug as string)}`] : [];
  });
  const from = names.length ? ` Di solito parte da ${names.join(' o ')}.` : '';
  return `Per questo cliente non c’è ancora una consegna approvata da cui partire.${from}`;
}

const monthFmt = new Intl.DateTimeFormat('it-IT', { month: 'long', year: 'numeric', timeZone: 'UTC' });
export const monthName = (month: string): string => monthFmt.format(new Date(`${month}-01T00:00:00Z`));

/** Dal mese in corso in avanti; `suggested` è quello che il sistema sceglierebbe da solo. */
export function monthChoices(now: Date, n = 6): { months: string[]; suggested: string } {
  const months = [romeMonth(now)];
  while (months.length < n) months.push(nextMonth(months[months.length - 1] as string));
  return { months, suggested: defaultSocialPeriod(now) };
}
