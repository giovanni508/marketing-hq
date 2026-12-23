import { AGENT_CATALOG, automationsOf } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import { automationsOf as withSources } from '../data/agent-manifests.ts';
import type { StartingDraft } from '../data/types.ts';
import {
  asksMonth,
  canStartEmpty,
  defaultJob,
  launchable,
  monthChoices,
  monthName,
  nothingToStartText,
  startingDraftText,
} from './launch.ts';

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

describe('da quale consegna parte il lavoro', () => {
  const job = (id: string) => {
    const a = withSources(id.split('.')[0] as string).find((x) => x.id === id);
    if (!a) throw new Error(`manca ${id}`);
    return a;
  };
  const draft: StartingDraft = {
    id: '00000000-0000-4000-8000-0000000000d1',
    title: 'Pacchetto Trimestrale',
    agentSlug: 'tony-stark',
    decidedAt: '2026-12-21T23:30:00Z',
  };

  it('ogni consegna dice di chi è e di che giorno, con la data italiana', () => {
    // le 23:30 UTC del 21 sono già il 22 a Roma
    expect(startingDraftText(draft)).toBe('Pacchetto Trimestrale (Kai, 22 dicembre)');
    expect(startingDraftText({ ...draft, decidedAt: null })).toBe('Pacchetto Trimestrale (Kai)');
  });

  it('ciò che segue un ok non parte senza la sua bozza, gli altri sì', () => {
    expect(canStartEmpty(job('tony-stark.caricamento-campagna-pausa'))).toBe(false);
    expect(canStartEmpty(job('giovanni.montaggio-funnel'))).toBe(false);
    expect(canStartEmpty(job('tony-stark.creativita-statiche'))).toBe(false);
    expect(canStartEmpty(job('tony-stark.script-video-ads'))).toBe(true);
  });

  it('se non c’è ancora niente di approvato dice che cosa serve e di chi', () => {
    expect(nothingToStartText(job('tony-stark.creativita-statiche'))).toMatch(
      /^Per questo cliente non c’è ancora una consegna approvata da cui partire\. Di solito parte da «.+» di Kai\.$/,
    );
    // due consegne possibili: basta una delle due
    expect(nothingToStartText(job('giovanni.montaggio-funnel'))).toMatch(/ di \S+ o «.+» di \S+\.$/);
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
