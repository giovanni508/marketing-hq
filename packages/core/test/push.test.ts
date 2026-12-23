import { describe, expect, it } from 'vitest';
import {
  alertAudience,
  buildPushPayload,
  claudeLimitText,
  DEFAULT_PUSH_PREFERENCES,
  DEMO_USER_IDS,
  draftDeciders,
  FakePushDirectory,
  FakePushSender,
  InMemoryEventBus,
  inQuietHours,
  isInternalPath,
  jobExpiredAudience,
  ManualPushClock,
  makeEvent,
  mentionAudience,
  orderAudience,
  PILOT_CLIENT_ID,
  type PushMember,
  PushNotifier,
  PushPreferences,
  PushPreferencesPatch,
  PushSubscriptionInput,
  safePushPath,
  WORKSPACE_IDS,
} from '../src/index.ts';

const U = DEMO_USER_IDS;
const WS = WORKSPACE_IDS.salesProcess;
const CLIENT = PILOT_CLIENT_ID;
const OTHER_CLIENT = '00000000-0000-4000-8000-0000000000c2';
const DRAFT = '00000000-0000-4000-8000-0000000000d1';
const RUN = '00000000-0000-4000-8000-0000000000e1';

const members: PushMember[] = [
  { userId: U.giovanni, role: 'capo', assignedClientIds: [] },
  { userId: U.socio, role: 'manager', assignedClientIds: [CLIENT] },
  { userId: U.operatore, role: 'operatore', assignedClientIds: [CLIENT] },
  { userId: U.ospite, role: 'viewer', assignedClientIds: [] },
];

describe('chi riceve cosa', () => {
  it('bozza: il Capo sempre; il Manager assegnato solo se non serve il Capo; mai Operatore e Viewer', () => {
    expect(draftDeciders(members, CLIENT, false).sort()).toEqual([U.giovanni, U.socio].sort());
    expect(draftDeciders(members, CLIENT, true)).toEqual([U.giovanni]);
    // cliente non assegnato al Manager
    expect(draftDeciders(members, OTHER_CLIENT, false)).toEqual([U.giovanni]);
    // bozza senza cliente: il Manager decide (come il DB)
    expect(draftDeciders(members, null, false).sort()).toEqual([U.giovanni, U.socio].sort());
  });

  it('domande e problemi: chi opera sul cliente, mai il Viewer, mai chi ha scritto', () => {
    expect(alertAudience(members, CLIENT).sort()).toEqual([U.giovanni, U.socio, U.operatore].sort());
    expect(alertAudience(members, OTHER_CLIENT)).toEqual([U.giovanni]);
    expect(alertAudience(members, null).sort()).toEqual([U.giovanni, U.socio, U.operatore].sort());
    expect(alertAudience(members, CLIENT, U.socio)).not.toContain(U.socio);
  });

  it('menzione: solo la persona menzionata, non chi scrive né chi è fuori dal workspace', () => {
    expect(mentionAudience(members, [U.giovanni], U.socio)).toEqual([U.giovanni]);
    expect(mentionAudience(members, [U.giovanni], U.giovanni)).toEqual([]);
    expect(mentionAudience(members, ['00000000-0000-4000-8000-0000000000ff'], null)).toEqual([]);
  });

  it('ordine a Zeno: solo chi lo ha lanciato (e solo se è nel workspace)', () => {
    expect(orderAudience(members, U.socio, CLIENT)).toEqual([U.socio]);
    expect(orderAudience(members, null, CLIENT)).toEqual([]);
    expect(orderAudience(members, '00000000-0000-4000-8000-0000000000ff', CLIENT)).toEqual([]);
    // assegnazione tolta (o cliente non suo): niente avviso; il Viewer non opera
    expect(orderAudience(members, U.socio, OTHER_CLIENT)).toEqual([]);
    expect(orderAudience(members, U.ospite, null)).toEqual([]);
    expect(orderAudience(members, U.giovanni, OTHER_CLIENT)).toEqual([U.giovanni]);
  });
});

