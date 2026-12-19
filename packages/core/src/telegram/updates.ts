import type { TelegramChatType, TelegramId, TelegramUpdate } from '../contracts/telegram.ts';

/**
 * Costruttore di Update validi (Fase 1: il telefono simulato non parla con Telegram, li fabbrica). Gli id crescono
 * (`update_id` per l'installazione, `message_id` per chat) come quelli veri. Serve ai test e al server simulato.
 */

export interface FakeChatRef {
  id: TelegramId;
  type: TelegramChatType;
  title?: string;
  /** Supergruppo con i Topic. */
  isForum?: boolean;
}

export interface FakeSender {
  id: TelegramId;
  firstName: string;
  username?: string;
  isBot?: boolean;
}

export interface FakeMessageInput {
  chat: FakeChatRef;
  from: FakeSender;
  text?: string;
  /** Vocale finto: `fileId` è la chiave del file nel `FakeTelegramApi` (`addFile`). */
  voice?: { fileId: string; seconds: number; size?: number; mimeType?: string };
  /** Topic del messaggio (supergruppi con i Topic). */
  threadId?: number | null;
  /** Filo di risposte senza i Topic: `message_thread_id` ma niente `is_topic_message`. */
  replyThreadId?: number | null;
  replyTo?: { messageId: number; fromBot?: boolean; fromId?: TelegramId };
  forwarded?: boolean;
  viaBot?: boolean;
  /** Scritto "come il gruppo" o come un canale. */
  senderChat?: boolean;
  migrateToChatId?: TelegramId;
}

export class UpdateFactory {
  private updateSeq: number;
  private readonly messageSeq = new Map<TelegramId, number>();
  private readonly now: () => Date;
  private readonly allocate: ((chatId: TelegramId) => number) | null;

  constructor(
    options: { startUpdateId?: number; now?: () => Date; messageIds?: (chatId: TelegramId) => number } = {},
  ) {
    this.allocate = options.messageIds ?? null;
    this.updateSeq = options.startUpdateId ?? 1;
    this.now = options.now ?? (() => new Date());
  }

  /** Prossimo `message_id` della chat (per le risposte ai messaggi già mandati). */
  nextMessageId(chatId: TelegramId): number {
    if (this.allocate) return this.allocate(chatId);
    const n = (this.messageSeq.get(chatId) ?? 0) + 1;
    this.messageSeq.set(chatId, n);
    return n;
  }

  private id(): number {
    return this.updateSeq++;
  }

  private date(): number {
    return Math.floor(this.now().getTime() / 1000);
  }

  message(input: FakeMessageInput): TelegramUpdate & { message: NonNullable<TelegramUpdate['message']> } {
    const user = {
      id: input.from.id,
      is_bot: input.from.isBot ?? false,
      first_name: input.from.firstName,
      ...(input.from.username ? { username: input.from.username } : {}),
    };
    const message: NonNullable<TelegramUpdate['message']> = {
      message_id: this.nextMessageId(input.chat.id),
      from: user,
      chat: {
        id: input.chat.id,
        type: input.chat.type,
        ...(input.chat.title ? { title: input.chat.title } : {}),
        ...(input.chat.isForum ? { is_forum: true } : {}),
      },
      date: this.date(),
      ...(input.text !== undefined ? { text: input.text } : {}),
      ...(input.voice
        ? {
            voice: {
              file_id: input.voice.fileId,
              file_unique_id: `u-${input.voice.fileId}`.slice(0, 128),
              duration: input.voice.seconds,
              mime_type: input.voice.mimeType ?? 'audio/ogg',
              ...(input.voice.size !== undefined ? { file_size: input.voice.size } : {}),
            },
          }
        : {}),
      ...(input.threadId ? { message_thread_id: input.threadId, is_topic_message: true } : {}),
      ...(!input.threadId && input.replyThreadId ? { message_thread_id: input.replyThreadId } : {}),
      ...(input.replyTo
        ? {
            reply_to_message: {
              message_id: input.replyTo.messageId,
              ...(input.replyTo.fromBot
                ? { from: { id: 900000001, is_bot: true, first_name: 'HQ Lab', username: 'HqLabSimBot' } }
                : input.replyTo.fromId
                  ? { from: { id: input.replyTo.fromId, is_bot: false, first_name: 'Qualcuno' } }
                  : {}),
            },
          }
        : {}),
      ...(input.forwarded ? { forward_origin: { type: 'user' } } : {}),
      ...(input.viaBot ? { via_bot: { id: 900000002, is_bot: true, first_name: 'Altro bot' } } : {}),
      ...(input.senderChat ? { sender_chat: { id: input.chat.id } } : {}),
      ...(input.migrateToChatId !== undefined ? { migrate_to_chat_id: input.migrateToChatId } : {}),
    };
    return { update_id: this.id(), message };
  }

  callback(input: {
    chat: FakeChatRef;
    from: FakeSender;
    messageId: number;
    data: string;
    threadId?: number | null;
  }): TelegramUpdate {
    return {
      update_id: this.id(),
      callback_query: {
        id: `cb-${this.updateSeq}-${input.from.id}`,
        from: {
          id: input.from.id,
          is_bot: input.from.isBot ?? false,
          first_name: input.from.firstName,
          ...(input.from.username ? { username: input.from.username } : {}),
        },
        message: {
          message_id: input.messageId,
          chat: {
            id: input.chat.id,
            type: input.chat.type,
            ...(input.chat.title ? { title: input.chat.title } : {}),
            ...(input.chat.isForum ? { is_forum: true } : {}),
          },
          ...(input.threadId ? { message_thread_id: input.threadId, is_topic_message: true } : {}),
        },
        data: input.data,
      },
    };
  }

  /** Il bot è stato aggiunto, promosso o tolto da una chat. */
  botMemberChanged(input: {
    chat: FakeChatRef;
    by: FakeSender;
    bot: { id: TelegramId; username: string };
    status: 'member' | 'administrator' | 'left' | 'kicked';
  }): TelegramUpdate {
    return {
      update_id: this.id(),
      my_chat_member: {
        chat: {
          id: input.chat.id,
          type: input.chat.type,
          ...(input.chat.title ? { title: input.chat.title } : {}),
        },
        from: { id: input.by.id, is_bot: false, first_name: input.by.firstName },
        date: this.date(),
        new_chat_member: {
          status: input.status,
          user: { id: input.bot.id, is_bot: true, first_name: 'HQ Lab', username: input.bot.username },
        },
      },
    };
  }
}
