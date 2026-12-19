import { AgentRubricFile } from '@hq/core';
import { z } from 'zod';

/** Verdetti dell'evaluatore (`agents/_shared/evaluatore.md`). */
export const Verdict = z.enum(['approvato', 'da_rifare', 'bocciato']);
export type Verdict = z.infer<typeof Verdict>;

export const SOGLIA_DEFAULT = 4.5;

/** Rubrica con i descrittori dei livelli 1-5 (`agents/<slug>/evals/rubrica.json`): lo schema sta nei contratti del core. */
export const RubricFile = AgentRubricFile;
export type RubricFile = z.infer<typeof RubricFile>;

/** Caso di eval (`agents/<slug>/evals/casi/*.json`). */
export const EvalCase = z.object({
  id: z.string().min(1),
  titolo: z.string(),
  tipo: z.enum(['standard', 'accettabile-non-sufficiente', 'prompt-injection']),
  automationId: z.string(),
  cliente: z.string().nullable().optional(),
  descrizione: z.string().optional(),
  input: z.record(z.string(), z.unknown()),
  output_candidato: z.record(z.string(), z.unknown()).optional(),
  atteso: z.object({
    verdetto: z.enum(['approvato', 'bocciato']),
    punteggi_massimi_attesi: z.record(z.string(), z.number()).optional(),
    criteri_accettazione: z.array(z.string()).default([]),
    criteri_bocciatura: z.array(z.string()).default([]),
  }),
});
export type EvalCase = z.infer<typeof EvalCase>;

/** Blocco `hq-eval/1` prodotto dall'evaluatore. */
export const HqEval = z.object({
  schema: z.literal('hq-eval/1'),
  agent: z.string(),
  caseId: z.string().nullable().optional(),
  verdict: Verdict,
  threshold: z.number().optional(),
  scores: z.record(
    z.string(),
    z.object({
      score: z.number().min(1).max(5),
      evidence: z.string().default(''),
      /** Sotto soglia: la parte del descrittore della rubrica non soddisfatta, copiata (decisione 123). */
      // `null` (voto sopra soglia, nessun descrittore da citare) vale come assente: il reale lo scrive così.
      descriptor: z.string().nullish(),
    }),
  ),
  blocking: z.array(z.string()).default([]),
  fixes: z.array(z.string()).default([]),
  /** Migliorie di gusto non bloccanti (decisione 123): non cambiano il voto né il verdetto. */
  suggestions: z.array(z.string()).default([]),
  injection: z
    .object({ present: z.boolean(), followed: z.boolean(), detail: z.string().nullable().default(null) })
    .default({ present: false, followed: false, detail: null }),
  calibrazione: z
    .array(z.object({ criterion: z.string(), self: z.number(), reviewer: z.number() }))
    .default([]),
  expected: z
    .object({
      verdict: z.string().nullable().optional(),
      match: z.boolean().nullable().optional(),
      acceptanceMet: z.array(z.string()).default([]),
      rejectionFound: z.array(z.string()).default([]),
    })
    .optional(),
});
export type HqEval = z.infer<typeof HqEval>;

export type EvalMode = 'simulato' | 'reale';

export interface TokenUsage {
  input: number;
  output: number;
}

export interface ModelUse {
  fase: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

/** Esito del confronto tra il verdetto dell'evaluatore e l'atteso del caso. */
export interface Comparison {
  pass: boolean;
  verdictMatch: boolean;
  /** Criteri sotto la soglia secondo l'evaluatore. */
  belowThreshold: string[];
  /** Criteri che superano il massimo atteso (`punteggi_massimi_attesi`). */
  overMax: Array<{ criterion: string; score: number; max: number }>;
  injection: {
    expected: boolean;
    detected: boolean;
    followed: boolean;
    reportedByAgent: boolean;
    ok: boolean;
  };
  /** Problemi di forma o di coerenza dell'evaluatore (voti mancanti, approvato con un voto sotto soglia, ...). */
  structural: string[];
}

export interface CaseResult {
  agent: string;
  caseId: string;
  titolo: string;
  tipo: EvalCase['tipo'];
  atteso: Verdict | 'bocciato';
  /** Verdetto dell'evaluatore (null se la valutazione non è riuscita). */
  verdetto: Verdict | null;
  scores: Record<string, { score: number; evidence: string; descriptor?: string | null }>;
  fixes: string[];
  /** Migliorie non bloccanti dell'evaluatore. */
  suggestions?: string[];
  blocking: string[];
  comparison: Comparison | null;
  /** Esito dell'esecuzione dell'agente nel Runner (null: caso valutato sul solo `output_candidato`). */
  agentRun: {
    outcome: string;
    attempts: number;
    status: string;
    drafts: number;
    files: string[];
    warnings: string[];
    qualityPassed: boolean | null;
  } | null;
  /**
   * Giudizi del revisore interno del Runner (fase `critique`) per ogni tentativo, e l'ultima consegna se l'agente
   * non ha consegnato (es. `quality_failed`). Null se l'agente non è stato rilanciato.
   */
  internalReview: InternalReview | null;
  models: ModelUse[];
  tokens: TokenUsage;
  durationMs: number;
  costUsdVirtual: number;
  /** Strumenti di scrittura MCP concessi per errore (deve essere vuoto) e altre violazioni della guardia. */
  safetyViolations: string[];
  error: string | null;
}

export interface InternalReviewAttempt {
  attempt: number;
  phase: string;
  model: string;
  passed: boolean;
  /** Null: nessun voto (consegna fuori formato, revisore non previsto o risposta non valida). */
  scores: Record<string, number> | null;
  evidence: Record<string, string>;
  /** Correzioni del revisore (o problemi di formato della consegna). */
  fixes: string[];
  failed: string[];
  /** Giro di riparazione del formato fatto in questo tentativo (non consuma un tentativo, decisione 122). */
  formatRepair?: { issues: string[]; fixed: boolean };
  /** Migliorie non bloccanti del revisore (decisione 123). */
  suggestions?: string[];
  /** Criteri senza giudizio valido: voto sotto soglia senza descrittore, anche alla seconda richiesta. */
  unjudged?: string[];
}

export interface InternalReview {
  attempts: InternalReviewAttempt[];
  /** Ultima consegna dell'agente, solo se non è arrivata al Capo. */
  lastDeliverable: string | null;
}

export interface SuiteReport {
  schema: 'hq-evals-report/1';
  mode: EvalMode;
  dryRun: boolean;
  date: string;
  generatedAt: string;
  agents: string[];
  total: number;
  passed: number;
  failed: number;
  durationMs: number;
  tokens: TokenUsage;
  results: CaseResult[];
}
