import { describe, expect, it } from 'vitest';
import {
  BotApiTelegram,
  type FetchLike,
  TelegramApiError,
  TelegramConflictError,
  TelegramUnauthorizedError,
} from '../src/index.ts';

/** Il token qui è inventato (formato di BotFather, nessun bot vero): nessuna rete in questi test. */
const TOKEN = '123456789:AAFakeFakeFakeFakeFakeFakeFakeFake_x1';

interface Call {
  url: string;
  method: string;
  body: Record<string, unknown> | null;
}
type Reply = { status?: number; json?: unknown; headers?: Record<string, string>; chunks?: Uint8Array[] };

function fakeFetch(replies: Array<Reply | Error | ((c: Call) => Reply | Error)>): {
  fetch: FetchLike;
  calls: Call[];
} {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    const call: Call = {
      url,
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null,
    };
    calls.push(call);
    const next = replies.shift();
    if (!next) throw new Error('nessuna risposta preparata');
    const r = typeof next === 'function' ? next(call) : next;
    if (r instanceof Error) throw r;
    if (r.chunks) {
      const chunks = r.chunks;
      return new Response(
        new ReadableStream({
          start(c) {
            for (const x of chunks) c.enqueue(x);
            c.close();
          },
        }),
        { status: r.status ?? 200, headers: r.headers ?? {} },
      );
    }
    return new Response(JSON.stringify(r.json ?? {}), {
      status: r.status ?? 200,
      headers: { 'content-type': 'application/json', ...(r.headers ?? {}) },
    });
  };
  return { fetch, calls };
}
const ok = (result: unknown): Reply => ({ json: { ok: true, result } });
const err = (error_code: number, description: string, parameters?: object): Reply => ({
  status: error_code,
  json: { ok: false, error_code, description, ...(parameters ? { parameters } : {}) },
});
const make = (replies: Parameters<typeof fakeFetch>[0]) => {
  const f = fakeFetch(replies);
  return { api: new BotApiTelegram({ token: TOKEN, botUsername: 'ProvaBot', fetch: f.fetch }), ...f };
};
const caught = async (p: Promise<unknown>): Promise<TelegramApiError> => {
  try {
    await p;
  } catch (e) {
    return e as TelegramApiError;
  }
  throw new Error('doveva fallire');
};

