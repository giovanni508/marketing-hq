import { Feedback, type FeedbackType, type LearningRepository } from '@hq/core';
import { type DiffStats, diffPayloads } from './diff.ts';

export class FeedbackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FeedbackError';
  }
}

/** A cosa si riferisce il feedback: serve almeno la run o la bozza (vincolo del database). */
export interface FeedbackTarget {
  workspaceId: string;
  runId?: string | null;
  draftId?: string | null;
  /** Chi ha dato il feedback; null per i segnali di sistema e per i KPI. */
  givenBy?: string | null;
}

type NewFeedback = Parameters<LearningRepository['addFeedback']>[0];

const PLACEHOLDER = { id: '00000000-0000-4000-8000-000000000000', createdAt: '2000-01-01T00:00:00.000Z' };

export interface RecordedEdit {
  feedback: Feedback;
  stats: DiffStats;
}

/**
 * Registra i segnali di apprendimento (feedback) sempre con chi li ha dati. Le regole del contratto
 * (voto 1-5, motivo del rifiuto, KPI) sono le stesse di `Feedback` e del database.
 */
export class FeedbackRecorder {
  private readonly repo: Pick<LearningRepository, 'addFeedback'>;

  constructor(repo: Pick<LearningRepository, 'addFeedback'>) {
    this.repo = repo;
  }

  /** Approvata senza modifiche alla prima decisione. */
  approvedFirstTry(target: FeedbackTarget): Promise<Feedback> {
    return this.save(target, 'approved_first_try', {});
  }

  /** Approvata con modifiche: il diff testuale viene calcolato qui. */
  async edited(
    target: FeedbackTarget,
    input: { original: unknown; edited: unknown; reason?: string | null },
  ): Promise<RecordedEdit> {
    const { unified, stats } = diffPayloads(input.original, input.edited);
    if (unified === '')
      throw new FeedbackError("la bozza non è stata modificata: è un'approvazione al primo colpo");
    const feedback = await this.save(target, 'edited', { diff: unified, reason: input.reason ?? null });
    return { feedback, stats };
  }

  /** Come `edited`, per chi ha già il diff (es. salvato dalla bozza). */
  editedWithDiff(target: FeedbackTarget, diff: string, reason?: string | null): Promise<Feedback> {
    if (!diff.trim()) throw new FeedbackError('diff vuoto');
    return this.save(target, 'edited', { diff, reason: reason ?? null });
  }

  rejected(target: FeedbackTarget, reason: string): Promise<Feedback> {
    return this.save(target, 'rejected', { reason });
  }

  /** Voto da 1 a 5. */
  vote(target: FeedbackTarget, score: number, comment?: string | null): Promise<Feedback> {
    return this.save(target, 'vote', { value: score, reason: comment ?? null });
  }

  /** Risultato reale letto dagli MCP dopo una finestra (CTR, CPL, ROAS, risposta del cliente…). */
  kpi(
    target: FeedbackTarget,
    input: { name: string; value: number; windowDays: number; source: string },
  ): Promise<Feedback> {
    return this.save({ ...target, givenBy: null }, 'kpi', {
      value: input.value,
      kpi: { name: input.name, windowDays: input.windowDays, source: input.source },
    });
  }

  /** Segnale di processo: errori dei tool, tempo, costo, tentativi (`value` = quantità, `reason` = che cosa). */
  process(target: FeedbackTarget, input: { what: string; value: number }): Promise<Feedback> {
    return this.save({ ...target, givenBy: null }, 'process', { value: input.value, reason: input.what });
  }

  private async save(
    target: FeedbackTarget,
    type: FeedbackType,
    extra: Partial<Pick<NewFeedback, 'value' | 'diff' | 'reason' | 'kpi'>>,
  ): Promise<Feedback> {
    if (!target.runId && !target.draftId)
      throw new FeedbackError('il feedback deve riferirsi a una run o a una bozza');
    const input: NewFeedback = {
      workspaceId: target.workspaceId,
      runId: target.runId ?? null,
      draftId: target.draftId ?? null,
      type,
      value: extra.value ?? null,
      diff: extra.diff ?? null,
      reason: extra.reason ?? null,
      kpi: extra.kpi ?? null,
      givenBy: target.givenBy ?? null,
    };
    const check = Feedback.safeParse({ ...input, ...PLACEHOLDER });
    if (!check.success)
      throw new FeedbackError(`feedback non valido: ${check.error.issues.map((i) => i.message).join('; ')}`);
    return this.repo.addFeedback(input);
  }
}
