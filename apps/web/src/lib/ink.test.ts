import { AGENT_CATALOG } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import { contrast, inkOf, rgbOf } from './ink.ts';

describe('colore di un agente usato come testo', () => {
  it('si legge su tutti i fondi della Caverna, per tutti i 19', () => {
    for (const a of AGENT_CATALOG)
      for (const bg of ['#0a0c1c', '#12162c', '#1a203d', '#262e54'])
        expect(contrast(rgbOf(inkOf(a.color)), rgbOf(bg)), `${a.slug} su ${bg}`).toBeGreaterThanOrEqual(4.5);
  });

  it('cambia solo i colori che non si leggono', () => {
    expect(inkOf('#86EADB').toLowerCase()).toBe('#86eadb');
    expect(inkOf('#E63946').toLowerCase()).not.toBe('#e63946');
    expect(inkOf('var(--color-info)')).toBe('var(--color-info)');
  });
});
