import { TelegramApiError as ApiError, TelegramBot } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CLIENT, errorOf, insertDraft, U } from './helpers.ts';
import { createWorld, DEVICE_OPERATORE, FORUM, GROUP, PEOPLE, SP, type World } from './telegram-world.ts';

/**
 * Correzioni della revisione (decisione 161, migrazione 20261219002000): chiave del lancio, testo che parte = testo
 * mostrato, pulsanti dopo lo scollegamento, avvisi della trascrizione, update ripetibili, migrazioni e 403 dei topic.
 */
interface ProposalRow {
  id: string;
  status: string;
  text: string | null;
  job_id: string | null;
  transcription_job_id: string | null;
  failure_reason: string | null;
}
let w: World;
let OTHER_CLIENT = '';

beforeAll(async () => {
  w = await createWorld();
  await w.linkPerson(U.giovanni, PEOPLE.giovanni);
  await w.linkPerson(U.operatore, PEOPLE.operatore);
  await w.linkPerson(U.socio, PEOPLE.socio);
  await w.linkGroup();
  OTHER_CLIENT = (
    await w.db.pg.query<{ id: string }>(
      `insert into public.clients (workspace_id, slug, name) values ($1, 'altro-cliente', 'Altro Cliente') returning id`,
      [SP],
    )
  ).rows[0]!.id;
  await w.drain();
});
afterAll(async () => {
  await w.close();
});

const lastText = (chatId: number) => w.api.lastIn(chatId)?.text ?? '';
const proposals = async () =>
  (await w.db.pg.query<ProposalRow>('select * from public.telegram_order_proposals order by created_at'))
    .rows;
const say = (text: string, from = PEOPLE.operatore, chat = GROUP) =>
  w.bot.handleUpdate(w.updates.message({ chat, from, text }));

