// biome-ignore-all lint/style/noNonNullAssertion: test: i dati di prova ci sono per costruzione, un errore qui deve far fallire il test
import type { FakeSender, FakeSentMessage } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from '../src/testing/index.ts';
import { CLIENT, errorOf, U } from './helpers.ts';
import { createWorld, GROUP, PEOPLE, SP, type World } from './telegram-world.ts';

/**
 * [Accendi Zeno] da Telegram (contratti 1.7, migrazione 20261220000200, decisioni 204 e seguenti), sul DB vero: un
 * ordine non parte perché Zeno è spento per il cliente → "Non partito" con il pulsante → seconda conferma monouso →
 * Zeno acceso COME la persona → la stessa proposta torna con [Vai] [Annulla] nuovi → l'ordine parte.
 */
let w: World;

const zenoOn = async (): Promise<boolean> =>
  (
    await w.db.pg.query(
      `select 1 from public.client_agents where client_id = $1 and agent_slug = 'nick-fury' and enabled`,
      [CLIENT],
    )
  ).rows.length > 0;
const setZeno = (enabled: boolean) =>
  w.db.pg.query(
    `insert into public.client_agents (workspace_id, client_id, agent_slug, enabled) values ($1, $2, 'nick-fury', $3)
     on conflict (client_id, agent_slug) do update set enabled = excluded.enabled`,
    [SP, CLIENT, enabled],
  );
const prop = async (id: string) =>
  (
    await w.db.pg.query<Record<string, unknown>>(
      'select * from public.telegram_order_proposals where id = $1',
      [id],
    )
  ).rows[0]!;
const msg = (id: number): FakeSentMessage => w.api.get(GROUP.id, id)!;
const buttons = (m: FakeSentMessage) => m.buttons.flat().map((b) => b.text);
const lastToast = () => w.api.answers.at(-1)?.text ?? null;
const unusedCount = async (kind: string, proposalId: string) =>
  Number(
    (
      await w.db.pg.query<{ n: number }>(
        `select count(*)::int as n from public.telegram_actions where kind = $1 and proposal_id = $2 and used_at is null`,
        [kind, proposalId],
      )
    ).rows[0]!.n,
  );

async function press(who: FakeSender, messageId: number, text: string): Promise<void> {
  const data = w.api.callbackDataOf(GROUP.id, messageId, text);
  if (!data) throw new Error(`nessun pulsante "${text}" sul messaggio ${messageId}`);
  await w.bot.handleUpdate(w.updates.callback({ chat: GROUP, from: who, messageId, data }));
  await w.drain();
}

/** Ordine dell'operatore e suo Vai: con Zeno spento torna "Non partito". Restituisce proposta e messaggio. */
async function failedOrder(text: string): Promise<{ proposalId: string; messageId: number }> {
  await w.bot.handleUpdate(
    w.updates.message({ chat: GROUP, from: PEOPLE.operatore, text: `/ordine ${text}` }),
  );
  await w.drain();
  const m = w.api.lastIn(GROUP.id)!;
  expect(m.text).toMatch(/^Ho capito: «/);
  const proposalId = (
    await w.db.pg.query<{ id: string }>(
      'select id from public.telegram_order_proposals order by created_at desc limit 1',
    )
  ).rows[0]!.id;
  await press(PEOPLE.operatore, m.messageId, 'Vai');
  return { proposalId, messageId: m.messageId };
}

beforeAll(async () => {
  w = await createWorld({ zenoCheck: true });
  await w.linkPerson(U.giovanni, PEOPLE.giovanni);
  await w.linkPerson(U.socio, PEOPLE.socio);
  await w.linkPerson(U.operatore, PEOPLE.operatore);
  // un Viewer collegato (da Operatore, poi il ruolo è cambiato): l'app non dà codici ai Viewer
  await w.db.pg.query(
    `insert into public.telegram_user_links (workspace_id, user_id, telegram_user_id, telegram_first_name)
     values ($1, $2, $3, 'Ospite')`,
    [SP, U.ospite, PEOPLE.ospite.id],
  );
  await w.linkGroup();
  await w.drain();
  await setZeno(false);
});
afterAll(async () => {
  await w.close();
});

