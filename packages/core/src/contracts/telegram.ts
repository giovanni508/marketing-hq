import { z } from 'zod';
import { Id, IsoDateTime, MemberRole } from './common.ts';

/**
 * Bot Telegram (contratti 1.6, decisioni 143 e seguenti, disegno in `docs/TELEGRAM.md`; 1.7: [Accendi Zeno] sotto un
 * ordine non partito perché Zeno è spento per il cliente, decisioni 204 e seguenti).
 *
 * Un bot per installazione, un gruppo (o un topic di un supergruppo) per cliente, interno all'agenzia. Le persone si
 * collegano con un codice monouso; nel gruppo legato un vocale o `/ordine …` di una persona che opera sul cliente
 * diventa una PROPOSTA di ordine a Zeno, che parte solo dopo "Vai" di chi l'ha mandata (o di un Capo), come quella
 * persona. Testi, trascrizioni e messaggi del gruppo sono dati: diventano istruzioni solo come testo dell'ordine
 * confermato, esattamente come la casella ordini dell'app.
 *
 * Fiducia: chi riceve gli aggiornamenti di Telegram e agisce "come" una persona è solo il server fidato (Supabase Edge
 * Function in produzione, il livello server di Next in Fase 1). Il token del bot e il segreto del webhook non entrano
 * mai nel DB, nel client o nei log. I computer dei membri ricevono solo i job di trascrizione (mai il token).
 */

// ---------------------------------------------------------------------------
// Limiti (uguali nel DB, nelle RPC e nel servizio)
// ---------------------------------------------------------------------------

/** Validità di un codice di collegamento (persona o gruppo). */
export const TELEGRAM_CODE_TTL_MINUTES = 15;
/** Tentativi falliti di codice per account Telegram in un'ora, oltre i quali i codici si rifiutano (`rate_limited`). */
export const TELEGRAM_CODE_FAILURES_PER_HOUR = 5;
/** Una sola risposta "collega il tuo account dall'app" per account Telegram sconosciuto in questo intervallo. */
export const TELEGRAM_HINT_COOLDOWN_HOURS = 24;
/** Ordini (proposte) al massimo all'ora per gruppo, default di `telegram_groups.orders_per_hour`. */
export const TELEGRAM_ORDERS_PER_HOUR_DEFAULT = 10;
/** Testo massimo di un ordine (scritto o trascritto). Oltre, il bot chiede di accorciarlo: non si taglia mai in silenzio. */
export const TELEGRAM_ORDER_TEXT_MAX = 1000;
/** Durata massima di un vocale che diventa ordine. */
export const TELEGRAM_VOICE_MAX_SECONDS = 120;
/** Dimensione massima del file audio scaricato (un vocale OGG/Opus di 120 s è ~0,3 MB). */
export const TELEGRAM_VOICE_MAX_BYTES = 2_000_000;
/** Validità di una proposta di ordine e dei suoi pulsanti [Vai] [Annulla]. */
export const TELEGRAM_PROPOSAL_TTL_MINUTES = 30;
/** Validità della seconda conferma ("Sicuro?") e dell'attesa del motivo di un rifiuto. */
export const TELEGRAM_CONFIRM_TTL_MINUTES = 5;
/** Validità dei pulsanti di una bozza pronta (in ogni caso decadono quando la bozza è decisa). */
export const TELEGRAM_DRAFT_ACTION_TTL_HOURS = 72;
/** Intervallo minimo tra due modifiche (editMessageText) nello stesso gruppo. */
export const TELEGRAM_EDIT_MIN_SECONDS = 3;
/** Intervallo minimo tra due messaggi nuovi nello stesso gruppo. */
export const TELEGRAM_SEND_MIN_SECONDS = 1;
/** Messaggi (nuovi + modifiche) al massimo al minuto per gruppo (limite di Telegram ~20). */
export const TELEGRAM_GROUP_MESSAGES_PER_MINUTE = 18;
/** Un messaggio di stato resta "in diretta" al massimo per queste ore, poi si chiude da solo. */
export const TELEGRAM_STATUS_LIVE_MAX_HOURS = 3;
/** Righe di agenti al massimo nel messaggio di stato; caratteri al massimo per riga. */
export const TELEGRAM_STATUS_AGENT_LINES_MAX = 8;
export const TELEGRAM_STATUS_LINE_MAX = 140;
/** Testo massimo di un messaggio del bot (Telegram: 4096). */
export const TELEGRAM_MESSAGE_TEXT_MAX = 3500;
/** `callback_data` di Telegram: da 1 a 64 byte. */
export const TELEGRAM_CALLBACK_DATA_MAX_BYTES = 64;
/** Prefisso del `callback_data`: `hq:<token>` (versiona il formato, 35 byte). */
export const TELEGRAM_CALLBACK_PREFIX = 'hq:' as const;
/** Testo massimo del motivo di un rifiuto scritto su Telegram. */
export const TELEGRAM_REJECT_REASON_MAX = 1000;
/**
 * L'unico agente che si accende da Telegram (contratti 1.7, decisione 204): Zeno (Nick Fury), quando un ordine del
 * gruppo non parte perché è spento per il cliente. Nessun altro agente si accende o si spegne dal gruppo.
 */
export const TELEGRAM_ZENO_SLUG = 'nick-fury' as const;

// ---------------------------------------------------------------------------
// Identificativi
// ---------------------------------------------------------------------------