describe('B1: la chiave del lancio non si può occupare', () => {
  it('un Operatore che occupa la vecchia chiave (id della proposta) non blocca né dirotta il Vai del Capo', async () => {
    await say('/ordine prepara le risposte');
    await w.drain();
    const p = (await proposals()).at(-1)!;
    // la chiave "prevedibile" della vecchia versione: l'Operatore la occupa con un job suo
    await w.db.asUser(U.operatore, (tx) =>
      tx.query(
        `insert into public.job_queue (workspace_id, client_id, kind, source, payload, dedupe_key)
         values ($1, $2, 'agent_run', 'manual', '{}', $3)`,
        [SP, CLIENT, `telegram:order:${p.id}`],
      ),
    );
    // la chiave vera dipende dal token del Vai, che una sessione non legge
    const read = await errorOf(
      w.db.asUser(U.operatore, (tx) => tx.query('select token from public.telegram_actions')),
    );
    expect(read).toMatch(/permission denied/);
    const m = w.api.lastIn(GROUP.id)!;
    const go = w.api.callbackDataOf(GROUP.id, m.messageId, 'Vai')!;
    await w.bot.handleUpdate(
      w.updates.callback({ chat: GROUP, from: PEOPLE.giovanni, messageId: m.messageId, data: go }),
    );
    await w.drain();
    expect((await proposals()).at(-1)!.status).toBe('launched');
    const job = (
      await w.db.pg.query<{ created_by: string; dedupe_key: string }>(
        'select created_by, dedupe_key from public.job_queue where id = $1',
        [(await proposals()).at(-1)!.job_id],
      )
    ).rows[0]!;
    expect(job.created_by).toBe(U.giovanni);
    expect(job.dedupe_key).toBe(`telegram:order:${go.slice(3)}`);
  });

  it('lo sweep non si ferma per una riga storta: job non corrispondente → proposta fallita, le altre si recuperano', async () => {
    const mk = async (id: number) => {
      const r = await w.botStore.proposals.create({
        place: { chatId: GROUP.id, messageThreadId: null },
        telegramUserId: PEOPLE.operatore.id,
        sourceMessageId: 9000 + id,
        source: 'text',
        text: `ordine ${id}`,
      });
      const pid = r.proposal!.id;
      await w.db.pg.query(
        `update public.telegram_order_proposals set status = 'launching', confirmed_by = $2, updated_at = now() - interval '5 minutes' where id = $1`,
        [pid, U.giovanni],
      );
      const token = (await w.tokens('order_go', pid))[0]!;
      return { pid, token };
    };
    const bad = await mk(1);
    const good = await mk(2);
    const job = (token: string, by: string) =>
      w.db.pg.query<{ id: string }>(
        `insert into public.job_queue (workspace_id, client_id, kind, source, payload, dedupe_key, created_by)
         values ($1, $2, 'agent_run', 'manual', '{}', $3, $4) returning id`,
        [SP, CLIENT, `telegram:order:${token}`, by],
      );
    await job(bad.token, U.operatore); // chiave occupata da un altro
    const goodJob = (await job(good.token, U.giovanni)).rows[0]!.id;
    const out = await w.botStore.sweep();
    expect(out.recoveredLaunches).toBe(2);
    const rows = Object.fromEntries((await proposals()).map((x) => [x.id, x]));
    expect(rows[bad.pid]).toMatchObject({ status: 'failed' });
    expect(rows[bad.pid]?.failure_reason).toMatch(/non corrispondente/);
    expect(rows[good.pid]).toMatchObject({ status: 'launched', job_id: goodJob });
    // e la pulizia successiva funziona ancora
    await expect(w.botStore.sweep()).resolves.toBeTruthy();
  });

  it('finish_telegram_order_launch con un job altrui fallisce nel DB; il bot lo trasforma in proposta fallita', async () => {
    await say('/ordine altro ordine');
    await w.drain();
    const p = (await proposals()).at(-1)!;
    const bot = new TelegramBot({
      store: w.botStore,
      api: w.api,
      audio: w.audio,
      appUrl: null,
      actions: {
        // un lancio che "restituisce" un job di un'altra persona (come adotterebbe una chiave occupata)
        orderToFury: async () => ({
          ok: true,
          jobId: (
            await w.db.pg.query<{ id: string }>(
              `select id from public.job_queue where created_by = $1 limit 1`,
              [U.operatore],
            )
          ).rows[0]!.id,
        }),
        decideDraft: async () => ({ ok: true }),
        enableAgentForClient: async () => ({ ok: true }),
      },
    });
    const m = w.api.lastIn(GROUP.id)!;
    const go = w.api.callbackDataOf(GROUP.id, m.messageId, 'Vai')!;
    expect(
      await bot.handleUpdate(
        w.updates.callback({ chat: GROUP, from: PEOPLE.giovanni, messageId: m.messageId, data: go }),
      ),
    ).toMatchObject({ status: 'handled' });
    const after = (await proposals()).find((x) => x.id === p.id)!;
    expect(after.status).toBe('failed');
  });
});

