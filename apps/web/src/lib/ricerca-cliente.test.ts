import { type ClientResearch, finalizeWebResearch, sampleWebResearch } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import {
  confirmLabel,
  defaultPicks,
  findingGroups,
  isResearchUrgent,
  peopleLine,
  plainUrl,
  researchMark,
  researchStage,
  reviewOf,
  savedText,
  sourceLabel,
} from './ricerca-cliente.ts';

const client = { name: 'Bar Prova', website: null, services: [], competitors: [] };
const web = finalizeWebResearch(sampleWebResearch(client), client);
const base: ClientResearch = {
  clientId: '00000000-0000-4000-8000-0000000000c1',
  workspaceId: '00000000-0000-4000-8000-000000000002',
  requestId: '00000000-0000-4000-8000-0000000000d1',
  requestedBy: '00000000-0000-4000-8000-0000000000a1',
  scope: 'tutto',
  hint: null,
  phase: 'fatto',
  web,
  ghl: null,
  webReviewedAt: null,
  webReviewedBy: null,
  error: null,
  jobId: null,
  createdAt: '2026-12-23T10:00:00.000Z',
  updatedAt: '2026-12-23T10:03:00.000Z',
  finishedAt: '2026-12-23T10:03:00.000Z',
};
const at = '2026-12-23T11:00:00.000Z';

describe('ricerca del cliente: cosa mostrare', () => {
  it('ogni momento ha la sua schermata', () => {
    expect(researchStage(null)).toBe('mai');
    expect(researchStage({ ...base, phase: 'cerco_web', web: null })).toBe('in_corso');
    expect(researchStage(base)).toBe('conferma');
    expect(researchStage({ ...base, webReviewedAt: at })).toBe('riposo');
    expect(researchStage({ ...base, phase: 'errore', web: null, error: 'x' })).toBe('errore');
    expect(researchStage({ ...base, phase: 'annullato', web: null })).toBe('mai');
    const companies = [{ name: 'Bar Prova', place: 'Roma', website: null }];
    expect(researchStage({ ...base, web: { ...web, status: 'ambiguous', findings: [], companies } })).toBe(
      'scegli',
    );
    expect(researchStage({ ...base, web: { ...web, status: 'not_found', findings: [] } })).toBe('niente');
    expect(researchStage({ ...base, web: { ...web, status: 'error', findings: [] } })).toBe('errore');
  });

  it('rileggere GoHighLevel non nasconde i dati da confermare', () => {
    const reading: ClientResearch = { ...base, scope: 'ghl', phase: 'leggo_ghl' };
    expect(researchStage(reading)).toBe('conferma');
    expect(researchMark(reading)).toBe('in_corso');
  });

  it('sta in cima solo quando c’è qualcosa da guardare', () => {
    expect(isResearchUrgent(null)).toBe(false);
    expect(isResearchUrgent(base)).toBe(true);
    expect(isResearchUrgent({ ...base, webReviewedAt: at })).toBe(false);
    expect(researchMark({ ...base, webReviewedAt: at })).toBeNull();
    // l'account da riconoscere si chiede una volta, insieme ai dati
    const loc = { externalId: 'loc1', name: 'Bar', url: null, score: 0.9, reason: 'nome' };
    const ghl = { status: 'ok' as const, message: '', work: null, locations: [loc] };
    expect(isResearchUrgent({ ...base, web: null, ghl })).toBe(true);
    expect(isResearchUrgent({ ...base, ghl, webReviewedAt: at })).toBe(false);
  });
});

describe('ricerca del cliente: la conferma', () => {
  it('parte con tutto scelto tranne ciò che è poco sicuro', () => {
    const low = web.findings.filter((f) => f.confidence === 'bassa').map((f) => f.id);
    const picks = defaultPicks(web.findings);
    expect(picks.size).toBe(web.findings.length - low.length);
    for (const id of low) expect(picks.has(id)).toBe(false);
  });

  it('manda solo ciò che è scelto; il testo cambia solo se è diverso; vuoto vuol dire no', () => {
    const [a, b, c, d] = web.findings;
    if (!a || !b || !c || !d) throw new Error('servono quattro voci');
    const picks = new Set([a.id, b.id, c.id]);
    expect(
      reviewOf(web.findings, picks, { [b.id]: `  ${b.value} `, [c.id]: ' ', [d.id]: 'non scelta' }),
    ).toEqual([{ id: a.id }, { id: b.id }]);
    expect(reviewOf(web.findings, new Set([a.id]), { [a.id]: 'nuovo  testo' })).toEqual([
      { id: a.id, value: 'nuovo testo' },
    ]);
  });

  it('il bottone dice cosa succede', () => {
    expect(confirmLabel(8, 8, false)).toBe('Sì, è tutto giusto');
    expect(confirmLabel(8, 8, true)).toBe('Salva gli 8 dati scelti');
    expect(confirmLabel(1, 8, false)).toBe('Salva il dato scelto');
    expect(confirmLabel(0, 8, false)).toBe('Niente di giusto, scarta tutto');
    expect(savedText(0, 'Bar')).toContain('non ho salvato niente');
    expect(savedText(1, 'Bar')).toContain('1 dato salvato');
  });

  it('gruppi in ordine, indirizzi leggibili, fonte solo se aggiunge qualcosa', () => {
    expect(findingGroups(web.findings)[0]?.label).toBe('Sito');
    expect(findingGroups(web.findings).find((g) => g.field === 'service')?.items).toHaveLength(2);
    expect(plainUrl('https://www.barprova.example/')).toBe('barprova.example');
    expect(plainUrl('Via Roma 1/')).toBe('Via Roma 1/');
    expect(
      sourceLabel({ value: 'https://www.barprova.example', source: 'https://www.barprova.example' }),
    ).toBeNull();
    expect(sourceLabel({ value: 'Roma', source: 'https://www.barprova.example/contatti' })).toBe(
      'barprova.example',
    );
  });

  it('persone e trattative in una riga', () => {
    expect(peopleLine({ contacts: 1240, openDeals: 1, wonDeals: null })).toBe(
      '1.240 contatti, 1 trattativa aperta',
    );
    expect(peopleLine({ contacts: null, openDeals: null, wonDeals: null })).toBeNull();
  });
});
