import { describe, expect, it } from 'vitest';
import { lastLines, sealedHtml, wantsNetwork } from './sealed-html.ts';

describe('anteprima isolata di una pagina', () => {
  it('chiude la rete prima di ogni altra cosa; le immagini solo a richiesta', () => {
    const doc = sealedHtml('<!doctype html><html><body><img src="https://spia.example/x?d=1"></body></html>');
    expect(doc.indexOf('Content-Security-Policy')).toBeLessThan(doc.indexOf('<img'));
    expect(doc).toContain("default-src 'none'");
    expect(doc).toContain('img-src data:;');
    expect(sealedHtml('<p>x</p>', { images: true })).toContain('img-src data: https:');
    for (const x of [doc, sealedHtml('', { images: true, follow: true })])
      expect(x).not.toMatch(/script-src|connect-src|form-action/);
  });

  it('riconosce una pagina che ha immagini o caratteri da internet', () => {
    expect(wantsNetwork('<img alt="a" src="https://a.example/b.jpg">')).toBe(true);
    expect(wantsNetwork('<div style="background:url(//a.example/b.png)">')).toBe(true);
    expect(wantsNetwork('<link rel="stylesheet" href="https://fonts.googleapis.com/css2">')).toBe(true);
    expect(wantsNetwork('<a href="https://a.example">vai</a><img src="data:image/png;base64,x">')).toBe(
      false,
    );
  });

  it('le ultime righe scritte, corte', () => {
    expect(lastLines('a\n\n  b\n   c\nd', 2)).toEqual(['c', 'd']);
    expect(lastLines('x'.repeat(200), 1, 20)[0]).toHaveLength(20);
    expect(lastLines('')).toEqual([]);
  });
});
