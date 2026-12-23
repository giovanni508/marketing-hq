import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb, type Tx } from '../src/testing/index.ts';
import { CLIENT, errorOf, insertDraft, U, WS } from './helpers.ts';

/**
 * Bot Telegram (migrazione 20261219001900_telegram.sql, decisioni 143 e seguenti): codici, collegamenti, gruppi,
 * proposte di ordine, pulsanti, coda in uscita, trascrizioni. Le RPC del bot sono del solo ruolo di servizio.
 */
let db: TestDb;
const SP = WS.salesProcess;
const GROUP_CHAT = -1001000000001;
const OTHER_CHAT = -1001000000002;
const TG = { giovanni: 7001, socio: 7002, operatore: 7003, ospite: 7004, estraneo: 7999 };
const DEVICE_OPERATORE = '373f7256-8e94-4bf3-8728-c629073ef53a';
const DEVICE_SOCIO = '46196f7d-31c6-4871-8937-7e2cb01bdb48';

type J = Record<string, unknown>;

const svc = <T>(fn: (tx: Tx) => Promise<T>) => db.asService(fn);
async function svcJson(sql: string, params: unknown[]): Promise<J> {
  return svc(async (tx) => (await tx.query<{ r: J }>(`select ${sql} as r`, params)).rows[0]!.r);
}
async function userCode(userId: string, ws = SP): Promise<string> {
  return db.asUser(userId, async (tx) => {
    const r = await tx.query<{ r: { code: string } }>('select public.create_telegram_user_code($1) as r', [
      ws,
    ]);
    return r.rows[0]!.r.code;
  });
}
async function groupCode(userId: string, clientId = CLIENT): Promise<string> {
  return db.asUser(userId, async (tx) => {
    const r = await tx.query<{ r: { code: string } }>('select public.create_telegram_group_code($1) as r', [
      clientId,
    ]);
    return r.rows[0]!.r.code;
  });
}
const consumeUser = (code: string, tg: number) =>
  svcJson('public.consume_telegram_user_code($1, $2, $3, $4)', [code, tg, 'utente', 'Nome']);
const consumeGroup = (
  code: string,
  tg: number,
  chat = GROUP_CHAT,
  thread: number | null = null,
  type = 'supergroup',
) =>
  svcJson('public.consume_telegram_group_code($1, $2, $3, $4, $5, $6)', [
    code,
    tg,
    chat,
    thread,
    type,
    'Palestra · HQ',
  ]);
const order = (
  tg: number,
  messageId: number,
  text: string | null,
  source = 'text',
  duration: number | null = null,
) =>
  svcJson('public.create_telegram_order($1, null, $2, $3, $4, $5, $6)', [
    GROUP_CHAT,
    tg,
    messageId,
    source,
    text,
    duration,
  ]);
const claim = (token: string, tg: number, chat = GROUP_CHAT) =>
  svcJson('public.claim_telegram_action($1, $2, null, $3)', [token, chat, tg]);

async function link(userId: string, tg: number): Promise<void> {
  expect((await consumeUser(await userCode(userId), tg)).status).toBe('ok');
}
async function tokensOf(where: string, params: unknown[]): Promise<Array<{ token: string; kind: string }>> {
  return (
    await db.pg.query<{ token: string; kind: string }>(
      `select token, kind from public.telegram_actions where ${where} order by created_at, kind`,
      params,
    )
  ).rows;
}
async function outbox(type: string): Promise<J[]> {
  return (
    await db.pg.query<J>(
      `select * from public.telegram_outbox where intent ->> 'type' = $1 order by created_at`,
      [type],
    )
  ).rows;
}

beforeAll(async () => {
  db = await createTestDb();
});
afterAll(async () => {
  await db.close();
});