describe('BotApiTelegram: metodi', () => {
  it('rifiuta un token che non ha il formato di BotFather, senza riportarlo', () => {
    expect(() => new BotApiTelegram({ token: 'segretissimo' })).toThrow(/formato/);
    try {
      new BotApiTelegram({ token: 'segretissimo' });
    } catch (e) {
      expect((e as Error).message).not.toContain('segretissimo');
    }
  });

  it('connect: getMe dà lo username; l’URL contiene il token ma solo in uscita', async () => {
    const { fetch, calls } = fakeFetch([ok({ id: 42, is_bot: true, username: 'HqLabBot' })]);
    const api = await BotApiTelegram.connect({ token: TOKEN, fetch });
    expect(api.botUsername).toBe('HqLabBot');
    expect(calls[0]).toMatchObject({ url: `https://api.telegram.org/bot${TOKEN}/getMe`, method: 'POST' });
  });

  it('sendMessage: testo semplice, anteprime spente, pulsanti e risposta', async () => {
    const { api, calls } = make([ok({ message_id: 77 })]);
    const r = await api.sendMessage({
      chatId: -1001,
      messageThreadId: 5,
      text: 'Ho capito',
      replyToMessageId: 9,
      buttons: [
        [
          { kind: 'callback', text: 'Vai', data: 'hq:abc' },
          { kind: 'url', text: 'Apri in Live', url: 'https://hq.example/live' },
        ],
      ],
    });
    expect(r).toEqual({ messageId: 77 });
    const b = calls[0]?.body as Record<string, unknown>;
    expect(b).toMatchObject({
      chat_id: -1001,
      message_thread_id: 5,
      text: 'Ho capito',
      link_preview_options: { is_disabled: true },
      reply_parameters: { message_id: 9, allow_sending_without_reply: true },
      reply_markup: {
        inline_keyboard: [
          [
            { text: 'Vai', callback_data: 'hq:abc' },
            { text: 'Apri in Live', url: 'https://hq.example/live' },
          ],
        ],
      },
    });
    expect(b).not.toHaveProperty('parse_mode');
  });

  it('sendMessage: senza pulsanti la risposta forzata usa force_reply; in privato niente thread', async () => {
    const { api, calls } = make([ok({ message_id: 1 })]);
    await api.sendMessage({ chatId: 5, text: 'Perché?', forceReply: true, replyToMessageId: 3 });
    expect(calls[0]?.body?.reply_markup).toEqual({
      force_reply: true,
      selective: true,
    });
    expect(calls[0]?.body).not.toHaveProperty('message_thread_id');
  });

  it('editMessageText: tastiera vuota toglie i pulsanti; "not modified" non è un errore', async () => {
    const { api, calls } = make([
      ok(true),
      err(
        400,
        'Bad Request: message is not modified: specified new message content and reply markup are exactly the same',
      ),
    ]);
    await api.editMessageText({ chatId: 5, messageId: 8, text: 'nuovo' });
    expect(calls[0]?.body).toMatchObject({
      chat_id: 5,
      message_id: 8,
      reply_markup: { inline_keyboard: [] },
    });
    await expect(api.editMessageText({ chatId: 5, messageId: 8, text: 'nuovo' })).resolves.toBeUndefined();
  });

  it('editMessageText: messaggio sparito = message_gone', async () => {
    const { api } = make([err(400, 'Bad Request: message to edit not found')]);
    expect((await caught(api.editMessageText({ chatId: 5, messageId: 8, text: 'x' }))).code).toBe(
      'message_gone',
    );
  });

  it('answerCallbackQuery: testo e avviso', async () => {
    const { api, calls } = make([ok(true), ok(true)]);
    await api.answerCallbackQuery({ callbackQueryId: 'cb1', text: 'Scaduto.', showAlert: true });
    await api.answerCallbackQuery({ callbackQueryId: 'cb2' });
    expect(calls[0]?.body).toEqual({ callback_query_id: 'cb1', text: 'Scaduto.', show_alert: true });
    expect(calls[1]?.body).toEqual({ callback_query_id: 'cb2' });
  });

  it('getFile: percorso valido; percorso strano rifiutato', async () => {
    const { api } = make([
      ok({ file_path: 'voice/file_12.oga', file_size: 4000 }),
      ok({ file_path: '../../etc/passwd' }),
      ok({ file_path: 'https://evil.example/x' }),
    ]);
    expect(await api.getFile('F1')).toEqual({ filePath: 'voice/file_12.oga', fileSize: 4000 });
    expect((await caught(api.getFile('F2'))).code).toBe('bad_request');
    expect((await caught(api.getFile('F3'))).code).toBe('bad_request');
  });

  it('getUpdates: offset, timeout e allowed_updates; deleteWebhook', async () => {
    const { api, calls } = make([ok([{ update_id: 5 }]), ok(true)]);
    const r = await api.getUpdates({
      offset: 5,
      timeoutSeconds: 25,
      allowedUpdates: ['message', 'callback_query', 'my_chat_member'],
    });
    expect(r).toEqual([{ update_id: 5 }]);
    expect(calls[0]?.url.endsWith('/getUpdates')).toBe(true);
    expect(calls[0]?.body).toMatchObject({
      offset: 5,
      timeout: 25,
      allowed_updates: ['message', 'callback_query', 'my_chat_member'],
    });
    await api.deleteWebhook();
    expect(calls[1]?.body).toEqual({ drop_pending_updates: false });
  });

  it('setWebhook: solo https, segreto ammesso, tipi di update e connessioni; getWebhookInfo senza l’indirizzo', async () => {
    const { api, calls } = make([
      ok(true),
      ok({ url: 'https://x.supabase.co/functions/v1/telegram-webhook', pending_update_count: 3 }),
      ok({ url: '' }),
    ]);
    await expect(api.setWebhook({ url: 'http://x.example/f', secretToken: 'abc' })).rejects.toMatchObject({
      code: 'bad_request',
    });
    await expect(
      api.setWebhook({ url: 'https://x.example/f', secretToken: 'con spazi' }),
    ).rejects.toMatchObject({
      code: 'bad_request',
    });
    expect(calls).toHaveLength(0);
    await api.setWebhook({ url: 'https://x.example/f', secretToken: 'Abc_123-x', dropPendingUpdates: true });
    expect(calls[0]?.body).toEqual({
      url: 'https://x.example/f',
      secret_token: 'Abc_123-x',
      allowed_updates: ['message', 'callback_query', 'my_chat_member'],
      drop_pending_updates: true,
      max_connections: 5,
    });
    const info = await api.getWebhookInfo();
    expect(info).toEqual({ active: true, pendingUpdates: 3, lastErrorMessage: null, lastErrorDate: null });
    expect(JSON.stringify(info)).not.toContain('supabase.co');
    expect((await api.getWebhookInfo()).active).toBe(false);
  });
});

