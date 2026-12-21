/**
 * «Stile e lavori già fatti» di un cliente (decisioni 431-438): esempi (landing, email, altro) e la guida di stile
 * ricavata da un agente, salvata nella memoria del cliente. Modulo puro (niente Node): lo usano DB, computer e app.
 * Non è un contratto: i tipi vivono qui e nel repository di `@hq/db` (`style.ts`), come il cambio dell'account Claude.
 */

export const STYLE_EXAMPLE_KINDS = ['landing', 'email', 'altro'] as const;
export type StyleExampleKind = (typeof STYLE_EXAMPLE_KINDS)[number];

/** Da dove arriva l'esempio. `ghl` lo scrive solo il computer dopo la lettura in sola lettura della Location. */
export const STYLE_EXAMPLE_ORIGINS = ['link', 'testo', 'file', 'ghl'] as const;
export type StyleExampleOrigin = (typeof STYLE_EXAMPLE_ORIGINS)[number];

export const STYLE_RUN_PHASES = [
  'in_coda',
  'leggo_ghl',
  'leggo_esempi',
  'scrivo_guida',
  'fatto',
  'errore',
  'annullato',
] as const;
export type StyleRunPhase = (typeof STYLE_RUN_PHASES)[number];
export const STYLE_RUN_OPEN_PHASES: readonly StyleRunPhase[] = [
  'in_coda',
  'leggo_ghl',
  'leggo_esempi',
  'scrivo_guida',
];
export const isStyleRunOpen = (phase: StyleRunPhase): boolean => STYLE_RUN_OPEN_PHASES.includes(phase);

/** Esito della lettura da GHL (null = non chiesta). */
export const STYLE_GHL_STATUSES = ['ok', 'not_connected', 'needs_auth', 'no_location', 'error'] as const;
export type StyleGhlStatus = (typeof STYLE_GHL_STATUSES)[number];

/** Limiti: il DB applica quelli marcati, app e computer tutti. */
export const STYLE_LIMITS = {
  /** DB: esempi per cliente (quelli da GHL compresi). */
  maxExamplesPerClient: 40,
  /** DB: esempi che una lettura da GHL può aggiungere (sostituiscono i precedenti da GHL). */
  maxGhlExamples: 20,
  /** DB: titolo e nota. */
  maxTitle: 120,
  maxNote: 300,
  /** DB: indirizzo di una pagina pubblica. */
  maxUrl: 500,
  /** DB: testo incollato o letto da un file di testo/HTML (le landing in HTML sono lunghe). */
  maxContentChars: 200_000,
  /** DB e bucket: byte di un PDF o di un'immagine caricati. */
  maxFileBytes: 20 * 1024 * 1024,
  /** App: file di testo letti nel browser (HTML, .eml, .txt, .md). */
  maxTextFileBytes: 2 * 1024 * 1024,
  /** Computer: lettura di una pagina pubblica. */
  fetch: { maxBytes: 2 * 1024 * 1024, timeoutMs: 15_000, maxRedirects: 3 },
  /** Computer: testo di un esempio passato a Claude (il resto si ignora). */
  maxCharsPerExample: 8_000,
  /** Computer: testo totale degli esempi in una lettura (una sola chiamata a Claude). */
  maxCharsTotal: 90_000,
  /** DB: testo della guida salvata in memoria. */
  maxGuideChars: 12_000,
} as const;

/** Tag delle voci di memoria della guida: `stile:guida` la ritrova, `origine:storico` la tiene tra i dati esterni. */
export const STYLE_GUIDE_TAG = 'stile:guida';
export const STYLE_ORIGIN_TAG = 'origine:stile';
/** Personaggio del catalogo che firma la guida (landing, funnel ed email). */
export const STYLE_GUIDE_AGENT = 'stephen-strange';
/** Valore di `payload.mode` del job `history_import` che prepara la guida (nessun tipo di job nuovo). */
export const STYLE_JOB_MODE = 'stile';

export const STYLE_KIND_LABEL: Record<StyleExampleKind, string> = {
  landing: 'Landing page',
  email: 'Email',
  altro: 'Altro materiale',
};

export const STYLE_PHASE_LABEL: Record<StyleRunPhase, string> = {
  in_coda: 'In coda: aspetta il tuo computer HQ',
  leggo_ghl: 'Leggo da GoHighLevel il lavoro già fatto…',
  leggo_esempi: 'Leggo gli esempi…',
  scrivo_guida: 'Scrivo la guida di stile…',
  fatto: 'Guida pronta',
  errore: 'Non riuscita',
  annullato: 'Annullata',
};
