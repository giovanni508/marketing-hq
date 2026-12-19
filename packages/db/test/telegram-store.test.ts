import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HqStoreError } from '../src/store/gateway.ts';
import { PgGateway } from '../src/store/pg-gateway.ts';
import { createTelegramBotStore, createTelegramRepository } from '../src/store/telegram.ts';
import { CLIENT, errorOf, U } from './helpers.ts';
import { createWorld, GROUP, PEOPLE, SP, type World } from './telegram-world.ts';

/**
 * Gli store del bot sulle RPC e sulle tabelle della migrazione: la faccia della persona (sessione, RLS) e quella del
 * ruolo di servizio (server fidato). Il filo tra le due è il confine di fiducia di `docs/TELEGRAM.md`.
 */
let w: World;

beforeAll(async () => {
  w = await createWorld();
});
afterAll(async () => {
  await w.close();
});

describe('TelegramRepository (sessione della persona)', () => {
  it('codici: il Viewer no, gli altri sì; il collegamento si legge e si scollega', async () => {
    expect(await errorOf(w.repoFor(U.ospite).createUserCode(SP))).toMatch(/Viewer/);
    const code = await w.repoFor(U.socio).createUserCode(SP);
    expect(code).toMatchObject({ kind: 'user' });
    expect(code.code).toMatch(/^[0-9a-f]{20}$/);
    expect(await w.repoFor(U.socio).getMyLink(SP)).toBeNull();

    await w.linkPerson(U.socio, PEOPLE.socio);
    await w.linkPerson(U.operatore, PEOPLE.operatore);
    await w.linkPerson(U.giovanni, PEOPLE.giovanni);
    expect(await w.repoFor(U.socio).getMyLink(SP)).toMatchObject({
      telegramUserId: PEOPLE.socio.id,
      userId: U.socio,
    });
  });

  it('collegamenti: ognuno vede il proprio, il Capo tutti; scollegare è del proprio o del Capo', async () => {
    expect((await w.repoFor(U.operatore).listLinks(SP)).map((l) => l.userId)).toEqual([U.operatore]);
    expect((await w.repoFor(U.giovanni).listLinks(SP)).map((l) => l.userId).sort()).toEqual(
      [U.giovanni, U.operatore, U.socio].sort(),
    );
    expect(await errorOf(w.repoFor(U.operatore).unlinkUser(SP, U.socio))).toMatch(/permesso negato/);
    expect(await w.repoFor(U.giovanni).unlinkUser(SP, U.socio)).toBe(true);
    expect(await w.repoFor(U.giovanni).unlinkUser(SP, U.socio)).toBe(false);
    await w.linkPerson(U.socio, PEOPLE.socio);
  });

  it('gruppi: il codice lo genera chi gestisce il cliente; elenco con i nomi; notifiche e tetto; scollegare', async () => {
    expect(await errorOf(w.repoFor(U.operatore).createGroupCode(CLIENT))).toMatch(/permesso negato/);
    await w.linkGroup();
    const groups = await w.repoFor(U.operatore).listGroups(SP, { clientId: CLIENT });
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      chatId: GROUP.id,
      clientId: CLIENT,
      notify: 'orders',
      ordersPerHour: 10,
      messageThreadId: null,
    });
    expect(groups[0]!.clientName.length).toBeGreaterThan(0);
    expect(groups[0]!.linkedByName).toBeTruthy();

    expect(await errorOf(w.repoFor(U.operatore).updateGroup(groups[0]!.id, { notify: 'all' }))).toMatch(
      /permesso negato/,
    );
    expect(
      await w.repoFor(U.socio).updateGroup(groups[0]!.id, { notify: 'all', ordersPerHour: 5 }),
    ).toMatchObject({
      notify: 'all',
      ordersPerHour: 5,
    });
    expect(await errorOf(w.repoFor(U.operatore).unlinkGroup(groups[0]!.id))).toMatch(/permesso negato/);
    const un = await w.repoFor(U.giovanni).unlinkGroup(groups[0]!.id);
    expect(un.unlinkedAt).not.toBeNull();
    expect(await w.repoFor(U.giovanni).listGroups(SP)).toHaveLength(0);
    await w.linkGroup();
  });

  it('senza sessione non si legge né si scrive nulla', async () => {
    const noSession = createTelegramRepository(new PgGateway(w.db, null));
    expect(await errorOf(noSession.getMyLink(SP))).toMatch(/serve una persona/);
  });
});

