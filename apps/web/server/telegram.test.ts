// biome-ignore-all lint/style/noNonNullAssertion: test: i dati di prova ci sono per costruzione, un errore qui deve far fallire il test
import { DEMO_USER_IDS, type Draft, PILOT_CLIENT_ID, WORKSPACE_IDS } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DataError,
  type TelegramPhoneSnapshot,
  type TelegramSimChat,
  type TelegramSimMessage,
} from '../src/data/types.ts';
import { createRuntime, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';

/**
 * Il bot Telegram nella modalità simulata (livello server di Next): telefono finto → Update → bot con il ruolo di
 * servizio → azioni COME la persona (`BackendService`) → coda → trasporto in memoria. Niente Telegram vero.
 */
const WS = WORKSPACE_IDS.salesProcess;
const U = DEMO_USER_IDS;

let rt: Runtime;
const as = (id: string) => new BackendService(rt, id);
const call = <T>(s: BackendService, m: string, ...a: unknown[]) => s.call(m, a) as Promise<T>;
const phone = (s: BackendService, asUserId?: string) =>
  call<TelegramPhoneSnapshot>(s, 'getTelegramPhone', WS, asUserId ?? null);
const send = (s: BackendService, input: Record<string, unknown>, asUserId?: string) =>
  call<TelegramPhoneSnapshot>(s, 'simulateTelegramSend', WS, input, asUserId ?? null);
const press = (
  s: BackendService,
  input: { chatId: number; messageId: number; callbackData: string },
  asUserId?: string,
) => call<TelegramPhoneSnapshot>(s, 'simulateTelegramPress', WS, input, asUserId ?? null);

/** Il ritmo per chat (1 s tra invii) lo fa rispettare il DB: nei test si sposta indietro l'orologio dei messaggi. */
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
const chatOf = (snap: TelegramPhoneSnapshot, chatId: number, thread: number | null = null): TelegramSimChat =>
  snap.chats.find((c) => c.chatId === chatId && c.threadId === thread) as TelegramSimChat;
const botMessages = (c: TelegramSimChat): TelegramSimMessage[] =>
  c.messages.filter((m) => m.from.kind === 'bot');
const lastBot = (c: TelegramSimChat) => botMessages(c).at(-1)!;
const buttonData = (m: TelegramSimMessage, text: string): string =>
  m.buttons.flat().find((b) => b.text === text)!.callbackData!;
async function until<T>(fn: () => Promise<T | null | false>, what: string, ms = 8000): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    await flush();
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`non è successo in tempo: ${what}`);
    await new Promise((r) => setTimeout(r, 40));
  }
}

/** Aspetta che i lanci di Zeno siano conclusi (riusciti o falliti definitivamente): niente job in coda o in corso. */
async function settle(): Promise<void> {
  await until(
    async () => {
      const r = await rt.root.db.pg.query<{ n: number }>(
        `select count(*)::int as n from public.job_queue where kind <> 'heartbeat' and status in ('queued', 'claimed', 'running')`,
      );
      return r.rows[0]!.n === 0;
    },
    'job conclusi',
    20_000,
  ).catch(async (e) => {
    const q = await rt.root.db.pg.query(
      `select kind, status, attempts, last_error, required_capabilities, run_at from public.job_queue where status <> 'succeeded'`,
    );
    throw new Error(`${(e as Error).message}: ${JSON.stringify(q.rows)}`);
  });
}

let group: TelegramSimChat;
let giovanniPrivate: number;

beforeAll(async () => {
  rt = await createRuntime({
    dataDir: null,
    driveDir: null,
    stateFile: null,
    llmDelayMs: 0,
    pollMs: 30,
    telegram: { drainMs: false, sweepMs: false },
  });
  // Zeno acceso per il cliente pilota (come farebbe il Capo dalla scheda cliente)
  await call(as(U.giovanni), 'setClientAgent', WS, PILOT_CLIENT_ID, 'nick-fury', true);
}, 60_000);
afterAll(async () => {
  await rt.close();
});

