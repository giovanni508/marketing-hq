import { z } from 'zod';
import { Id, IsoDateTime, Slug } from './common.ts';

/**
 * Chat della squadra (tabella `chat_messages`, in Realtime).
 *
 * Canali: `squadra` (generale del workspace) e `cliente:<id>` (uno per cliente, mostrato come `#<slug-cliente>`).
 * Scrivono gli agenti (messaggi della consegna `hq-output/1`, campo `chat`), il sistema (frasi pronte dagli eventi)
 * e le persone del team. La chat è un registro da leggere: nessun agente riceve questi messaggi come istruzioni.
 */

/** Testo massimo di un messaggio di agente o del sistema (dopo la ripulitura). */
export const CHAT_AGENT_TEXT_MAX = 280;
/** Testo massimo di un messaggio di una persona. */
export const CHAT_PERSON_TEXT_MAX = 1000;
/** Messaggi di chat al massimo per consegna (gli altri si scartano). */
export const CHAT_MESSAGES_PER_RUN_MAX = 4;
/** Menzioni al massimo per messaggio. */
export const CHAT_MENTIONS_MAX = 5;

/** Canale generale del workspace. */
export const CHAT_WORKSPACE_CHANNEL = 'squadra' as const;

const CLIENT_PREFIX = 'cliente:';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Chiave del canale: `squadra` oppure `cliente:<uuid del cliente>` (stessa colonna generata `channel` del DB). */
export const ChatChannelKey = z
  .string()
  .refine(
    (s) => s === CHAT_WORKSPACE_CHANNEL || (s.startsWith(CLIENT_PREFIX) && UUID_RE.test(s.slice(8))),
    'canale atteso: "squadra" oppure "cliente:<id>"',
  );
export type ChatChannelKey = z.infer<typeof ChatChannelKey>;

/** Chiave del canale di un cliente (null = canale generale `squadra`). */
export function chatChannelKey(clientId: Id | null): ChatChannelKey {
  return clientId ? `${CLIENT_PREFIX}${clientId.toLowerCase()}` : CHAT_WORKSPACE_CHANNEL;
}

/** Cliente del canale (null per `squadra`). Lancia un errore se la chiave non è valida. */
export function chatChannelClientId(key: ChatChannelKey): Id | null {
  const parsed = ChatChannelKey.parse(key);
  return parsed === CHAT_WORKSPACE_CHANNEL ? null : parsed.slice(CLIENT_PREFIX.length).toLowerCase();
}

/** Canale da mostrare nella UI. */
export const ChatChannel = z.object({
  key: ChatChannelKey,
  workspaceId: Id,
  /** Null per `#squadra`. */
  clientId: Id.nullable(),
  /** Nome senza `#`: `squadra` o lo slug del cliente. */
  slug: z.string().min(1),
  /** Nome da mostrare: `#squadra`, `#palestra-demo-pilota`. */
  label: z.string().min(2),
});
export type ChatChannel = z.infer<typeof ChatChannel>;

/** Chi scrive: un agente, una persona del team o il sistema. */
export const ChatAuthor = z.discriminatedUnion('type', [
  z.object({ type: z.literal('agent'), agentSlug: Slug }),
  z.object({ type: z.literal('person'), userId: Id }),
  z.object({ type: z.literal('system') }),
]);
export type ChatAuthor = z.infer<typeof ChatAuthor>;

/**
 * Tipo di messaggio. `human` solo per le persone; gli altri per agenti e sistema:
 * `status` (sto facendo), `handoff` (passo a un altro agente), `question` (serve una scelta),
 * `result` (fatto / bozza pronta), `alert` (problema).
 */
export const ChatMessageKind = z.enum(['status', 'handoff', 'question', 'result', 'alert', 'human']);
export type ChatMessageKind = z.infer<typeof ChatMessageKind>;

/** Tipi che un agente può usare nella consegna. */
export const AgentChatKind = z.enum(['status', 'handoff', 'question', 'result', 'alert']);
export type AgentChatKind = z.infer<typeof AgentChatKind>;