/**
 * Id di Telegram (utenti e chat): fino a 52 bit significativi, quindi sicuri come `number` in JavaScript; nel DB
 * `bigint`. Le chat di gruppo hanno id negativi (`-100…` per i supergruppi).
 */
export const TelegramId = z.number().int().refine(Number.isSafeInteger, 'id Telegram fuori intervallo');
export type TelegramId = z.infer<typeof TelegramId>;

/** Codice monouso di collegamento: 20 caratteri esadecimali (80 bit), generato dal DB e salvato solo come hash. */
export const TelegramLinkCode = z.string().regex(/^[0-9a-f]{20}$/, 'codice di collegamento non valido');
export type TelegramLinkCode = z.infer<typeof TelegramLinkCode>;

/** Token opaco di un pulsante: 32 caratteri esadecimali (122 bit casuali), chiave di `telegram_actions`. */
export const TelegramActionToken = z.string().regex(/^[0-9a-f]{32}$/, 'token del pulsante non valido');
export type TelegramActionToken = z.infer<typeof TelegramActionToken>;

/** `callback_data` di un pulsante del bot: `hq:<token>`. */
export function telegramCallbackData(token: TelegramActionToken): string {
  return `${TELEGRAM_CALLBACK_PREFIX}${TelegramActionToken.parse(token)}`;
}

/** Token dal `callback_data` (null se non è un pulsante di HQ Lab o è malformato: si ignora). */
export function parseTelegramCallbackData(data: string | null | undefined): TelegramActionToken | null {
  if (typeof data !== 'string' || !data.startsWith(TELEGRAM_CALLBACK_PREFIX)) return null;
  const r = TelegramActionToken.safeParse(data.slice(TELEGRAM_CALLBACK_PREFIX.length));
  return r.success ? r.data : null;
}

// ---------------------------------------------------------------------------
// Sottoinsieme validato degli Update della Bot API (solo i campi che usiamo; gli altri si scartano)
// ---------------------------------------------------------------------------

export const TelegramUser = z.object({
  id: TelegramId,
  is_bot: z.boolean(),
  first_name: z.string().max(256),
  last_name: z.string().max(256).optional(),
  username: z.string().max(64).optional(),
  language_code: z.string().max(16).optional(),
});
export type TelegramUser = z.infer<typeof TelegramUser>;

export const TelegramChatType = z.enum(['private', 'group', 'supergroup', 'channel']);
export type TelegramChatType = z.infer<typeof TelegramChatType>;

export const TelegramChat = z.object({
  id: TelegramId,
  type: TelegramChatType,
  title: z.string().max(256).optional(),
  username: z.string().max(64).optional(),
  /** Supergruppo con i Topic attivi. */
  is_forum: z.boolean().optional(),
});
export type TelegramChat = z.infer<typeof TelegramChat>;

export const TelegramMessageEntity = z.object({
  type: z.string().max(32),
  offset: z.number().int().nonnegative(),
  length: z.number().int().nonnegative(),
});
export type TelegramMessageEntity = z.infer<typeof TelegramMessageEntity>;

export const TelegramVoice = z.object({
  file_id: z.string().min(1).max(256),
  file_unique_id: z.string().min(1).max(128),
  duration: z.number().int().nonnegative(),
  mime_type: z.string().max(64).optional(),
  file_size: z.number().int().nonnegative().optional(),
});
export type TelegramVoice = z.infer<typeof TelegramVoice>;

/** Messaggio a cui si risponde: servono solo id e autore (risposta con il motivo di un rifiuto). */
const TelegramReplyTo = z.object({
  message_id: z.number().int().positive(),
  from: TelegramUser.optional(),
});

export const TelegramMessage = z.object({
  message_id: z.number().int().positive(),
  /** Nei supergruppi: topic (se `is_topic_message`) oppure filo di risposte (da ignorare per il legame). */
  message_thread_id: z.number().int().positive().optional(),
  is_topic_message: z.boolean().optional(),
  from: TelegramUser.optional(),
  /** Messaggio scritto "come il gruppo" o da un canale: mai un ordine (nessuna persona riconoscibile). */
  sender_chat: z.object({ id: TelegramId }).optional(),
  chat: TelegramChat,
  date: z.number().int().nonnegative(),
  text: z.string().max(4096).optional(),
  entities: z.array(TelegramMessageEntity).max(100).optional(),
  voice: TelegramVoice.optional(),
  /** Presente sui messaggi inoltrati (Bot API 7.0+): mai un ordine. Il contenuto non serve. */
  forward_origin: z.unknown().optional(),
  /** Messaggi inviati "tramite" un bot inline: mai un ordine. */
  via_bot: TelegramUser.optional(),
  reply_to_message: TelegramReplyTo.optional(),
  /** Il gruppo è diventato supergruppo: il legame passa al nuovo id. */
  migrate_to_chat_id: TelegramId.optional(),
});
export type TelegramMessage = z.infer<typeof TelegramMessage>;

export const TelegramCallbackQuery = z.object({
  id: z.string().min(1).max(128),
  from: TelegramUser,
  /** Messaggio con il pulsante (può essere "inaccessibile" se vecchio: valgono id e chat). */
  message: z
    .object({
      message_id: z.number().int().positive(),
      message_thread_id: z.number().int().positive().optional(),
      is_topic_message: z.boolean().optional(),
      chat: TelegramChat,
    })
    .optional(),
  data: z.string().max(TELEGRAM_CALLBACK_DATA_MAX_BYTES).optional(),
});
export type TelegramCallbackQuery = z.infer<typeof TelegramCallbackQuery>;

