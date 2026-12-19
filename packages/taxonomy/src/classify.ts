import {
  type Actor,
  CLASSIFICATION_AUTO_APPLY_THRESHOLD,
  type ClientExtrasRepository,
  type Draft,
  type DraftRepository,
  type EventBus,
  type SectorNode,
} from '@hq/core';
import { HeuristicClassifier } from './heuristic.ts';
import type { ClientProfile, SectorClassification, SectorClassifier, SectorScore } from './types.ts';

/** Confidenza massima quando il classificatore LLM e quello euristico non sono d'accordo sul principale. */
export const DISAGREEMENT_CAP = 0.75;
/** Quanto sale la confidenza quando sono d'accordo. */
export const AGREEMENT_BONUS = 0.05;
/** L'euristica "ha un'opinione" solo sopra questa confidenza. */
export const HEURISTIC_OPINION_MIN = 0.5;

/**
 * Combina il classificatore LLM (di Alfred) con l'euristica locale usata come controllo:
 * - d'accordo sul principale: confidenza = max + 0.05 (al massimo 1);
 * - in disaccordo e l'euristica ha un'opinione (>= 0.5): confidenza limitata a 0.75, quindi va in Approvazioni;
 * - altrimenti vale l'LLM.
 */
export function combineClassifications(
  llm: SectorClassification,
  heuristic: SectorClassification,
): SectorClassification {
  const lp = llm.sectors[0];
  const hp = heuristic.sectors[0];
  if (!lp) return heuristic.sectors.length > 0 ? heuristic : llm;
  if (!hp || hp.confidence < HEURISTIC_OPINION_MIN) return { ...llm, source: 'llm' };
  const sectors: SectorScore[] = llm.sectors.map((s) => ({ ...s }));
  const first = sectors[0] as SectorScore;
  if (hp.slug === lp.slug) {
    first.confidence = Math.min(
      1,
      Math.round((Math.max(lp.confidence, hp.confidence) + AGREEMENT_BONUS) * 100) / 100,
    );
    return { sectors, rationale: llm.rationale, source: 'heuristic+llm' };
  }
  first.confidence = Math.min(first.confidence, DISAGREEMENT_CAP);
  return {
    sectors,
    rationale: `${llm.rationale} (attenzione: le parole chiave suggerivano "${hp.slug}")`.trim(),
    source: 'heuristic+llm',
  };
}

export interface SectorAssignment {
  clientId: string;
  sectorId: string;
  confidence: number;
  isPrimary: boolean;
  source: 'agent';
  confirmed: boolean;
}

/** Dove scrivere le assegnazioni quando si applicano da sole. */
export interface SectorAssignmentWriter {
  setClientSectors(clientId: string, assignments: SectorAssignment[]): Promise<void>;
}

/** `SectorAssignmentWriter` sopra `ClientExtrasRepository.setSectors` del contratto (DataStore). */
export function sectorWriterFrom(repo: Pick<ClientExtrasRepository, 'setSectors'>): SectorAssignmentWriter {
  return {
    async setClientSectors(clientId, assignments) {
      await repo.setSectors(
        clientId,
        assignments.map((a) => ({
          sectorId: a.sectorId,
          confidence: a.confidence,
          isPrimary: a.isPrimary,
          source: a.source,
          confirmed: a.confirmed,
        })),
      );
    },
  };
}

export interface ClassifyDeps {
  classifier: SectorClassifier;
  /** Controllo incrociato locale; di default l'euristica. Passa `null` per disattivarlo. */
  heuristic?: SectorClassifier | null;
  drafts?: Pick<DraftRepository, 'create'>;
  writer?: SectorAssignmentWriter;
  bus?: Pick<EventBus, 'publish'>;
  now?: () => Date;
}

export interface ClassifyInput {
  workspaceId: string;
  clientId: string;
  profile: ClientProfile;
  taxonomy: SectorNode[];
  runId?: string | null;
  actor?: Actor;
  threshold?: number;
}

export interface ClassifyOutcome {
  classification: SectorClassification;
  /** Settori risolti sulla tassonomia del workspace. */
  assignments: SectorAssignment[];
  /** Sopra la soglia: si applica da sola e resta modificabile. Sotto: proposta in Approvazioni. */
  autoApplied: boolean;
  draft: Draft | null;
}

type DraftInput = Parameters<DraftRepository['create']>[0];

export const CLASSIFICATION_ACTION_ID = 'classificazione-settore';