describe('lavoro non partito (nessun computer idoneo)', () => {
  it('a chi lo ha lanciato se può ancora operare sul cliente; altrimenti ai Capi', () => {
    expect(jobExpiredAudience(members, U.socio, CLIENT)).toEqual([U.socio]);
    expect(jobExpiredAudience(members, U.operatore, CLIENT)).toEqual([U.operatore]);
    // senza lanciatore (programmato, di sistema) o con lanciatore fuori dal workspace: il Capo
    expect(jobExpiredAudience(members, null, CLIENT)).toEqual([U.giovanni]);
    expect(jobExpiredAudience(members, '00000000-0000-4000-8000-0000000000ff', CLIENT)).toEqual([U.giovanni]);
    // assegnazione tolta o Viewer: non è più chi può rilanciare, ci pensa il Capo
    expect(jobExpiredAudience(members, U.socio, OTHER_CLIENT)).toEqual([U.giovanni]);
    expect(jobExpiredAudience(members, U.ospite, CLIENT)).toEqual([U.giovanni]);
  });

  it('notifica generica (tipo "problema"), con il canale del cliente; mai agente, motivo o testo del job', () => {
    const p = buildPushPayload({
      topic: 'job_expired',
      clientId: CLIENT,
      clientName: 'Palestra Demo Pilota',
      target: { channel: `cliente:${CLIENT}` },
    });
    expect(p.kind).toBe('alert');
    expect(p.body).toBe('Un lavoro non è partito: nessun computer idoneo acceso · Palestra Demo Pilota');
    expect(p.url).toBe(`/chat?canale=cliente%3A${CLIENT}`);
    const many = buildPushPayload({ topic: 'job_expired', clientId: null, clientName: null, count: 3 });
    expect(many.body).toBe('3 lavori non partiti: nessun computer idoneo acceso · Squadra');
    expect(many.url).toBe('/chat');
  });
});

describe('contenuto della notifica', () => {
  it('titolo generico, tipo e cliente; mai altro testo', () => {
    const p = buildPushPayload({
      topic: 'draft',
      clientId: CLIENT,
      clientName: 'Palestra Demo Pilota',
      target: { draftId: DRAFT },
    });
    expect(p).toMatchObject({
      title: 'HQ Lab',
      body: 'Bozza da decidere · Palestra Demo Pilota',
      url: `/approvazioni?bozza=${DRAFT}`,
      kind: 'draft',
    });
  });

  it('più avvisi insieme: conteggio e pagina dell\u2019elenco', () => {
    const p = buildPushPayload({
      topic: 'draft',
      clientId: CLIENT,
      clientName: 'Palestra',
      count: 3,
      target: { draftId: DRAFT },
    });
    expect(p.body).toBe('3 bozze da decidere · Palestra');
    expect(p.url).toBe('/approvazioni');
  });

  it('il nome del cliente è ripulito e accorciato; senza cliente "Squadra"', () => {
    const long = `Studio\u202e${'x'.repeat(200)}\nA capo`;
    const p = buildPushPayload({ topic: 'mention', clientId: CLIENT, clientName: long });
    expect(p.body.length).toBeLessThan(120);
    expect(p.body).not.toMatch(/[\u202e\n]/);
    expect(buildPushPayload({ topic: 'alert', clientId: null, clientName: null }).body).toBe(
      'Problema segnalato da un agente · Squadra',
    );
  });

  it('un percorso o un id strano non esce: ripiega sull\u2019elenco', () => {
    const p = buildPushPayload({
      topic: 'draft',
      clientId: null,
      clientName: null,
      target: { draftId: '../../x?y' },
    });
    expect(p.url).toBe('/approvazioni');
    const c = buildPushPayload({
      topic: 'question',
      clientId: null,
      clientName: null,
      target: { channel: 'https://evil' },
    });
    expect(c.url).toBe('/chat');
  });
});

describe('percorsi interni', () => {
  it('ammessi e rifiutati', () => {
    for (const ok of ['/caverna', '/approvazioni?bozza=abc', '/live/123', '/chat?canale=squadra'])
      expect(isInternalPath(ok), ok).toBe(true);
    for (const bad of [
      '',
      'caverna',
      '//evil.com',
      '/\\evil.com',
      'https://evil.com',
      'javascript:alert(1)',
      '/a/../b',
      '/%2e%2e/x',
      '/x y',
      '/x\ny',
      '/a\\b',
      `/${'a'.repeat(400)}`,
      null,
      42,
    ])
      expect(isInternalPath(bad), String(bad)).toBe(false);
    expect(safePushPath('//evil.com')).toBe('/caverna');
  });
});

