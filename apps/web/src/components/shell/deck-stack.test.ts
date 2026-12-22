import { describe, expect, it } from 'vitest';
import { behind, pageOf, parseStack, passageOf, slabOf, visit } from './deck-stack.ts';

describe('mazzo di schede', () => {
  it('mette in testa la scheda che si apre e tiene dietro le due di prima', () => {
    let s = visit([], '/clienti');
    s = visit(s, '/approvazioni');
    s = visit(s, '/costi');
    s = visit(s, '/team');
    expect(s.map((x) => x.section)).toEqual(['team', 'costi', 'approvazioni']);
    expect(behind(s, 'team').map((x) => x.section)).toEqual(['costi', 'approvazioni']);
  });

  it('una sezione compare una volta sola, con l’ultima pagina vista', () => {
    let s = visit([], '/clienti');
    s = visit(s, '/costi');
    s = visit(s, '/clienti/palestra?scheda=drive');
    expect(s).toEqual([
      { section: 'clienti', href: '/clienti/palestra?scheda=drive' },
      { section: 'costi', href: '/costi' },
    ]);
  });

  it('cambiare lavoro nella Live non rimonta la schermata; negli altri casi ogni pagina è a sé', () => {
    expect(pageOf('/live/run_1')).toBe(pageOf('/live'));
    expect(pageOf('/live/run_1')).toBe(pageOf('/live/run_2'));
    expect(pageOf('/clienti/palestra')).not.toBe(pageOf('/clienti'));
    expect(pageOf('/agenti/tony-stark')).not.toBe(pageOf('/agenti/oliver-queen'));
  });

  it('la Caverna non è una scheda: le altre restano dov’erano', () => {
    const s = visit(visit([], '/costi'), '/caverna');
    expect(s.map((x) => x.section)).toEqual(['costi']);
    expect(behind(s, 'caverna').map((x) => x.section)).toEqual(['costi']);
  });

  it('scarta ciò che trova salvato e non è una scheda, compresi gli indirizzi esterni', () => {
    expect(parseStack(null)).toEqual([]);
    expect(parseStack('{')).toEqual([]);
    expect(parseStack('{"a":1}')).toEqual([]);
    expect(
      parseStack(
        JSON.stringify([
          { section: 'costi', href: '/costi' },
          { section: 'x', href: '//altro.sito' },
          { section: 'y', href: 'https://altro.sito' },
          { section: 'costi', href: '/team' },
          7,
        ]),
      ),
    ).toEqual([{ section: 'costi', href: '/costi' }]);
  });

  it('l’elenco degli agenti e la pagina di un agente sono due lastre diverse della stessa sezione', () => {
    expect(slabOf('/agenti')).toBe('agenti');
    expect(slabOf('/agenti/tony-stark')).toBe('agente');
    expect(slabOf('/')).toBe('caverna');
    expect(visit(visit([], '/agenti'), '/agenti/tony-stark')).toEqual([
      { section: 'agenti', href: '/agenti/tony-stark' },
    ]);
  });
});

describe('come arriva la schermata nuova', () => {
  const dietro = visit(visit([], '/costi'), '/clienti');

  it('una sezione nuova sale da sotto, una che era dietro viene avanti', () => {
    expect(passageOf('/clienti', '/team', dietro)).toBe('entra');
    expect(passageOf('/clienti', '/costi', dietro)).toBe('avanti');
  });

  it('dalla Caverna si entra sempre da sotto, e verso la Caverna la lastra scende', () => {
    expect(passageOf('/caverna', '/costi', dietro)).toBe('entra');
    expect(passageOf('/costi', '/caverna', dietro)).toBe('stanza');
  });

  it('la pagina di un agente si apre di lato, e l’elenco stava dietro', () => {
    expect(passageOf('/agenti', '/agenti/tony-stark', dietro)).toBe('lato');
    expect(passageOf('/caverna', '/agenti/tony-stark', dietro)).toBe('lato');
    expect(passageOf('/agenti/tony-stark', '/agenti', dietro)).toBe('avanti');
  });

  it('dentro la stessa sezione cambia solo il contenuto, secondo la profondità', () => {
    expect(passageOf('/clienti', '/clienti/palestra', dietro)).toBe('dentro');
    expect(passageOf('/clienti/palestra', '/clienti', dietro)).toBe('fuori');
    expect(passageOf('/agenti/tony-stark', '/agenti/clark-kent', dietro)).toBe('dentro');
  });
});
