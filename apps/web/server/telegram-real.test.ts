// biome-ignore-all lint/style/noNonNullAssertion: test: i dati di prova ci sono per costruzione, un errore qui deve far fallire il test
import { DEMO_USER_IDS, PILOT_CLIENT_ID, type VoiceTranscriber, WORKSPACE_IDS } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DataError, type TelegramPhoneSnapshot } from '../src/data/types.ts';
import { appUrlFromEnv, createRuntime, pickTranscriber, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';

/**
 * Il bot Telegram VERO (long polling) con un `fetch` finto che parla come la Bot API: update con la forma di quelli
 * veri (campi in più, `entities`, `chat_instance`…) in ingresso, chiamate `sendMessage`/`editMessageText` in uscita.
 * Nessuna rete, nessun token vero (quello qui sotto è inventato).
 */
const TOKEN = '777000111:AAFakeTokenForTestsOnly_0123456789abcdef';
const BOT_ID = 777000111;
const WS = WORKSPACE_IDS.salesProcess;
const U = DEMO_USER_IDS;
const GIOVANNI_TG = 6_001_234_567;
const GROUP = -1_001_234_567_890;

interface ApiCall {
  method: string;
  body: Record<string, unknown>;
  url: string;
  /** `message_id` che Telegram ha dato al messaggio (solo `sendMessage`). */
  messageId?: number;
}

/** Telegram finto: coda di update con la semantica di `offset`, risposte alle altre chiamate, file scaricabili. */
class FakeTelegram {
  readonly calls: ApiCall[] = [];
  readonly downloads: string[] = [];
  private pending: Array<{ update_id: number }> = [];
  private seq = 1000;
  private readonly messageSeq = new Map<number, number>();
  readonly files = new Map<string, Uint8Array>();

  push(update: Record<string, unknown>): number {
    const update_id = ++this.seq;
    this.pending.push({ update_id, ...update });
    return update_id;
  }
  of(method: string): ApiCall[] {
    return this.calls.filter((c) => c.method === method);
  }

  fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    const fileMatch = /^https:\/\/api\.telegram\.org\/file\/bot([^/]+)\/(.+)$/.exec(url);
    if (fileMatch) {
      if (fileMatch[1] !== TOKEN)
        return json(401, { ok: false, error_code: 401, description: 'Unauthorized' });
      this.downloads.push(fileMatch[2]!);
      const bytes = this.files.get(fileMatch[2]!);
      return bytes ? new Response(bytes, { status: 200 }) : new Response('', { status: 404 });
    }
    const m = /^https:\/\/api\.telegram\.org\/bot([^/]+)\/(\w+)$/.exec(url);
    if (!m) throw new Error(`URL inatteso: ${url.replace(TOKEN, '[token]')}`);
    if (m[1] !== TOKEN) return json(401, { ok: false, error_code: 401, description: 'Unauthorized' });
    const method = m[2]!;
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    const record: ApiCall = { method, body, url };
    this.calls.push(record);
    switch (method) {
      case 'getMe':
        return ok({ id: BOT_ID, is_bot: true, first_name: 'HQ Lab', username: 'HqLabVeroBot' });
      case 'getUpdates': {
        const offset = Number(body.offset ?? 0);
        // Telegram conferma (e dimentica) gli update sotto l'offset
        this.pending = this.pending.filter((u) => u.update_id >= offset);
        if (this.pending.length) return ok(this.pending.slice(0, Number(body.limit ?? 100)));
        await new Promise<void>((resolve, reject) => {
          const t = setTimeout(resolve, 30);
          init?.signal?.addEventListener('abort', () => {
            clearTimeout(t);
            reject(new DOMException('aborted', 'AbortError'));
          });
        });
        return ok([]);
      }
      case 'sendMessage': {
        const chat = Number(body.chat_id);
        const id = (this.messageSeq.get(chat) ?? 100) + 1;
        this.messageSeq.set(chat, id);
        record.messageId = id;
        return ok({ message_id: id, chat: { id: chat }, date: 1, text: body.text });
      }
      case 'editMessageText':
      case 'answerCallbackQuery':
        return ok(true);
      case 'getFile': {
        const id = String(body.file_id);
        return this.files.has(`voice/${id}.oga`)
          ? ok({ file_id: id, file_unique_id: `u${id}`, file_size: 20, file_path: `voice/${id}.oga` })
          : json(400, { ok: false, error_code: 400, description: 'Bad Request: invalid file_id' });
      }
      default:
        return json(404, { ok: false, error_code: 404, description: 'Not Found' });
    }
  };
}
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (result: unknown) => json(200, { ok: true, result });