describe('[Accendi Zeno]: il pulsante', () => {
  let order: { proposalId: string; messageId: number };

  it('Zeno spento: "Non partito" con il motivo e [Accendi Zeno], che lo vede tutto il gruppo', async () => {
    order = await failedOrder('prepara il piano di Natale');
    expect(w.launches).toHaveLength(0);
    const p = await prop(order.proposalId);
    expect(p.status).toBe('failed');
    const m = msg(order.messageId);
    expect(m.text).toMatch(/^Non partito: Zeno \(Nick Fury\) è spento per /);
    expect(m.text).toMatch(/Il Capo o il Manager del cliente può accenderlo da qui\.$/);
    expect(buttons(m)).toEqual(['Accendi Zeno']);
    expect(await unusedCount('zeno_enable', order.proposalId)).toBe(1);
  });

  it('Operatore, Viewer, non collegato e Manager non assegnato: "Solo il Capo o il Manager del cliente", nulla si consuma', async () => {
    const outbox = async () =>
      Number(
        (await w.db.pg.query<{ n: number }>(`select count(*)::int as n from public.telegram_outbox`)).rows[0]!
          .n,
      );
    await w.db.pg.query('delete from public.client_assignments where client_id = $1 and user_id = $2', [
      CLIENT,
      U.socio,
    ]);
    try {
      for (const who of [PEOPLE.operatore, PEOPLE.ospite, PEOPLE.estraneo, PEOPLE.socio]) {
        const before = await outbox();
        await press(who, order.messageId, 'Accendi Zeno');
        expect(lastToast(), who.firstName).toBe('Solo il Capo o il Manager del cliente.');
        // solo la risposta al tocco: nessuna conferma in coda
        expect(await outbox(), who.firstName).toBe(before + 1);
      }
    } finally {
      await w.db.pg.query(
        'insert into public.client_assignments (workspace_id, client_id, user_id) values ($1, $2, $3)',
        [SP, CLIENT, U.socio],
      );
    }
    expect(await unusedCount('zeno_enable', order.proposalId)).toBe(1);
    expect(await unusedCount('zeno_enable_confirm', order.proposalId)).toBe(0);
    expect(w.enables).toHaveLength(0);
    expect(await zenoOn()).toBe(false);
  });

  it('il Capo riceve la sua seconda conferma (una sola aperta); il Sì di un altro non vale; No chiude', async () => {
    await press(PEOPLE.giovanni, order.messageId, 'Accendi Zeno');
    await press(PEOPLE.giovanni, order.messageId, 'Accendi Zeno');
    const asks = w.api.messagesIn(GROUP.id).filter((m) => m.text.startsWith('Accendo Zeno per '));
    expect(asks).toHaveLength(1);
    const ask = asks[0]!;
    expect(ask.text).toMatch(/^Accendo Zeno per .+\? Poi l'ordine torna qui da confermare\. \(Giovanni\)$/);
    expect(buttons(ask)).toEqual(['Sì', 'No']);
    expect(ask.replyToMessageId).toBe(order.messageId);

    // il Manager assegnato non usa il Sì del Capo
    await press(PEOPLE.socio, ask.messageId, 'Sì');
    expect(lastToast()).toBe('Non è tuo.');
    expect(await zenoOn()).toBe(false);

    await press(PEOPLE.giovanni, ask.messageId, 'No');
    expect(msg(ask.messageId).text).toBe('Annullato: Zeno resta spento.');
    expect(buttons(msg(ask.messageId))).toEqual([]);
    // monouso: il Sì di quel messaggio è consumato insieme al No
    const yes = (await w.tokens('zeno_enable_confirm', order.proposalId))[0]!;
    await w.bot.handleUpdate(
      w.updates.callback({ chat: GROUP, from: PEOPLE.giovanni, messageId: ask.messageId, data: `hq:${yes}` }),
    );
    await w.drain();
    expect(lastToast()).toBe('Già usato.');
    expect(await zenoOn()).toBe(false);
    expect((await prop(order.proposalId)).status).toBe('failed');
  });

  it('il Manager assegnato preme Accendi → Sì: Zeno acceso come lui, la stessa proposta torna con [Vai] nuovi', async () => {
    const oldGo = await w.tokens('order_go', order.proposalId);
    expect(oldGo).toHaveLength(1);
    await press(PEOPLE.socio, order.messageId, 'Accendi Zeno');
    const ask = w.api
      .messagesIn(GROUP.id)
      .filter((m) => m.text.startsWith('Accendo Zeno per '))
      .at(-1)!;
    expect(ask.text).toMatch(/\(Socio Demo\)$/);
    const yesToken = w.api.callbackDataOf(GROUP.id, ask.messageId, 'Sì')!;
    await press(PEOPLE.socio, ask.messageId, 'Sì');

    // acceso COME il Manager (RLS di client_agents), registrato con chi l'ha fatto
    expect(w.enables).toEqual([{ userId: U.socio, clientId: CLIENT, ok: true }]);
    expect(await zenoOn()).toBe(true);
    const toggle = await w.db.pg.query<{ updated_by: string }>(
      `select updated_by from public.client_agents where client_id = $1 and agent_slug = 'nick-fury'`,
      [CLIENT],
    );
    expect(toggle.rows[0]!.updated_by).toBe(U.socio);

    // la stessa proposta, di nuovo in attesa, con un nuovo messaggio e token nuovi
    const p = await prop(order.proposalId);
    expect(p).toMatchObject({ status: 'pending', failure_reason: null, confirmed_by: null, reoffers: 1 });
    expect(msg(ask.messageId).text).toMatch(/^Zeno acceso per .+ da Socio Demo\.$/);
    expect(buttons(msg(ask.messageId))).toEqual([]);
    expect(msg(order.messageId).text).toMatch(
      /^Non partito: Zeno era spento per .+\. Ora è acceso \(da Socio Demo\): l'ordine è riproposto qui sotto\.$/,
    );
    expect(buttons(msg(order.messageId))).toEqual([]);
    const again = w.api.lastIn(GROUP.id)!;
    expect(again.text).toMatch(/^Ho capito: «prepara il piano di Natale»\. Lo passo a Zeno per .+\?$/);
    expect(buttons(again)).toEqual(['Vai', 'Annulla']);
    expect(Number(p.proposal_message_id)).toBe(again.messageId);
    const newGo = await w.tokens('order_go', order.proposalId);
    expect(newGo).toHaveLength(1);
    expect(newGo[0]).not.toBe(oldGo[0]);

    // il vecchio Vai non vale più; [Accendi Zeno] e il Sì sono consumati
    await w.bot.handleUpdate(
      w.updates.callback({
        chat: GROUP,
        from: PEOPLE.operatore,
        messageId: order.messageId,
        data: `hq:${oldGo[0]}`,
      }),
    );
    await w.drain();
    expect(lastToast()).toBe('Scaduto.');
    await w.bot.handleUpdate(
      w.updates.callback({ chat: GROUP, from: PEOPLE.socio, messageId: ask.messageId, data: yesToken }),
    );
    await w.drain();
    expect(lastToast()).toBe('Già usato.');
    expect(await unusedCount('zeno_enable', order.proposalId)).toBe(0);
    // la chiusura ripetuta (server ripartito) non ripropone due volte
    const yes = yesToken.slice(3);
    const twice = await w.botStore.proposals.finishZenoEnable(yes, { ok: true });
    expect(twice.status).toBe('pending');
    expect((await prop(order.proposalId)).reoffers).toBe(1);
    await w.drain();
    // un solo messaggio "Ho capito" (il primo è diventato "Non partito"): nessuna seconda riproposta
    expect(
      w.api.messagesIn(GROUP.id).filter((m) => m.text.startsWith('Ho capito: «prepara il piano')),
    ).toHaveLength(1);
  });

  it('Vai: l’ordine parte COME chi l’ha mandato, con la chiave del nuovo token', async () => {
    const again = w.api.lastIn(GROUP.id)!;
    await press(PEOPLE.operatore, again.messageId, 'Vai');
    const go = (await w.tokens('order_go', order.proposalId))[0]!;
    expect(w.launches).toEqual([
      expect.objectContaining({
        userId: U.operatore,
        clientId: CLIENT,
        text: 'prepara il piano di Natale',
        dedupeKey: `telegram:order:${go}`,
      }),
    ]);
    expect((await prop(order.proposalId)).status).toBe('launched');
    expect(msg(again.messageId).text).toMatch(/^Partito: Zeno è al lavoro per /);
    // il "Non partito" di prima resta com'era (nessuna modifica fuori posto)
    expect(msg(order.messageId).text).toMatch(/^Non partito: Zeno era spento/);
  });
});

describe('[Accendi Zeno]: casi limite', () => {
  it('Zeno già acceso dall’app quando si preme: nessuna conferma, l’ordine è riproposto subito', async () => {
    await setZeno(false);
    const o = await failedOrder('report settimanale');
    expect(buttons(msg(o.messageId))).toEqual(['Accendi Zeno']);
    await setZeno(true);
    const asksBefore = w.api.messagesIn(GROUP.id).filter((m) => m.text.startsWith('Accendo Zeno')).length;
    await press(PEOPLE.giovanni, o.messageId, 'Accendi Zeno');
    expect(w.api.messagesIn(GROUP.id).filter((m) => m.text.startsWith('Accendo Zeno'))).toHaveLength(
      asksBefore,
    );
    expect((await prop(o.proposalId)).status).toBe('pending');
    expect(w.api.lastIn(GROUP.id)!.text).toMatch(/^Ho capito: «report settimanale»/);
    await press(PEOPLE.operatore, w.api.lastIn(GROUP.id)!.messageId, 'Annulla');
    expect((await prop(o.proposalId)).status).toBe('cancelled');
  });

  it('se fallisce di nuovo dopo essere stato riproposto, il secondo "Non partito" arriva (chiave per giro)', async () => {
    await setZeno(false);
    const o = await failedOrder('analisi dei concorrenti');
    await press(PEOPLE.giovanni, o.messageId, 'Accendi Zeno');
    const ask = w.api.lastIn(GROUP.id)!;
    await press(PEOPLE.giovanni, ask.messageId, 'Sì');
    const again = w.api.lastIn(GROUP.id)!;
    expect(again.text).toMatch(/^Ho capito: «analisi dei concorrenti»/);
    // qualcuno lo rispegne prima del Vai
    await setZeno(false);
    await press(PEOPLE.operatore, again.messageId, 'Vai');
    const p = await prop(o.proposalId);
    expect(p).toMatchObject({ status: 'failed', reoffers: 1 });
    expect(msg(again.messageId).text).toMatch(/^Non partito: Zeno \(Nick Fury\) è spento/);
    expect(buttons(msg(again.messageId))).toEqual(['Accendi Zeno']);
  });

  it('accensione rifiutata dall’app: la conferma dice "non acceso", il pulsante resta per riprovare', async () => {
    const o = (
      await w.db.pg.query<{ id: string; proposal_message_id: string }>(
        `select id, proposal_message_id from public.telegram_order_proposals where status = 'failed' order by created_at desc limit 1`,
      )
    ).rows[0]!;
    const messageId = Number(o.proposal_message_id);
    // il Manager perde l'assegnazione DOPO aver aperto la conferma: le RLS rifiutano (il DB lo ricontrolla anche al Sì)
    await press(PEOPLE.socio, messageId, 'Accendi Zeno');
    const ask = w.api.lastIn(GROUP.id)!;
    expect(ask.text).toMatch(/^Accendo Zeno per .+\(Socio Demo\)$/);
    await w.db.pg.query('delete from public.client_assignments where client_id = $1 and user_id = $2', [
      CLIENT,
      U.socio,
    ]);
    try {
      await press(PEOPLE.socio, ask.messageId, 'Sì');
      expect(lastToast()).toBe('Non è tuo.');
      expect(await zenoOn()).toBe(false);
      // il Sì non si è consumato per chi non è autorizzato
      expect(await unusedCount('zeno_enable_confirm', o.id)).toBe(1);
    } finally {
      await w.db.pg.query(
        'insert into public.client_assignments (workspace_id, client_id, user_id) values ($1, $2, $3)',
        [SP, CLIENT, U.socio],
      );
    }
    // l'app rifiuta (qui: l'azione come la persona fallisce), il DB non ripropone
    const enable = w.enables.length;
    w.refuseEnable('Non hai il ruolo per farlo.');
    try {
      await press(PEOPLE.socio, ask.messageId, 'Sì');
    } finally {
      w.refuseEnable(null);
    }
    expect(w.api.answers.at(-1)).toMatchObject({ text: 'Non hai il ruolo per farlo.', showAlert: true });
    expect(w.enables).toHaveLength(enable);
    expect(msg(ask.messageId).text).toMatch(/^Zeno non acceso per .+: riprova o accendilo dall'app\.$/);
    expect((await prop(o.id)).status).toBe('failed');
    expect(await unusedCount('zeno_enable', o.id)).toBe(1);
    expect(buttons(msg(messageId))).toEqual(['Accendi Zeno']);
  });

  it('gara A/B: il Sì di B arriva dopo che A ha riproposto e l’ordine è fallito di nuovo: non ripropone', async () => {
    await setZeno(false);
    const o = await failedOrder('gara tra due conferme');
    await press(PEOPLE.giovanni, o.messageId, 'Accendi Zeno');
    const askA = w.api.lastIn(GROUP.id)!;
    const yesA = w.api.callbackDataOf(GROUP.id, askA.messageId, 'Sì')!.slice(3);
    await press(PEOPLE.socio, o.messageId, 'Accendi Zeno');
    const askB = w.api.lastIn(GROUP.id)!;
    expect(askA.text).toMatch(/\(Giovanni\)$/);
    expect(askB.text).toMatch(/\(Socio Demo\)$/);
    // B preme Sì: il tocco è accettato, ma il server si ferma prima di chiudere (accensione lenta, riavvio…)
    const yesB = w.api.callbackDataOf(GROUP.id, askB.messageId, 'Sì')!.slice(3);
    const claimB = await w.botStore.actions.claim(
      yesB,
      { chatId: GROUP.id, messageThreadId: null },
      PEOPLE.socio.id,
    );
    expect(claimB.status).toBe('ok');
    // intanto A preme Sì: riproposta (giro 1); qualcuno rispegne Zeno e il Vai fallisce di nuovo
    await press(PEOPLE.giovanni, askA.messageId, 'Sì');
    expect((await prop(o.proposalId)).reoffers).toBe(1);
    await setZeno(false);
    await press(PEOPLE.operatore, w.api.lastIn(GROUP.id)!.messageId, 'Vai');
    expect((await prop(o.proposalId)).status).toBe('failed');
    // ora arriva la chiusura di B, con Zeno acceso: il suo Sì è del giro 0, non ripropone e non scavalca il giro 1
    await setZeno(true);
    const sent = w.api.messages.length;
    const p = await w.botStore.proposals.finishZenoEnable(yesB, { ok: true });
    expect(p.status).toBe('failed');
    expect((await prop(o.proposalId)).reoffers).toBe(1);
    await w.drain();
    expect(w.api.messages.length).toBe(sent);
    expect(await unusedCount('zeno_enable', o.proposalId)).toBe(1);

    // tetto: al terzo giro nessuna riproposta, né dal pulsante né da una conferma in ritardo
    await w.db.pg.query(`update public.telegram_order_proposals set reoffers = 3 where id = $1`, [
      o.proposalId,
    ]);
    await w.db.pg.query(
      `update public.telegram_actions set proposal_round = 3 where proposal_id = $1 and kind like 'zeno%'`,
      [o.proposalId],
    );
    const failedMsg = Number((await prop(o.proposalId)).proposal_message_id);
    await press(PEOPLE.giovanni, failedMsg, 'Accendi Zeno');
    expect(lastToast()).toBe('Non è più in attesa.');
    expect((await w.botStore.proposals.finishZenoEnable(yesA, { ok: true })).status).toBe('failed');
    expect((await prop(o.proposalId)).reoffers).toBe(3);
    // si torna al giro 1 per i casi successivi
    await w.db.pg.query(`update public.telegram_order_proposals set reoffers = 1 where id = $1`, [
      o.proposalId,
    ]);
    await w.db.pg.query(
      `update public.telegram_actions set proposal_round = 1 where proposal_id = $1 and kind like 'zeno%'`,
      [o.proposalId],
    );
    await setZeno(false);
  });

  it('gruppo scollegato: [Accendi Zeno] e il Sì aperto scadono, nulla si accende né si ripropone', async () => {
    const o = (
      await w.db.pg.query<{ id: string; proposal_message_id: string }>(
        `select id, proposal_message_id from public.telegram_order_proposals where status = 'failed' order by created_at desc limit 1`,
      )
    ).rows[0]!;
    const messageId = Number(o.proposal_message_id);
    await press(PEOPLE.giovanni, messageId, 'Accendi Zeno');
    const ask = w.api.lastIn(GROUP.id)!;
    const yes = w.api.callbackDataOf(GROUP.id, ask.messageId, 'Sì')!;
    await w.bot.handleUpdate(w.updates.message({ chat: GROUP, from: PEOPLE.giovanni, text: '/scollega' }));
    await w.drain();
    await w.bot.handleUpdate(
      w.updates.callback({ chat: GROUP, from: PEOPLE.giovanni, messageId: ask.messageId, data: yes }),
    );
    await w.drain();
    expect(lastToast()).toBe('Scaduto.');
    await press(PEOPLE.giovanni, messageId, 'Accendi Zeno');
    expect(lastToast()).toBe('Scaduto.');
    expect(await zenoOn()).toBe(false);
    expect((await prop(o.id)).status).toBe('failed');
    // anche chiamato direttamente (server che riparte con un token vecchio), il DB non ripropone in un gruppo scollegato
    await w.db.pg.query(`update public.telegram_actions set used_at = now(), used_by = $2 where token = $1`, [
      yes.slice(3),
      U.giovanni,
    ]);
    await setZeno(true);
    const p = await w.botStore.proposals.finishZenoEnable(yes.slice(3), { ok: true });
    expect(p.status).toBe('failed');
    await setZeno(false);
  });
});

describe('[Accendi Zeno]: regole del DB', () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDb();
  });
  afterAll(async () => {
    await db.close();
  });

  const CHAT = -1001000000777;
  async function launching(): Promise<string> {
    let group = (
      await db.pg.query<{ id: string }>(`select id from public.telegram_groups where chat_id = $1`, [CHAT])
    ).rows[0]?.id;
    if (!group)
      group = (
        await db.pg.query<{ id: string }>(
          `insert into public.telegram_groups (workspace_id, client_id, chat_id, chat_type)
           values ($1, $2, $3, 'supergroup') returning id`,
          [SP, CLIENT, CHAT],
        )
      ).rows[0]!.id;
    const id = (
      await db.pg.query<{ id: string }>(
        `insert into public.telegram_order_proposals (workspace_id, client_id, group_id, chat_id, source_message_id, source, requested_by, telegram_user_id, status, text, confirmed_by, proposal_message_id, expires_at)
         values ($1, $2, $3, $4, (select coalesce(max(source_message_id), 0) + 1 from public.telegram_order_proposals), 'text', $5, 7001, 'launching', 'fai X', $5, 99, now() + interval '30 minutes') returning id`,
        [SP, CLIENT, group, CHAT, U.giovanni],
      )
    ).rows[0]!.id;
    // la proposta è stata mostrata: l'esito modifica quel messaggio
    await db.pg.query(
      `insert into public.telegram_outbox (workspace_id, chat_id, method, intent, dedupe_key, status)
       values ($1, $2, 'send', $3, $4, 'sent')`,
      [SP, CHAT, JSON.stringify({ type: 'order_proposal', proposalId: id }), `order_proposal:${id}`],
    );
    return id;
  }
  const finish = (id: string, refusal: string | null) =>
    db.asService((tx) =>
      tx.query('select * from public.finish_telegram_order_launch($1, null, $2, $3)', [
        id,
        'Zeno è spento',
        refusal,
      ]),
    );
  const offers = async (id: string) =>
    Number(
      (
        await db.pg.query<{ n: number }>(
          `select count(*)::int as n from public.telegram_actions where proposal_id = $1 and kind = 'zeno_enable'`,
          [id],
        )
      ).rows[0]!.n,
    );
  const link = (userId: string, tg: number) =>
    db.pg.query(
      `insert into public.telegram_user_links (workspace_id, user_id, telegram_user_id) values ($1, $2, $3)`,
      [SP, userId, tg],
    );

  it('il pulsante c’è solo con il rifiuto "Zeno spento", Zeno davvero spento e un Capo o Manager collegato', async () => {
    // nessuno che possa accenderlo è collegato (solo l'Operatore e il Viewer)
    await link(U.operatore, 7003);
    await link(U.ospite, 7004);
    let id = await launching();
    await finish(id, 'agent_off_for_client');
    expect(await offers(id)).toBe(0);
    expect(
      (await db.pg.query(`select status from public.telegram_order_proposals where id = $1`, [id])).rows[0],
    ).toMatchObject({ status: 'failed' });

    await link(U.socio, 7002);
    // senza il motivo (un altro rifiuto) nessun pulsante
    id = await launching();
    await finish(id, null);
    expect(await offers(id)).toBe(0);
    // con il motivo ma Zeno acceso nel DB: nessun pulsante (il DB non si fida)
    await db.pg.query(
      `update public.client_agents set enabled = true where client_id = $1 and agent_slug = 'nick-fury'`,
      [CLIENT],
    );
    id = await launching();
    await finish(id, 'agent_off_for_client');
    expect(await offers(id)).toBe(0);
    await db.pg.query(
      `update public.client_agents set enabled = false where client_id = $1 and agent_slug = 'nick-fury'`,
      [CLIENT],
    );
    // tutte le condizioni: un pulsante, legato alla modifica "Non partito" della coda, per chiunque (ricontrollo al tocco)
    id = await launching();
    await finish(id, 'agent_off_for_client');
    expect(await offers(id)).toBe(1);
    const a = await db.pg.query<{ for_user_id: string | null; outbox_id: string; dedupe_key: string }>(
      `select a.for_user_id, a.outbox_id, o.dedupe_key from public.telegram_actions a
       join public.telegram_outbox o on o.id = a.outbox_id where a.proposal_id = $1 and a.kind = 'zeno_enable'`,
      [id],
    );
    expect(a.rows[0]).toMatchObject({ for_user_id: null, dedupe_key: `order_outcome:${id}:failed` });
    // motivo sconosciuto: rifiutato
    expect(await errorOf(finish(await launching(), 'qualcosa'))).toMatch(/motivo del rifiuto non valido/);
  });

  it('un tipo zeno_* senza proposta non entra; un tipo sconosciuto nemmeno', async () => {
    const insert = (kind: string, proposal: string | null) =>
      db.pg.query(
        `insert into public.telegram_actions (token, workspace_id, kind, proposal_id, chat_id, expires_at)
         values (md5(random()::text), $1, $2, $3, $4, now() + interval '1 hour')`,
        [SP, kind, proposal, CHAT],
      );
    expect(await errorOf(insert('zeno_enable', null))).toMatch(/telegram_actions_proposal_check/);
    expect(await errorOf(insert('zeno_spegni', await launching()))).toMatch(/telegram_actions_kind_check/);
    expect(await errorOf(insert('draft_approve', await launching()))).toMatch(/check/);
  });

  it('le RPC nuove sono solo del ruolo di servizio', async () => {
    for (const sql of [
      `select public.finish_telegram_zeno_enable('${'a'.repeat(32)}', null)`,
      `select public.finish_telegram_order_launch(gen_random_uuid(), null, 'x', 'agent_off_for_client')`,
    ])
      expect(await errorOf(db.asUser(U.giovanni, (tx) => tx.query(sql)))).toMatch(/permission denied/);
    // un token che non è un [Sì] consumato non ripropone nulla
    expect(
      await errorOf(
        db.asService((tx) =>
          tx.query(`select * from public.finish_telegram_zeno_enable($1, null)`, ['b'.repeat(32)]),
        ),
      ),
    ).toMatch(/non valida/);
  });
});