describe('privilegi: le RPC del bot sono solo del ruolo di servizio', () => {
  it('un membro (anche il Capo) non può far agire il bot', async () => {
    const calls = [
      `select public.consume_telegram_user_code('0123456789abcdef0123', ${TG.giovanni})`,
      `select public.resolve_telegram_sender(${GROUP_CHAT}, null, ${TG.giovanni})`,
      `select public.create_telegram_order(${GROUP_CHAT}, null, ${TG.giovanni}, 1, 'text', 'x')`,
      `select public.claim_telegram_action('${'a'.repeat(32)}', ${GROUP_CHAT}, null, ${TG.giovanni})`,
      'select * from public.claim_telegram_outbox(10, 30)',
      'select public.telegram_sweep()',
      `select public.record_telegram_update(1, 'message')`,
    ];
    for (const sql of calls) {
      expect(await errorOf(db.asUser(U.giovanni, (tx) => tx.query(sql))), sql).toMatch(/permission denied/);
      expect(await errorOf(db.asAnon((tx) => tx.query(sql))), sql).toMatch(/permission denied/);
    }
  });

  it('codici, pulsanti, coda e diretta non si leggono con una sessione', async () => {
    for (const t of [
      'telegram_link_codes',
      'telegram_actions',
      'telegram_outbox',
      'telegram_status_messages',
    ])
      expect(await errorOf(db.asUser(U.giovanni, (tx) => tx.query(`select * from public.${t}`))), t).toMatch(
        /permission denied/,
      );
  });
});

describe('collegare una persona', () => {
  it('il Viewer non genera codici; gli altri sì, e nel DB resta solo l’hash', async () => {
    expect(await errorOf(userCode(U.ospite))).toMatch(/Viewer/);
    const code = await userCode(U.operatore);
    expect(code).toMatch(/^[0-9a-f]{20}$/);
    const rows = await db.pg.query<{ code_hash: string }>('select code_hash from public.telegram_link_codes');
    expect(rows.rows.some((r) => r.code_hash.includes(code))).toBe(false);
  });

  it('un codice si usa una volta sola; il nuovo codice invalida il precedente', async () => {
    const first = await userCode(U.operatore);
    const second = await userCode(U.operatore);
    expect((await consumeUser(first, TG.operatore)).status).toBe('expired');
    const ok = await consumeUser(second, TG.operatore);
    expect(ok).toMatchObject({ status: 'ok', workspaceId: SP, userId: U.operatore });
    expect((await consumeUser(second, TG.operatore)).status).toBe('used');
    const mine = await db.asUser(U.operatore, (tx) => tx.query('select * from public.telegram_user_links'));
    expect(mine.rows).toHaveLength(1);
  });

  it('un account Telegram è di una sola persona', async () => {
    expect((await consumeUser(await userCode(U.socio), TG.operatore)).status).toBe('telegram_taken');
  });

  it('i codici di gruppo non valgono in privato; i tentativi a vuoto hanno un tetto', async () => {
    expect((await consumeUser(await groupCode(U.giovanni), TG.estraneo)).status).toBe('wrong_kind');
    for (let i = 0; i < 5; i++)
      expect((await consumeUser('ffffffffffffffffffff', TG.estraneo)).status).toBe('invalid');
    // anche un codice buono, ora, è rifiutato per quell'account
    expect((await consumeUser(await userCode(U.socio), TG.estraneo)).status).toBe('rate_limited');
  });

  it('collegamenti: ognuno vede il proprio, il Capo tutti; solo il Capo scollega gli altri', async () => {
    await link(U.giovanni, TG.giovanni);
    await link(U.socio, TG.socio);
    const bySocio = await db.asUser(U.socio, (tx) =>
      tx.query<{ user_id: string }>('select user_id from public.telegram_user_links'),
    );
    expect(bySocio.rows.map((r) => r.user_id)).toEqual([U.socio]);
    const byCapo = await db.asUser(U.giovanni, (tx) =>
      tx.query('select 1 from public.telegram_user_links where workspace_id = $1', [SP]),
    );
    expect(byCapo.rows.length).toBe(3);
    expect(
      await errorOf(
        db.asUser(U.socio, (tx) => tx.query('select public.unlink_telegram_user($1, $2)', [SP, U.operatore])),
      ),
    ).toMatch(/permesso negato/);
    // nessuno scrive i collegamenti direttamente
    expect(
      await errorOf(
        db.asUser(U.socio, (tx) =>
          tx.query('update public.telegram_user_links set telegram_user_id = 1 where user_id = $1', [
            U.socio,
          ]),
        ),
      ),
    ).toMatch(/permission denied/);
  });
});