describe('BotApiTelegram: errori', () => {
  it('429: rate_limited con retry_after', async () => {
    const { api } = make([err(429, 'Too Many Requests: retry after 7', { retry_after: 7 })]);
    const e = await caught(api.sendMessage({ chatId: 1, text: 'x' }));
    expect(e).toBeInstanceOf(TelegramApiError);
    expect(e.code).toBe('rate_limited');
    expect(e.retryAfterSeconds).toBe(7);
  });

  it('403 = forbidden, 400 = bad_request, 5xx = network, 401 = token non valido, 409 = conflitto', async () => {
    const { api } = make([
      err(403, 'Forbidden: bot was kicked from the supergroup chat'),
      err(400, 'Bad Request: chat not found'),
      err(502, 'Bad Gateway'),
      err(401, 'Unauthorized'),
      err(409, 'Conflict: terminated by other getUpdates request'),
      err(409, "Conflict: can't use getUpdates method while webhook is active"),
    ]);
    const send = () => api.sendMessage({ chatId: 1, text: 'x' });
    expect((await caught(send())).code).toBe('forbidden');
    expect((await caught(send())).code).toBe('bad_request');
    expect((await caught(send())).code).toBe('network');
    expect(await caught(send())).toBeInstanceOf(TelegramUnauthorizedError);
    const c1 = await caught(send());
    expect(c1).toBeInstanceOf(TelegramConflictError);
    expect((c1 as TelegramConflictError).webhook).toBe(false);
    expect(((await caught(send())) as TelegramConflictError).webhook).toBe(true);
  });

  it('errore di rete: network, e il messaggio di fetch (che contiene l’URL col token) viene ripulito', async () => {
    const { api } = make([
      new TypeError(`fetch failed: https://api.telegram.org/bot${TOKEN}/sendMessage ${TOKEN}`),
    ]);
    const e = await caught(api.sendMessage({ chatId: 1, text: 'x' }));
    expect(e.code).toBe('network');
    expect(e.message).not.toContain(TOKEN);
    expect(e.message).not.toContain('123456789');
    expect(e.message).not.toContain('api.telegram.org');
  });

  it('il token non finisce in nessun messaggio d’errore, nemmeno se la descrizione di Telegram lo riporta', async () => {
    const { api } = make([
      err(400, `Bad Request: boh ${TOKEN} e https://api.telegram.org/bot${TOKEN}/x`),
      err(500, `internal ${TOKEN}`),
      { status: 200, json: 'non json' },
    ]);
    for (let i = 0; i < 3; i++) {
      const e = await caught(api.sendMessage({ chatId: 1, text: 'x' }));
      expect(JSON.stringify({ m: e.message, n: e.name, s: String(e) })).not.toContain('AAFake');
      expect(e.message).not.toContain('123456789:');
    }
  });

  it('anche la sola parte segreta del token viene tolta dai messaggi (senza l’id davanti)', async () => {
    const secret = TOKEN.split(':')[1] as string;
    const { api } = make([err(400, `Bad Request: boh ${secret} fine`), new TypeError(`rotto ${secret}`)]);
    for (let i = 0; i < 2; i++) {
      const e = await caught(api.sendMessage({ chatId: 1, text: 'x' }));
      expect(e.message).not.toContain(secret);
      expect(e.message).not.toContain('AAFake');
    }
  });

  it('timeout: se Telegram non risponde la chiamata finisce con network', async () => {
    const hang: FetchLike = (_u, init) =>
      new Promise((_res, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))));
    const api = new BotApiTelegram({ token: TOKEN, fetch: hang, timeoutMs: 20 });
    const e = await caught(api.sendMessage({ chatId: 1, text: 'x' }));
    expect(e.code).toBe('network');
  });
});

