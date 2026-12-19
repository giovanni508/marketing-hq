import {
  encodeFakeVoice,
  type FakeChatRef,
  type FakeSender,
  type FakeTelegramApi,
  type Id,
  type TelegramBot,
  type UpdateFactory,
} from '@hq/core';
import { f, type Gateway } from '@hq/db';
import type {
  TelegramPhoneSnapshot,
  TelegramSimChat,
  TelegramSimInput,
  TelegramSimMessage,
} from '../../src/data/types.ts';
import { DataError } from '../../src/data/types.ts';

/**
 * Telefono simulato (Fase 1): un account Telegram finto per ogni persona, chat finte (la privata con il bot e i
 * gruppi), conversione in `TelegramUpdate` validi. Nessuna rete e nessun token: gli Update arrivano al bot come
 * arriverebbero dal webhook. Stato in memoria (i legami gruppo ↔ cliente restano invece nel DB).
 */

interface HumanMessage {
  chatId: number;
  messageId: number;
  threadId: number | null;
  userId: Id;
  name: string;
  text: string | null;
  voiceSeconds: number | null;
  replyToMessageId: number | null;
  forwarded: boolean;
  sentAt: Date;
}

interface GroupChat {
  chatId: number;
  workspaceId: Id;
  type: 'group' | 'supergroup';
  title: string;
  isForum: boolean;
  topics: Set<number>;
}

export interface PhoneAccount {
  telegramUserId: number;
  firstName: string;
}

interface SimPhoneDeps {
  api: FakeTelegramApi;
  updates: UpdateFactory;
  bot: TelegramBot;
  /** Ruolo di servizio: solo letture dei legami e dei computer (mai esposto al browser). */
  gateway: Gateway;
  now?: () => Date;
}

/** Un computer del workspace dichiara `transcriber` ed è stato visto da meno di 2 minuti. */
export async function transcriberIsOnline(gateway: Gateway, workspaceId: Id, now: Date): Promise<boolean> {
  const devices = await gateway.select('devices', { where: [f.eq('workspace_id', workspaceId)] });
  const fresh = now.getTime() - 120_000;
  return devices.some(
    (d) =>
      Array.isArray(d.capabilities) &&
      (d.capabilities as string[]).includes('transcriber') &&
      new Date(d.last_seen_at as string | Date).getTime() > fresh,
  );
}

export class SimPhone {
  private readonly groups = new Map<number, GroupChat>();
  private readonly human: HumanMessage[] = [];
  private groupSeq = 0;
  private fileSeq = 0;

  private readonly d: SimPhoneDeps;

  constructor(deps: SimPhoneDeps) {
    this.d = deps;
  }

  private now(): Date {
    return this.d.now?.() ?? new Date();
  }

  /** Account Telegram finto di una persona: stabile, positivo, mai uguale a quello di un'altra. */
  async accountOf(workspaceId: Id, userId: Id): Promise<PhoneAccount> {
    const n = Number.parseInt(userId.replace(/-/g, '').slice(-8), 16) % 100_000_000;
    const rows = await this.d.gateway.select('members', {
      where: [f.eq('workspace_id', workspaceId), f.eq('user_id', userId)],
      limit: 1,
    });
    const name = String(rows[0]?.display_name ?? 'Persona');
    return { telegramUserId: 700_000_000 + n, firstName: name.split(/\s+/)[0] ?? name };
  }

  private sender(account: PhoneAccount): FakeSender {
    return { id: account.telegramUserId, firstName: account.firstName };
  }

  private chatRef(chatId: number, account: PhoneAccount, workspaceId: Id): FakeChatRef {
    if (chatId === account.telegramUserId) return { id: chatId, type: 'private' };
    const g = this.groups.get(chatId);
    if (!g || g.workspaceId !== workspaceId)
      throw new DataError('not_found', 'Chat non trovata nel telefono simulato.');
    return { id: g.chatId, type: g.type, title: g.title, ...(g.isForum ? { isForum: true } : {}) };
  }