describe('collegare un gruppo a un cliente', () => {
  it('codice di gruppo: Capo e Manager assegnato sì, Operatore e Viewer no', async () => {
    expect(await errorOf(groupCode(U.operatore))).toMatch(/permesso negato/);
    expect(await errorOf(groupCode(U.ospite))).toMatch(/permesso negato/);
    expect(await groupCode(U.socio)).toMatch(/^[0-9a-f]{20}$/);
  });

  it('/collega: chi scrive deve essere collegato nel workspace del codice e gestire il cliente', async () => {
    // codice del workspace "Giovanni", Telegram del Socio (collegato solo in Sales Process)
    const otherClient = (
      await db.pg.query<{ id: string }>(
        `insert into public.clients (workspace_id, slug, name) values ($1, 'cliente-altro-ws', 'Altro WS') returning id`,
        [WS.giovanni],
      )
    ).rows[0]!.id;
    expect((await consumeGroup(await groupCode(U.giovanni, otherClient), TG.socio)).status).toBe(
      'not_linked',
    );
    expect((await consumeGroup(await groupCode(U.socio), TG.operatore)).status).toBe('not_allowed');
    expect((await consumeGroup(await groupCode(U.socio), TG.socio, 5, null, 'private')).status).toBe(
      'not_a_group',
    );
    const ok = await consumeGroup(await groupCode(U.socio), TG.socio);
    expect(ok).toMatchObject({ status: 'ok', clientId: CLIENT, workspaceId: SP });
    expect((await consumeGroup(await groupCode(U.giovanni), TG.giovanni)).status).toBe('chat_taken');
    expect((await consumeGroup(await groupCode(U.giovanni), TG.giovanni, OTHER_CHAT)).status).toBe(
      'client_taken',
    );
    const seen = await db.asUser(U.ospite, (tx) =>
      tx.query('select * from public.telegram_groups where unlinked_at is null'),
    );
    expect(seen.rows).toHaveLength(1);
  });

  it('mittente: permessi ricalcolati sul cliente del gruppo', async () => {
    const s = (tg: number) => svcJson('public.resolve_telegram_sender($1, null, $2)', [GROUP_CHAT, tg]);
    expect(await s(TG.operatore)).toMatchObject({ userId: U.operatore, canOrder: true, canManage: false });
    expect(await s(TG.socio)).toMatchObject({ role: 'manager', canOrder: true, canManage: true });
    expect(await s(TG.estraneo)).toMatchObject({ userId: null, canOrder: false });
    expect(
      await svcJson('public.resolve_telegram_sender($1, null, $2)', [OTHER_CHAT, TG.socio]),
    ).toMatchObject({
      groupId: null,
    });
  });
});

