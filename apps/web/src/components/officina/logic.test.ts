import { describe, expect, it } from 'vitest';
import type { Bench, OfficinaView, TalkLine } from '../../lib/officina.ts';
import { atWork, doneOf, groupTalk, nextBench, questionsIn, talkOf } from './logic.ts';

const line = (id: string, min: number, over: Partial<TalkLine> = {}): TalkLine => ({
  id,
  at: new Date(Date.UTC(2026, 11, 22, 10, min)).toISOString(),
  runId: 'r1',
  who: { kind: 'agente', slug: 'stephen-strange' },
  to: null,
  text: id,
  tone: 'normale',
  live: false,
  ...over,
});
const bench = (runId: string, draftId?: string) =>
  ({ runId, plan: draftId ? { draftId, position: 1, total: 3, next: null } : null }) as Bench;
const view = (over: Partial<OfficinaView>): OfficinaView => ({
  benches: [],
  waiting: [],
  finished: [],
  talk: [],
  ...over,
});

describe('Officina: cosa si vede', () => {
  it('dice chi lavora con i nomi degli eroi, senza doppioni', () => {
    expect(atWork([])).toBe('In questo momento non lavora nessuno');
    expect(atWork(['stephen-strange', 'stephen-strange'])).toBe('Iris sta lavorando');
    expect(atWork(['stephen-strange', 'tony-stark'])).toBe('Iris e Kai stanno lavorando');
    expect(atWork(['stephen-strange', 'tony-stark', 'nick-fury', 'alfred'])).toBe(
      'Iris, Kai e altri 2 stanno lavorando',
    );
  });

  it('dalla chat tiene solo ciò che riguarda un lavoro o si rivolge a qualcuno', () => {
    const talk = [
      line('e:1', 0),
      line('chat:1', 1, { runId: null, to: null }),
      line('chat:2', 2, { runId: null, to: 'Kai' }),
      line('e:2', 3, { runId: 'r2' }),
    ];
    expect(talkOf(talk, null).map((l) => l.id)).toEqual(['e:1', 'chat:2', 'e:2']);
    expect(talkOf(talk, 'r2').map((l) => l.id)).toEqual(['e:2']);
  });

  it('raggruppa la stessa voce, non due lavori diversi né righe lontane', () => {
    const g = groupTalk([
      line('a', 0),
      line('b', 1),
      line('c', 2, { who: { kind: 'revisore', slug: 'stephen-strange' }, to: 'Iris' }),
      line('d', 3),
      line('e', 9),
      line('f', 10, { runId: 'r2' }),
    ]);
    expect(g.map((x) => x.lines.map((l) => l.id).join(''))).toEqual(['ab', 'c', 'd', 'e', 'f']);
  });

  it('segue il lavoro scelto, poi il testimone dello stesso piano', () => {
    const v = view({ benches: [bench('r1'), bench('r2', 'p1')] });
    expect(nextBench(v, 'r1', null)).toBeNull();
    expect(nextBench(v, null, null)).toBe('r1');
    expect(nextBench(v, 'finita', 'p1')).toBe('r2');
    expect(nextBench(view({}), 'finita', 'p1')).toBeNull();
  });

  it('com’è finito un lavoro: aspetta te, o è già chiuso', () => {
    const base = {
      agentSlug: 'alfred',
      clientId: null,
      clientName: null,
      title: 'T',
      drafts: [],
      sources: [],
    };
    const v = view({
      waiting: [
        {
          ...base,
          id: 'run:a',
          runId: 'a',
          kind: 'approvazione',
          since: null,
          planDraftId: null,
          question: null,
          stepN: null,
        },
      ],
      finished: [{ ...base, runId: 'b', status: 'failed', finishedAt: 'x', summary: null, files: [] }],
    });
    expect(doneOf(v, 'a')?.outcome).toBe('da approvare');
    expect(doneOf(v, 'b')?.outcome).toBe('non riuscito');
    expect(doneOf(v, 'c')).toBeNull();
  });

  it('separa le domande arrivate insieme', () => {
    expect(questionsIn('Quale prezzo? · Quale sede?')).toEqual(['Quale prezzo?', 'Quale sede?']);
    expect(questionsIn('Una sola')).toEqual(['Una sola']);
  });
});
