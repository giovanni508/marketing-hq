import { describe, expect, it, vi } from 'vitest';
import {
  FakeTelegramApi,
  MemoryVoiceAudioStore,
  type RenderContext,
  renderOutboxItem,
  TELEGRAM_SINGLE_USE_ACTIONS,
  TELEGRAM_ZENO_SLUG,
  type TelegramActionClaim,
  TelegramActionKind,
  TelegramBot,
  TelegramLaunchRefusal,
  TelegramOutboxIntent,
  type TelegramPersonActions,
  UpdateFactory,
} from '../src/index.ts';
import {
  CLIENT,
  item,
  PROPOSAL_ID,
  proposal,
  stubReader,
  stubStore,
  tokenOf,
  USER,
  WS,
} from './telegram-stubs.ts';

/**
 * [Accendi Zeno] nel bot e nella resa (contratti 1.7, decisione 204), senza DB: cosa passa il bot al DB e alla persona,
 * cosa risponde a chi non può, cosa scrive. Il flusso con il DB vero è in `packages/db/test/telegram-accendi-zeno.test.ts`.
 */
const GROUP = { id: -1001, type: 'supergroup' as const, title: 'G' };
const ADA = { id: 7001, firstName: 'Ada' };
const TOKEN = 'f'.repeat(32);

function setup() {
  const store = stubStore();
  const api = new FakeTelegramApi({ botUsername: 'ProvaBot' });
  const actions: TelegramPersonActions = {
    orderToFury: vi.fn(async () => ({ ok: true as const, jobId: 'j' })),
    decideDraft: vi.fn(async () => ({ ok: true as const })),
    enableAgentForClient: vi.fn(async () => ({ ok: true as const })),
  };
  const bot = new TelegramBot({ store, api, audio: new MemoryVoiceAudioStore(), actions });
  const up = new UpdateFactory();
  const tap = () =>
    bot.handleUpdate(up.callback({ chat: GROUP, from: ADA, messageId: 3, data: `hq:${TOKEN}` }));
  const claim = (patch: Partial<TelegramActionClaim>): TelegramActionClaim => ({
    status: 'ok',
    kind: 'zeno_enable_confirm',
    workspaceId: WS,
    userId: USER,
    role: 'manager',
    clientId: CLIENT,
    proposalId: PROPOSAL_ID,
    draftId: null,
    ...patch,
  });
  return { store, api, actions, bot, tap, claim };
}

describe('contratti 1.7: [Accendi Zeno]', () => {
  it('tre tipi di pulsante nuovi; Sì e No monouso, Accendi no (ognuno ha la sua conferma)', () => {
    expect(TelegramActionKind.options).toEqual(
      expect.arrayContaining(['zeno_enable', 'zeno_enable_confirm', 'zeno_enable_cancel']),
    );
    expect(TELEGRAM_SINGLE_USE_ACTIONS).toEqual(
      expect.arrayContaining(['zeno_enable_confirm', 'zeno_enable_cancel']),
    );
    expect(TELEGRAM_SINGLE_USE_ACTIONS).not.toContain('zeno_enable');
    expect(TELEGRAM_ZENO_SLUG).toBe('nick-fury');
    expect(TelegramLaunchRefusal.options).toEqual(['agent_off_for_client']);
  });

  it('l’intento zeno_enable: passi noti, proposta obbligatoria', () => {
    for (const step of ['ask', 'enabled', 'cancelled', 'failed', 'offer_closed'])
      expect(
        TelegramOutboxIntent.safeParse({
          type: 'zeno_enable',
          proposalId: PROPOSAL_ID,
          step,
          forUserId: USER,
        }).success,
      ).toBe(true);
    expect(
      TelegramOutboxIntent.safeParse({
        type: 'zeno_enable',
        proposalId: PROPOSAL_ID,
        step: 'spegni',
        forUserId: null,
      }).success,
    ).toBe(false);
    expect(
      TelegramOutboxIntent.safeParse({ type: 'zeno_enable', step: 'ask', forUserId: null }).success,
    ).toBe(false);
  });
});