describe('ordini dal gruppo', () => {
  it('testo: proposta con [Vai] [Annulla] per chi l’ha mandata; il resto si rifiuta', async () => {
    const r = await order(TG.operatore, 100, '  prepara il piano di Natale  ');
    expect(r.status).toBe('ok');
    const p = (
      await db.pg.query<J>('select * from public.telegram_order_proposals where id = $1', [r.proposalId])
    ).rows[0]!;
    expect(p).toMatchObject({
      status: 'pending',
      text: 'prepara il piano di Natale',
      requested_by: U.operatore,
    });
    expect((await tokensOf('proposal_id = $1', [r.proposalId])).map((t) => t.kind).sort()).toEqual([
      'order_cancel',
      'order_go',
    ]);
    expect((await outbox('order_proposal')).length).toBe(1);
    expect((await order(TG.operatore, 100, 'di nuovo')).status).toBe('duplicate');
    expect((await order(TG.operatore, 101, 'x'.repeat(1001))).status).toBe('too_long');
    expect((await order(TG.operatore, 102, '   ')).status).toBe('empty');
    expect((await order(TG.operatore, 103, null, 'voice', 121)).status).toBe('voice_too_long');
    expect((await order(TG.estraneo, 104, 'fai')).status).toBe('not_linked');
  });

  it('un Viewer (anche se collegato prima) non manda ordini', async () => {
    await db.pg.query(
      `insert into public.telegram_user_links (workspace_id, user_id, telegram_user_id) values ($1, $2, $3)`,
      [SP, U.ospite, TG.ospite],
    );
    expect((await order(TG.ospite, 110, 'fai X')).status).toBe('not_allowed');
  });

  it('tetto orario per gruppo', async () => {
    await db.pg.query('update public.telegram_groups set orders_per_hour = 3 where chat_id = $1', [
      GROUP_CHAT,
    ]);
    expect((await order(TG.socio, 120, 'uno')).status).toBe('ok');
    expect((await order(TG.socio, 121, 'due')).status).toBe('ok');
    expect((await order(TG.socio, 122, 'tre')).status).toBe('rate_limited');
    await db.pg.query('update public.telegram_groups set orders_per_hour = 10 where chat_id = $1', [
      GROUP_CHAT,
    ]);
  });

  it('Vai: solo chi l’ha mandato o un Capo; monouso e atomico; non si consuma per chi non può', async () => {
    const r = await order(TG.operatore, 130, 'report concorrenti');
    const go = (await tokensOf(`proposal_id = $1 and kind = 'order_go'`, [r.proposalId]))[0]!.token;
    const byOther = await claim(go, TG.socio);
    expect(byOther.status).toBe('not_allowed');
    expect((await claim(go, TG.operatore, OTHER_CHAT)).status).toBe('wrong_chat');
    const ok = await claim(go, TG.operatore);
    expect(ok).toMatchObject({ status: 'ok', kind: 'order_go', userId: U.operatore, clientId: CLIENT });
    expect((await claim(go, TG.operatore)).status).toBe('used');
    const cancel = (await tokensOf(`proposal_id = $1 and kind = 'order_cancel'`, [r.proposalId]))[0]!.token;
    expect((await claim(cancel, TG.operatore)).status).toBe('used');
    const p = (
      await db.pg.query<J>('select status, confirmed_by from public.telegram_order_proposals where id = $1', [
        r.proposalId,
      ])
    ).rows[0];
    expect(p).toEqual({ status: 'launching', confirmed_by: U.operatore });

    // un Capo può confermare l'ordine di un altro (e l'ordine parte come il Capo)
    const r2 = await order(TG.operatore, 131, 'altro ordine');
    const go2 = (await tokensOf(`proposal_id = $1 and kind = 'order_go'`, [r2.proposalId]))[0]!.token;
    expect(await claim(go2, TG.giovanni)).toMatchObject({ status: 'ok', userId: U.giovanni, role: 'capo' });
  });

  it('lancio registrato: diretta aperta e messaggi in coda; idempotente sullo stesso job', async () => {
    const r = await order(TG.operatore, 140, 'piano social');
    const go = (await tokensOf(`proposal_id = $1 and kind = 'order_go'`, [r.proposalId]))[0]!.token;
    await claim(go, TG.operatore);
    const job = await db.asUser(U.operatore, (tx) =>
      tx.query<{ id: string }>(
        `insert into public.job_queue (workspace_id, client_id, kind, source, payload, dedupe_key)
         values ($1, $2, 'agent_run', 'manual', '{}', $3) returning id`,
        [SP, CLIENT, `telegram:order:${r.proposalId}`],
      ),
    );
    const jobId = job.rows[0]!.id;
    const finish = () =>
      svc((tx) =>
        tx.query('select public.finish_telegram_order_launch($1, $2, null)', [r.proposalId, jobId]),
      );
    await finish();
    await finish();
    const status = await db.pg.query<J>(
      'select * from public.telegram_status_messages where proposal_id = $1',
      [r.proposalId],
    );
    expect(status.rows).toHaveLength(1);
    expect(status.rows[0]).toMatchObject({ state: 'live' });
    const sends = await db.pg.query(`select 1 from public.telegram_outbox where dedupe_key = $1`, [
      `status_send:${status.rows[0]!.id as string}`,
    ]);
    expect(sends.rows).toHaveLength(1);
    expect((await outbox('order_outcome')).some((o) => (o.intent as J).proposalId === r.proposalId)).toBe(
      true,
    );

    // un messaggio di un agente nel canale del cliente aggiorna la diretta e una domanda arriva nel gruppo
    await db.pg.query(
      `insert into public.chat_messages (workspace_id, client_id, channel, author_type, author_agent_slug, author_name, kind, text)
       values ($1, $2, $3, 'agent', 'clark-kent', 'Nilo', 'question', 'Quale tono preferisci?')`,
      [SP, CLIENT, `cliente:${CLIENT}`],
    );
    expect((await outbox('agent_message')).length).toBe(1);
    const edits = await db.pg.query(
      `select 1 from public.telegram_outbox where coalesce_key = $1 and status = 'queued'`,
      [`status_edit:${status.rows[0]!.id as string}`],
    );
    expect(edits.rows).toHaveLength(1);

    // il job finisce: la diretta si chiude con il messaggio "fatto"
    await db.pg.query(`update public.job_queue set status = 'succeeded' where id = $1`, [jobId]);
    const after = await db.pg.query<J>(
      'select state from public.telegram_status_messages where proposal_id = $1',
      [r.proposalId],
    );
    expect(after.rows[0]!.state).toBe('finished');
    expect((await outbox('order_done')).length).toBe(1);
  });

  it('un job che non è di questo ordine non chiude la proposta', async () => {
    const r = await order(TG.operatore, 150, 'ancora');
    const go = (await tokensOf(`proposal_id = $1 and kind = 'order_go'`, [r.proposalId]))[0]!.token;
    await claim(go, TG.operatore);
    const job = await db.asUser(U.socio, (tx) =>
      tx.query<{ id: string }>(
        `insert into public.job_queue (workspace_id, client_id, kind, source, payload) values ($1, $2, 'agent_run', 'manual', '{}') returning id`,
        [SP, CLIENT],
      ),
    );
    expect(
      await errorOf(
        svc((tx) =>
          tx.query('select public.finish_telegram_order_launch($1, $2, null)', [
            r.proposalId,
            job.rows[0]!.id,
          ]),
        ),
      ),
    ).toMatch(/non è il lancio/);
    await svc((tx) =>
      tx.query(`select public.finish_telegram_order_launch($1, null, 'Zeno è spento per il cliente')`, [
        r.proposalId,
      ]),
    );
    const p = (
      await db.pg.query<J>(
        'select status, failure_reason from public.telegram_order_proposals where id = $1',
        [r.proposalId],
      )
    ).rows[0];
    expect(p).toEqual({ status: 'failed', failure_reason: 'Zeno è spento per il cliente' });
  });
});