  newGroup(workspaceId: Id, input: { title: string; forum?: boolean }): TelegramSimChat {
    this.groupSeq += 1;
    const chatId = -(1_000_000_000_000 + (Date.now() % 900_000_000) * 10 + this.groupSeq);
    const g: GroupChat = {
      chatId,
      workspaceId,
      type: 'supergroup',
      title: input.title,
      isForum: input.forum === true,
      topics: new Set(),
    };
    this.groups.set(chatId, g);
    return { chatId, type: g.type, title: g.title, threadId: null, linkedClientId: null, messages: [] };
  }

  /** Il testo o il vocale finto arriva al bot come Update di quell'account. Restituisce l'id dell'update. */
  async send(workspaceId: Id, userId: Id, input: TelegramSimInput): Promise<void> {
    const account = await this.accountOf(workspaceId, userId);
    const chat = this.chatRef(input.chatId, account, workspaceId);
    const threadId = input.threadId ?? null;
    if (threadId && chat.isForum) this.groups.get(chat.id)?.topics.add(threadId);
    const isVoice = 'voice' in input;
    const base = {
      chat,
      from: this.sender(account),
      ...(threadId && chat.isForum ? { threadId } : {}),
      ...('forwarded' in input && input.forwarded ? { forwarded: true } : {}),
    };
    let update: ReturnType<UpdateFactory['message']>;
    let text: string | null = null;
    let replyTo: number | null = null;
    if (isVoice) {
      const bytes = encodeFakeVoice(input.voice.transcript);
      const fileId = `sim-voice-${Date.now().toString(36)}-${++this.fileSeq}`;
      this.d.api.addFile(fileId, bytes);
      update = this.d.updates.message({
        ...base,
        voice: { fileId, seconds: input.voice.seconds, size: bytes.byteLength, mimeType: 'audio/ogg' },
      });
    } else {
      text = input.text;
      replyTo = input.replyToMessageId ?? null;
      const target = replyTo ? this.d.api.get(chat.id, replyTo) : undefined;
      update = this.d.updates.message({
        ...base,
        text: input.text,
        ...(replyTo ? { replyTo: { messageId: replyTo, fromBot: target !== undefined } } : {}),
      });
    }
    this.human.push({
      chatId: chat.id,
      messageId: update.message.message_id,
      threadId: threadId && chat.isForum ? threadId : null,
      userId,
      name: account.firstName,
      text,
      voiceSeconds: isVoice ? input.voice.seconds : null,
      replyToMessageId: replyTo,
      forwarded: 'forwarded' in input && input.forwarded === true,
      sentAt: this.now(),
    });
    await this.handled(update);
  }

  /**
   * Come il webhook di produzione: un update che finisce con `error` è un 5xx (Telegram lo rimanderebbe); nel telefono
   * simulato diventa un errore visibile, e il messaggio si può rimandare (il bot l'ha già "dimenticato").
   */
  private async handled(update: Parameters<TelegramBot['handleUpdate']>[0]): Promise<void> {
    const out = await this.d.bot.handleUpdate(update);
    if (out.status === 'error')
      throw new DataError(
        'offline',
        'Il bot non è riuscito a lavorare il messaggio: riprova tra un momento.',
      );
  }

  /** Tocco di un pulsante di un messaggio del bot. Restituisce l'id del tocco (per leggerne la risposta). */
  async press(
    workspaceId: Id,
    userId: Id,
    input: { chatId: number; messageId: number; callbackData: string },
  ): Promise<string> {
    const account = await this.accountOf(workspaceId, userId);
    const chat = this.chatRef(input.chatId, account, workspaceId);
    const msg = this.d.api.get(chat.id, input.messageId);
    if (!msg) throw new DataError('not_found', 'Messaggio non trovato nel telefono simulato.');
    const update = this.d.updates.callback({
      chat,
      from: this.sender(account),
      messageId: msg.messageId,
      data: input.callbackData,
      ...(msg.messageThreadId && chat.isForum ? { threadId: msg.messageThreadId } : {}),
    });
    await this.handled(update);
    return update.callback_query?.id ?? '';
  }

