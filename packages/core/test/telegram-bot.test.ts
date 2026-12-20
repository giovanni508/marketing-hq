import { describe, expect, it, vi } from 'vitest';
import {
  FakeTelegramApi,
  MemoryVoiceAudioStore,
  TelegramApiError,
  TelegramBot,
  type TelegramPersonActions,
  UpdateFactory,
} from '../src/index.ts';
import {
  CLIENT,
  GROUP_ID,
  item,
  PROPOSAL_ID,
  proposal,
  STATUS_ID,
  statusMessage,
  stubReader,
  stubStore,
  USER,
  WS,
} from './telegram-stubs.ts';

/**
 * Il bot con uno store "vuoto" (nessun DB): qui si prova ciò che decide il bot da solo — cosa ignorare, cosa non
 * toccare mai, come si comporta la coda. I flussi con il DB vero sono in `packages/db/test/telegram-bot.test.ts`.
 */
const GROUP = { id: -1001, type: 'supergroup' as const, title: 'G' };
const ADA = { id: 7001, firstName: 'Ada' };

function setup(over: Parameters<typeof stubStore>[0] = {}) {
  const store = stubStore(over);
  const api = new FakeTelegramApi({ botUsername: 'ProvaBot' });
  const audio = new MemoryVoiceAudioStore();
  const actions: TelegramPersonActions = {
    orderToFury: vi.fn(async () => ({ ok: true as const, jobId: 'j' })),
    decideDraft: vi.fn(async () => ({ ok: true as const })),
    enableAgentForClient: vi.fn(async () => ({ ok: true as const })),
  };
  const bot = new TelegramBot({ store, api, audio, actions, appUrl: 'https://hq.example.test' });
  return { store, api, audio, actions, bot, up: new UpdateFactory() };
}