describe('il bot', () => {
  it('Vai rifiutato con "Zeno spento": il motivo arriva al DB, che decide se offrire il pulsante', async () => {
    const t = setup();
    t.store.actions.claim.mockResolvedValue(t.claim({ kind: 'order_go', role: 'capo' }));
    vi.mocked(t.actions.orderToFury).mockResolvedValueOnce({
      ok: false,
      reason: 'Zeno è spento per Palestra Demo',
      refusal: 'agent_off_for_client',
    });
    await t.tap();
    expect(t.store.proposals.finishLaunch).toHaveBeenCalledWith(PROPOSAL_ID, {
      error: 'Zeno è spento per Palestra Demo',
      refusal: 'agent_off_for_client',
    });
    expect(t.actions.enableAgentForClient).not.toHaveBeenCalled();
  });

  it('[Accendi Zeno] da chi non è collegato o non ha il ruolo: "Solo il Capo o il Manager del cliente"', async () => {
    const t = setup();
    for (const status of ['not_allowed', 'not_linked'] as const) {
      t.store.actions.claim.mockResolvedValueOnce(
        t.claim({ status, kind: 'zeno_enable', role: 'operatore' }),
      );
      await t.tap();
      expect(t.store.outbox.enqueueCallbackAnswer).toHaveBeenLastCalledWith(
        expect.objectContaining({ notice: 'zeno_only_managers' }),
      );
    }
    // il Sì di un altro resta "non è tuo"
    t.store.actions.claim.mockResolvedValueOnce(t.claim({ status: 'not_allowed' }));
    await t.tap();
    expect(t.store.outbox.enqueueCallbackAnswer).toHaveBeenLastCalledWith(
      expect.objectContaining({ notice: 'action_not_yours' }),
    );
    expect(t.actions.enableAgentForClient).not.toHaveBeenCalled();
    expect(t.store.proposals.finishZenoEnable).not.toHaveBeenCalled();
  });

  it('[Accendi Zeno] autorizzato: la conferma la mette in coda il DB, il bot non accende nulla', async () => {
    const t = setup();
    t.store.actions.claim.mockResolvedValue(t.claim({ kind: 'zeno_enable' }));
    expect(await t.tap()).toMatchObject({ status: 'handled', what: 'action_zeno_enable' });
    expect(t.actions.enableAgentForClient).not.toHaveBeenCalled();
    expect(t.store.outbox.enqueueCallbackAnswer).toHaveBeenLastCalledWith(
      expect.objectContaining({ notice: null }),
    );
  });

  it('[Sì]: Zeno si accende COME chi ha premuto, per il cliente della proposta, poi il DB ripropone', async () => {
    const t = setup();
    t.store.actions.claim.mockResolvedValue(t.claim({}));
    expect(await t.tap()).toMatchObject({ status: 'handled', what: 'zeno_enabled' });
    expect(t.actions.enableAgentForClient).toHaveBeenCalledWith(USER, {
      workspaceId: WS,
      clientId: CLIENT,
      agentSlug: 'nick-fury',
    });
    expect(t.store.proposals.finishZenoEnable).toHaveBeenCalledWith(TOKEN, { ok: true });
  });

  it('[Sì] rifiutato dall’app (o eccezione): il motivo solo a chi ha premuto, il DB chiude la conferma', async () => {
    const t = setup();
    t.store.actions.claim.mockResolvedValue(t.claim({}));
    vi.mocked(t.actions.enableAgentForClient).mockResolvedValueOnce({ ok: false, reason: 'Fallo dall’app.' });
    expect(await t.tap()).toMatchObject({ what: 'zeno_enable_failed' });
    expect(t.store.proposals.finishZenoEnable).toHaveBeenLastCalledWith(TOKEN, { error: 'Fallo dall’app.' });
    expect(t.api.answers.at(-1)).toMatchObject({ text: 'Fallo dall’app.', showAlert: true });

    vi.mocked(t.actions.enableAgentForClient).mockRejectedValueOnce(
      new Error('rete giù https://api.telegram.org/bot123456789:AAEhBP0av18_N6MZSa5LQJEbvZOv7Fyk3Q8/x'),
    );
    expect(await t.tap()).toMatchObject({ what: 'zeno_enable_failed' });
    expect(JSON.stringify(t.api.answers.at(-1))).not.toMatch(/AAEhBP0av18/);
    // un'eccezione non arriva mai a chi ha premuto: frase fissa, il dettaglio solo nel log (e al DB come errore)
    expect(t.api.answers.at(-1)?.text).toBe("Non sono riuscito ad accenderlo: riprova o fallo dall'app.");
    expect(t.store.proposals.finishZenoEnable).toHaveBeenLastCalledWith(TOKEN, {
      error: "Non sono riuscito ad accenderlo: riprova o fallo dall'app.",
    });
  });

  it('[Sì] accettato dall’app ma il DB non ripropone (Zeno ancora spento): non è andata', async () => {
    const t = setup();
    t.store.actions.claim.mockResolvedValue(t.claim({}));
    t.store.proposals.finishZenoEnable.mockResolvedValueOnce(proposal({ status: 'failed' }));
    expect(await t.tap()).toMatchObject({ what: 'zeno_enable_failed' });
    expect(t.api.answers.at(-1)?.text).toMatch(/ancora spento/);
  });

  it('[Sì] senza cliente nel tocco: nessuna accensione', async () => {
    const t = setup();
    t.store.actions.claim.mockResolvedValue(t.claim({ clientId: null }));
    await t.tap();
    expect(t.actions.enableAgentForClient).not.toHaveBeenCalled();
  });
});

