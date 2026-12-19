import {
  type ActionSpec,
  type AgentManifest,
  AgentRunOutput,
  type AgentRunOutputInput,
  HQ_OUTPUT_FENCE,
  isActionActive,
  type JsonValue,
} from '../contracts/index.ts';
import { validateAgainstSchema } from './payload-schema.ts';
import { checkDraftSemantics, type SpendPricer, spendQuantity } from './spend-check.ts';

/**
 * Formato di consegna unico `hq-output/1` (agents/_shared/formato-output.md): un solo blocco
 * ```` ```json hq-output ```` alla fine della risposta, preceduto da una sintesi per il Live.
 */

const OPEN_RE = /^```[ \t]*json[ \t]+hq-output[ \t]*$/gim;
const BLOCK_RE = /^```[ \t]*json[ \t]+hq-output[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/im;

/** Scrive una consegna nel formato atteso (per demo, test e documentazione). */
export function renderHqOutput(output: AgentRunOutputInput, summary = output.summary): string {
  return `${summary}\n\n\`\`\`${HQ_OUTPUT_FENCE}\n${JSON.stringify(output, null, 2)}\n\`\`\``;
}

/** Esito della lettura: con successo, `notes` dice cosa il runner ha ricavato o scartato (per il Live). */
export type ParsedHqOutput = { output: AgentRunOutput; notes?: string[] } | { issues: string[] };

export interface ParseHqOutputOptions {
  /** Manifest dell'agente: serve a ricavare servizio e unità di `costEstimate` dalle azioni di spesa. */
  manifest?: Pick<AgentManifest, 'actions'>;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const plain = (k: string) =>
  k
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
/** Chiavi di `costEstimate` scritte in un altro modo (italiano, camelCase) → chiave del contratto. */
const COST_ALIASES: Record<string, 'service' | 'unit' | 'quantity' | 'eur' | 'model'> = {
  service: 'service',
  servizio: 'service',
  connettore: 'service',
  unit: 'unit',
  unita: 'unit',
  unitadimisura: 'unit',
  quantity: 'quantity',
  quantita: 'quantity',
  qty: 'quantity',
  eur: 'eur',
  euro: 'eur',
  costoeur: 'eur',
  costo: 'eur',
  costototale: 'eur',
  costototaleeur: 'eur',
  totaleeur: 'eur',
  totale: 'eur',
  eurtotale: 'eur',
  totaleur: 'eur',
  totaleuro: 'eur',
  total: 'eur',
  totaleurstimato: 'eur',
  estimatedcosteur: 'eur',
  model: 'model',
  modello: 'model',
};
const UNIT_ALIASES: Record<string, string> = {
  image: 'image',
  images: 'image',
  immagine: 'image',
  immagini: 'image',
  videosecond: 'video_second',
  videoseconds: 'video_second',
  secondi: 'video_second',
  secondo: 'video_second',
  secondivideo: 'video_second',
  character: 'character',
  characters: 'character',
  caratteri: 'character',
  carattere: 'character',
  minute: 'minute',
  minuti: 'minute',
  minuto: 'minute',
  request: 'request',
  richiesta: 'request',
  richieste: 'request',
};

/**
 * `costEstimate` scritto in modo diverso dal contratto (secondo giro di evals reali: Tony Stark ha consegnato un oggetto
 * senza `service`, `unit`, `quantity`, `eur`). Prima della validazione: chiavi alias → contratto; con bozze di spesa i
 * campi mancanti si ricavano dal manifest (servizio e unità dell'azione), dal payload (quantità e modello, come nei
 * controlli sul costo) e dalla somma di `estimatedCostEur`; senza bozze di spesa un oggetto incompleto si scarta (non
 * c'è nulla da stimare). Ciò che non si può ricavare resta mancante e la consegna si rifà come prima.
 */
function normalizeCostEstimate(
  raw: Record<string, unknown>,
  opts: ParseHqOutputOptions,
  notes: string[],
): void {
  const drafts = Array.isArray(raw.drafts) ? raw.drafts.filter(isRecord) : [];
  const spend = drafts.filter((d) => {
    const action = opts.manifest?.actions.find((a) => a.id === d.actionId);
    return action ? action.level === 'spend' : d.level === 'spend';
  });
  const given = raw.costEstimate;
  if (given != null && !isRecord(given)) return;
  if (given == null && (spend.length === 0 || !opts.manifest)) return;

  const ce: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(given ?? {})) {
    const key = COST_ALIASES[plain(k)];
    if (key && !(key in ce && plain(k) !== key)) ce[key] = v;
    else if (!key) ce[k] = v;
  }
  if (typeof ce.unit === 'string') ce.unit = UNIT_ALIASES[plain(ce.unit)] ?? ce.unit;
  if (typeof ce.quantity === 'string' && /^\d+(?:[.,]\d+)?$/.test(ce.quantity.trim()))
    ce.quantity = Number(ce.quantity.trim().replace(',', '.'));
  if (typeof ce.eur === 'string' && /^\d+(?:[.,]\d+)?$/.test(ce.eur.trim()))
    ce.eur = Number(ce.eur.trim().replace(',', '.'));

  const derived: string[] = [];
  if (spend.length > 0 && opts.manifest) {
    const specs = spend.map((d) => {
      const action = opts.manifest?.actions.find((a) => a.id === d.actionId);
      const q = action ? spendQuantity(action, d.payload as JsonValue) : null;
      return { action, q, eur: typeof d.estimatedCostEur === 'number' ? d.estimatedCostEur : null };
    });
    const one = <T>(xs: Array<T | null | undefined>): T | null => {
      const set = new Set(xs.filter((x): x is T => x != null));
      return set.size === 1 && xs.every((x) => x != null) ? ([...set][0] as T) : null;
    };
    const fill = (key: string, value: unknown) => {
      if ((ce[key] === undefined || ce[key] === null || ce[key] === '') && value != null) {
        ce[key] = value;
        derived.push(key);
      }
    };
    fill('service', one(specs.map((s) => s.q?.service ?? s.action?.cost?.service)));
    fill('unit', one(specs.map((s) => s.action?.cost?.unit)));
    const qs = specs.map((s) => s.q?.quantity);
    if (qs.every((x) => typeof x === 'number'))
      fill(
        'quantity',
        (qs as number[]).reduce((a, b) => a + b, 0),
      );
    const eurs = specs.map((s) => s.eur);
    if (eurs.every((x) => typeof x === 'number'))
      fill('eur', Math.round((eurs as number[]).reduce((a, b) => a + b, 0) * 10_000) / 10_000);
    if (ce.model === undefined) fill('model', one(specs.map((s) => s.q?.model)));
  }

  // Mai una stima più bassa delle bozze: `eur` (anche se dichiarato, o letto da un alias come "costo" che può essere un
  // prezzo unitario) non scende sotto la somma di `estimatedCostEur` delle bozze di spesa, che è ciò che passa dal gate.
  const draftEurs = spend.map((d) => (typeof d.estimatedCostEur === 'number' ? d.estimatedCostEur : null));
  if (spend.length > 0 && draftEurs.every((x) => x !== null)) {
    const floor = Math.round((draftEurs as number[]).reduce((x, y) => x + y, 0) * 10_000) / 10_000;
    if (typeof ce.eur === 'number' && Number.isFinite(ce.eur) && ce.eur < floor - 1e-9) {
      notes.push(
        `costEstimate: eur ${ce.eur} sotto la somma delle bozze di spesa (${floor}): usata la somma, mai una stima più bassa`,
      );
      ce.eur = floor;
    }
  }

  const complete =
    ['service', 'unit', 'quantity'].every((k) => ce[k] !== undefined && ce[k] !== null) && 'eur' in ce;
  // nessun costEstimate e campi non tutti ricavabili: resta null (il controllo sul manifest dice cosa manca)
  if (given == null && !complete) return;
  if (spend.length === 0 && given != null && !complete) {
    raw.costEstimate = null;
    notes.push('costEstimate incompleto scartato: la consegna non contiene bozze di spesa');
    return;
  }
  if (derived.length > 0)
    notes.push(`costEstimate: ${derived.join(', ')} ricavati dal manifest e dalle bozze di spesa`);
  const renamed = Object.keys(given ?? {}).filter(
    (k) => COST_ALIASES[plain(k)] && COST_ALIASES[plain(k)] !== k,
  );
  if (renamed.length > 0)
    notes.push(`costEstimate: chiavi ${renamed.join(', ')} lette come quelle del contratto`);
  raw.costEstimate = ce;
}

/** Estrae e valida il blocco `hq-output`. Un JSON del blocco non valido rende non valida l'intera consegna. */
export function parseHqOutput(text: string, opts: ParseHqOutputOptions = {}): ParsedHqOutput {
  const opens = text.match(OPEN_RE)?.length ?? 0;
  if (opens === 0)
    return {
      issues: [
        'manca il blocco ```json hq-output (formato hq-output/1): la consegna deve chiudersi con quel blocco',
      ],
    };
  if (opens > 1)
    return {
      issues: [`trovati ${opens} blocchi hq-output: ne serve un solo blocco, alla fine della risposta`],
    };
  const body = BLOCK_RE.exec(text)?.[1];
  if (body === undefined) return { issues: ['il blocco hq-output non è chiuso da ``` su una riga a sé'] };
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch (e) {
    return { issues: [`il blocco hq-output non è JSON valido: ${(e as Error).message}`] };
  }
  const notes: string[] = [];
  if (isRecord(raw)) normalizeCostEstimate(raw, opts, notes);
  const parsed = AgentRunOutput.safeParse(raw);
  if (!parsed.success)
    return {
      issues: parsed.error.issues
        .slice(0, 12)
        .map((i) => `hq-output: ${i.path.join('.') || '(radice)'}: ${i.message}`),
    };
  return notes.length > 0 ? { output: parsed.data, notes } : { output: parsed.data };
}

// ---------------------------------------------------------------------------

type SchemaProp = { type?: unknown };

function typeMatches(value: JsonValue | undefined, type: unknown): boolean {
  if (value === undefined || typeof type !== 'string') return true;
  switch (type) {
    case 'string':
      return typeof value === 'string';
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'number':
      return typeof value === 'number';
    case 'boolean':
      return typeof value === 'boolean';
    case 'array':
      return Array.isArray(value);
    case 'object':
      return typeof value === 'object' && value !== null && !Array.isArray(value);
    default:
      return true;
  }
}

/**
 * Controllo del payload sullo schema dell'azione: oggetto, campi obbligatori (anche vuoti), tipi, campi in più,
 * poi lo schema completo a ogni livello (`validateAgainstSchema`, anche dentro `mcp`).
 */
export function checkPayload(action: Pick<ActionSpec, 'id' | 'inputSchema'>, payload: JsonValue): string[] {
  const schema = action.inputSchema;
  if (!schema) return [];
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload))
    return [`il payload di "${action.id}" deve essere un oggetto`];
  const issues: string[] = [];
  const props = schema.properties as Record<string, SchemaProp>;
  for (const key of schema.required ?? [])
    if (!(key in payload) || payload[key] === null || payload[key] === '')
      issues.push(`payload di "${action.id}": manca il campo obbligatorio "${key}"`);
  for (const [key, value] of Object.entries(payload)) {
    const prop = props[key];
    if (!prop) {
      if (schema.additionalProperties === false)
        issues.push(`payload di "${action.id}": campo non previsto "${key}"`);
      continue;
    }
    if (!typeMatches(value, prop.type))
      issues.push(`payload di "${action.id}": "${key}" deve essere di tipo ${String(prop.type)}`);
  }
  // Schema completo (Ajv): vincoli a ogni livello, compreso `mcp` annidato. Gli errori di primo livello già
  // segnalati sopra (campo mancante, campo non previsto) non si ripetono.
  const legacy = issues.length > 0;
  for (const m of validateAgainstSchema(schema, payload)) {
    if (legacy && /^\(radice\): (must have required|must NOT have additional)/.test(m)) continue;
    issues.push(`payload di "${action.id}": ${m}`);
  }
  return issues;
}