const giovanni = { id: GIOVANNI_TG, is_bot: false, first_name: 'Giovanni', language_code: 'it' };
const privateChat = { id: GIOVANNI_TG, first_name: 'Giovanni', type: 'private' };
const groupChat = { id: GROUP, title: 'Palestra Demo · HQ', type: 'supergroup' };
const command = (text: string) => [{ offset: 0, length: text.split(' ')[0]!.length, type: 'bot_command' }];
let messageNo = 0;
const say = (chat: object, text: string) => ({
  message: {
    message_id: ++messageNo,
    from: giovanni,
    chat,
    date: 1_766_000_000,
    text,
    ...(text.startsWith('/') ? { entities: command(text) } : {}),
  },
});
const voice = (chat: object, fileId: string) => ({
  message: {
    message_id: ++messageNo,
    from: giovanni,
    chat,
    date: 1_766_000_000,
    voice: {
      duration: 5,
      mime_type: 'audio/ogg',
      file_id: fileId,
      file_unique_id: `u${fileId}`,
      file_size: 20,
    },
  },
});

let rt: Runtime;
let tg: FakeTelegram;
const logs: string[] = [];
const as = (id: string) => new BackendService(rt, id);
const call = <T>(s: BackendService, m: string, ...a: unknown[]) => s.call(m, a) as Promise<T>;

/** Il ritmo per chat (1 s tra invii) lo fa rispettare il DB: nei test si sposta indietro l'orologio dei messaggi. */
async function flush(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await rt.root.db.pg.query(
      `update public.telegram_outbox set sent_at = sent_at - interval '10 seconds' where sent_at is not null`,
    );
    await rt.root.db.pg.query(
      `update public.telegram_outbox set not_before = now() - interval '1 second' where status = 'queued' and not_before > now() and error is null`,
    );
    await rt.telegram.drain();
  }
}
async function until<T>(fn: () => T | null | false | undefined, what: string, ms = 10_000): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    await flush();
    const v = fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`non è successo in tempo: ${what}`);
    await new Promise((r) => setTimeout(r, 40));
  }
}
const sentTo = (chat: number, startsWith: string) =>
  tg.of('sendMessage').find((c) => c.body.chat_id === chat && String(c.body.text).startsWith(startsWith));
const buttonsOf = (c: ApiCall): Array<{ text: string; callback_data?: string; url?: string }> =>
  (
    (c.body.reply_markup as { inline_keyboard?: Array<Array<{ text: string }>> } | undefined)
      ?.inline_keyboard ?? []
  ).flat() as Array<{ text: string; callback_data?: string; url?: string }>;

const STUB_TRANSCRIBER: VoiceTranscriber = {
  kind: 'fake',
  available: async () => true,
  transcribe: async () => ({ text: 'prepara gli annunci di Natale', language: 'it', durationMs: 5 }),
};

beforeAll(async () => {
  vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(' ')));
  tg = new FakeTelegram();
  tg.files.set('voice/AwACvoce1.oga', new Uint8Array(20).fill(5));
  rt = await createRuntime({
    dataDir: null,
    driveDir: null,
    stateFile: null,
    llmDelayMs: 0,
    pollMs: 30,
    transcriber: STUB_TRANSCRIBER,
    telegram: {
      drainMs: false,
      sweepMs: false,
      real: { token: TOKEN, fetch: tg.fetch, pollTimeoutSeconds: 1, backoff: { baseMs: 20, maxMs: 50 } },
    },
  });
  await call(as(U.giovanni), 'setClientAgent', WS, PILOT_CLIENT_ID, 'nick-fury', true);
}, 60_000);
afterAll(async () => {
  await rt.close();
  vi.restoreAllMocks();
});

