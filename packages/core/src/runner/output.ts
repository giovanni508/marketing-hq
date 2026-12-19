import {
  type ActionSpec,
  type AgentManifest,
  AgentRunOutput,
  type AgentRunOutputInput,
  HQ_OUTPUT_FENCE,
  type JsonValue,
} from '../contracts/index.ts';
import { validateAgainstSchema } from './payload-schema.ts';
import { checkDraftSemantics, type SpendPricer } from './spend-check.ts';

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

export type ParsedHqOutput = { output: AgentRunOutput } | { issues: string[] };

/** Estrae e valida il blocco `hq-output`. Un JSON del blocco non valido rende non valida l'intera consegna. */
export function parseHqOutput(text: string): ParsedHqOutput {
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
  const parsed = AgentRunOutput.safeParse(raw);
  if (!parsed.success)
    return {
      issues: parsed.error.issues
        .slice(0, 12)
        .map((i) => `hq-output: ${i.path.join('.') || '(radice)'}: ${i.message}`),
    };
  return { output: parsed.data };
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
 * Fase 1: un'azione reale o di spesa citata **solo** da automazioni "in arrivo" resta chiusa anche se l'agente è
 * attivo (decisione 116b): niente bozze da un lancio libero, niente esecuzione. Un'azione che nessuna automazione
 * cita resta usabile dai lanci manuali, come prima.
 */
export function isActionOpenInPhase1(manifest: AgentManifest, actionId: string): boolean {
  const action = manifest.actions.find((a) => a.id === actionId);
  if (!action || (action.level !== 'action' && action.level !== 'spend')) return true;
  const users = manifest.automations.filter((a) => a.actionId === actionId);
  return users.length === 0 || users.some((a) => a.phase1 === 'active');
}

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
    if (d.level !== action.level)
      issues.push(
        `${at}: livello "${d.level}" diverso da quello dell'azione nel manifest ("${action.level}")`,
      );
    if (!isActionOpenInPhase1(manifest, action.id))
      issues.push(
        `${at}: "${action.id}" appartiene a un'automazione in arrivo, non attiva in Fase 1: nessuna bozza (consegna status "blocked" con il motivo)`,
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
