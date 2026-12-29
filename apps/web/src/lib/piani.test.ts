import type { SocialItemState, SocialMonth, SocialMonthItem } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import type { ClientSocialPlans } from '../data/types.ts';
import {
  agendaOf,
  agendaRange,
  agendaStart,
  canOf,
  entryLabel,
  initialsOf,
  rowOf,
  sortRows,
} from './piani.ts';

const NOW = new Date('2026-12-18T11:00:00Z');

const item = (ref: string, at: string, state: SocialItemState = 'planned'): SocialMonthItem => ({
  ref,
  at,
  channels: ['instagram'],
  format: 'reel',
  theme: `Tema ${ref}`,
  caption: '',
  visualBrief: '',
  fromClient: false,
  state,
  note: null,
  files: [],
  posts: [],
  mediaDraftId: null,
});
const month = (
  period: string,
  step: SocialMonth['step'],
  items: SocialMonthItem[],
  over: Partial<SocialMonth> = {},
): SocialMonth => ({
  planId: `piano-${period}`,
  period,
  status: 'publishing',
  step,
  clientNotes: null,
  planDraftId: step === 'approve_plan' ? `bozza-${period}` : null,
  writing: false,
  waiting: false,
  items,
  canRelink: 0,
  ...over,
});
const client = (
  name: string,
  months: SocialMonth[],
  over: Partial<ClientSocialPlans['social']> = {},
): ClientSocialPlans => ({
  client: { id: name.toLowerCase().replaceAll(' ', '-'), slug: name.toLowerCase(), name, website: null },
  social: {
    months,
    accounts: [],
    next: null,
    computerOn: true,
    canLead: true,
    canPublish: true,
    canPrepare: true,
    ...over,
  },
  agentsOn: ['wanda-maximoff', 'kara-danvers'],
  canTurnOn: true,
});
const GUARDA = { canLead: false, canPublish: false, canPrepare: false };

describe('il calendario di tutti', () => {
  // ogni piano numera le uscite da sé: due clienti hanno tutti e due «item_01» a gennaio
  const zeta = client('Zeta', [month('2027-01', 'done', [item('item_01', '2027-01-05T17:00:00.000Z')])]);
  const alfa = client('Alfa', [
    month('2027-01', 'done', [
      item('item_01', '2027-01-05T17:00:00.000Z'),
      item('item_02', '2027-01-03T17:00:00.000Z'),
    ]),
  ]);

  it('mette le uscite in ordine di data, e alla stessa ora in ordine di cliente', () => {
    expect(agendaOf([zeta, alfa]).map((e) => [e.day, e.client.name, e.item.ref])).toEqual([
      ['2027-01-03', 'Alfa', 'item_02'],
      ['2027-01-05', 'Alfa', 'item_01'],
      ['2027-01-05', 'Zeta', 'item_01'],
    ]);
  });

  it('non confonde le uscite di due clienti con lo stesso nome', () => {
    const keys = agendaOf([zeta, alfa]).map((e) => e.key);
    expect(new Set(keys).size).toBe(3);
  });

  it('un mese annullato non si vede', () => {
    expect(
      agendaOf([client('A', [month('2027-01', 'cancelled', [item('a', '2027-01-05T17:00:00.000Z')])])]),
    ).toEqual([]);
  });

  it('a voce dice di chi è, cosa esce, quando e a che punto è', () => {
    const [e] = agendaOf([zeta]);
    expect(e && entryLabel(e)).toMatch(/^Zeta, Reel di martedì 5 gennaio alle 18:00, .+: Tema item_01$/);
  });
});