describe('silenzio notturno', () => {
  const at = (h: number) => new Date(Date.UTC(2026, 0, 15, h - 1, 30)); // gennaio: Roma = UTC+1
  it('a cavallo della mezzanotte e nello stesso giorno', () => {
    const night = { quietEnabled: true, quietFrom: 22, quietTo: 7 };
    expect(inQuietHours(night, at(23))).toBe(true);
    expect(inQuietHours(night, at(3))).toBe(true);
    expect(inQuietHours(night, at(7))).toBe(false);
    expect(inQuietHours(night, at(12))).toBe(false);
    const day = { quietEnabled: true, quietFrom: 13, quietTo: 15 };
    expect(inQuietHours(day, at(14))).toBe(true);
    expect(inQuietHours(day, at(15))).toBe(false);
    expect(inQuietHours({ ...night, quietEnabled: false }, at(23))).toBe(false);
    expect(inQuietHours({ quietEnabled: true, quietFrom: 5, quietTo: 5 }, at(5))).toBe(false);
  });
});

describe('endpoint: solo i servizi push noti (niente SSRF)', () => {
  const keys = {
    p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
    auth: 'tBHItJI5svbpez7KI4CCXg',
  };
  const ok = (endpoint: string) => PushSubscriptionInput.safeParse({ endpoint, keys }).success;
  it('ammessi: FCM, Mozilla, Apple, WNS, anche con :443', () => {
    for (const e of [
      'https://fcm.googleapis.com/fcm/send/abc',
      'https://fcm.googleapis.com:443/fcm/send/abc',
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://web.push.apple.com/QAb',
      'https://api.sandbox.push.apple.com/3/device/x',
      'https://db5p.notify.windows.com/?token=abc',
    ])
      expect(ok(e), e).toBe(true);
  });
  it('rifiutati: interni, IP in ogni forma, porte, utente nell\u2019indirizzo, domini che lo imitano', () => {
    for (const e of [
      'https://127.0.0.1:6379/x',
      'https://localhost:3100/api/hq/rpc',
      'https://169.254.169.254/latest/meta-data/',
      'https://10.0.0.5/',
      'https://[::1]/x',
      'https://0x7f000001/x',
      'https://2130706433/x',
      'https://fcm.googleapis.com:8443/x',
      'https://fcm.googleapis.com:6379/x',
      'https://fcm.googleapis.com@evil.example/x',
      'https://evil.example\\@fcm.googleapis.com/x',
      'https://fcm.googleapis.com.evil.example/x',
      'https://evilfcm.googleapis.com/x',
      'https://push.apple.com/x',
      'https://evil.com/.push.apple.com/x',
      'https://notify.windows.com/x',
      'https://FCM.googleapis.com/x',
      'http://fcm.googleapis.com/x',
      'https://fcm.googleapis.com',
      'https://fcm.googleapis.com/x y',
    ])
      expect(ok(e), e).toBe(false);
  });
});

