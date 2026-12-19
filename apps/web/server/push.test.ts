import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEMO_USER_IDS,
  FakePushSender,
  ManualPushClock,
  makeEvent,
  PILOT_CLIENT_ID,
  type PushPayload,
  WORKSPACE_IDS,
} from '@hq/core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { handlePush } from './backend.ts';
import { PUSH_TTL_SECONDS, type WebPushLib, WebPushSender } from './push/sender.ts';
import { loadVapid, validVapidPair, vapidSubject } from './push/vapid.ts';
import { getRuntime, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';

const U = DEMO_USER_IDS;
const WS = WORKSPACE_IDS.salesProcess;
const BASE = 'http://localhost:3200';
const RT_KEY = Symbol.for('hq.web.runtime');
const KEYS = {
  p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
  auth: 'tBHItJI5svbpez7KI4CCXg',
};
const ep = (n: string) => `https://updates.push.services.mozilla.com/wpush/v2/${n}`;
const savedMode = process.env.HQ_MODE;

describe('chiavi VAPID', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'hq-vapid-'));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  it('in simulazione si creano al primo avvio, in un file, e restano le stesse', () => {
    const file = join(tmp, 'sub', 'vapid.json');
    const a = loadVapid({ env: {}, file, simulated: true });
    expect(a?.source).toBe('file');
    expect(existsSync(file)).toBe(true);
    expect(validVapidPair(a?.publicKey ?? '', a?.privateKey ?? '')).toBe(true);
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o077).toBe(0);
    const b = loadVapid({ env: {}, file, simulated: true });
    expect(b?.publicKey).toBe(a?.publicKey);
    expect(b?.privateKey).toBe(a?.privateKey);
  });

  it('un file rovinato si rifà con un avviso (che non contiene le chiavi)', () => {
    const file = join(tmp, 'rotto.json');
    const logs: string[] = [];
    const first = loadVapid({ env: {}, file, simulated: true });
    writeFileSync(file, '{ non json');
    const again = loadVapid({ env: {}, file, simulated: true, onLog: (l) => logs.push(l) });
    expect(again?.publicKey).not.toBe(first?.publicKey);
    expect(logs).toHaveLength(1);
    expect(logs.join(' ')).not.toContain(again?.privateKey ?? 'x');
  });

  it('senza file (null) restano in memoria; senza simulazione e senza variabili le notifiche sono spente', () => {
    expect(loadVapid({ env: {}, file: null, simulated: true })?.source).toBe('memory');
    expect(loadVapid({ env: {}, file: join(tmp, 'mai.json'), simulated: false })).toBeNull();
    expect(existsSync(join(tmp, 'mai.json'))).toBe(false);
  });

  it('le variabili d\u2019ambiente vincono e non toccano nessun file', () => {
    const k = loadVapid({ env: {}, file: null, simulated: true });
    const file = join(tmp, 'env.json');
    const v = loadVapid({
      env: {
        VAPID_PUBLIC_KEY: k?.publicKey,
        VAPID_PRIVATE_KEY: k?.privateKey,
        VAPID_SUBJECT: 'mailto:agenzia@example.org',
      },
      file,
      simulated: false,
    });
    expect(v).toMatchObject({
      source: 'env',
      subject: 'mailto:agenzia@example.org',
      publicKey: k?.publicKey,
    });
    expect(existsSync(file)).toBe(false);
  });

  it('variabili incomplete o non valide: spente con un avviso, mai chiavi nuove al posto loro', () => {
    const logs: string[] = [];
    expect(
      loadVapid({
        env: { VAPID_PRIVATE_KEY: 'segretissima' },
        file: null,
        simulated: true,
        onLog: (l) => logs.push(l),
      }),
    ).toBeNull();
    expect(logs.join(' ')).not.toContain('segretissima');
  });

  it('subject: valido da VAPID_SUBJECT, altrimenti HQ_APP_URL https, altrimenti un segnaposto', () => {
    expect(vapidSubject({ VAPID_SUBJECT: 'https://hq.example.org' })).toBe('https://hq.example.org');
    expect(vapidSubject({ VAPID_SUBJECT: 'ciao' })).toMatch(/^mailto:/);
    expect(vapidSubject({ HQ_APP_URL: 'https://hq.example.org' })).toBe('https://hq.example.org');
    expect(vapidSubject({ HQ_APP_URL: 'http://localhost:3100' })).toMatch(/^mailto:/);
  });
});