describe('il mese da aprire', () => {
  it('è quello della prossima uscita di chiunque', () => {
    const a = client('A', [month('2027-02', 'publish', [item('a', '2027-02-05T17:00:00.000Z')])]);
    const b = client('B', [month('2027-01', 'publish', [item('b', '2027-01-15T17:00:00.000Z')])]);
    expect(agendaStart([a, b], NOW)).toBe('2027-01');
  });

  it('le uscite già passate non contano; senza niente davanti è il mese del prossimo piano', () => {
    const old = client('A', [month('2026-12', 'done', [item('a', '2026-12-05T17:00:00.000Z')])], {
      next: { period: '2027-01', state: 'soon', items: 0 },
    });
    expect(agendaStart([old], NOW)).toBe('2027-01');
    expect(agendaStart([], NOW)).toBe('2026-12');
  });

  it('le frecce arrivano fin dove qualcuno ha un piano', () => {
    const a = client('A', [month('2027-03', 'publish', [item('a', '2027-03-05T17:00:00.000Z')])]);
    const r = agendaRange([a, client('B', [])], NOW);
    expect(r.from <= '2026-12').toBe(true);
    expect(r.to >= '2027-03').toBe(true);
  });
});

describe('a che punto è un cliente nell’elenco', () => {
  const jan = month('2027-01', 'approve_plan', [item('a', '2027-01-05T17:00:00.000Z')]);

  it('un piano da approvare aspetta chi può approvarlo, detto in breve', () => {
    expect(rowOf(client('A', [jan]), '2027-01')).toMatchObject({
      n: 1,
      text: 'Piano da approvare.',
      tone: 'signal',
      also: null,
      mine: true,
    });
    expect(rowOf(client('A', [jan], GUARDA), '2027-01')).toMatchObject({
      text: 'Il piano è pronto.',
      mine: false,
    });
  });

  it('guardando un altro mese dice in quale c’è da fare, e «anche» solo se ce n’è pure qui', () => {
    const feb = month('2027-02', 'approve_plan', [item('b', '2027-02-05T17:00:00.000Z')]);
    expect(rowOf(client('A', [jan]), '2026-12')).toMatchObject({
      n: 0,
      text: 'Nessuna uscita in questo mese.',
      also: { text: 'Da fare per gennaio 2027', tone: 'signal' },
      mine: true,
    });
    expect(rowOf(client('A', [jan, feb]), '2027-01').also?.text).toBe('Da fare anche per febbraio 2027');
  });

  it('senza piano dice perché: chi non si conosce tocca a chi lo segue, gli altri a Sole', () => {
    const next = (state: 'unknown' | 'soon') => ({ next: { period: '2027-01', state, items: 0 } }) as const;
    expect(rowOf(client('A', [], next('unknown')), '2027-01')).toMatchObject({
      text: 'Mancano i dati del cliente.',
      mine: true,
    });
    expect(rowOf(client('A', [], next('soon')), '2027-01')).toMatchObject({
      text: 'Lo scrive Sole da sola.',
      mine: false,
    });
    // da dicembre si legge che il prossimo arriva
    expect(rowOf(client('A', [], next('soon')), '2026-12').also?.text).toContain('lo scrive Sole da sola');
  });

  it('Sole spenta si vede anche qui', () => {
    const off = { ...client('A', [month('2027-01', 'write', [])]), agentsOn: ['kara-danvers'] };
    expect(canOf(off).off.map((m) => m.slug)).toEqual(['wanda-maximoff']);
    expect(canOf(client('A', [])).off).toEqual([]);
  });

  it('in alto chi aspetta te e ha già un piano, poi gli altri che aspettano te, poi chi ha uscite', () => {
    const row = (name: string, mine: boolean, n: number) => ({
      ...rowOf(client(name, []), '2027-01'),
      mine,
      n,
    });
    expect(
      sortRows([
        row('Vuoto', false, 0),
        row('Uscite', false, 3),
        row('Dati mancanti', true, 0),
        row('Zeta da approvare', true, 4),
        row('Alfa da approvare', true, 4),
      ]).map((r) => r.name),
    ).toEqual(['Alfa da approvare', 'Zeta da approvare', 'Dati mancanti', 'Uscite', 'Vuoto']);
  });

  it('le iniziali per le caselle strette', () => {
    expect(['Palestra Demo Pilota', 'Aurora', '  il gelso '].map(initialsOf)).toEqual(['PD', 'A', 'IG']);
  });
});