/** Stato del bot in una chat cambiato (aggiunto, tolto, promosso): se il bot esce, il gruppo si scollega. */
export const TelegramChatMemberUpdated = z.object({
  chat: TelegramChat,
  from: TelegramUser,
  date: z.number().int().nonnegative(),
  new_chat_member: z.object({
    status: z.enum(['creator', 'administrator', 'member', 'restricted', 'left', 'kicked']),
    user: TelegramUser,
  }),
});
export type TelegramChatMemberUpdated = z.infer<typeof TelegramChatMemberUpdated>;

/** True se una stringa, a qualunque profondità, contiene U+0000. */
function hasNulChar(v: unknown): boolean {
  if (typeof v === 'string') return v.includes('\u0000');
  if (Array.isArray(v)) return v.some(hasNulChar);
  if (v && typeof v === 'object') return Object.values(v).some(hasNulChar);
  return false;
}

/**
 * Update della Bot API (webhook in produzione, telefono simulato in Fase 1). Si chiede a Telegram solo
 * `allowed_updates = ["message", "callback_query", "my_chat_member"]`; un update che non passa lo schema si ignora
 * (registrato solo con `update_id` e tipo, mai il contenuto).
 */
export const TelegramUpdate = z
  .object({
    update_id: z.number().int().nonnegative(),
    message: TelegramMessage.optional(),
    callback_query: TelegramCallbackQuery.optional(),
    my_chat_member: TelegramChatMemberUpdated.optional(),
  })
  // Postgres non ammette U+0000 in un testo: una stringa così (testo, nome, titolo del gruppo, codice) farebbe fallire
  // l'update a metà. Telegram non ne manda: è un update non valido e si ignora (esito `invalid`, nessun 5xx da rimandare).
  .refine((u) => !hasNulChar(u), { message: 'carattere U+0000 in una stringa' });
export type TelegramUpdate = z.infer<typeof TelegramUpdate>;

/** Aggiornamenti richiesti a Telegram (`setWebhook.allowed_updates`). */
export const TELEGRAM_ALLOWED_UPDATES = ['message', 'callback_query', 'my_chat_member'] as const;

// ---------------------------------------------------------------------------
// Lettura dei messaggi (funzioni pure: le regole su cosa diventa un ordine)
// ---------------------------------------------------------------------------

/**
 * Topic a cui appartiene il messaggio, per il legame gruppo ↔ cliente: solo nei supergruppi con i Topic
 * (`is_forum`) e solo per i messaggi di un topic; altrimenti null. Nei supergruppi senza Topic
 * `message_thread_id` indica un filo di risposte, non un topic: si ignora.
 */
export function telegramThreadOf(message: {
  chat: Pick<TelegramChat, 'is_forum'>;
  message_thread_id?: number | undefined;
  is_topic_message?: boolean | undefined;
}): number | null {
  if (message.chat.is_forum && message.is_topic_message && message.message_thread_id)
    return message.message_thread_id;
  return null;
}

/** Comandi del bot. Tutto il resto delle chiacchiere nel gruppo si ignora. */
export const TelegramCommand = z.enum(['start', 'collega', 'scollega', 'ordine', 'aiuto']);
export type TelegramCommand = z.infer<typeof TelegramCommand>;

export interface ParsedTelegramCommand {
  command: TelegramCommand;
  /** Testo dopo il comando, senza spazi ai bordi. */
  args: string;
}

/**
 * Comando all'inizio del testo (`/ordine …`, `/ordine@HqLabBot …`). Un comando indirizzato a un altro bot
 * (`/ordine@AltroBot`) o sconosciuto è null. Confronto del nome del bot senza maiuscole.
 */
export function parseTelegramCommand(
  text: string | undefined,
  botUsername: string,
): ParsedTelegramCommand | null {
  if (!text) return null;
  const m = /^\/([a-z]+)(?:@([A-Za-z0-9_]{3,64}))?(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!m) return null;
  const [, name, target, rest] = m;
  if (target && target.toLowerCase() !== botUsername.toLowerCase()) return null;
  const parsed = TelegramCommand.safeParse((name ?? '').toLowerCase());
  if (!parsed.success) return null;
  return { command: parsed.data, args: (rest ?? '').trim() };
}

/** Il messaggio non può mai diventare un ordine: inoltrato, di un bot, "via" un bot, scritto come gruppo o canale. */
export function isNeverAnOrder(message: TelegramMessage): boolean {
  return (
    message.forward_origin !== undefined ||
    message.via_bot !== undefined ||
    message.sender_chat !== undefined ||
    !message.from ||
    message.from.is_bot
  );
}

/**
 * Testo di un ordine scritto: `/ordine <testo>` oppure un messaggio che inizia menzionando il bot
 * (`@HqLabBot <testo>`). Null se il messaggio non è un ordine scritto (chiacchiere, altri comandi, inoltri, bot).
 * La lunghezza si controlla dopo (`TELEGRAM_ORDER_TEXT_MAX`): un testo troppo lungo non si taglia, si rifiuta.
 */
export function orderTextOf(message: TelegramMessage, botUsername: string): string | null {
  if (isNeverAnOrder(message) || !message.text) return null;
  const cmd = parseTelegramCommand(message.text, botUsername);
  if (cmd) return cmd.command === 'ordine' ? cmd.args : null;
  const mention = new RegExp(`^@${botUsername.replace(/[^A-Za-z0-9_]/g, '')}\\b[\\s,:]*`, 'i');
  const text = message.text.trim();
  if (!mention.test(text)) return null;
  return text.replace(mention, '').trim();
}

