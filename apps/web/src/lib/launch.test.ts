import { AGENT_CATALOG, automationsOf } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import { asksMonth, defaultJob, launchable, monthChoices, monthName } from './launch.ts';

const rows = (slug: string) => automationsOf(slug).map((automation) => ({ automation }));

describe('lavoro già scelto nel foglio «Lancia»', () => {
  it('ogni agente attivo ne ha uno, e si può lanciare davvero', () => {
    for (const a of AGENT_CATALOG) {
      const jobs = launchable(rows(a.slug));
      const id = defaultJob(rows(a.slug));
      if (!jobs.length) expect(id, a.slug).toBeNull();
      else
        expect(
          jobs.map((j) => j.automation.id),
          a.slug,
        ).toContain(id);
    }
  });

  it('quelli «in arrivo» non si propongono', () => {
    const [first] = rows('wanda-maximoff');
    if (!first) throw new Error('catalogo vuoto');
    const soon = { automation: { ...first.automation, phase1: 'later' as never } };
    expect(launchable([soon])).toEqual([]);
    expect(defaultJob([soon])).toBeNull();
  });
});

describe('mese del piano editoriale', () => {
  it('lo chiede solo il piano di Sole', () => {
    expect(asksMonth('wanda-maximoff.piano-editoriale')).toBe(true);
    expect(asksMonth('clark-kent.risposta-recensioni')).toBe(false);
    expect(asksMonth(null)).toBe(false);
  });

  it('parte dal mese in corso e dal giorno 20 suggerisce il prossimo', () => {
    expect(monthChoices(new Date('2026-12-22T10:00:00Z'), 3)).toEqual({
      months: ['2026-12', '2027-01', '2027-02'],
      suggested: '2027-01',
    });
    expect(monthChoices(new Date('2026-12-10T10:00:00Z')).suggested).toBe('2026-12');
    expect(monthName('2027-01')).toBe('gennaio 2027');
  });
});
