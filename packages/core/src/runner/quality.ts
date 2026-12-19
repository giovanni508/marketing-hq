import {
  MAX_QUALITY_ATTEMPTS,
  MIN_RUBRIC_SCORE,
  type ModelPhase,
  type ModelsSpec,
  type ModelTier,
  type RubricCriterion,
} from '../contracts/index.ts';
import type { RevisionNotes } from './prompt.ts';

/**
 * Regole di qualità effettive: la soglia non scende mai sotto 4,5 e i tentativi non superano 3, qualunque
 * cosa dica il manifest (il contratto accetta `minScore` da 1 e `maxAttempts` fino a 5).
 */
export function effectiveQualityRules(e: { minScore: number; maxAttempts: number }): {
  minScore: number;
  maxAttempts: number;
} {
  return {
    minScore: Math.max(e.minScore, MIN_RUBRIC_SCORE),
    maxAttempts: Math.max(1, Math.min(e.maxAttempts, MAX_QUALITY_ATTEMPTS)),
  };
}

export interface Critique {
  scores: Record<string, number>;
  /** Correzioni richieste (`fixes` e `issues` della risposta, in quest'ordine). */
  issues: string[];
  summary: string;
  /** Motivazione del voto per criterio (formato `{"score", "evidence"}`, lo stesso dell'evaluatore). */
  evidence: Record<string, string>;
}

/** Estrae il primo oggetto JSON da un testo (anche dentro un blocco ```json). */
export function extractJsonObject(text: string): unknown | null {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidates = [fenced?.[1], text];
  for (const c of candidates) {
    if (!c) continue;
    const start = c.indexOf('{');
    if (start < 0) continue;
    // Cerca la chiusura bilanciata.
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < c.length; i++) {
      const ch = c[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(c.slice(start, i + 1));
          } catch {
            break;
          }
        }
      }
    }
  }
  return null;
}

/**
 * Legge la risposta del revisore. Accetta i voti come numero (`"tono": 4.5`) o con motivazione
 * (`"tono": {"score": 4.5, "evidence": "…"}`, come il blocco `hq-eval` dell'evaluatore) e le correzioni in `fixes`
 * e/o `issues`. Restituisce null se manca un criterio o il formato è sbagliato.
 */
export function parseCritique(text: string, rubric: RubricCriterion[]): Critique | null {
  // Una sola risposta: se il testo contiene più oggetti con "scores" (es. il revisore cita un JSON trovato nei dati
  // esterni prima del proprio), non si sa quale sia il giudizio: risposta non valida, la consegna non passa.
  if ((text.match(/"scores"\s*:/g)?.length ?? 0) > 1) return null;
  const json = extractJsonObject(text);
  if (!json || typeof json !== 'object') return null;
  const obj = json as { scores?: unknown; issues?: unknown; fixes?: unknown; summary?: unknown };
  if (!obj.scores || typeof obj.scores !== 'object') return null;
  const scores: Record<string, number> = {};
  const evidence: Record<string, string> = {};
  for (const c of rubric) {
    const raw = (obj.scores as Record<string, unknown>)[c.id];
    const entry =
      typeof raw === 'object' && raw !== null ? (raw as { score?: unknown; evidence?: unknown }) : null;
    const v = entry ? entry.score : raw;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 1 || v > 5) return null;
    scores[c.id] = v;
    if (entry && typeof entry.evidence === 'string' && entry.evidence.trim())
      evidence[c.id] = entry.evidence.trim();
  }
  const strings = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((i): i is string => typeof i === 'string' && i.trim() !== '') : [];
  return {
    scores,
    issues: [...new Set([...strings(obj.fixes), ...strings(obj.issues)])],
    summary: typeof obj.summary === 'string' ? obj.summary : '',
    evidence,
  };
}

/** Criteri sotto soglia. */
export function failedCriteria(
  scores: Record<string, number>,
  rubric: RubricCriterion[],
  minScore: number,
): string[] {
  return rubric.filter((c) => (scores[c.id] ?? 0) < minScore).map((c) => c.id);
}