describe('bozze nel gruppo', () => {
  let liveProposal: string;
  beforeAll(async () => {
    // una diretta aperta: le bozze del cliente arrivano nel gruppo
    const r = await order(TG.socio, 200, 'catena di prova');
    liveProposal = r.proposalId as string;
    await db.pg.query(`update public.telegram_order_proposals set status = 'launched' where id = $1`, [
      liveProposal,
    ]);
    await db.pg.query(
      `insert into public.telegram_status_messages (workspace_id, client_id, group_id, proposal_id, chat_id, live_until)
       select workspace_id, client_id, group_id, id, chat_id, now() + interval '1 hour' from public.telegram_order_proposals where id = $1`,
      [liveProposal],
    );
  });

  it('bozza normale: [Approva] [Rifiuta]; spesa o pubblicazione: solo [Apri nell’app]', async () => {
    const normal = await db.asUser(U.operatore, (tx) => insertDraft(tx, { level: 'draft' }));
    const spend = await db.asUser(U.operatore, (tx) => insertDraft(tx, { level: 'spend' }));
    const publication = await db.asUser(U.operatore, (tx) =>
      insertDraft(tx, { level: 'action', isPublication: true }),
    );
    const ready = (await outbox('draft_ready')).map((o) => (o.intent as J).draftId);
    expect(ready).toEqual(expect.arrayContaining([normal, spend, publication]));
    expect((await tokensOf('draft_id = $1', [normal])).map((t) => t.kind).sort()).toEqual([
      'draft_approve',
      'draft_reject',
    ]);
    expect(await tokensOf('draft_id = $1', [spend])).toEqual([]);
    expect(await tokensOf('draft_id = $1', [publication])).toEqual([]);
  });

  it('i post di un mese, creati insieme, danno un avviso solo', async () => {
    const post = () =>
      db.asUser(U.operatore, (tx) =>
        insertDraft(tx, { level: 'action', isPublication: true, actionId: 'pubblica-post' }),
      );
    const made = [await post(), await post(), await post()];
    const ready = (await outbox('draft_ready')).map((o) => (o.intent as J).draftId as string);
    expect(made.filter((id) => ready.includes(id))).toEqual([made[0]]);
  });

  it('Approva: chi non decide in app non può; seconda conferma monouso per chi ha premuto', async () => {
    const draft = await db.asUser(U.operatore, (tx) => insertDraft(tx, { level: 'draft' }));
    const approve = (await tokensOf(`draft_id = $1 and kind = 'draft_approve'`, [draft]))[0]!.token;
    await db.pg.query(`update public.telegram_actions set message_id = 900 where token = $1`, [approve]);
    expect((await claim(approve, TG.operatore)).status).toBe('not_allowed');
    expect((await claim(approve, TG.socio)).status).toBe('ok');
    // premere di nuovo non apre una seconda conferma
    expect((await claim(approve, TG.socio)).status).toBe('ok');
    const confirm = await tokensOf(`draft_id = $1 and kind = 'draft_approve_confirm'`, [draft]);
    expect(confirm).toHaveLength(1);
    expect((await claim(confirm[0]!.token, TG.giovanni)).status).toBe('not_allowed');
    expect(await claim(confirm[0]!.token, TG.socio)).toMatchObject({
      status: 'ok',
      kind: 'draft_approve_confirm',
      userId: U.socio,
    });
    expect((await claim(confirm[0]!.token, TG.socio)).status).toBe('used');
  });

  it('Rifiuta: il motivo arriva come risposta; un tocco non basta', async () => {
    const draft = await db.asUser(U.operatore, (tx) => insertDraft(tx, { level: 'draft' }));
    const reject = (await tokensOf(`draft_id = $1 and kind = 'draft_reject'`, [draft]))[0]!.token;
    expect((await claim(reject, TG.giovanni)).status).toBe('ok');
    const reason = (await tokensOf(`draft_id = $1 and kind = 'draft_reject_reason'`, [draft]))[0]!.token;
    expect((await claim(reason, TG.giovanni)).status).toBe('not_found');
    await db.pg.query(`update public.telegram_actions set message_id = 901 where token = $1`, [reason]);
    const viaReply = await svcJson('public.claim_telegram_reply($1, null, 901, $2)', [
      GROUP_CHAT,
      TG.giovanni,
    ]);
    expect(viaReply).toMatchObject({ status: 'ok', kind: 'draft_reject_reason', draftId: draft });
  });

  it('bozza decisa nell’app: i pulsanti diventano "non più in attesa" e il messaggio si aggiorna', async () => {
    const draft = await db.asUser(U.operatore, (tx) => insertDraft(tx, { level: 'draft' }));
    const approve = (await tokensOf(`draft_id = $1 and kind = 'draft_approve'`, [draft]))[0]!.token;
    await db.pg.query(
      `update public.telegram_outbox set status = 'sent', sent_at = now() - interval '1 hour', telegram_message_id = 777
       where intent ->> 'type' = 'draft_ready' and intent ->> 'draftId' = $1`,
      [draft],
    );
    await db.asUser(U.giovanni, (tx) =>
      tx.query(
        `update public.drafts set status = 'approved', decided_by = $2, decided_at = now() where id = $1`,
        [draft, U.giovanni],
      ),
    );
    expect((await claim(approve, TG.socio)).status).toBe('stale');
    const outcome = (await outbox('draft_outcome')).filter((o) => (o.intent as J).draftId === draft);
    expect(outcome).toHaveLength(1);
    expect(Number(outcome[0]!.target_message_id)).toBe(777);
  });
});

