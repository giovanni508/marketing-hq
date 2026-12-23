import { z } from 'zod';
import { ActionLevel, Eur, Id, IsoDateTime, JsonValue, type MemberRole, Slug } from './common.ts';
import { DriveLink } from './drive.ts';

/**
 * Stati di una bozza:
 * pending → approved | edited (approvata con modifiche) | rejected;
 * approved | edited → executed | failed (esecuzione dell'azione reale);
 * failed → executed | failed (nuovo tentativo, al massimo `maxExecutionAttempts` in tutto).
 * Una bozza `failed` con `executionUnverifiedAt` è "da verificare": non si ritenta finché il Capo non conferma.
 * Ogni esecuzione passa prima dalla presa in carico atomica (`claimExecution`, RPC `claim_draft_execution`):
 * mentre è in corso la bozza ha `executionLeaseUntil` nel futuro e nessun altro può eseguirla.
 */
export const DraftStatus = z.enum(['pending', 'approved', 'edited', 'rejected', 'executed', 'failed']);
export type DraftStatus = z.infer<typeof DraftStatus>;

export const DRAFT_TRANSITIONS: Readonly<Record<DraftStatus, readonly DraftStatus[]>> = {
  pending: ['approved', 'edited', 'rejected'],
  approved: ['executed', 'failed'],
  edited: ['executed', 'failed'],
  rejected: [],
  executed: [],
  failed: ['executed', 'failed'],
};

/**
 * Durata del lock morbido "Michele sta modificando" (secondi): breve, rinnovato mentre la persona scrive,
 * così un computer che si spegne non blocca nessuno. Vale per backend e frontend.
 */
export const DRAFT_LOCK_SECONDS = 90;

/**
 * Tentativi massimi di esecuzione di una bozza approvata (la chiave di idempotenza resta l'id della bozza): 3 per una
 * pubblicazione, che HQ ritenta da sé; 10 per le altre, dove ogni tentativo lo chiede una persona (decisione 560). Lo
 * stesso numero sta nel database, in `private.max_execution_attempts`.
 */
export const maxExecutionAttempts = (draft: { isPublication: boolean }): number =>
  draft.isPublication ? 3 : 10;

/** Stati da cui una bozza può essere presa in carico per l'esecuzione. */
export const EXECUTABLE_DRAFT_STATUSES: readonly DraftStatus[] = ['approved', 'edited', 'failed'];

