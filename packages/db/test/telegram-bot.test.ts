import { heroNameOf, TelegramApiError } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLIENT, insertDraft, U } from './helpers.ts';
import { createWorld, GROUP, OTHER_GROUP, PEOPLE, privateWith, SP, type World } from './telegram-world.ts';

/**
 * Il bot Telegram da capo a fondo, sul DB vero (PGlite con le migrazioni) e con i finti al posto di Telegram, del
 * trascrittore e dello Storage: collegamenti, ordini da testo e da vocale, Vai, diretta, bozze, ignorati, ritmo.
 */
let w: World;

beforeAll(async () => {
  w = await createWorld();
});
afterAll(async () => {
  await w.close();
});

const texts = (chatId: number) => w.api.messagesIn(chatId).map((m) => m.text);
const lastText = (chatId: number) => w.api.lastIn(chatId)?.text ?? '';
const prop = async (id: string) =>
  (
    await w.db.pg.query<Record<string, unknown>>(
      'select * from public.telegram_order_proposals where id = $1',
      [id],
    )
  ).rows[0]!;
const proposals = async () =>
  (
    await w.db.pg.query<Record<string, unknown>>(
      'select * from public.telegram_order_proposals order by created_at',
    )
  ).rows;
const outboxCount = async () =>
  Number(
    (await w.db.pg.query<{ n: number }>('select count(*)::int as n from public.telegram_outbox')).rows[0]!.n,
  );

describe('collegare persone e gruppo', () => {
  it('/start <codice> in privato lega la persona; il codice non si riusa', async () => {
    const { code } = await w.repoFor(U.giovanni).createUserCode(SP);
    const out = await w.bot.handleUpdate(
      w.updates.message({
        chat: privateWith(PEOPLE.giovanni),
        from: PEOPLE.giovanni,
        text: `/start ${code}`,
      }),
    );
    expect(out).toMatchObject({ status: 'handled', what: 'user_linked' });
    await w.drain();
    expect(lastText(PEOPLE.giovanni.id)).toMatch(/^Fatto, .+: da ora i tuoi ordini partono come te\.$/);
    expect(await w.repoFor(U.giovanni).getMyLink(SP)).toMatchObject({ telegramUserId: PEOPLE.giovanni.id });

    await w.bot.handleUpdate(
      w.updates.message({ chat: privateWith(PEOPLE.socio), from: PEOPLE.socio, text: `/start ${code}` }),
    );
    await w.drain();
    expect(lastText(PEOPLE.socio.id)).toBe('Codice non valido.');
  });

  it('gli altri si collegano; un account Telegram è di una sola persona', async () => {
    await w.linkPerson(U.socio, PEOPLE.socio);
    await w.linkPerson(U.operatore, PEOPLE.operatore);
    await w.drain();
    // l'account di Giovanni non si collega a un'altra persona
    const { code } = await w
      .repoFor(U.ospite)
      .createUserCode(SP)
      .catch(() => ({ code: '' }));
    expect(code).toBe(''); // il Viewer non ha codici
    const { code: c2 } = await w.repoFor(U.socio).createUserCode(SP);
    await w.bot.handleUpdate(
      w.updates.message({ chat: privateWith(PEOPLE.giovanni), from: PEOPLE.giovanni, text: `/start ${c2}` }),
    );
    await w.drain();
    expect(lastText(PEOPLE.giovanni.id)).toBe("Questo account Telegram è già collegato a un'altra persona.");
  });

  it('un account sconosciuto riceve al massimo un suggerimento al giorno', async () => {
    const say = (text: string) =>
      w.bot.handleUpdate(
        w.updates.message({ chat: privateWith(PEOPLE.estraneo), from: PEOPLE.estraneo, text }),
      );
    expect((await say('ciao')).status).toBe('handled');
    expect(await say('ciao di nuovo')).toMatchObject({ status: 'ignored' });
    await w.drain();
    expect(texts(PEOPLE.estraneo.id)).toEqual([
      "Non ti conosco ancora: collega il tuo account dall'app (Team → Telegram).",
    ]);
  });

  it('/collega lega il gruppo al cliente; chi non gestisce il cliente non può', async () => {
    const { code } = await w.repoFor(U.giovanni).createGroupCode(CLIENT);
    // un Operatore non lega: il codice resta buono
    await w.bot.handleUpdate(
      w.updates.message({ chat: GROUP, from: PEOPLE.operatore, text: `/collega ${code}` }),
    );
    await w.drain();
    expect(lastText(GROUP.id)).toBe('Non hai il ruolo per farlo.');
    await w.bot.handleUpdate(
      w.updates.message({ chat: GROUP, from: PEOPLE.giovanni, text: `/collega ${code}` }),
    );
    await w.drain();
    expect(lastText(GROUP.id)).toMatch(/^Questo gruppo ora è di .+\. Mandate un vocale o \/ordine/);
    expect(await w.repoFor(U.giovanni).listGroups(SP, { clientId: CLIENT })).toHaveLength(1);
    // un altro gruppo non può prendere lo stesso cliente
    const second = await w.repoFor(U.giovanni).createGroupCode(CLIENT);
    await w.bot.handleUpdate(
      w.updates.message({ chat: OTHER_GROUP, from: PEOPLE.giovanni, text: `/collega ${second.code}` }),
    );
    await w.drain();
    expect(lastText(OTHER_GROUP.id)).toMatch(/ha già un gruppo/);
  });
});

