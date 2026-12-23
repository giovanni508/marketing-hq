import type { ModelsSpec } from '../contracts/agent.ts';
import type { Phase1Status } from '../contracts/common.ts';
import { MANIFEST_PHASE1 } from './phase1.ts';

/**
 * Catalogo dei 19 agenti di HQ Lab per frontend, seed e chat.
 * I manifest in `agents/<slug>/agent.json` devono restare coerenti con questi valori (test in `agents/test`).
 * Lo stato di Fase 1 (`phase1`) NON si scrive qui: viene dai manifest attraverso `phase1.ts`, generato con
 * `pnpm --filter @hq/core catalog:phase1` (decisione 119); un test fallisce se il file non corrisponde ai manifest.
 * Colori: palette distinta, contrasto ≥ 4.5:1 sul fondo della Caverna (#0B0F14).
 */
/** Tono dei messaggi di chat di un eroe (frasi pronte del narratore in `packages/core/src/chat/phrases.ts`). */
export type HeroTone = 'energico' | 'caloroso' | 'ordinato' | 'riflessivo' | 'tecnico' | 'concreto';

/** Eroe originale della postazione (decisione 96): il nome che compare in Caverna e in chat. */
export interface AgentHero {
  /** Nome dell'eroe originale, es. "Kai" (mai il nome del supereroe omonimo). */
  name: string;
  tone: HeroTone;
  /** Voce in breve, per chi scrive i prompt e la UI. */
  voice: string;
}

export interface AgentCatalogEntry {
  slug: string;
  name: string;
  /** Eroe originale e tono in chat (contratti 1.2). */
  hero: AgentHero;
  role: string;
  color: string;
  station: { slug: string; label: string };
  /** Oggetto di scena del personaggio 3D (originale, niente simboli Marvel/DC). */
  prop: string;
  models: ModelsSpec;
  /** Dai manifest (`phase1.ts`): un agente senza manifest è "in arrivo". */
  phase1: Phase1Status;
  /** Cartella Drive di default degli output (null = non scrive su Drive). */
  outputFolder: string | null;
  connectors: { required: string[]; optional: string[] };
  /** Agente di sistema (non lavora per un cliente specifico). */
  system: boolean;
}

/** Sfondo di riferimento della Caverna per il contrasto dei colori. */
export const CAVE_BACKGROUND = '#0A0C1C';

const m = (draft: 'opus' | 'sonnet' | 'haiku', critique: 'opus' | 'sonnet' | 'haiku' | null): ModelsSpec => ({
  default: draft,
  draft,
  critique,
  escalation: 'opus',
  light: 'haiku',
});

