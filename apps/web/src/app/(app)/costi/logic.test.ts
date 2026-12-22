import { describe, expect, it } from 'vitest';
import type { CostView } from '@/data/types';
import { barPct, LEDGER_LIMIT, leftEur, monthEntries, ranking } from './logic';

const view = (p: {
  at?: string;
  eur?: number | null;
  est?: number;
  service?: string;
  client?: string | null;
}): CostView =>
  ({
    entry: {
      id: 'e',
      createdAt: p.at ?? '2026-12-10T10:00:00.000Z',
      costActualEur: p.eur === undefined ? 1 : p.eur,
      costEstimatedEur: p.est ?? 0,
    },
    serviceName: p.service ?? 'MuAPI',
    clientName: p.client === undefined ? 'Palestra' : p.client,
    userName: null,
  }) as unknown as CostView;

const now = new Date('2026-12-22T12:00:00.000Z');

describe('costi', () => {
  it('somma per gruppo, usa la stima se manca l’importo, mette prima chi spende di più', () => {
    const rows = ranking(
      [view({ eur: 1 }), view({ eur: null, est: 4, service: 'Higgsfield' }), view({ eur: 2 })],
      'servizio',
    );
    expect(rows.map((r) => [r.name, r.eur, r.count])).toEqual([
      ['Higgsfield', 4, 1],
      ['MuAPI', 3, 2],
    ]);
    expect(ranking([view({ client: null })], 'cliente')[0]?.name).toBe('Senza cliente');
    expect(ranking([view({})], 'persona')[0]?.name).toBe('Sistema');
  });
  it('il mese è quello di Roma', () => {
    const r = monthEntries(
      [view({ at: '2026-11-30T23:30:00.000Z' }), view({ at: '2026-11-30T22:00:00.000Z' })],
      now,
    );
    expect(r.list).toHaveLength(1);
    expect(r.partial).toBe(false);
  });
  it('registro pieno e tutto del mese: la classifica è parziale', () => {
    const many = Array.from({ length: LEDGER_LIMIT }, () => view({}));
    expect(monthEntries(many, now).partial).toBe(true);
  });
  it('quanto manca al tetto, al centesimo: un millesimo oltre si legge «raggiunto», non «superato»', () => {
    expect(leftEur(50, 23.4)).toBe(26.6);
    expect(leftEur(50, 50.001) === 0).toBe(true);
    expect(leftEur(1200, 1312.4)).toBe(-112.4);
  });
  it('barre in proporzione al più alto, niente barra a zero', () => {
    expect(barPct(5, 10)).toBe(50);
    expect(barPct(0, 10)).toBe(0);
    expect(barPct(0, 0)).toBe(0);
  });
});