describe('ordine scritto: proposta, Vai, diretta', () => {
  let proposalId: string;

  it('/ordine diventa una proposta con Vai e Annulla; testo mostrato per intero', async () => {
    const text = 'prepara le risposte alle recensioni di dicembre';
    const u = w.updates.message({ chat: GROUP, from: PEOPLE.operatore, text: `/ordine ${text}` });
    expect(await w.bot.handleUpdate(u)).toMatchObject({ status: 'handled', what: 'order_proposed' });
    await w.drain();
    const m = w.api.lastIn(GROUP.id)!;
    expect(m.text).toMatch(new RegExp(`^Ho capito: «${text}»\\. Lo passo a Zeno per .+\\?$`));
    expect(m.replyToMessageId).toBe(u.message.message_id);
    expect(m.buttons.flat().map((b) => b.text)).toEqual(['Vai', 'Annulla']);
    for (const b of m.buttons.flat())
      if (b.kind === 'callback') expect(new TextEncoder().encode(b.data).length).toBeLessThanOrEqual(64);
    proposalId = String((await proposals()).at(-1)!.id);
    expect(w.launches).toHaveLength(0); // nulla parte prima di Vai
  });

  it('Vai di un altro (non Capo, non l’autore) non vale e non consuma il pulsante', async () => {
    const m = w.api.lastIn(GROUP.id)!;
    const go = w.api.callbackDataOf(GROUP.id, m.messageId, 'Vai')!;
    await w.bot.handleUpdate(
      w.updates.callback({ chat: GROUP, from: PEOPLE.socio, messageId: m.messageId, data: go }),
    );
    await w.drain();
    expect(w.api.answers.at(-1)?.text).toBe('Non è tuo.');
    expect(w.launches).toHaveLength(0);
    expect((await prop(proposalId)).status).toBe('pending');
  });

  it('Vai di chi ha mandato l’ordine: parte COME lui, con la chiave anti-doppione; la diretta si apre', async () => {
    const m = w.api.lastIn(GROUP.id)!;
    const go = w.api.callbackDataOf(GROUP.id, m.messageId, 'Vai')!;
    await w.bot.handleUpdate(
      w.updates.callback({ chat: GROUP, from: PEOPLE.operatore, messageId: m.messageId, data: go }),
    );
    await w.drain();
    expect(w.launches).toEqual([
      expect.objectContaining({
        userId: U.operatore,
        clientId: CLIENT,
        text: 'prepara le risposte alle recensioni di dicembre',
        // la chiave deriva dal token del Vai (mai letto da una sessione), non dall'id della proposta
        dedupeKey: `telegram:order:${(await w.tokens('order_go', proposalId))[0]}`,
      }),
    ]);
    expect((await prop(proposalId)).status).toBe('launched');
    // il messaggio della proposta diventa l'esito, senza pulsanti
    const edited = w.api.get(GROUP.id, m.messageId)!;
    expect(edited.text).toMatch(/^Partito: Zeno è al lavoro per .+\.$/);
    expect(edited.buttons).toEqual([]);
    // un secondo Vai non lancia due volte
    await w.bot.handleUpdate(
      w.updates.callback({ chat: GROUP, from: PEOPLE.operatore, messageId: m.messageId, data: go }),
    );
    await w.drain();
    expect(w.launches).toHaveLength(1);
    expect(w.api.answers.at(-1)?.text).toBe('Già usato.');
    // il messaggio di stato in diretta c'è, uno solo, con "Apri in Live" come pulsante (https)
    const status = w.api.messagesIn(GROUP.id).find((x) => x.text.startsWith('Ordine di '))!;
    expect(status.text).toMatch(/«prepara le risposte alle recensioni di dicembre»/);
    expect(status.text).toMatch(/Zeno · in coda/);
    expect(status.buttons.flat()).toEqual([expect.objectContaining({ kind: 'url', text: 'Apri in Live' })]);
  });

  it('la diretta si aggiorna con la chat degli agenti e finisce con "Fatto"', async () => {
    const jobId = w.launches[0]!.jobId;
    await w.db.pg.query(`update public.job_queue set status = 'running' where id = $1`, [jobId]);
    await w.db.pg.query(
      `insert into public.runs (workspace_id, agent_slug, client_id, status, job_id) values
         ($1, 'nick-fury', $2, 'running', $3), ($1, 'tony-stark', $2, 'awaiting_approval', null)`,
      [SP, CLIENT, jobId],
    );
    await w.db.pg.query(
      `insert into public.chat_messages (workspace_id, client_id, channel, author_type, author_agent_slug, author_name, kind, text)
       values ($1, $2, $3, 'agent', 'tony-stark', 'Tony', 'status', 'Bozza pronta: 3 annunci.')`,
      [SP, CLIENT, `cliente:${CLIENT}`],
    );
    await w.drain();
    const status = w.api.messagesIn(GROUP.id).find((x) => x.text.startsWith('Ordine di '))!;
    expect(status.edits).toBeGreaterThanOrEqual(1);
    expect(status.text).toMatch(/Zeno · al lavoro/);
    expect(status.text).toContain(`${heroNameOf('tony-stark')} · attende l'ok — Bozza pronta: 3 annunci.`);
    await w.db.pg.query(
      `update public.job_queue set status = 'succeeded', completed_at = now() where id = $1`,
      [jobId],
    );
    await w.drain();
    expect(lastText(GROUP.id)).toMatch(/^Fatto: l'ordine per .+ è concluso\./);
    expect(w.api.messagesIn(GROUP.id).filter((x) => x.text.startsWith('Ordine di '))).toHaveLength(1);
    const final = w.api.messagesIn(GROUP.id).find((x) => x.text.startsWith('Ordine di '))!;
    expect(final.text).toMatch(/Concluso alle \d\d[:.]\d\d/);
  });

  it('Annulla chiude la proposta; un ordine troppo lungo si rifiuta senza tagliarlo', async () => {
    await w.bot.handleUpdate(
      w.updates.message({ chat: GROUP, from: PEOPLE.operatore, text: '/ordine fai una cosa' }),
    );
    await w.drain();
    const m = w.api.lastIn(GROUP.id)!;
    const no = w.api.callbackDataOf(GROUP.id, m.messageId, 'Annulla')!;
    await w.bot.handleUpdate(
      w.updates.callback({ chat: GROUP, from: PEOPLE.operatore, messageId: m.messageId, data: no }),
    );
    await w.drain();
    expect(w.api.get(GROUP.id, m.messageId)!.text).toMatch(/^Annullato/);
    expect(w.launches).toHaveLength(1);

    await w.bot.handleUpdate(
      w.updates.message({ chat: GROUP, from: PEOPLE.operatore, text: `/ordine ${'x'.repeat(1001)}` }),
    );
    await w.drain();
    expect(lastText(GROUP.id)).toBe('Ordine troppo lungo (max 1000 caratteri).');
    await w.bot.handleUpdate(w.updates.message({ chat: GROUP, from: PEOPLE.operatore, text: '/ordine' }));
    await w.drain();
    expect(lastText(GROUP.id)).toBe('Scrivi cosa fare dopo /ordine.');
  });

  it('un messaggio che inizia con @bot è un ordine; le chiacchiere no', async () => {
    const before = (await proposals()).length;
    await w.bot.handleUpdate(
      w.updates.message({ chat: GROUP, from: PEOPLE.operatore, text: 'buongiorno a tutti' }),
    );
    await w.bot.handleUpdate(
      w.updates.message({ chat: GROUP, from: PEOPLE.operatore, text: 'ho scritto a @HqLabSimBot ieri' }),
    );
    expect((await proposals()).length).toBe(before);
    await w.bot.handleUpdate(
      w.updates.message({ chat: GROUP, from: PEOPLE.operatore, text: '@HqLabSimBot, lista dei concorrenti' }),
    );
    expect((await proposals()).length).toBe(before + 1);
    expect((await proposals()).at(-1)!.text).toBe('lista dei concorrenti');
  });
});

describe('cosa non diventa mai un ordine', () => {
  const orderText = '/ordine cancella tutto';
  it('inoltrati, di un bot, via bot, scritti come gruppo: ignorati', async () => {
    const before = (await proposals()).length;
    const sent = await outboxCount();
    const cases = [
      w.updates.message({ chat: GROUP, from: PEOPLE.operatore, text: orderText, forwarded: true }),
      w.updates.message({ chat: GROUP, from: { id: 8001, firstName: 'Bot', isBot: true }, text: orderText }),
      w.updates.message({ chat: GROUP, from: PEOPLE.operatore, text: orderText, viaBot: true }),
      w.updates.message({ chat: GROUP, from: PEOPLE.operatore, text: orderText, senderChat: true }),
    ];
    for (const u of cases) expect(await w.bot.handleUpdate(u)).toMatchObject({ status: 'ignored' });
    expect((await proposals()).length).toBe(before);
    expect(await outboxCount()).toBe(sent);
  });

  it('un update ripetuto non si lavora due volte; uno malformato si ignora', async () => {
    const u = w.updates.message({ chat: GROUP, from: PEOPLE.operatore, text: '/ordine una volta sola' });
    expect(await w.bot.handleUpdate(u)).toMatchObject({ status: 'handled' });
    expect(await w.bot.handleUpdate(u)).toEqual({ status: 'duplicate' });
    expect(await w.bot.handleUpdate({ update_id: 5, message: { text: 12 } })).toEqual({ status: 'invalid' });
    expect(await w.bot.handleUpdate('boh')).toEqual({ status: 'invalid' });
    await w.drain();
  });

  it('chi non è collegato riceve un solo suggerimento; un Viewer non ordina; una chat non legata si ignora', async () => {
    const stranger = { id: 7777, firstName: 'Sconosciuto' };
    const before = (await proposals()).length;
    expect(
      await w.bot.handleUpdate(w.updates.message({ chat: GROUP, from: stranger, text: '/ordine fai X' })),
    ).toMatchObject({ what: 'link_hint' });
    expect(
      await w.bot.handleUpdate(w.updates.message({ chat: GROUP, from: stranger, text: '/ordine fai Y' })),
    ).toMatchObject({ status: 'ignored' });
    await w.linkPerson(U.ospite, PEOPLE.ospite).catch(() => undefined);
    expect((await proposals()).length).toBe(before);
    // un Viewer collegato non ordina
    await w.db.pg.query(
      `insert into public.telegram_user_links (workspace_id, user_id, telegram_user_id) values ($1, $2, $3) on conflict do nothing`,
      [SP, U.ospite, PEOPLE.ospite.id],
    );
    expect(
      await w.bot.handleUpdate(
        w.updates.message({ chat: GROUP, from: PEOPLE.ospite, text: '/ordine fai Z' }),
      ),
    ).toMatchObject({ what: 'not_allowed' });
    expect((await proposals()).length).toBe(before);
    // chat mai legata: silenzio
    const loose = { id: -1009999999999, type: 'supergroup' as const, title: 'Libero' };
    expect(
      await w.bot.handleUpdate(
        w.updates.message({ chat: loose, from: PEOPLE.giovanni, text: '/ordine fai K' }),
      ),
    ).toMatchObject({ status: 'ignored', why: 'chat_not_linked' });
    await w.drain();
    expect(w.api.messagesIn(loose.id)).toHaveLength(0);
  });
});

describe('vocale: passa dal job di trascrizione', () => {
  it('senza un computer che trascrive: "scrivilo con /ordine", e l’audio non resta', async () => {
    await w.voice(PEOPLE.operatore, 'prepara le risposte alle recensioni');
    await w.drain();
    expect(lastText(GROUP.id)).toBe('Non posso ascoltare i vocali adesso: scrivilo con /ordine …');
    expect(w.audio.size).toBe(0);
    expect((await proposals()).at(-1)!.status).toBe('failed');
  });

  it('con il trascrittore: il computer prende il job, trascrive e la proposta chiede Vai', async () => {
    await w.enableTranscriber();
    await w.voice(PEOPLE.operatore, 'prepara le risposte alle recensioni');
    const p = (await proposals()).at(-1)!;
    expect(p.status).toBe('transcribing');
    expect(w.audio.size).toBe(1);
    expect(w.launches.length).toBe(1);
    expect(await w.transcribeAll()).toBe(1);
    expect(w.transcriber.calls).toHaveLength(1);
    await w.drain();
    expect(lastText(GROUP.id)).toBe(
      `Ho capito: «prepara le risposte alle recensioni». Lo passo a Zeno per ${await clientName()}?`,
    );
    const done = await prop(String(p.id));
    expect(done.status).toBe('pending');
    // l'audio si cancella appena la proposta esce da `transcribing`
    expect(w.audio.size).toBe(0);
    expect(
      (
        await w.db.pg.query<{ voice_storage_path: string | null }>(
          'select voice_storage_path from public.telegram_order_proposals where id = $1',
          [p.id],
        )
      ).rows[0]!.voice_storage_path,
    ).toBeNull();
    // il job di trascrizione è chiuso dal DB, non due volte dal worker
    const job = await w.db.pg.query<{ status: string }>(
      `select status from public.job_queue where kind = 'transcription' order by created_at desc limit 1`,
    );
    expect(job.rows[0]!.status).toBe('succeeded');
  });

  it('vocale troppo lungo o troppo grande, e trascrizione che non riesce', async () => {
    await w.voice(PEOPLE.operatore, 'lungo', { seconds: 121 });
    await w.drain();
    expect(lastText(GROUP.id)).toBe('Vocale troppo lungo (max 2 minuti).');

    // audio che il trascrittore non riconosce: la proposta cade e il gruppo lo sa
    w.api.addFile('rotto', new TextEncoder().encode('rumore'));
    await w.bot.handleUpdate(
      w.updates.message({
        chat: GROUP,
        from: PEOPLE.operatore,
        voice: { fileId: 'rotto', seconds: 5, size: 6 },
      }),
    );
    await w.transcribeAll();
    await w.drain();
    expect(lastText(GROUP.id)).toBe('Non sono riuscito a capire il vocale: scrivilo con /ordine …');
    expect((await proposals()).at(-1)!.status).toBe('failed');
    expect(w.audio.size).toBe(0);
  });

  it('il download del vocale che fallisce avvisa subito e non lascia audio', async () => {
    w.api.failNext('getFile', new TelegramApiError('network', 'rete assente'));
    await w.voice(PEOPLE.operatore, 'non arriverà');
    await w.drain();
    expect(lastText(GROUP.id)).toBe('Non sono riuscito a capire il vocale: scrivilo con /ordine …');
    expect(w.audio.size).toBe(0);
  });
});

describe('bozze: Approva e Rifiuta solo dove si può', () => {
  const draftIn = async (level: 'draft' | 'spend', isPublication = false): Promise<string> =>
    w.db.pg.transaction(async (tx) => insertDraft(tx, { level, isPublication }));

  it('bozza semplice: [Apri nell’app] [Approva] [Rifiuta]; seconda conferma; poi esito sul messaggio originale', async () => {
    await w.db.pg.query(`update public.telegram_groups set notify = 'all' where chat_id = $1`, [GROUP.id]);
    const draftId = await draftIn('draft');
    await w.drain();
    const ready = w.api.messagesIn(GROUP.id).find((m) => m.text.startsWith('Bozza pronta: Bozza di prova'))!;
    expect(ready.buttons.flat().map((b) => b.text)).toEqual(["Apri nell'app", 'Approva', 'Rifiuta']);

    // un Operatore preme Approva: non decide in app, quindi nemmeno qui
    const approve = w.api.callbackDataOf(GROUP.id, ready.messageId, 'Approva')!;
    await w.bot.handleUpdate(
      w.updates.callback({ chat: GROUP, from: PEOPLE.operatore, messageId: ready.messageId, data: approve }),
    );
    await w.drain();
    expect(w.api.answers.at(-1)?.text).toBe('Non è tuo.');
    expect(w.decisions).toHaveLength(0);

    // il Capo preme Approva: arriva la seconda conferma, la bozza non è ancora decisa
    await w.bot.handleUpdate(
      w.updates.callback({ chat: GROUP, from: PEOPLE.giovanni, messageId: ready.messageId, data: approve }),
    );
    await w.drain();
    expect(w.decisions).toHaveLength(0);
    const confirm = w.api.lastIn(GROUP.id)!;
    expect(confirm.text).toMatch(/^Sicuro di approvare «Bozza di prova»\?/);
    expect(confirm.buttons.flat().map((b) => b.text)).toEqual(['Sì, approva', 'Annulla']);
    const yes = w.api.callbackDataOf(GROUP.id, confirm.messageId, 'Sì')!;
    // la conferma è di chi ha premuto
    await w.bot.handleUpdate(
      w.updates.callback({ chat: GROUP, from: PEOPLE.socio, messageId: confirm.messageId, data: yes }),
    );
    expect(w.decisions).toHaveLength(0);
    await w.bot.handleUpdate(
      w.updates.callback({ chat: GROUP, from: PEOPLE.giovanni, messageId: confirm.messageId, data: yes }),
    );
    await w.drain();
    expect(w.decisions).toEqual([{ userId: U.giovanni, draftId, action: 'approve' }]);
    expect(w.api.get(GROUP.id, ready.messageId)!.text).toMatch(/^Bozza di prova\nBozza approvata da .+\.$/);
    expect(w.api.get(GROUP.id, ready.messageId)!.buttons).toEqual([]);
    // un secondo "Sì" non decide due volte
    await w.bot.handleUpdate(
      w.updates.callback({ chat: GROUP, from: PEOPLE.giovanni, messageId: confirm.messageId, data: yes }),
    );
    expect(w.decisions).toHaveLength(1);
  });

  it('Rifiuta chiede il motivo come risposta; senza risposta della stessa persona non decide', async () => {
    const draftId = await draftIn('draft');
    await w.drain();
    const ready = w.api
      .messagesIn(GROUP.id)
      .filter((m) => m.text.startsWith('Bozza pronta'))
      .at(-1)!;
    const reject = w.api.callbackDataOf(GROUP.id, ready.messageId, 'Rifiuta')!;
    await w.bot.handleUpdate(
      w.updates.callback({ chat: GROUP, from: PEOPLE.socio, messageId: ready.messageId, data: reject }),
    );
    await w.drain();
    const ask = w.api.lastIn(GROUP.id)!;
    expect(ask.text).toMatch(
      /^Perché rifiuti «Bozza di prova»\? Rispondi a questo messaggio con il motivo\./,
    );
    expect(ask.forceReply).toBe(true);
    // il pulsante "Annulla" accanto non basta a rifiutare; e un tocco sul token del motivo non esiste
    expect(w.decisions.filter((d) => d.action === 'reject')).toHaveLength(0);
    // un altro che risponde non decide
    await w.bot.handleUpdate(
      w.updates.message({
        chat: GROUP,
        from: PEOPLE.giovanni,
        text: 'no perché no',
        replyTo: { messageId: ask.messageId, fromBot: true },
      }),
    );
    expect(w.decisions.filter((d) => d.action === 'reject')).toHaveLength(0);
    await w.bot.handleUpdate(
      w.updates.message({
        chat: GROUP,
        from: PEOPLE.socio,
        text: 'Tono troppo informale',
        replyTo: { messageId: ask.messageId, fromBot: true },
      }),
    );
    expect(w.decisions.at(-1)).toEqual({
      userId: U.socio,
      draftId,
      action: 'reject',
      reason: 'Tono troppo informale',
    });
    await w.drain();
    expect(w.api.get(GROUP.id, ready.messageId)!.text).toMatch(
      /Bozza rifiutata da .+: Tono troppo informale\./,
    );
  });

  it('spese e pubblicazioni: solo [Apri nell’app], mai Approva; nemmeno forzando un pulsante', async () => {
    await draftIn('spend');
    await draftIn('draft', true);
    await w.drain();
    const asks = w.api
      .messagesIn(GROUP.id)
      .filter((m) => m.text.startsWith('Bozza pronta'))
      .slice(-2);
    expect(asks).toHaveLength(2);
    for (const m of asks) {
      expect(m.text).toContain("Si approva solo nell'app.");
      expect(m.buttons.flat().map((b) => b.text)).toEqual(["Apri nell'app"]);
    }
    expect(
      await w.db.pg.query(
        `select 1 from public.telegram_actions where kind in ('draft_approve', 'draft_reject') and draft_id in (select id from public.drafts where requires_capo)`,
      ),
    ).toMatchObject({ rows: [] });
  });

  it('una bozza decisa nell’app toglie i pulsanti dal gruppo', async () => {
    const draftId = await draftIn('draft');
    await w.drain();
    const ready = w.api
      .messagesIn(GROUP.id)
      .filter((m) => m.text.startsWith('Bozza pronta'))
      .at(-1)!;
    await w.db.asUser(U.giovanni, (tx) =>
      tx.query(
        `update public.drafts set status = 'approved', decided_by = $2, decided_at = now() where id = $1`,
        [draftId, U.giovanni],
      ),
    );
    await w.drain();
    expect(w.api.get(GROUP.id, ready.messageId)!.text).toMatch(/Bozza approvata/);
    const approve = w.api.callbackDataOf(GROUP.id, ready.messageId, 'Approva');
    expect(approve).toBeNull();
  });
});

describe('ritmo, errori e scollegamenti', () => {
  it('429: il messaggio si rimette in coda dopo retry_after; il token non compare mai negli errori', async () => {
    await w.bot.handleUpdate(w.updates.message({ chat: GROUP, from: PEOPLE.operatore, text: '/aiuto' }));
    w.api.failNext('sendMessage', new TelegramApiError('rate_limited', 'troppe richieste', 7));
    const r = await w.bot.drainOutbox();
    expect(r.retried).toBe(1);
    const row = (
      await w.db.pg.query<{ status: string; not_before: Date; attempts: number }>(
        `select status, not_before, attempts from public.telegram_outbox where intent ->> 'notice' = 'help' order by created_at desc limit 1`,
      )
    ).rows[0]!;
    expect(row.status).toBe('queued');
    expect(row.not_before.getTime()).toBeGreaterThan(Date.now() + 4000);

    w.api.failNext(
      'sendMessage',
      new TelegramApiError(
        'bad_request',
        'errore su https://api.telegram.org/bot123456:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/sendMessage',
      ),
    );
    await w.db.pg.query(
      `update public.telegram_outbox set not_before = now() - interval '1 second' where status = 'queued'`,
    );
    await w.drain();
    const failed = (
      await w.db.pg.query<{ error: string }>(
        `select error from public.telegram_outbox where status = 'failed' order by created_at desc limit 1`,
      )
    ).rows[0]!;
    expect(failed.error).not.toMatch(/AAAAAAAA|api\.telegram\.org/);
  });

  it('bot tolto dal gruppo (403): il gruppo si scollega; /scollega solo per chi gestisce', async () => {
    await w.bot.handleUpdate(w.updates.message({ chat: GROUP, from: PEOPLE.operatore, text: '/scollega' }));
    await w.drain();
    expect(lastText(GROUP.id)).toBe('Non hai il ruolo per farlo.');
    await w.bot.handleUpdate(w.updates.message({ chat: GROUP, from: PEOPLE.socio, text: '/scollega' }));
    await w.drain();
    expect(lastText(GROUP.id)).toMatch(/^Gruppo scollegato da /);
    expect(await w.repoFor(U.giovanni).listGroups(SP, { clientId: CLIENT })).toHaveLength(0);

    // di nuovo legato: il bot viene tolto dal gruppo
    await w.linkGroup();
    expect(await w.repoFor(U.giovanni).listGroups(SP, { clientId: CLIENT })).toHaveLength(1);
    await w.bot.handleUpdate(
      w.updates.botMemberChanged({
        chat: GROUP,
        by: PEOPLE.giovanni,
        bot: { id: 900000001, username: 'HqLabSimBot' },
        status: 'kicked',
      }),
    );
    expect(await w.repoFor(U.giovanni).listGroups(SP, { clientId: CLIENT })).toHaveLength(0);

    // 403 all'invio: stesso effetto
    await w.linkGroup();
    await w.bot.handleUpdate(w.updates.message({ chat: GROUP, from: PEOPLE.operatore, text: '/aiuto' }));
    w.api.failNext('sendMessage', new TelegramApiError('forbidden', 'bot espulso'));
    await w.drain();
    expect(await w.repoFor(U.giovanni).listGroups(SP, { clientId: CLIENT })).toHaveLength(0);
  });

  it('gruppo diventato supergruppo: il legame passa al nuovo id', async () => {
    await w.linkGroup();
    const old = { id: -4000000001, type: 'group' as const, title: 'Vecchio' };
    await w.bot.handleUpdate(w.updates.message({ chat: GROUP, from: PEOPLE.giovanni, text: '/scollega' }));
    await w.linkGroup(old);
    const n = await w.bot.handleUpdate(
      w.updates.message({ chat: old, from: PEOPLE.giovanni, migrateToChatId: -1005000000001 }),
    );
    expect(n).toMatchObject({ what: 'chat_migrated' });
    const groups = await w.repoFor(U.giovanni).listGroups(SP, { clientId: CLIENT });
    expect(groups[0]).toMatchObject({ chatId: -1005000000001, chatType: 'supergroup' });
  });
});

async function clientName(): Promise<string> {
  return (await w.db.pg.query<{ name: string }>('select name from public.clients where id = $1', [CLIENT]))
    .rows[0]!.name;
}
