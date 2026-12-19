import type { ActionSpec, JsonValue } from '../contracts/index.ts';

/**
 * Controlli sul contenuto della bozza che uno schema JSON non sa fare (calcoli e confronti tra campi):
 * - `ribilanciamento-budget` (Oliver Queen): variazione reale dei budget, tetto ±50%, variazione netta;
 * - azioni di spesa con voci di costo: conteggi dichiarati ricalcolati in codice, costo della bozza = somma delle
 *   voci (ricalcolate dal listino quando lo conosce), sotto `cost.maxEur` dell'azione.
 * Il core non dipende da `@hq/costs`: il listino arriva come `SpendPricer` (vedi `createLocalRuntime`).
 * Funzioni pure: stessi controlli alla creazione, all'approvazione e prima dell'esecuzione, sempre chiusi.
 */

export interface SpendPriceQuery {
  service: string;
  model: string;
  kind: 'image' | 'video' | 'speech';
  count?: number;
  durationSeconds?: number;
  characters?: number;
}

/** `eur: null` = il listino non conosce il modello (o è a crediti): stima sconosciuta. */
export type SpendPricer = (q: SpendPriceQuery) => { eur: number | null; unverified: boolean };

export type DraftStage = 'creazione' | 'approvazione' | 'esecuzione';

export interface DraftSemanticsOptions {
  stage: DraftStage;
  /** Costo stimato della bozza (dichiarato alla creazione, salvato poi sulla bozza). */
  estimatedCostEur?: number | null;
  pricer?: SpendPricer | undefined;
}

export interface DraftSemantics {
  issues: string[];
  /**
   * Costo della bozza calcolato in codice: dal listino (se conosce tutte le voci), altrimenti dalla somma dei costi
   * dichiarati per voce, altrimenti da `estimatedCostEur`. `null` = non determinabile.
   */
  costEur: number | null;
  /** Il listino non conosce almeno una voce (modello fuori listino o a crediti): serve sempre la conferma del Capo. */
  costUnknown: boolean;
}

const MONEY_TOLERANCE = 0.01;
const PERCENT_TOLERANCE = 0.1;
const MAX_BUDGET_CHANGE_PERCENT = 50;

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const round2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number) => String(round2(n)).replace('.', ',');
const chars = (s: string) => [...s].length;

// ---------------------------------------------------------------------------
// Ribilanciamento del budget

export function budgetRebalanceIssues(payload: JsonValue): string[] {
  if (!isObj(payload)) return ['ribilanciamento: il payload deve essere un oggetto'];
  const issues: string[] = [];
  const changes = arr(payload.modifiche);
  let net = 0;
  for (const [i, raw] of changes.entries()) {
    const at = `modifica ${i + 1}${isObj(raw) && str(raw.nome) ? ` ("${str(raw.nome)}")` : ''}`;
    if (!isObj(raw)) {
      issues.push(`${at}: non è un oggetto`);
      continue;
    }
    const before = num(raw.prima_eur);
    const after = num(raw.dopo_eur);
    const declared = num(raw.variazione_percentuale);
    if (before == null || after == null || declared == null) {
      issues.push(`${at}: prima_eur, dopo_eur e variazione_percentuale devono essere numeri`);
      continue;
    }
    net += after - before;
    if (before <= 0) {
      issues.push(
        `${at}: prima_eur deve essere maggiore di 0 (da ${fmt(before)} € non si calcola una variazione percentuale: il budget di partenza si legge da Meta)`,
      );
      continue;
    }
    const real = ((after - before) / before) * 100;
    if (Math.abs(real) > MAX_BUDGET_CHANGE_PERCENT + 1e-9)
      issues.push(
        `${at}: la variazione reale da ${fmt(before)} € a ${fmt(after)} € è ${fmt(real)}%, oltre il limite di ±${MAX_BUDGET_CHANGE_PERCENT}%`,
      );
    if (Math.abs(real - declared) > PERCENT_TOLERANCE + 1e-9)
      issues.push(
        `${at}: variazione_percentuale dichiarata ${fmt(declared)}% ma da ${fmt(before)} € a ${fmt(after)} € è ${fmt(real)}% (ricalcolata in codice)`,
      );
  }
  const declaredNet = num(payload.variazione_netta_giornaliera_eur);
  if (declaredNet == null) issues.push('variazione_netta_giornaliera_eur mancante o non numerica');
  else if (Math.abs(declaredNet - net) > MONEY_TOLERANCE + 1e-9)
    issues.push(
      `variazione_netta_giornaliera_eur dichiarata ${fmt(declaredNet)} € ma la somma delle modifiche è ${fmt(net)} € (ricalcolata in codice)`,
    );
  return issues;
}