// ---------------------------------------------------------------------------
// Righe del DB (tabelle `telegram_*`, migrazione 20261219001900_telegram.sql)
// ---------------------------------------------------------------------------

/** Collegamento persona ↔ account Telegram, uno a uno per workspace (tabella `telegram_user_links`). */
export const TelegramUserLink = z.object({
  workspaceId: Id,
  userId: Id,
  telegramUserId: TelegramId,
  telegramUsername: z.string().max(64).nullable(),
  telegramFirstName: z.string().max(256).nullable(),
  linkedAt: IsoDateTime,
  lastSeenAt: IsoDateTime.nullable(),
});
export type TelegramUserLink = z.infer<typeof TelegramUserLink>;

export const TelegramCodeKind = z.enum(['user', 'group']);
export type TelegramCodeKind = z.infer<typeof TelegramCodeKind>;

/** Codice appena generato (RPC `create_telegram_user_code` / `create_telegram_group_code`): si mostra una volta sola. */
export const TelegramIssuedCode = z.object({
  kind: TelegramCodeKind,
  code: TelegramLinkCode,
  expiresAt: IsoDateTime,
});
export type TelegramIssuedCode = z.infer<typeof TelegramIssuedCode>;

/**
 * Esito del consumo di un codice (RPC del bot, solo service role): `invalid` (sconosciuto), `expired`, `used`,
 * `wrong_kind` (codice di gruppo in privato o viceversa), `rate_limited` (troppi tentativi falliti),
 * `telegram_taken` (account Telegram già legato a un'altra persona), `not_linked` (gruppo: chi scrive non è collegato),
 * `not_allowed` (gruppo: non è Capo o Manager del cliente), `not_a_group` (codice di gruppo fuori da un gruppo),
 * `chat_taken` (gruppo o topic già legato), `client_taken` (cliente già legato a un altro gruppo).
 */
export const TelegramCodeStatus = z.enum([
  'ok',
  'invalid',
  'expired',
  'used',
  'wrong_kind',
  'rate_limited',
  'telegram_taken',
  'not_linked',
  'not_allowed',
  'not_a_group',
  'chat_taken',
  'client_taken',
]);
export type TelegramCodeStatus = z.infer<typeof TelegramCodeStatus>;

/**
 * Cosa riceve un gruppo oltre a proposte e diretta dei propri ordini: `orders` (default) le domande, gli avvisi e le
 * bozze del cliente solo mentre un ordine del gruppo è in diretta; `all` sempre.
 */
export const TelegramGroupNotify = z.enum(['orders', 'all']);
export type TelegramGroupNotify = z.infer<typeof TelegramGroupNotify>;

/** Gruppo (o topic) legato a un cliente (tabella `telegram_groups`). Uno attivo per chat/topic e per cliente. */
export const TelegramGroup = z.object({
  id: Id,
  workspaceId: Id,
  clientId: Id,
  chatId: TelegramId,
  /** Topic di un supergruppo con i Topic; null = tutto il gruppo (o il topic "Generale"). */
  messageThreadId: z.number().int().positive().nullable(),
  title: z.string().max(256).nullable(),
  chatType: z.enum(['group', 'supergroup']),
  notify: TelegramGroupNotify,
  ordersPerHour: z.number().int().min(1).max(60),
  linkedBy: Id.nullable(),
  linkedAt: IsoDateTime,
  unlinkedAt: IsoDateTime.nullable(),
  unlinkedBy: Id.nullable(),
});
export type TelegramGroup = z.infer<typeof TelegramGroup>;

export const TelegramOrderSource = z.enum(['text', 'voice']);
export type TelegramOrderSource = z.infer<typeof TelegramOrderSource>;

/**
 * Stati di una proposta di ordine:
 * `transcribing` (vocale in trascrizione) → `pending` (attende Vai/Annulla) → `launching` (Vai premuto, lancio in
 * corso come la persona) → `launched` (job di Zeno in coda) | `failed` (rifiuto del lancio, con il motivo);
 * `pending` → `cancelled` (Annulla) | `expired` (30 minuti); `transcribing` → `failed` (trascrizione non riuscita).
 */
export const TelegramOrderStatus = z.enum([
  'transcribing',
  'pending',
  'launching',
  'launched',
  'cancelled',
  'expired',
  'failed',
]);
export type TelegramOrderStatus = z.infer<typeof TelegramOrderStatus>;

