import type { Id } from '../contracts/common.ts';
import type { TelegramApi, VoiceAudioStore, VoiceTranscriber } from '../contracts/ports.ts';
import {
  TELEGRAM_VOICE_MAX_BYTES,
  TelegramApiError,
  type TelegramButton,
  type TelegramEditMessageText,
  type TelegramId,
  type TelegramSendMessage,
} from '../contracts/telegram.ts';

/**
 * Finti del bot Telegram (Fase 1: nessun bot vero, nessun token, nessuna chiamata di rete).
 * Senza `node:*`: gli stessi finti servono ai test del core, a quelli del db e al telefono simulato del server.
 */

// ---------------------------------------------------------------------------
// Vocale finto: i byte "audio" portano il testo che whisper "sentirebbe"
// ---------------------------------------------------------------------------

const FAKE_VOICE_MAGIC = 'HQFAKEVOICE1\n';
const enc = new TextEncoder();
const dec = new TextDecoder();

/** Byte di un vocale finto: il telefono simulato li associa al testo che il trascrittore finto "ascolterà". */
export function encodeFakeVoice(transcript: string): Uint8Array {
  return enc.encode(FAKE_VOICE_MAGIC + transcript);
}

/** Testo di un vocale finto (null se i byte non vengono da `encodeFakeVoice`). */
export function decodeFakeVoice(audio: Uint8Array): string | null {
  const s = dec.decode(audio);
  return s.startsWith(FAKE_VOICE_MAGIC) ? s.slice(FAKE_VOICE_MAGIC.length) : null;
}

// ---------------------------------------------------------------------------
// FakeTelegramApi
// ---------------------------------------------------------------------------

export interface FakeSentMessage {
  chatId: TelegramId;
  messageId: number;
  messageThreadId: number | null;
  text: string;
  buttons: TelegramButton[][];
  replyToMessageId: number | null;
  forceReply: boolean;
  sentAt: Date;
  editedAt: Date | null;
  /** Quante volte il testo è stato modificato. */
  edits: number;
}

export interface FakeCallbackAnswer {
  callbackQueryId: string;
  text: string | null;
  showAlert: boolean;
}

export type FakeApiMethod =
  'sendMessage' | 'editMessageText' | 'answerCallbackQuery' | 'getFile' | 'downloadFile';

/**
 * Bot API in memoria. Rispetta le regole della vera: testo da 1 a 4096 caratteri, `callback_data` ≤ 64 byte, pulsanti URL
 * solo `https`, modifica di un messaggio inesistente = `message_gone`. Si possono iniettare errori (`failNext`) e
 * un tetto di frequenza (`rateLimit`) per provare i ritentativi.
 */
export class FakeTelegramApi implements TelegramApi {
  readonly kind = 'fake';
  readonly botUsername: string;
  /** Tutti i messaggi (e modifiche) in ordine di invio. */
  readonly messages: FakeSentMessage[] = [];
  readonly answers: FakeCallbackAnswer[] = [];
  /** Chiamate in ordine, per i test sul ritmo e sull'ordine delle risposte. */
  readonly calls: Array<{ method: FakeApiMethod; at: Date; chatId: TelegramId | null }> = [];
  private readonly seqByChat = new Map<TelegramId, number>();
  private readonly files = new Map<string, Uint8Array>();
  private readonly failures: Array<{
    method: FakeApiMethod;
    error: TelegramApiError;
    chatId: TelegramId | null;
  }> = [];
  private readonly now: () => Date;

  constructor(options: { botUsername?: string; now?: () => Date } = {}) {
    this.botUsername = options.botUsername ?? 'HqLabSimBot';
    this.now = options.now ?? (() => new Date());
  }

  // --- porta TelegramApi ---------------------------------------------------

  async sendMessage(input: TelegramSendMessage): Promise<{ messageId: number }> {
    this.take('sendMessage', input.chatId);
    const buttons = input.buttons ?? [];
    this.validate(input.text, buttons);
    const message: FakeSentMessage = {
      chatId: input.chatId,
      messageId: this.allocateMessageId(input.chatId),
      messageThreadId: input.messageThreadId ?? null,
      text: input.text,
      buttons: clone(buttons),
      replyToMessageId: input.replyToMessageId ?? null,
      forceReply: input.forceReply ?? false,
      sentAt: this.now(),
      editedAt: null,
      edits: 0,
    };
    this.messages.push(message);
    return { messageId: message.messageId };
  }