describe('bot vero con il long polling (fetch finto)', () => {
  it('getMe all’avvio: lo username vero sostituisce quello finto, anche nei link di Team', async () => {
    await until(() => rt.telegram.real?.status().state === 'active', 'bot collegato');
    expect(rt.telegram.botUsername).toBe('HqLabVeroBot');
    expect(tg.of('getMe')).toHaveLength(1);
    const capo = as(U.giovanni);
    expect(await call<{ botUsername: string }>(capo, 'getMyTelegramLink', WS)).toMatchObject({
      botUsername: 'HqLabVeroBot',
    });
    const code = await call<{ code: string; deepLink: string; command: string }>(
      capo,
      'createTelegramUserCode',
      WS,
    );
    expect(code.deepLink).toBe(`https://t.me/HqLabVeroBot?start=${code.code}`);
    // /start <codice> arriva come lo manda Telegram
    tg.push(say(privateChat, code.command));
    const hello = await until(() => sentTo(GIOVANNI_TG, 'Fatto, Giovanni'), 'conferma del collegamento');
    expect(hello.body).toMatchObject({ link_preview_options: { is_disabled: true } });
    expect(hello.body).not.toHaveProperty('parse_mode');
    expect(await call<{ linked: boolean }>(capo, 'getMyTelegramLink', WS)).toMatchObject({ linked: true });
  });

  it('/collega <codice> nel gruppo lega il cliente; /ordine propone, Vai (callback_query) lancia Zeno come lui', async () => {
    const capo = as(U.giovanni);
    const g = await call<{ command: string }>(capo, 'createTelegramGroupCode', WS, PILOT_CLIENT_ID);
    tg.push(say(groupChat, g.command));
    await until(() => sentTo(GROUP, 'Questo gruppo ora è di '), 'gruppo collegato');

    tg.push(say(groupChat, '/ordine@HqLabVeroBot prepara gli annunci di Natale'));
    const proposal = await until(() => sentTo(GROUP, 'Ho capito'), 'proposta');
    expect(proposal.body.text).toMatch(/^Ho capito: «prepara gli annunci di Natale»\. Lo passo a Zeno per /);
    const vai = buttonsOf(proposal).find((b) => b.text === 'Vai')!;
    expect(vai.callback_data).toMatch(/^hq:[0-9a-f]{32}$/);

    // il tocco di Vai, con la forma vera di una callback_query
    tg.push({
      callback_query: {
        id: '4382001920384756',
        from: giovanni,
        message: {
          message_id: proposal.messageId,
          from: { id: BOT_ID, is_bot: true, first_name: 'HQ Lab', username: 'HqLabVeroBot' },
          chat: groupChat,
          date: 1_766_000_000,
          text: String(proposal.body.text),
        },
        chat_instance: '-8712345678901234',
        data: vai.callback_data,
      },
    });
    await until(() => tg.of('answerCallbackQuery').length > 0, 'risposta al tocco');
    expect(tg.of('answerCallbackQuery')[0]!.body.callback_query_id).toBe('4382001920384756');
    const started = await until(
      () =>
        tg
          .of('editMessageText')
          .find((c) => c.body.chat_id === GROUP && String(c.body.text).startsWith('Partito')),
      'messaggio "Partito" modificato',
    );
    expect(started.body).toMatchObject({
      message_id: proposal.messageId,
      reply_markup: { inline_keyboard: [] },
    });
    const jobs = await rt.root.db.pg.query<{ created_by: string; payload: { instructions: string } }>(
      `select created_by, payload from public.job_queue where dedupe_key like 'telegram:order:%'`,
    );
    expect(jobs.rows).toHaveLength(1);
    expect(jobs.rows[0]).toMatchObject({
      created_by: U.giovanni,
      payload: expect.objectContaining({ instructions: 'prepara gli annunci di Natale' }),
    });
  });

  it('un vocale vero: getFile, download dal file/bot…, trascrizione, proposta da confermare', async () => {
    tg.push(voice(groupChat, 'AwACvoce1'));
    await until(
      () => tg.of('sendMessage').filter((c) => String(c.body.text).startsWith('Ho capito')).length >= 2,
      'proposta dal vocale',
    );
    expect(tg.of('getFile')[0]!.body).toEqual({ file_id: 'AwACvoce1' });
    expect(tg.downloads).toEqual(['voice/AwACvoce1.oga']);
    const second = tg.of('sendMessage').filter((c) => String(c.body.text).startsWith('Ho capito'))[1]!;
    expect(second.body.text).toMatch(/«prepara gli annunci di Natale»/);
    expect(rt.telegram.audio.size).toBe(0);
  });

  it('l’offset avanza, si salva nel DB e Telegram non rimanda gli update già lavorati', async () => {
    const polls = tg.of('getUpdates');
    const offsets = polls.map((p) => p.body.offset).filter((o): o is number => typeof o === 'number');
    expect(offsets.length).toBeGreaterThan(2);
    expect([...offsets].sort((a, b) => a - b)).toEqual(offsets);
    expect(polls[0]!.body).toMatchObject({
      timeout: 1,
      allowed_updates: ['message', 'callback_query', 'my_chat_member'],
    });
    const saved = await rt.root.db.pg.query<{ value: string }>(
      `select value from hq_sim.state where key = 'telegram_offset:${BOT_ID}'`,
    );
    expect(Number(saved.rows[0]!.value)).toBeGreaterThanOrEqual(Math.max(...offsets) - 1);
  });

  it('il telefono simulato non c’è: la pagina dice di usare Telegram, i comandi finti sono rifiutati', async () => {
    const capo = as(U.giovanni);
    const snap = await call<TelegramPhoneSnapshot>(capo, 'getTelegramPhone', WS, null);
    expect(snap.realBot).toMatchObject({ state: 'active', botUsername: 'HqLabVeroBot', problem: null });
    expect(snap.chats).toEqual([]);
    const e = await call(capo, 'simulateTelegramSend', WS, { chatId: 1, text: 'x' }, null).catch((x) => x);
    expect(e).toBeInstanceOf(DataError);
    expect((e as DataError).code).toBe('blocked');
  });

  it('il token non compare in nessun log, risposta RPC o riga del DB', async () => {
    const capo = as(U.giovanni);
    const seen = JSON.stringify([
      logs,
      await call(capo, 'getTelegramPhone', WS, null),
      await call(capo, 'getMyTelegramLink', WS),
      await call(capo, 'listTelegramGroups', WS, null),
    ]);
    expect(seen).not.toContain('AAFakeToken');
    expect(seen).not.toContain(String(BOT_ID));
    for (const table of ['telegram_outbox', 'telegram_actions', 'telegram_groups', 'hq_sim.state']) {
      const t = table.includes('.') ? table : `public.${table}`;
      const rows = await rt.root.db.pg.query(`select * from ${t}`);
      expect(JSON.stringify(rows.rows)).not.toContain('AAFakeToken');
    }
  });
});