/**
 * Fase 1: un'azione citata solo da automazioni "in arrivo" (o di un agente non attivo) resta chiusa: niente bozze da
 * un lancio libero, niente esecuzione. Alias di `isActionActive` dei contratti (decisioni 119 e 120, una sola regola).
 */
export const isActionOpenInPhase1: (
  manifest: Pick<AgentManifest, 'phase1' | 'actions' | 'automations'>,
  actionId: string,
) => boolean = isActionActive;

export interface OutputCheckContext {
  manifest: AgentManifest;
  /** Automazione della run (null per un lancio manuale senza automazione). */
  automationId: string | null;
  /** Run che esegue una bozza già approvata: nessuna nuova bozza, l'autocritica non serve. */
  execution?: boolean;
  /** Listino per ricalcolare il costo delle bozze di spesa (senza: stima sconosciuta, vale il tetto dell'azione). */
  spendPricer?: SpendPricer | undefined;
}

/**
 * Controlla la consegna rispetto al manifest. Ciò che decide i permessi (livello, pubblicazione) viene sempre
 * dal manifest: una bozza che dichiara altro non è valida (si rifà), non viene "corretta" in silenzio.
 */
export function checkAgentOutput(output: AgentRunOutput, ctx: OutputCheckContext): string[] {
  const { manifest } = ctx;
  const issues: string[] = [];
  if (output.agent !== manifest.id)
    issues.push(`l'agente del blocco ("${output.agent}") non è quello della run ("${manifest.id}")`);
  if (output.automationId !== ctx.automationId)
    issues.push(
      `l'automazione del blocco ("${output.automationId}") non è quella della run ("${ctx.automationId}")`,
    );
  if (output.status !== 'ok' && output.drafts.length > 0)
    issues.push(`con status "${output.status}" non ci sono bozze: vanno solo con status "ok"`);
  if (ctx.execution && output.drafts.length > 0)
    issues.push(
      "l'esecuzione di una bozza approvata non crea nuove bozze: riporta l'esito in summary e report",
    );
  if (output.status === 'needs_input' && output.questions.length === 0)
    issues.push('status "needs_input" senza domande in "questions"');

  const automation = ctx.automationId
    ? manifest.automations.find((a) => a.id === ctx.automationId)
    : undefined;
  if (automation?.level === 'read' && output.drafts.length > 0)
    issues.push(`l'automazione "${automation.id}" è di sola lettura: nessuna bozza, solo report e avvisi`);

  let spend = false;
  for (const [i, d] of output.drafts.entries()) {
    const at = `bozza ${i + 1} ("${d.title}")`;
    const action = manifest.actions.find((a) => a.id === d.actionId);
    if (!action) {
      issues.push(`${at}: l'azione "${d.actionId}" non è nel manifest di ${manifest.name}`);
      continue;
    }
    if (action.level === 'read') {
      issues.push(`${at}: "${action.id}" è un'azione di lettura: va nel report, non in una bozza`);
      continue;
    }
    if (!isActionActive(manifest, action.id)) {
      issues.push(
        `${at}: l'azione "${action.id}" non è attiva in Fase 1 (è di un'automazione in arrivo, non attiva in Fase 1): nessuna bozza, consegna status "blocked" con il motivo`,
      );
      continue;
    }
    if (d.level !== action.level)
      issues.push(
        `${at}: livello "${d.level}" diverso da quello dell'azione nel manifest ("${action.level}")`,
      );
    if (d.isPublication !== action.publishes)
      issues.push(
        `${at}: isPublication deve essere ${action.publishes} (l'azione ${action.publishes ? 'pubblica' : 'non pubblica'})`,
      );
    if (action.level === 'spend') {
      spend = true;
      if (d.estimatedCostEur == null) issues.push(`${at}: una bozza di spesa richiede estimatedCostEur`);
    }
    const schemaIssues = checkPayload(action, d.payload);
    issues.push(...schemaIssues.map((x) => `${at}: ${x}`));
    if (schemaIssues.length === 0)
      issues.push(
        ...checkDraftSemantics(action, d.payload, {
          stage: 'creazione',
          estimatedCostEur: d.estimatedCostEur ?? null,
          pricer: ctx.spendPricer,
        }).issues.map((x) => `${at}: ${x}`),
      );
  }
  if (spend && !output.costEstimate)
    issues.push('le bozze di spesa richiedono costEstimate (servizio, unità, quantità, euro, modello)');

  // Autocritica: obbligatoria sulle consegne "ok", salvo gli agenti che nel manifest non la prevedono.
  if (output.status === 'ok' && manifest.models.critique !== null && !ctx.execution) {
    if (!output.selfAssessment)
      issues.push("manca l'autocritica (selfAssessment): una consegna senza punteggio non passa");
    else
      for (const c of manifest.eval.rubric)
        if (typeof output.selfAssessment.scores[c.id] !== 'number')
          issues.push(`autocritica senza voto per il criterio "${c.id}"`);
  }
  return issues;
}