describe('C1: il testo salvato è quello mostrato e quello che parte', () => {
  const HIDDEN: Array<[string, string]> = [
    ['caratteri tag', 'fai X\u{E0049}\u{E0047}\u{E004E}'],
    ['bidi RLO', 'fai X\u202Eelif'],
    ['isolamento bidi', 'fai X\u2066nascosto\u2069'],
    ['zero width', 'fai\u200BX'],
    ['soft hyphen', 'fa\u00ADi X'],
    ['C1', 'fai X\u0085Y'],
    ['uso privato', 'fai X\uE000'],
    ['controllo C0', 'fai X\u0007'],
  ];
  it.each(HIDDEN)('testo con %s: rifiutato, nessuna proposta', async (_n, text) => {
    const before = (await proposals()).length;
    const out = await say(`/ordine ${text}`);
    expect(out).toMatchObject({ status: 'handled', what: 'order_invalid_text' });
    await w.drain();
    expect(lastText(GROUP.id)).toBe('Il testo contiene caratteri nascosti o di controllo: riscrivilo.');
    expect((await proposals()).length).toBe(before);
  });

  it('forma canonica: NFC e a capo uniformi; salvato = mostrato = lanciato', async () => {
    await say('/ordine caffe\u0301 e latte\r\nsenza zucchero');
    await w.drain();
    const p = (await proposals()).at(-1)!;
    expect(p.text).toBe('caffé e latte\nsenza zucchero');
    expect(lastText(GROUP.id)).toBe(`Ho capito: «${p.text}». Lo passo a Zeno per ${await clientName()}?`);
    const m = w.api.lastIn(GROUP.id)!;
    const before = w.launches.length;
    await w.bot.handleUpdate(
      w.updates.callback({
        chat: GROUP,
        from: PEOPLE.operatore,
        messageId: m.messageId,
        data: w.api.callbackDataOf(GROUP.id, m.messageId, 'Vai')!,
      }),
    );
    expect(w.launches.at(-1)!.text).toBe(p.text);
    expect(w.launches.length).toBe(before + 1);
  });

  it('una trascrizione con caratteri nascosti non diventa un ordine', async () => {
    await w.enableTranscriber();
    await w.voice(PEOPLE.operatore, 'fai X\u{E0049}\u{E0047}');
    await w.transcribeAll();
    await w.drain();
    expect(lastText(GROUP.id)).toBe('Il testo contiene caratteri nascosti o di controllo: riscrivilo.');
    const p = (await proposals()).at(-1)!;
    expect(p).toMatchObject({ status: 'failed', failure_reason: 'invalid_text' });
  });

  it('seconda barriera: un testo sporco arrivato per altra via non si mostra e non parte', async () => {
    await say('/ordine pulito');
    const p = (await proposals()).at(-1)!;
    await w.db.pg.query(`update public.telegram_order_proposals set text = $2 where id = $1`, [
      p.id,
      'pulito\u202E nascosto',
    ]);
    await w.drain();
    expect(w.api.messagesIn(GROUP.id).some((m) => m.text.includes('nascosto'))).toBe(false);
    const go = (await w.tokens('order_go', p.id))[0]!;
    const before = w.launches.length;
    await w.bot.handleUpdate(
      w.updates.callback({ chat: GROUP, from: PEOPLE.operatore, messageId: 1, data: `hq:${go}` }),
    );
    expect(w.launches.length).toBe(before);
    expect((await proposals()).find((x) => x.id === p.id)!.status).toBe('failed');
  });
});

describe('C2: i pulsanti non sopravvivono allo scollegamento', () => {
  it('Approva di una bozza vecchia non vale dopo /scollega o dallo scollegamento in app; nemmeno dopo un nuovo collegamento', async () => {
    await w.db.pg.query(`update public.telegram_groups set notify = 'all'`);
    await w.db.pg.transaction(async (tx) => insertDraft(tx, { level: 'draft' }));
    await w.drain();
    const ready = w.api
      .messagesIn(GROUP.id)
      .filter((m) => m.text.startsWith('Bozza pronta'))
      .at(-1)!;
    const approve = w.api.callbackDataOf(GROUP.id, ready.messageId, 'Approva')!;
    const group = (await w.repoFor(U.giovanni).listGroups(SP, { clientId: CLIENT }))[0]!;
    await w.repoFor(U.giovanni).unlinkGroup(group.id);
    const open = await w.db.pg.query(
      `select 1 from public.telegram_actions where chat_id = $1 and used_at is null and expires_at > now()`,
      [GROUP.id],
    );
    expect(open.rows).toHaveLength(0);
    await w.bot.handleUpdate(
      w.updates.callback({ chat: GROUP, from: PEOPLE.giovanni, messageId: ready.messageId, data: approve }),
    );
    await w.drain();
    expect(w.api.answers.at(-1)?.text).toBe('Scaduto.');
    // anche rilegando lo stesso gruppo, il vecchio pulsante resta scaduto
    await w.linkGroup();
    await w.bot.handleUpdate(
      w.updates.callback({ chat: GROUP, from: PEOPLE.giovanni, messageId: ready.messageId, data: approve }),
    );
    await w.drain();
    expect(w.api.answers.at(-1)?.text).toBe('Scaduto.');
    expect(w.decisions).toHaveLength(0);
  });

  it('un pulsante ancora valido nel DB ma con la chat non più legata non si consuma (claim richiede un gruppo attivo)', async () => {
    await say('/ordine ordine di prova per il claim');
    await w.drain();
    const p = (await proposals()).at(-1)!;
    const go = (await w.tokens('order_go', p.id))[0]!;
    // scollegamento "storto": senza passare da telegram_after_unlink
    await w.db.pg.query(
      `update public.telegram_groups set unlinked_at = now(), unlink_reason = 'app' where chat_id = $1 and unlinked_at is null`,
      [GROUP.id],
    );
    const claim = await w.botStore.actions.claim(
      go,
      { chatId: GROUP.id, messageThreadId: null },
      PEOPLE.operatore.id,
    );
    expect(claim.status).toBe('expired');
    const row = (
      await w.db.pg.query<{ used_at: Date | null }>(
        'select used_at from public.telegram_actions where token = $1',
        [go],
      )
    ).rows[0]!;
    expect(row.used_at).toBeNull();
    await w.linkGroup();
  });
});