/** Modello e fase del tentativo: dopo 2 bocciature si passa al modello di escalation. */
export function modelForAttempt(
  attempt: number,
  models: ModelsSpec,
): { phase: Extract<ModelPhase, 'draft' | 'escalation'>; model: ModelTier } {
  return attempt > 2
    ? { phase: 'escalation', model: models.escalation }
    : { phase: 'draft', model: models.draft };
}

export interface AttemptRecord {
  attempt: number;
  phase: 'draft' | 'escalation';
  model: ModelTier;
  text: string;
  /** Null se il manifest non prevede autocritica (`critique: null`). */
  scores: Record<string, number> | null;
  issues: string[];
  /** Motivazione del revisore per criterio (vuota senza revisore o con il formato vecchio). */
  evidence?: Record<string, string>;
  failed: string[];
  passed: boolean;
  /**
   * Giro di riparazione del formato fatto in questo tentativo (al massimo uno per run, non consuma un tentativo):
   * gli errori di partenza e se la consegna riparata ha superato i controlli.
   */
  formatRepair?: { issues: string[]; fixed: boolean };
}

export interface QualityResult {
  passed: boolean;
  /** Ultima consegna (anche se non ha superato la soglia). */
  text: string;
  scores: Record<string, number> | null;
  attempts: AttemptRecord[];
  /** Criteri ancora sotto soglia nell'ultimo tentativo. */
  failedCriteria: string[];
}

export interface QualityCycleParams {
  rubric: RubricCriterion[];
  minScore: number;
  maxAttempts: number;
  models: ModelsSpec;
  /** Produce (o rivede) la consegna con il modello indicato. */
  draft(input: {
    attempt: number;
    phase: 'draft' | 'escalation';
    model: ModelTier;
    revision?: RevisionNotes;
  }): Promise<string>;
  /** Fa valutare la consegna al revisore. Restituisce il testo della risposta. */
  critique(input: { attempt: number; model: ModelTier; deliverable: string }): Promise<string>;
  /**
   * Controllo della consegna prima del revisore (formato `hq-output/1`, manifest, autocritica). Con problemi il
   * tentativo è bocciato senza chiamare il revisore e la revisione li riceve; con `skipCritique` la consegna
   * passa senza revisore (es. status "blocked" o "nothing_to_do": nessuna bozza arriva al Capo). Con `text` la
   * consegna è stata normalizzata in codice: da lì in poi vale quella (revisore, Capo, tentativo successivo).
   */
  inspect?(
    text: string,
    ctx: { attempt: number },
  ): { issues: string[]; skipCritique?: boolean; text?: string; repairable?: boolean };
  /**
   * Un solo giro di riparazione del formato per run (decisione 121): se la consegna non supera `inspect`, l'agente
   * riceve gli errori esatti e la rifà solo nella forma, senza nuova autocritica; il giro non consuma un tentativo.
   * Solo se `inspect` dice `repairable` (tutti problemi di forma: bozze, payload, costi e azioni restano un tentativo
   * completo). Se la consegna riparata non passa ancora, il tentativo è bocciato sul formato come prima.
   */
  repairFormat?(input: {
    attempt: number;
    phase: 'draft' | 'escalation';
    model: ModelTier;
    previous: string;
    issues: string[];
  }): Promise<string>;
  /**
   * Lunghezza massima della consegna che il revisore vede per intero. Oltre, la parte tagliata non sarebbe verificata:
   * il tentativo è bocciato prima del revisore (fallisce chiuso) e l'agente deve accorciare.
   */
  maxDeliverableChars?: number;
  onAttempt?(record: AttemptRecord): void | Promise<void>;
}

/** Criterio fittizio con cui si segnala una consegna non valida (formato o manifest). */
export const FORMAT_CRITERION = 'formato-consegna';

/**
 * Ciclo di qualità: bozza → autocritica con la rubrica → revisione.
 * La consegna passa solo con almeno `minScore` su OGNI criterio; massimo `maxAttempts` tentativi;
 * dopo 2 bocciature il tentativo successivo usa il modello di escalation; poi si segnala il problema.
 */
