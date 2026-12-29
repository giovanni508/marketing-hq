import type { SocialItemState, SocialMonth, SocialMonthItem } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import type { SocialMonthsView } from '../data/types.ts';
import {
  dayLabel,
  dayTone,
  entriesOf,
  firstTodo,
  periodRange,
  splitByTime,
  startPeriod,
  waitingElsewhere,
  weeksOf,
} from './piano-cliente.ts';

const CAPO = { canLead: true, canPublish: true, canPrepare: true };
const VIEWER = { canLead: false, canPublish: false, canPrepare: false };
const NOW = new Date('2026-12-18T11:00:00Z');

const item = (ref: string, at: string, state: SocialItemState): SocialMonthItem => ({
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
  posts:
    state === 'post_ok' || state === 'scheduled' || state === 'published'
      ? [
          {
            draftId: `d-${ref}`,
            channels: ['instagram'],
            accounts: [],
            automatic: true,
            state,
            note: null,
            url: null,
            missed: [],
          },
        ]
      : [],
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
  planDraftId: null,
  writing: false,
  waiting: false,
  items,
  canRelink: 0,
  ...over,
});
const view = (months: SocialMonth[], next: SocialMonthsView['next'] = null) => ({
  months,
  accounts: [],
  next,
  computerOn: true,
  ...CAPO,
});

describe('le uscite nel calendario', () => {
  it('stanno nel giorno di Roma in cui escono, in ordine, anche se vengono da piani diversi', () => {
    const e = entriesOf([
      month('2027-01', 'publish', [item('b', '2027-01-05T17:00:00.000Z', 'scheduled')]),
      // a mezzanotte e mezza di Roma è già il primo gennaio
      month('2026-12', 'publish', [item('a', '2026-12-31T23:30:00.000Z', 'scheduled')]),
    ]);
    expect(e.map((x) => [x.item.ref, x.day, x.time])).toEqual([
      ['a', '2027-01-01', '00:30'],
      ['b', '2027-01-05', '18:00'],
    ]);
  });

  it('quelle di un mese annullato non si mostrano', () => {
    expect(
      entriesOf([month('2027-01', 'cancelled', [item('a', '2027-01-05T17:00:00.000Z', 'planned')])]),
    ).toEqual([]);
  });

  it('il mese comincia di lunedì e ha tutti i giorni, anche febbraio bisestile', () => {
    for (const [period, first, days] of [
      ['2026-12', 1, 31],
      ['2027-02', 0, 28],
      ['2028-02', 1, 29],
      ['2027-08', 6, 31],
    ] as const) {
      const w = weeksOf(period, [], '2026-12-18');
      expect(w.every((x) => x.length === 7)).toBe(true);
      expect(w[0]?.findIndex((d) => d !== null)).toBe(first);
      expect(w.flat().filter((d) => d !== null)).toHaveLength(days);
    }
  });

  it('oggi è uno solo, i giorni prima sono passati, e ogni uscita è al suo posto', () => {
    const e = entriesOf([month('2026-12', 'publish', [item('a', '2026-12-21T17:30:00.000Z', 'post_ok')])]);
    const days = weeksOf('2026-12', e, '2026-12-18')
      .flat()
      .filter((d) => d !== null);
    expect(days.filter((d) => d.today).map((d) => d.n)).toEqual([18]);
    expect(days.filter((d) => d.past)).toHaveLength(17);
    const day = days.find((d) => d.entries.length > 0);
    expect(day && dayLabel(day)).toBe('lunedì 21 dicembre, un’uscita: Reel alle 18:30, da approvare');
  });

  it('il colore di un giorno è quello di ciò che chiede più attenzione', () => {
    const tone = (...s: SocialItemState[]) => dayTone(s.map((state) => ({ item: { state } })));
    expect(tone('scheduled', 'post_ok')).toBe('signal');
    expect(tone('post_ok', 'not_published')).toBe('bad');
    expect(tone('scheduled', 'making')).toBe('info');
    expect(tone('published')).toBe('ok');
    expect(tone('planned')).toBe('quiet');
  });

  it('ciò che è passato sta a parte, dal più recente; oggi è ancora da vedere', () => {
    const e = entriesOf([
      month('2026-12', 'publish', [
        item('a', '2026-12-02T17:30:00.000Z', 'published'),
        item('b', '2026-12-10T17:30:00.000Z', 'published'),
        item('c', '2026-12-18T07:30:00.000Z', 'published'),
        item('d', '2026-12-21T17:30:00.000Z', 'scheduled'),
      ]),
    ]);
    const { next, past } = splitByTime(e, '2026-12-18');
    expect(next.map((x) => x.item.ref)).toEqual(['c', 'd']);
    expect(past.map((x) => x.item.ref)).toEqual(['b', 'a']);
  });
});

describe('quale mese si vede', () => {
  const dec = month('2026-12', 'done', [item('a', '2026-12-10T17:30:00.000Z', 'published')]);
  const jan = month('2027-01', 'client', [item('b', '2027-01-05T17:00:00.000Z', 'planned')], {
    status: 'client_review',
  });

  it('quello della prossima uscita; senza uscite davanti, quello in cui c’è da fare; se no questo mese', () => {
    expect(startPeriod(view([dec, jan]), entriesOf([dec, jan]), NOW)).toBe('2027-01');
    const write = month('2027-02', 'write', [], { status: 'draft' });
    expect(startPeriod(view([dec, write]), entriesOf([dec, write]), NOW)).toBe('2027-02');
    expect(startPeriod(view([]), [], NOW)).toBe('2026-12');
    // a fine mese, senza niente davanti, si apre su quello che Sole scrive adesso (585)
    const late = new Date('2026-12-29T11:00:00Z');
    const jan2 = { period: '2027-01', state: 'soon' as const, items: 0 };
    expect(startPeriod(view([], jan2), [], late)).toBe('2027-01');
    expect(startPeriod(view([dec], jan2), entriesOf([dec]), late)).toBe('2027-01');
    // ma se in un altro mese tocca a chi guarda, si apre lì
    expect(startPeriod(view([write], jan2), [], late)).toBe('2027-02');
  });

  it('le frecce vanno dal primo mese a quello dopo l’ultimo, dove si può cominciare un piano', () => {
    expect(periodRange([dec, jan], entriesOf([dec, jan]), NOW)).toEqual({ from: '2026-12', to: '2027-02' });
    expect(periodRange([], [], NOW)).toEqual({ from: '2026-12', to: '2027-01' });
  });

  it('dice in quali altri mesi tocca a chi guarda, e a chi non può fare niente non lo dice', () => {
    expect(waitingElsewhere([dec, jan], '2026-12', CAPO)).toEqual(['2027-01']);
    expect(waitingElsewhere([dec, jan], '2027-01', CAPO)).toEqual([]);
    expect(waitingElsewhere([dec, jan], '2026-12', VIEWER)).toEqual([]);
    expect(firstTodo(jan, VIEWER)?.act).toBeNull();
  });
});
