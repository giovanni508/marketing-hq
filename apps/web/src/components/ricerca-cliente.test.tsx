import {
  type ClientResearch,
  finalizeGhlWork,
  finalizeWebResearch,
  sampleGhlCalls,
  sampleWebResearch,
} from '@hq/core/browser';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ClientResearchView, type ResearchError } from './ricerca-cliente';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => '/' }));

const client = { name: 'Bar Prova', website: null, services: [], competitors: [] };
const base: ClientResearch = {
  clientId: '00000000-0000-4000-8000-0000000000c1',
  workspaceId: '00000000-0000-4000-8000-000000000002',
  requestId: '00000000-0000-4000-8000-0000000000d1',
  requestedBy: '00000000-0000-4000-8000-0000000000a1',
  scope: 'tutto',
  hint: null,
  phase: 'fatto',
  web: finalizeWebResearch(sampleWebResearch(client), client),
  ghl: finalizeGhlWork(
    'loc1',
    { status: 'ok', calls: sampleGhlCalls('Bar Prova') },
    '2026-12-23T10:02:00.000Z',
  ),
  webReviewedAt: null,
  webReviewedBy: null,
  error: null,
  jobId: null,
  createdAt: '2026-12-23T10:00:00.000Z',
  updatedAt: '2026-12-23T10:03:00.000Z',
  finishedAt: '2026-12-23T10:03:00.000Z',
};
const noop = () => {};
const actions = { start: noop, cancel: noop, confirm: noop, link: noop };
const html = (r: ClientResearch | null, over: { now?: string; saved?: string; error?: ResearchError } = {}) =>
  renderToStaticMarkup(
    <ClientResearchView
      r={r}
      name="Bar Prova"
      now={new Date(over.now ?? '2026-12-23T10:05:00.000Z')}
      busy={null}
      error={over.error ?? null}
      saved={over.saved ?? null}
      actions={actions}
    />,
  );

describe('pannello della ricerca', () => {
  it('mai fatta: dice cosa farà e che chiederà conferma', () => {
    const h = html(null);
    expect(h).toContain('Cerca i suoi dati');
    expect(h).toContain('Prima di salvare ti chiedo se è giusto');
  });

  it('chiede se è giusto: spunte, fonti sicure, testo correggibile, un bottone solo', () => {
    const h = html(base);
    expect(h).toContain('Ho trovato questi dati. Sono giusti?');
    expect(h).toContain('Salva i 10 dati scelti');
    expect(h).toContain('Non è questa azienda');
    expect(h).toContain('da controllare');
    expect(h).toContain('aria-label="Correggi telefono: 06 0000 0000"');
    expect(h.match(/type="checkbox"/g)).toHaveLength(11);
    // ogni pagina esterna si apre a parte e non sa da dove si arriva
    for (const a of h.match(/<a [^>]*href="https?:[^>]*>/g) ?? []) {
      expect(a).toContain('target="_blank"');
      expect(a).toContain('noopener');
    }
  });

  it('mostra il lavoro già fatto in GoHighLevel, con i nomi e ciò che manca', () => {
    const h = html({ ...base, webReviewedAt: '2026-12-23T10:04:00.000Z' });
    expect(h).toContain('Già fatto in GoHighLevel');
    expect(h).toContain('Benvenuto nuovo contatto');
    expect(h).toContain('2 pubblicati');
    expect(h).toContain('1.240 contatti, 35 trattative aperte, 12 vinte');
    expect(h).toContain('Ancora nessuno: sondaggi');
    expect(h).toContain('Cerca di nuovo');
  });

  it('mentre cerca dice a che punto è; se il computer è spento lo dice', () => {
    const run: ClientResearch = { ...base, web: null, ghl: null, finishedAt: null, phase: 'cerco_web' };
    expect(html(run)).toContain('Cerco sul web sito, contatti e social di Bar Prova');
    expect(html(run)).toContain('Ferma la ricerca');
    const queued = html({ ...run, phase: 'in_coda' }, { now: '2026-12-23T10:10:00.000Z' });
    expect(queued).toContain('Collega Claude');
    expect(html({ ...run, phase: 'in_coda' }, { now: '2026-12-23T10:00:03.000Z' })).not.toContain(
      'Collega Claude',
    );
  });

  it('più aziende: si sceglie; niente di sicuro: si chiede un indizio; errore: si riprova', () => {
    const web = { ...finalizeWebResearch(sampleWebResearch({ name: 'Bar Ambiguo', website: null }), client) };
    expect(html({ ...base, web })).toContain('Quale di queste è Bar Prova?');
    expect(html({ ...base, web })).toContain('È questa');
    const none = html({ ...base, web: { ...web, status: 'not_found', companies: [], message: 'Niente.' } });
    expect(none).toContain('Un indizio per trovare quella giusta');
    const failed = html({
      ...base,
      phase: 'errore',
      web: null,
      error: 'Il tuo computer HQ non ha risposto.',
    });
    expect(failed).toContain('Il tuo computer HQ non ha risposto.');
    expect(failed).toContain('Riprova');
  });

  it('dopo la conferma lo dice, e un errore si legge', () => {
    expect(html(base, { saved: '3 dati salvati' })).toContain('3 dati salvati');
    for (const at of ['start', 'cancel', 'confirm', 'link'] as const)
      expect(html(base, { error: { at, text: 'Non sono riuscito.' } })).toMatch(
        /role="alert"[^>]*>Non sono riuscito\./,
      );
  });

  it('un nome letto da fuori resta testo', () => {
    const w = base.ghl?.work;
    if (!w) throw new Error('manca il lavoro');
    const evil = '<img src=x onerror=alert(1)>';
    const ghl = {
      ...base.ghl,
      work: { ...w, sections: [{ kind: 'funnel' as const, count: 1, active: null, names: [evil] }] },
    } as ClientResearch['ghl'];
    expect(html({ ...base, ghl })).not.toContain('<img src=x');
  });
});