/** Bozza per Approvazioni con la proposta di classificazione. */
export function buildClassificationDraft(input: {
  workspaceId: string;
  clientId: string;
  clientName: string;
  runId: string | null;
  classification: SectorClassification;
  assignments: SectorAssignment[];
  taxonomy: SectorNode[];
}): DraftInput {
  const byId = new Map(input.taxonomy.map((n) => [n.id, n]));
  const lines = input.assignments.map((a) => {
    const n = byId.get(a.sectorId);
    return `${a.isPrimary ? 'principale' : 'secondario'}: ${n?.name ?? a.sectorId} (${Math.round(a.confidence * 100)}%)`;
  });
  const primary = input.assignments.find((a) => a.isPrimary);
  const title = primary
    ? `Settore proposto per ${input.clientName}: ${byId.get(primary.sectorId)?.name ?? '?'} (${Math.round(primary.confidence * 100)}%)`
    : `Settore da scegliere per ${input.clientName}`;
  return {
    workspaceId: input.workspaceId,
    runId: input.runId,
    clientId: input.clientId,
    agentSlug: 'alfred',
    actionId: CLASSIFICATION_ACTION_ID,
    level: 'draft',
    isPublication: false,
    title,
    rationale: [
      primary
        ? `Confidenza sotto la soglia dell'${Math.round(CLASSIFICATION_AUTO_APPLY_THRESHOLD * 100)}%: serve una conferma.`
        : 'Non è stato riconosciuto nessun settore: scegline uno.',
      input.classification.rationale,
      ...lines,
    ]
      .filter(Boolean)
      .join('\n'),
    estimatedImpact: 'Decide quale playbook e quali lezioni di settore usano gli agenti per questo cliente.',
    estimatedCostEur: null,
    payload: {
      kind: 'sector_classification',
      source: input.classification.source,
      sectors: input.assignments.map((a) => ({
        sectorId: a.sectorId,
        slug: byId.get(a.sectorId)?.slug ?? '',
        confidence: a.confidence,
        isPrimary: a.isPrimary,
      })),
    },
    originalPayload: null,
    diff: null,
    status: 'pending',
    decisionReason: null,
    createdBy: null,
    executedAt: null,
    executionResult: null,
    driveLinks: [],
    lockedBy: null,
    lockedUntil: null,
  };
}

/**
 * Classifica un cliente. Il classificatore principale è quello LLM di Alfred (interfaccia `SectorClassifier`);
 * l'euristica locale lo controlla. Sopra la soglia applica e annuncia `client.classified`; sotto crea la bozza.
 */
export async function classifyClient(deps: ClassifyDeps, input: ClassifyInput): Promise<ClassifyOutcome> {
  const threshold = input.threshold ?? CLASSIFICATION_AUTO_APPLY_THRESHOLD;
  const heuristic = deps.heuristic === undefined ? new HeuristicClassifier() : deps.heuristic;
  const primary = await deps.classifier.classify(input.profile, input.taxonomy);
  const classification =
    heuristic && deps.classifier !== heuristic
      ? combineClassifications(primary, await heuristic.classify(input.profile, input.taxonomy))
      : primary;

  const bySlug = new Map(input.taxonomy.map((n) => [n.slug, n]));
  const assignments: SectorAssignment[] = classification.sectors.flatMap((s) => {
    const node = bySlug.get(s.slug);
    return node
      ? [
          {
            clientId: input.clientId,
            sectorId: node.id,
            confidence: s.confidence,
            isPrimary: s.isPrimary,
            source: 'agent' as const,
            confirmed: false,
          },
        ]
      : [];
  });
  const primaryAssignment = assignments.find((a) => a.isPrimary);
  // si applica da sola solo se sopra soglia E c'è chi scrive: senza writer non si annuncia "applicata"
  const autoApplied = !!primaryAssignment && primaryAssignment.confidence >= threshold && !!deps.writer;

  let draft: Draft | null = null;
  if (autoApplied && deps.writer) {
    // si confermano solo i settori sopra soglia: un secondario a bassa confidenza resta da confermare
    const applied = assignments.map((a) => ({ ...a, confirmed: a.confidence >= threshold }));
    await deps.writer.setClientSectors(input.clientId, applied);
    assignments.splice(0, assignments.length, ...applied);
  } else if (deps.drafts) {
    const client = input.profile.name;
    draft = await deps.drafts.create(
      buildClassificationDraft({
        workspaceId: input.workspaceId,
        clientId: input.clientId,
        clientName: client,
        runId: input.runId ?? null,
        classification,
        assignments,
        taxonomy: input.taxonomy,
      }),
    );
  }

  await deps.bus?.publish({
    id: crypto.randomUUID(),
    type: 'client.classified',
    workspaceId: input.workspaceId,
    occurredAt: (deps.now ?? (() => new Date()))().toISOString(),
    actor: input.actor ?? { type: 'agent', agentSlug: 'alfred' },
    payload: {
      clientId: input.clientId,
      sectors: assignments.map((a) => ({
        sectorId: a.sectorId,
        slug: input.taxonomy.find((n) => n.id === a.sectorId)?.slug ?? '',
        confidence: a.confidence,
        isPrimary: a.isPrimary,
      })),
      autoApplied,
    },
  });
  return { classification, assignments, autoApplied, draft };
}
