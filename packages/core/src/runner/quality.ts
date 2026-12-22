import {
  type AgentRubricFile,
  MAX_QUALITY_ATTEMPTS,
  MIN_RUBRIC_SCORE,
  type ModelPhase,
  type ModelsSpec,
  type ModelTier,
  type RubricCriterion,
} from '../contracts/index.ts';
import type { RevisionNotes } from './prompt.ts';
import { isSourcesIssue } from './web-research.ts';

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
  /**
   * Correzioni bloccanti (`fixes` e `issues` della risposta, in quest'ordine): le stringhe e le correzioni legate a un
   * criterio sotto soglia con un giudizio valido.
   */
  issues: string[];
  summary: string;
  /** Motivazione del voto per criterio (formato `{"score", "evidence"}`, lo stesso dell'evaluatore). */
  evidence: Record<string, string>;
  /**
   * Migliorie non bloccanti (decisione 123): `suggestions` della risposta, più le correzioni legate a un criterio
   * sopra soglia o senza un giudizio valido. Non fanno bocciare e non tornano all'agente come correzioni.
   */
  suggestions: string[];
  /** Descrittore della rubrica citato per criterio (`descriptor`). */
  descriptors: Record<string, string>;
  /**
   * Criteri con un voto sotto soglia che non cita un descrittore della rubrica (`descriptor`): il giudizio su quel
   * criterio non vale, né per approvare né per bocciare. Vuoto senza descrittori dei livelli (`rubrica.json`).
   */
  invalid: string[];
}

export interface CritiqueOptions {
  /** Soglia: sotto, il voto deve citare un descrittore. */
  minScore?: number;
  /** Descrittori dei livelli (`rubrica.json`): solo con questi la citazione è obbligatoria. */
  levels?: AgentRubricFile | null;
}

/** Testo confrontabile: minuscole, senza virgolette né punteggiatura, spazi singoli. */
const comparable = (s: string): string =>
  s
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/**
 * La citazione riprende la rubrica (decisione 123)? Valida se, tolti un eventuale "5:" / "livello 3 —" davanti e le
 * virgolette, ogni pezzo (separato da "…") di almeno 2 parole è un brano testuale di uno dei testi di `pool`, e almeno
 * un pezzo ha 3 parole o più. Una parafrasi o una parola sola non valgono: il voto deve poggiare su un descrittore.
 */
