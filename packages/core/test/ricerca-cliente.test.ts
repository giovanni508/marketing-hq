import { describe, expect, it } from 'vitest';
import { GHL_RESEARCH_OPERATIONS, ghlReadMismatch, isGhlReadRule } from '../src/guard/ghl-reads.ts';
import { reduceGhlResponse } from '../src/guard/ghl-reduce.ts';
import {
  applyResearch,
  type ClientResearch,
  companyHint,
  finalizeGhlLocations,
  finalizeGhlWork,
  finalizeWebResearch,
  ghlSectionText,
  ghlWorkMemory,
  ghlWorkSummary,
  isResearchToReview,
  isVatNumber,
  type RawFinding,
  type RawWebResearch,
  ResearchGhl,
  ResearchWeb,
  sampleGhlCalls,
  sampleWebResearch,
  saveResearchMemory,
  siteMatches,
} from '../src/index.ts';

/** Ricerca attiva di un cliente (decisione 582): cosa resta di ciò che si trova e cosa diventa. Dati inventati. */
const SITE = 'https://www.pasticceria-aurora.example';
const client = {
  name: 'Pasticceria Aurora srl',
  website: null as string | null,
  description: null as string | null,
  services: ['Torte su misura'],
  competitors: [] as Array<{ name: string; website?: string }>,
};
const f = (field: RawFinding['field'], value: string, over: Partial<RawFinding> = {}): RawFinding => ({
  field,
  value,
  source: `${SITE}/contatti`,
  score: 0.9,
  ...over,
});
const raw = (findings: RawFinding[], over: Partial<RawWebResearch> = {}): RawWebResearch => ({
  status: 'ok',
  findings,
  companies: [],
  pages: [{ url: SITE }, { url: 'https://www.guida.example/x' }],
  siteText: 'Benvenuti alla Pasticceria Aurora di Roma',
  ...over,
});
const web = (findings: RawFinding[], over: Partial<RawWebResearch> = {}, c = client) =>
  finalizeWebResearch(raw(findings, over), c);
const values = (r: { findings: Array<{ value: string }> }) => r.findings.map((x) => x.value);

