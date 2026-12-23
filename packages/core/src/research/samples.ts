import type { GhlWorkCall } from './ghl.ts';
import type { RawWebResearch, ResearchClient } from './web.ts';

/** Dati di esempio per la simulazione, i dati finti dell'app e le prove: credibili ma inventati (domini `.example`). */

const slugOf = (name: string): string =>
  name
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '') || 'cliente';

export function sampleWebResearch(
  client: Pick<ResearchClient, 'name' | 'website'>,
  hint?: string | null,
): RawWebResearch {
  const slug = slugOf(client.name);
  // con «ambiguo» nel nome si prova la scelta tra più aziende; con un indizio si trova quella giusta
  if (/ambigu/i.test(client.name) && !hint)
    return {
      status: 'ambiguous',
      findings: [],
      companies: [
        { name: client.name, place: 'Roma', website: `https://www.${slug}-roma.example` },
        { name: client.name, place: 'Bologna', website: `https://www.${slug}-bologna.example` },
      ],
      pages: [{ url: `https://www.${slug}-roma.example` }],
    };
  const site = client.website ?? `https://www.${slug}.example`;
  const guide = 'https://www.guidalocale.example/roma';
  return {
    status: 'ok',
    findings: [
      { field: 'website', value: site, source: site, score: 0.95 },
      {
        field: 'description',
        value: `${client.name} lavora a Roma dal 2011, con prenotazione online e consegna in zona.`,
        source: `${site}/chi-siamo`,
        score: 0.9,
      },
      { field: 'service', value: 'Consulenza gratuita', source: `${site}/servizi`, score: 0.9 },
      { field: 'service', value: 'Abbonamento mensile', source: `${site}/servizi`, score: 0.9 },
      { field: 'address', value: 'Via degli Esempi 12, 00100 Roma', source: `${site}/contatti`, score: 0.9 },
      {
        field: 'hours',
        value: 'Dal lunedì al sabato, dalle 9 alle 19',
        source: `${site}/contatti`,
        score: 0.8,
      },
      { field: 'phone', value: '06 0000 0000', source: `${site}/contatti`, score: 0.9 },
      { field: 'email', value: `info@${slug}.example`, source: `${site}/contatti`, score: 0.9 },
      { field: 'instagram', value: `https://www.instagram.com/${slug}`, source: site, score: 0.8 },
      { field: 'rating', value: '4,6 su 5 con 212 recensioni', source: guide, score: 0.8 },
      {
        field: 'competitor',
        value: 'Concorrente di Esempio',
        url: 'https://www.concorrente.example',
        source: guide,
        score: 0.5,
      },
    ],
    companies: [],
    pages: [{ url: site }, { url: guide }],
    siteText: `Benvenuti da ${client.name}`,
  };
}

/** Le risposte di una Location con un po' di lavoro già fatto. */
export function sampleGhlCalls(name: string): GhlWorkCall[] {
  const named = (names: string[], over: Record<string, unknown> = {}) =>
    names.map((n, i) => ({ id: `${slugOf(n)}${i}`, name: n, ...over }));
  return [
    { operationId: 'get-location', query: {}, data: { location: { name, city: 'Roma' } } },
    {
      operationId: 'getFunnels',
      query: { type: 'funnel' },
      data: { funnels: named(['Prova gratuita', 'Open day']), count: 2 },
    },
    {
      operationId: 'getFunnels',
      query: { type: 'website' },
      data: { funnels: named(['Sito 2025']), count: 1 },
    },
    {
      operationId: 'get-workflow',
      query: {},
      data: {
        workflows: [
          ...named(['Benvenuto nuovo contatto', 'Promemoria appuntamento'], { status: 'published' }),
          ...named(['Recupero chi non risponde'], { status: 'draft' }),
        ],
      },
    },
    { operationId: 'get-forms', query: {}, data: { forms: named(['Richiesta informazioni']), total: 1 } },
    { operationId: 'get-surveys', query: {}, data: { surveys: [], total: 0 } },
    {
      operationId: 'get-calendars',
      query: {},
      data: { calendars: named(['Prima visita'], { isActive: true }) },
    },
    { operationId: 'get-pipelines', query: {}, data: { pipelines: named(['Nuovi clienti']) } },
    {
      operationId: 'list-email-templates',
      query: {},
      data: { items: named(['Benvenuto', 'Promo di stagione'], { type: 'template' }), total: 2 },
    },
    { operationId: 'count-contacts', query: {}, data: { count: 1240 } },
    { operationId: 'search-opportunity', query: { status: 'open' }, data: { meta: { total: 35 } } },
    { operationId: 'search-opportunity', query: { status: 'won' }, data: { meta: { total: 12 } } },
  ];
}
