import { z } from 'zod';
import { Actor, Eur, Id, IsoDateTime, JsonObject } from './common.ts';

/** Voce del feed attività del workspace (tabella `activity_feed`, in Realtime). */
export const ActivityEvent = z.object({
  id: Id,
  workspaceId: Id,
  clientId: Id.nullable(),
  actor: Actor,
  /** Tipo, es. "run.started", "draft.approved", "client_agent.toggled", "drive.materials_added". */
  type: z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/),
  /** Frase in italiano pronta per la UI, es. "Filippo ha approvato la risposta di Clark Kent". */
  summary: z.string().min(1),
  subject: z.object({ type: z.string().min(1), id: z.string().min(1) }).nullable(),
  payload: JsonObject.default({}),
  createdAt: IsoDateTime,
});
export type ActivityEvent = z.infer<typeof ActivityEvent>;

/** Voce del registro costi (tabella `cost_ledger`). */
export const CostEntry = z.object({
  id: Id,
  workspaceId: Id,
  runId: Id.nullable(),
  draftId: Id.nullable(),
  clientId: Id.nullable(),
  /** Id del connettore che addebita: "muapi", "higgsfield", "elevenlabs"… */
  service: z.string().min(1),
  model: z.string().nullable(),
  units: z.number().nonnegative(),
  unit: z.string().min(1),
  costEstimatedEur: Eur,
  costActualEur: Eur.nullable(),
  /** Chi ha lanciato la generazione e su quale account. */
  userId: Id.nullable(),
  accountLabel: z.string().nullable(),
  /** Chi ha confermato la spesa (sempre richiesto con tetto 0 € e per i video). */
  confirmedBy: Id.nullable(),
  /**
   * Spesa confermata senza un costo noto (né stimato né reale): l'importo registrato è 0 € ma la voce è
   * segnalata, così il totale del mese non sembra in regola per errore. Assente = false.
   */
  costUnknown: z.boolean().optional(),
  /**
   * Consumo di una chiamata a Claude registrata nel registro (oggi: le risposte in chat, contratti 1.4): token di
   * ingresso e di uscita e costo virtuale in USD riportato da Claude Code (abbonamento: l'importo in euro resta 0).
   * Assenti o null per le altre voci.
   */
  inputTokens: z.number().int().nonnegative().nullable().optional(),
  outputTokens: z.number().int().nonnegative().nullable().optional(),
  virtualCostUsd: z.number().nonnegative().nullable().optional(),
  createdAt: IsoDateTime,
});
export type CostEntry = z.infer<typeof CostEntry>;