describe('WebPushSender (libreria finta, nessuna rete)', () => {
  const vapid = {
    publicKey: 'PUB',
    privateKey: 'PRIVATA-SEGRETA',
    subject: 'mailto:a@b.it',
    source: 'memory' as const,
  };
  const payload: PushPayload = {
    title: 'HQ Lab',
    body: 'Bozza da decidere · X',
    url: '/approvazioni',
    tag: 't',
    kind: 'draft',
  };
  const sub = { endpoint: ep('abc'), p256dh: KEYS.p256dh, auth: KEYS.auth };
  const lib = (impl: () => unknown) => {
    const calls: Array<{ body: string; options: Record<string, unknown> }> = [];
    const l: WebPushLib = {
      sendNotification: async (_s, body, options) => {
        calls.push({ body, options });
        await impl();
        return {};
      },
    };
    return { l, calls };
  };

  it('spedisce solo i cinque campi, con TTL e VAPID', async () => {
    const { l, calls } = lib(() => undefined);
    const r = await new WebPushSender(vapid, l).send(sub, {
      ...payload,
      extra: 'testo della bozza',
    } as PushPayload);
    expect(r).toEqual({ ok: true });
    expect(Object.keys(JSON.parse(calls[0]?.body ?? '{}')).sort()).toEqual([
      'body',
      'kind',
      'tag',
      'title',
      'url',
    ]);
    expect(calls[0]?.options).toMatchObject({
      TTL: PUSH_TTL_SECONDS,
      vapidDetails: { subject: 'mailto:a@b.it' },
    });
  });

  it('404 e 410 = scaduta; altri errori no; nessun dettaglio nel risultato', async () => {
    const err = (statusCode?: number) => () => {
      throw Object.assign(new Error('risposta con endpoint https://x e chiave PRIVATA-SEGRETA'), {
        ...(statusCode ? { statusCode } : {}),
        body: 'contenuto del servizio',
        endpoint: sub.endpoint,
      });
    };
    for (const code of [404, 410]) {
      const r = await new WebPushSender(vapid, lib(err(code)).l).send(sub, payload);
      expect(r).toEqual({ ok: false, gone: true, status: code });
    }
    for (const code of [400, 401, 403, 413, 429, 500, 503]) {
      const r = await new WebPushSender(vapid, lib(err(code)).l).send(sub, payload);
      expect(r).toEqual({ ok: false, gone: false, status: code });
    }
    const net = await new WebPushSender(vapid, lib(err()).l).send(sub, payload);
    expect(net).toEqual({ ok: false, gone: false });
    for (const r of [net]) expect(JSON.stringify(r)).not.toMatch(/PRIVATA|endpoint|chiave/);
  });
});

