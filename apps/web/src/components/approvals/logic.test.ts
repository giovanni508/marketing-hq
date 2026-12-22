import { describe, expect, it } from 'vitest';
import type { DraftView } from '@/data/types';
import { approveOutcomeText, bulkBlock, confirmApproveText, draftsOf, nextAfter, whatHappens } from './logic';

type Over = Partial<Omit<DraftView, 'draft'>> & { draft?: Record<string, unknown> };
const view = (id: string, over: Over = {}) =>
  ({
    canDecide: true,
    cannotDecideReason: null,
    lockedByOther: false,
    lockedByName: null,
    executionMode: 'none',
    ...over,
    draft: {
      id,
      status: 'pending',
      clientId: 'c1',
      agentSlug: 'clark-kent',
      level: 'action',
      estimatedCostEur: null,
      type: 'risposta',
      payload: { testo: 'ciao' },
      ...over.draft,
    },
  }) as unknown as DraftView;

describe('elenco delle bozze', () => {
  const all = [
    view('a'),
    view('b', { draft: { clientId: 'c2' } }),
    view('c', { draft: { status: 'approved' } }),
    view('d', { draft: { clientId: 'c2', status: 'rejected' } }),
  ];
  it('divide per scheda', () => {
    expect(draftsOf(all, 'attesa', null).list.map((v) => v.draft.id)).toEqual(['a', 'b']);
    expect(draftsOf(all, 'decise', null).list.map((v) => v.draft.id)).toEqual(['c', 'd']);
    expect(draftsOf(all, 'tutte', null).list).toHaveLength(4);
  });
  it('con un cliente scelto mostra le sue e conta quelle degli altri: niente resta nascosto senza dirlo', () => {
    const r = draftsOf(all, 'attesa', 'c1');
    expect(r.list.map((v) => v.draft.id)).toEqual(['a']);
    expect(r.elsewhere).toBe(1);
  });
});

describe('dopo una decisione si passa alla prossima', () => {
  const list = [view('a'), view('b'), view('c')];
  it('quella dopo; dall’ultima si torna alla penultima; da sola non resta niente', () => {
    expect(nextAfter(list, 'a')).toBe('b');
    expect(nextAfter(list, 'c')).toBe('b');
    expect(nextAfter([view('a')], 'a')).toBeNull();
  });
  it('se la bozza non è nell’elenco si riparte dalla prima', () => {
    expect(nextAfter(list, 'x')).toBe('a');
    expect(nextAfter([], 'x')).toBeNull();
  });
});

describe('approvare più bozze insieme', () => {
  it('una risposta normale sì', () => {
    expect(bulkBlock(view('a'))).toBeNull();
  });
  it('mai una spesa, mai un piano, mai ciò che non posso decidere', () => {
    expect(bulkBlock(view('a', { draft: { level: 'spend' } }))).toMatch(/spese/);
    expect(bulkBlock(view('a', { draft: { estimatedCostEur: 3 } }))).toMatch(/spese/);
    expect(
      bulkBlock(
        view('a', {
          draft: {
            agentSlug: 'nick-fury',
            payload: { passi: [{ n: 1, automationId: 'tony-stark.pacchetto-annunci' }] },
          },
        }),
      ),
    ).toMatch(/piani/);
    expect(bulkBlock(view('a', { canDecide: false, cannotDecideReason: 'Solo il Capo.' }))).toBe(
      'Solo il Capo.',
    );
    expect(bulkBlock(view('a', { lockedByOther: true, lockedByName: 'Luca' }))).toMatch(/Luca/);
    expect(bulkBlock(view('a', { draft: { status: 'approved' } }))).toBe('Già decisa.');
  });
  it('la domanda dice quante sono e cosa si muove davvero', () => {
    expect(confirmApproveText([view('a')])).toBe('Approvi 1 consegna?');
    expect(
      confirmApproveText([
        view('a', { executionMode: 'mcp' }),
        view('b', { executionMode: 'browser' }),
        view('c', { executionMode: 'manual' }),
      ]),
    ).toBe('Approvi 3 consegne? 2 partono da sole, 1 va fatta a mano.');
  });
  it('l’esito dice anche chi non è passata e perché', () => {
    expect(approveOutcomeText(3, [])).toBe('3 consegne approvate.');
    expect(approveOutcomeText(2, ['Il computer non risponde.'])).toBe(
      '2 approvate, 1 non è passata: Il computer non risponde.',
    );
    expect(approveOutcomeText(0, ['No.', 'No.'])).toBe('2 non sono passate: No.');
  });
});

describe('cosa succede con l’ok', () => {
  it('lo dice prima di premere, per ogni modo di esecuzione', () => {
    expect(whatHappens(view('a', { executionMode: 'mcp' }))).toMatch(/da sola/);
    expect(whatHappens(view('a', { executionMode: 'browser' }))).toMatch(/browser/);
    expect(whatHappens(view('a', { executionMode: 'manual' }))).toMatch(/a mano/);
    expect(whatHappens(view('a'))).toMatch(/non parte niente/);
  });
});
