import { type CostLedger, monthOf, type SpendRecord } from './ledger.ts';
import { decideSpend, type SpendDecision } from './policy.ts';
import {
  type CostEstimate,
  estimateCost,
  type GenerationRequest,
  PRICE_LIST,
  type PriceList,
} from './pricing.ts';

export interface SpendQuery {
  workspaceId: string;
  request: GenerationRequest;
  /** Tetto mensile del workspace (da `workspace_settings`). */
  workspaceCapEur: number;
  maxPerRunEur?: number | null;
  spentInRunEur?: number;
  clientId?: string | null;
  clientCapEur?: number | null;
  now?: Date;
  timeZone?: string;
}

export interface SpendCheck {
  estimate: CostEstimate;
  decision: SpendDecision;
  spentThisMonthEur: number;
  month: string;
}

/**
 * Stima prima di ogni generazione e decide: autonomia o conferma. Il risultato `confirm` va mostrato
 * (importo, motivi) e, se approvato, la spesa si registra con `recordSpend` indicando chi ha confermato.
 */
export class SpendGate {
  private readonly ledger: CostLedger;
  private readonly list: PriceList;

  constructor(ledger: CostLedger, list: PriceList = PRICE_LIST) {
    this.ledger = ledger;
    this.list = list;
  }

  async check(q: SpendQuery): Promise<SpendCheck> {
    const month = monthOf(q.now ?? new Date(), q.timeZone);
    const estimate = estimateCost(q.request, this.list);
    const spent = await this.ledger.spent(q.workspaceId, month);
    const clientSpent =
      q.clientId && q.clientCapEur != null && q.clientCapEur > 0
        ? await this.ledger.spent(q.workspaceId, month, { clientId: q.clientId })
        : 0;
    const decision = decideSpend({
      kind: q.request.kind,
      estimate,
      workspaceCapEur: q.workspaceCapEur,
      spentThisMonthEur: spent,
      ...(q.maxPerRunEur !== undefined ? { maxPerRunEur: q.maxPerRunEur } : {}),
      ...(q.spentInRunEur !== undefined ? { spentInRunEur: q.spentInRunEur } : {}),
      ...(q.clientCapEur !== undefined ? { clientCapEur: q.clientCapEur } : {}),
      spentThisMonthClientEur: clientSpent,
    });
    return { estimate, decision, spentThisMonthEur: spent, month };
  }

  /** Registra la spesa dopo la generazione. */
  record(
    check: SpendCheck,
    input: Omit<SpendRecord, 'mode' | 'estimatedEur' | 'units' | 'unit' | 'model' | 'service'> & {
      request: GenerationRequest;
      actualEur?: number | null;
    },
  ) {
    const { request, ...rest } = input;
    return this.ledger.record({
      ...rest,
      service: request.service,
      model: request.model,
      units: check.estimate.units,
      unit: check.estimate.unit ?? 'generation',
      estimatedEur: check.estimate.costEur ?? 0,
      mode: check.decision.mode,
    });
  }
}