describe('collegare persone e gruppo dall’app', () => {
  it('il telefono simulato ha un account per persona; il bot risponde nella privata', async () => {
    const capo = as(U.giovanni);
    const snap = await phone(capo);
    giovanniPrivate = snap.me.telegramUserId;
    expect(snap.botUsername).toBe('HqLabSimBot');
    expect(snap.chats).toHaveLength(1);
    expect((await phone(as(U.socio))).me.telegramUserId).not.toBe(giovanniPrivate);

    const link = await call<{ linked: boolean; canLink: boolean; botUsername: string }>(
      capo,
      'getMyTelegramLink',
      WS,
    );
    expect(link).toMatchObject({ linked: false, canLink: true, botUsername: 'HqLabSimBot' });
    const code = await call<{ code: string; deepLink: string; command: string }>(
      capo,
      'createTelegramUserCode',
      WS,
    );
    expect(code.deepLink).toBe(`https://t.me/HqLabSimBot?start=${code.code}`);
    expect(code.command).toBe(`/start ${code.code}`);
    const after = await send(capo, { chatId: giovanniPrivate, text: code.command });
    expect(lastBot(chatOf(after, giovanniPrivate)).text).toMatch(/^Fatto, Giovanni/);
    expect(await call<{ linked: boolean }>(capo, 'getMyTelegramLink', WS)).toMatchObject({ linked: true });
  });

  it('il Viewer non genera codici; il Capo vede tutti i collegamenti, gli altri il proprio', async () => {
    const e = await call(as(U.ospite), 'createTelegramUserCode', WS).catch((x) => x);
    expect(e).toBeInstanceOf(DataError);
    expect((e as DataError).code).toBe('forbidden');
    for (const [id, who] of [
      [U.socio, 'socio'],
      [U.operatore, 'operatore'],
    ] as const) {
      const s = as(id);
      const c = await call<{ command: string }>(s, 'createTelegramUserCode', WS);
      const p = await phone(s);
      await send(s, { chatId: p.me.telegramUserId, text: c.command });
      expect(who).toBeTruthy();
    }
    const links = await call<Array<{ userId: string; canUnlink: boolean }>>(
      as(U.giovanni),
      'listTelegramLinks',
      WS,
    );
    expect(links.map((l) => l.userId).sort()).toEqual([U.giovanni, U.operatore, U.socio].sort());
    const mine = await call<Array<{ userId: string; canUnlink: boolean }>>(
      as(U.operatore),
      'listTelegramLinks',
      WS,
    );
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ userId: U.operatore, canUnlink: true });
  });

  it('gruppo finto + codice dalla scheda cliente + /collega; l’Operatore non lega', async () => {
    const capo = as(U.giovanni);
    group = await call<TelegramSimChat>(capo, 'simulateTelegramNewGroup', WS, {
      title: 'Palestra Demo · HQ',
    });
    expect(group.chatId).toBeLessThan(0);
    const e = await call(as(U.operatore), 'createTelegramGroupCode', WS, PILOT_CLIENT_ID).catch((x) => x);
    expect((e as DataError).code).toBe('forbidden');
    const code = await call<{ command: string; deepLink: string }>(
      capo,
      'createTelegramGroupCode',
      WS,
      PILOT_CLIENT_ID,
    );
    expect(code.deepLink).toMatch(/\?startgroup=[0-9a-f]{20}$/);
    const snap = await send(capo, { chatId: group.chatId, text: code.command });
    await flush();
    const c = chatOf(await phone(capo), group.chatId);
    expect(lastBot(c).text).toMatch(/^Questo gruppo ora è di /);
    expect(c.linkedClientId).toBe(PILOT_CLIENT_ID);
    expect(snap.chats.length).toBe(2);
    const groups = await call<Array<{ clientId: string; canManage: boolean; isTopic: boolean }>>(
      as(U.operatore),
      'listTelegramGroups',
      WS,
      null,
    );
    expect(groups).toEqual([
      expect.objectContaining({ clientId: PILOT_CLIENT_ID, canManage: false, isTopic: false }),
    ]);
  });
});

