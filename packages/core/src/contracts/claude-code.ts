import { z } from 'zod';
import { Id, IsoDateTime } from './common.ts';

/**
 * «Passa a Claude Code» (contratti 1.12, migrazione 20261220003300, decisioni 510-514). Dal browser si chiede al
 * proprio computer di aprire Claude Code in una cartella locale con una sessione per agente; ciò che si scrive lì torna
 * in HQ Lab come eventi. Il job è `claude_code_session` con payload `{ sessionId }`: tutto il resto sta in due tabelle
 * che leggono solo chi ha aperto la sessione e il Capo. Mai input degli strumenti, mai segreti.
 */

/** Capacità che solo il codice nuovo del computer dichiara: un computer vecchio non prende un job che non capirebbe. */
export const CLAUDE_CODE_CAPABILITY = 'claude-code' as const;

export const ClaudeCodePhase = z.enum(['in_coda', 'apertura', 'aperta', 'chiusa', 'errore', 'annullata']);
export type ClaudeCodePhase = z.infer<typeof ClaudeCodePhase>;

/** Sessione ancora in piedi: ce n'è al massimo una per persona e agenzia. */
export const isClaudeCodeOpen = (p: ClaudeCodePhase): boolean =>
  p === 'in_coda' || p === 'apertura' || p === 'aperta';

export const ClaudeCodeAgentState = z.enum([
  'da_aprire',
  'pronto',
  'al_lavoro',
  'aspetta_te',
  'chiuso',
  'non_aperto',
]);
export type ClaudeCodeAgentState = z.infer<typeof ClaudeCodeAgentState>;

const Slug = z
  .string()
  .max(60)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

export const ClaudeCodeAgent = z.object({ slug: Slug, state: ClaudeCodeAgentState });
export type ClaudeCodeAgent = z.infer<typeof ClaudeCodeAgent>;

export const CLAUDE_CODE_MAX_AGENTS = 40;
export const CLAUDE_CODE_TEXT_MAX = 8000;
export const CLAUDE_CODE_BATCH_MAX = 100;
export const CLAUDE_CODE_MESSAGE_MAX = 400;
export const CLAUDE_CODE_FOLDER_MAX = 400;
/** Quanti messaggi legge la web in una volta (`persona`, `agente`, `stato`). */
export const CLAUDE_CODE_EVENTS_PAGE = 300;
/** Quante righe `attivita` accompagnano la prima lettura: si contano a parte, altrimenti coprirebbero i messaggi. */
export const CLAUDE_CODE_ACTIVITY_PAGE = 100;
/** Quanti messaggi e quante righe `attivita` il database tiene per sessione: i più vecchi si tolgono. */
export const CLAUDE_CODE_EVENTS_KEPT = 5000;
export const CLAUDE_CODE_ACTIVITY_KEPT = 1000;
/** Per quanti giorni restano: i messaggi, e le righe `attivita`. */
export const CLAUDE_CODE_KEEP_DAYS = 30;
export const CLAUDE_CODE_ACTIVITY_KEEP_DAYS = 2;
/** Regola dei 3 minuti: una richiesta più vecchia non apre niente. */
export const CLAUDE_CODE_START_TIMEOUT_SECONDS = 180;
/** Dopo quanti secondi in coda si suggerisce di guardare il computer. */
export const CLAUDE_CODE_QUEUE_HINT_SECONDS = 20;

/** `persona` = ciò che la persona ha scritto; `agente` = la risposta; `attivita` = solo il nome di uno strumento. */
export const ClaudeCodeEventKind = z.enum(['persona', 'agente', 'attivita', 'stato']);
export type ClaudeCodeEventKind = z.infer<typeof ClaudeCodeEventKind>;

/** Ciò che il computer manda (`append_claude_code_events`): `seq` cresce per sessione, i doppioni si ignorano. */
export const ClaudeCodeEventInput = z.object({
  seq: z.number().int().min(0).max(2_147_483_647),
  agentSlug: Slug.nullable(),
  kind: ClaudeCodeEventKind,
  text: z.string().min(1).max(CLAUDE_CODE_TEXT_MAX),
  at: IsoDateTime,
});
export type ClaudeCodeEventInput = z.infer<typeof ClaudeCodeEventInput>;

export const ClaudeCodeEvent = ClaudeCodeEventInput.extend({ id: Id, sessionId: Id });
export type ClaudeCodeEvent = z.infer<typeof ClaudeCodeEvent>;

/** Una sessione (tabella `claude_code_sessions`). */
export const ClaudeCodeSession = z.object({
  id: Id,
  workspaceId: Id,
  requestedBy: Id,
  clientId: Id.nullable(),
  deviceId: Id.nullable(),
  jobId: Id.nullable(),
  phase: ClaudeCodePhase,
  message: z.string().max(CLAUDE_CODE_MESSAGE_MAX).nullable(),
  folder: z.string().max(CLAUDE_CODE_FOLDER_MAX).nullable(),
  agents: z.array(ClaudeCodeAgent).max(CLAUDE_CODE_MAX_AGENTS),
  createdAt: IsoDateTime,
  /** L'ultimo clic su «Passa a Claude Code»: da qui parte la regola dei 3 minuti. */
  requestedAt: IsoDateTime,
  openedAt: IsoDateTime.nullable(),
  lastEventAt: IsoDateTime.nullable(),
  closedAt: IsoDateTime.nullable(),
  updatedAt: IsoDateTime,
});
export type ClaudeCodeSession = z.infer<typeof ClaudeCodeSession>;

/** Ciò che il computer riporta (`report_claude_code`). `agents` sostituisce l'elenco intero. */
export const ClaudeCodeReport = z.object({
  phase: z.enum(['apertura', 'aperta', 'chiusa', 'errore']),
  agents: z.array(ClaudeCodeAgent).max(CLAUDE_CODE_MAX_AGENTS).nullish(),
  folder: z.string().max(CLAUDE_CODE_FOLDER_MAX).nullish(),
  message: z.string().max(CLAUDE_CODE_MESSAGE_MAX).nullish(),
});
export type ClaudeCodeReport = z.infer<typeof ClaudeCodeReport>;

/** Payload del job: la coda la leggono tutti i membri, quindi solo l'identificativo. */
export const ClaudeCodeJobPayload = z.object({ sessionId: Id });
export type ClaudeCodeJobPayload = z.infer<typeof ClaudeCodeJobPayload>;
