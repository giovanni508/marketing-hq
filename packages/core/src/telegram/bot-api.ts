import type { TelegramApi } from '../contracts/ports.ts';
import {
  TELEGRAM_ALLOWED_UPDATES,
  TELEGRAM_VOICE_MAX_BYTES,
  TelegramApiError,
  type TelegramApiErrorCode,
  type TelegramButton,
  type TelegramEditMessageText,
  type TelegramSendMessage,
} from '../contracts/telegram.ts';
import { redactSecrets } from './render.ts';

/**
 * Bot API vera di Telegram (HTTPS, `fetch`). Senza `node:*`: gira nel server di Next (prove locali con un bot vero) e
 * nella Edge Function (Deno). Il token arriva SOLO dal chiamante (variabile d'ambiente o segreto della Edge Function):
 * l'URL lo contiene, quindi nessun messaggio d'errore riporta mai un URL né il token (`safeMessage`).
 *
 * Regole della porta: niente `parse_mode` (testo semplice), anteprime dei link spente.
 */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Più processi stanno ricevendo gli update (altro `getUpdates`) o c'è un webhook attivo: HTTP 409. */
export class TelegramConflictError extends TelegramApiError {
  /** True se la causa è un webhook attivo (si risolve con `deleteWebhook`), false se è un altro `getUpdates`. */
  readonly webhook: boolean;
  constructor(message: string, webhook = false) {
    super('bad_request', message);
    this.name = 'TelegramConflictError';
    this.webhook = webhook;
  }
}

/** Il token non è valido o è stato revocato (HTTP 401): inutile riprovare finché non lo si cambia. */
export class TelegramUnauthorizedError extends TelegramApiError {
  constructor() {
    super(
      'bad_request',
      'Telegram non accetta il token del bot (401): controlla TELEGRAM_BOT_TOKEN o rigeneralo.',
    );
    this.name = 'TelegramUnauthorizedError';
  }
}

export interface BotApiOptions {
  token: string;
  /** Nome del bot senza `@`; se manca si ricava con `BotApiTelegram.connect()` (`getMe`). */
  botUsername?: string;
  fetch?: FetchLike;
  /** Per i test o un server locale della Bot API (default `https://api.telegram.org`). */
  baseUrl?: string;
  /** Tempo massimo di una chiamata normale (default 20 s). */
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 20_000;
/** Percorsi di file ammessi: segmenti semplici (`voice/file_12.oga`), niente `..`, niente URL. */
const SAFE_FILE_PATH = /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_.-]+)*$/;
/** Percorso ammesso: formato semplice e nessun segmento fatto di soli punti (`.`, `..`, `...`). */
const isSafePath = (p: string): boolean =>
  SAFE_FILE_PATH.test(p) && !p.split('/').some((s) => /^\.+$/.test(s));

interface TelegramEnvelope {
  ok?: boolean;
  result?: unknown;
  error_code?: number;
  description?: string;
  parameters?: { retry_after?: number; migrate_to_chat_id?: number };
}

export class BotApiTelegram implements TelegramApi {
  readonly kind = 'bot-api';
  botUsername: string;
  private readonly token: string;
  private readonly doFetch: FetchLike;
  private readonly base: string;
  private readonly timeoutMs: number;