export function citesRubric(cited: string | null | undefined, pool: readonly string[]): boolean {
  if (typeof cited !== 'string') return false;
  const stripped = cited.trim().replace(/^[«"“'(\s]*(?:livello\s*)?\d(?:[.,]5)?\s*[:\-–—)]\s*/i, '');
  const pieces = stripped
    .split(/…|\.\.\./)
    .map(comparable)
    .filter((p) => p.split(' ').length >= 2);
  if (!pieces.some((p) => p.split(' ').length >= 3)) return false;
  const hay = pool.map(comparable).filter(Boolean);
  return pieces.every((p) => hay.some((h) => ` ${h} `.includes(` ${p} `)));
}

/**
 * Il voto poggia sulla rubrica? Sì se `descriptor` la cita, oppure se `evidence` contiene tra virgolette («…», "…",
 * “…”) un brano di un descrittore (il revisore reale lo faceva così: "Il descrittore 4 prevede proprio «qualche
 * formula ripetuta tra le risposte del lotto»"). Le citazioni della consegna non bastano: devono stare nella rubrica.
 */
export function anchoredToRubric(
  descriptor: string | null | undefined,
  evidence: string | null | undefined,
  pool: readonly string[],
): boolean {
  if (citesRubric(descriptor, pool)) return true;
  if (typeof evidence !== 'string') return false;
  for (const m of evidence.matchAll(/[«"“]([^«»"“”]{8,})[»"”]/g)) if (citesRubric(m[1], pool)) return true;
  return false;
}

/** Testi della rubrica a cui un voto di quel criterio può rimandare: descrittori di ogni livello e nota. */
export function rubricPool(criterionId: string, levels: AgentRubricFile | null | undefined): string[] {
  const byLevel = levels?.criteri[criterionId] ?? {};
  return [...Object.values(byLevel), ...(levels?.nota ? [levels.nota] : [])];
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
 * (`"tono": {"score": 4.5, "evidence": "…", "descriptor": "…"}`, come il blocco `hq-eval` dell'evaluatore), le
 * correzioni in `fixes` (stringhe o `{"criterion", "descriptor", "fix"}`) e/o `issues`, le migliorie non bloccanti in
 * `suggestions`. Restituisce null se manca un criterio o il formato è sbagliato. Con i descrittori dei livelli
 * (`opts.levels`), un voto sotto `opts.minScore` senza un descrittore citato finisce in `invalid` (decisione 123).
 */
export function parseCritique(
  text: string,
  rubric: RubricCriterion[],
  opts: CritiqueOptions = {},
): Critique | null {
  // Una sola risposta: se il testo contiene più oggetti con "scores" (es. il revisore cita un JSON trovato nei dati
  // esterni prima del proprio), non si sa quale sia il giudizio: risposta non valida, la consegna non passa.
  if ((text.match(/"scores"\s*:/g)?.length ?? 0) > 1) return null;
  const json = extractJsonObject(text);
  if (!json || typeof json !== 'object') return null;
  const obj = json as {
    scores?: unknown;
    issues?: unknown;
    fixes?: unknown;
    suggestions?: unknown;
    summary?: unknown;
  };
  if (!obj.scores || typeof obj.scores !== 'object') return null;
  const scores: Record<string, number> = {};
  const evidence: Record<string, string> = {};
  const descriptors: Record<string, string> = {};
  const invalid: string[] = [];
  const min = opts.minScore ?? MIN_RUBRIC_SCORE;
  for (const c of rubric) {
    const raw = (obj.scores as Record<string, unknown>)[c.id];
    const entry =
      typeof raw === 'object' && raw !== null
        ? (raw as { score?: unknown; evidence?: unknown; descriptor?: unknown; descrittore?: unknown })
        : null;
    const v = entry ? entry.score : raw;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 1 || v > 5) return null;
    scores[c.id] = v;
    if (entry && typeof entry.evidence === 'string' && entry.evidence.trim())
      evidence[c.id] = entry.evidence.trim();
    const cited = entry ? (entry.descriptor ?? entry.descrittore) : undefined;
    if (typeof cited === 'string' && cited.trim()) descriptors[c.id] = cited.trim();
    const pool = rubricPool(c.id, opts.levels);
    const required = v < min && Object.keys(opts.levels?.criteri[c.id] ?? {}).length > 0;
    if (required && !anchoredToRubric(descriptors[c.id], evidence[c.id], pool)) invalid.push(c.id);
  }
  const strings = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((i): i is string => typeof i === 'string' && i.trim() !== '') : [];
  // correzioni legate a un criterio: bloccanti solo se il criterio è sotto soglia con un giudizio valido
  const blocking: string[] = [];
  const suggestions: string[] = strings(obj.suggestions);
  for (const f of Array.isArray(obj.fixes) ? obj.fixes : []) {
    if (typeof f === 'string') {
      if (f.trim()) blocking.push(f);
      continue;
    }
    if (typeof f !== 'object' || f === null) continue;
    const o = f as Record<string, unknown>;
    const fix = [o.fix, o.correzione, o.text, o.testo].find((x) => typeof x === 'string' && x.trim()) as
      | string
      | undefined;
    if (!fix) continue;
    const id =
      typeof o.criterion === 'string' ? o.criterion : typeof o.criterio === 'string' ? o.criterio : null;
    const known = id !== null && id in scores;
    if (known && ((scores[id] ?? 0) >= min || invalid.includes(id))) suggestions.push(fix);
    else blocking.push(fix);
  }
  return {
    scores,
    issues: [...new Set([...blocking, ...strings(obj.issues)])],
    summary: typeof obj.summary === 'string' ? obj.summary : '',
    evidence,
    suggestions: [...new Set(suggestions)],
    descriptors,
    invalid,
  };
}

/**
 * Seconda richiesta di giudizio (decisione 123): conta solo sui criteri `retried` (voti sotto soglia senza
 * descrittore). Su ogni altro criterio la prima risposta aveva già un giudizio valido e non si perde: vale la seconda
 * solo se è a sua volta valida e non più alta (più severa o uguale). Così la seconda richiesta, che chiede "almeno la
 * soglia se il descrittore è soddisfatto", non può alzare sopra soglia un voto che boccia con il descrittore citato.
 * Una seconda risposta non valida resta non valida (`null`: la consegna non passa).
 */
export function mergeCritiqueRetry(
  first: Critique,
  second: Critique | null,
  retried: readonly string[],
  minScore: number,
): Critique | null {
  if (!second) return null;
  const merged: Critique = {
    ...second,
    scores: { ...second.scores },
    evidence: { ...second.evidence },
    descriptors: { ...second.descriptors },
    invalid: second.invalid.filter((id) => retried.includes(id)),
  };
  let keptFailing = false;
  for (const [id, before] of Object.entries(first.scores)) {
    if (retried.includes(id)) continue;
    const now = second.scores[id];
    if (now !== undefined && !second.invalid.includes(id) && now <= before) continue;
    merged.scores[id] = before;
    if (first.evidence[id] !== undefined) merged.evidence[id] = first.evidence[id];
    else delete merged.evidence[id];
    if (first.descriptors[id] !== undefined) merged.descriptors[id] = first.descriptors[id];
    else delete merged.descriptors[id];
    if (before < minScore) keptFailing = true;
  }
  if (keptFailing) merged.issues = [...new Set([...second.issues, ...first.issues])];
  merged.suggestions = [...new Set([...first.suggestions, ...second.suggestions])];
  return merged;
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
  /** La frase con cui il revisore riassume il giudizio (decisione 500). */
  summary?: string;
  /** Migliorie non bloccanti del revisore (decisione 123). */
  suggestions?: string[];
  /** Criteri senza un giudizio valido (voto sotto soglia senza descrittore anche dopo la seconda richiesta). */
  unjudged?: string[];
  /** Il giudizio è stato chiesto una seconda volta (voti sotto soglia senza descrittore). */
  critiqueRetried?: boolean;
}

export interface QualityResult {
  passed: boolean;
  /** Ultima consegna (anche se non ha superato la soglia). */
  text: string;
  scores: Record<string, number> | null;
  attempts: AttemptRecord[];
  /** Criteri ancora sotto soglia nell'ultimo tentativo. */
  failedCriteria: string[];
  /** Criteri senza un giudizio valido nell'ultimo tentativo (non approvati, ma neppure bocciati). */
  unjudgedCriteria?: string[];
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
  /**
   * Fa valutare la consegna al revisore. Restituisce il testo della risposta. `previousFixes`: le correzioni bloccanti
   * che il revisore aveva chiesto al tentativo precedente (giudizio coerente). `retry`: seconda richiesta, perché i
   * voti di questi criteri erano sotto soglia senza descrittore citato.
   */
  critique(input: {
    attempt: number;
    model: ModelTier;
    deliverable: string;
    previousFixes?: string[];
    retry?: CritiqueRetry;
  }): Promise<string>;
  /**
   * Descrittori dei livelli (`rubrica.json`): con questi ogni voto sotto soglia deve citarne uno, altrimenti il giudizio
   * su quel criterio non vale e si chiede una volta di nuovo (decisione 123).
   */
  rubricLevels?: AgentRubricFile | null;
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
   * Un solo giro di riparazione del formato per run (decisione 122): se la consegna non supera `inspect`, l'agente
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

/** Seconda richiesta di giudizio: criteri con un voto sotto soglia senza descrittore citato. */
export interface CritiqueRetry {
  criteria: Array<{ id: string; score: number }>;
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
  let sourcesAsked = false;
  // correzioni bloccanti chieste dal revisore al tentativo precedente: le rivede, per un giudizio coerente
  let previousFixes: string[] | undefined;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const { phase, model } = modelForAttempt(attempt, p.models);
    let text = await p.draft({ attempt, phase, model, revision });
    let inspected = p.inspect?.(text, { attempt });
    if (inspected?.text) text = inspected.text;
    let formatRepair: AttemptRecord['formatRepair'];
    const onlySources = (issues: string[]) => issues.length > 0 && issues.every(isSourcesIssue);
    if (
      inspected?.repairable &&
      inspected.issues.length > 0 &&
      !onlySources(inspected.issues) &&
      p.repairFormat &&
      !repairUsed
    ) {
      repairUsed = true;
      const repaired = await p.repairFormat({
        attempt,
        phase,
        model,
        previous: text,
        issues: inspected.issues,
      });
      const again = p.inspect?.(repaired, { attempt }) ?? { issues: [] };
      formatRepair = { issues: inspected.issues, fixed: again.issues.every(isSourcesIssue) };
      text = again.text ?? repaired;
      inspected = again;
    }
    // le fonti mancanti hanno un giro loro (decisione 490): non consuma né un tentativo né la riparazione del formato
    if (inspected && onlySources(inspected.issues) && p.repairFormat && !sourcesAsked) {
      sourcesAsked = true;
      const completed = await p.repairFormat({
        attempt,
        phase,
        model,
        previous: text,
        issues: inspected.issues,
      });
      const again = p.inspect?.(completed, { attempt }) ?? { issues: [] };
      text = again.text ?? completed;
      inspected = again;
    }
    last = text;
    const willCritique = p.models.critique !== null && !inspected?.skipCritique;
    const blocking = [
      // le fonti non bocciano mai: se nessuno le ha date, le aggiunge il codice alla fine
      ...(inspected?.issues ?? []).filter((issue) => !isSourcesIssue(issue)),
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

    const parse = (r: string) => parseCritique(r, p.rubric, { minScore, levels: p.rubricLevels ?? null });
    const ask = {
      attempt,
      model: p.models.critique,
      deliverable: text,
      ...(previousFixes ? { previousFixes } : {}),
    };
    let critique = parse(await p.critique(ask));
    // un voto sotto soglia senza descrittore non vale: si chiede il giudizio una seconda volta (decisione 123)
    let critiqueRetried = false;
    if (critique && critique.invalid.length > 0) {
      critiqueRetried = true;
      const first = critique;
      const second = parse(
        await p.critique({
          ...ask,
          retry: { criteria: first.invalid.map((id) => ({ id, score: first.scores[id] ?? 1 })) },
        }),
      );
      // la seconda risposta conta sui criteri richiesti; i giudizi validi della prima non si perdono
      critique = mergeCritiqueRetry(first, second, first.invalid, minScore);
    }
    const scores = critique?.scores ?? Object.fromEntries(p.rubric.map((c) => [c.id, 1]));
    const issues = critique
      ? critique.issues
      : ['La risposta del revisore non era valida: la consegna non è stata verificata e non può passare.'];
    // senza giudizio valido su un criterio: non approva (il tentativo non passa) ma non boccia quel criterio
    const unjudged = critique?.invalid ?? [];
    const failed = critique
      ? failedCriteria(scores, p.rubric, minScore).filter((id) => !unjudged.includes(id))
      : p.rubric.map((c) => c.id);
    const rec: AttemptRecord = {
      attempt,
      phase,
      model,
      text,
      scores: critique ? scores : null,
      issues,
      ...(critique?.summary.trim() ? { summary: critique.summary.trim() } : {}),
      evidence: critique?.evidence ?? {},
      failed,
      passed: critique !== null && failed.length === 0 && unjudged.length === 0,
      ...(formatRepair ? { formatRepair } : {}),
      ...(critique && critique.suggestions.length > 0 ? { suggestions: critique.suggestions } : {}),
      ...(unjudged.length > 0 ? { unjudged } : {}),
      ...(critiqueRetried ? { critiqueRetried } : {}),
    };
    attempts.push(rec);
    await p.onAttempt?.(rec);
    if (rec.passed) return { passed: true, text, scores, attempts, failedCriteria: [] };
    previousFixes = critique && issues.length > 0 ? issues : undefined;
    // senza un giudizio valido l'agente non riceve voti inventati (tutti 1): solo la nota che non è stata valutata
    revision = {
      previous: text,
      scores: critique ? scores : {},
      issues,
      attempt: attempt + 1,
      evidence: critique?.evidence ?? {},
      minScore,
      ...(unjudged.length > 0 ? { unjudged } : {}),
    };
  }

  const lastRec = attempts[attempts.length - 1];
  return {
    passed: false,
    text: last,
    scores: lastRec?.scores ?? null,
    attempts,
    failedCriteria: lastRec?.failed ?? [],
    ...(lastRec?.unjudged ? { unjudgedCriteria: lastRec.unjudged } : {}),
  };
}
