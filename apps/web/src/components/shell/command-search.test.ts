import { describe, expect, it } from 'vitest';
import { type Command, findCommands, groupCommands } from './command-search.ts';

const all: Command[] = [
  { id: 'ordine', group: 'azioni', label: 'Dai un ordine a Zeno', hint: 'Lui divide il lavoro' },
  { id: '/costi', group: 'schermate', label: 'Costi', hint: 'Quanto consumano gli agenti' },
  { id: '/clienti', group: 'schermate', label: 'Clienti', hint: 'Schede e stile' },
  { id: 'c1', group: 'clienti', label: 'Caffè Perù', hint: 'Ristorazione' },
  { id: 'c2', group: 'clienti', label: 'Studio Costa', hint: 'Studio legale' },
  { id: 'a1', group: 'agenti', label: 'Kai (Tony Stark)', hint: 'Funnel e landing', words: 'funnel builder' },
];
const ids = (q: string) => findCommands(all, q).map((c) => c.id);

describe('ricerca della barra in alto', () => {
  it('a casella vuota mostra azioni e schermate', () => {
    expect(ids('')).toEqual(['ordine', '/costi', '/clienti']);
    expect(ids('   ')).toEqual(['ordine', '/costi', '/clienti']);
  });

  it('non bada ad accenti e maiuscole', () => {
    expect(ids('CAFFE')).toEqual(['c1']);
    expect(ids('peru')).toEqual(['c1']);
  });

  it('mette prima i nomi che cominciano così, poi le parole dentro al nome', () => {
    expect(ids('cos')).toEqual(['/costi', 'c2']);
  });

  it('trova un agente dal nome dell’eroe e da quello che fa', () => {
    expect(ids('stark')).toEqual(['a1']);
    expect(ids('funnel')).toEqual(['a1']);
  });

  it('con più parole le vuole tutte', () => {
    expect(ids('studio cos')).toEqual(['c2']);
    expect(ids('studio funnel')).toEqual([]);
  });

  it('raccoglie per gruppo: durante la ricerca comanda la riga più somigliante', () => {
    const found = findCommands(all, 'cos');
    expect(groupCommands(found, true).map((g) => g.group)).toEqual(['schermate', 'clienti']);
    expect(groupCommands(findCommands(all, ''), false).map((g) => g.group)).toEqual(['azioni', 'schermate']);
  });
});