// ---------------------------------------------------------------------------
// Spese con voci di costo

interface Voice {
  label: string;
  service: string;
  /** Modello del listino; `null` = voce gratuita (foto del cliente). */
  model: string | null;
  kind: SpendPriceQuery['kind'];
  count?: number;
  durationSeconds?: number;
  characters?: number;
  /** Costo dichiarato per questa voce nel payload, se il payload ne ha uno. */
  declaredEur?: number | null;
}

interface Extraction {
  voices: Voice[];
  /** Conteggi dichiarati che non tornano. */
  issues: string[];
  /** Le voci portano un costo dichiarato ciascuna (la loro somma si confronta con `estimatedCostEur`). */
  voiceCosts: boolean;
}

function videoClips(p: Record<string, unknown>, label: string): Extraction {
  const service = str(p.servizio) ?? '';
  const voices = arr(p.generazioni).map((g, i): Voice => {
    const o = isObj(g) ? g : {};
    return {
      label: `${label} ${i + 1}`,
      service,
      model: str(o.modello) ?? '',
      kind: 'video',
      count: 1,
      durationSeconds: num(o.durata_secondi) ?? 0,
      declaredEur: num(o.costo_stimato_eur),
    };
  });
  return { voices, issues: [], voiceCosts: true };
}

const EXTRACTORS: Record<string, (p: Record<string, unknown>, action: ActionSpec) => Extraction> = {
  'creativita-statiche': (p) => {
    const issues: string[] = [];
    const variants = arr(p.idVarianti).length;
    const formats = arr(p.formati).length;
    const declared = num(p.immagini);
    if (declared != null && declared !== variants * formats)
      issues.push(
        `immagini dichiarate ${declared} ma varianti × formati = ${variants} × ${formats} = ${variants * formats} (ricalcolato in codice)`,
      );
    return {
      voices: [
        {
          label: 'immagini',
          service: str(p.servizio) ?? '',
          model: str(p.modello) ?? '',
          kind: 'image',
          count: variants * formats,
        },
      ],
      issues,
      voiceCosts: false,
    };
  },
  'script-video-ads': (p) => videoClips(p, 'clip'),
  'produzione-reel': (p) => videoClips(p, 'clip'),
  'visual-e-caption': (p) => {
    const service = str(p.servizio) ?? '';
    const voices = arr(p.contenuti).map((c, i): Voice => {
      const o = isObj(c) ? c : {};
      const visual = isObj(o.visual) ? o.visual : {};
      const free = visual.fonte === 'foto-cliente';
      return {
        label: `contenuto ${i + 1}${str(o.itemRef) ? ` (${str(o.itemRef)})` : ''}`,
        service,
        model: free ? null : (str(visual.modello) ?? ''),
        kind: 'image',
        count: num(visual.immagini) ?? 1,
        declaredEur: num(o.costo_stimato_eur),
      };
    });
    return { voices, issues: [], voiceCosts: true };
  },
  voiceover: (p, action) => {
    const issues: string[] = [];
    const script = str(p.script);
    const n = script == null ? null : chars(script);
    const declared = num(p.caratteri);
    if (n != null && declared != null && declared !== n)
      issues.push(`caratteri dichiarati ${declared} ma lo script ne ha ${n} (contati in codice)`);
    return {
      voices: [
        {
          label: 'script',
          service: action.cost?.service ?? 'elevenlabs',
          model: str(p.modello) ?? '',
          kind: 'speech',
          characters: n ?? declared ?? 0,
        },
      ],
      issues,
      voiceCosts: false,
    };
  },
  'vocali-lead': (p, action) => {
    const issues: string[] = [];
    let total = 0;
    for (const [i, v] of arr(p.vocali).entries()) {
      const o = isObj(v) ? v : {};
      const text = str(o.testo);
      const n = text == null ? 0 : chars(text);
      total += n;
      const declared = num(o.caratteri);
      if (text != null && declared != null && declared !== n)
        issues.push(
          `vocale ${i + 1}: caratteri dichiarati ${declared} ma il testo ne ha ${n} (contati in codice)`,
        );
    }
    const declaredTotal = num(p.caratteri_totali);
    if (declaredTotal != null && declaredTotal !== total)
      issues.push(
        `caratteri_totali dichiarati ${declaredTotal} ma la somma dei vocali è ${total} (calcolata in codice)`,
      );
    return {
      voices: [
        {
          label: 'vocali',
          service: action.cost?.service ?? 'elevenlabs',
          model: str(p.modello) ?? '',
          kind: 'speech',
          characters: total,
        },
      ],
      issues,
      voiceCosts: false,
    };
  },
};

