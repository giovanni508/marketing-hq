import type { AutomationSpec } from '../contracts/index.ts';

/** Quale bozza approvata serve a un lavoro: di quale agente e di quale azione (null = qualunque). */
export interface ApprovalSource {
  agentSlug: string | null;
  actionId: string | null;
}

const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);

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
  if (t?.type !== 'after_approval') return [];
  return [t.of].flat().map((of) => {
    const dot = of.indexOf('.');
    return dot < 0
      ? { agentSlug: null, actionId: of }
      : { agentSlug: of.slice(0, dot), actionId: of.slice(dot + 1) };
  });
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
