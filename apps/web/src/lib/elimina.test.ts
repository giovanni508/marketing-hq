import { describe, expect, it } from 'vitest';
import type { DraftView, RunView } from '@/data/types';
import {
  chunk,
  confirmDeleteText,
  confirmStopAllText,
  DRAFT_DELETE_MAX,
  deleteOutcomeText,
  deleteTargets,
  draftDeleteCheck,
  EXECUTING_REASON,
  filterOptions,
  isDraftExecuting,
  runControl,
  stopOutcomeText,
  stoppableRuns,
} from './elimina';

const NOW = new Date('2026-12-21T10:00:00Z');
const action = { requiresCapo: false, level: 'action' as const, executionLeaseUntil: null };
const spend = { requiresCapo: true, level: 'spend' as const, executionLeaseUntil: null };
const pub = { requiresCapo: true, level: 'action' as const, executionLeaseUntil: null };

describe('chi elimina una bozza (come chi la decide)', () => {
  it('il Capo tutte, il Manager sui clienti assegnati e mai spese o pubblicazioni', () => {
    expect(draftDeleteCheck('capo', spend, false, NOW).canDelete).toBe(true);
    expect(draftDeleteCheck('manager', action, true, NOW).canDelete).toBe(true);
    expect(draftDeleteCheck('manager', action, false, NOW).cannotDeleteReason).toBe(
      'Il cliente non è assegnato a te.',
    );
    expect(draftDeleteCheck('manager', spend, true, NOW).cannotDeleteReason).toBe(
      'Le spese le elimina solo il Capo.',
    );
    expect(draftDeleteCheck('manager', pub, true, NOW).cannotDeleteReason).toBe(
      'Le pubblicazioni le elimina solo il Capo.',
    );
  });

  it('Operatore e Viewer no, con un motivo chiaro', () => {
    expect(draftDeleteCheck('operatore', action, true, NOW).cannotDeleteReason).toMatch(/Operatori/);
    expect(draftDeleteCheck('viewer', action, true, NOW).cannotDeleteReason).toMatch(/sola lettura/);
  });

  it('mai mentre è in esecuzione; a presa in carico scaduta sì', () => {
    const running = { ...action, executionLeaseUntil: '2026-12-21T10:03:00Z' };
    const expired = { ...action, executionLeaseUntil: '2026-12-21T09:55:00Z' };
    expect(isDraftExecuting(running, NOW)).toBe(true);
    expect(draftDeleteCheck('capo', running, true, NOW)).toEqual({
      canDelete: false,
      cannotDeleteReason: EXECUTING_REASON,
    });
    expect(draftDeleteCheck('capo', expired, true, NOW).canDelete).toBe(true);
  });
});

describe('chi ferma e toglie una run (come stopRun)', () => {
  const run = (over: Partial<{ status: string; launchedBy: string | null; clientId: string | null }> = {}) =>
    ({ status: 'running', launchedBy: 'altro', clientId: 'c1', ...over }) as never;
  it('Capo tutto; Manager e Operatore le proprie e i clienti assegnati; Viewer niente', () => {
    expect(runControl('capo', run(), false, 'me')).toEqual({ canStop: true, canRemove: true });
    expect(runControl('manager', run(), true, 'me').canStop).toBe(true);
    expect(runControl('operatore', run(), false, 'me')).toEqual({ canStop: false, canRemove: false });
    expect(runControl('operatore', run({ launchedBy: 'me' }), false, 'me').canStop).toBe(true);
    expect(runControl('viewer', run(), true, 'me')).toEqual({ canStop: false, canRemove: false });
  });
  it('una run finita non si ferma ma si toglie', () => {
    expect(runControl('capo', run({ status: 'succeeded' }), true, 'me')).toEqual({
      canStop: false,
      canRemove: true,
    });
    expect(runControl('capo', run({ status: 'queued' }), true, 'me').canStop).toBe(true);
  });
});