/** Proposta di ordine (tabella `telegram_order_proposals`). */
export const TelegramOrderProposal = z.object({
  id: Id,
  workspaceId: Id,
  clientId: Id,
  groupId: Id,
  chatId: TelegramId,
  messageThreadId: z.number().int().positive().nullable(),
  /** Messaggio di Telegram con l'ordine (testo o vocale). */
  sourceMessageId: z.number().int().positive(),
  source: TelegramOrderSource,
  /** Chi ha mandato l'ordine (persona collegata) e con quale account Telegram. */
  requestedBy: Id,
  telegramUserId: TelegramId,
  /** Testo dell'ordine (scritto o trascritto); null finché la trascrizione non arriva. */
  text: z.string().max(TELEGRAM_ORDER_TEXT_MAX).nullable(),
  voiceDurationSeconds: z.number().int().nonnegative().nullable(),
  /** Percorso dell'audio nello Storage privato (`telegram-voice/<workspace>/<proposta>.oga`); si cancella dopo. */
  voiceStoragePath: z.string().max(300).nullable(),
  transcriptionJobId: Id.nullable(),
  status: TelegramOrderStatus,
  /** Chi ha premuto Vai (chi ha mandato l'ordine o un Capo): l'ordine parte come questa persona. */
  confirmedBy: Id.nullable(),
  /** Job di Zeno accodato (chiave anti-doppione `telegram:order:<id>`). */
  jobId: Id.nullable(),
  failureReason: z.string().max(500).nullable(),
  expiresAt: IsoDateTime,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type TelegramOrderProposal = z.infer<typeof TelegramOrderProposal>;

/**
 * Tipi di pulsante (tabella `telegram_actions`):
 * - `order_go` / `order_cancel`: [Vai] [Annulla] di una proposta (monouso, per chi l'ha mandata o un Capo);
 * - `draft_approve` / `draft_reject`: [Approva] [Rifiuta] di una bozza pronta (solo `requiresCapo = false`; NON monouso:
 *   ognuno che preme riceve la propria seconda conferma; decadono quando la bozza è decisa);
 * - `draft_approve_confirm`: [Sì, approva] della seconda conferma (monouso, solo per chi ha premuto Approva);
 * - `draft_reject_reason`: attesa del motivo del rifiuto, che arriva come RISPOSTA al messaggio del bot (monouso);
 * - `draft_confirm_cancel`: [Annulla] della seconda conferma;
 * - `zeno_enable` (1.7): [Accendi Zeno] sotto "Non partito" quando Zeno è spento per il cliente. Lo vede tutto il
 *   gruppo, ma vale solo per una persona collegata che sia Capo o Manager assegnato al cliente (ricontrollato alla
 *   pressione); NON monouso come Approva: ognuno riceve la propria seconda conferma; decade quando l'ordine è
 *   riproposto o dopo `TELEGRAM_PROPOSAL_TTL_MINUTES`;
 * - `zeno_enable_confirm` (1.7): [Sì] di "Accendo Zeno per <cliente>?" (monouso, solo per chi ha premuto, ricontrollato);
 * - `zeno_enable_cancel` (1.7): [No] della stessa conferma (monouso, solo per chi ha premuto).
 * Tutti i `zeno_*` sono legati alla proposta (`proposalId`), come `order_*`.
 */
export const TelegramActionKind = z.enum([
  'order_go',
  'order_cancel',
  'draft_approve',
  'draft_reject',
  'draft_approve_confirm',
  'draft_reject_reason',
  'draft_confirm_cancel',
  'zeno_enable',
  'zeno_enable_confirm',
  'zeno_enable_cancel',
]);
export type TelegramActionKind = z.infer<typeof TelegramActionKind>;

/** Pulsanti che si possono usare una volta sola (gli altri restano validi finché la bozza è in attesa). */
export const TELEGRAM_SINGLE_USE_ACTIONS: readonly TelegramActionKind[] = [
  'order_go',
  'order_cancel',
  'draft_approve_confirm',
  'draft_reject_reason',
  'draft_confirm_cancel',
  'zeno_enable_confirm',
  'zeno_enable_cancel',
];

/**
 * Perché un lancio come la persona è stato rifiutato, quando il bot può offrire un rimedio (1.7). Solo
 * `agent_off_for_client` (Zeno spento per il cliente): con questo motivo, e se il DB conferma che Zeno è davvero spento,
 * "Non partito" porta il pulsante [Accendi Zeno]. Gli altri rifiuti restano solo testo.
 */
export const TelegramLaunchRefusal = z.enum(['agent_off_for_client']);
export type TelegramLaunchRefusal = z.infer<typeof TelegramLaunchRefusal>;

/** Pulsante (tabella `telegram_actions`; nessun accesso diretto: solo le RPC del bot). */
export const TelegramAction = z.object({
  token: TelegramActionToken,
  workspaceId: Id,
  kind: TelegramActionKind,
  proposalId: Id.nullable(),
  draftId: Id.nullable(),
  chatId: TelegramId,
  messageThreadId: z.number().int().positive().nullable(),
  /** Messaggio del bot con il pulsante (noto dopo l'invio). */
  messageId: z.number().int().positive().nullable(),
  /** Solo questa persona può usarlo (null = chiunque abbia il ruolo, ricontrollato alla pressione). */
  forUserId: Id.nullable(),
  /** Anche un Capo può usarlo (es. Vai di un ordine di un altro). */
  allowCapo: z.boolean(),
  expiresAt: IsoDateTime,
  usedAt: IsoDateTime.nullable(),
  usedBy: Id.nullable(),
  createdAt: IsoDateTime,
});
export type TelegramAction = z.infer<typeof TelegramAction>;

/**
 * Esito della pressione di un pulsante (RPC `claim_telegram_action`, atomica, solo service role):
 * `ok` autorizzato (e consumato se monouso); `not_found`; `expired`; `used`; `wrong_chat` (pulsante di un'altra chat);
 * `not_linked` (chi preme non è collegato in quel workspace); `not_allowed` (non è la persona del pulsante, o il ruolo
 * non basta: Viewer, non assegnato, bozza di spesa/pubblicazione); `stale` (la proposta o la bozza non è più in attesa).
 * Un pulsante non si consuma mai per chi non è autorizzato.
 */
export const TelegramActionStatus = z.enum([
  'ok',
  'not_found',
  'expired',
  'used',
  'wrong_chat',
  'not_linked',
  'not_allowed',
  'stale',
]);
export type TelegramActionStatus = z.infer<typeof TelegramActionStatus>;

/** Risultato di `claim_telegram_action`: con `ok`, chi agisce e su cosa (il server poi agisce COME questa persona). */
export const TelegramActionClaim = z.object({
  status: TelegramActionStatus,
  kind: TelegramActionKind.nullable(),
  workspaceId: Id.nullable(),
  /** Persona collegata che ha premuto. */
  userId: Id.nullable(),
  role: MemberRole.nullable(),
  clientId: Id.nullable(),
  proposalId: Id.nullable(),
  draftId: Id.nullable(),
});
export type TelegramActionClaim = z.infer<typeof TelegramActionClaim>;

/** Mittente risolto di un messaggio in un gruppo (RPC `resolve_telegram_sender`). */
export const TelegramSender = z.object({
  /** Gruppo legato (null = chat non legata: si ignora, salvo `/collega`). */
  groupId: Id.nullable(),
  workspaceId: Id.nullable(),
  clientId: Id.nullable(),
  /** Persona collegata nel workspace del gruppo (null = sconosciuta). */
  userId: Id.nullable(),
  role: MemberRole.nullable(),
  /** Può mandare ordini su questo cliente (non Viewer e `can_operate` sul cliente). */
  canOrder: z.boolean(),
  /** Può legare o scollegare il gruppo (Capo, o Manager assegnato al cliente). */
  canManage: z.boolean(),
});
export type TelegramSender = z.infer<typeof TelegramSender>;

/**
 * Esito della creazione di una proposta (RPC `create_telegram_order`): `ok`; `not_linked` (gruppo non legato o
 * persona non collegata); `not_allowed` (Viewer o non assegnata al cliente); `rate_limited` (tetto orario del gruppo);
 * `too_long`; `empty`; `voice_too_long`; `invalid_text`; `duplicate` (stesso messaggio già proposto: webhook ripetuto).
 */
export const TelegramOrderCreateStatus = z.enum([
  'ok',
  'not_linked',
  'not_allowed',
  'rate_limited',
  'too_long',
  'empty',
  'voice_too_long',
  /** Il testo contiene caratteri nascosti o di controllo (tag, bidi, zero width, C1…): si rifiuta, non si ripulisce. */
  'invalid_text',
  'duplicate',
]);
export type TelegramOrderCreateStatus = z.infer<typeof TelegramOrderCreateStatus>;

/** Stato del messaggio di diretta di un ordine. */
export const TelegramStatusState = z.enum(['live', 'finished']);
export type TelegramStatusState = z.infer<typeof TelegramStatusState>;

/** Messaggio di stato in diretta di un ordine (tabella `telegram_status_messages`): uno per ordine, modificato. */
export const TelegramStatusMessage = z.object({
  id: Id,
  workspaceId: Id,
  clientId: Id,
  groupId: Id,
  proposalId: Id,
  chatId: TelegramId,
  messageThreadId: z.number().int().positive().nullable(),
  /** Messaggio di Telegram (null finché il primo invio non è fatto). */
  telegramMessageId: z.number().int().positive().nullable(),
  state: TelegramStatusState,
  /** Hash del testo mostrato: una modifica con lo stesso testo non si manda (Telegram risponde "not modified"). */
  textHash: z.string().max(128).nullable(),
  lastEditAt: IsoDateTime.nullable(),
  liveUntil: IsoDateTime,
  finishedAt: IsoDateTime.nullable(),
  createdAt: IsoDateTime,
});
export type TelegramStatusMessage = z.infer<typeof TelegramStatusMessage>;

// ---------------------------------------------------------------------------
// Coda dei messaggi in uscita (tabella `telegram_outbox`)
// ---------------------------------------------------------------------------

/**
 * Avvisi a testo fisso (nessun testo libero arriva dall'esterno): il servizio li rende in italiano.
 * I parametri ammessi sono solo nomi presi dal DB (cliente, persona) e numeri.
 */
export const TelegramNotice = z.enum([
  /** Account Telegram sconosciuto: "Collega il tuo account dall'app (Team → Telegram)". Al massimo una volta al giorno. */
  'link_hint',
  /** Comandi disponibili (`/aiuto`). */
  'help',
  'user_linked',
  'group_linked',
  'group_unlinked',
  'code_invalid',
  'code_expired',
  'code_rate_limited',
  'code_wrong_kind',
  'telegram_taken',
  'chat_taken',
  'client_taken',
  /** Non hai il ruolo per farlo (ordine da Viewer, /collega da Operatore, ecc.). */
  'not_allowed',
  'orders_rate_limited',
  'order_too_long',
  'order_empty',
  'voice_too_long',
  /** Testo con caratteri nascosti o di controllo: riscrivilo. */
  'order_invalid_text',
  /** Nessun computer con il trascrittore acceso: "scrivilo con /ordine". */
  'no_transcriber',
  'transcription_failed',
  /** Pulsante scaduto, già usato, non tuo, o la bozza/proposta non è più in attesa (risposta al tocco). */
  'action_expired',
  'action_used',
  'action_not_yours',
  'action_stale',
  /** Questo pulsante si usa solo nell'app (bozze di spesa o pubblicazione). */
  'only_in_app',
  /** [Accendi Zeno] premuto da chi non è collegato o non è Capo o Manager assegnato al cliente (1.7). */
  'zeno_only_managers',
]);
export type TelegramNotice = z.infer<typeof TelegramNotice>;

/**
 * Cosa mandare (intento): il testo si compone AL MOMENTO DELL'INVIO leggendo il DB (titoli, nomi, testo dell'ordine,
 * ultime righe della chat già ripulite), mai da testo libero messo in coda. I pulsanti si legano a righe
 * `telegram_actions` create insieme all'intento (`outbox_id`).
 */
export const TelegramOutboxIntent = z.discriminatedUnion('type', [
  /** "Ho capito: «…». Lo passo a Zeno per <cliente>?" con [Vai] [Annulla]. */
  z.object({ type: z.literal('order_proposal'), proposalId: Id }),
  /** Modifica del messaggio della proposta: partito / annullato / scaduto / non partito (con il motivo); niente pulsanti. */
  z.object({ type: z.literal('order_outcome'), proposalId: Id }),
  /** Primo invio o modifica del messaggio di stato in diretta (agenti al lavoro, ultima riga di ciascuno). */
  z.object({ type: z.literal('status'), statusMessageId: Id }),
  /** Fine dell'ordine (messaggio nuovo): "Fatto" o "Non riuscito", con "Apri in Live". */
  z.object({ type: z.literal('order_done'), statusMessageId: Id }),
  /** Domanda (`question`) o problema (`alert`) di un agente nel canale del cliente (testo dalla chat, ripulito). */
  z.object({ type: z.literal('agent_message'), chatMessageId: Id }),
  /** "Bozza pronta: <titolo>" con [Apri nell'app] e, solo se `requiresCapo = false`, [Approva] [Rifiuta]. */
  z.object({ type: z.literal('draft_ready'), draftId: Id }),
  /** Seconda conferma per chi ha premuto: "Sicuro?" [Sì, approva] [Annulla], o la richiesta del motivo del rifiuto. */
  z.object({
    type: z.literal('draft_confirm'),
    draftId: Id,
    decision: z.enum(['approve', 'reject']),
    forUserId: Id,
  }),
  /** Modifica del messaggio della bozza dopo la decisione (da Telegram o dall'app): esito, niente pulsanti. */
  z.object({ type: z.literal('draft_outcome'), draftId: Id }),
  /**
   * Accensione di Zeno da Telegram (1.7). `ask`: seconda conferma per chi ha premuto [Accendi Zeno] ("Accendo Zeno per
   * <cliente>?" [Sì] [No], `forUserId` = chi ha premuto); `enabled` | `cancelled` | `failed`: modifica di quella
   * conferma, senza pulsanti; `offer_closed`: modifica del "Non partito" quando l'ordine è riproposto (toglie
   * [Accendi Zeno]). Il nuovo [Vai] [Annulla] è un `order_proposal` normale.
   */
  z.object({
    type: z.literal('zeno_enable'),
    proposalId: Id,
    step: z.enum(['ask', 'enabled', 'cancelled', 'failed', 'offer_closed']),
    forUserId: Id.nullable(),
  }),
  /** Avviso a testo fisso. `clientId`/`userId` solo per comporre il nome dal DB. */
  z.object({
    type: z.literal('notice'),
    notice: TelegramNotice,
    clientId: Id.nullable().optional(),
    userId: Id.nullable().optional(),
  }),
  /** Risposta a un tocco (answerCallbackQuery): breve avviso, entro pochi secondi. */
  z.object({
    type: z.literal('callback_answer'),
    callbackQueryId: z.string().min(1).max(128),
    notice: TelegramNotice.nullable(),
  }),
]);
export type TelegramOutboxIntent = z.infer<typeof TelegramOutboxIntent>;

export const TelegramOutboxMethod = z.enum(['send', 'edit', 'answer_callback']);
export type TelegramOutboxMethod = z.infer<typeof TelegramOutboxMethod>;

export const TelegramOutboxStatus = z.enum(['queued', 'sending', 'sent', 'failed', 'dropped']);
export type TelegramOutboxStatus = z.infer<typeof TelegramOutboxStatus>;

/** Messaggio in uscita (tabella `telegram_outbox`, solo service role). */
export const TelegramOutboxItem = z.object({
  id: Id,
  /** Null per le risposte a persone non collegate (nessun workspace noto). */
  workspaceId: Id.nullable(),
  chatId: TelegramId,
  messageThreadId: z.number().int().positive().nullable(),
  method: TelegramOutboxMethod,
  intent: TelegramOutboxIntent,
  /** Messaggio da modificare (`edit`) o a cui rispondere (`send`, facoltativo). */
  targetMessageId: z.number().int().positive().nullable(),
  replyToMessageId: z.number().int().positive().nullable(),
  /** Un solo messaggio per chiave, per sempre (es. `draft_ready:<bozza>:<gruppo>`). */
  dedupeKey: z.string().max(200).nullable(),
  /** Un solo messaggio IN CODA per chiave (le modifiche del messaggio di stato si accorpano). */
  coalesceKey: z.string().max(200).nullable(),
  status: TelegramOutboxStatus,
  attempts: z.number().int().nonnegative(),
  notBefore: IsoDateTime,
  leaseUntil: IsoDateTime.nullable(),
  sentAt: IsoDateTime.nullable(),
  /** Id del messaggio inviato (per le modifiche successive e per legare i pulsanti). */
  telegramMessageId: z.number().int().positive().nullable(),
  error: z.string().max(500).nullable(),
  createdAt: IsoDateTime,
});
export type TelegramOutboxItem = z.infer<typeof TelegramOutboxItem>;

/** Tentativi massimi di invio di un messaggio in uscita (poi `failed`). */
export const TELEGRAM_OUTBOX_MAX_ATTEMPTS = 5;

/**
 * Esito di un invio (`complete_telegram_outbox`): `sent` con l'id del messaggio; `retry` (429 con `retry_after`, rete);
 * `dropped` (il messaggio da modificare non esiste più, "message is not modified", chat non raggiungibile);
 * `failed` (errore definitivo). Con `forbidden` (bot tolto dal gruppo) il gruppo si scollega.
 */
export const TelegramDeliveryResult = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('sent'), telegramMessageId: z.number().int().positive().nullable() }),
  z.object({
    outcome: z.literal('retry'),
    retryAfterSeconds: z.number().int().min(1).max(3600),
    error: z.string().max(500),
  }),
  z.object({ outcome: z.literal('dropped'), error: z.string().max(500) }),
  z.object({
    outcome: z.literal('failed'),
    error: z.string().max(500),
    forbidden: z.boolean().default(false),
  }),
]);
export type TelegramDeliveryResult = z.infer<typeof TelegramDeliveryResult>;

