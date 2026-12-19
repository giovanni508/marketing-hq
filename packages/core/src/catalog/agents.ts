import type { ModelsSpec } from '../contracts/agent.ts';
import type { Phase1Status } from '../contracts/common.ts';

/**
 * Catalogo dei 19 agenti di HQ Lab.
 * Fonte unica per frontend e prompt-engineer finché non esistono i manifest in `agents/<slug>/agent.json`;
 * poi i manifest devono restare coerenti con questi valori (test in @hq/core).
 * Colori: palette distinta, contrasto ≥ 4.5:1 sul fondo della Caverna (#0B0F14).
 */
export interface AgentCatalogEntry {
  slug: string;
  name: string;
  role: string;
  color: string;
  station: { slug: string; label: string };
  /** Oggetto di scena del personaggio 3D (originale, niente simboli Marvel/DC). */
  prop: string;
  models: ModelsSpec;
  phase1: Phase1Status;
  /** Cartella Drive di default degli output (null = non scrive su Drive). */
  outputFolder: string | null;
  connectors: { required: string[]; optional: string[] };
  /** Agente di sistema (non lavora per un cliente specifico). */
  system: boolean;
}

/** Sfondo di riferimento della Caverna per il contrasto dei colori. */
export const CAVE_BACKGROUND = '#0B0F14';

const m = (draft: 'opus' | 'sonnet' | 'haiku', critique: 'opus' | 'sonnet' | 'haiku' | null): ModelsSpec => ({
  default: draft,
  draft,
  critique,
  escalation: 'opus',
  light: 'haiku',
});