/** Menzione risolta: un agente (`@Kai`, `@tony-stark`) o una persona del workspace (`@Giovanni`). */
export const ChatMention = z.discriminatedUnion('type', [
  z.object({ type: z.literal('agent'), agentSlug: Slug, label: z.string().min(1).max(80) }),
  z.object({ type: z.literal('person'), userId: Id, label: z.string().min(1).max(80) }),
]);
export type ChatMention = z.infer<typeof ChatMention>;

/**
 * Proposta di lavoro nata da una persona che menziona un agente: NON lancia nulla. La UI mostra "Lancia" e, se la
 * persona conferma, passa dal flusso normale (`AgentLauncher.launch` con `instructions` = `text`).
 */
export const ChatWorkProposal = z.object({
  agentSlug: Slug,
  /** Cliente del canale (null su `#squadra`). */
  clientId: Id.nullable(),
  /** Testo del messaggio senza la menzione: le istruzioni proposte per il lancio. */
  text: z.string().max(CHAT_PERSON_TEXT_MAX),
});
export type ChatWorkProposal = z.infer<typeof ChatWorkProposal>;

/** Messaggio della chat (tabella `chat_messages`). */
export const ChatMessage = z.object({
  id: Id,
  workspaceId: Id,
  channel: ChatChannelKey,
  clientId: Id.nullable(),
  author: ChatAuthor,
  /** Nome mostrato al momento dell'invio: l'eroe dell'agente ("Nilo"), la persona ("Giovanni") o "HQ". */
  authorName: z.string().min(1).max(80),
  kind: ChatMessageKind,
  /** Testo ripulito (niente HTML, link solo verso Drive o l'app), ≤ 280 caratteri per agenti e sistema. */
  text: z.string().min(1).max(CHAT_PERSON_TEXT_MAX),
  mentions: z.array(ChatMention).max(CHAT_MENTIONS_MAX).default([]),
  /** Proposte di lavoro (solo messaggi `human` che menzionano agenti). */
  proposals: z.array(ChatWorkProposal).max(CHAT_MENTIONS_MAX).default([]),
  runId: Id.nullable(),
  draftId: Id.nullable(),
  replyTo: Id.nullable(),
  /** Chiave anti-doppione dei messaggi del sistema e degli agenti, es. `run:<id>:started`. */
  dedupeKey: z.string().max(200).nullable().default(null),
  createdAt: IsoDateTime,
});
export type ChatMessage = z.infer<typeof ChatMessage>;

/** Non letti di un canale per la persona corrente (RPC `chat_unread_counts`). */
export const ChatUnread = z.object({
  channel: ChatChannelKey,
  clientId: Id.nullable(),
  /** Messaggi dopo l'ultimo letto, esclusi i propri. */
  unread: z.number().int().nonnegative(),
  /** Menzioni della persona tra i non letti. */
  mentions: z.number().int().nonnegative(),
  lastMessageAt: IsoDateTime.nullable(),
});
export type ChatUnread = z.infer<typeof ChatUnread>;

/** Ultimo letto per persona e canale (tabella `chat_reads`). */
export const ChatRead = z.object({
  workspaceId: Id,
  userId: Id,
  channel: ChatChannelKey,
  clientId: Id.nullable(),
  lastReadAt: IsoDateTime,
});
export type ChatRead = z.infer<typeof ChatRead>;

/** Messaggio di chat nella consegna `hq-output/1` (campo facoltativo `chat`). */
export const AgentOutputChatMessage = z.object({
  kind: AgentChatKind,
  /** ≤ 280 caratteri: oltre, il runner taglia (non fa rifare la consegna). */
  text: z.string().trim().min(1).max(1000),
  /** Menzioni facoltative: slug o nome dell'eroe di un agente, nome di una persona del team. */
  mentions: z.array(z.string().trim().min(1).max(80)).max(CHAT_MENTIONS_MAX).default([]),
});
export type AgentOutputChatMessage = z.infer<typeof AgentOutputChatMessage>;