describe('la resa', () => {
  const NOW = new Date('2026-12-19T09:42:00Z');
  const failed = proposal({
    status: 'failed',
    failureReason: 'Zeno (Nick Fury) è spento per Palestra Demo: accendilo dalla scheda cliente',
  });
  const ctx = (
    actions: Awaited<ReturnType<RenderContext['reader']['actionsOf']>>,
    p = failed,
  ): RenderContext => ({
    reader: stubReader({
      actionsOf: async () => actions,
      proposal: async () => ({
        proposal: p,
        clientName: 'Palestra Demo',
        requesterName: 'Ada',
        confirmerName: null,
      }),
      personName: async () => 'Giovanni',
    }),
    appUrl: null,
    now: () => NOW,
  });
  const enable = (expiresAt = '2026-12-19T10:12:00Z', usedAt: string | null = null) => [
    { token: tokenOf(7), kind: 'zeno_enable' as const, usedAt, expiresAt },
  ];
  const outcome = item({ method: 'edit', intent: { type: 'order_outcome', proposalId: PROPOSAL_ID } });

  it('"Non partito" con [Accendi Zeno] solo se il pulsante è legato, valido e non usato', async () => {
    const r = await renderOutboxItem(outcome, ctx(enable()));
    expect(r?.text).toBe(
      'Non partito: Zeno (Nick Fury) è spento per Palestra Demo: accendilo dalla scheda cliente\nIl Capo o il Manager del cliente può accenderlo da qui.',
    );
    expect(r?.buttons).toEqual([[{ kind: 'callback', text: 'Accendi Zeno', data: `hq:${tokenOf(7)}` }]]);
    for (const a of [[], enable('2026-12-19T09:00:00Z'), enable(undefined, '2026-12-19T09:40:00Z')]) {
      const x = await renderOutboxItem(outcome, ctx(a));
      expect(x?.buttons).toEqual([]);
      expect(x?.text).not.toMatch(/accenderlo da qui/);
    }
  });

  it('"Partito" non mostra il motivo di un job scaduto dopo il lancio; la nota della pulizia sì', async () => {
    const launched = (failureReason: string | null) =>
      renderOutboxItem(outcome, ctx([], proposal({ status: 'launched', failureReason })));
    expect(
      (await launched('nessun computer acceso di chi può lavorare su questo cliente: accendilo e rilancia'))
        ?.text,
    ).toBe('Partito: Zeno è al lavoro per Palestra Demo.');
    expect((await launched('lanciato, ma non riesco a seguirlo: guardalo in Live'))?.text).toBe(
      'Partito: Zeno è al lavoro per Palestra Demo. lanciato, ma non riesco a seguirlo: guardalo in Live',
    );
  });

  it('la seconda conferma: [Sì] [No] per chi ha premuto; niente se la proposta non è più "non partita"', async () => {
    const ask = item({
      intent: { type: 'zeno_enable', proposalId: PROPOSAL_ID, step: 'ask', forUserId: USER },
    });
    const actions = [
      {
        token: tokenOf(8),
        kind: 'zeno_enable_confirm' as const,
        usedAt: null,
        expiresAt: '2026-12-19T09:47:00Z',
      },
      {
        token: tokenOf(9),
        kind: 'zeno_enable_cancel' as const,
        usedAt: null,
        expiresAt: '2026-12-19T09:47:00Z',
      },
    ];
    const r = await renderOutboxItem(ask, ctx(actions));
    expect(r?.text).toBe("Accendo Zeno per Palestra Demo? Poi l'ordine torna qui da confermare. (Giovanni)");
    expect(r?.buttons).toEqual([
      [
        { kind: 'callback', text: 'Sì', data: `hq:${tokenOf(8)}` },
        { kind: 'callback', text: 'No', data: `hq:${tokenOf(9)}` },
      ],
    ]);
    expect(await renderOutboxItem(ask, ctx(actions, proposal({ status: 'pending' })))).toBeNull();
  });

  it('gli esiti: acceso, annullato, non acceso, offerta chiusa; mai pulsanti', async () => {
    const step = async (s: 'enabled' | 'cancelled' | 'failed' | 'offer_closed') =>
      renderOutboxItem(
        item({
          method: 'edit',
          targetMessageId: 5,
          intent: { type: 'zeno_enable', proposalId: PROPOSAL_ID, step: s, forUserId: USER },
        }),
        ctx([]),
      );
    expect(await step('enabled')).toMatchObject({
      text: 'Zeno acceso per Palestra Demo da Giovanni.',
      buttons: [],
    });
    expect(await step('cancelled')).toMatchObject({ text: 'Annullato: Zeno resta spento.', buttons: [] });
    expect((await step('failed'))?.text).toBe(
      "Zeno non acceso per Palestra Demo: riprova o accendilo dall'app.",
    );
    expect((await step('offer_closed'))?.text).toBe(
      "Non partito: Zeno era spento per Palestra Demo. Ora è acceso (da Giovanni): l'ordine è riproposto qui sotto.",
    );
  });
});