describe('cosa il bot ignora senza toccare il DB oltre all’idempotenza', () => {
  it.each([
    ['inoltrato', { forwarded: true }],
    ['via bot', { viaBot: true }],
    ['come gruppo', { senderChat: true }],
  ])('un ordine %s non diventa mai una proposta', async (_name, flag) => {
    const { bot, store, up } = setup();
    const out = await bot.handleUpdate(
      up.message({ chat: GROUP, from: ADA, text: '/ordine fai X', ...flag }),
    );
    expect(out.status).toBe('ignored');
    expect(store.links.resolveSender).not.toHaveBeenCalled();
    expect(store.proposals.create).not.toHaveBeenCalled();
    expect(store.outbox.enqueueNotice).not.toHaveBeenCalled();
  });

  it('un bot non è una persona; nemmeno un canale', async () => {
    const { bot, store, up } = setup();
    expect(
      (await bot.handleUpdate(up.message({ chat: GROUP, from: { ...ADA, isBot: true }, text: '/ordine X' })))
        .status,
    ).toBe('ignored');
    expect(
      (
        await bot.handleUpdate(
          up.message({ chat: { id: -2, type: 'channel' }, from: ADA, text: '/ordine X' }),
        )
      ).status,
    ).toBe('ignored');
    expect(store.proposals.create).not.toHaveBeenCalled();
  });

  it('un voice inoltrato non va a scaricare nulla', async () => {
    const { bot, store, api, up } = setup();
    await bot.handleUpdate(
      up.message({ chat: GROUP, from: ADA, voice: { fileId: 'f', seconds: 3 }, forwarded: true }),
    );
    expect(store.proposals.create).not.toHaveBeenCalled();
    expect(api.calls).toHaveLength(0);
  });

  it('chiacchiere, menzioni a metà frase e comandi di un altro bot: niente', async () => {
    const { bot, store, up } = setup();
    for (const text of ['ciao a tutti', 'ho sentito @ProvaBot ieri', '/ordine@AltroBot fai X', '/boh', '']) {
      const out = await bot.handleUpdate(up.message({ chat: GROUP, from: ADA, text }));
      expect(out.status, text).toBe('ignored');
    }
    expect(store.proposals.create).not.toHaveBeenCalled();
  });

  it('un update già visto non si rilavora; uno non supportato si registra e basta', async () => {
    const { bot, store, up } = setup();
    store.updates.record.mockResolvedValueOnce(false);
    expect(await bot.handleUpdate(up.message({ chat: GROUP, from: ADA, text: '/ordine X' }))).toEqual({
      status: 'duplicate',
    });
    expect(store.proposals.create).not.toHaveBeenCalled();
    expect(await bot.handleUpdate({ update_id: 77, edited_message: { text: 'x' } })).toMatchObject({
      status: 'ignored',
    });
    expect(store.updates.record).toHaveBeenLastCalledWith(77, 'other');
  });

  describe('codici di collegamento (revisione di feat/telegram-vero)', () => {
    const PRIVATE = { id: 7001, type: 'private' as const };
    const GOOD = 'a1b2c3d4e5f60718293a';

    it.each([
      ['/start abc\u0000def', PRIVATE, ADA],
      ['/collega abc\u0000', GROUP, ADA],
      ['/ordine fai\u0000 X', GROUP, ADA],
    ])(
      'un U+0000 nel testo (%j) rende l’update invalido: il DB non viene toccato',
      async (text, chat, from) => {
        const { bot, store, up } = setup();
        const out = await bot.handleUpdate(up.message({ chat, from, text }));
        expect(out.status).toBe('invalid');
        expect(store.links.consumeUserCode).not.toHaveBeenCalled();
        expect(store.groups.consumeGroupCode).not.toHaveBeenCalled();
        expect(store.proposals.create).not.toHaveBeenCalled();
      },
    );

    it('U+0000 nel nome o nel titolo del gruppo: invalido', async () => {
      const { bot, store, up } = setup();
      expect(
        (
          await bot.handleUpdate(
            up.message({ chat: PRIVATE, from: { id: 7001, firstName: 'Ad\u0000a' }, text: `/start ${GOOD}` }),
          )
        ).status,
      ).toBe('invalid');
      expect(
        (
          await bot.handleUpdate(
            up.message({ chat: { ...GROUP, title: 'G\u0000' }, from: ADA, text: `/collega ${GOOD}` }),
          )
        ).status,
      ).toBe('invalid');
      expect(store.links.consumeUserCode).not.toHaveBeenCalled();
      expect(store.groups.consumeGroupCode).not.toHaveBeenCalled();
    });

    it('un codice che non ha la forma giusta non arriva al DB e l’avviso è uno solo al minuto', async () => {
      const { bot, store, up } = setup();
      for (const code of ['abc', 'zzzzzzzzzzzzzzzzzzzz', `${GOOD}0`])
        await bot.handleUpdate(up.message({ chat: PRIVATE, from: ADA, text: `/start ${code}` }));
      await bot.handleUpdate(up.message({ chat: GROUP, from: ADA, text: '/collega tanto' }));
      expect(store.links.consumeUserCode).not.toHaveBeenCalled();
      expect(store.groups.consumeGroupCode).not.toHaveBeenCalled();
      const keys = (store.outbox.enqueueNotice.mock.calls as unknown as Array<[unknown]>).map(
        (c) => (c[0] as { dedupeKey?: string }).dedupeKey,
      );
      expect(keys).toHaveLength(4);
      expect(new Set(keys).size).toBe(1);
      expect(keys[0]).toMatch(/^code_format:7001:/);
    });

    it('un codice giusto arriva al DB', async () => {
      const { bot, store, up } = setup();
      await bot.handleUpdate(up.message({ chat: PRIVATE, from: ADA, text: `/start ${GOOD}` }));
      expect(store.links.consumeUserCode).toHaveBeenCalledTimes(1);
    });

    it('oltre il limite di tentativi l’avviso "troppi tentativi" ha una chiave all’ora: 40 /start sbagliati = una riga', async () => {
      const { bot, store, up } = setup();
      store.links.consumeUserCode.mockResolvedValue({
        status: 'rate_limited',
        workspaceId: null,
        userId: null,
      } as never);
      store.groups.consumeGroupCode.mockResolvedValue({
        status: 'rate_limited',
        groupId: null,
        clientId: null,
        workspaceId: null,
      } as never);
      for (let i = 0; i < 20; i++)
        await bot.handleUpdate(up.message({ chat: PRIVATE, from: ADA, text: `/start ${GOOD}` }));
      for (let i = 0; i < 20; i++)
        await bot.handleUpdate(up.message({ chat: GROUP, from: ADA, text: `/collega ${GOOD}` }));
      const calls = (store.outbox.enqueueNotice.mock.calls as unknown as Array<[unknown]>).map(
        (c) => c[0] as { notice: string; dedupeKey?: string },
      );
      expect(calls).toHaveLength(40);
      expect(calls.every((c) => c.notice === 'code_rate_limited')).toBe(true);
      expect(new Set(calls.map((c) => c.dedupeKey))).toEqual(
        new Set([expect.stringMatching(/^code_rate_limited:7001:\d{4}-/)]),
      );
    });
  });

  it('un errore interno non esce dal bot e non porta segreti', async () => {
    const lines: string[] = [];
    const store = stubStore();
    store.links.resolveSender.mockRejectedValueOnce(
      new Error('fallito: https://api.telegram.org/bot123456789:AAEhBP0av18_N6MZSa5LQJEbvZOv7Fyk3Q8/x'),
    );
    const bot = new TelegramBot({
      store,
      api: new FakeTelegramApi(),
      audio: new MemoryVoiceAudioStore(),
      actions: { orderToFury: vi.fn(), decideDraft: vi.fn(), enableAgentForClient: vi.fn() },
      onLog: (l) => lines.push(l),
    });
    const out = await bot.handleUpdate(
      new UpdateFactory().message({ chat: GROUP, from: ADA, text: '/ordine X' }),
    );
    expect(out.status).toBe('error');
    expect(JSON.stringify(out) + lines.join('\n')).not.toMatch(/AAEhBP0av18|api\.telegram\.org/);
  });
});