  async editMessageText(input: TelegramEditMessageText): Promise<void> {
    this.take('editMessageText', input.chatId);
    const buttons = input.buttons ?? [];
    this.validate(input.text, buttons);
    const m = this.messages.find((x) => x.chatId === input.chatId && x.messageId === input.messageId);
    if (!m) throw new TelegramApiError('message_gone', 'messaggio da modificare non trovato');
    // "message is not modified" non è un errore (come la porta vera)
    if (m.text === input.text && JSON.stringify(m.buttons) === JSON.stringify(buttons)) return;
    m.text = input.text;
    m.buttons = clone(buttons);
    m.editedAt = this.now();
    m.edits += 1;
  }

  async answerCallbackQuery(input: {
    callbackQueryId: string;
    text?: string | null;
    showAlert?: boolean;
  }): Promise<void> {
    this.take('answerCallbackQuery', null);
    this.answers.push({
      callbackQueryId: input.callbackQueryId,
      text: input.text ?? null,
      showAlert: input.showAlert ?? false,
    });
  }

  async getFile(fileId: string): Promise<{ filePath: string; fileSize: number | null }> {
    this.take('getFile', null);
    const bytes = this.files.get(fileId);
    if (!bytes) throw new TelegramApiError('bad_request', 'file non trovato');
    return { filePath: `voice/${fileId}.oga`, fileSize: bytes.byteLength };
  }

  async downloadFile(
    filePath: string,
    options: { maxBytes?: number; signal?: AbortSignal } = {},
  ): Promise<Uint8Array> {
    this.take('downloadFile', null);
    if (options.signal?.aborted) throw new TelegramApiError('network', 'scaricamento interrotto');
    const id = /^voice\/(.+)\.oga$/.exec(filePath)?.[1];
    const bytes = id ? this.files.get(id) : undefined;
    if (!bytes) throw new TelegramApiError('bad_request', 'file non trovato');
    if (bytes.byteLength > (options.maxBytes ?? TELEGRAM_VOICE_MAX_BYTES))
      throw new TelegramApiError('bad_request', 'file troppo grande');
    return bytes.slice();
  }

  // --- per i test e per il telefono simulato --------------------------------

  /** Prossimo `message_id` della chat: unico per chat, condiviso tra messaggi del bot e delle persone (come Telegram). */
  allocateMessageId(chatId: TelegramId): number {
    const n = (this.seqByChat.get(chatId) ?? 0) + 1;
    this.seqByChat.set(chatId, n);
    return n;
  }

  /** Un file che `getFile`/`downloadFile` sapranno restituire (il vocale finto di un telefono simulato). */
  addFile(fileId: string, bytes: Uint8Array): void {
    this.files.set(fileId, bytes);
  }

  /** Il prossimo `method` (per quella chat, se indicata) fallisce con questo errore. */
  failNext(method: FakeApiMethod, error: TelegramApiError, chatId: TelegramId | null = null): void {
    this.failures.push({ method, error, chatId });
  }

  messagesIn(chatId: TelegramId, messageThreadId?: number | null): FakeSentMessage[] {
    return this.messages.filter(
      (m) => m.chatId === chatId && (messageThreadId === undefined || m.messageThreadId === messageThreadId),
    );
  }

  lastIn(chatId: TelegramId): FakeSentMessage | undefined {
    return this.messagesIn(chatId).at(-1);
  }

  get(chatId: TelegramId, messageId: number): FakeSentMessage | undefined {
    return this.messages.find((m) => m.chatId === chatId && m.messageId === messageId);
  }

  /** `callback_data` del pulsante con questo testo (o che inizia così) in un messaggio. */
  callbackDataOf(chatId: TelegramId, messageId: number, text: string): string | null {
    const m = this.get(chatId, messageId);
    for (const row of m?.buttons ?? [])
      for (const b of row) if (b.kind === 'callback' && b.text.startsWith(text)) return b.data;
    return null;
  }

  private take(method: FakeApiMethod, chatId: TelegramId | null): void {
    this.calls.push({ method, at: this.now(), chatId });
    const i = this.failures.findIndex(
      (f) => f.method === method && (f.chatId === null || chatId === null || f.chatId === chatId),
    );
    if (i >= 0) {
      const [f] = this.failures.splice(i, 1);
      throw f?.error;
    }
  }

