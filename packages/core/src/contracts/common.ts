import { z } from 'zod';

/** UUID (formato RFC 9562), come le chiavi primarie su Postgres. */
export const Id = z.uuid();
export type Id = z.infer<typeof Id>;

/** Data e ora ISO 8601 con fuso (come le restituisce Supabase per `timestamptz`). */
export const IsoDateTime = z.iso.datetime({ offset: true });
export type IsoDateTime = z.infer<typeof IsoDateTime>;

/** Data ISO `AAAA-MM-GG`. */
export const IsoDate = z.iso.date();

/** Mese `AAAA-MM` (periodi dei piani editoriali, cartelle dei report). */
export const YearMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'formato atteso AAAA-MM');

/** Orario `HH:MM` 24 ore. */
export const TimeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'formato atteso HH:MM');

/** Slug kebab-case: agenti, clienti, settori, connettori. */
export const Slug = z
  .string()
  .min(2)
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'slug in kebab-case (a-z, 0-9, -)');
export type Slug = z.infer<typeof Slug>;

/** Colore esadecimale `#RRGGBB`. */
export const HexColor = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'colore #RRGGBB');

/** Importo in euro (decimali ammessi, mai negativo). */
export const Eur = z.number().nonnegative().finite();

/** Valore JSON arbitrario (payload, opzioni, risultati). */
export const JsonValue = z.json();
export type JsonValue = z.infer<typeof JsonValue>;

/** Oggetto JSON con chiavi stringa. */
export const JsonObject = z.record(z.string(), z.json());
export type JsonObject = z.infer<typeof JsonObject>;

/** Sottoinsieme di JSON Schema usato per le opzioni di agenti e azioni (form generati in automatico). */
export const JsonSchemaObject = z.looseObject({
  type: z.literal('object'),
  properties: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
  required: z.array(z.string()).optional(),
  additionalProperties: z.boolean().optional(),
});
export type JsonSchemaObject = z.infer<typeof JsonSchemaObject>;

/** Espressione cron a 5 campi (minuto ora giorno-mese mese giorno-settimana). */
export const CronExpression = z
  .string()
  .trim()
  .regex(/^(\S+\s+){4}\S+$/, 'cron a 5 campi, es. "0 8 * * 1-5"');

// ---------------------------------------------------------------------------
// Enum condivisi (stessi valori degli enum Postgres in supabase/migrations)
// ---------------------------------------------------------------------------

/** Ruolo di una persona in un workspace. */
export const MemberRole = z.enum(['capo', 'manager', 'operatore', 'viewer']);
export type MemberRole = z.infer<typeof MemberRole>;

/** Livello di un'azione o automazione: il gate del runner lo rispetta. */
export const ActionLevel = z.enum(['read', 'draft', 'action', 'spend']);
export type ActionLevel = z.infer<typeof ActionLevel>;

/** Livelli che richiedono un Draft approvato prima di eseguire. */
export function levelRequiresApproval(level: ActionLevel): boolean {
  return level === 'action' || level === 'spend';
}

/** Famiglia di modelli Claude scelta per fase della run. */
export const ModelTier = z.enum(['opus', 'sonnet', 'haiku']);
export type ModelTier = z.infer<typeof ModelTier>;

/** Fase di una run in cui si usa un modello. */
export const ModelPhase = z.enum(['draft', 'critique', 'escalation', 'light']);
export type ModelPhase = z.infer<typeof ModelPhase>;

/** Stato di un agente o di un'automazione in Fase 1. */
export const Phase1Status = z.enum(['active', 'coming_soon']);
export type Phase1Status = z.infer<typeof Phase1Status>;

/** Livello della memoria condivisa. */
export const MemoryScope = z.enum(['team', 'sector', 'client', 'agent']);
export type MemoryScope = z.infer<typeof MemoryScope>;

/** Spia di un connettore: verde ok, giallo da riautenticare/lento/account diverso, rosso errore, grigio non collegato. */
export const ConnectorLight = z.enum(['green', 'yellow', 'red', 'grey']);
export type ConnectorLight = z.infer<typeof ConnectorLight>;

/** Chi ha fatto qualcosa: una persona, un agente o il sistema. */
export const Actor = z.discriminatedUnion('type', [
  z.object({ type: z.literal('person'), userId: Id }),
  z.object({ type: z.literal('agent'), agentSlug: Slug }),
  z.object({ type: z.literal('system') }),
]);
export type Actor = z.infer<typeof Actor>;