describe('TelegramBotStore (ruolo di servizio)', () => {
  it('rifiuta un gateway con una persona: il bot non usa mai una sessione', async () => {
    const asPerson = createTelegramBotStore(new PgGateway(w.db, U.giovanni));
    const e = await errorOf(asPerson.updates.record(1, 'message'));
    expect(e).toMatch(/solo il ruolo di servizio/);
    // e un membro non può chiamare le RPC del bot nemmeno saltando lo store
    const gw = new PgGateway(w.db, U.giovanni);
    expect(
      await errorOf(gw.rpc('claim_telegram_outbox', { p_limit: 5, p_lease_seconds: 30 }, 'rows')),
    ).toMatch(/permission denied/);
    expect(await errorOf(gw.select('telegram_outbox'))).toMatch(/permission denied/);
    expect(await errorOf(gw.select('telegram_actions'))).toMatch(/permission denied/);
    expect(await errorOf(gw.select('telegram_link_codes'))).toMatch(/permission denied/);
    expect(
      await errorOf(gw.insert('telegram_outbox', { chat_id: 1, method: 'send', intent: { type: 'x' } })),
    ).toMatch(/permission denied/);
  });

  it('idempotenza degli update e suggerimento una volta al giorno', async () => {
    const s = w.botStore;
    expect(await s.updates.record(424242, 'message')).toBe(true);
    expect(await s.updates.record(424242, 'message')).toBe(false);
    expect(await s.contacts.shouldHint(555001)).toBe(true);
    expect(await s.contacts.shouldHint(555001)).toBe(false);
  });

  it('mittente: gruppo legato, persona, ruolo e permessi', async () => {
    const place = { chatId: GROUP.id, messageThreadId: null };
    expect(await w.botStore.links.resolveSender(place, PEOPLE.operatore.id)).toMatchObject({
      userId: U.operatore,
      role: 'operatore',
      canOrder: true,
      canManage: false,
    });
    expect(await w.botStore.links.resolveSender(place, PEOPLE.socio.id)).toMatchObject({ canManage: true });
    expect(await w.botStore.links.resolveSender(place, 424243)).toMatchObject({
      groupId: expect.any(String),
      userId: null,
      canOrder: false,
    });
    expect(await w.botStore.links.resolveSender({ chatId: -999, messageThreadId: null }, 1)).toMatchObject({
      groupId: null,
    });
  });

  it('coda: avvisi senza doppioni, risposte ai tocchi per prime, esito che lega l’id del messaggio', async () => {
    const place = { chatId: GROUP.id, messageThreadId: null };
    await w.drain();
    const notice = (key: string | null) =>
      w.botStore.outbox.enqueueNotice({ workspaceId: SP, place, notice: 'help', dedupeKey: key });
    await notice('k1');
    await notice('k1');
    await notice(null);
    await w.botStore.outbox.enqueueCallbackAnswer({
      workspaceId: SP,
      place,
      callbackQueryId: 'q1',
      notice: null,
    });
    const claimed = await w.botStore.outbox.claim(10, 30);
    // uno solo per chat alla volta, più la risposta al tocco (sempre subito, per prima)
    expect(claimed.map((i) => i.method)).toEqual(['answer_callback', 'send']);
    expect(claimed[1]!.intent).toEqual({ type: 'notice', notice: 'help' });
    await w.botStore.outbox.complete(claimed[0]!.id, { outcome: 'sent', telegramMessageId: null });
    await w.botStore.outbox.complete(claimed[1]!.id, { outcome: 'sent', telegramMessageId: 99 });
    const sent = (
      await w.db.pg.query<{ status: string; telegram_message_id: number }>(
        'select status, telegram_message_id from public.telegram_outbox where id = $1',
        [claimed[1]!.id],
      )
    ).rows[0]!;
    expect(sent).toMatchObject({ status: 'sent', telegram_message_id: 99 });
    // il ritmo per chat: subito dopo un invio, il successivo aspetta
    expect(await w.botStore.outbox.claim(10, 30)).toEqual([]);
    await w.drain();
  });

  it('letture per i testi: proposta con i nomi, bozza, azioni', async () => {
    const created = await w.botStore.proposals.create({
      place: { chatId: GROUP.id, messageThreadId: null },
      telegramUserId: PEOPLE.operatore.id,
      sourceMessageId: 5001,
      source: 'text',
      text: 'idee per Natale',
    });
    expect(created.status).toBe('ok');
    const id = created.proposal!.id;
    await w.drain(); // la proposta arriva nel gruppo (servirà a vedere la scadenza)
    const view = await w.botStore.views.proposal(id);
    expect(view).toMatchObject({ requesterName: expect.any(String), clientName: expect.any(String) });
    expect(view!.proposal.text).toBe('idee per Natale');
    expect(view!.confirmerName).toBeNull();
    expect(await w.botStore.views.proposal('00000000-0000-4000-8000-00000000ffff')).toBeNull();
    const outbox = (
      await w.db.pg.query<{ id: string }>(
        `select id from public.telegram_outbox where intent ->> 'proposalId' = $1`,
        [id],
      )
    ).rows[0]!;
    const actions = await w.botStore.views.actionsOf(outbox.id);
    expect(actions.map((a) => a.kind).sort()).toEqual(['order_cancel', 'order_go']);
    // lo stesso messaggio di Telegram non diventa due proposte
    expect(
      (
        await w.botStore.proposals.create({
          place: { chatId: GROUP.id, messageThreadId: null },
          telegramUserId: PEOPLE.operatore.id,
          sourceMessageId: 5001,
          source: 'text',
          text: 'idee per Natale',
        })
      ).status,
    ).toBe('duplicate');
  });

  it('pulizia degli audio e ricerca del collegamento', async () => {
    expect(await w.botStore.linkLookup!.find(PEOPLE.operatore.id)).toEqual({
      workspaceId: SP,
      userId: U.operatore,
    });
    expect(await w.botStore.linkLookup!.find(31337)).toBeNull();
    const p = (
      await w.db.pg.query<{ id: string }>(
        `select id from public.telegram_order_proposals where source_message_id = 5001`,
      )
    ).rows[0]!;
    await w.db.pg.query(`update public.telegram_order_proposals set voice_storage_path = $2 where id = $1`, [
      p.id,
      `${SP}/${p.id}.oga`,
    ]);
    expect(await w.botStore.voiceCleanup!.pending()).toEqual([
      { proposalId: p.id, path: `${SP}/${p.id}.oga` },
    ]);
    await w.botStore.voiceCleanup!.done(p.id);
    expect(await w.botStore.voiceCleanup!.pending()).toEqual([]);
  });

  it('scadenze: le proposte non confermate scadono e il gruppo lo vede', async () => {
    await w.db.pg.query(
      `update public.telegram_order_proposals set expires_at = now() - interval '1 minute' where status = 'pending'`,
    );
    const r = await w.botStore.sweep();
    expect(r.expiredProposals).toBeGreaterThanOrEqual(1);
    await w.drain();
    expect(w.api.messagesIn(GROUP.id).some((m) => m.text === 'Scaduto: rimandalo se serve.')).toBe(true);
  });

  it('un errore del DB arriva come HqStoreError con il codice', async () => {
    const e = await w.botStore.proposals
      .finishLaunch('00000000-0000-4000-8000-00000000ffff', { error: 'x' })
      .catch((x) => x);
    expect(e).toBeInstanceOf(HqStoreError);
  });
});
