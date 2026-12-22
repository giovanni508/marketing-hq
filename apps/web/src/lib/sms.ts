import { type Draft, smsSendsOf } from '@hq/core/browser';
import type { SeenMessageCost } from '../data/types.ts';

/** SMS che una bozza invierà dopo l'ok (decisione 534): lo stesso conto che fa il Runner; null se non ne invia. */
export function draftSms(draft: Pick<Draft, 'payload'>): { segments: number } | null {
  const mcp = (draft.payload as { mcp?: unknown } | null)?.mcp;
  const calls = (Array.isArray(mcp) ? mcp : [mcp]).filter((c) => !!c && typeof c === 'object');
  return smsSendsOf(calls.map((c) => ({ input: c as Record<string, never> })));
}

/** Il costo di un invio come lo legge chi approva: «2 segmenti, stima 0,15 € (da verificare)». */
export function smsCostText(cost: SeenMessageCost): string {
  const price =
    cost.eur == null
      ? 'prezzo non a listino'
      : `stima ${cost.eur.toLocaleString('it-IT', { maximumFractionDigits: 4 })} €${cost.unverified ? ' (da verificare)' : ''}`;
  return `${cost.segments} ${cost.segments === 1 ? 'segmento' : 'segmenti'}, ${price}`;
}

/** Ciò che la persona ha visto copre la spesa di adesso? Un prezzo comparso o sparito nel frattempo va rivisto. */
export function smsCostCovered(now: SeenMessageCost, seen: SeenMessageCost | undefined): boolean {
  if (!seen || seen.segments < now.segments) return false;
  return now.eur === null || seen.eur === null ? now.eur === seen.eur : seen.eur >= now.eur;
}