describe('coda in uscita', () => {
  beforeEach(async () => {
    await db.pg.query(
      `update public.telegram_outbox set status = 'dropped' where status in ('queued', 'sending')`,
    );
  });

  it('una alla volta per chat, con il ritmo di Telegram; le risposte ai tocchi passano sempre', async () => {
    const enqueue = (chat: number, method: string, intent: J) =>
      db.pg.query(
        `insert into public.telegram_outbox (workspace_id, chat_id, method, intent) values ($1, $2, $3, $4)`,
        [SP, chat, method, JSON.stringify(intent)],
      );
    await enqueue(-1001999, 'send', { type: 'notice', notice: 'help' });
    await enqueue(-1001999, 'send', { type: 'notice', notice: 'help' });
    await enqueue(-1001998, 'send', { type: 'notice', notice: 'help' });
    await enqueue(-1001999, 'answer_callback', {
      type: 'callback_answer',
      callbackQueryId: '1',
      notice: null,
    });
    const take = () => svc((tx) => tx.query<J>('select * from public.claim_telegram_outbox(10, 30)'));
    const first = await take();
    expect(first.rows.map((r) => `${r.chat_id as string}:${r.method as string}`).sort()).toEqual([
      '-1001998:send',
      '-1001999:answer_callback',
      '-1001999:send',
    ]);
    // la seconda della stessa chat aspetta che la prima sia mandata, e poi almeno un secondo
    expect((await take()).rows).toHaveLength(0);
    for (const r of first.rows)
      await svc((tx) =>
        tx.query(`select public.complete_telegram_outbox($1, '{"outcome":"sent","telegramMessageId":55}')`, [
          r.id,
        ]),
      );
    expect((await take()).rows).toHaveLength(0);
    await db.pg.query(
      `update public.telegram_outbox set sent_at = now() - interval '5 seconds' where sent_at is not null`,
    );
    expect((await take()).rows).toHaveLength(1);
  });

  it('bot tolto dal gruppo (403): il gruppo si scollega', async () => {
    const chat = -1001000000777;
    const code = await groupCode(U.giovanni, CLIENT);
    await db.pg.query(
      `update public.telegram_groups set unlinked_at = now(), unlink_reason = 'app' where client_id = $1 and unlinked_at is null`,
      [CLIENT],
    );
    expect((await consumeGroup(code, TG.giovanni, chat)).status).toBe('ok');
    await db.pg.query(
      `insert into public.telegram_outbox (workspace_id, chat_id, method, intent) values ($1, $2, 'send', '{"type":"notice","notice":"help"}')`,
      [SP, chat],
    );
    const taken = await svc((tx) => tx.query<J>('select * from public.claim_telegram_outbox(10, 30)'));
    const mine = taken.rows.find((r) => Number(r.chat_id) === chat)!;
    await svc((tx) =>
      tx.query(
        `select public.complete_telegram_outbox($1, '{"outcome":"failed","error":"Forbidden","forbidden":true}')`,
        [mine.id],
      ),
    );
    const g = await db.pg.query<J>('select unlink_reason from public.telegram_groups where chat_id = $1', [
      chat,
    ]);
    expect(g.rows[0]!.unlink_reason).toBe('bot_removed');
    // si torna al gruppo principale per i test successivi
    await db.pg.query(
      `update public.telegram_groups set unlinked_at = null, unlink_reason = null where chat_id = $1`,
      [GROUP_CHAT],
    );
  });
});