describe('ciò che arriva dal web', () => {
  it('resta solo quello che viene da una pagina vista davvero', () => {
    const r = web([
      f('website', SITE, { source: SITE }),
      f('phone', '06 1234567'),
      f('address', 'Via Inventata 1, Roma', { source: 'https://mai-vista.example/' }),
      f('hours', 'Sempre aperto', { source: 'non un indirizzo' }),
    ]);
    expect(values(r)).toEqual([SITE, '06 1234567']);
    expect(ResearchWeb.parse(r)).toEqual(r);
  });

  it('ogni voce deve essere quello che dice: partita IVA, email, social, sito', () => {
    expect(isVatNumber('12345678903')).toBe(true);
    expect(isVatNumber('12345678901')).toBe(false);
    expect(isVatNumber('00000000000')).toBe(false);
    const ok = web([
      f('website', `${SITE}/?utm_source=x`, { source: SITE }),
      f('vat', 'P. IVA IT 12345678903'),
      f('email', 'Info@pasticceria-aurora.example'),
      f('facebook', 'https://www.facebook.com/pasticceriaaurora?ref=x'),
      f('instagram', 'https://www.instagram.com/pasticceriaaurora/'),
    ]);
    expect(values(ok)).toEqual([
      SITE,
      'info@pasticceria-aurora.example',
      '12345678903',
      'https://www.facebook.com/pasticceriaaurora',
      'https://www.instagram.com/pasticceriaaurora',
    ]);
    const bad = web([
      f('website', 'https://www.facebook.com/pasticceriaaurora', { source: SITE }),
      f('website', 'http://localhost:3000', { source: SITE }),
      f('vat', '12345678901'),
      f('email', 'mario.rossi@gmail.example'),
      f('phone', 'chiedi di Mario'),
      f('facebook', 'https://www.instagram.com/aurora'),
      f('instagram', 'https://www.instagram.com/'),
    ]);
    expect(bad).toMatchObject({ status: 'not_found', findings: [] });
  });

  it('la sicurezza la decide il codice: conta se il sito parla davvero del cliente', () => {
    expect(siteMatches('Pasticceria Aurora srl', 'La PASTICCERIA «Aurora»')).toBe('alta');
    expect(siteMatches('Pasticceria Aurora srl', 'Pasticceria Tramonto')).toBe('media');
    expect(siteMatches('Pasticceria Aurora srl', 'Idraulico')).toBe('bassa');
    expect(siteMatches('Pasticceria Aurora srl', null)).toBe('bassa');
    const of = (siteText: string | null) =>
      Object.fromEntries(
        web(
          [
            f('website', SITE, { source: SITE, score: 1 }),
            f('phone', '06 1234567', { score: 1 }),
            f('rating', '4,8 su 5', { source: 'https://www.guida.example/x', score: 0.8 }),
            f('hours', 'Lun-Sab', { source: 'https://www.guida.example/x', score: 0.3 }),
          ],
          { siteText },
        ).findings.map((x) => [x.field, x.confidence]),
      );
    expect(of('Pasticceria Aurora')).toEqual({
      website: 'alta',
      phone: 'alta',
      rating: 'media',
      hours: 'bassa',
    });
    expect(of(null)).toEqual({ website: 'bassa', phone: 'bassa', rating: 'media', hours: 'bassa' });
  });

  it('niente doppioni, niente che sia già in scheda, un massimo per voce', () => {
    const known = { ...client, website: SITE, competitors: [{ name: 'Dolce Forno' }] };
    const r = web(
      [
        f('website', SITE, { source: SITE }),
        f('service', 'torte su misura'),
        f('service', 'Catering'),
        f('service', 'CATERING!'),
        f('phone', '06 1234567'),
        f('phone', '06 7654321'),
        f('competitor', 'Dolce forno'),
        f('competitor', 'Pasticceria Aurora Srl'),
        f('competitor', 'Il Cannolo', { url: 'https://ilcannolo.example/?gclid=1' }),
      ],
      {},
      known,
    );
    expect(r.findings.map((x) => [x.id, x.value, x.url])).toEqual([
      ['service-1', 'Catering', null],
      ['phone', '06 1234567', null],
      ['competitor-1', 'Il Cannolo', 'https://ilcannolo.example'],
    ]);
  });

  it('più aziende con lo stesso nome: si chiede quale; una sola non è un dubbio', () => {
    const two = web([f('phone', '06 1')], {
      status: 'ambiguous',
      companies: [
        { name: 'Aurora', place: 'Roma', website: 'aurora-roma.example' },
        { name: 'Aurora', place: 'Bari\n(BA)', website: 'javascript:alert(1)' },
      ],
    });
    expect(two).toMatchObject({ status: 'ambiguous', findings: [] });
    expect(two.companies).toEqual([
      { name: 'Aurora', place: 'Roma', website: 'https://aurora-roma.example' },
      { name: 'Aurora', place: 'Bari (BA)', website: null },
    ]);
    expect(companyHint(two.companies[0] as never)).toBe('Aurora, Roma, https://aurora-roma.example');
    expect(web([], { status: 'ambiguous', companies: [{ name: 'Aurora' }] }).status).toBe('not_found');
  });

  it('un errore si spiega e non sembra «non c’è niente»', () => {
    expect(web([], { status: 'error', detail: 'tempo finito.' }).message).toBe(
      'Non sono riuscito a cercare sul web: tempo finito. Riprova tra poco.',
    );
    expect(web([]).message).toMatch(/Dammi un indizio/);
  });

  it('gli esempi passano dalle stesse regole', () => {
    const c = { ...client, name: 'Palestra Demo' };
    const r = finalizeWebResearch(sampleWebResearch(c), c);
    expect(r.status).toBe('ok');
    expect(r.findings.length).toBeGreaterThanOrEqual(10);
    expect(finalizeWebResearch(sampleWebResearch({ ...c, name: 'Bar Ambiguo' }), c).status).toBe('ambiguous');
    expect(finalizeWebResearch(sampleWebResearch({ ...c, name: 'Bar Ambiguo' }, 'Roma'), c).status).toBe(
      'ok',
    );
  });
});

