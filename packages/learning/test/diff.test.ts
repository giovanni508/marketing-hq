import { describe, expect, it } from 'vitest';
import { diffPayloads, diffText, payloadToText } from '../src/index.ts';

describe('diffText', () => {
  it('testi uguali: nessun diff', () => {
    expect(diffText('a\nb', 'a\nb')).toEqual({
      unified: '',
      stats: { addedLines: 0, removedLines: 0, unchangedLines: 2, editRatio: 0 },
    });
    expect(diffText('', '').unified).toBe('');
  });

  it('diff unificato con intestazioni, contesto e numeri di riga corretti', () => {
    const a = ['uno', 'due', 'tre', 'quattro', 'cinque', 'sei', 'sette', 'otto', 'nove', 'dieci'].join('\n');
    const b = ['uno', 'due', 'tre', 'quattro', 'CINQUE', 'sei', 'sette', 'otto', 'nove', 'dieci'].join('\n');
    const { unified, stats } = diffText(a, b);
    expect(unified).toBe(
      [
        '--- originale',
        '+++ modificato',
        '@@ -2,7 +2,7 @@',
        ' due',
        ' tre',
        ' quattro',
        '-cinque',
        '+CINQUE',
        ' sei',
        ' sette',
        ' otto',
        '',
      ].join('\n'),
    );
    expect(stats).toMatchObject({ addedLines: 1, removedLines: 1, unchangedLines: 9 });
  });

  it('due modifiche lontane producono due blocchi', () => {
    const lines = Array.from({ length: 30 }, (_, i) => `riga ${i + 1}`);
    const edited = lines.map((l, i) => (i === 2 || i === 25 ? `${l} (mod)` : l));
    const { unified } = diffText(lines.join('\n'), edited.join('\n'));
    expect(unified.match(/^@@/gm)).toHaveLength(2);
    expect(unified).toContain('-riga 3');
    expect(unified).toContain('+riga 26 (mod)');
  });

  it('righe aggiunte e rimosse a inizio e fine', () => {
    const { unified, stats } = diffText('b\nc', 'a\nb\nc\nd');
    expect(unified).toContain('+a');
    expect(unified).toContain('+d');
    expect(stats).toMatchObject({ addedLines: 2, removedLines: 0 });
    expect(diffText('', 'nuovo').unified).toContain('@@ -0,0 +1,1 @@');
    expect(diffText('vecchio', '').unified).toContain('@@ -1,1 +0,0 @@');
  });

  it('CRLF e LF sono equivalenti', () => {
    expect(diffText('a\r\nb', 'a\nb').unified).toBe('');
  });

  it('editRatio: ritocco piccolo vs riscrittura', () => {
    const base = Array.from({ length: 20 }, (_, i) => `frase ${i}`).join('\n');
    const small = base.replace('frase 3', 'frase tre');
    const big = Array.from({ length: 20 }, (_, i) => `altro ${i}`).join('\n');
    expect(diffText(base, small).stats.editRatio).toBeLessThan(0.1);
    expect(diffText(base, big).stats.editRatio).toBe(1);
  });

  it('testi molto grandi non esplodono (fallback grossolano)', () => {
    const a = Array.from({ length: 3000 }, (_, i) => `a${i}`).join('\n');
    const b = Array.from({ length: 3000 }, (_, i) => `b${i}`).join('\n');
    const { stats } = diffText(a, b);
    expect(stats.removedLines).toBe(3000);
    expect(stats.addedLines).toBe(3000);
  });
});

describe('payload JSON', () => {
  it('chiavi in ordine stabile: un riordino non è una modifica', () => {
    expect(diffPayloads({ b: 1, a: { y: 2, x: 1 } }, { a: { x: 1, y: 2 }, b: 1 }).unified).toBe('');
    expect(payloadToText(null)).toBe('');
    expect(payloadToText('testo')).toBe('testo');
  });

  it('mostra il campo cambiato', () => {
    const { unified } = diffPayloads(
      { titolo: 'Estate', testo: 'Vieni a provare' },
      { titolo: 'Estate', testo: 'Vieni a provare gratis' },
    );
    expect(unified).toContain('-  "testo": "Vieni a provare"');
    expect(unified).toContain('+  "testo": "Vieni a provare gratis"');
  });
});