describe('vocale → proposta → Vai → diretta', () => {
  it('"prepara le risposte alle recensioni": il computer trascrive, Giovanni preme Vai, Zeno parte come lui', async () => {
    const capo = as(U.giovanni);
    await until(async () => (await phone(capo)).transcriberOnline, 'trascrittore online');

    await send(capo, {
      chatId: group.chatId,
      voice: { seconds: 14, transcript: 'prepara le risposte alle recensioni' },
    });
    const proposal = await until(async () => {
      const m = botMessages(chatOf(await phone(capo), group.chatId)).find((x) =>
        x.text?.startsWith('Ho capito'),
      );
      return m ?? null;
    }, 'proposta dopo la trascrizione');
    expect(proposal.text).toMatch(/^Ho capito: «prepara le risposte alle recensioni»\. Lo passo a Zeno per /);
    expect(proposal.buttons.flat().map((b) => b.text)).toEqual(['Vai', 'Annulla']);
    // il job di trascrizione è chiuso e l'audio non resta
    const t = await rt.root.db.pg.query<{ status: string }>(
      `select status from public.job_queue where kind = 'transcription'`,
    );
    expect(t.rows.map((r) => r.status)).toEqual(['succeeded']);
    expect(rt.telegram.audio.size).toBe(0);

    // Vai dell'Operatore (non è suo e non è Capo): non vale. Quello di Giovanni, sì.
    const wrong = await press(as(U.operatore), {
      chatId: group.chatId,
      messageId: proposal.messageId,
      callbackData: buttonData(proposal, 'Vai'),
    });
    expect(wrong.toast).toBe('Non è tuo.');
    const ok = await press(capo, {
      chatId: group.chatId,
      messageId: proposal.messageId,
      callbackData: buttonData(proposal, 'Vai'),
    });
    expect(ok.toast).toBeNull();
    const job = await rt.root.db.pg.query<{
      kind: string;
      agent_slug: string;
      created_by: string;
      dedupe_key: string;
      payload: { instructions: string };
    }>(
      `select kind, agent_slug, created_by, target_device_id, dedupe_key, payload from public.job_queue where dedupe_key like 'telegram:order:%'`,
    );
    expect(job.rows).toHaveLength(1);
    // sul computer di Giovanni: la run nasce con le sue RLS, quello di un altro la rifiuterebbe
    expect(job.rows[0]).toMatchObject({
      agent_slug: 'nick-fury',
      created_by: U.giovanni,
      target_device_id: 'bf65b672-4ebf-4077-833d-eddbcd49ab67',
    });
    expect(job.rows[0]!.payload.instructions).toBe('prepara le risposte alle recensioni');
    // un secondo Vai non lancia due volte
    const again = await press(capo, {
      chatId: group.chatId,
      messageId: proposal.messageId,
      callbackData: buttonData(proposal, 'Vai'),
    });
    expect(again.toast).toBe('Già usato.');

    // la diretta: un solo messaggio di stato, modificato fino alla fine; poi "Fatto" o "Non riuscito"
    const status = await until(
      async () =>
        botMessages(chatOf(await phone(capo), group.chatId)).find((x) => x.text?.startsWith('Ordine di ')) ??
        null,
      'messaggio di stato',
    );
    expect(status.text).toMatch(/«prepara le risposte alle recensioni»/);
    await settle();
    await until(
      async () =>
        botMessages(chatOf(await phone(capo), group.chatId)).some((x) =>
          /^(Ordine concluso|Non riuscito)/.test(x.text ?? ''),
        ),
      'fine dell’ordine',
    );
    const final = botMessages(chatOf(await phone(capo), group.chatId));
    expect(final.filter((x) => x.text?.startsWith('Ordine di '))).toHaveLength(1);
    expect(final.find((x) => x.text?.startsWith('Ordine di '))!.text).toMatch(/Concluso alle/);
    // "Apri in Live" in locale è una riga di testo (Telegram non accetta pulsanti verso localhost)
    expect(final.find((x) => x.text?.startsWith('Ordine di '))!.buttons).toEqual([]);
    expect(final.find((x) => x.text?.startsWith('Ordine di '))!.text).toMatch(
      /Apri in Live: http:\/\/localhost/,
    );
  }, 60_000);

  it('vocale inoltrato e testo di un Viewer: nessuna proposta', async () => {
    const capo = as(U.giovanni);
    const before = Number(
      (
        await rt.root.db.pg.query<{ n: number }>(
          'select count(*)::int as n from public.telegram_order_proposals',
        )
      ).rows[0]!.n,
    );
    await send(capo, {
      chatId: group.chatId,
      voice: { seconds: 5, transcript: 'cancella tutto' },
      forwarded: true,
    });
    await send(capo, { chatId: group.chatId, text: '/ordine cancella tutto', forwarded: true });
    const after = Number(
      (
        await rt.root.db.pg.query<{ n: number }>(
          'select count(*)::int as n from public.telegram_order_proposals',
        )
      ).rows[0]!.n,
    );
    expect(after).toBe(before);
  });

  it('un testo con /ordine e un utente scelto (asUserId): parte come quella persona', async () => {
    const capo = as(U.giovanni);
    // il Capo usa il telefono dell'Operatore (solo simulazione, solo membri del workspace)
    const snap = await send(
      capo,
      { chatId: group.chatId, text: '/ordine lista dei concorrenti' },
      U.operatore,
    );
    expect(snap.me.firstName).not.toBe('Giovanni');
    const msg = await until(
      async () =>
        botMessages(chatOf(await phone(capo), group.chatId))
          .filter((x) => x.text?.startsWith('Ho capito: «lista'))
          .at(-1) ?? null,
      'proposta scritta',
    );
    await press(
      capo,
      { chatId: group.chatId, messageId: msg.messageId, callbackData: buttonData(msg, 'Vai') },
      U.operatore,
    );
    const row = (
      await rt.root.db.pg.query<{ created_by: string }>(
        `select created_by from public.job_queue where payload ->> 'instructions' = 'lista dei concorrenti'`,
      )
    ).rows;
    expect(row).toEqual([{ created_by: U.operatore }]);
    const stranger = await send(
      capo,
      { chatId: group.chatId, text: 'x' },
      '00000000-0000-4000-8000-0000000000ff',
    ).catch((e) => e);
    expect(stranger).toBeInstanceOf(DataError);
  }, 60_000);
});