describe('ciò che c’è già in GoHighLevel', () => {
  const AT = '2026-12-23T10:00:00.000Z';
  it('conta dalle risposte: totali, attivi, nomi, persone solo come numero', () => {
    const r = finalizeGhlWork('loc_demo_001', { status: 'ok', calls: sampleGhlCalls('Palestra Demo') }, AT);
    expect(ResearchGhl.parse(r)).toEqual(r);
    const w = r.work;
    if (!w) throw new Error('manca il lavoro');
    expect(w).toMatchObject({ locationName: 'Palestra Demo', contacts: 1240, openDeals: 35, wonDeals: 12 });
    expect(w.sections.map(ghlSectionText)).toEqual([
      '2 funnel',
      '1 sito',
      '3 workflow, 2 pubblicati',
      '1 modulo',
      '0 sondaggi',
      '1 calendario, 1 acceso',
      '1 pipeline',
      '2 modelli di email',
    ]);
    expect(ghlWorkSummary(w)).toBe(
      '2 funnel, 1 sito, 3 workflow, 1 modulo, 1 calendario, 1 pipeline, 2 modelli di email',
    );
    const m = ghlWorkMemory('Palestra Demo', w);
    expect(m.title).toBe('Cosa c’è già in GoHighLevel per Palestra Demo'.replace('’', "'"));
    expect(m.body).toContain(
      '- 3 workflow, 2 pubblicati: Benvenuto nuovo contatto; Promemoria appuntamento;',
    );
    expect(m.body).toContain('- sondaggi: nessuno');
    expect(m.body).toContain('1240 contatti, 35 trattative aperte, 12 vinte');
    expect(m.body).toContain("Letto dall'account il 2026-12-23");
  });

  it('cartelle e cancellati non contano; una lettura rifatta non raddoppia; il totale vince sulla pagina', () => {
    const page = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `Modulo ${i}` }));
    const w = finalizeGhlWork(
      'L1',
      {
        status: 'ok',
        calls: [
          { operationId: 'get-forms', query: {}, data: { forms: page(50), total: 73 } },
          { operationId: 'get-forms', query: { limit: '20' }, data: { forms: page(20), total: 73 } },
          {
            operationId: 'getFunnels',
            query: { type: 'funnel' },
            data: { funnels: [{ name: 'Vivo' }, { name: 'Via', deleted: true }] },
          },
          {
            operationId: 'list-email-templates',
            query: {},
            data: {
              items: [
                { name: 'Cartella', type: 'folder' },
                { name: 'Benvenuto', type: 'html' },
              ],
            },
          },
        ],
      },
      AT,
    ).work;
    expect(w?.sections.map((s) => [s.kind, s.count, s.names.length])).toEqual([
      ['funnel', 1, 1],
      ['modulo', 73, 30],
      ['email', 1, 1],
    ]);
    // ciò che non si è letto manca, non vale zero
    expect(w).toMatchObject({ contacts: null, openDeals: null });
  });

  it('senza nessun elenco è un errore o un connettore da collegare, mai «vuoto»', () => {
    const none = (status: 'ok' | 'needs_auth' | 'error', detail?: string) =>
      finalizeGhlWork('L1', { status, detail, calls: [] }, AT);
    expect(none('ok')).toMatchObject({ status: 'error', work: null });
    expect(none('needs_auth').message).toMatch(/ricollegalo/);
    expect(none('error', 'Servizio fermo.').message).toBe(
      'Non sono riuscito a leggere GoHighLevel: Servizio fermo. Riprova tra poco.',
    );
  });

  it('senza Location collegata propone quelle che gli somigliano', () => {
    const c = { externalId: 'loc_1', name: 'Aurora', url: null, score: 0.9, reason: 'nome' };
    const some = finalizeGhlLocations({ status: 'ok', message: '', candidates: [c] });
    expect(some).toMatchObject({
      work: null,
      locations: [c],
      message: expect.stringMatching(/uno di questi/),
    });
    // chi non c'entra niente non si propone
    const far = finalizeGhlLocations({ status: 'ok', message: '', candidates: [{ ...c, score: 0.2 }] });
    expect(far.locations).toEqual([]);
    expect(far.message).toMatch(/non ce n’è uno che gli somiglia/);
    expect(finalizeGhlLocations({ status: 'not_connected', message: '', candidates: [] }).message).toMatch(
      /collegalo/,
    );
  });
});