describe('decisioni sul gruppo', () => {
  it('Vai lancia con la chiave anti-doppione e registra il job; il rifiuto dell’app diventa il motivo', async () => {
    const t = setup();
    const claim = {
      status: 'ok' as const,
      kind: 'order_go' as const,
      workspaceId: WS,
      userId: USER,
      role: 'capo' as const,
      clientId: CLIENT,
      proposalId: PROPOSAL_ID,
      draftId: null,
    };
    t.store.actions.claim.mockResolvedValue(claim);
    const cb = () => t.up.callback({ chat: GROUP, from: ADA, messageId: 3, data: `hq:${'a'.repeat(32)}` });
    await t.bot.handleUpdate(cb());
    expect(t.actions.orderToFury).toHaveBeenCalledWith(USER, {
      workspaceId: WS,
      clientId: CLIENT,
      text: 'prepara gli annunci di Natale',
      dedupeKey: `telegram:order:${'a'.repeat(32)}`,
    });
    expect(t.store.proposals.finishLaunch).toHaveBeenCalledWith(PROPOSAL_ID, { jobId: 'j' });
    vi.mocked(t.actions.orderToFury).mockResolvedValueOnce({
      ok: false,
      reason: 'Zeno è spento per questo cliente',
    });
    await t.bot.handleUpdate(cb());
    expect(t.store.proposals.finishLaunch).toHaveBeenLastCalledWith(PROPOSAL_ID, {
      error: 'Zeno è spento per questo cliente',
    });
    // esito ignoto (eccezione): resta in lancio, lo riprende telegram_sweep
    vi.mocked(t.actions.orderToFury).mockRejectedValueOnce(new Error('rete'));
    await t.bot.handleUpdate(cb());
    expect(t.store.proposals.finishLaunch).toHaveBeenCalledTimes(2);
  });

  it('una pulsante che non è di HQ Lab o malformato non tocca il DB', async () => {
    const t = setup();
    for (const data of ['altro:1', 'hq:corto', undefined])
      expect(
        (
          await t.bot.handleUpdate(
            t.up.callback({ chat: GROUP, from: ADA, messageId: 1, data: data as string }),
          )
        ).status,
      ).toBe('ignored');
    expect(t.store.actions.claim).not.toHaveBeenCalled();
  });

  it('Approva una bozza di spesa: mai, anche se il DB per errore dicesse ok', async () => {
    const t = setup({
      views: stubReader({
        draft: async () => ({
          draftId: 'd',
          title: 'Spesa',
          agentSlug: 'a',
          heroName: 'K',
          clientName: null,
          requiresCapo: true,
          status: 'pending',
          decidedByName: null,
          decisionReason: null,
        }),
      }),
    });
    t.store.actions.claim.mockResolvedValue({
      status: 'ok',
      kind: 'draft_approve_confirm',
      workspaceId: WS,
      userId: USER,
      role: 'capo',
      clientId: CLIENT,
      proposalId: null,
      draftId: '55555555-5555-4555-8555-555555555555',
    });
    await t.bot.handleUpdate(
      t.up.callback({ chat: GROUP, from: ADA, messageId: 1, data: `hq:${'b'.repeat(32)}` }),
    );
    expect(t.actions.decideDraft).not.toHaveBeenCalled();
    // e chi preme un pulsante non autorizzato su una spesa riceve "solo nell'app"
    t.store.actions.claim.mockResolvedValue({
      status: 'not_allowed',
      kind: 'draft_approve',
      workspaceId: WS,
      userId: USER,
      role: 'manager',
      clientId: CLIENT,
      proposalId: null,
      draftId: '55555555-5555-4555-8555-555555555555',
    });
    await t.bot.handleUpdate(
      t.up.callback({ chat: GROUP, from: ADA, messageId: 1, data: `hq:${'c'.repeat(32)}` }),
    );
    expect(t.store.outbox.enqueueCallbackAnswer).toHaveBeenLastCalledWith(
      expect.objectContaining({ notice: 'only_in_app' }),
    );
  });

  it('se finishLaunch rifiuta il job (non è il lancio di questo ordine) la proposta fallisce, non resta in lancio', async () => {
    const t = setup();
    t.store.actions.claim.mockResolvedValue({
      status: 'ok',
      kind: 'order_go',
      workspaceId: WS,
      userId: USER,
      role: 'capo',
      clientId: CLIENT,
      proposalId: PROPOSAL_ID,
      draftId: null,
    });
    t.store.proposals.finishLaunch.mockRejectedValueOnce(
      new Error('il job non è il lancio di questo ordine'),
    );
    const out = await t.bot.handleUpdate(
      t.up.callback({ chat: GROUP, from: ADA, messageId: 3, data: `hq:${'d'.repeat(32)}` }),
    );
    expect(out.status).toBe('handled');
    expect(t.store.proposals.finishLaunch).toHaveBeenCalledTimes(2);
    expect(t.store.proposals.finishLaunch).toHaveBeenLastCalledWith(PROPOSAL_ID, {
      error: expect.stringMatching(/rimanda/),
    });
    // la chiave non si prevede dall'id della proposta: deriva dal token del Vai
    expect(t.actions.orderToFury).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ dedupeKey: `telegram:order:${'d'.repeat(32)}` }),
    );
  });

  it('un testo con caratteri nascosti non parte mai, anche se il DB lo avesse lasciato passare', async () => {
    const t = setup();
    t.store.actions.claim.mockResolvedValue({
      status: 'ok',
      kind: 'order_go',
      workspaceId: WS,
      userId: USER,
      role: 'capo',
      clientId: CLIENT,
      proposalId: PROPOSAL_ID,
      draftId: null,
    });
    for (const text of ['fai X\u{E0041}', 'fai X\u202Ey', 'fa\u00ADi', 'fai\u0085X', 'fai\u2066X']) {
      t.store.proposals.get.mockResolvedValueOnce(proposal({ text }));
      await t.bot.handleUpdate(
        t.up.callback({ chat: GROUP, from: ADA, messageId: 3, data: `hq:${'e'.repeat(32)}` }),
      );
    }
    expect(t.actions.orderToFury).not.toHaveBeenCalled();
    expect(t.store.proposals.finishLaunch).toHaveBeenCalledTimes(5);
    expect(t.store.proposals.finishLaunch).toHaveBeenLastCalledWith(PROPOSAL_ID, {
      error: expect.stringMatching(/nascosti/),
    });
  });

  it('se non si riesce a leggere la bozza, non si decide da Telegram', async () => {
    const t = setup({
      views: stubReader({
        draft: async () => {
          throw new Error('db giù');
        },
      }),
    });
    t.store.actions.claim.mockResolvedValue({
      status: 'ok',
      kind: 'draft_approve_confirm',
      workspaceId: WS,
      userId: USER,
      role: 'capo',
      clientId: CLIENT,
      proposalId: null,
      draftId: '55555555-5555-4555-8555-555555555555',
    });
    await t.bot.handleUpdate(
      t.up.callback({ chat: GROUP, from: ADA, messageId: 1, data: `hq:${'f'.repeat(32)}` }),
    );
    expect(t.actions.decideDraft).not.toHaveBeenCalled();
  });

  it("un errore interno dimentica l'update (si può rimandare); un testo con caratteri nascosti ha il suo avviso", async () => {
    const t = setup();
    const forget = vi.fn(async () => undefined);
    (t.store as unknown as { updateRetry: { forget: typeof forget } }).updateRetry = { forget };
    t.store.links.resolveSender.mockRejectedValueOnce(new Error('rete'));
    const u = t.up.message({ chat: GROUP, from: ADA, text: '/ordine X' });
    expect((await t.bot.handleUpdate(u)).status).toBe('error');
    expect(forget).toHaveBeenCalledWith(u.update_id);
    t.store.proposals.create.mockResolvedValueOnce({ status: 'invalid_text', proposal: null });
    await t.bot.handleUpdate(t.up.message({ chat: GROUP, from: ADA, text: '/ordine fai X' }));
    expect(t.store.outbox.enqueueNotice).toHaveBeenLastCalledWith(
      expect.objectContaining({ notice: 'order_invalid_text' }),
    );
    // migrazione verso una chat già legata: niente errore, nessun legame spostato
    t.store.groups.migrateChat.mockResolvedValueOnce(-1);
    expect(
      await t.bot.handleUpdate(t.up.message({ chat: GROUP, from: ADA, migrateToChatId: -5 })),
    ).toMatchObject({ status: 'ignored' });
  });
});