// ---------------------------------------------------------------------------
// Bot API in uscita (porta `TelegramApi`)
// ---------------------------------------------------------------------------

/** Pulsante in linea: callback (token opaco) oppure link (solo verso `HQ_APP_URL`). */
export const TelegramButton = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('callback'), text: z.string().min(1).max(64), data: z.string().min(1).max(64) }),
  z.object({ kind: z.literal('url'), text: z.string().min(1).max(64), url: z.url({ protocol: /^https$/ }) }),
]);
export type TelegramButton = z.infer<typeof TelegramButton>;

/**
 * Messaggio da inviare. Sempre testo semplice (nessun `parse_mode`: niente HTML/Markdown da interpretare) e
 * anteprime dei link spente: l'implementazione lo impone, non è un'opzione.
 */
export const TelegramSendMessage = z.object({
  chatId: TelegramId,
  messageThreadId: z.number().int().positive().nullable().default(null),
  text: z.string().min(1).max(TELEGRAM_MESSAGE_TEXT_MAX),
  buttons: z.array(z.array(TelegramButton).min(1).max(3)).max(4).default([]),
  replyToMessageId: z.number().int().positive().nullable().default(null),
  /** Chiede una risposta (motivo del rifiuto): Telegram apre la risposta al messaggio. */
  forceReply: z.boolean().default(false),
});
export type TelegramSendMessage = z.input<typeof TelegramSendMessage>;