describe('guardia: letture brevi', () => {
  const rule = {
    tools: ['mcp__ghl__execute_operation'],
    operationIds: [...GHL_RESEARCH_OPERATIONS],
    locationIds: ['L1'],
    names: false,
    brief: true,
  };
  const reply = (op: string, data: unknown) =>
    JSON.parse(reduceGhlResponse(op, JSON.stringify(data), { names: false, brief: true }) as string);

  it('solo le dodici letture, solo su quella Location', () => {
    expect(isGhlReadRule(rule)).toBe(true);
    expect(isGhlReadRule({ ...rule, brief: 'sì' })).toBe(false);
    for (const operationId of GHL_RESEARCH_OPERATIONS)
      expect(ghlReadMismatch(rule, { operationId, locationId: 'L1' }), operationId).toBeNull();
    expect(
      ghlReadMismatch(rule, {
        operationId: 'count-contacts',
        locationId: 'L1',
        params: { body: { locationId: 'L1' } },
      }),
    ).toBeNull();
    for (const operationId of ['search-contacts-advanced', 'get-contact', 'create-post', 'search-users'])
      expect(ghlReadMismatch(rule, { operationId, locationId: 'L1' }), operationId).toMatch(
        /non nell'elenco/,
      );
    expect(ghlReadMismatch(rule, { operationId: 'get-workflow', locationId: 'L2' })).toMatch(/Location/);
  });

  it('delle trattative e dei contatti passa solo il totale', () => {
    const deals = reply('search-opportunity', {
      opportunities: [
        { id: 'o1', name: 'Mario Rossi', monetaryValue: 900, contact: { phone: '+39 333 0000000' } },
      ],
      meta: { total: 35, nextPageUrl: 'https://x.example' },
    });
    expect(deals).toEqual({ operationId: 'search-opportunity', data: { meta: { total: 35 } } });
    expect(reply('count-contacts', { count: 9, contacts: [{ email: 'a@b.example' }] }).data).toEqual({
      count: 9,
    });
  });

  it('la configurazione arriva a nomi e stato; un’operazione fuori elenco non arriva', () => {
    expect(
      reply('get-workflow', {
        workflows: [{ id: 'w', name: 'Benvenuto', status: 'published', createdAt: 'x', uiUrl: 'https://…' }],
      }).data,
    ).toEqual({ workflows: [{ name: 'Benvenuto', status: 'published' }] });
    expect(
      reply('get-location', {
        location: {
          id: 'L1',
          name: 'Aurora',
          email: 'a@b.example',
          phone: '+39 06',
          city: 'Roma',
          website: SITE,
        },
      }).data,
    ).toEqual({ location: { name: 'Aurora', city: 'Roma', website: SITE } });
    expect(
      reduceGhlResponse('get-contact', '{"contact":{"email":"a@b.example"}}', { names: true, brief: true }),
    ).toMatch(/risposta tolta/);
    // fuori dalla ricerca le letture di configurazione restano intere
    expect(reduceGhlResponse('get-workflow', '{"workflows":[]}', { names: false })).toBeNull();
  });
});