describe('bozze dal gruppo', () => {
  const mkDraft = (title: string, level: 'action' | 'spend' = 'action'): Promise<Draft> =>
    rt.userStore(U.operatore).drafts.create({
      workspaceId: WS,
      runId: null,
      clientId: PILOT_CLIENT_ID,
      agentSlug: 'clark-kent',
      actionId: 'richiesta-recensione',
      level,
      isPublication: false,
      title,
      rationale: '',
      estimatedImpact: null,
      estimatedCostEur: level === 'spend' ? 5 : null,
      payload: {
        contactId: 'c_demo_118',
        testo: 'Ciao Giulia',
        controlli: { consenso_sms: 'sì (GHL)', dnd: 'no', ultima_richiesta_90gg: 'nessuna' },
        mcp: {
          operationId: 'send-a-new-message',
          params: { body: { type: 'SMS', contactId: 'c_demo_118', message: 'Ciao Giulia' } },
        },
      },
      originalPayload: null,
      diff: null,
      status: 'pending',
      decisionReason: null,
      createdBy: U.operatore,
      executedAt: null,
      executionResult: null,
      driveLinks: [],
      lockedBy: null,
      lockedUntil: null,
    });

  it('Approva con seconda conferma: la bozza passa da decideDraft come Giovanni; la spesa solo nell’app', async () => {
    const capo = as(U.giovanni);
    const groups = await call<Array<{ id: string }>>(capo, 'listTelegramGroups', WS, PILOT_CLIENT_ID);
    await call(capo, 'updateTelegramGroup', WS, groups[0]!.id, { notify: 'all', ordersPerHour: 20 });
    const draft = await mkDraft('Richiesta di recensione a Giulia');
    const spend = await mkDraft('Campagna Meta da 5 euro', 'spend');
    const ready = await until(
      async () =>
        botMessages(chatOf(await phone(capo), group.chatId)).find((x) =>
          x.text?.startsWith('Bozza pronta: Richiesta di recensione'),
        ) ?? null,
      'bozza pronta',
    );
    // in locale il link all'app è una riga di testo (Telegram rifiuta i pulsanti verso localhost)
    expect(ready.text).toContain("Apri nell'app: http://localhost:3100/approvazioni");
    expect(ready.buttons.flat().map((b) => b.text)).toEqual(['Approva', 'Rifiuta']);
    const spendMsg = await until(
      async () =>
        botMessages(chatOf(await phone(capo), group.chatId)).find((x) =>
          x.text?.startsWith('Bozza pronta: Campagna Meta'),
        ) ?? null,
      'bozza di spesa',
    );
    expect(spendMsg.text).toContain("Si approva solo nell'app.");
    expect(spendMsg.buttons.flat()).toEqual([]);

    await press(capo, {
      chatId: group.chatId,
      messageId: ready.messageId,
      callbackData: buttonData(ready, 'Approva'),
    });
    await flush();
    expect((await rt.service.drafts.get(draft.id))?.status).toBe('pending'); // serve la seconda conferma
    const confirm = botMessages(chatOf(await phone(capo), group.chatId))
      .filter((x) => x.text?.startsWith('Sicuro di approvare'))
      .at(-1)!;
    await press(capo, {
      chatId: group.chatId,
      messageId: confirm.messageId,
      callbackData: buttonData(confirm, 'Sì, approva'),
    });
    await flush();
    expect(['approved', 'executed']).toContain((await rt.service.drafts.get(draft.id))?.status);
    expect((await rt.service.drafts.get(draft.id))?.decidedBy).toBe(U.giovanni);
    const edited = botMessages(chatOf(await phone(capo), group.chatId)).find(
      (x) => x.messageId === ready.messageId,
    )!;
    expect(edited.text).toMatch(/Bozza approvata da Giovanni/);
    expect(edited.buttons).toEqual([]);
    expect((await rt.service.drafts.get(spend.id))?.status).toBe('pending');
  }, 30_000);
});