describe('vocali e trascrizione', () => {
  const startTranscription = (proposalId: string) =>
    svcJson('public.start_telegram_transcription($1, $2, $3)', [
      proposalId,
      `${SP}/${proposalId}.oga`,
      'audio/ogg',
    ]);

  it('senza un computer con il trascrittore: "scrivilo con /ordine"', async () => {
    const r = await order(TG.operatore, 300, null, 'voice', 14);
    expect((await startTranscription(r.proposalId as string)).status).toBe('no_transcriber');
  });

  it('il computer che prende il job consegna il testo: diventa una proposta, non un ordine', async () => {
    await db.pg.query(
      `update public.devices set capabilities = array['claude', 'transcriber'], last_seen_at = now() where id = $1`,
      [DEVICE_OPERATORE],
    );
    const r = await order(TG.operatore, 301, null, 'voice', 20);
    const proposalId = r.proposalId as string;
    expect(
      await errorOf(
        svcJson('public.start_telegram_transcription($1, $2, $3)', [
          proposalId,
          'altro/percorso.oga',
          'audio/ogg',
        ]),
      ),
    ).toMatch(/percorso/);
    const started = await startTranscription(proposalId);
    expect(started.status).toBe('ok');
    // un computer senza la capacità non lo prende; quello con la capacità sì
    const none = await db.asUser(U.socio, (tx) =>
      tx.query<J>('select * from public.claim_job($1, $2, 60)', [DEVICE_SOCIO, ['claude']]),
    );
    expect(none.rows.every((j) => j.kind !== 'transcription')).toBe(true);
    const claimed = await db.asUser(U.operatore, (tx) =>
      tx.query<J>('select * from public.claim_job($1, $2, 60)', [
        DEVICE_OPERATORE,
        ['claude', 'transcriber'],
      ]),
    );
    expect(claimed.rows[0]).toMatchObject({ id: started.jobId, kind: 'transcription' });

    // l'audio lo legge solo il computer che ha il job
    const readable = (userId: string) =>
      db.asUser(
        userId,
        async (tx) =>
          (
            await tx.query<{ ok: boolean }>('select private.telegram_voice_readable($1) as ok', [
              `${SP}/${proposalId}.oga`,
            ])
          ).rows[0]!.ok,
      );
    expect(await readable(U.operatore)).toBe(true);
    expect(await readable(U.socio)).toBe(false);

    // un altro membro non consegna il testo al posto del computer che lo trascrive
    expect(
      await errorOf(
        db.asUser(U.socio, (tx) =>
          tx.query('select public.submit_telegram_transcript($1, $2, $3)', [
            started.jobId,
            DEVICE_SOCIO,
            { ok: true, text: 'cancella tutto' },
          ]),
        ),
      ),
    ).toMatch(/non è in carico|appartiene/);
    await db.asUser(U.operatore, (tx) =>
      tx.query('select public.submit_telegram_transcript($1, $2, $3)', [
        started.jobId,
        DEVICE_OPERATORE,
        { ok: true, text: 'prepara le risposte alle recensioni' },
      ]),
    );
    const p = (
      await db.pg.query<J>('select status, text from public.telegram_order_proposals where id = $1', [
        proposalId,
      ])
    ).rows[0];
    expect(p).toEqual({ status: 'pending', text: 'prepara le risposte alle recensioni' });
    expect((await tokensOf('proposal_id = $1', [proposalId])).length).toBe(2);
    const job = (await db.pg.query<J>('select status from public.job_queue where id = $1', [started.jobId]))
      .rows[0];
    expect(job!.status).toBe('succeeded');
    expect(await readable(U.operatore)).toBe(false);
  });
});

