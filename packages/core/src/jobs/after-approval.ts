import type { ActionSpec, AutomationSpec, Draft, Id } from '../contracts/index.ts';

/** Quale bozza approvata serve a un lavoro: di quale agente e di quale azione (null = qualunque). */
export interface ApprovalSource {
  agentSlug: string | null;
  actionId: string | null;
}

const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);

function parseSource(of: string): ApprovalSource {
  const dot = of.indexOf('.');
  return dot < 0
    ? { agentSlug: null, actionId: of }
    : { agentSlug: of.slice(0, dot), actionId: of.slice(dot + 1) };
}

/**
 * Da quali bozze approvate parte un'automazione: `after_approval` ("<agente>.<azione>", o la sola azione; anche più d'una)
 * oppure evento `draft.approved` col suo filtro. Nessuna per le altre.
 */
export function approvalSources(
  automation: Pick<AutomationSpec, 'trigger'> | null | undefined,
): ApprovalSource[] {
  const t = automation?.trigger;
  if (t?.type === 'event' && t.event === 'draft.approved')
    return [{ agentSlug: text(t.filter?.agentSlug), actionId: text(t.filter?.actionId) }];
  return t?.type === 'after_approval' ? [t.of].flat().map(parseSource) : [];
}

export type StartsFrom = Pick<AutomationSpec, 'trigger' | 'startsFrom'>;

/** Le bozze approvate da cui il lavoro parte, comunque lo si lanci: quelle che lo fanno partire e `startsFrom`. */
export function draftSources(automation: StartsFrom | null | undefined): ApprovalSource[] {
  return [...approvalSources(automation), ...(automation?.startsFrom ?? []).map(parseSource)];
}

/** Una bozza approvata resta tale anche dopo l'esecuzione, comunque sia andata. */
export const APPROVED_STATUSES = ['approved', 'edited', 'executed', 'failed'] as const;

export interface ClientScope {
  workspaceId: Id;
  clientId: Id | null;
}

type StartingFields = Pick<Draft, 'workspaceId' | 'clientId' | 'status' | 'agentSlug' | 'actionId'>;

/** Il lavoro può partire da questa bozza: approvata, del suo cliente, e di quelle che gli servono. */
export function canStartFrom<D extends StartingFields>(
  automation: StartsFrom,
  draft: D | null,
  scope: ClientScope,
): draft is D {
  return (
    draft !== null &&
    draft.workspaceId === scope.workspaceId &&
    draft.clientId === scope.clientId &&
    (APPROVED_STATUSES as readonly string[]).includes(draft.status) &&
    matchesSource(draftSources(automation), draft)
  );
}

export function matchesSource(
  sources: readonly ApprovalSource[],
  draft: { agentSlug: string; actionId: string },
): boolean {
  return sources.some(
    (s) =>
      (s.agentSlug === null || s.agentSlug === draft.agentSlug) &&
      (s.actionId === null || s.actionId === draft.actionId),
  );
}

/**
 * Una spesa che produce file (immagini, video): ciò che la segue parte quando i file ci sono, non all'ok (decisione 554).
 * Il budget di una campagna è una spesa senza `cost`: non produce niente.
 */
export const producesFiles = (action: Pick<ActionSpec, 'level' | 'cost'> | null | undefined): boolean =>
  action?.level === 'spend' && action.cost !== undefined;

/** True se l'automazione `after_approval` parte dopo l'ok a quella bozza. */
export function followsDraft(
  automation: Pick<AutomationSpec, 'trigger'>,
  draft: { agentSlug: string; actionId: string },
): boolean {
  return automation.trigger.type === 'after_approval' && matchesSource(approvalSources(automation), draft);
}

/** Un passo di un piano di Zeno (`chain_run_steps`), quanto basta per sapere se fa già un certo lavoro. */
export interface PlanStepRef {
  position: number;
  agentSlug: string;
  automationId: string | null;
  status: string;
  runId: string | null;
}

/**
 * True se il piano da cui nasce la bozza prevede già quel lavoro: stesso agente e stessa automazione, oppure un passo
 * successivo dello stesso agente senza automazione indicata. Un passo saltato o fermato non lo farà.
 */
export function planCovers(
  steps: readonly PlanStepRef[],
  work: { agentSlug: string; automationId: string; afterRunId: string | null },
): boolean {
  const from = steps.find((s) => s.runId !== null && s.runId === work.afterRunId)?.position ?? -1;
  return steps.some(
    (s) =>
      s.agentSlug === work.agentSlug &&
      s.status !== 'skipped' &&
      s.status !== 'stopped' &&
      (s.automationId === work.automationId || (s.automationId === null && s.position > from)),
  );
}
