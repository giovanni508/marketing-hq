import type { Draft } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import { canRetryExecution, type ExecutionJob, executionOf, failureNote } from './esecuzione.ts';

/** A che punto è una bozza approvata che HQ fa da solo (decisione 560). */
const NOW = Date.parse('2026-12-23T04:00:00Z');
const draft = (over: Partial<Draft> = {}) =>
  ({
    id: 'd',
    status: 'approved',
    level: 'action',
    isPublication: false,
    executionAttempts: 0,
    ...over,
  }) as Draft;
const job = (status: string, error: string | null = null): ExecutionJob => ({ status, error });
const state = (d: Draft, j: ExecutionJob | null, mode: 'mcp' | 'manual' = 'mcp') =>
  executionOf(d, mode, j, NOW)?.state ?? null;

describe('a che punto è', () => {
  it('in coda, al lavoro, non partita, non riuscita, da controllare', () => {
    expect(state(draft(), job('queued'))).toBe('queued');
    expect(state(draft(), job('running'))).toBe('running');
    expect(state(draft({ executionLeaseUntil: '2026-12-23T04:10:00Z' }), job('running'))).toBe('running');
    expect(state(draft(), null)).toBe('not_started');
    expect(state(draft({ status: 'failed' }), job('succeeded'))).toBe('failed');
    expect(state(draft({ status: 'failed', executionUnverifiedAt: '2026-12-23T03:00:00Z' }), null)).toBe(
      'unverified',
    );
  });

  it('niente da dire se va fatta a mano, se è ancora da decidere o se è già fatta', () => {
    expect(state(draft(), null, 'manual')).toBeNull();
    expect(state(draft({ status: 'pending' }), null)).toBeNull();
    expect(state(draft({ status: 'executed' }), job('succeeded'))).toBeNull();
  });

  it('un computer sparito a metà si riconosce dalla presa scaduta', () => {
    const e = executionOf(draft({ executionLeaseUntil: '2026-12-23T03:00:00Z' }), 'mcp', job('failed'), NOW);
    expect(e).toMatchObject({ state: 'failed', note: expect.stringContaining('fermato a metà') });
  });

  it('se non è partita dice cosa mancava, con i nomi che una persona conosce', () => {
    const note = (error: string) => executionOf(draft(), 'mcp', job('failed', error), NOW)?.note;
    expect(
      note(
        'needs_device: nessun computer con i connettori richiesti (media, claude) ha preso il job entro 3 giorni: …',
      ),
    ).toBe('Per 3 giorni nessun computer acceso aveva ciò che serve: MuAPI.');
    expect(
      note(
        'needs_device: nessun computer di una persona che può lavorare su questo cliente è acceso (media) ha preso…',
      ),
    ).toBe('Per 3 giorni il computer di chi l’ha approvata è rimasto spento.');
    expect(executionOf(draft(), 'mcp', job('cancelled'), NOW)?.note).toMatch(/tolta dalla coda/);
  });
});

describe('«Riprova»', () => {
  const can = (d: Draft, j: ExecutionJob | null = null) =>
    canRetryExecution(d, executionOf(d, 'mcp', j, NOW));
  it('solo se non è andata, senza dubbi in sospeso e con tentativi rimasti', () => {
    expect(can(draft())).toBe(true);
    expect(can(draft({ status: 'failed', executionAttempts: 9 }))).toBe(true);
    expect(can(draft({ status: 'failed', executionAttempts: 10 }))).toBe(false);
    expect(can(draft({ status: 'failed', executionAttempts: 3, isPublication: true }))).toBe(false);
    expect(can(draft(), job('queued'))).toBe(false);
    expect(can(draft({ status: 'failed', executionUnverifiedAt: '2026-12-23T03:00:00Z' }))).toBe(false);
  });
});

it('il motivo arriva da chi ha provato a farla, qualunque forma abbia l’esito', () => {
  expect(failureNote({ esito: { errore: 'Contatto non trovato' }, prova: null })).toBe(
    'Contatto non trovato',
  );
  expect(failureNote({ nonPartita: true, errore: 'Agente spento per questo cliente' })).toMatch(/spento/);
  expect(failureNote({ esito: { summary: '4 immagini su 6' }, generazioni: [] })).toBe('4 immagini su 6');
  expect(failureNote({ conferma: { esito: 'not_executed' }, esitoPrecedente: {} })).toBeNull();
  expect(failureNote(null)).toBeNull();
});
