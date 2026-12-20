import { describe, expect, it } from 'vitest';
import { collegaCommand, collegaScriptUrl, parseAgenziaSlug, safeOrigin } from './collega-comando';

describe('slug di agenzia nell’indirizzo', () => {
  it('ammette solo minuscole, cifre e trattini (1-60)', () => {
    expect(parseAgenziaSlug('sales-process')).toBe('sales-process');
    expect(parseAgenziaSlug('a'.repeat(60))).toBe('a'.repeat(60));
    for (const bad of [
      '',
      'a'.repeat(61),
      'Giovanni',
      'a b',
      "a'b",
      'a;b',
      'a/b',
      'a\nb',
      '..',
      null,
      undefined,
      4,
    ])
      expect(parseAgenziaSlug(bad)).toBeNull();
  });
});

describe('origine e comando', () => {
  it('accetta https, e http solo in locale; niente credenziali nell’indirizzo', () => {
    expect(safeOrigin('https://hq.example.it/qualcosa?x=1')).toBe('https://hq.example.it');
    expect(safeOrigin('http://localhost:3100')).toBe('http://localhost:3100');
    expect(safeOrigin('http://hq.example.it')).toBeNull();
    expect(safeOrigin('https://u:p@hq.example.it')).toBeNull();
    expect(safeOrigin('javascript:alert(1)')).toBeNull();
    expect(safeOrigin('')).toBeNull();
  });
  it('il comando è irm <app>/collega.ps1?agenzia=<slug> | iex, e lo slug storto sparisce', () => {
    expect(collegaCommand('https://hq.example.it', 'sales-process')).toBe(
      'irm https://hq.example.it/collega.ps1?agenzia=sales-process | iex',
    );
    expect(collegaCommand('https://hq.example.it', null)).toBe('irm https://hq.example.it/collega.ps1 | iex');
    expect(collegaScriptUrl('https://hq.example.it', "x'; calc")).toBe('https://hq.example.it/collega.ps1');
    expect(collegaCommand('http://hq.example.it', 'a')).toBeNull();
  });
});