describe('scollegare', () => {
  it('il Capo scollega l’account di un altro; il gruppo si scollega dall’app con l’avviso nel gruppo', async () => {
    const capo = as(U.giovanni);
    await call(capo, 'unlinkTelegramMember', WS, U.operatore);
    expect(await call<{ linked: boolean }>(as(U.operatore), 'getMyTelegramLink', WS)).toMatchObject({
      linked: false,
    });
    const e = await call(as(U.operatore), 'unlinkTelegramMember', WS, U.socio).catch((x) => x);
    expect((e as DataError).code).toBe('forbidden');

    const groups = await call<Array<{ id: string }>>(capo, 'listTelegramGroups', WS, null);
    await call(capo, 'unlinkTelegramGroup', WS, groups[0]!.id);
    await flush();
    expect(lastBot(chatOf(await phone(capo), group.chatId)).text).toMatch(/^Gruppo scollegato da /);
    expect(await call<unknown[]>(capo, 'listTelegramGroups', WS, null)).toHaveLength(0);
  });

  it('i metodi del bot non sono chiamabili dal browser', async () => {
    const e = await call(as(U.giovanni), 'orderForTelegram', WS, {}).catch((x) => x);
    expect((e as DataError).code).toBe('invalid');
  });
});

describe('update che finisce con errore (come il 5xx del webhook)', () => {
  it('il telefono simulato lo mostra come errore e il messaggio si può rimandare', async () => {
    const { SimPhone } = await import('./telegram/sim-phone.ts');
    const { PgGateway } = await import('@hq/db/pglite');
    const { FakeTelegramApi, UpdateFactory } = await import('@hq/core');
    const api = new FakeTelegramApi();
    let outcome: { status: string } = { status: 'error' };
    const bot = { handleUpdate: async () => outcome } as never;
    const phone = new SimPhone({
      api,
      updates: new UpdateFactory({ messageIds: (c) => api.allocateMessageId(c) }),
      bot,
      gateway: new PgGateway(rt.root.db, null),
    });
    const me = (await phone.accountOf(WS, U.giovanni)).telegramUserId;
    const err = await phone.send(WS, U.giovanni, { chatId: me, text: 'ciao' }).catch((e) => e);
    expect(err).toBeInstanceOf(DataError);
    expect((err as DataError).message).toMatch(/riprova/);
    outcome = { status: 'handled' };
    await expect(phone.send(WS, U.giovanni, { chatId: me, text: 'ciao' })).resolves.toBeUndefined();
  });
});
