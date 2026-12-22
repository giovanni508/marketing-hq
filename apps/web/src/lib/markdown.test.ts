import { describe, expect, it } from 'vitest';
import { blocks, inline } from './markdown.ts';

describe('markdown degli agenti', () => {
  it('titoli, testo, elenchi con sotto-voci, tabella, citazione, codice, linea', () => {
    const b = blocks(
      [
        '# Analisi concorrenti',
        'Prima riga',
        'che continua.',
        '',
        '- uno',
        '  - dentro',
        '- due **forte**',
        '',
        '3. terzo',
        '4. quarto',
        '',
        '| Nome | Voto |',
        '|---|:--:|',
        '| Palestra A | 4,5 |',
        '| Palestra B |',
        '',
        '> detto da loro',
        '```json',
        '{"a": "**non toccare**"}',
        '```',
        '---',
      ].join('\n'),
    );
    expect(b.map((x) => x.t)).toEqual([
      'titolo',
      'testo',
      'elenco',
      'elenco',
      'tabella',
      'citazione',
      'codice',
      'linea',
    ]);
    expect(b[1]).toEqual({ t: 'testo', text: [{ t: 'testo', text: 'Prima riga che continua.' }] });
    expect(b[2]).toMatchObject({ ordered: false, items: [{ depth: 0 }, { depth: 1 }, { depth: 0 }] });
    expect(b[3]).toMatchObject({ ordered: true, start: 3 });
    // una riga corta non sposta le colonne
    expect((b[4] as { rows: unknown[][] }).rows[1]).toEqual([[{ t: 'testo', text: 'Palestra B' }], []]);
    expect(b[6]).toEqual({ t: 'codice', text: '{"a": "**non toccare**"}' });
  });

  it('le righe «**Etichetta:** testo» restano una per voce; altrove si va a capo solo dove chi scrive lo chiede', () => {
    expect(
      blocks('**Cliente:** Palestra Rossi\n**Offerta**: una settimana\ndi prova, poi **129 €**'),
    ).toEqual([
      {
        t: 'voci',
        items: [
          { label: 'Cliente', text: [{ t: 'testo', text: 'Palestra Rossi' }] },
          {
            label: 'Offerta',
            text: [
              { t: 'testo', text: 'una settimana di prova, poi ' },
              { t: 'forte', text: '129 €' },
            ],
          },
        ],
      },
    ]);
    // un paragrafo con una sola etichetta resta un paragrafo, e la seconda riga dopo due spazi va a capo
    expect(blocks('**Nota:** da rivedere')).toMatchObject([{ t: 'testo' }]);
    expect(blocks('Via Roma 1  \nMilano\n**Orari:** 9-18')).toMatchObject([
      {
        t: 'testo',
        text: [{ text: 'Via Roma 1\nMilano\n' }, { t: 'forte', text: 'Orari:' }, { text: ' 9-18' }],
      },
    ]);
  });

  it('collegamenti: solo web, mai script né credenziali; indirizzi nudi cliccabili senza la punteggiatura', () => {
    expect(inline('vedi [sito](https://example.com/a) ora')).toEqual([
      { t: 'testo', text: 'vedi ' },
      { t: 'link', text: 'sito', href: 'https://example.com/a' },
      { t: 'testo', text: ' ora' },
    ]);
    expect(inline('[clicca](javascript:alert(1))').some((x) => x.t === 'link')).toBe(false);
    expect(inline('[clicca](https://u:p@example.com)').some((x) => x.t === 'link')).toBe(false);
    expect(inline('fonte https://www.example.com/x.')).toEqual([
      { t: 'testo', text: 'fonte ' },
      { t: 'link', text: 'example.com/x', href: 'https://www.example.com/x' },
      { t: 'testo', text: '.' },
    ]);
  });

  it('un HTML scritto dentro resta testo', () => {
    expect(blocks('<img src=x onerror=alert(1)>')).toEqual([
      { t: 'testo', text: [{ t: 'testo', text: '<img src=x onerror=alert(1)>' }] },
    ]);
  });

  it('non si perde su testi lunghi e strani', () => {
    const t0 = performance.now();
    blocks(`${'*'.repeat(5000)}\n${'| '.repeat(3000)}\n${'_a'.repeat(4000)}\n${'['.repeat(4000)}`);
    expect(performance.now() - t0).toBeLessThan(1500);
  });
});
