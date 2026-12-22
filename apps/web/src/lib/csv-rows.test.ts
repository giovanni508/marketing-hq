import { describe, expect, it } from 'vitest';
import { csvRows } from './csv-rows';

describe('csvRows', () => {
  it('capisce virgola, punto e virgola, virgolette e celle su più righe', () => {
    expect(csvRows('data,canale,testo\n12/01,Instagram,"Ciao, come va?"\n')).toEqual([
      ['data', 'canale', 'testo'],
      ['12/01', 'Instagram', 'Ciao, come va?'],
    ]);
    expect(csvRows('\uFEFFnome;prezzo\r\n"Tre ""mesi""";129,00\r\n\r\n')).toEqual([
      ['nome', 'prezzo'],
      ['Tre "mesi"', '129,00'],
    ]);
    expect(csvRows('a,b\n"riga uno\nriga due",2')).toEqual([
      ['a', 'b'],
      ['riga uno\nriga due', '2'],
    ]);
  });
  it('un file vuoto non ha righe', () => {
    expect(csvRows('')).toEqual([]);
  });
});
