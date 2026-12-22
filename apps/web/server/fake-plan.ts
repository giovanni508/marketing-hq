import { AGENT_CATALOG, type AgentRunOutputInput, AUTOMATION_CATALOG, type JsonObject } from '@hq/core';

/**
 * Piano di Zeno (Nick Fury) del Claude finto: una bozza `catena` con `passi[]` presi dal catalogo (solo agenti e
 * automazioni attive in Fase 1), scelti da parole chiave dell'ordine. Il testo dell'ordine è un dato: finisce solo
 * nell'obiettivo (ripulito e tagliato), non cambia mai le regole del piano (nessun passo di spesa o pubblicazione, ogni
 * passo con la sua approvazione, niente parte prima dell'ok del Capo al piano).
 */
type Draft = NonNullable<AgentRunOutputInput['drafts']>[number];

const ROUTES: Array<{ re: RegExp; ids: string[] }> = [
  {
    re: /recension|review|reputazion/i,
    ids: [
      'clark-kent.report-reputazione',
      'clark-kent.richiesta-recensioni',
      'clark-kent.risposta-recensioni',
    ],
  },
  {
    re: /annunc|\bads?\b|meta|campagn|promo|lead|prove|prova/i,
    ids: ['bruce-wayne.analisi-gap-opportunita', 'tony-stark.pacchetto-annunci'],
  },
  { re: /concorrent/i, ids: ['bruce-wayne.report-concorrenti'] },
  { re: /landing|pagina di atterraggio/i, ids: ['stephen-strange.landing-page'] },
  { re: /funnel/i, ids: ['stephen-strange.funnel-completo'] },
  { re: /e-?mail|newsletter|sequenz/i, ids: ['stephen-strange.email-e-sequenze'] },
  { re: /social|editorial|\bpost\b/i, ids: ['wanda-maximoff.piano-editoriale'] },
  { re: /\breel\b/i, ids: ['kara-danvers.trend-concept-reel'] },
  { re: /report|kpi|numeri|andamento|redditivit/i, ids: ['bruce-banner.report-mensile-kpi'] },
  { re: /briefing|agenda|mattin|riepilog|settiman/i, ids: ['charles-xavier.riepilogo-settimanale'] },
  { re: /connession|salute|health/i, ids: ['victor-stone.report-connessioni'] },
];
const FALLBACK = ['bruce-wayne.analisi-gap-opportunita', 'charles-xavier.riepilogo-settimanale'];

const MAX_STEPS = 6;
const clean = (s: string, max: number): string => {
  const one = s
    .replace(/^\s*\[Cliente:[^\]]*\]\s*/i, '')
    // biome-ignore lint/suspicious/noControlCharactersInRegex: tolgo proprio i caratteri di controllo
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = [...one];
  return chars.length > max
    ? `${chars
        .slice(0, max - 1)
        .join('')
        .trimEnd()}…`
    : one;
};

const LEVEL_LABEL = { read: 'lettura', draft: 'bozza', action: 'azione', spend: 'spesa' } as const;

/** Passi del piano per un ordine: sempre almeno uno, mai più di `MAX_STEPS`, nessuno spende o pubblica. */
export function fakePlanSteps(order: string): JsonObject[] {
  const wanted: string[] = [];
  for (const r of ROUTES)
    if (r.re.test(order)) for (const id of r.ids) if (!wanted.includes(id)) wanted.push(id);
  const steps = stepsOf(wanted);
  return steps.length > 0 ? steps : stepsOf(FALLBACK);
}

function stepsOf(wanted: string[]): JsonObject[] {
  const steps: JsonObject[] = [];
  for (const id of wanted) {
    const a = AUTOMATION_CATALOG.find((x) => x.id === id);
    const agent = AGENT_CATALOG.find((x) => x.slug === a?.agentSlug);
    // solo ciò che esiste ed è attivo; mai spesa o azioni reali in un piano finto
    if (a?.phase1 !== 'active' || agent?.phase1 !== 'active') continue;
    if (a.level === 'spend' || a.level === 'action') continue;
    const n = steps.length + 1;
    steps.push({
      n,
      agente: a.agentSlug,
      eroe: agent.hero.name,
      automationId: a.id,
      livello: a.level,
      input: n === 1 ? 'Obiettivo e scheda del cliente' : `Risultato del passo ${n - 1}`,
      output_atteso: `${a.name}: ${LEVEL_LABEL[a.level]} pronta da rivedere`,
      avvio: "in sequenza dopo l'ok al piano",
      condizione_di_avvio: n === 1 ? 'Piano approvato' : `Passo ${n - 1} concluso`,
      approvazione: a.level === 'read' ? 'nessuna' : 'bozza da approvare',
      costo: { eur_max: 0 },
      criterio_di_completamento: `${a.name} consegnata`,
    });
    if (steps.length >= MAX_STEPS) break;
  }
  return steps;
}

/** Bozza `catena` per un ordine (null se nessun passo del catalogo è utilizzabile). */
export function fakePlanDraft(order: string, clientName: string | null): Draft | null {
  const steps = fakePlanSteps(order);
  if (steps.length === 0) return null;
  const goal = clean(order, 160) || 'Obiettivo da definire';
  const who = clientName ?? 'il workspace';
  return {
    actionId: 'catena',
    level: 'draft',
    isPublication: false,
    title: `Catena · ${clean(order, 60) || 'piano'}`,
    rationale: `Piano di ${steps.length} ${steps.length === 1 ? 'passo' : 'passi'} solo con automazioni attive per ${who}. Nessun passo parte prima dell'ok: approvato il piano, i passi partono da soli uno dopo l'altro e pubblicazioni e spese tornano in Approvazioni. Accensioni e connettori da verificare in Caverna.`,
    estimatedImpact: null,
    estimatedCostEur: null,
    payload: {
      obiettivo: { testo: goal },
      cliente: clientName,
      stato_squadra: {
        fonte: 'Catalogo delle automazioni attive (il contesto simulato non riporta accensioni e spie)',
        da_verificare: ['Agenti del piano accesi per il cliente', 'Connettori dei passi in verde'],
      },
      passi: steps,
      esclusi: [],
      prerequisiti: [],
      rischi: ['Piano di esempio della modalità simulata: da rivedere prima di lanciare i passi.'],
      costo_massimo: { eur: 0, calcolo: 'Nessun passo spende: 0 €' },
      approvazioni: { quante: steps.length, di_chi: 'chi decide le bozze di ogni passo' },
      lancio:
        "Nessun passo parte prima dell'ok del Capo: approvato il piano, i passi partono da soli uno dopo l'altro e pubblicazioni, invii e spese tornano in Approvazioni",
      sintesi_per_il_capo: `${steps.length} passi per ${who}, nessuna spesa.`,
    },
    files: [],
  };
}