  private validate(text: string, buttons: TelegramButton[][]): void {
    if (text.length < 1 || text.length > 4096)
      throw new TelegramApiError('bad_request', 'testo del messaggio vuoto o troppo lungo');
    for (const row of buttons)
      for (const b of row) {
        if (b.kind === 'callback' && new TextEncoder().encode(b.data).byteLength > 64)
          throw new TelegramApiError('bad_request', 'callback_data oltre 64 byte');
        if (b.kind === 'url' && !b.url.startsWith('https://'))
          throw new TelegramApiError('bad_request', 'pulsante URL non ammesso');
      }
  }
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

// ---------------------------------------------------------------------------
// FakeVoiceTranscriber
// ---------------------------------------------------------------------------

/**
 * Trascrittore finto: restituisce il testo che il vocale finto porta con sé (`encodeFakeVoice`). Audio non
 * riconosciuto = errore ("non ho capito"), così si prova anche il fallimento. Nessun processo, nessuna rete.
 */
export class FakeVoiceTranscriber implements VoiceTranscriber {
  readonly kind = 'fake';
  readonly calls: Array<{ bytes: number; mimeType: string; durationSeconds: number }> = [];
  private ready: boolean;
  private readonly delayMs: number;

  constructor(options: { available?: boolean; delayMs?: number } = {}) {
    this.ready = options.available ?? true;
    this.delayMs = options.delayMs ?? 0;
  }

  setAvailable(value: boolean): void {
    this.ready = value;
  }

  async available(): Promise<boolean> {
    return this.ready;
  }

  async transcribe(
    input: { audio: Uint8Array; mimeType: string; durationSeconds: number; language: 'it' },
    signal?: AbortSignal,
  ): Promise<{ text: string; language: string | null; durationMs: number }> {
    this.calls.push({
      bytes: input.audio.byteLength,
      mimeType: input.mimeType,
      durationSeconds: input.durationSeconds,
    });
    if (this.delayMs > 0) await new Promise((r) => setTimeout(r, this.delayMs));
    if (signal?.aborted) throw new Error('trascrizione interrotta');
    const text = decodeFakeVoice(input.audio);
    if (text === null) throw new Error('audio non riconosciuto dal trascrittore finto');
    return { text, language: 'it', durationMs: input.durationSeconds * 1000 };
  }
}

// ---------------------------------------------------------------------------
// MemoryVoiceAudioStore
// ---------------------------------------------------------------------------

const EXTENSIONS: Record<string, string> = {
  'audio/ogg': 'oga',
  'audio/opus': 'oga',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/webm': 'webm',
};

/** Estensione del file audio dal tipo MIME (solo caratteri ammessi dal percorso: `[a-z0-9]{2,5}`). */
export function voiceExtension(mimeType: string): string {
  return EXTENSIONS[mimeType.split(';')[0]?.trim().toLowerCase() ?? ''] ?? 'bin';
}

/** Percorso dell'audio di una proposta: `<workspace>/<proposta>.<estensione>` (il bucket è `telegram-voice`). */
export function voicePath(workspaceId: Id, proposalId: Id, mimeType: string): string {
  return `${workspaceId}/${proposalId}.${voiceExtension(mimeType)}`;
}

/** Audio in memoria (Fase 1): stessa forma dello Storage privato `telegram-voice`. */
export class MemoryVoiceAudioStore implements VoiceAudioStore {
  private readonly objects = new Map<string, Uint8Array>();

  async put(input: {
    workspaceId: Id;
    proposalId: Id;
    audio: Uint8Array;
    mimeType: string;
  }): Promise<{ path: string }> {
    const path = voicePath(input.workspaceId, input.proposalId, input.mimeType);
    this.objects.set(path, input.audio.slice());
    return { path };
  }

  async get(path: string): Promise<Uint8Array> {
    const bytes = this.objects.get(path);
    if (!bytes) throw new Error('audio non trovato (già cancellato?)');
    return bytes.slice();
  }

  async remove(path: string): Promise<void> {
    this.objects.delete(path);
  }

  has(path: string): boolean {
    return this.objects.has(path);
  }

  get size(): number {
    return this.objects.size;
  }
}