describe('dopo il sì della persona', () => {
  const found = web([
    f('website', SITE, { source: SITE }),
    f('description', 'Fa torte.'),
    f('service', 'Catering'),
    f('phone', '06 1234567'),
    f('competitor', 'Il Cannolo', { url: 'https://ilcannolo.example' }),
  ]).findings;
  const all = { accepted: found.map((x) => ({ id: x.id })) };

  it('sito, note, servizi e concorrenti vanno in scheda; il resto in memoria con la fonte', () => {
    const r = applyResearch(client, found, all, '2026-12-23');
    expect(r.accepted).toBe(5);
    expect(r.details).toEqual({ website: SITE, notes: 'Fa torte.' });
    expect(r.profile).toEqual({
      services: ['Torte su misura', 'Catering'],
      competitors: [{ name: 'Il Cannolo', website: 'https://ilcannolo.example' }],
    });
    expect(r.memory?.title).toBe('Dati pubblici di Pasticceria Aurora srl');
    expect(r.memory?.body).toContain(`- Telefono: 06 1234567 (fonte: ${SITE}/contatti)`);
    expect(r.memory?.body).not.toContain('Fa torte');
  });

  it('non tocca le note già scritte e segna ciò che è stato corretto', () => {
    const r = applyResearch(
      { ...client, description: 'Note mie' },
      found,
      { accepted: [{ id: 'description' }, { id: 'phone', value: '06 999' }, { id: 'inventato' }] },
      '2026-12-23',
    );
    expect(r).toMatchObject({ accepted: 2, details: {}, profile: {} });
    expect(r.memory?.body).toContain('- Cosa fa: Fa torte. (fonte:');
    expect(r.memory?.body).toContain('- Telefono: 06 999 (corretto da una persona)');
  });

  it('niente di giusto: non cambia nulla; un sito corretto male si dice', () => {
    expect(applyResearch(client, found, { accepted: [] }, '2026-12-23')).toEqual({
      details: {},
      profile: {},
      memory: null,
      accepted: 0,
    });
    expect(() =>
      applyResearch(client, found, { accepted: [{ id: 'website', value: 'il mio sito' }] }, '2026-12-23'),
    ).toThrow(/https/);
  });

  it('i servizi nuovi che non ci stanno restano fuori, quelli di prima no', () => {
    const many = Array.from({ length: 40 }, (_, i) => `Servizio ${i}`);
    expect(applyResearch({ ...client, services: many }, found, all, '2026-12-23').profile.services).toEqual(
      many,
    );
  });

  it('la memoria nuova archivia solo quella dello stesso tipo', async () => {
    const archived: string[] = [];
    const written: unknown[] = [];
    const entry = (id: string, tags: string[]) => ({ id, tags, rank: 1 }) as never;
    await saveResearchMemory(
      {
        search: async () => [entry('web', ['ricerca:web']), entry('ghl', ['ricerca:ghl']), entry('mia', [])],
        write: async (m) => {
          written.push(m);
          return { ...m, id: 'nuova' } as never;
        },
        archive: async (id) => {
          archived.push(id);
          return {} as never;
        },
      },
      'ghl',
      { workspaceId: 'w', clientId: 'c', author: { type: 'agent', agentSlug: 'alfred' } },
      { title: 'T', body: 'B' },
    );
    expect(written).toEqual([
      expect.objectContaining({ scope: 'client', clientId: 'c', tags: ['ricerca:ghl'] }),
    ]);
    expect(archived).toEqual(['ghl']);
  });

  it('si chiede conferma solo quando c’è qualcosa da confermare', () => {
    const base = { phase: 'fatto', webReviewedAt: null } as Pick<ClientResearch, 'phase' | 'webReviewedAt'>;
    const w = web([f('phone', '06 1234567')]);
    expect(isResearchToReview({ ...base, web: w })).toBe(true);
    expect(isResearchToReview({ ...base, web: { ...w, findings: [] } })).toBe(false);
    expect(isResearchToReview({ ...base, phase: 'cerco_web', web: w })).toBe(false);
    expect(isResearchToReview({ ...base, web: w, webReviewedAt: '2026-12-23T10:00:00.000Z' })).toBe(false);
    expect(isResearchToReview(null)).toBe(false);
  });
});