  constructor(options: BotApiOptions) {
    if (!/^\d{3,}:[A-Za-z0-9_-]{20,}$/.test(options.token))
      throw new Error('TELEGRAM_BOT_TOKEN non ha il formato di un token di BotFather');
    this.token = options.token;
    this.botUsername = options.botUsername ?? '';
    this.doFetch = options.fetch ?? ((input, init) => fetch(input, init));
    this.base = (options.baseUrl ?? 'https://api.telegram.org').replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  /** Crea il client e ne legge lo username da `getMe` (serve a riconoscere `/ordine@bot` e a comporre i link). */
  static async connect(options: BotApiOptions): Promise<BotApiTelegram> {
    const api = new BotApiTelegram(options);
    const me = await api.getMe();
    api.botUsername = me.username;
    return api;
  }

  // --- messaggi di errore senza segreti ----------------------------------------

  /** Toglie dal testo il token (anche da solo) e gli URL della Bot API. */
  private safeMessage(text: string): string {
    // il token intero e anche la sola parte segreta (dopo i due punti), che da sola basta a usarlo se si indovina l'id
    let out = text.split(this.token).join('[token]');
    const secret = this.token.split(':')[1];
    if (secret) out = out.split(secret).join('[token]');
    return redactSecrets(out);
  }

  private fail(code: TelegramApiErrorCode, text: string, retryAfter: number | null = null): TelegramApiError {
    return new TelegramApiError(code, this.safeMessage(text), retryAfter);
  }

  // --- trasporto ----------------------------------------------------------------

  /** Tempo massimo + eventuale annullamento esterno, in un solo segnale. */
  private signalFor(timeoutMs: number, external?: AbortSignal): { signal: AbortSignal; done(): void } {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    const onAbort = () => ctl.abort();
    if (external?.aborted) ctl.abort();
    else external?.addEventListener('abort', onAbort, { once: true });
    return {
      signal: ctl.signal,
      done() {
        clearTimeout(timer);
        external?.removeEventListener('abort', onAbort);
      },
    };
  }

  private async request(
    url: string,
    init: RequestInit,
    timeoutMs: number,
    external?: AbortSignal,
  ): Promise<Response> {
    const t = this.signalFor(timeoutMs, external);
    try {
      return await this.doFetch(url, { ...init, signal: t.signal });
    } catch (e) {
      if (external?.aborted) throw this.fail('network', 'richiesta interrotta');
      if (t.signal.aborted) throw this.fail('network', 'Telegram non risponde in tempo');
      // il messaggio di `fetch` può contenere l'URL (e quindi il token): passa dal filtro
      throw this.fail('network', `Telegram non raggiungibile: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      t.done();
    }
  }

  /** Errore tipizzato a partire dalla risposta della Bot API. */
  private errorOf(status: number, body: TelegramEnvelope | null): TelegramApiError {
    const code = body?.error_code ?? status;
    const description = (body?.description ?? `errore ${status}`).trim();
    const lower = description.toLowerCase();
    if (code === 401) return new TelegramUnauthorizedError();
    if (code === 409)
      return lower.includes('webhook')
        ? new TelegramConflictError(
            'Il bot ha un webhook attivo: Telegram non lo lascia ricevere con il long polling.',
            true,
          )
        : new TelegramConflictError(
            'Un altro processo sta già ricevendo gli aggiornamenti di questo bot (long polling).',
          );
    if (code === 429)
      return this.fail(
        'rate_limited',
        'Telegram chiede di rallentare (429)',
        Math.max(1, Math.ceil(body?.parameters?.retry_after ?? 5)),
      );
    if (code === 403) return this.fail('forbidden', `Telegram rifiuta l'invio (403): ${description}`);
    if (code === 400) {
      if (lower.includes('message is not modified'))
        return this.fail('not_modified', 'messaggio non modificato');
      if (
        lower.includes('message to edit not found') ||
        lower.includes("message can't be edited") ||
        lower.includes('message to delete not found') ||
        lower.includes('message_id_invalid')
      )
        return this.fail('message_gone', 'messaggio da modificare non trovato');
      return this.fail('bad_request', `Richiesta rifiutata da Telegram (400): ${description}`);
    }
    if (code >= 500 || status >= 500) return this.fail('network', `Telegram non funziona ora (${code})`);
    return this.fail('bad_request', `Telegram ha risposto ${code}: ${description}`);
  }

  private async call<T>(
    method: string,
    params: Record<string, unknown>,
    options: { timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<T> {
    const res = await this.request(
      `${this.base}/bot${this.token}/${method}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(params),
      },
      options.timeoutMs ?? this.timeoutMs,
      options.signal,
    );
    let body: TelegramEnvelope | null = null;
    try {
      body = (await res.json()) as TelegramEnvelope;
    } catch {
      body = null;
    }
    if (!res.ok || !body || body.ok !== true) throw this.errorOf(res.status, body);
    return body.result as T;
  }

  // --- porta TelegramApi -----------------------------------------------------------

  async getMe(): Promise<{ id: number; username: string }> {
    const me = await this.call<{ id?: number; username?: string; is_bot?: boolean }>('getMe', {});
    if (typeof me?.id !== 'number' || !me.username || me.is_bot === false)
      throw this.fail('bad_request', 'getMe non ha restituito un bot');
    return { id: me.id, username: me.username };
  }

  async sendMessage(input: TelegramSendMessage): Promise<{ messageId: number }> {
    const buttons = input.buttons ?? [];
    const params: Record<string, unknown> = {
      chat_id: input.chatId,
      text: input.text,
      link_preview_options: { is_disabled: true },
    };
    if (input.messageThreadId) params.message_thread_id = input.messageThreadId;
    if (input.replyToMessageId)
      params.reply_parameters = { message_id: input.replyToMessageId, allow_sending_without_reply: true };
    // Telegram accetta un solo `reply_markup`: con i pulsanti vincono loro (la risposta forzata resta un invito a parole)
    if (buttons.length) params.reply_markup = { inline_keyboard: keyboardOf(buttons) };
    else if (input.forceReply)
      params.reply_markup = { force_reply: true, ...(input.replyToMessageId ? { selective: true } : {}) };
    const r = await this.call<{ message_id?: number }>('sendMessage', params);
    if (typeof r?.message_id !== 'number') throw this.fail('bad_request', 'sendMessage senza message_id');
    return { messageId: r.message_id };
  }

  async editMessageText(input: TelegramEditMessageText): Promise<void> {
    try {
      await this.call('editMessageText', {
        chat_id: input.chatId,
        message_id: input.messageId,
        text: input.text,
        link_preview_options: { is_disabled: true },
        // tastiera vuota = toglie i pulsanti
        reply_markup: { inline_keyboard: keyboardOf(input.buttons ?? []) },
      });
    } catch (e) {
      if (e instanceof TelegramApiError && e.code === 'not_modified') return;
      throw e;
    }
  }

  async answerCallbackQuery(input: {
    callbackQueryId: string;
    text?: string | null;
    showAlert?: boolean;
  }): Promise<void> {
    await this.call('answerCallbackQuery', {
      callback_query_id: input.callbackQueryId,
      ...(input.text ? { text: input.text.slice(0, 200) } : {}),
      ...(input.showAlert ? { show_alert: true } : {}),
    });
  }

  async getFile(fileId: string): Promise<{ filePath: string; fileSize: number | null }> {
    const f = await this.call<{ file_path?: string; file_size?: number }>('getFile', { file_id: fileId });
    if (!f?.file_path || !isSafePath(f.file_path))
      throw this.fail('bad_request', 'Telegram non ha dato un percorso di file valido');
    return { filePath: f.file_path, fileSize: typeof f.file_size === 'number' ? f.file_size : null };
  }

  async downloadFile(
    filePath: string,
    options: { maxBytes?: number; signal?: AbortSignal } = {},
  ): Promise<Uint8Array> {
    const max = options.maxBytes ?? TELEGRAM_VOICE_MAX_BYTES;
    if (!isSafePath(filePath)) throw this.fail('bad_request', 'percorso del file non valido');
    const res = await this.request(
      `${this.base}/file/bot${this.token}/${filePath}`,
      { method: 'GET' },
      Math.max(this.timeoutMs, 60_000),
      options.signal,
    );
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw this.errorOf(res.status, null);
    }
    const declared = Number(res.headers.get('content-length') ?? '');
    if (Number.isFinite(declared) && declared > max) {
      await res.body?.cancel().catch(() => undefined);
      throw this.fail('bad_request', 'file troppo grande');
    }
    if (!res.body) {
      let all: Uint8Array;
      try {
        all = new Uint8Array(await res.arrayBuffer());
      } catch (e) {
        throw this.fail('network', `scaricamento interrotto: ${e instanceof Error ? e.message : String(e)}`);
      }
      if (all.byteLength > max) throw this.fail('bad_request', 'file troppo grande');
      return all;
    }
    // lettura a pezzi: oltre il limite si smette senza scaricare il resto
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > max) {
          await reader.cancel().catch(() => undefined);
          throw this.fail('bad_request', 'file troppo grande');
        }
        chunks.push(value);
      }
    } catch (e) {
      if (e instanceof TelegramApiError) throw e;
      throw this.fail('network', `scaricamento interrotto: ${e instanceof Error ? e.message : String(e)}`);
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.byteLength;
    }
    return out;
  }

  // --- ricezione (long polling) -------------------------------------------------------

  /** Aggiornamenti grezzi (JSON di Telegram): li valida `TelegramBot.handleUpdate`. */
  async getUpdates(input: {
    offset?: number;
    timeoutSeconds?: number;
    limit?: number;
    allowedUpdates?: readonly string[];
    signal?: AbortSignal;
  }): Promise<unknown[]> {
    const timeout = Math.max(0, Math.min(50, Math.floor(input.timeoutSeconds ?? 0)));
    const r = await this.call<unknown[]>(
      'getUpdates',
      {
        ...(input.offset !== undefined ? { offset: input.offset } : {}),
        timeout,
        limit: input.limit ?? 50,
        ...(input.allowedUpdates ? { allowed_updates: input.allowedUpdates } : {}),
      },
      { timeoutMs: (timeout + 15) * 1000, ...(input.signal ? { signal: input.signal } : {}) },
    );
    return Array.isArray(r) ? r : [];
  }

  async deleteWebhook(options: { dropPendingUpdates?: boolean } = {}): Promise<void> {
    await this.call('deleteWebhook', { drop_pending_updates: options.dropPendingUpdates === true });
  }

  /** Registra il webhook di produzione (Edge Function). Il segreto arriva a ogni richiesta nell'header. */
  async setWebhook(input: {
    url: string;
    secretToken: string;
    allowedUpdates?: readonly string[];
    dropPendingUpdates?: boolean;
    maxConnections?: number;
  }): Promise<void> {
    if (!/^https:\/\//.test(input.url))
      throw this.fail('bad_request', 'il webhook deve essere un indirizzo https');
    if (!/^[A-Za-z0-9_-]{1,256}$/.test(input.secretToken))
      throw this.fail('bad_request', 'il segreto del webhook ammette 1-256 caratteri A-Z a-z 0-9 _ -');
    await this.call('setWebhook', {
      url: input.url,
      secret_token: input.secretToken,
      allowed_updates: input.allowedUpdates ?? TELEGRAM_ALLOWED_UPDATES,
      drop_pending_updates: input.dropPendingUpdates === true,
      max_connections: input.maxConnections ?? 5,
    });
  }

  /** Stato del webhook (senza l'indirizzo completo: potrebbe contenere dati del progetto). */
  async getWebhookInfo(): Promise<{
    active: boolean;
    pendingUpdates: number;
    lastErrorMessage: string | null;
    lastErrorDate: number | null;
  }> {
    const r = await this.call<{
      url?: string;
      pending_update_count?: number;
      last_error_message?: string;
      last_error_date?: number;
    }>('getWebhookInfo', {});
    return {
      active: Boolean(r?.url),
      pendingUpdates: r?.pending_update_count ?? 0,
      lastErrorMessage: r?.last_error_message ? this.safeMessage(r.last_error_message) : null,
      lastErrorDate: r?.last_error_date ?? null,
    };
  }
}

function keyboardOf(
  rows: TelegramButton[][],
): Array<Array<{ text: string; callback_data?: string; url?: string }>> {
  return rows.map((row) =>
    row.map((b) =>
      b.kind === 'callback' ? { text: b.text, callback_data: b.data } : { text: b.text, url: b.url },
    ),
  );
}