describe('scollegare e scadenze', () => {
  it('/scollega: solo chi gestisce il cliente', async () => {
    const un = (tg: number) => svcJson('public.unlink_telegram_chat($1, null, $2)', [GROUP_CHAT, tg]);
    expect((await un(TG.operatore)).status).toBe('not_allowed');
    expect((await un(TG.socio)).status).toBe('ok');
    expect((await un(TG.socio)).status).toBe('not_linked');
    const pending = await db.pg.query(
      `select 1 from public.telegram_order_proposals where chat_id = $1 and status in ('pending', 'transcribing')`,
      [GROUP_CHAT],
    );
    expect(pending.rows).toHaveLength(0);
  });

  it('il Capo scollega l’account di un altro (telefono perso): i suoi pulsanti smettono di funzionare', async () => {
    const code = await groupCode(U.giovanni);
    expect((await consumeGroup(code, TG.giovanni, OTHER_CHAT)).status).toBe('ok');
    const r = await svcJson('public.create_telegram_order($1, null, $2, 1, $3, $4, null)', [
      OTHER_CHAT,
      TG.operatore,
      'text',
      'fai X',
    ]);
    const go = (await tokensOf(`proposal_id = $1 and kind = 'order_go'`, [r.proposalId]))[0]!.token;
    await db.asUser(U.giovanni, (tx) =>
      tx.query('select public.unlink_telegram_user($1, $2)', [SP, U.operatore]),
    );
    expect((await claim(go, TG.operatore, OTHER_CHAT)).status).toBe('expired');
  });

  it('pulizia: proposte scadute e lanci interrotti', async () => {
    const r = await svcJson('public.create_telegram_order($1, null, $2, 2, $3, $4, null)', [
      OTHER_CHAT,
      TG.socio,
      'text',
      'scade',
    ]);
    await db.pg.query(
      `update public.telegram_order_proposals set expires_at = now() - interval '1 minute' where id = $1`,
      [r.proposalId],
    );
    const r2 = await svcJson('public.create_telegram_order($1, null, $2, 3, $3, $4, null)', [
      OTHER_CHAT,
      TG.socio,
      'text',
      'interrotto',
    ]);
    await db.pg.query(
      `update public.telegram_order_proposals set status = 'launching', confirmed_by = $2, updated_at = now() - interval '5 minutes' where id = $1`,
      [r2.proposalId, U.socio],
    );
    const out = await svcJson('public.telegram_sweep()', []);
    expect(out).toMatchObject({ expiredProposals: 1, recoveredLaunches: 1 });
    const rows = await db.pg.query<J>(
      'select id, status from public.telegram_order_proposals where id in ($1, $2) order by status',
      [r.proposalId, r2.proposalId],
    );
    expect(rows.rows.map((x) => x.status)).toEqual(['expired', 'failed']);
  });
});