describe('BotApiTelegram: scaricare i file', () => {
  const bytes = (n: number) => new Uint8Array(n).fill(7);

  it('scarica dal percorso di file con il token solo nell’URL', async () => {
    const { api, calls } = make([{ chunks: [bytes(10), bytes(5)] }]);
    const out = await api.downloadFile('voice/file_1.oga');
    expect(out.byteLength).toBe(15);
    expect(calls[0]).toMatchObject({
      url: `https://api.telegram.org/file/bot${TOKEN}/voice/file_1.oga`,
      method: 'GET',
    });
  });

  it('rifiuta oltre il limite: da Content-Length senza leggere, o a pezzi senza finire', async () => {
    let pulled = 0;
    const big: FetchLike = async () =>
      new Response(
        new ReadableStream({
          pull(c) {
            pulled += 1;
            c.enqueue(bytes(600));
            if (pulled > 100) c.close();
          },
        }),
        { status: 200 },
      );
    const a = new BotApiTelegram({ token: TOKEN, fetch: big });
    const e = await caught(a.downloadFile('voice/f.oga', { maxBytes: 1000 }));
    expect(e).toMatchObject({ code: 'bad_request' });
    expect(pulled).toBeLessThan(10);

    const { api } = make([{ chunks: [bytes(10)], headers: { 'content-length': '5000' } }]);
    expect((await caught(api.downloadFile('voice/f.oga', { maxBytes: 1000 }))).code).toBe('bad_request');
  });

  it('il limite di default è quello dei vocali (2 MB)', async () => {
    const { api } = make([{ chunks: [bytes(2_000_001)] }]);
    expect((await caught(api.downloadFile('voice/f.oga'))).code).toBe('bad_request');
  });

  it('segmenti fatti di soli punti rifiutati (anche in getFile)', async () => {
    const { api, calls } = make([ok({ file_path: 'voice/.../x.oga' }), ok({ file_path: 'voice/./x.oga' })]);
    for (const p of ['voice/.../x.oga', 'voice/./x.oga', 'a/../b', 'voice/....']) {
      expect((await caught(api.downloadFile(p))).code).toBe('bad_request');
    }
    expect(calls).toHaveLength(0);
    expect((await caught(api.getFile('a'))).code).toBe('bad_request');
    expect((await caught(api.getFile('b'))).code).toBe('bad_request');
  });

  it('un corpo senza stream che si interrompe a metà è un errore di rete, non un’eccezione grezza', async () => {
    const broken: FetchLike = async () => {
      const r = new Response('x', { status: 200 });
      Object.defineProperty(r, 'body', { value: null });
      Object.defineProperty(r, 'arrayBuffer', {
        value: async () => {
          throw new TypeError(`terminated ${TOKEN}`);
        },
      });
      return r;
    };
    const api = new BotApiTelegram({ token: TOKEN, fetch: broken });
    const e = await caught(api.downloadFile('voice/f.oga'));
    expect(e).toBeInstanceOf(TelegramApiError);
    expect(e.code).toBe('network');
    expect(e.message).not.toContain('AAFake');
  });

  it('percorsi strani rifiutati prima di toccare la rete; 404 = bad_request', async () => {
    const { api, calls } = make([{ status: 404, chunks: [] }]);
    expect((await caught(api.downloadFile('../x'))).code).toBe('bad_request');
    expect((await caught(api.downloadFile('https://evil.example/x'))).code).toBe('bad_request');
    expect(calls).toHaveLength(0);
    expect((await caught(api.downloadFile('voice/missing.oga'))).code).toBe('bad_request');
  });
});