describe('C4: trascrizione mai presa o scaduta', () => {
  const stuck = async (claimed: boolean) => {
    await w.enableTranscriber();
    await w.voice(PEOPLE.operatore, claimed ? 'preso ma mai finito' : 'mai preso');
    const p = (await proposals()).at(-1)!;
    expect(p.status).toBe('transcribing');
    if (claimed)
      await w.db.pg.query(`update public.job_queue set claimed_by = $2, status = 'running' where id = $1`, [
        p.transcription_job_id,
        DEVICE_OPERATORE,
      ]);
    await w.db.pg.query(
      `update public.telegram_order_proposals set created_at = now() - interval '11 minutes' where id = $1`,
      [p.id],
    );
    await w.botStore.sweep();
    await w.drain();
    return p;
  };
  it('mai presa: "Non posso ascoltare i vocali adesso" (no_transcriber), non "non sono riuscito"', async () => {
    const p = await stuck(false);
    expect(lastText(GROUP.id)).toBe('Non posso ascoltare i vocali adesso: scrivilo con /ordine …');
    expect((await proposals()).find((x) => x.id === p.id)).toMatchObject({
      status: 'failed',
      failure_reason: 'no_transcriber',
    });
    const job = (
      await w.db.pg.query<{ status: string }>('select status from public.job_queue where id = $1', [
        p.transcription_job_id,
      ])
    ).rows[0]!;
    expect(job.status).toBe('cancelled');
  });
  it('presa ma scaduta: "Non sono riuscito a capire il vocale"', async () => {
    await stuck(true);
    expect(lastText(GROUP.id)).toBe('Non sono riuscito a capire il vocale: scrivilo con /ordine …');
  });
});