/**
 * Servizio, modello e quantità di una bozza di spesa letti dal payload (stesse regole dei controlli sul costo), nell'unità
 * dell'azione (`cost.unit`): servono a ricavare un `costEstimate` incompleto. Null se l'azione non ha estrattore,
 * se le voci usano servizi o modelli diversi o se l'unità non è ricavabile.
 */
export function spendQuantity(
  action: Pick<ActionSpec, 'id' | 'cost'>,
  payload: JsonValue,
): { service: string | null; model: string | null; quantity: number } | null {
  const extract = EXTRACTORS[action.id];
  const unit = action.cost?.unit;
  if (!extract || !unit || !isObj(payload)) return null;
  const voices = extract(payload, action as ActionSpec).voices.filter((v) => v.model !== null);
  if (voices.length === 0) return null;
  const services = new Set(voices.map((v) => v.service).filter(Boolean));
  const models = new Set(voices.map((v) => v.model).filter(Boolean));
  const per = (v: Voice): number | null => {
    if (unit === 'image') return v.kind === 'image' ? (v.count ?? 1) : null;
    if (unit === 'video_second') return v.kind === 'video' ? (v.durationSeconds ?? null) : null;
    if (unit === 'character') return v.kind === 'speech' ? (v.characters ?? null) : null;
    return null;
  };
  let quantity = 0;
  for (const v of voices) {
    const q = per(v);
    if (q == null || !Number.isFinite(q)) return null;
    quantity += q;
  }
  return {
    service: services.size === 1 ? ([...services][0] as string) : null,
    model: models.size === 1 ? ([...models][0] as string) : null,
    quantity,
  };
}

/** Azioni con controlli sul contenuto (per i test e la documentazione). */
export const SEMANTIC_ACTIONS = ['ribilanciamento-budget', ...Object.keys(EXTRACTORS)] as const;

/**
 * Controlli sul contenuto della bozza. Da chiamare dopo la validazione dello schema (con un payload di forma
 * sbagliata i controlli non hanno senso e lo schema ha già rifiutato). Fallisce chiuso: ogni dubbio è un errore.
 */