const view = (id: string, over: Partial<DraftView> & { clientId?: string; agentSlug?: string } = {}) =>
  ({
    draft: { id, clientId: over.clientId ?? 'c1', agentSlug: over.agentSlug ?? 'kai' },
    agent: { slug: over.agentSlug ?? 'kai', name: over.agentSlug === 'dario' ? 'Dario' : 'Kai' },
    client: { id: over.clientId ?? 'c1', name: over.clientId === 'c2' ? 'Bar Sole' : 'Palestra Roma' },
    canDelete: over.canDelete ?? true,
  }) as unknown as DraftView;

describe('«Elimina tutte» con filtro per cliente o agente', () => {
  const views = [
    view('a'),
    view('b', { clientId: 'c2' }),
    view('c', { agentSlug: 'dario' }),
    view('d', { canDelete: false }),
  ];
  it('senza filtro: tutte quelle che posso eliminare; le altre restano a parte', () => {
    const r = deleteTargets(views, { clientId: '', agentSlug: '' });
    expect(r.targets.map((v) => v.draft.id)).toEqual(['a', 'b', 'c']);
    expect(r.blocked.map((v) => v.draft.id)).toEqual(['d']);
  });
  it('per cliente e per agente', () => {
    expect(deleteTargets(views, { clientId: 'c2', agentSlug: '' }).targets.map((v) => v.draft.id)).toEqual([
      'b',
    ]);
    expect(
      deleteTargets(views, { clientId: 'c1', agentSlug: 'dario' }).targets.map((v) => v.draft.id),
    ).toEqual(['c']);
  });
  it('le opzioni dei filtri vengono dalla vista, in ordine di nome', () => {
    const o = filterOptions(views);
    expect(o.clients.map((c) => c.name)).toEqual(['Bar Sole', 'Palestra Roma']);
    expect(o.agents.map((a) => a.name)).toEqual(['Dario', 'Kai']);
  });
});

describe('testi e pezzi', () => {
  it('conferma con il numero di bozze e il promemoria su Drive', () => {
    expect(confirmDeleteText(1)).toBe('Elimini 1 bozza? Non si torna indietro. I file su Drive restano.');
    expect(confirmDeleteText(3)).toMatch(/^Elimini 3 bozze\?/);
    expect(confirmStopAllText(2)).toMatch(/^Fermo 2 run\?/);
  });
  it('esito in una riga, con il primo motivo', () => {
    expect(deleteOutcomeText({ deleted: 2, skipped: [] })).toBe('Eliminate: 2 bozze.');
    expect(
      deleteOutcomeText({
        deleted: 0,
        skipped: [
          { id: 'x', label: 'Annunci', reason: EXECUTING_REASON },
          { id: 'y', label: 'Post', reason: 'Le spese le elimina solo il Capo.' },
        ],
      }),
    ).toBe(`Nessuna bozza eliminata. Non eliminata «Annunci»: ${EXECUTING_REASON} (e altre 1)`);
    expect(stopOutcomeText({ stopped: 1, removed: 2, skipped: [] })).toBe(
      'Fermate: 1 run. Tolte dalla lista: 2 run.',
    );
    expect(stopOutcomeText({ stopped: 0, skipped: [] })).toBe('Niente da fermare.');
  });
  it('pezzi per il tetto delle chiamate', () => {
    const ids = Array.from({ length: DRAFT_DELETE_MAX * 2 + 1 }, (_, i) => i);
    expect(chunk(ids, DRAFT_DELETE_MAX).map((c) => c.length)).toEqual([200, 200, 1]);
    expect(chunk([], 5)).toEqual([]);
  });
  it('le run da fermare: solo attive, che posso fermare, eventualmente di un cliente', () => {
    const r = (id: string, status: string, canStop: boolean, clientId = 'c1') =>
      ({ run: { id, status, clientId }, canStop }) as unknown as RunView;
    const list = [
      r('1', 'running', true),
      r('2', 'queued', true, 'c2'),
      r('3', 'running', false),
      r('4', 'failed', true),
    ];
    expect(stoppableRuns(list).map((v) => v.run.id)).toEqual(['1', '2']);
    expect(stoppableRuns(list, 'c2').map((v) => v.run.id)).toEqual(['2']);
  });
});
