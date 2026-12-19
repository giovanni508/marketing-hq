/** Classificazione dei clienti per settore: euristica locale, interfaccia LLM, proposta in Approvazioni. */

export {
  AGREEMENT_BONUS,
  buildClassificationDraft,
  CLASSIFICATION_ACTION_ID,
  type ClassifyDeps,
  type ClassifyInput,
  type ClassifyOutcome,
  classifyClient,
  combineClassifications,
  DISAGREEMENT_CAP,
  HEURISTIC_OPINION_MIN,
  type SectorAssignment,
  type SectorAssignmentWriter,
  sectorWriterFrom,
} from './classify.ts';
export { HEURISTIC, HeuristicClassifier, type HeuristicOptions } from './heuristic.ts';
export { DEFAULT_KEYWORDS, FIELD_WEIGHTS } from './keywords.ts';
export {
  buildClassificationPrompt,
  ClassificationParseError,
  type LlmRun,
  LlmSectorClassifier,
  parseClassificationResponse,
} from './llm.ts';
export {
  CLASSIFICATION_AUTO_APPLY_THRESHOLD,
  type ClientProfile,
  type SectorClassification,
  type SectorClassifier,
  type SectorScore,
} from './types.ts';