const ENTRIES: ReadonlyArray<Omit<AgentCatalogEntry, 'phase1'>> = [
  {
    slug: 'bruce-wayne',
    name: 'Bruce Wayne',
    hero: { name: 'Teo', tone: 'riflessivo', voice: 'attento e investigativo, nota i dettagli' },
    role: 'Analisi concorrenza',
    color: '#A8B3C2',
    station: { slug: 'osservatorio', label: 'Osservatorio' },
    prop: 'Lente d\u2019ingrandimento e taccuino di appunti',
    models: m('sonnet', 'opus'),
    outputFolder: '03_Marketing/Analisi concorrenza',
    connectors: { required: ['meta-ads'], optional: [] },
    system: false,
  },
  {
    slug: 'tony-stark',
    name: 'Tony Stark',
    hero: { name: 'Kai', tone: 'energico', voice: 'creativo ed energico, pieno di idee' },
    role: 'Annunci e creatività',
    color: '#E63946',
    station: { slug: 'officina', label: 'Officina' },
    prop: 'Tavoletta grafica con stilo',
    models: m('opus', 'opus'),
    outputFolder: '03_Marketing/Ads Meta',
    connectors: { required: ['meta-ads'], optional: ['muapi', 'higgsfield'] },
    system: false,
  },
  {
    slug: 'clark-kent',
    name: 'Clark Kent',
    hero: { name: 'Nilo', tone: 'caloroso', voice: 'caloroso e gentile, mette le persone al centro' },
    role: 'Recensioni',
    color: '#5577F1',
    station: { slug: 'redazione', label: 'Redazione' },
    prop: 'Taccuino da cronista e penna',
    models: m('sonnet', 'sonnet'),
    outputFolder: '06_Report',
    connectors: { required: ['ghl'], optional: ['google-business'] },
    system: false,
  },
  {
    slug: 'peter-parker',
    name: 'Peter Parker',
    hero: { name: 'Lin', tone: 'energico', voice: 'curioso e veloce, ama il web' },
    role: 'Sito e SEO',
    color: '#86EADB',
    station: { slug: 'laboratorio-web', label: 'Laboratorio web' },
    prop: 'Portatile con grafici di posizionamento',
    models: m('sonnet', 'sonnet'),
    outputFolder: '05_Sito e SEO',
    connectors: { required: [], optional: [] },
    system: false,
  },
  {
    slug: 'wanda-maximoff',
    name: 'Wanda Maximoff',
    hero: { name: 'Sole', tone: 'energico', voice: 'solare e creativa' },
    role: 'Social e piano editoriale',
    color: '#F155E9',
    station: { slug: 'studio-social', label: 'Studio social' },
    prop: 'Megafono e calendario editoriale',
    models: m('sonnet', 'opus'),
    outputFolder: '04_Social/Piani editoriali',
    connectors: { required: ['meta-ads'], optional: ['ghl', 'muapi', 'higgsfield'] },
    system: false,
  },
  {
    slug: 'kara-danvers',
    name: 'Kara Danvers',
    hero: { name: 'Pia', tone: 'caloroso', voice: 'socievole, vicina alla community' },
    role: 'Community e reel',
    color: '#EA86C5',
    station: { slug: 'piazza', label: 'Piazza' },
    prop: 'Smartphone su stabilizzatore',
    models: m('sonnet', 'opus'),
    outputFolder: '04_Social',
    connectors: { required: ['meta-ads'], optional: ['ghl', 'muapi', 'higgsfield'] },
    system: false,
  },
  {
    slug: 'bruce-banner',
    name: 'Bruce Banner',
    hero: { name: 'Gus', tone: 'tecnico', voice: 'calmo, parla con i numeri' },
    role: 'KPI e redditività',
    color: '#65F155',
    station: { slug: 'sala-numeri', label: 'Sala numeri' },
    prop: 'Calcolatrice e grafico a barre olografico',
    models: m('sonnet', 'opus'),
    outputFolder: '06_Report',
    connectors: { required: ['meta-ads', 'ghl'], optional: ['google-drive'] },
    system: false,
  },
  {
    slug: 'steve-rogers',
    name: 'Steve Rogers',
    hero: { name: 'Rio', tone: 'caloroso', voice: 'disponibile e affidabile' },
    role: 'Assistenza clienti',
    color: '#86BBEA',
    station: { slug: 'sportello', label: 'Sportello' },
    prop: 'Cuffie con microfono da operatore',
    models: m('sonnet', 'sonnet'),
    outputFolder: null,
    connectors: { required: ['ghl'], optional: [] },
    system: false,
  },
  {
    slug: 'natasha-romanoff',
    name: 'Natasha Romanoff',
    hero: { name: 'Vera', tone: 'ordinato', voice: 'precisa e discreta' },
    role: 'Preventivi e fatture',
    color: '#F15587',
    station: { slug: 'cassaforte', label: 'Cassaforte' },
    prop: 'Fattura e penna stilografica',
    models: m('sonnet', 'opus'),
    outputFolder: '07_Preventivi e fatture',
    connectors: { required: ['ghl'], optional: ['google-drive'] },
    system: false,
  },
  {
    slug: 'dinah-lance',
    name: 'Dinah Lance',
    hero: { name: 'Eco', tone: 'caloroso', voice: 'espressiva, attenta al tono di voce' },
    role: 'Voce',
    color: '#A66FF4',
    station: { slug: 'studio-voce', label: 'Studio voce' },
    prop: 'Cuffie da studio e microfono a condensatore',
    models: m('sonnet', 'sonnet'),
    outputFolder: '08_Audio e voce',
    // ElevenLabs facoltativo finché voiceover e vocali sono in arrivo: la configurazione (#38) non lo usa (decisione 132)
    connectors: { required: [], optional: ['elevenlabs', 'ghl'] },
    system: false,
  },
  {
    slug: 'charles-xavier',
    name: 'Charles Xavier',
    hero: { name: 'Mira', tone: 'ordinato', voice: 'ordinata e mattiniera' },
    role: 'Briefing',
    color: '#EAE586',
    station: { slug: 'sala-briefing', label: 'Sala briefing' },
    prop: 'Tablet con agenda del giorno',
    models: m('sonnet', 'sonnet'),
    outputFolder: '06_Report/Briefing',
    connectors: {
      required: [],
      optional: ['ghl', 'meta-ads', 'google-calendar', 'google-drive', 'gmail'],
    },
    system: false,
  },
  {
    slug: 'oliver-queen',
    name: 'Oliver Queen',
    hero: { name: 'Dario', tone: 'concreto', voice: 'mirato, va dritto al punto' },
    role: 'Budget annunci',
    color: '#C8F155',
    station: { slug: 'plancia-budget', label: 'Plancia budget' },
    prop: 'Mirino e cursori di regolazione',
    models: m('sonnet', 'opus'),
    outputFolder: '03_Marketing/Ads Meta',
    connectors: { required: ['meta-ads'], optional: [] },
    system: false,
  },
  {
    slug: 'barry-allen',
    name: 'Barry Allen',
    hero: { name: 'Nina', tone: 'concreto', voice: 'rapida e pratica' },
    role: 'Lavori d\u2019ufficio',
    color: '#F1B855',
    station: { slug: 'ufficio', label: 'Ufficio' },
    prop: 'Pila di cartelline e timbro',
    models: m('haiku', 'sonnet'),
    outputFolder: null,
    connectors: { required: ['gmail'], optional: ['google-drive', 'ghl'] },
    system: false,
  },
  {
    slug: 'diana-prince',
    name: 'Diana Prince',
    hero: { name: 'Ada', tone: 'ordinato', voice: 'gentile e precisa con le parole' },
    role: 'Traduzioni',
    color: '#9086EA',
    station: { slug: 'biblioteca-lingue', label: 'Biblioteca delle lingue' },
    prop: 'Dizionario e glossario a schede',
    models: m('sonnet', 'sonnet'),
    outputFolder: '03_Marketing',
    connectors: { required: [], optional: [] },
    system: false,
  },
  {
    slug: 'victor-stone',
    name: 'Victor Stone',
    hero: { name: 'Bit', tone: 'tecnico', voice: 'tecnico e asciutto' },
    role: 'Connessioni',
    color: '#55DAF1',
    station: { slug: 'sala-macchine', label: 'Sala macchine' },
    prop: 'Tester di rete con cavi',
    models: m('haiku', null),
    outputFolder: '06_Report',
    connectors: { required: [], optional: [] },
    system: true,
  },
  {
    slug: 'stephen-strange',
    name: 'Stephen Strange',
    hero: { name: 'Iris', tone: 'riflessivo', voice: 'metodica, ragiona per passaggi' },
    role: 'Landing, funnel ed email',
    color: '#CF86EA',
    station: { slug: 'atelier-funnel', label: 'Atelier funnel' },
    prop: 'Lavagna con schema di funnel',
    models: m('opus', 'opus'),
    outputFolder: '05_Sito e SEO',
    connectors: { required: [], optional: ['ghl'] },
    system: false,
  },
  {
    slug: 'giovanni',
    name: 'Giovanni',
    hero: { name: 'Bruno', tone: 'concreto', voice: 'costruttore concreto' },
    role: 'Costruttore GHL',
    color: '#EAA586',
    station: { slug: 'cantiere-ghl', label: 'Cantiere GHL' },
    prop: 'Cassetta degli attrezzi e casco da cantiere',
    models: m('sonnet', 'opus'),
    outputFolder: null,
    connectors: { required: ['ghl'], optional: [] },
    system: false,
  },
  {
    slug: 'nick-fury',
    name: 'Nick Fury',
    hero: { name: 'Zeno', tone: 'concreto', voice: 'regista sintetico, coordina la squadra' },
    role: 'Orchestratore',
    color: '#DDE3EA',
    station: { slug: 'ponte-di-comando', label: 'Ponte di comando' },
    prop: 'Tavolo tattico con pedine',
    models: m('sonnet', 'opus'),
    outputFolder: null,
    connectors: { required: [], optional: ['google-drive'] },
    system: true,
  },
  {
    slug: 'alfred',
    name: 'Alfred',
    hero: { name: 'Orso', tone: 'riflessivo', voice: 'riflessivo, impara da ogni run' },
    role: 'Apprendimento e classificazione',
    color: '#55F1A8',
    station: { slug: 'archivio', label: 'Archivio' },
    prop: 'Registro rilegato e lente da archivista',
    models: m('opus', 'opus'),
    outputFolder: null,
    connectors: { required: [], optional: ['google-drive'] },
    system: true,
  },
];

export const AGENT_CATALOG: readonly AgentCatalogEntry[] = ENTRIES.map((a) => ({
  ...a,
  phase1: MANIFEST_PHASE1.agents[a.slug] ?? 'coming_soon',
}));

export type AgentSlug = (typeof AGENT_CATALOG)[number]['slug'];

const bySlug = new Map(AGENT_CATALOG.map((a) => [a.slug, a]));

export function getAgent(slug: string): AgentCatalogEntry | undefined {
  return bySlug.get(slug);
}

/** Nome dell'eroe di un agente ("Kai"); per uno slug sconosciuto, lo slug stesso. */
export function heroNameOf(slug: string): string {
  return bySlug.get(slug)?.hero.name ?? slug;
}

/** Agenti attivi in Fase 1 (gli altri sono visibili e spenti, "in arrivo"). */
export const PHASE1_ACTIVE_AGENTS = AGENT_CATALOG.filter((a) => a.phase1 === 'active').map((a) => a.slug);