describe('notifiche push (runtime simulato, route /api/hq/push)', () => {
  let rt: Runtime;
  const sender = new FakePushSender();
  const clock = new ManualPushClock();
  const sent = () => sender.sent.map((s) => ({ ...s, user: s.endpoint.split('/').at(-1) }));

  const call = (body: unknown, opts: { uid?: string; headers?: Record<string, string>; raw?: string } = {}) =>
    handlePush(
      new Request(`${BASE}/api/hq/push`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(opts.uid ? { cookie: `hq_uid=${opts.uid}` } : {}),
          ...opts.headers,
        },
        body: opts.raw ?? JSON.stringify(body),
      }),
    );
  const ok = async <T = Record<string, unknown>>(body: unknown, uid: string): Promise<T> => {
    const res = await call(body, { uid });
    const j = (await res.json()) as { result?: T; error?: { message: string } };
    expect(res.status, JSON.stringify(j)).toBe(200);
    return j.result as T;
  };
  const sub = (name: string) => ({ endpoint: ep(name), keys: KEYS, label: 'Prova' });

  beforeAll(async () => {
    process.env.HQ_MODE = 'simulated';
    rt = await getRuntime({
      dataDir: null,
      driveDir: null,
      stateFile: null,
      llmDelayMs: 0,
      pollMs: 20,
      push: { sender, clock, windowMs: 5 * 60_000 },
    });
  }, 60_000);
  afterEach(() => {
    process.env.HQ_MODE = 'simulated';
  });
  afterAll(async () => {
    await rt.close();
    delete (globalThis as Record<symbol, unknown>)[RT_KEY];
    if (savedMode === undefined) delete process.env.HQ_MODE;
    else process.env.HQ_MODE = savedMode;
  });

  it('richieste: serve la sessione, JSON, stessa origine, argomenti validi', async () => {
    expect((await call({ action: 'status' })).status).toBe(403);
    expect((await call({ action: 'status' }, { uid: 'non-un-uuid' })).status).toBe(403);
    expect(
      (await call({ action: 'status' }, { uid: U.giovanni, headers: { 'content-type': 'text/plain' } }))
        .status,
    ).toBe(403);
    expect(
      (await call({ action: 'status' }, { uid: U.giovanni, headers: { origin: 'https://evil.example' } }))
        .status,
    ).toBe(403);
    expect((await call(null, { uid: U.giovanni, raw: '{ rotto' })).status).toBe(400);
    for (const bad of [
      { action: 'boh' },
      { action: 'subscribe', subscription: { endpoint: 'http://x.test/a', keys: KEYS } },
      { action: 'subscribe', subscription: { endpoint: ep('a'), keys: KEYS }, extra: 1 },
      { action: 'preferences', patch: { quietFrom: 99 } },
      { action: 'preferences', patch: { altro: true } },
      { action: 'unsubscribe' },
    ])
      expect((await call(bad, { uid: U.giovanni })).status, JSON.stringify(bad)).toBe(400);
    process.env.HQ_MODE = 'real';
    expect((await call({ action: 'status' }, { uid: U.giovanni })).status).toBe(503);
  });

  it('stato: chiave pubblica sì, privata mai; iscrizione e disiscrizione del dispositivo', async () => {
    const st = await ok<{ enabled: boolean; publicKey: string; devices: number; thisDevice: boolean }>(
      { action: 'status', endpoint: ep('g1') },
      U.giovanni,
    );
    expect(st).toMatchObject({ enabled: true, devices: 0, thisDevice: false });
    expect(st.publicKey).toMatch(/^[A-Za-z0-9_-]{87}$/);
    const after = await ok<{ devices: number; thisDevice: boolean }>(
      { action: 'subscribe', subscription: sub('g1') },
      U.giovanni,
    );
    expect(after).toMatchObject({ devices: 1, thisDevice: true });
    // l'altra persona non vede né tocca il mio dispositivo
    const other = await ok<{ devices: number; thisDevice: boolean }>(
      { action: 'status', endpoint: ep('g1') },
      U.socio,
    );
    expect(other).toMatchObject({ devices: 0, thisDevice: false });
    await ok({ action: 'unsubscribe', endpoint: ep('g1') }, U.socio);
    expect((await ok<{ devices: number }>({ action: 'status' }, U.giovanni)).devices).toBe(1);
    const gone = await ok<{ devices: number; thisDevice: boolean }>(
      { action: 'unsubscribe', endpoint: ep('g1') },
      U.giovanni,
    );
    expect(gone).toMatchObject({ devices: 0, thisDevice: false });
  });

  it('nessuna risposta, né il runtime esposto, contiene la chiave privata', async () => {
    const dump =
      JSON.stringify(await ok({ action: 'status' }, U.giovanni)) + JSON.stringify(Object.keys(rt.push));
    const fileKeys = loadVapid({ env: {}, file: null, simulated: true });
    expect(dump).not.toContain(fileKeys?.privateKey ?? 'x');
    // e il DB non ha nulla che somigli a una chiave privata: le tabelle push hanno solo i campi dei dispositivi
    const cols = await rt.gateway(null).select('push_subscriptions');
    for (const r of cols)
      expect(Object.keys(r).sort()).toEqual([
        'auth',
        'created_at',
        'endpoint',
        'id',
        'label',
        'p256dh',
        'user_id',
      ]);
  });

  it('chi riceve cosa, dagli eventi veri del bus (bozze, domande, menzioni) e senza testi', async () => {
    sender.sent.length = 0;
    await ok({ action: 'subscribe', subscription: sub('capo') }, U.giovanni);
    await ok({ action: 'subscribe', subscription: sub('manager') }, U.socio);
    await ok({ action: 'subscribe', subscription: sub('operatore') }, U.operatore);
    await ok({ action: 'subscribe', subscription: sub('viewer') }, U.ospite);
    const D1 = '00000000-0000-4000-8000-0000000000d1';
    const draft = (requiresCapo: boolean, draftId = D1) =>
      makeEvent(
        'draft.created',
        WS,
        { type: 'agent', agentSlug: 'tony-stark' },
        {
          draftId,
          runId: null,
          agentSlug: 'tony-stark',
          clientId: PILOT_CLIENT_ID,
          title: 'SEGRETO: offerta riservata a Mario Rossi',
          requiresCapo,
        },
      );
    await rt.bus.publish(draft(false));
    await rt.push.notifier?.idle();
    expect(
      sent()
        .map((s) => s.user)
        .sort(),
    ).toEqual(['capo', 'manager']);
    expect(sent()[0]?.payload).toMatchObject({
      title: 'HQ Lab',
      body: 'Bozza da decidere · Palestra Demo Pilota',
    });
    sender.sent.length = 0;
    clock.advance(10 * 60_000);
    await rt.push.notifier?.idle();
    await rt.bus.publish(draft(true));
    expect(sent().map((s) => s.user)).toEqual(['capo']);
    expect(JSON.stringify(sender.sent)).not.toMatch(/SEGRETO|Mario/);

    // una domanda di un agente nel canale del cliente: chi opera sul cliente (non il Viewer)
    sender.sent.length = 0;
    const chat = makeEvent(
      'chat.message_posted',
      WS,
      { type: 'agent', agentSlug: 'clark-kent' },
      {
        message: {
          id: '00000000-0000-4000-8000-0000000000b1',
          workspaceId: WS,
          channel: `cliente:${PILOT_CLIENT_ID}`,
          clientId: PILOT_CLIENT_ID,
          author: { type: 'agent', agentSlug: 'clark-kent' },
          authorName: 'Charles',
          kind: 'question',
          text: 'Testo riservato della domanda',
          mentions: [],
          proposals: [],
          runId: null,
          draftId: null,
          replyTo: null,
          dedupeKey: null,
          createdAt: new Date().toISOString(),
        },
      },
    );
    await rt.bus.publish(chat);
    expect(
      sent()
        .map((s) => s.user)
        .sort(),
    ).toEqual(['capo', 'manager', 'operatore']);
    expect(JSON.stringify(sender.sent)).not.toContain('riservato');
  });

  it('una persona scrive in chat e menziona il Capo: arriva a lui, non a chi ha scritto', async () => {
    clock.advance(10 * 60_000);
    sender.sent.length = 0;
    const operatore = new BackendService(rt, U.operatore);
    await operatore.call('postChatMessage', [WS, 'squadra', '@Giovanni guarda questo (testo privato)', null]);
    await rt.push.notifier?.idle();
    expect(sent().map((s) => s.user)).toEqual(['capo']);
    expect(sent()[0]?.payload).toMatchObject({
      kind: 'mention',
      body: 'Ti hanno menzionato in chat · Squadra',
      url: '/chat?canale=squadra',
    });
    expect(JSON.stringify(sender.sent.map((s) => s.payload))).not.toContain('privato');
  });

  it('ordine a Zeno vero: a chi lo ha lanciato quando finisce', async () => {
    clock.advance(10 * 60_000);
    sender.sent.length = 0;
    const capo = new BackendService(rt, U.giovanni);
    await capo.call('orderToFury', [WS, { text: 'prepara un piano per gennaio', clientId: null }]);
    await rt.idle(30_000);
    await rt.push.notifier?.idle();
    const orders = sent().filter((s) => s.payload.kind === 'order');
    expect(orders.length).toBeGreaterThan(0);
    expect(new Set(orders.map((o) => o.user))).toEqual(new Set(['capo']));
    expect(orders[0]?.payload.body).toMatch(/^Ordine a Zeno (finito|non riuscito) · Squadra$/);
    expect(orders[0]?.payload.url).toMatch(/^\/live\/[0-9a-f-]{36}$/);
  }, 40_000);

  it('scelte salvate e rispettate; silenzio notturno', async () => {
    clock.advance(10 * 60_000);
    const p = await ok<{ preferences: { draft: boolean } }>(
      { action: 'preferences', patch: { draft: false } },
      U.giovanni,
    );
    expect(p.preferences.draft).toBe(false);
    sender.sent.length = 0;
    await rt.bus.publish(
      makeEvent(
        'draft.created',
        WS,
        { type: 'system' },
        {
          draftId: '00000000-0000-4000-8000-0000000000d9',
          runId: null,
          agentSlug: 'tony-stark',
          clientId: PILOT_CLIENT_ID,
          title: 'x',
          requiresCapo: false,
        },
      ),
    );
    expect(sent().map((s) => s.user)).toEqual(['manager']);
    await ok(
      { action: 'preferences', patch: { draft: true, quietEnabled: true, quietFrom: 0, quietTo: 23 } },
      U.socio,
    );
    clock.advance(10 * 60_000);
    sender.sent.length = 0;
    await rt.bus.publish(
      makeEvent(
        'draft.created',
        WS,
        { type: 'system' },
        {
          draftId: '00000000-0000-4000-8000-0000000000da',
          runId: null,
          agentSlug: 'tony-stark',
          clientId: PILOT_CLIENT_ID,
          title: 'x',
          requiresCapo: false,
        },
      ),
    );
    // il Manager ha il silenzio 0-23 (10:00 UTC = 11:00 a Roma: dentro); il Capo ha spento le bozze
    expect(sent()).toEqual([]);
  });

  it('prova: arriva ai miei dispositivi, fuori da scelte e finestre', async () => {
    sender.sent.length = 0;
    const r = await ok<{ sent: number }>({ action: 'test' }, U.socio);
    expect(r.sent).toBe(1);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({ user: 'manager', payload: { kind: 'test', url: '/team' } });
    // la risposta dice solo quante sono partite, non il tipo di errore
    expect(Object.keys(r)).not.toContain('removed');
    expect(Object.keys(r)).not.toContain('failed');
    // e la prova ha un limite di frequenza
    const again = await call({ action: 'test' }, { uid: U.socio });
    expect(again.status).toBe(409);
    expect(JSON.stringify(await again.json())).toMatch(/Troppe prove/);
    clock.advance(31_000);
  });

  it('endpoint interni rifiutati dalla route (niente SSRF) e mai contattati dall\u2019invio', async () => {
    for (const endpoint of [
      'https://127.0.0.1:6379/x',
      'https://localhost:3100/api/hq/rpc',
      'https://169.254.169.254/latest/meta-data/',
      'https://[::1]/x',
      'https://0x7f000001/x',
      'https://fcm.googleapis.com:6379/x',
    ])
      expect(
        (await call({ action: 'subscribe', subscription: { endpoint, keys: KEYS } }, { uid: U.giovanni }))
          .status,
        endpoint,
      ).toBe(400);
    expect((await ok<{ devices: number }>({ action: 'status' }, U.giovanni)).devices).toBeGreaterThanOrEqual(
      0,
    );
    // anche una riga già nel DB (prima del vincolo) non viene contattata
    let calls = 0;
    const s = new WebPushSender(
      { publicKey: 'P', privateKey: 'K', subject: 'mailto:a@b.it', source: 'memory' },
      { sendNotification: async () => void calls++ },
    );
    const r = await s.send(
      { endpoint: 'https://127.0.0.1:6379/x', p256dh: KEYS.p256dh, auth: KEYS.auth },
      { title: 't', body: 'b', url: '/x', tag: 't', kind: 'draft' },
    );
    expect(calls).toBe(0);
    expect(r).toEqual({ ok: false, gone: true });
  });

  it('iscrizione scaduta (410) cancellata dal DB; un errore passeggero no', async () => {
    sender.sent.length = 0;
    sender.respond = (e) =>
      e.endsWith('/operatore') ? { ok: false, gone: true, status: 410 } : { ok: true };
    await ok({ action: 'preferences', patch: { quietEnabled: false } }, U.socio);
    expect((await ok<{ sent: number }>({ action: 'test' }, U.operatore)).sent).toBe(0);
    expect((await ok<{ devices: number }>({ action: 'status' }, U.operatore)).devices).toBe(0);
    sender.respond = () => ({ ok: false, gone: false, status: 503 });
    expect((await ok<{ sent: number }>({ action: 'test' }, U.socio)).sent).toBe(0);
    expect((await ok<{ devices: number }>({ action: 'status' }, U.socio)).devices).toBe(1);
    sender.respond = () => ({ ok: true });
  });

  it('logout = disiscrizione di quel dispositivo; senza dispositivi nessun invio', async () => {
    await ok({ action: 'unsubscribe', endpoint: ep('manager') }, U.socio);
    sender.sent.length = 0;
    clock.advance(10 * 60_000);
    await rt.bus.publish(
      makeEvent(
        'draft.created',
        WS,
        { type: 'system' },
        {
          draftId: '00000000-0000-4000-8000-0000000000db',
          runId: null,
          agentSlug: 'tony-stark',
          clientId: PILOT_CLIENT_ID,
          title: 'x',
          requiresCapo: true,
        },
      ),
    );
    expect(sent().map((s) => s.user)).toEqual([]); // il Capo ha spento le bozze, il Manager non ha più il dispositivo
  });
});

