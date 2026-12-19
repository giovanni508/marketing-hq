import type { Feedback, LearningRepository, Run, RunRepository } from '@hq/core';
import { type KpiSignal, type RunScore, scoreRun } from './scoring.ts';

/** Lettura dei feedback di una run (comprese le sue bozze). */
export interface FeedbackReader {
  listForRun(workspaceId: string, runId: string): Promise<Feedback[]>;
}

/** `FeedbackReader` sopra `LearningRepository.listFeedback` del contratto (DataStore). */
export function feedbackReaderFrom(repo: Pick<LearningRepository, 'listFeedback'>): FeedbackReader {
  return { listForRun: (_workspaceId, runId) => repo.listFeedback(runId) };
}

export interface EvaluateRunInput {
  /** Punteggi della rubrica di autovalutazione (1-5) o la loro media. */
  selfEval?: number[] | number | null;
  kpis?: KpiSignal[];
  /** Errori dei tool contati dal runner. */
  toolErrors?: number;
  /** Tetto di costo della run (dal manifest). */
  maxCostEur?: number | null;
  /** Salva il punteggio su `runs.score` (default sì). */
  persist?: boolean;
}

export interface EvaluatedRun {
  run: Run;
  result: RunScore;
}

/** Automazione di Alfred "valutazione di ogni run": combina autovalutazione, feedback e KPI e salva il punteggio. */
export async function evaluateRun(
  deps: { runs: Pick<RunRepository, 'get' | 'update'>; feedback: FeedbackReader },
  runId: string,
  input: EvaluateRunInput = {},
): Promise<EvaluatedRun> {
  const run = await deps.runs.get(runId);
  if (!run) throw new Error(`run ${runId} non trovata`);
  const feedback = await deps.feedback.listForRun(run.workspaceId, run.id);
  const cost = run.costActualEur ?? run.costEstimatedEur;
  const result = scoreRun({
    selfEval: input.selfEval ?? null,
    feedback,
    kpis: input.kpis ?? [],
    process: {
      toolErrors: input.toolErrors ?? 0,
      attempts: run.attempts,
      costEur: cost,
      maxCostEur: input.maxCostEur ?? null,
    },
  });
  if (result.score !== null && input.persist !== false)
    return { run: await deps.runs.update(run.id, { score: result.score }), result };
  return { run, result };
}
