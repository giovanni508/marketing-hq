import { HqStoreError } from '@hq/db/supabase';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toDataError } from './util.ts';

describe('errori che si leggono', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('un errore del motore del database diventa una frase con il codice, e l’originale resta nei log', () => {
    const e = toDataError(new HqStoreError('column u.last_sign_in_at does not exist', '42703'));
    expect(e.message).toBe(
      'Il database non ha accettato la richiesta (codice 42703). Riprova; se succede ancora, segnalalo al Capo.',
    );
    expect(console.error).toHaveBeenCalledWith(
      '[hq] errore del database:',
      '42703',
      'column u.last_sign_in_at does not exist',
    );
  });

  it('un doppione dice che c’è già, senza il nome dell’indice', () => {
    const e = toDataError(
      new HqStoreError('duplicate key value violates unique constraint "clients_name_uniq"', '23505'),
    );
    expect(e.code).toBe('conflict');
    expect(e.message).toBe('C’è già una voce uguale: controlla l’elenco prima di riprovare.');
  });

  it('la rete che manca si dice in italiano', () => {
    const e = toDataError(new TypeError('fetch failed'));
    expect(e.code).toBe('offline');
    expect(e.message).toBe('Non riesco a raggiungere i dati. Riprova tra qualche secondo.');
  });

  it('i messaggi scritti da noi passano come sono', () => {
    for (const [msg, code] of [
      ['Il piano è già partito: riprendilo da un passo.', 'P0001'],
      ['bozza non trovata', 'P0002'],
      ['identificatore SQL non valido: x', null],
      ['Computer non collegato', '55000'],
    ] as const)
      expect(toDataError(new HqStoreError(msg, code)).message).toBe(msg);
  });
});