describe('notifiche spente', () => {
  it('senza chiavi o con push:false: nessuna chiave pubblica, iscrizione rifiutata', async () => {
    delete (globalThis as Record<symbol, unknown>)[RT_KEY];
    process.env.HQ_MODE = 'simulated';
    const rt = await getRuntime({
      dataDir: null,
      driveDir: null,
      stateFile: null,
      llmDelayMs: 0,
      workers: false,
      push: false,
    });
    try {
      expect(rt.push).toMatchObject({ enabled: false, publicKey: null, notifier: null });
      const res = await handlePush(
        new Request(`${BASE}/api/hq/push`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: `hq_uid=${U.giovanni}` },
          body: JSON.stringify({ action: 'subscribe', subscription: { endpoint: ep('x'), keys: KEYS } }),
        }),
      );
      expect(res.status).toBe(409);
      const st = (await (
        await handlePush(
          new Request(`${BASE}/api/hq/push`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', cookie: `hq_uid=${U.giovanni}` },
            body: JSON.stringify({ action: 'status' }),
          }),
        )
      ).json()) as { result: { enabled: boolean; publicKey: string | null } };
      expect(st.result).toMatchObject({ enabled: false, publicKey: null });
    } finally {
      await rt.close();
      delete (globalThis as Record<symbol, unknown>)[RT_KEY];
      if (savedMode === undefined) delete process.env.HQ_MODE;
      else process.env.HQ_MODE = savedMode;
    }
  }, 60_000);
});
