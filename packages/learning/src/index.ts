/** Apprendimento: feedback, diff delle modifiche, punteggio delle run. */

export { type DiffStats, diffPayloads, diffText, payloadToText, type TextDiff } from './diff.ts';
export {
  type EvaluatedRun,
  type EvaluateRunInput,
  evaluateRun,
  type FeedbackReader,
  feedbackReaderFrom,
} from './evaluate.ts';
export { FeedbackError, FeedbackRecorder, type FeedbackTarget, type RecordedEdit } from './feedback.ts';
export {
  feedbackValue,
  type KpiSignal,
  kpiValue,
  PENALTY,
  REJECTION_CAP,
  type RunScore,
  type RunScoreInput,
  SCORE_WEIGHTS,
  type ScoreComponent,
  type ScoreComponentKind,
  type ScoreWeights,
  SIGNAL_WEIGHTS,
  scoreRun,
} from './scoring.ts';