describe('update ripetibili, migrazioni e 403 dei topic', () => {
  it('un errore temporaneo non fa perdere il messaggio: l’update si può rimandare', async () => {
    const create = vi
      .fn(w.botStore.proposals.create.bind(w.botStore.proposals))
      .mockRejectedValueOnce(new Error('connessione persa'));
    const flaky = new TelegramBot({
      store: { ...w.botStore, proposals: { ...w.botStore.proposals, create } },
      api: w.api,
      audio: w.audio,
      appUrl: null,
      actions: {
        orderToFury: async () => ({ ok: false, reason: 'x' }),
        decideDraft: async () => ({ ok: true }),
        enableAgentForClient: async () => ({ ok: true }),
      },
    });
    const before = (await proposals()).length;
    const u = w.updates.message({ chat: GROUP, from: PEOPLE.operatore, text: '/ordine importante' });
    expect(await flaky.handleUpdate(u)).toMatchObject({ status: 'error' });
    expect((await proposals()).length).toBe(before);
    expect(await flaky.handleUpdate(u)).toMatchObject({ status: 'handled', what: 'order_proposed' });
    expect((await proposals()).length).toBe(before + 1);
    // ora è visto: un terzo invio è un doppione
    expect(await flaky.handleUpdate(u)).toEqual({ status: 'duplicate' });
  });

  it('migrare verso una chat già legata non lancia: -1 e nulla si sposta', async () => {
    const code = (await w.repoFor(U.giovanni).createGroupCode(OTHER_CLIENT)).code;
    const other = { id: -1004000000009, type: 'supergroup' as const, title: 'Altro' };
    await w.bot.handleUpdate(
      w.updates.message({ chat: other, from: PEOPLE.giovanni, text: `/collega ${code}` }),
    );
    expect(await w.botStore.groups.migrateChat(other.id, GROUP.id)).toBe(-1);
    expect(
      await w.bot.handleUpdate(
        w.updates.message({ chat: other, from: PEOPLE.giovanni, migrateToChatId: GROUP.id }),
      ),
    ).toMatchObject({ status: 'ignored', why: 'migration_target_taken' });
    const g = await w.repoFor(U.giovanni).listGroups(SP, { clientId: OTHER_CLIENT });
    expect(g[0]!.chatId).toBe(other.id);
    expect(await w.botStore.groups.migrateChat(other.id, -1004000000010)).toBe(1);
  });

  it('403 a un topic scollega quel topic, non gli altri clienti del supergruppo; senza topic, la chat intera', async () => {
    const link = async (client: string, thread: number) => {
      const { code } = await w.repoFor(U.giovanni).createGroupCode(client);
      await w.bot.handleUpdate(
        w.updates.message({ chat: FORUM, from: PEOPLE.giovanni, text: `/collega ${code}`, threadId: thread }),
      );
    };
    // i due clienti hanno già altri gruppi: si scollegano per liberarli
    for (const g of await w.repoFor(U.giovanni).listGroups(SP)) await w.repoFor(U.giovanni).unlinkGroup(g.id);
    await link(CLIENT, 11);
    await link(OTHER_CLIENT, 12);
    expect((await w.repoFor(U.giovanni).listGroups(SP)).map((g) => g.messageThreadId).sort()).toEqual([
      11, 12,
    ]);
    await w.botStore.outbox.enqueueNotice({
      workspaceId: SP,
      place: { chatId: FORUM.id, messageThreadId: 11 },
      notice: 'help',
    });
    w.api.failNext('sendMessage', new ApiError('forbidden', 'topic chiuso'), FORUM.id);
    await w.drain();
    const left = await w.repoFor(U.giovanni).listGroups(SP);
    expect(left.map((g) => g.messageThreadId)).toEqual([12]);
    const err = (
      await w.db.pg.query<{ error: string }>(
        `select error from public.telegram_outbox where status = 'failed' order by created_at desc limit 1`,
      )
    ).rows[0]!;
    expect(err.error).toMatch(/403: topic 11/);
    // un 403 sul messaggio senza topic vale per la chat intera
    await w.botStore.outbox.enqueueNotice({
      workspaceId: SP,
      place: { chatId: FORUM.id, messageThreadId: null },
      notice: 'help',
    });
    w.api.failNext('sendMessage', new ApiError('forbidden', 'bot espulso'), FORUM.id);
    await w.drain();
    expect(await w.repoFor(U.giovanni).listGroups(SP)).toHaveLength(0);
    const err2 = (
      await w.db.pg.query<{ error: string }>(
        `select error from public.telegram_outbox where status = 'failed' order by created_at desc limit 1`,
      )
    ).rows[0]!;
    expect(err2.error).toMatch(/chat intera/);
  });

  it('le funzioni di ruolo non sono chiamabili da una sessione', async () => {
    for (const sql of [
      `select private.role_of('${SP}', '${U.giovanni}')`,
      `select private.can_operate_as('${SP}', '${CLIENT}', '${U.giovanni}')`,
      `select private.can_manage_as('${SP}', '${CLIENT}', '${U.giovanni}')`,
    ]) {
      expect(await errorOf(w.db.asUser(U.operatore, (tx) => tx.query(sql))), sql).toMatch(
        /permission denied/,
      );
      expect(await errorOf(w.db.asAnon((tx) => tx.query(sql))), sql).toMatch(/permission denied/);
    }
  });
});

async function clientName(): Promise<string> {
  return (await w.db.pg.query<{ name: string }>('select name from public.clients where id = $1', [CLIENT]))
    .rows[0]!.name;
}
