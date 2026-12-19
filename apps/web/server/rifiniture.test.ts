// biome-ignore-all lint/style/noNonNullAssertion: test: i dati di prova ci sono per costruzione, un errore qui deve far fallire il test
import {
  DEMO_USER_IDS,
  FakePushSender,
  ManualPushClock,
  PILOT_CLIENT_ID,
  type PushPayload,
  WORKSPACE_IDS,
} from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TelegramPhoneSnapshot, TelegramSimChat, TelegramSimMessage } from '../src/data/types.ts';
import type { HubMessage } from './hub.ts';
import { createRuntime, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';

/**
 * Rifiniture della demo, di punta a punta sul runtime simulato (nessun servizio vero): job scaduti con avviso in chat,
 * push e Telegram; piano di Zeno con Approva/Rifiuta; pulsante "Apri in Live" con un indirizzo https pubblico.
 */
const WS = WORKSPACE_IDS.salesProcess;
const U = DEMO_USER_IDS;
const KEYS = {
  p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
  auth: 'tBHItJI5svbpez7KI4CCXg',
};
const ep = (n: string) => `https://updates.push.services.mozilla.com/wpush/v2/${n}`;
const as = (rt: Runtime, id: string) => new BackendService(rt, id);
const call = <T>(s: BackendService, m: string, ...a: unknown[]) => s.call(m, a) as Promise<T>;

interface Msg {
  author: { type: string };
  kind: string;
  text: string;
  dedupeKey: string | null;
}

describe('job scaduti: chat, tempo reale, push, Telegram', () => {
  let rt: Runtime;
  const sender = new FakePushSender();
  const clock = new ManualPushClock();
  const users = { capo: 'capo', manager: 'manager', operatore: 'operatore', viewer: 'viewer' };
  const sentTo = (n: string): PushPayload[] =>
    sender.sent.filter((s) => s.endpoint.endsWith(`/${n}`)).map((s) => s.payload);
  const heard: HubMessage[] = [];
  const chat = async (channel: string) =>
    (await call<{ messages: Msg[] }>(as(rt, U.giovanni), 'listChatMessages', WS, channel, null)).messages;

  async function orderAs(userId: string, text = 'prepara il piano per gennaio') {
    const r = await call<{ launch: { job: { id: string } } | null; reply: string }>(
      as(rt, userId),
      'orderToFury',
      WS,
      { text, clientId: PILOT_CLIENT_ID },
    );
    if (!r.launch) throw new Error(`ordine non partito: ${r.reply}`);
    return r.launch.job.id;
  }
  const age = (jobId: string) =>
    rt.root.db.pg.query(`update public.job_queue set run_at = now() - interval '30 minutes' where id = $1`, [
      jobId,
    ]);
  const jobRow = async (id: string) =>
    (
      await rt.root.db.pg.query<{ status: string; last_error: string | null }>(
        'select status, last_error from public.job_queue where id = $1',
        [id],
      )
    ).rows[0]!;

  beforeAll(async () => {
    rt = await createRuntime({
      dataDir: null,
      driveDir: null,
      stateFile: null,
      llmDelayMs: 0,
      pollMs: 20,
      workers: false,
      telegram: { drainMs: false, sweepMs: false },
      jobs: { sweepMs: false },
      push: { sender, clock, windowMs: 5 * 60_000 },
    });
    // Zeno acceso per il cliente; nessun computer acceso (i worker non partono e i computer del seed sono fermi)
    await call(as(rt, U.giovanni), 'setClientAgent', WS, PILOT_CLIENT_ID, 'nick-fury', true);
    await rt.root.db.pg.query(`update public.devices set last_seen_at = now() - interval '1 day'`);
    rt.hub.subscribe((m) => heard.push(m));
    for (const [n, uid] of [
      ['capo', U.giovanni],
      ['manager', U.socio],
      ['operatore', U.operatore],
      ['viewer', U.ospite],
    ] as const)
      await rt.push.repoFor(uid).register({ endpoint: ep(n), keys: KEYS, label: 'Prova' });
    void users;
  }, 60_000);
  afterAll(async () => {
    await rt.close();
  });

  it('un lavoro lanciato dal Manager e mai preso: riga in chat dal sistema, avviso in tempo reale, push solo a lui', async () => {
    const job = await orderAs(U.socio);
    await age(job);
    heard.length = 0;
    sender.sent.length = 0;
    expect(await rt.sweepJobs()).toBe(1);
    await rt.push.notifier?.idle();

    const j = await jobRow(job);
    expect(j.status).toBe('failed');
    expect(j.last_error).toMatch(/^needs_device: nessun computer/);

    const msgs = await chat(`cliente:${PILOT_CLIENT_ID}`);
    const m = msgs.find((x) => x.dedupeKey === `job:${job}:expired`);
    expect(m, JSON.stringify(msgs.map((x) => x.text))).toBeTruthy();
    expect(m).toMatchObject({ author: { type: 'system' }, kind: 'alert' });
    expect(m!.text).toMatch(/^Zeno non è partito per .+: nessun computer di una persona che può lavorare/);
    expect(m!.text).toMatch(/Accendi il computer di chi lo ha lanciato, poi rilancia\.$/);

    await new Promise((r) => setTimeout(r, 120));
    const topics = new Set(heard.flatMap((h) => (h.kind === 'topics' ? h.topics : [])));
    expect(topics.has('chat')).toBe(true);
    expect(topics.has('runs')).toBe(true);

    expect(sentTo('manager')).toHaveLength(1);
    expect(sentTo('manager')[0]).toMatchObject({
      title: 'HQ Lab',
      kind: 'alert',
      url: `/chat?canale=${encodeURIComponent(`cliente:${PILOT_CLIENT_ID}`)}`,
    });
    expect(sentTo('manager')[0]!.body).toMatch(/^Un lavoro non è partito: nessun computer idoneo acceso · /);
    // niente testo dell'ordine né nome dell'agente fuori da casa; nessun altro riceve
    expect(JSON.stringify(sender.sent)).not.toMatch(/piano per gennaio|Zeno|nick-fury/);
    for (const n of ['capo', 'operatore', 'viewer']) expect(sentTo(n)).toEqual([]);

    // una seconda passata non ripete nulla
    sender.sent.length = 0;
    expect(await rt.sweepJobs()).toBe(0);
    await rt.push.notifier?.idle();
    expect(sender.sent).toEqual([]);
    expect(
      (await chat(`cliente:${PILOT_CLIENT_ID}`)).filter((x) => x.dedupeKey === `job:${job}:expired`),
    ).toHaveLength(1);
  }, 30_000);

  it('un lavoro senza lanciatore va al Capo, e solo a lui', async () => {
    const id = (
      await rt.root.db.pg.query<{ id: string }>(
        `insert into public.job_queue (workspace_id, client_id, kind, agent_slug, source, run_at)
         values ($1, $2, 'agent_run', 'clark-kent', 'schedule', now() - interval '30 minutes') returning id`,
        [WS, PILOT_CLIENT_ID],
      )
    ).rows[0]!.id;
    sender.sent.length = 0;
    expect(await rt.sweepJobs()).toBe(1);
    await rt.push.notifier?.idle();
    expect(sentTo('capo')).toHaveLength(1);
    for (const n of ['manager', 'operatore', 'viewer']) expect(sentTo(n)).toEqual([]);
    const m = (await chat(`cliente:${PILOT_CLIENT_ID}`)).find((x) => x.dedupeKey === `job:${id}:expired`);
    expect(m!.text).toMatch(/^Clark Kent non è partito|^Nina non è partito|non è partito per /);
    expect(m!.text).toMatch(/Accendi il computer di chi è assegnato al cliente \(o del Capo\)/);
  }, 30_000);

  it('chi ha spento gli avvisi dei problemi non riceve il push (la riga in chat resta)', async () => {
    await rt.push.repoFor(U.giovanni).setPreferences({ alert: false });
    clock.advance(10 * 60_000);
    const job = await orderAs(U.giovanni);
    await age(job);
    sender.sent.length = 0;
    expect(await rt.sweepJobs()).toBe(1);
    await rt.push.notifier?.idle();
    expect(sentTo('capo')).toEqual([]);
    expect((await chat(`cliente:${PILOT_CLIENT_ID}`)).some((x) => x.dedupeKey === `job:${job}:expired`)).toBe(
      true,
    );
  }, 30_000);

  it('un job ancora fresco o con un computer idoneo acceso non si chiude', async () => {
    const fresh = await orderAs(U.giovanni, 'altro piano');
    expect(await rt.sweepJobs()).toBe(0);
    expect((await jobRow(fresh)).status).toBe('queued');
    await age(fresh);
    await rt.root.db.pg.query(
      `update public.devices set last_seen_at = now(), capabilities = array['claude'] where user_id = $1`,
      [U.giovanni],
    );
    expect(await rt.sweepJobs()).toBe(0);
    expect((await jobRow(fresh)).status).toBe('queued');
  }, 30_000);
});

describe('Telegram: esito di un ordine scaduto, piano di Zeno con Approva/Rifiuta, "Apri in Live" come pulsante', () => {
  let rt: Runtime;
  let group: TelegramSimChat;
  const HTTPS = 'https://hq.example.com';
  const phone = (s: BackendService) => call<TelegramPhoneSnapshot>(s, 'getTelegramPhone', WS, null);
  const send = (s: BackendService, input: Record<string, unknown>) =>
    call<TelegramPhoneSnapshot>(s, 'simulateTelegramSend', WS, input, null);
  const press = (s: BackendService, input: { chatId: number; messageId: number; callbackData: string }) =>
    call<TelegramPhoneSnapshot>(s, 'simulateTelegramPress', WS, input, null);
  async function flush(): Promise<void> {
    for (let i = 0; i < 4; i++) {
      await rt.root.db.pg.query(
        `update public.telegram_outbox set sent_at = sent_at - interval '10 seconds' where sent_at is not null`,
      );
      await rt.root.db.pg.query(
        `update public.telegram_outbox set not_before = now() - interval '1 second' where status = 'queued' and not_before > now() and error is null`,
      );
      await rt.telegram.drain();
    }
  }
  const botMessages = async (s: BackendService): Promise<TelegramSimMessage[]> =>
    ((await phone(s)).chats.find((c) => c.chatId === group.chatId)?.messages ?? []).filter(
      (m) => m.from.kind === 'bot',
    );
  async function until<T>(fn: () => Promise<T | null | false>, what: string, ms = 15_000): Promise<T> {
    const t0 = Date.now();
    for (;;) {
      await flush();
      const v = await fn();
      if (v) return v;
      if (Date.now() - t0 > ms) throw new Error(`non è successo in tempo: ${what}`);
      await new Promise((r) => setTimeout(r, 40));
    }
  }
  const btn = (m: TelegramSimMessage, text: string) => m.buttons.flat().find((b) => b.text === text);

  async function setup(workers: boolean): Promise<BackendService> {
    rt = await createRuntime({
      dataDir: null,
      driveDir: null,
      stateFile: null,
      llmDelayMs: 0,
      pollMs: 30,
      workers,
      push: false,
      telegram: { drainMs: false, sweepMs: false, appUrl: HTTPS },
      jobs: { sweepMs: false },
    });
    const capo = as(rt, U.giovanni);
    await call(capo, 'setClientAgent', WS, PILOT_CLIENT_ID, 'nick-fury', true);
    const me = (await phone(capo)).me.telegramUserId;
    const code = await call<{ command: string }>(capo, 'createTelegramUserCode', WS);
    await send(capo, { chatId: me, text: code.command });
    group = await call<TelegramSimChat>(capo, 'simulateTelegramNewGroup', WS, {
      title: 'Palestra Demo · HQ',
    });
    const gc = await call<{ command: string }>(capo, 'createTelegramGroupCode', WS, PILOT_CLIENT_ID);
    await send(capo, { chatId: group.chatId, text: gc.command });
    await flush();
    return capo;
  }
  async function orderFromTelegram(capo: BackendService, text: string): Promise<void> {
    await send(capo, { chatId: group.chatId, text: `/ordine ${text}` });
    const proposal = await until(
      async () => (await botMessages(capo)).find((x) => x.text?.startsWith('Ho capito')) ?? null,
      'proposta',
    );
    await press(capo, {
      chatId: group.chatId,
      messageId: proposal.messageId,
      callbackData: btn(proposal, 'Vai')!.callbackData!,
    });
  }

  it('job scaduto: il gruppo riceve "Non riuscito" con la ragione e cosa fare', async () => {
    const capo = await setup(false);
    try {
      await rt.root.db.pg.query(`update public.devices set last_seen_at = now() - interval '1 day'`);
      await orderFromTelegram(capo, 'prepara il piano per gennaio');
      const live = await until(
        async () => (await botMessages(capo)).find((x) => x.text?.startsWith('Ordine di ')) ?? null,
        'messaggio di stato',
      );
      expect(live.text).toMatch(/Zeno · in coda/);
      await rt.root.db.pg.query(
        `update public.job_queue set run_at = now() - interval '30 minutes' where dedupe_key like 'telegram:order:%'`,
      );
      expect(await rt.sweepJobs()).toBe(1);
      const done = await until(
        async () => (await botMessages(capo)).find((x) => x.text?.startsWith('Non riuscito')) ?? null,
        'esito nel gruppo',
      );
      expect(done.text).toMatch(
        /^Non riuscito: l'ordine per .+ non è andato a buon fine \(nessun computer acceso di chi può lavorare su questo cliente: accendilo e rilancia\)\./,
      );
      const status = (await botMessages(capo)).find((x) => x.text?.startsWith('Ordine di '))!;
      expect(status.text).toMatch(/Concluso alle/);
      // la riga in chat dell'app c'è comunque, ma NON va nel gruppo (solo domande e problemi degli agenti)
      const texts = (await botMessages(capo)).map((x) => x.text ?? '');
      expect(texts.filter((t) => /non è partito per/.test(t))).toEqual([]);
    } finally {
      await rt.close();
    }
  }, 60_000);

  it('piano di Zeno: arriva nel gruppo con Approva/Rifiuta; "Apri in Live" è un pulsante con https pubblico', async () => {
    const capo = await setup(true);
    try {
      await orderFromTelegram(capo, 'prepara il piano per portare più prove gratuite con gli annunci');
      const plan = await until(
        async () => (await botMessages(capo)).find((x) => x.text?.startsWith('Bozza pronta: Catena')) ?? null,
        'piano in bozza nel gruppo',
        30_000,
      );
      expect(
        plan.buttons
          .flat()
          .filter((b) => !b.url)
          .map((b) => b.text),
      ).toEqual(['Approva', 'Rifiuta']);
      // il piano è una bozza normale: niente spesa né pubblicazione, quindi decidibile da qui
      const drafts = await rt.service.drafts.list(WS, { status: ['pending'] });
      const zeno = drafts.find((d) => d.agentSlug === 'nick-fury')!;
      expect(zeno.actionId).toBe('catena');
      expect(zeno.requiresCapo).toBe(false);
      expect((zeno.payload as { passi: unknown[] }).passi.length).toBeGreaterThanOrEqual(2);
      // "Apri nell'app" nella bozza e "Apri in Live" nello stato: pulsanti URL verso l'indirizzo pubblico
      const urls = (m: TelegramSimMessage) => m.buttons.flat().filter((b) => b.url);
      expect(urls(plan).map((b) => b.url)).toEqual([
        expect.stringMatching(/^https:\/\/hq\.example\.com\/approvazioni/),
      ]);
      expect(plan.text).not.toMatch(/https?:\/\//);
      await rt.idle(30_000);
      const status = await until(
        async () =>
          (await botMessages(capo)).find(
            (x) => x.text?.startsWith('Ordine di ') && /Concluso/.test(x.text),
          ) ?? null,
        'stato concluso',
      );
      expect(urls(status)).toEqual([
        expect.objectContaining({
          text: 'Apri in Live',
          url: expect.stringMatching(/^https:\/\/hq\.example\.com\/live/),
        }),
      ]);
      expect(status.text).not.toMatch(/https?:\/\//);
    } finally {
      await rt.close();
    }
  }, 90_000);
});