describe('trascrittore con il bot vero', () => {
  const noWarn = () => undefined;
  it('il default è off (mai il finto); fake è rifiutato; whisper senza programma o modello è off', () => {
    expect(pickTranscriber(undefined, true, {}, noWarn)).toBeNull();
    expect(pickTranscriber(undefined, false, {}, noWarn)?.kind).toBe('fake');
    expect(pickTranscriber(undefined, true, { HQ_TRANSCRIBER: 'fake' }, noWarn)).toBeNull();
    expect(pickTranscriber(undefined, true, { HQ_TRANSCRIBER: 'off' }, noWarn)).toBeNull();
    const warnings: string[] = [];
    expect(
      pickTranscriber(undefined, true, { HQ_TRANSCRIBER: 'whisper' }, (l) => warnings.push(l)),
    ).toBeNull();
    expect(warnings[0]).toMatch(/HQ_WHISPER_BIN/);
    const w = pickTranscriber(
      undefined,
      true,
      { HQ_TRANSCRIBER: 'whisper', HQ_WHISPER_BIN: '/x/whisper-cli', HQ_WHISPER_MODEL: '/x/ggml-small.bin' },
      noWarn,
    );
    expect(w?.kind).toBe('whisper-cpp');
  });
});

describe('bot vero con problemi di configurazione', () => {
  it('senza token il runtime parte, il bot non è attivo e la pagina dice perché', async () => {
    const r = await createRuntime({
      dataDir: null,
      driveDir: null,
      stateFile: null,
      workers: false,
      telegram: { drainMs: false, sweepMs: false, real: { token: null } },
    });
    try {
      const snap = await call<TelegramPhoneSnapshot>(
        new BackendService(r, U.giovanni),
        'getTelegramPhone',
        WS,
        null,
      );
      expect(snap.realBot).toMatchObject({ state: 'problem' });
      expect(snap.realBot?.problem).toMatch(/TELEGRAM_BOT_TOKEN/);
      const e = await call(new BackendService(r, U.giovanni), 'createTelegramUserCode', WS).catch((x) => x);
      expect((e as DataError).message).toMatch(/TELEGRAM_BOT_TOKEN/);
    } finally {
      await r.close();
    }
  }, 30_000);

  it('token rifiutato da Telegram (401): problema chiaro, senza ritentare e senza il token', async () => {
    const tg2 = new FakeTelegram();
    const bad = '888000222:AAOtherFakeTokenForTestsOnly_0123456789ab';
    const r = await createRuntime({
      dataDir: null,
      driveDir: null,
      stateFile: null,
      workers: false,
      telegram: { drainMs: false, sweepMs: false, real: { token: bad, fetch: tg2.fetch } },
    });
    try {
      for (let i = 0; i < 100 && r.telegram.real?.status().state === 'connecting'; i++)
        await new Promise((x) => setTimeout(x, 20));
      const st = r.telegram.real!.status();
      expect(st.state).toBe('problem');
      expect(st.problem).toMatch(/401/);
      expect(JSON.stringify(st)).not.toContain('AAOther');
    } finally {
      await r.close();
    }
  }, 30_000);
});

