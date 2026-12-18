import {
  type Actor,
  type CollaborationRepository,
  type CostEntry,
  type CostRepository,
  romeMonth,
} from '@hq/core';
import { ALERT_WARNING_RATIO } from './policy.ts';

export class CostError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CostError';
  }
}

/** Mese `AAAA-MM` nel fuso indicato (default Roma): la stessa funzione del core. */
export function monthOf(date: Date, timeZone = 'Europe/Rome'): string {
  return romeMonth(date, timeZone);
}

export interface SpendRecord {
  workspaceId: string;
  service: string;
  model: string | null;
  units: number;
  unit: string;
  /** Stima in euro; null = costo non stimabile (la voce si registra a 0 € con `costUnknown`). */
  estimatedEur: number | null;
  actualEur?: number | null;
  runId?: string | null;
  draftId?: string | null;
  clientId?: string | null;
  /** Chi ha lanciato la generazione e su quale account dell'agenzia. */
  userId?: string | null;
  accountLabel?: string | null;
  /** Chi ha confermato (obbligatorio se la decisione era "conferma"). */
  confirmedBy?: string | null;
  /** La decisione presa dalla policy: con `confirm` serve `confirmedBy`. */
  mode: 'autonomous' | 'confirm';
}

/** Registro costi: somma le spese di tutte le persone sull'account dell'agenzia. */
export class CostLedger {
  private readonly repo: CostRepository;

  constructor(repo: CostRepository) {
    this.repo = repo;
  }

  async record(r: SpendRecord): Promise<CostEntry> {
    if (r.mode === 'confirm' && !r.confirmedBy)
      throw new CostError("una spesa che richiedeva conferma non ha chi l'ha confermata");
    if ((r.estimatedEur ?? 0) < 0 || (r.actualEur ?? 0) < 0) throw new CostError('importo negativo');
    const costUnknown = r.estimatedEur == null && r.actualEur == null;
    return this.repo.record({
      workspaceId: r.workspaceId,
      runId: r.runId ?? null,
      draftId: r.draftId ?? null,
      clientId: r.clientId ?? null,
      service: r.service,
      model: r.model,
      units: r.units,
      unit: r.unit,
      costEstimatedEur: r.estimatedEur ?? 0,
      costActualEur: r.actualEur ?? null,
      userId: r.userId ?? null,
      accountLabel: r.accountLabel ?? null,
      confirmedBy: r.mode === 'confirm' ? (r.confirmedBy ?? null) : null,
      ...(costUnknown ? { costUnknown: true } : {}),
    });
  }

  spent(
    workspaceId: string,
    month: string,
    options?: { clientId?: string; service?: string },
  ): Promise<number> {
    return this.repo.monthTotalEur(workspaceId, month, options);
  }
}

export type AlertLevel = 'info' | 'warning' | 'critical';

export interface CostAlert {
  level: AlertLevel;
  scope: 'workspace' | 'client' | 'service';
  /** Id del cliente o del servizio, se pertinente. */
  subject: string | null;
  message: string;
  spentEur: number;
  capEur: number;
}

const eur = (n: number) => `${(Math.round(n * 100) / 100).toFixed(2).replace('.', ',')} €`;

/** Avviso per la parete schermi: sopra l'80% del tetto è warning, a tetto raggiunto critical. Con tetto 0 e spese confermate, info. */
export function evaluateCap(input: {
  scope: CostAlert['scope'];
  subject?: string | null;
  label: string;
  spentEur: number;
  capEur: number;
  warningRatio?: number;
}): CostAlert | null {
  const { spentEur, capEur } = input;
  const base = { scope: input.scope, subject: input.subject ?? null, spentEur, capEur };
  if (capEur <= 0)
    return spentEur > 0
      ? {
          ...base,
          level: 'info',
          message: `${input.label}: ${eur(spentEur)} spesi con tetto a 0 € (tutte spese confermate a mano)`,
        }
      : null;
  const ratio = spentEur / capEur;
  if (ratio >= 1)
    return {
      ...base,
      level: 'critical',
      message: `${input.label}: tetto raggiunto (${eur(spentEur)} su ${eur(capEur)})`,
    };
  if (ratio >= (input.warningRatio ?? ALERT_WARNING_RATIO))
    return {
      ...base,
      level: 'warning',
      message: `${input.label}: ${Math.round(ratio * 100)}% del tetto (${eur(spentEur)} su ${eur(capEur)})`,
    };
  return null;
}

/** Calcola gli avvisi del mese per workspace e, se indicati, per ogni cliente con un tetto. */
export async function monthAlerts(
  ledger: Pick<CostLedger, 'spent'>,
  input: {
    workspaceId: string;
    month: string;
    workspaceCapEur: number;
    clients?: Array<{ id: string; name: string; capEur: number }>;
  },
): Promise<CostAlert[]> {
  const out: CostAlert[] = [];
  const ws = evaluateCap({
    scope: 'workspace',
    label: 'Spesa del workspace',
    spentEur: await ledger.spent(input.workspaceId, input.month),
    capEur: input.workspaceCapEur,
  });
  if (ws) out.push(ws);
  for (const c of input.clients ?? []) {
    if (c.capEur <= 0) continue;
    const a = evaluateCap({
      scope: 'client',
      subject: c.id,
      label: `Spesa di ${c.name}`,
      spentEur: await ledger.spent(input.workspaceId, input.month, { clientId: c.id }),
      capEur: c.capEur,
    });
    if (a) out.push(a);
  }
  return out;
}

/** Scrive gli avvisi nel feed attività (appaiono sulla parete schermi). */
export async function publishAlerts(
  feed: Pick<CollaborationRepository, 'logActivity'>,
  workspaceId: string,
  alerts: CostAlert[],
  actor: Actor = { type: 'system' },
): Promise<void> {
  for (const a of alerts)
    await feed.logActivity({
      workspaceId,
      clientId: a.scope === 'client' ? a.subject : null,
      actor,
      type: `costs.alert_${a.level}`,
      summary: a.message,
      subject: a.subject ? { type: a.scope, id: a.subject } : null,
      payload: { spentEur: a.spentEur, capEur: a.capEur, scope: a.scope },
    });
}