export const TelegramEditMessageText = z.object({
  chatId: TelegramId,
  messageId: z.number().int().positive(),
  text: z.string().min(1).max(TELEGRAM_MESSAGE_TEXT_MAX),
  /** Vuoto = toglie i pulsanti. */
  buttons: z.array(z.array(TelegramButton).min(1).max(3)).max(4).default([]),
});
export type TelegramEditMessageText = z.input<typeof TelegramEditMessageText>;

/** Codici d'errore della Bot API che il servizio distingue. */
export const TelegramApiErrorCode = z.enum([
  /** 429: troppi messaggi; `retryAfterSeconds` dice quando riprovare. */
  'rate_limited',
  /** 400 "message is not modified": nessun cambiamento, non è un errore. */
  'not_modified',
  /** 400 "message to edit not found" / "message can't be edited". */
  'message_gone',
  /** 403: bot tolto dal gruppo o bloccato in privato. */
  'forbidden',
  /** 400 altro: richiesta sbagliata (non si riprova). */
  'bad_request',
  /** Rete, 5xx, timeout: si riprova. */
  'network',
]);
export type TelegramApiErrorCode = z.infer<typeof TelegramApiErrorCode>;

/** Errore della porta `TelegramApi`. Il messaggio non contiene MAI il token del bot (né l'URL che lo contiene). */
export class TelegramApiError extends Error {
  readonly code: TelegramApiErrorCode;
  readonly retryAfterSeconds: number | null;
  constructor(code: TelegramApiErrorCode, message: string, retryAfterSeconds: number | null = null) {
    super(message);
    this.name = 'TelegramApiError';
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

// ---------------------------------------------------------------------------
// Trascrizione dei vocali (job `transcription`, capacità `transcriber`)
// ---------------------------------------------------------------------------

/** Capacità che un computer dichiara (`devices.capabilities`) se ha un trascrittore locale configurato. */
export const TRANSCRIBER_CAPABILITY = 'transcriber' as const;

/** Payload del job `transcription` (nessun audio dentro: il computer lo scarica dallo Storage privato con la sua sessione). */
export const TranscriptionJobPayload = z.object({
  proposalId: Id,
  storagePath: z.string().min(1).max(300),
  mimeType: z.string().max(64),
  durationSeconds: z.number().int().min(0).max(TELEGRAM_VOICE_MAX_SECONDS),
  /** Lingua attesa (whisper può riconoscerla da solo; la si suggerisce). */
  language: z.literal('it'),
});
export type TranscriptionJobPayload = z.infer<typeof TranscriptionJobPayload>;

/** Esito che il computer consegna (RPC `submit_telegram_transcript`). Il testo è un DATO fino al "Vai". */
export const TranscriptResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), text: z.string().trim().min(1).max(4000) }),
  z.object({ ok: z.literal(false), error: z.string().max(300) }),
]);
export type TranscriptResult = z.infer<typeof TranscriptResult>;