/** Bozza in Approvazioni (tabella `drafts`). Nessuna azione reale o spesa parte senza una bozza approvata. */
export const Draft = z.object({
  id: Id,
  workspaceId: Id,
  runId: Id.nullable(),
  clientId: Id.nullable(),
  agentSlug: Slug,
  /** Id dell'`ActionSpec` nel manifest dell'agente. */
  actionId: Slug,
  level: ActionLevel,
  /** Pubblica all'esterno: la approva solo il Capo. */
  isPublication: z.boolean(),
  /** Calcolato dal DB: level = 'spend' oppure isPublication. */
  requiresCapo: z.boolean(),
  title: z.string().min(1),
  /** Motivazione mostrata in Approvazioni. */
  rationale: z.string().default(''),
  estimatedImpact: z.string().nullable(),
  estimatedCostEur: Eur.nullable(),
  payload: JsonValue,
  /** Payload originale dell'agente, conservato quando la bozza viene modificata. */
  originalPayload: JsonValue.nullable(),
  /** Diff della modifica (testo unificato), segnale di apprendimento. */
  diff: z.string().nullable(),
  status: DraftStatus,
  /** Motivo del rifiuto. */
  decisionReason: z.string().nullable(),
  createdBy: Id.nullable(),
  decidedBy: Id.nullable(),
  decidedAt: IsoDateTime.nullable(),
  executedAt: IsoDateTime.nullable(),
  executionResult: JsonValue.nullable(),
  driveLinks: z.array(DriveLink).default([]),
  /**
   * Esito su Drive (decisioni 447-452): `outcomeDue` lo mette il DB quando la bozza viene decisa; `outcomeFileAt` è
   * quando il computer di chi ha deciso ha scritto il file dell'esito (il link è in `driveLinks`). Assenti sulle bozze
   * precedenti: nessun esito dovuto.
   */
  outcomeDue: z.boolean().optional(),
  outcomeFileAt: IsoDateTime.nullable().optional(),
  /** Tentativi di esecuzione fatti (presa in carico compresa). Assente sulle bozze precedenti = 0. */
  executionAttempts: z.number().int().nonnegative().optional(),
  /** Fino a quando l'esecuzione in corso tiene la bozza (null = nessuna esecuzione in corso). */
  executionLeaseUntil: IsoDateTime.nullable().optional(),
  /**
   * Esito dell'esecuzione ignoto ("da verificare"): la chiamata di scrittura era autorizzata ma non si sa se è
   * avvenuta (Stop, timeout, crash, risposta ambigua) e il servizio non ha idempotenza (Meta). Lo stato resta
   * `failed` (la tabella degli stati del frontend non cambia); finché questo campo è valorizzato nessun nuovo
   * tentativo parte, e solo il Capo lo chiude con `confirmExecutionOutcome`. Assente sulle bozze precedenti.
   */
  executionUnverifiedAt: IsoDateTime.nullable().optional(),
  /** Perché l'esito è da verificare (testo per chi conferma). */
  executionUnverifiedNote: z.string().nullable().optional(),
  /** Lock morbido: chi la sta modificando e fino a quando. */
  lockedBy: Id.nullable(),
  lockedUntil: IsoDateTime.nullable(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type Draft = z.infer<typeof Draft>;

/**
 * Chi può decidere una bozza (stessa regola del trigger `private.drafts_guard`):
 * - Capo: tutto;
 * - Manager: solo bozze non di spesa e non di pubblicazione, sui clienti assegnati;
 * - Operatore e Viewer: mai.
 */
export function canDecideDraft(
  role: MemberRole,
  draft: Pick<Draft, 'requiresCapo'>,
  isAssignedToClient: boolean,
): boolean {
  if (role === 'capo') return true;
  if (role === 'manager') return !draft.requiresCapo && isAssignedToClient;
  return false;
}

export const FeedbackType = z.enum(['approved_first_try', 'edited', 'rejected', 'vote', 'kpi', 'process']);
export type FeedbackType = z.infer<typeof FeedbackType>;

/** Segnale di qualità (tabella `feedback`). Registra anche chi l'ha dato. */
export const Feedback = z
  .object({
    id: Id,
    workspaceId: Id,
    runId: Id.nullable(),
    draftId: Id.nullable(),
    type: FeedbackType,
    /** Voto 1..5 per `vote`; valore numerico del KPI per `kpi`. */
    value: z.number().nullable(),
    diff: z.string().nullable(),
    reason: z.string().nullable(),
    kpi: z
      .object({ name: z.string().min(1), windowDays: z.number().int().positive(), source: z.string().min(1) })
      .nullable(),
    /** Persona che ha dato il feedback (null per segnali di sistema e KPI). */
    givenBy: Id.nullable(),
    createdAt: IsoDateTime,
  })
  .superRefine((f, ctx) => {
    if (f.type === 'vote' && (f.value == null || !Number.isInteger(f.value) || f.value < 1 || f.value > 5))
      ctx.addIssue({ code: 'custom', path: ['value'], message: 'il voto è un intero da 1 a 5' });
    if (f.type === 'rejected' && !f.reason)
      ctx.addIssue({ code: 'custom', path: ['reason'], message: 'il rifiuto richiede un motivo' });
    if (f.type === 'kpi' && !f.kpi) ctx.addIssue({ code: 'custom', path: ['kpi'], message: 'manca il KPI' });
  });
export type Feedback = z.infer<typeof Feedback>;