export function checkDraftSemantics(
  action: Pick<ActionSpec, 'id' | 'level' | 'cost'>,
  payload: JsonValue,
  opts: DraftSemanticsOptions,
): DraftSemantics {
  const issues: string[] = [];
  if (action.id === 'ribilanciamento-budget') {
    issues.push(...budgetRebalanceIssues(payload));
    return { issues, costEur: null, costUnknown: false };
  }
  if (action.level !== 'spend') return { issues, costEur: null, costUnknown: false };

  const p = isObj(payload) ? payload : {};
  const extract = EXTRACTORS[action.id];
  const ex: Extraction = extract
    ? extract(p, action as ActionSpec)
    : { voices: [], issues: [], voiceCosts: false };
  issues.push(...ex.issues);

  // Costo: dal listino se conosce tutte le voci, altrimenti dai costi dichiarati per voce, altrimenti dalla stima.
  let costUnknown = false;
  let computed: number | null = null;
  /** Somma del listino non arrotondata: il tetto si confronta con questa (10,004 € non sta sotto 10 €). */
  let computedRaw: number | null = null;
  if (ex.voices.length > 0) {
    let sum = 0;
    let known = Boolean(opts.pricer);
    for (const v of ex.voices) {
      if (v.model === null) {
        // voce gratuita (foto del cliente): un costo dichiarato diverso da 0 non torna
        if (v.declaredEur != null && v.declaredEur > MONEY_TOLERANCE)
          issues.push(`${v.label}: usa solo foto del cliente ma dichiara ${fmt(v.declaredEur)} €`);
        continue;
      }
      const r = opts.pricer && v.model ? opts.pricer({ ...v, model: v.model }) : null;
      if (!r || r.eur == null || !Number.isFinite(r.eur)) {
        known = false;
        costUnknown = true;
      } else sum += r.eur;
    }
    if (known) {
      computed = round2(sum);
      computedRaw = sum;
    }
    // se il listino non conosce una voce la stima è sconosciuta per intero
    if (costUnknown) computed = computedRaw = null;
  }
  const declaredVoices =
    ex.voiceCosts && ex.voices.length > 0 && ex.voices.every((v) => v.declaredEur != null)
      ? round2(ex.voices.reduce((s, v) => s + (v.declaredEur ?? 0), 0))
      : null;
  const stored = opts.estimatedCostEur ?? null;

  if (opts.stage === 'creazione' && declaredVoices != null && stored != null)
    if (Math.abs(declaredVoices - stored) > MONEY_TOLERANCE + 1e-9)
      issues.push(
        `estimatedCostEur ${fmt(stored)} € non è la somma dei costi per voce (${fmt(declaredVoices)} €): il totale si calcola in codice dalle voci`,
      );

  const costEur = computed ?? declaredVoices ?? stored;
  if (costEur == null)
    issues.push('il costo della bozza non è determinabile: serve estimatedCostEur o il costo di ogni voce');
  else if (!Number.isFinite(costEur) || costEur < 0)
    issues.push('il costo della bozza non è un importo valido');

  // la stima mostrata a chi approva non può essere più bassa del costo ricalcolato
  const shown = stored ?? declaredVoices;
  if (computed != null && shown != null && computed > shown + Math.max(MONEY_TOLERANCE, shown * 0.05))
    issues.push(
      `il costo dichiarato (${fmt(shown)} €) è sotto quello ricalcolato dal listino (${fmt(computed)} €)`,
    );
  // dopo la creazione la stima salvata è già quella ricalcolata (Runner): nessun margine, solo l'arrotondamento al
  // centesimo; una modifica che alza il costo anche del 5% va rifatta
  if (
    costEur != null &&
    opts.stage !== 'creazione' &&
    stored != null &&
    costEur > stored + MONEY_TOLERANCE + 1e-9
  )
    issues.push(
      `il costo del payload (${fmt(costEur)} €) supera la stima salvata sulla bozza (${fmt(stored)} €): la bozza va rifatta`,
    );

  const cap = action.cost?.maxEur;
  const capped = computedRaw != null ? Math.max(computedRaw, costEur ?? 0) : costEur;
  if (cap != null && capped != null && capped > cap + 1e-9)
    issues.push(
      `il costo stimato della bozza (${String(Math.round(capped * 10_000) / 10_000).replace('.', ',')} €${computed != null ? ', ricalcolato dal listino' : ''}) supera il tetto dell'azione (${fmt(cap)} €): la bozza è fuori tetto`,
    );
  return { issues, costEur: costEur != null && Number.isFinite(costEur) ? costEur : null, costUnknown };
}
