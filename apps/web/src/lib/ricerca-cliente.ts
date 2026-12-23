import {
  type ClientResearch,
  type GhlWork,
  isResearchActive,
  isResearchToReview,
  RESEARCH_FIELD_LABEL,
  RESEARCH_FIELDS,
  type ResearchField,
  type ResearchFinding,
  type ResearchPhase,
  sourceHost,
} from '@hq/core/browser';

/** La ricerca attiva del cliente (decisione 582), dal punto di vista di chi guarda la scheda. */

export const RESEARCH_POLL_MS = 3000;

/** Il segno nell'elenco dei clienti. */
export function researchMark(
  r: Pick<ClientResearch, 'phase' | 'web' | 'webReviewedAt'> | null | undefined,
): 'in_corso' | 'da_confermare' | null {
  if (!r) return null;
  if (isResearchActive(r.phase)) return 'in_corso';
  return isResearchToReview(r) ? 'da_confermare' : null;
}

/** Cosa mostrare in alto nel pannello. `riposo`: niente da fare, si può solo cercare di nuovo. */
export type ResearchStage = 'mai' | 'in_corso' | 'errore' | 'scegli' | 'conferma' | 'niente' | 'riposo';

export function researchStage(r: ClientResearch | null | undefined): ResearchStage {
  if (!r) return 'mai';
  // rileggere GoHighLevel non nasconde i dati del web che aspettano una risposta
  const waiting = r.webReviewedAt === null ? r.web : null;
  if (isResearchActive(r.phase) && r.scope === 'tutto') return 'in_corso';
  if (r.phase === 'errore' && r.scope === 'tutto') return 'errore';
  if (waiting && waiting.companies.length > 0 && waiting.findings.length === 0) return 'scegli';
  if (waiting && waiting.findings.length > 0) return 'conferma';
  if (waiting) return waiting.status === 'error' ? 'errore' : 'niente';
  return r.web ? 'riposo' : 'mai';
}

/** Il pannello sta in cima alla scheda quando c'è qualcosa da guardare adesso. */
export function isResearchUrgent(r: ClientResearch | null | undefined): boolean {
  if (!r) return false;
  return (
    isResearchActive(r.phase) ||
    ['errore', 'scegli', 'conferma', 'niente'].includes(researchStage(r)) ||
    hasLocationToPick(r)
  );
}

/** L'account GoHighLevel da riconoscere si chiede insieme ai dati del web: dopo la risposta non insiste più. */
export const hasLocationToPick = (r: Pick<ClientResearch, 'ghl' | 'webReviewedAt'> | null): boolean =>
  !!r && r.webReviewedAt === null && (r.ghl?.locations.length ?? 0) > 0;

export const RESEARCH_STEPS: ReadonlyArray<{ phase: ResearchPhase; label: string }> = [
  { phase: 'in_coda', label: 'Il tuo computer prende la richiesta' },
  { phase: 'leggo_ghl', label: 'Legge GoHighLevel' },
  { phase: 'cerco_web', label: 'Cerca sul web' },
];

export function researchPhaseText(phase: ResearchPhase, name: string): string {
  if (phase === 'leggo_ghl') return `Guardo in GoHighLevel cosa c'è già per ${name}…`;
  if (phase === 'cerco_web') return `Cerco sul web sito, contatti e social di ${name}…`;
  return 'Aspetto che il tuo computer prenda la richiesta…';
}

export interface FindingGroup {
  field: ResearchField;
  label: string;
  items: ResearchFinding[];
}

export function findingGroups(findings: readonly ResearchFinding[]): FindingGroup[] {
  return RESEARCH_FIELDS.flatMap((field) => {
    const items = findings.filter((f) => f.field === field);
    return items.length ? [{ field, label: RESEARCH_FIELD_LABEL[field], items }] : [];
  });
}

/** Le voci già scelte: tutte tranne quelle poco sicure, che si guardano prima. */
export const defaultPicks = (findings: readonly ResearchFinding[]): Set<string> =>
  new Set(findings.filter((f) => f.confidence !== 'bassa').map((f) => f.id));

/** Una voce cancellata e lasciata vuota vuol dire «non la voglio». */
export function reviewOf(
  findings: readonly ResearchFinding[],
  picks: ReadonlySet<string>,
  edits: Readonly<Record<string, string>>,
): Array<{ id: string; value?: string }> {
  return findings.flatMap((f) => {
    if (!picks.has(f.id)) return [];
    const typed = edits[f.id];
    if (typed === undefined) return [{ id: f.id }];
    const value = typed.replace(/\s+/g, ' ').trim();
    if (!value) return [];
    return value === f.value ? [{ id: f.id }] : [{ id: f.id, value }];
  });
}

/** Il bottone dice sempre cosa succede davvero. */
export function confirmLabel(chosen: number, total: number, edited: boolean): string {
  if (chosen === 0) return 'Niente di giusto, scarta tutto';
  if (chosen === total && !edited) return total === 1 ? 'Sì, è giusto' : 'Sì, è tutto giusto';
  if (chosen === 1) return 'Salva il dato scelto';
  // «gli 8», «gli 11», «gli 18»: i numeri che cominciano per vocale o per s+consonante
  return `Salva ${[8, 11, 18].includes(chosen) ? 'gli' : 'i'} ${chosen} dati scelti`;
}

export function savedText(saved: number, name: string): string {
  if (saved === 0) return 'Dati scartati: non ho salvato niente.';
  return `${saved === 1 ? '1 dato salvato' : `${saved} dati salvati`} per ${name}: gli agenti li usano da subito.`;
}

/** Un indirizzo come lo si legge: senza protocollo e senza barra in fondo. */
export const plainUrl = (v: string): string =>
  /^https?:\/\//i.test(v) ? v.replace(/^https?:\/\/(?:www\.)?/i, '').replace(/\/$/, '') : v;

/** La pagina da cui arriva una voce; null se la voce è già quella pagina. */
export function sourceLabel(f: Pick<ResearchFinding, 'value' | 'source'>): string | null {
  const host = sourceHost(f.source);
  if (!host) return null;
  return sourceHost(f.value) === host ? null : host;
}

/** Persone e trattative, in una riga. */
export function peopleLine(w: Pick<GhlWork, 'contacts' | 'openDeals' | 'wonDeals'>): string | null {
  const n = (x: number) => new Intl.NumberFormat('it-IT', { useGrouping: 'always' }).format(x);
  const parts = [
    w.contacts === null ? null : `${n(w.contacts)} ${w.contacts === 1 ? 'contatto' : 'contatti'}`,
    w.openDeals === null
      ? null
      : `${n(w.openDeals)} ${w.openDeals === 1 ? 'trattativa aperta' : 'trattative aperte'}`,
    w.wonDeals === null ? null : `${n(w.wonDeals)} ${w.wonDeals === 1 ? 'vinta' : 'vinte'}`,
  ].filter((x) => x !== null);
  return parts.length ? parts.join(', ') : null;
}

export function explainResearchError(message: string): string {
  if (/permesso negato|solo il Capo o il Manager|row-level/i.test(message))
    return 'La ricerca la chiede il Capo o il Manager che segue questo cliente.';
  return message ? message.replace(/\.?$/, '.') : 'Non sono riuscito. Riprova.';
}