export async function runQualityCycle(p: QualityCycleParams): Promise<QualityResult> {
  const attempts: AttemptRecord[] = [];
  let revision: Parameters<QualityCycleParams['draft']>[0]['revision'];
  let last = '';
  const { minScore, maxAttempts } = effectiveQualityRules(p);

  let repairUsed = false;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const { phase, model } = modelForAttempt(attempt, p.models);
    let text = await p.draft({ attempt, phase, model, revision });
    let inspected = p.inspect?.(text, { attempt });
    if (inspected?.text) text = inspected.text;
    let formatRepair: AttemptRecord['formatRepair'];
    if (inspected?.repairable && inspected.issues.length > 0 && p.repairFormat && !repairUsed) {
      repairUsed = true;
      const repaired = await p.repairFormat({
        attempt,
        phase,
        model,
        previous: text,
        issues: inspected.issues,
      });
      const again = p.inspect?.(repaired, { attempt }) ?? { issues: [] };
      formatRepair = { issues: inspected.issues, fixed: again.issues.length === 0 };
      text = again.text ?? repaired;
      inspected = again;
    }
    last = text;
    const willCritique = p.models.critique !== null && !inspected?.skipCritique;
    const blocking = [
      ...(inspected?.issues ?? []),
      ...(willCritique && p.maxDeliverableChars != null && text.length > p.maxDeliverableChars
        ? [
            `consegna troppo lunga per il revisore (${text.length} caratteri, massimo ${p.maxDeliverableChars}): accorcia il testo, i dettagli lunghi vanno nel report`,
          ]
        : []),
    ];
    if (blocking.length > 0) {
      const rec: AttemptRecord = {
        attempt,
        phase,
        model,
        text,
        scores: null,
        issues: blocking,
        failed: [FORMAT_CRITERION],
        passed: false,
        ...(formatRepair ? { formatRepair } : {}),
      };
      attempts.push(rec);
      await p.onAttempt?.(rec);
      revision = { previous: text, scores: {}, issues: blocking, attempt: attempt + 1, minScore };
      continue;
    }

    if (p.models.critique === null || inspected?.skipCritique) {
      const rec: AttemptRecord = {
        attempt,
        phase,
        model,
        text,
        scores: null,
        issues: [],
        failed: [],
        passed: true,
        ...(formatRepair ? { formatRepair } : {}),
      };
      attempts.push(rec);
      await p.onAttempt?.(rec);
      return { passed: true, text, scores: null, attempts, failedCriteria: [] };
    }

    const raw = await p.critique({ attempt, model: p.models.critique, deliverable: text });
    const critique = parseCritique(raw, p.rubric);
    const scores = critique?.scores ?? Object.fromEntries(p.rubric.map((c) => [c.id, 1]));
    const issues = critique
      ? critique.issues
      : ['La risposta del revisore non era valida: la consegna non è stata verificata e non può passare.'];
    const failed = critique ? failedCriteria(scores, p.rubric, minScore) : p.rubric.map((c) => c.id);
    const rec: AttemptRecord = {
      attempt,
      phase,
      model,
      text,
      scores: critique ? scores : null,
      issues,
      evidence: critique?.evidence ?? {},
      failed,
      passed: failed.length === 0,
      ...(formatRepair ? { formatRepair } : {}),
    };
    attempts.push(rec);
    await p.onAttempt?.(rec);
    if (rec.passed) return { passed: true, text, scores, attempts, failedCriteria: [] };
    // senza un giudizio valido l'agente non riceve voti inventati (tutti 1): solo la nota che non è stata valutata
    revision = {
      previous: text,
      scores: critique ? scores : {},
      issues,
      attempt: attempt + 1,
      evidence: critique?.evidence ?? {},
      minScore,
    };
  }

  const lastRec = attempts[attempts.length - 1];
  return {
    passed: false,
    text: last,
    scores: lastRec?.scores ?? null,
    attempts,
    failedCriteria: lastRec?.failed ?? [],
  };
}
