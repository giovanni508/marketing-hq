import type { CostView } from '@/data/types';

/** Quante voci del registro arrivano al massimo con `getCosts` (le più recenti). */
export const LEDGER_LIMIT = 200;

export type CostBy = 'servizio' | 'cliente' | 'persona';

const monthFmt = new Intl.DateTimeFormat('en-CA', {
  year: 'numeric',
  month: '2-digit',
  timeZone: 'Europe/Rome',
});

export const entryEur = (v: CostView) => v.entry.costActualEur ?? v.entry.costEstimatedEur;

/**
 * Le voci su cui si fa la classifica: quelle del mese in corso. Se il registro è arrivato pieno ed è tutto di questo
 * mese la somma sarebbe parziale: lo si dice, invece di chiamarla «questo mese».
 */
export function monthEntries(entries: CostView[], now: Date) {
  const month = monthFmt.format(now);
  const list = entries.filter((v) => monthFmt.format(new Date(v.entry.createdAt)) === month);
  const partial = entries.length >= LEDGER_LIMIT && list.length === entries.length;
  return { list, partial };
}

export function ranking(entries: CostView[], by: CostBy) {
  const rows = new Map<string, { name: string; eur: number; count: number }>();
  for (const v of entries) {
    const name =
      by === 'servizio'
        ? v.serviceName
        : by === 'cliente'
          ? (v.clientName ?? 'Senza cliente')
          : (v.userName ?? 'Sistema');
    const row = rows.get(name) ?? { name, eur: 0, count: 0 };
    row.eur += entryEur(v);
    row.count += 1;
    rows.set(name, row);
  }
  return [...rows.values()].sort((a, b) => b.eur - a.eur || b.count - a.count);
}

/** Quanto manca al tetto, al centesimo come si legge (negativo: di quanto lo si è superato). */
export const leftEur = (capEur: number, spentEur: number) => Math.round((capEur - spentEur) * 100) / 100;

/** Larghezza della barra in proporzione al più alto; a zero non c'è barra. */
export function barPct(value: number, max: number) {
  return value > 0 && max > 0 ? Math.min(100, (value / max) * 100) : 0;
}