describe('revisione di feat/telegram-vero', () => {
  const quiet = { dataDir: null, driveDir: null, stateFile: null, workers: false } as const;

  it('HQ_APP_URL vuoto (come in .env.example copiato) vale il default', () => {
    expect(appUrlFromEnv({ HQ_APP_URL: '' })).toBe('http://localhost:3100');
    expect(appUrlFromEnv({ HQ_APP_URL: '   ' })).toBe('http://localhost:3100');
    expect(appUrlFromEnv({})).toBe('http://localhost:3100');
    expect(appUrlFromEnv({ HQ_APP_URL: 'https://hq.example.test' })).toBe('https://hq.example.test');
  });

  it('bot non attivo: nessun codice di collegamento creato (né di persona né di gruppo), e la pulizia del DB gira lo stesso', async () => {
    const r = await createRuntime({
      ...quiet,
      telegram: { drainMs: false, sweepMs: false, real: { token: null } },
    });
    try {
      const capo = new BackendService(r, U.giovanni);
      for (const e of [
        await call(capo, 'createTelegramUserCode', WS).catch((x) => x),
        await call(capo, 'createTelegramGroupCode', WS, PILOT_CLIENT_ID).catch((x) => x),
      ]) {
        expect(e).toBeInstanceOf(DataError);
        expect((e as DataError).message).toMatch(/TELEGRAM_BOT_TOKEN/);
      }
      const n = await r.root.db.pg.query<{ n: number }>(
        'select count(*)::int as n from public.telegram_link_codes',
      );
      expect(n.rows[0]!.n).toBe(0);
      // il bot in errore non ferma `sweep`: un contatto vecchio viene tolto
      await r.root.db.pg.query(
        "insert into private.telegram_contacts (telegram_user_id, last_hint_at) values (42, now() - interval '3 days')",
      );
      await r.telegram.sweep();
      const c = await r.root.db.pg.query<{ n: number }>(
        'select count(*)::int as n from private.telegram_contacts',
      );
      expect(c.rows[0]!.n).toBe(0);
    } finally {
      await r.close();
    }
  }, 30_000);

  it('getMe respinto senza possibilità di riprovare (400): niente "riprovo" nel log; con la rete giù, sì', async () => {
    const before = logs.length;
    const bad = new FakeTelegram();
    const orig = bad.fetch;
    bad.fetch = async (url, init) =>
      url.endsWith('/getMe')
        ? json(400, { ok: false, error_code: 400, description: 'Bad Request: boh' })
        : orig(url, init);
    const a = await createRuntime({
      ...quiet,
      telegram: { drainMs: false, sweepMs: false, real: { token: TOKEN, fetch: bad.fetch } },
    });
    try {
      for (let i = 0; i < 100 && a.telegram.real?.status().state === 'connecting'; i++)
        await new Promise((x) => setTimeout(x, 20));
      expect(a.telegram.real!.status().state).toBe('problem');
      const lines = logs.slice(before).join('\n');
      expect(lines).toMatch(/bot vero non attivo: .*400/);
      expect(lines).not.toMatch(/riprovo/);
    } finally {
      await a.close();
    }

    const mark = logs.length;
    const down = async (): Promise<Response> => {
      throw new TypeError('fetch failed');
    };
    const b = await createRuntime({
      ...quiet,
      telegram: { drainMs: false, sweepMs: false, real: { token: TOKEN, fetch: down } },
    });
    try {
      for (let i = 0; i < 100 && !logs.slice(mark).join('\n').includes('riprovo'); i++)
        await new Promise((x) => setTimeout(x, 20));
      expect(logs.slice(mark).join('\n')).toMatch(/getMe non riuscito .*riprovo tra 1 s/);
      expect(b.telegram.real!.status().state).toBe('connecting');
    } finally {
      await b.close();
    }
  }, 30_000);

  it('un update con U+0000 arriva dal poller, è invalido, non fa 5xx né rimanda nulla e l’offset avanza', async () => {
    const before = tg.of('sendMessage').length;
    const id = tg.push(say(privateChat, '/start abc\u0000def'));
    await until(() => tg.of('getUpdates').some((c) => Number(c.body.offset) > id), 'offset oltre l’update');
    // nessuna risposta al messaggio (altri messaggi della diretta di Zeno possono ancora uscire)
    const replies = tg
      .of('sendMessage')
      .slice(before)
      .filter((c) => /^Codice|^Fatto, /.test(String(c.body.text)));
    expect(replies).toEqual([]);
    expect(rt.telegram.real?.status().state).toBe('active');
  });
});