describe('validazione delle iscrizioni e delle scelte', () => {
  it('endpoint https e chiavi base64url', () => {
    const keys = {
      p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
      auth: 'tBHItJI5svbpez7KI4CCXg',
    };
    expect(
      PushSubscriptionInput.safeParse({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys }).success,
    ).toBe(true);
    for (const endpoint of ['http://x.test/a', 'javascript:alert(1)', 'https://u:p@x.test/a', 'non un url'])
      expect(PushSubscriptionInput.safeParse({ endpoint, keys }).success, endpoint).toBe(false);
    expect(
      PushSubscriptionInput.safeParse({ endpoint: 'https://x.test/a', keys: { ...keys, auth: 'a b!' } })
        .success,
    ).toBe(false);
  });
  it('scelte: tutto acceso di default, ore 0-23', () => {
    expect(PushPreferences.parse({})).toMatchObject({
      draft: true,
      alert: true,
      order: true,
      mention: true,
      quietEnabled: false,
    });
    expect(PushPreferences.safeParse({ quietFrom: 24 }).success).toBe(false);
  });
  it('una modifica parziale non riempie i campi assenti con i default', () => {
    expect(PushPreferencesPatch.parse({})).toEqual({});
    expect(PushPreferencesPatch.parse({ draft: false })).toEqual({ draft: false });
    expect(PushPreferencesPatch.safeParse({ sconosciuto: 1 }).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------------

function setup(opts: { windowMs?: number } = {}) {
  const dir = new FakePushDirectory();
  dir.membersByWs.set(WS, members);
  dir.clients.set(CLIENT, 'Palestra Demo Pilota');
  const sub = (userId: string, n = 1) => ({
    id: `00000000-0000-4000-8000-00000000f${userId.slice(-2)}${n}`.slice(0, 36),
    userId,
    endpoint: `https://push.example.test/${userId.slice(-2)}/${n}`,
    p256dh: 'p',
    auth: 'a',
    label: null,
    createdAt: new Date(0).toISOString(),
  });
  dir.subs = [sub(U.giovanni), sub(U.socio), sub(U.operatore), sub(U.ospite), sub(U.giovanni, 2)];
  const sender = new FakePushSender();
  const clock = new ManualPushClock();
  const bus = new InMemoryEventBus();
  const notifier = new PushNotifier({ directory: dir, sender, clock, windowMs: opts.windowMs ?? 5 * 60_000 });
  notifier.attach(bus);
  const to = (user: string) => sender.sent.filter((s) => s.endpoint.includes(`/${user.slice(-2)}/`));
  return { dir, sender, clock, bus, notifier, to };
}

const draftEvent = (requiresCapo: boolean, clientId: string | null = CLIENT, draftId = DRAFT) =>
  makeEvent(
    'draft.created',
    WS,
    { type: 'agent', agentSlug: 'tony-stark' },
    {
      draftId,
      runId: null,
      agentSlug: 'tony-stark',
      clientId,
      title: 'TESTO SEGRETO DELLA BOZZA: sconto del 40% a Mario Rossi',
      requiresCapo,
    },
  );

const chatEvent = (over: Record<string, unknown>) =>
  makeEvent(
    'chat.message_posted',
    WS,
    { type: 'agent', agentSlug: 'clark-kent' },
    {
      message: {
        id: '00000000-0000-4000-8000-0000000000b1',
        workspaceId: WS,
        channel: `cliente:${CLIENT}`,
        clientId: CLIENT,
        author: { type: 'agent', agentSlug: 'clark-kent' },
        authorName: 'Charles',
        kind: 'question',
        text: 'MESSAGGIO RISERVATO: la cliente Anna Bianchi ha scritto una recensione a una stella',
        mentions: [],
        proposals: [],
        runId: null,
        draftId: null,
        replyTo: null,
        dedupeKey: null,
        createdAt: new Date().toISOString(),
        ...over,
      },
    },
  );

describe('PushNotifier', () => {
  it('lavoro non partito: a chi lo aveva lanciato, o al Capo senza lanciatore; rispetta le scelte "problemi"', async () => {
    const t = setup();
    await t.notifier.notifyJobExpired({ workspaceId: WS, clientId: CLIENT, createdBy: U.socio });
    expect(t.to(U.socio)).toHaveLength(1);
    expect(t.to(U.giovanni)).toHaveLength(0);
    expect(t.sender.sent[0]?.payload.body).toBe(
      'Un lavoro non è partito: nessun computer idoneo acceso · Palestra Demo Pilota',
    );
    await t.notifier.notifyJobExpired({ workspaceId: WS, clientId: CLIENT, createdBy: null });
    expect(t.to(U.giovanni)).toHaveLength(2); // due dispositivi
    expect(t.to(U.operatore)).toHaveLength(0);
    expect(t.to(U.ospite)).toHaveLength(0);
    // chi ha spento gli avvisi dei problemi non riceve nemmeno questo
    const t2 = setup();
    t2.dir.prefs.set(U.socio, { ...DEFAULT_PUSH_PREFERENCES, alert: false });
    await t2.notifier.notifyJobExpired({ workspaceId: WS, clientId: CLIENT, createdBy: U.socio });
    expect(t2.to(U.socio)).toHaveLength(0);
  });

  it('bozza: arriva a Capo e Manager assegnato (ogni dispositivo), non a Operatore e Viewer', async () => {
    const t = setup();
    await t.bus.publish(draftEvent(false));
    await t.notifier.idle();
    expect(t.to(U.giovanni)).toHaveLength(2);
    expect(t.to(U.socio)).toHaveLength(1);
    expect(t.to(U.operatore)).toHaveLength(0);
    expect(t.to(U.ospite)).toHaveLength(0);
    expect(t.sender.sent[0]?.payload.body).toBe('Bozza da decidere · Palestra Demo Pilota');
  });

  it('bozza che richiede il Capo: solo il Capo', async () => {
    const t = setup();
    await t.bus.publish(draftEvent(true));
    expect(t.to(U.socio)).toHaveLength(0);
    expect(t.to(U.giovanni)).toHaveLength(2);
  });

  it('niente testo sensibile: né nelle notifiche né nei log', async () => {
    const logs: string[] = [];
    const t = setup();
    const n2 = new PushNotifier({
      directory: t.dir,
      sender: t.sender,
      clock: t.clock,
      onLog: (l) => logs.push(l),
    });
    n2.attach(t.bus);
    t.sender.respond = () => ({ ok: false, gone: false, status: 500 });
    await t.bus.publish(draftEvent(false));
    await t.bus.publish(chatEvent({}));
    await t.bus.publish(
      chatEvent({
        kind: 'human',
        author: { type: 'person', userId: U.operatore },
        mentions: [{ type: 'person', userId: U.giovanni, label: 'Giovanni' }],
      }),
    );
    await t.notifier.idle();
    await n2.idle();
    const all = JSON.stringify(t.sender.sent.map((s) => s.payload)) + logs.join('\n');
    expect(logs.join('\n')).not.toContain('push.example.test');
    expect(t.sender.sent.length).toBeGreaterThan(0);
    for (const secret of [
      'SEGRETO',
      'RISERVATO',
      'Mario Rossi',
      'Anna Bianchi',
      'sconto',
      'recensione',
      'push.example.test',
    ])
      expect(all).not.toContain(secret);
    for (const s of t.sender.sent)
      expect(Object.keys(s.payload).sort()).toEqual(['body', 'kind', 'tag', 'title', 'url']);
  });

  it('domanda di un agente: chi opera sul cliente; il problema ha un altro titolo', async () => {
    const t = setup();
    await t.bus.publish(chatEvent({}));
    expect(t.to(U.giovanni)).toHaveLength(2);
    expect(t.to(U.socio)).toHaveLength(1);
    expect(t.to(U.operatore)).toHaveLength(1);
    expect(t.to(U.ospite)).toHaveLength(0);
    expect(t.to(U.operatore)[0]?.payload.body).toBe('Domanda di un agente · Palestra Demo Pilota');
    expect(t.to(U.operatore)[0]?.payload.url).toBe(`/chat?canale=cliente%3A${CLIENT}`);
    await t.bus.publish(chatEvent({ kind: 'alert', id: '00000000-0000-4000-8000-0000000000b2' }));
    expect(t.sender.sent.at(-1)?.payload.body).toBe('Problema segnalato da un agente · Palestra Demo Pilota');
  });

  it('messaggi di stato, risultati, e messaggi di persone senza menzioni non suonano', async () => {
    const t = setup();
    await t.bus.publish(chatEvent({ kind: 'status' }));
    await t.bus.publish(chatEvent({ kind: 'result' }));
    await t.bus.publish(chatEvent({ kind: 'human', author: { type: 'person', userId: U.socio } }));
    await t.bus.publish(chatEvent({ kind: 'question', author: { type: 'system' } }));
    expect(t.sender.sent).toHaveLength(0);
  });

  it('menzione: solo il menzionato; una domanda che menziona la stessa persona è una notifica sola', async () => {
    const t = setup();
    await t.bus.publish(
      chatEvent({
        kind: 'human',
        author: { type: 'person', userId: U.socio },
        mentions: [{ type: 'person', userId: U.giovanni, label: 'Giovanni' }],
      }),
    );
    expect(t.sender.sent.map((s) => s.payload.body)).toEqual([
      'Ti hanno menzionato in chat · Palestra Demo Pilota',
      'Ti hanno menzionato in chat · Palestra Demo Pilota',
    ]); // i due dispositivi di Giovanni
    const t2 = setup();
    await t2.bus.publish(chatEvent({ mentions: [{ type: 'person', userId: U.operatore, label: 'Op' }] }));
    expect(t2.to(U.operatore)).toHaveLength(1);
    expect(t2.to(U.operatore)[0]?.payload.body).toMatch(/^Domanda/);
  });

  it('se ha spento le domande ma non le menzioni, vince la menzione', async () => {
    const t = setup();
    t.dir.prefs.set(U.operatore, PushPreferences.parse({ alert: false }));
    await t.bus.publish(chatEvent({ mentions: [{ type: 'person', userId: U.operatore, label: 'Op' }] }));
    expect(t.to(U.operatore)[0]?.payload.body).toMatch(/^Ti hanno menzionato/);
  });

  it('ordine a Zeno: a chi lo ha lanciato, riuscito o no; non per altri agenti né per run senza persona', async () => {
    const t = setup();
    t.dir.launchers.set(RUN, U.socio);
    const fin = (agentSlug: string, status: 'succeeded' | 'failed' | 'cancelled' = 'succeeded') =>
      makeEvent(
        'run.finished',
        WS,
        { type: 'system' },
        { runId: RUN, agentSlug, clientId: CLIENT, status, durationMs: 10, costEur: 0 },
      );
    await t.bus.publish(fin('nick-fury'));
    expect(t.to(U.socio)).toHaveLength(1);
    expect(t.to(U.socio)[0]?.payload).toMatchObject({
      body: 'Ordine a Zeno finito · Palestra Demo Pilota',
      url: `/live/${RUN}`,
    });
    expect(t.to(U.giovanni)).toHaveLength(0);
    await t.bus.publish(fin('tony-stark'));
    expect(t.sender.sent).toHaveLength(1);
    await t.bus.publish(
      makeEvent(
        'run.failed',
        WS,
        { type: 'system' },
        { runId: RUN, agentSlug: 'nick-fury', clientId: null, error: 'dettaglio interno' },
      ),
    );
    expect(t.sender.sent.at(-1)?.payload.body).toBe('Ordine a Zeno non riuscito · Squadra');
    // fermato dal limite di Claude: riparte da solo, nessun avviso
    const sent = t.sender.sent.length;
    const limit = claudeLimitText({ until: new Date().toISOString(), allModels: true }, new Date());
    await t.bus.publish(
      makeEvent(
        'run.failed',
        WS,
        { type: 'system' },
        { runId: RUN, agentSlug: 'nick-fury', clientId: null, error: limit },
      ),
    );
    expect(t.sender.sent).toHaveLength(sent);
    const t2 = setup();
    await t2.bus.publish(fin('nick-fury')); // nessun lanciatore (run programmata)
    expect(t2.sender.sent).toHaveLength(0);
  });

  it('chi ha spento un tipo non lo riceve; gli altri tipi sì', async () => {
    const t = setup();
    t.dir.prefs.set(U.giovanni, PushPreferences.parse({ draft: false }));
    await t.bus.publish(draftEvent(false));
    expect(t.to(U.giovanni)).toHaveLength(0);
    expect(t.to(U.socio)).toHaveLength(1);
    await t.bus.publish(chatEvent({}));
    expect(t.to(U.giovanni)).toHaveLength(2);
  });

  it('senza dispositivi iscritti non succede nulla', async () => {
    const t = setup();
    t.dir.subs = [];
    await t.bus.publish(draftEvent(false));
    expect(t.sender.sent).toHaveLength(0);
  });

  it('silenzio notturno: nessuna notifica', async () => {
    const t = setup();
    t.clock.set(Date.UTC(2026, 0, 15, 22, 30)); // 23:30 a Roma
    t.dir.prefs.set(U.socio, PushPreferences.parse({ quietEnabled: true }));
    await t.bus.publish(draftEvent(false));
    expect(t.to(U.socio)).toHaveLength(0);
    expect(t.to(U.giovanni)).toHaveLength(2);
    expect(t.notifier.stats.skippedQuiet).toBe(1);
  });

  describe('anti-raffica', () => {
    it('la prima subito, le successive si fondono in una alla fine della finestra', async () => {
      const t = setup();
      for (let i = 0; i < 5; i++)
        await t.bus.publish(draftEvent(true, CLIENT, `00000000-0000-4000-8000-0000000000d${i}`));
      expect(t.to(U.giovanni)).toHaveLength(2); // una per dispositivo, subito
      t.clock.advance(4 * 60_000);
      await t.notifier.idle();
      expect(t.to(U.giovanni)).toHaveLength(2);
      t.clock.advance(60_000);
      await t.notifier.idle();
      expect(t.to(U.giovanni)).toHaveLength(4);
      expect(t.to(U.giovanni).at(-1)?.payload).toMatchObject({
        body: '4 bozze da decidere · Palestra Demo Pilota',
        url: '/approvazioni',
      });
      // finestra successiva: nessun altro avviso fino a nuove bozze
      t.clock.advance(60 * 60_000);
      await t.notifier.idle();
      expect(t.to(U.giovanni)).toHaveLength(4);
      await t.bus.publish(draftEvent(true));
      expect(t.to(U.giovanni)).toHaveLength(6);
    });

    it('tipi e clienti diversi hanno finestre separate', async () => {
      const t = setup();
      await t.bus.publish(draftEvent(true, CLIENT));
      await t.bus.publish(draftEvent(true, OTHER_CLIENT));
      await t.bus.publish(chatEvent({}));
      expect(t.to(U.giovanni)).toHaveLength(6);
    });

    it('chi spegne il tipo durante la finestra non riceve il riepilogo', async () => {
      const t = setup();
      await t.bus.publish(draftEvent(true));
      await t.bus.publish(draftEvent(true));
      t.dir.prefs.set(U.giovanni, PushPreferences.parse({ draft: false }));
      t.clock.advance(5 * 60_000);
      await t.notifier.idle();
      expect(t.to(U.giovanni)).toHaveLength(2);
    });

    it('chiusa la finestra si rileggono i permessi: il Manager tolto dal workspace non riceve il riepilogo', async () => {
      const t = setup();
      await t.bus.publish(draftEvent(false));
      await t.bus.publish(draftEvent(false));
      expect(t.to(U.socio)).toHaveLength(1);
      t.dir.membersByWs.set(
        WS,
        members.filter((m) => m.userId !== U.socio),
      );
      t.clock.advance(5 * 60_000);
      await t.notifier.idle();
      expect(t.to(U.socio)).toHaveLength(1);
      expect(t.to(U.giovanni)).toHaveLength(4); // il Capo resta destinatario
      expect(t.notifier.stats.skippedAudience).toBe(1);
    });

    it('il Manager senza più il cliente assegnato non riceve il riepilogo delle domande', async () => {
      const t = setup();
      await t.bus.publish(chatEvent({}));
      await t.bus.publish(chatEvent({ id: '00000000-0000-4000-8000-0000000000b2' }));
      t.dir.membersByWs.set(
        WS,
        members.map((m) => (m.userId === U.socio ? { ...m, assignedClientIds: [] } : m)),
      );
      t.clock.advance(5 * 60_000);
      await t.notifier.idle();
      expect(t.to(U.socio)).toHaveLength(1);
      expect(t.to(U.operatore)).toHaveLength(2);
    });

    it('chi ha lanciato l\u2019ordine e perde il cliente non riceve il riepilogo; chi esce non riceve le menzioni', async () => {
      const t = setup();
      t.dir.launchers.set(RUN, U.socio);
      const fin = () =>
        makeEvent(
          'run.finished',
          WS,
          { type: 'system' },
          {
            runId: RUN,
            agentSlug: 'nick-fury',
            clientId: CLIENT,
            status: 'succeeded',
            durationMs: 1,
            costEur: 0,
          },
        );
      await t.bus.publish(fin());
      await t.bus.publish(fin());
      const mention = (id: string) =>
        chatEvent({
          id,
          kind: 'human',
          author: { type: 'person', userId: U.giovanni },
          mentions: [{ type: 'person', userId: U.operatore, label: 'Op' }],
        });
      await t.bus.publish(mention('00000000-0000-4000-8000-0000000000b3'));
      await t.bus.publish(mention('00000000-0000-4000-8000-0000000000b4'));
      t.dir.membersByWs.set(
        WS,
        members
          .filter((m) => m.userId !== U.operatore)
          .map((m) => (m.userId === U.socio ? { ...m, assignedClientIds: [] } : m)),
      );
      t.clock.advance(5 * 60_000);
      await t.notifier.idle();
      expect(t.to(U.socio)).toHaveLength(1);
      expect(t.to(U.operatore)).toHaveLength(1);
    });

    it('close() ferma i timer', async () => {
      const t = setup();
      await t.bus.publish(draftEvent(true));
      await t.bus.publish(draftEvent(true));
      t.notifier.close();
      t.clock.advance(10 * 60_000);
      await t.notifier.idle();
      expect(t.to(U.giovanni)).toHaveLength(2);
    });
  });

  describe('iscrizioni scadute', () => {
    it('404 e 410 si cancellano, gli altri errori no', async () => {
      const t = setup();
      const gone = t.dir.subs.find((s) => s.userId === U.socio)?.endpoint as string;
      const flaky = t.dir.subs.find((s) => s.userId === U.giovanni && s.endpoint.endsWith('/1'))
        ?.endpoint as string;
      t.sender.respond = (e) =>
        e === gone
          ? { ok: false, gone: true, status: 410 }
          : e === flaky
            ? { ok: false, gone: false, status: 503 }
            : { ok: true };
      await t.bus.publish(draftEvent(false));
      expect(t.dir.removed).toEqual([gone]);
      expect(t.dir.subs.some((s) => s.endpoint === gone)).toBe(false);
      expect(t.dir.subs.some((s) => s.endpoint === flaky)).toBe(true);
      expect(t.notifier.stats).toMatchObject({ removed: 1, failed: 1, sent: 1 });
    });

    it('un invio che lancia un errore non ferma gli altri dispositivi', async () => {
      const t = setup();
      const first = t.dir.subs[0]?.endpoint;
      t.sender.respond = (e) => {
        if (e === first) throw new Error('rete caduta');
        return { ok: true };
      };
      await t.bus.publish(draftEvent(false));
      expect(t.sender.sent.length).toBe(3);
      expect(t.notifier.stats.failed).toBe(1);
    });
  });

  it('i dispositivi di una persona si servono in parallelo: uno lento non ritarda gli altri', async () => {
    const t = setup();
    const started: string[] = [];
    const release: Array<() => void> = [];
    t.sender.send = (sub) => {
      started.push(sub.endpoint);
      return new Promise((r) => release.push(() => r({ ok: true })));
    };
    const pending = t.bus.publish(draftEvent(true));
    await new Promise((r) => setTimeout(r, 20));
    expect(started).toHaveLength(2); // i due dispositivi del Capo sono partiti insieme, prima che il primo finisse
    for (const r of release) r();
    await pending;
  });

  it('la prova ha un limite: una ogni 30 secondi e 10 all\u2019ora per persona', async () => {
    const t = setup();
    await t.notifier.test(U.giovanni);
    await expect(t.notifier.test(U.giovanni)).rejects.toThrow(/Troppe prove/);
    await t.notifier.test(U.socio); // altre persone non sono toccate
    for (let i = 0; i < 9; i++) {
      t.clock.advance(31_000);
      await t.notifier.test(U.giovanni);
    }
    t.clock.advance(31_000);
    await expect(t.notifier.test(U.giovanni)).rejects.toThrow(/Troppe prove/);
    t.clock.advance(3_600_000);
    await expect(t.notifier.test(U.giovanni)).resolves.toBeTruthy();
  });

  it('ordine fermato da una persona (cancelled): nessun avviso; prova: arriva a tutti i dispositivi, fuori da scelte e silenzio', async () => {
    const t = setup();
    t.dir.launchers.set(RUN, U.socio);
    await t.bus.publish(
      makeEvent(
        'run.finished',
        WS,
        { type: 'system' },
        {
          runId: RUN,
          agentSlug: 'nick-fury',
          clientId: CLIENT,
          status: 'cancelled',
          durationMs: 1,
          costEur: 0,
        },
      ),
    );
    expect(t.sender.sent).toHaveLength(0);
    t.dir.prefs.set(
      U.giovanni,
      PushPreferences.parse({
        draft: false,
        alert: false,
        order: false,
        mention: false,
        quietEnabled: true,
        quietFrom: 0,
        quietTo: 23,
      }),
    );
    const r = await t.notifier.test(U.giovanni);
    expect(r).toEqual({ sent: 2, removed: 0, failed: 0 });
    expect(t.to(U.giovanni).map((s) => s.payload.kind)).toEqual(['test', 'test']);
  });
});