describe('coda in uscita', () => {
  const drainWith = async (error: TelegramApiError | Error, kind: 'send' | 'edit' = 'send', attempts = 1) => {
    const t = setup();
    t.store.outbox.claim.mockResolvedValue([
      item({
        method: kind,
        targetMessageId: kind === 'edit' ? 5 : null,
        attempts,
        intent: { type: 'notice', notice: 'help' },
      }),
    ]);
    t.api.failNext(kind === 'send' ? 'sendMessage' : 'editMessageText', error as TelegramApiError);
    const report = await t.bot.drainOutbox();
    return { t, report, result: t.store.outbox.complete.mock.calls[0]![1] };
  };

  it('429: riprova dopo retry_after; rete: attesa crescente; 403: bot tolto (gruppo scollegato)', async () => {
    expect((await drainWith(new TelegramApiError('rate_limited', 'x', 7))).result).toMatchObject({
      outcome: 'retry',
      retryAfterSeconds: 7,
    });
    expect((await drainWith(new TelegramApiError('network', 'x'), 'send', 1)).result).toMatchObject({
      outcome: 'retry',
      retryAfterSeconds: 5,
    });
    expect((await drainWith(new TelegramApiError('network', 'x'), 'send', 3)).result).toMatchObject({
      outcome: 'retry',
      retryAfterSeconds: 20,
    });
    expect((await drainWith(new TelegramApiError('forbidden', 'x'))).result).toMatchObject({
      outcome: 'failed',
      forbidden: true,
    });
    expect((await drainWith(new TelegramApiError('bad_request', 'x'))).result).toMatchObject({
      outcome: 'failed',
      forbidden: false,
    });
    expect((await drainWith(new TelegramApiError('message_gone', 'x'), 'edit')).result).toMatchObject({
      outcome: 'dropped',
    });
    expect((await drainWith(new TelegramApiError('not_modified', 'x'), 'edit')).result).toMatchObject({
      outcome: 'sent',
    });
    expect((await drainWith(new Error('boom'))).result).toMatchObject({
      outcome: 'failed',
      forbidden: false,
    });
  });

  it('le risposte ai tocchi partono, un testo di stato invariato non si rimanda, la modifica attende il primo invio', async () => {
    const t = setup({ views: stubReader() });
    t.store.outbox.claim.mockResolvedValue([
      item({
        method: 'answer_callback',
        chatId: 5,
        intent: { type: 'callback_answer', callbackQueryId: 'q9', notice: 'action_used' },
      }),
    ]);
    expect((await t.bot.drainOutbox()).answered).toBe(1);
    expect(t.api.answers).toEqual([{ callbackQueryId: 'q9', text: 'Già usato.', showAlert: false }]);

    // stato già mostrato con lo stesso testo: niente modifica
    const first = await (async () => {
      const probe = setup();
      probe.store.outbox.claim.mockResolvedValue([
        item({ intent: { type: 'status', statusMessageId: STATUS_ID } }),
      ]);
      await probe.bot.drainOutbox();
      return probe.store.outbox.complete.mock.calls[0]![2] as string;
    })();
    const same = setup();
    same.store.statusMessages.get.mockResolvedValue(statusMessage({ textHash: first }));
    same.store.outbox.claim.mockResolvedValue([
      item({ method: 'edit', intent: { type: 'status', statusMessageId: STATUS_ID } }),
    ]);
    expect((await same.bot.drainOutbox()).dropped).toBe(1);
    expect(same.api.messages).toHaveLength(0);

    const early = setup();
    early.store.statusMessages.get.mockResolvedValue(statusMessage({ telegramMessageId: null }));
    early.store.outbox.claim.mockResolvedValue([
      item({ method: 'edit', intent: { type: 'status', statusMessageId: STATUS_ID } }),
    ]);
    expect((await early.bot.drainOutbox()).retried).toBe(1);
  });

  it('un messaggio con lo stato cambiato nel frattempo si scarta; la proposta ha sempre un riferimento al messaggio originale', async () => {
    const t = setup({
      views: stubReader({
        proposal: async () => ({
          proposal: proposal({ status: 'cancelled' }),
          clientName: 'X',
          requesterName: 'Y',
          confirmerName: null,
        }),
      }),
    });
    t.store.outbox.claim.mockResolvedValue([
      item({ intent: { type: 'order_proposal', proposalId: PROPOSAL_ID } }),
    ]);
    expect((await t.bot.drainOutbox()).dropped).toBe(1);
    const ok = setup();
    ok.store.outbox.claim.mockResolvedValue([
      item({
        replyToMessageId: 77,
        chatId: -1001,
        messageThreadId: 4,
        intent: { type: 'notice', notice: 'help' },
      }),
    ]);
    await ok.bot.drainOutbox();
    expect(ok.api.messages[0]).toMatchObject({ chatId: -1001, messageThreadId: 4, replyToMessageId: 77 });
    expect(GROUP_ID).toBeTruthy();
  });
});
