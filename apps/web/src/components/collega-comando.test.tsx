import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CollegaCommandView } from './collega-comando';

const view = (origin: string | null, agenzia: string | null) =>
  renderToStaticMarkup(<CollegaCommandView origin={origin} agenzia={agenzia} />);

describe('riquadro del comando di "Collega Claude"', () => {
  it('mostra irm <app>/collega.ps1?agenzia=<slug> | iex con lo slug dell’agenzia corrente', () => {
    const html = view('https://hq.example.it', 'sales-process');
    expect(html).toContain('irm https://hq.example.it/collega.ps1?agenzia=sales-process | iex');
    expect(html).toContain('Copia il comando');
  });
  it('senza slug (o con uno storto) il comando non porta parametri', () => {
    expect(view('https://hq.example.it', null)).toContain('irm https://hq.example.it/collega.ps1 | iex');
    const html = view('https://hq.example.it', "x'; calc");
    expect(html).toContain('irm https://hq.example.it/collega.ps1 | iex');
    expect(html).not.toContain('calc');
  });
  it('permette di leggere lo script prima, in una nuova scheda', () => {
    const html = view('https://hq.example.it', 'a');
    expect(html).toMatch(/href="\/collega\.ps1"[^>]*target="_blank"/);
    expect(html).toContain('Leggi lo script prima di eseguirlo');
  });
  it('su telefono spiega che si fa dal PC (solo sotto md)', () => {
    const html = view('https://hq.example.it', 'a');
    expect(html).toContain('Dal telefono non si può.');
    expect(html).toMatch(/md:hidden/);
  });
  it('non inventa l’indirizzo: senza origine (primo disegno) o con http non locale il pulsante è spento', () => {
    for (const origin of [null, 'http://hq.example.it']) {
      const html = view(origin, 'a');
      expect(html).not.toContain('irm ');
      expect(html).toMatch(/<button[^>]*disabled/);
    }
  });
});