  /** Testo dell'avviso al tocco (null = silenzioso). */
  toastOf(callbackQueryId: string): string | null {
    return this.d.api.answers.find((a) => a.callbackQueryId === callbackQueryId)?.text ?? null;
  }

  async snapshot(workspaceId: Id, userId: Id): Promise<TelegramPhoneSnapshot> {
    const { api, gateway } = this.d;
    const account = await this.accountOf(workspaceId, userId);
    const groups = [...this.groups.values()].filter((g) => g.workspaceId === workspaceId);
    const links = groups.length
      ? await gateway.select('telegram_groups', {
          where: [
            f.in(
              'chat_id',
              groups.map((g) => g.chatId),
            ),
            f.isNull('unlinked_at'),
          ],
        })
      : [];
    const linkedClient = (chatId: number, thread: number | null): Id | null => {
      const rows = links.filter((l) => Number(l.chat_id) === chatId);
      const exact = rows.find((l) => thread !== null && Number(l.message_thread_id) === thread);
      const whole = rows.find((l) => l.message_thread_id == null);
      return ((exact ?? whole)?.client_id as Id | undefined) ?? null;
    };
    const messagesOf = (chatId: number, thread: number | null, forum: boolean): TelegramSimMessage[] => {
      const inThread = (t: number | null | undefined) => !forum || (t ?? null) === thread;
      const mine = this.human
        .filter((m) => m.chatId === chatId && inThread(m.threadId))
        .map(
          (m): TelegramSimMessage => ({
            messageId: m.messageId,
            from: { kind: 'person', name: m.name, me: m.userId === userId },
            text: m.text,
            voiceSeconds: m.voiceSeconds,
            buttons: [],
            replyToMessageId: m.replyToMessageId,
            forwarded: m.forwarded,
            sentAt: m.sentAt.toISOString(),
            editedAt: null,
          }),
        );
      const bot = api
        .messagesIn(chatId)
        .filter((m) => inThread(m.messageThreadId))
        .map(
          (m): TelegramSimMessage => ({
            messageId: m.messageId,
            from: { kind: 'bot' },
            text: m.text,
            voiceSeconds: null,
            buttons: m.buttons.map((row) =>
              row.map((b) =>
                b.kind === 'callback'
                  ? { text: b.text, callbackData: b.data, url: null }
                  : { text: b.text, callbackData: null, url: b.url },
              ),
            ),
            replyToMessageId: m.replyToMessageId,
            forwarded: false,
            sentAt: m.sentAt.toISOString(),
            editedAt: m.editedAt?.toISOString() ?? null,
          }),
        );
      return [...mine, ...bot].sort((a, b) => a.messageId - b.messageId);
    };

    const chats: TelegramSimChat[] = [
      {
        chatId: account.telegramUserId,
        type: 'private',
        title: 'HQ Lab',
        threadId: null,
        linkedClientId: null,
        messages: messagesOf(account.telegramUserId, null, false),
      },
    ];
    for (const g of groups) {
      const botTopics = api
        .messagesIn(g.chatId)
        .flatMap((m) => (m.messageThreadId ? [m.messageThreadId] : []));
      const topics = g.isForum ? [...new Set([...g.topics, ...botTopics])].sort((a, b) => a - b) : [];
      chats.push({
        chatId: g.chatId,
        type: g.type,
        title: g.title,
        threadId: null,
        linkedClientId: linkedClient(g.chatId, null),
        messages: messagesOf(g.chatId, null, g.isForum),
      });
      for (const t of topics)
        chats.push({
          chatId: g.chatId,
          type: g.type,
          title: `${g.title} · topic ${t}`,
          threadId: t,
          linkedClientId: linkedClient(g.chatId, t),
          messages: messagesOf(g.chatId, t, true),
        });
    }

    const transcriberOnline = await transcriberIsOnline(gateway, workspaceId, this.now());
    return {
      botUsername: api.botUsername,
      me: { telegramUserId: account.telegramUserId, firstName: account.firstName },
      chats,
      transcriberOnline,
    };
  }
}