export const AGENT_CATALOG: readonly AgentCatalogEntry[] = [
  {
    slug: 'bruce-wayne',
    name: 'Bruce Wayne',
    role: 'Analisi concorrenza',
    color: '#A8B3C2',
    station: { slug: 'osservatorio', label: 'Osservatorio' },
    prop: 'Lente d\u2019ingrandimento e taccuino di appunti',
    models: m('sonnet', 'opus'),
    phase1: 'coming_soon',
    outputFolder: '03_Marketing/Analisi concorrenza',
    connectors: { required: ['meta-ads'], optional: [] },
    system: false,
  },
  {
    slug: 'tony-stark',
    name: 'Tony Stark',
    role: 'Annunci e creatività',
    color: '#F15555',
    station: { slug: 'officina', label: 'Officina' },
    prop: 'Tavoletta grafica con stilo',
    models: m('opus', 'opus'),
    phase1: 'active',
    outputFolder: '03_Marketing/Ads Meta',
    connectors: { required: ['meta-ads'], optional: ['muapi', 'higgsfield'] },
    system: false,
  },
  {
    slug: 'clark-kent',
    name: 'Clark Kent',
    role: 'Recensioni',
    color: '#5577F1',
    station: { slug: 'redazione', label: 'Redazione' },
    prop: 'Taccuino da cronista e penna',
    models: m('sonnet', 'sonnet'),
    phase1: 'active',
    outputFolder: '06_Report',
    connectors: { required: ['ghl'], optional: ['google-business'] },
    system: false,
  },
  {
    slug: 'peter-parker',
    name: 'Peter Parker',
    role: 'Sito e SEO',
    color: '#86EADB',
    station: { slug: 'laboratorio-web', label: 'Laboratorio web' },
    prop: 'Portatile con grafici di posizionamento',
    models: m('sonnet', 'sonnet'),
    phase1: 'coming_soon',
    outputFolder: '05_Sito e SEO',
    connectors: { required: [], optional: [] },
    system: false,
  },
  {
    slug: 'wanda-maximoff',
    name: 'Wanda Maximoff',
    role: 'Social e piano editoriale',
    color: '#F155E9',
    station: { slug: 'studio-social', label: 'Studio social' },
    prop: 'Megafono e calendario editoriale',
    models: m('sonnet', 'opus'),
    phase1: 'coming_soon',
    outputFolder: '04_Social/Piani editoriali',
    connectors: { required: ['meta-ads'], optional: ['muapi', 'higgsfield'] },
    system: false,
  },
  {
    slug: 'kara-danvers',
    name: 'Kara Danvers',
    role: 'Community e reel',
    color: '#EA86C5',
    station: { slug: 'piazza', label: 'Piazza' },
    prop: 'Smartphone su stabilizzatore',
    models: m('sonnet', 'opus'),
    phase1: 'coming_soon',
    outputFolder: '04_Social',
    connectors: { required: ['meta-ads'], optional: ['muapi', 'higgsfield'] },
    system: false,
  },
  {
    slug: 'bruce-banner',
    name: 'Bruce Banner',
    role: 'KPI e redditività',
    color: '#65F155',
    station: { slug: 'sala-numeri', label: 'Sala numeri' },
    prop: 'Calcolatrice e grafico a barre olografico',
    models: m('sonnet', 'opus'),
    phase1: 'coming_soon',
    outputFolder: '06_Report',
    connectors: { required: ['meta-ads', 'ghl'], optional: ['google-drive'] },
    system: false,
  },
  {
    slug: 'steve-rogers',
    name: 'Steve Rogers',
    role: 'Assistenza clienti',
    color: '#86BBEA',
    station: { slug: 'sportello', label: 'Sportello' },
    prop: 'Cuffie con microfono da operatore',
    models: m('sonnet', 'sonnet'),
    phase1: 'coming_soon',
    outputFolder: null,
    connectors: { required: ['ghl'], optional: [] },
    system: false,
  },
  {
    slug: 'natasha-romanoff',
    name: 'Natasha Romanoff',
    role: 'Preventivi e fatture',
    color: '#F15587',
    station: { slug: 'cassaforte', label: 'Cassaforte' },
    prop: 'Fattura e penna stilografica',
    models: m('sonnet', 'opus'),
    phase1: 'coming_soon',
    outputFolder: '07_Preventivi e fatture',
    connectors: { required: ['ghl'], optional: ['google-drive'] },
    system: false,
  },
  {
    slug: 'dinah-lance',
    name: 'Dinah Lance',
    role: 'Voce',
    color: '#A66FF4',
    station: { slug: 'studio-voce', label: 'Studio voce' },
    prop: 'Cuffie da studio e microfono a condensatore',
    models: m('sonnet', 'sonnet'),
    phase1: 'coming_soon',
    outputFolder: '08_Audio e voce',
    connectors: { required: ['elevenlabs'], optional: ['ghl'] },
    system: false,
  },
  {
    slug: 'charles-xavier',
    name: 'Charles Xavier',
    role: 'Briefing',
    color: '#EAE586',
    station: { slug: 'sala-briefing', label: 'Sala briefing' },
    prop: 'Tablet con agenda del giorno',
    models: m('sonnet', 'sonnet'),
    phase1: 'active',
    outputFolder: '06_Report/Briefing',
    connectors: { required: ['google-drive'], optional: ['ghl', 'meta-ads', 'google-calendar', 'gmail'] },
    system: false,
  },
  {
    slug: 'oliver-queen',
    name: 'Oliver Queen',
    role: 'Budget annunci',
    color: '#C8F155',
    station: { slug: 'plancia-budget', label: 'Plancia budget' },
    prop: 'Mirino e cursori di regolazione',
    models: m('sonnet', 'opus'),
    phase1: 'coming_soon',
    outputFolder: '03_Marketing/Ads Meta',
    connectors: { required: ['meta-ads'], optional: [] },
    system: false,
  },
  {
    slug: 'barry-allen',
    name: 'Barry Allen',
    role: 'Lavori d\u2019ufficio',
    color: '#F1B855',
    station: { slug: 'ufficio', label: 'Ufficio' },
    prop: 'Pila di cartelline e timbro',
    models: m('haiku', 'sonnet'),
    phase1: 'coming_soon',
    outputFolder: null,
    connectors: { required: ['gmail'], optional: ['google-drive', 'ghl'] },
    system: false,
  },
  {
    slug: 'diana-prince',
    name: 'Diana Prince',
    role: 'Traduzioni',
    color: '#9086EA',
    station: { slug: 'biblioteca-lingue', label: 'Biblioteca delle lingue' },
    prop: 'Dizionario e glossario a schede',
    models: m('sonnet', 'sonnet'),
    phase1: 'coming_soon',
    outputFolder: '03_Marketing',
    connectors: { required: [], optional: [] },
    system: false,
  },
  {
    slug: 'victor-stone',
    name: 'Victor Stone',
    role: 'Connessioni',
    color: '#55DAF1',
    station: { slug: 'sala-macchine', label: 'Sala macchine' },
    prop: 'Tester di rete con cavi',
    models: m('haiku', null),
    phase1: 'active',
    outputFolder: '06_Report',
    connectors: { required: [], optional: [] },
    system: true,
  },
  {
    slug: 'stephen-strange',
    name: 'Stephen Strange',
    role: 'Landing, funnel ed email',
    color: '#CF86EA',
    station: { slug: 'atelier-funnel', label: 'Atelier funnel' },
    prop: 'Lavagna con schema di funnel',
    models: m('opus', 'opus'),
    phase1: 'coming_soon',
    outputFolder: '05_Sito e SEO',
    connectors: { required: [], optional: ['ghl'] },
    system: false,
  },
  {
    slug: 'giovanni',
    name: 'Giovanni',
    role: 'Costruttore GHL',
    color: '#EAA586',
    station: { slug: 'cantiere-ghl', label: 'Cantiere GHL' },
    prop: 'Cassetta degli attrezzi e casco da cantiere',
    models: m('sonnet', 'opus'),
    phase1: 'coming_soon',
    outputFolder: null,
    connectors: { required: ['ghl'], optional: [] },
    system: false,
  },
  {
    slug: 'nick-fury',
    name: 'Nick Fury',
    role: 'Orchestratore',
    color: '#DDE3EA',
    station: { slug: 'ponte-di-comando', label: 'Ponte di comando' },
    prop: 'Tavolo tattico con pedine',
    models: m('sonnet', 'opus'),
    phase1: 'coming_soon',
    outputFolder: null,
    connectors: { required: [], optional: ['google-drive'] },
    system: true,
  },
  {
    slug: 'alfred',
    name: 'Alfred',
    role: 'Apprendimento e classificazione',
    color: '#55F1A8',
    station: { slug: 'archivio', label: 'Archivio' },
    prop: 'Registro rilegato e lente da archivista',
    models: m('opus', 'opus'),
    phase1: 'active',
    outputFolder: null,
    connectors: { required: [], optional: ['google-drive'] },
    system: true,
  },
];

export type AgentSlug = (typeof AGENT_CATALOG)[number]['slug'];

const bySlug = new Map(AGENT_CATALOG.map((a) => [a.slug, a]));

export function getAgent(slug: string): AgentCatalogEntry | undefined {
  return bySlug.get(slug);
}

/** Agenti attivi in Fase 1 (gli altri sono visibili e spenti, "in arrivo"). */
export const PHASE1_ACTIVE_AGENTS = AGENT_CATALOG.filter((a) => a.phase1 === 'active').map((a) => a.slug);
