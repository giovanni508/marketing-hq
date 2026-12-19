import { AGENT_CATALOG, chatChannelKey } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgliteDataStore } from '../src/pglite.ts';
import { CLIENT, errorOf, U, WS } from './helpers.ts';

const SP = WS.salesProcess;
const OTHER_USER = '00000000-0000-4000-8000-0000000000b2';
const SQUADRA = chatChannelKey(null);
const CANALE_CLIENTE = chatChannelKey(CLIENT);

let root: PgliteDataStore;
let capo: PgliteDataStore;
let manager: PgliteDataStore;
let operatore: PgliteDataStore;
let viewer: PgliteDataStore;
let estraneo: PgliteDataStore;
let otherClient: string;

beforeAll(async () => {
  root = await PgliteDataStore.create();
  capo = root.asUser(U.giovanni);
  manager = root.asUser(U.socio);
  operatore = root.asUser(U.operatore);
  viewer = root.asUser(U.ospite);
  const pg = root.db.pg;
  // Una persona che sta solo nel workspace "Giovanni".
  await pg.query(`insert into auth.users (id, email) values ($1, 'solo.chat@example.com')`, [OTHER_USER]);
  await pg.query(
    `insert into public.members (workspace_id, user_id, role, display_name, email) values ($1, $2, 'capo', 'Solo Chat', 'solo.chat@example.com')`,
    [WS.giovanni, OTHER_USER],
  );
  estraneo = root.asUser(OTHER_USER);
  // Un secondo cliente di Sales Process NON assegnato all'operatore.
  const c = await pg.query<{ id: string }>(
    `insert into public.clients (workspace_id, slug, name) values ($1, 'pizzeria-chat', 'Pizzeria Chat') returning id`,
    [SP],
  );
  otherClient = c.rows[0]!.id;
});
afterAll(async () => {
  await root.close();
});

const systemPost = (store: PgliteDataStore, extra: Record<string, unknown> = {}) =>
  store.chat.postAuthored({
    workspaceId: SP,
    clientId: CLIENT,
    author: { type: 'system' },
    authorName: 'HQ',
    kind: 'status',
    text: 'Nilo è in coda: parte appena un computer è libero.',
    ...extra,
  });

describe('chat: chi scrive come persona', () => {
  it('Capo, Manager e Operatore scrivono a proprio nome; il nome e l\u2019ora li decide il DB', async () => {
    const m = await operatore.chat.postAsPerson({ workspaceId: SP, clientId: CLIENT, text: 'Ciao squadra' });
    expect(m).toMatchObject({
      channel: CANALE_CLIENTE,
      clientId: CLIENT,
      author: { type: 'person', userId: U.operatore },
      authorName: 'Operatore Demo',
      kind: 'human',
      mentions: [],
      proposals: [],
      dedupeKey: null,
    });
    const g = await capo.chat.postAsPerson({ workspaceId: SP, clientId: null, text: 'Buongiorno' });
    expect(g.channel).toBe(SQUADRA);
    expect(g.authorName).toBe('Giovanni');
    const s = await manager.chat.postAsPerson({ workspaceId: SP, clientId: otherClient, text: 'Ok' });
    expect(s.clientId).toBe(otherClient);
  });

  it('un Viewer legge ma non scrive', async () => {
    const list = await viewer.chat.list(SP, SQUADRA);
    expect(list.length).toBeGreaterThan(0);
    expect(
      await errorOf(viewer.chat.postAsPerson({ workspaceId: SP, clientId: null, text: 'Posso?' })),
    ).toMatch(/row-level security/);
    expect(await errorOf(systemPost(viewer))).toMatch(/permesso negato/);
  });

  it('un membro di un altro workspace non legge e non scrive', async () => {
    expect(await estraneo.chat.list(SP, SQUADRA)).toEqual([]);
    expect(await estraneo.chat.list(SP, CANALE_CLIENTE)).toEqual([]);
    const n = await root.db.asUser(OTHER_USER, async (tx) =>
      Number(
        (await tx.query<{ n: number }>('select count(*)::int as n from public.chat_messages')).rows[0]?.n,
      ),
    );
    expect(n).toBe(0);
    expect(
      await errorOf(estraneo.chat.postAsPerson({ workspaceId: SP, clientId: null, text: 'Ciao' })),
    ).toMatch(/row-level security/);
    expect(await errorOf(systemPost(estraneo))).toMatch(/permesso negato/);
  });

  it('anon non vede nulla', async () => {
    const msg = await root.db
      .asAnon((tx) => tx.query('select * from public.chat_messages'))
      .then(
        () => 'letto',
        (e: Error) => e.message,
      );
    expect(msg).toMatch(/permission denied/);
  });

  it('una persona non scrive a nome di un agente, del sistema o di un collega, né con una chiave anti-doppione', async () => {
    const insert = (row: string) =>
      root.db.asUser(U.operatore, (tx) =>
        tx.query(
          `insert into public.chat_messages (workspace_id, author_type, author_user_id, author_agent_slug, author_name, kind, text, dedupe_key) values ${row}`,
          [SP],
        ),
      );
    expect(
      await errorOf(insert(`($1, 'agent', null, 'clark-kent', 'Nilo', 'status', 'Finto', null)`)),
    ).toMatch(/row-level security/);
    expect(
      await errorOf(insert(`($1, 'person', '${U.giovanni}', null, 'Giovanni', 'human', 'Finto', null)`)),
    ).toMatch(/row-level security/);
    expect(
      await errorOf(insert(`($1, 'person', '${U.operatore}', null, 'X', 'human', 'Finto', 'run:x:started')`)),
    ).toMatch(/row-level security/);
  });

  it('i messaggi non si modificano né si cancellano', async () => {
    const m = await operatore.chat.postAsPerson({ workspaceId: SP, clientId: null, text: 'Da non cambiare' });
    const upd = await root.db
      .asUser(U.operatore, (tx) =>
        tx.query(`update public.chat_messages set text = 'cambiato' where id = $1`, [m.id]),
      )
      .then(
        () => 'ok',
        (e: Error) => e.message,
      );
    expect(upd).toMatch(/permission denied/);
    const del = await root.db
      .asUser(U.giovanni, (tx) => tx.query(`delete from public.chat_messages where id = $1`, [m.id]))
      .then(
        () => 'ok',
        (e: Error) => e.message,
      );
    expect(del).toMatch(/permission denied/);
  });

  it('il DB rifiuta HTML e testi troppo lunghi', async () => {
    expect(
      await errorOf(operatore.chat.postAsPerson({ workspaceId: SP, clientId: null, text: '<b>ciao</b>' })),
    ).toMatch(/check constraint/);
    expect(
      await errorOf(operatore.chat.postAsPerson({ workspaceId: SP, clientId: null, text: 'a'.repeat(1001) })),
    ).toMatch(/check constraint/);
    expect(await errorOf(systemPost(operatore, { text: 'b'.repeat(281) }))).toMatch(/check constraint/);
  });
});

describe('chat: agenti e sistema solo dalla funzione post_chat_message', () => {
  it('chi opera sul cliente pubblica; la stessa chiave non crea doppioni', async () => {
    const first = await systemPost(operatore, { dedupeKey: 'job:prova:queued' });
    expect(first).toMatchObject({ author: { type: 'system' }, authorName: 'HQ', kind: 'status' });
    expect(await systemPost(capo, { dedupeKey: 'job:prova:queued' })).toBeNull();
    const agent = await operatore.chat.postAuthored({
      workspaceId: SP,
      clientId: CLIENT,
      author: { type: 'agent', agentSlug: 'clark-kent' },
      authorName: 'Nilo',
      kind: 'result',
      text: 'Ho risposto alla recensione 2★ di un cliente sui tempi di disdetta.',
      mentions: [{ type: 'agent', agentSlug: 'tony-stark', label: '@Kai' }],
    });
    expect(agent).toMatchObject({
      author: { type: 'agent', agentSlug: 'clark-kent' },
      mentions: [{ type: 'agent', agentSlug: 'tony-stark', label: '@Kai' }],
    });
  });

  it("l'operatore non scrive come agente sul canale di un cliente non assegnato", async () => {
    expect(await errorOf(systemPost(operatore, { clientId: otherClient }))).toMatch(/permesso negato/);
    expect(await systemPost(capo, { clientId: otherClient })).not.toBeNull();
  });

  it('una run scrive solo nel canale del suo cliente; agenti e sistema non usano "human"', async () => {
    const run = await operatore.runs.create({
      workspaceId: SP,
      agentSlug: 'clark-kent',
      clientId: CLIENT,
      automationId: null,
      chainRunId: null,
      jobId: null,
      status: 'running',
      input: {},
      launchedBy: U.operatore,
      deviceId: null,
      promptVersionId: null,
      modelUsage: [],
      costEstimatedEur: 0,
      costActualEur: null,
      score: null,
      attempts: 1,
      error: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      durationMs: null,
    });
    expect(await errorOf(systemPost(capo, { clientId: null, runId: run.id }))).toMatch(
      /canale del suo cliente/,
    );
    expect((await systemPost(operatore, { runId: run.id }))?.runId).toBe(run.id);
    expect(await errorOf(systemPost(capo, { kind: 'human' }))).toMatch(/status, handoff/);
  });
});

describe('chat: pagine, letti e non letti', () => {
  it('list restituisce gli ultimi messaggi in ordine e pagina con il cursore', async () => {
    const pg = root.db.pg;
    const c = await pg.query<{ id: string }>(
      `insert into public.clients (workspace_id, slug, name) values ($1, 'canale-pagine', 'Canale pagine') returning id`,
      [SP],
    );
    const clientId = c.rows[0]!.id;
    for (let i = 1; i <= 5; i++)
      await capo.chat.postAsPerson({ workspaceId: SP, clientId, text: `messaggio ${i}` });
    const channel = chatChannelKey(clientId);
    const last = await operatore.chat.list(SP, channel, { limit: 2 });
    expect(last.map((m) => m.text)).toEqual(['messaggio 4', 'messaggio 5']);
    const before = await operatore.chat.list(SP, channel, { limit: 2, beforeId: last[0]!.id });
    expect(before.map((m) => m.text)).toEqual(['messaggio 2', 'messaggio 3']);
    expect((await operatore.chat.get(last[1]!.id))?.text).toBe('messaggio 5');
  });

  it('non letti per canale, esclusi i propri, con le menzioni; markRead li azzera', async () => {
    const pg = root.db.pg;
    const c = await pg.query<{ id: string }>(
      `insert into public.clients (workspace_id, slug, name) values ($1, 'canale-letti', 'Canale letti') returning id`,
      [SP],
    );
    const clientId = c.rows[0]!.id;
    const channel = chatChannelKey(clientId);
    await capo.chat.postAsPerson({ workspaceId: SP, clientId, text: 'uno' });
    await capo.chat.postAsPerson({
      workspaceId: SP,
      clientId,
      text: '@Socio guarda qui',
      mentions: [{ type: 'person', userId: U.socio, label: '@Socio' }],
    });
    await manager.chat.postAsPerson({ workspaceId: SP, clientId, text: 'mio' });
    const forSocio = (await manager.chat.unreadCounts(SP)).find((u) => u.channel === channel);
    expect(forSocio).toMatchObject({ clientId, unread: 2, mentions: 1 });
    const forCapo = (await capo.chat.unreadCounts(SP)).find((u) => u.channel === channel);
    expect(forCapo?.unread).toBe(1);

    const read = await manager.chat.markRead(SP, channel);
    expect(read).toMatchObject({ userId: U.socio, channel, clientId });
    expect((await manager.chat.unreadCounts(SP)).find((u) => u.channel === channel)).toMatchObject({
      unread: 0,
      mentions: 0,
    });
    // un letto più vecchio non fa tornare indietro
    const firstMsg = (await manager.chat.list(SP, channel))[0]!;
    const again = await manager.chat.markRead(SP, channel, firstMsg.id);
    expect(again.lastReadAt).toBe(read.lastReadAt);
    await capo.chat.postAsPerson({ workspaceId: SP, clientId, text: 'nuovo' });
    expect((await manager.chat.unreadCounts(SP)).find((u) => u.channel === channel)?.unread).toBe(1);
    // i letti sono privati
    const others = await root.db.asUser(U.giovanni, async (tx) =>
      Number(
        (
          await tx.query<{ n: number }>(
            'select count(*)::int as n from public.chat_reads where user_id = $1',
            [U.socio],
          )
        ).rows[0]?.n,
      ),
    );
    expect(others).toBe(0);
  });

  it('anche un Viewer segna letto (ma solo per sé)', async () => {
    const r = await viewer.chat.markRead(SP, SQUADRA);
    expect(r.userId).toBe(U.ospite);
  });
});

describe('chat: Realtime', () => {
  it('chat_messages e chat_reads sono nella publication supabase_realtime', async () => {
    const r = await root.db.pg.query<{ tablename: string }>(
      `select tablename from pg_publication_tables where pubname = 'supabase_realtime'`,
    );
    const names = r.rows.map((x) => x.tablename);
    expect(names).toContain('chat_messages');
    expect(names).toContain('chat_reads');
  });
});

describe('revisione: nomi, run, bozze, menzioni e proposte li controlla il DB', () => {
  const newRun = (
    store: PgliteDataStore,
    agentSlug: string,
    clientId: string | null = CLIENT,
    launchedBy: string = U.operatore,
  ) =>
    store.runs.create({
      workspaceId: SP,
      agentSlug,
      clientId,
      automationId: null,
      chainRunId: null,
      jobId: null,
      status: 'running',
      input: {},
      launchedBy,
      deviceId: null,
      promptVersionId: null,
      modelUsage: [],
      costEstimatedEur: 0,
      costActualEur: null,
      score: null,
      attempts: 1,
      error: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      durationMs: null,
    });
  const personInsert = (cols: string, values: string, params: unknown[] = []) =>
    root.db.asUser(U.operatore, (tx) =>
      tx.query(
        `insert into public.chat_messages (workspace_id, author_type, author_user_id, author_name, kind, text, ${cols}) values ($1, 'person', '${U.operatore}', 'x', 'human', 'ciao', ${values}) returning id`,
        [SP, ...params],
      ),
    );

  it('il nome di agenti e sistema lo decide il DB: nessuno firma come un collega; posted_by registra chi ha scritto', async () => {
    const sys = await operatore.chat.postAuthored({
      workspaceId: SP,
      clientId: CLIENT,
      author: { type: 'system' },
      authorName: 'Giovanni',
      kind: 'status',
      text: 'Ho approvato io, procedete pure.',
    });
    expect(sys?.authorName).toBe('HQ');
    const agent = await operatore.chat.postAuthored({
      workspaceId: SP,
      clientId: CLIENT,
      author: { type: 'agent', agentSlug: 'clark-kent' },
      authorName: 'Giovanni',
      kind: 'status',
      text: 'Al lavoro.',
    });
    expect(agent?.authorName).toBe('Nilo');
    const posted = await root.db.pg.query<{ posted_by: string }>(
      'select posted_by from public.chat_messages where id = $1',
      [agent?.id],
    );
    expect(posted.rows[0]?.posted_by).toBe(U.operatore);
  });

  it('gli eroi del DB sono quelli del catalogo', async () => {
    for (const a of AGENT_CATALOG) {
      const r = await root.db.pg.query<{ n: string }>('select private.chat_hero_name($1) as n', [a.slug]);
      expect(r.rows[0]?.n, a.slug).toBe(a.hero.name);
    }
  });

  it("un agente non scrive sulla run o sulla bozza di un altro agente (il passaggio porta la bozza dell'autore)", async () => {
    const run = await newRun(operatore, 'tony-stark');
    const asAgent = (agentSlug: string, extra: Record<string, unknown>) =>
      operatore.chat.postAuthored({
        workspaceId: SP,
        clientId: CLIENT,
        author: { type: 'agent', agentSlug },
        authorName: 'x',
        kind: 'status',
        text: 'Fatto.',
        ...extra,
      });
    expect(await errorOf(asAgent('clark-kent', { runId: run.id }))).toMatch(/proprie run/);
    expect((await asAgent('tony-stark', { runId: run.id }))?.runId).toBe(run.id);
    const clarkRun = await newRun(operatore, 'clark-kent');
    const draft = await operatore.drafts.create({
      workspaceId: SP,
      runId: clarkRun.id,
      agentSlug: 'clark-kent',
      clientId: CLIENT,
      actionId: 'rispondi-recensione',
      level: 'action',
      isPublication: true,
      title: 'Risposta di prova',
      rationale: 'prova',
      estimatedImpact: null,
      estimatedCostEur: null,
      payload: { reviewId: 'r1', testo: 'Grazie!' },
      originalPayload: null,
      diff: null,
      status: 'pending',
      decisionReason: null,
      createdBy: U.operatore,
      executedAt: null,
      executionResult: null,
    } as never);
    expect(await errorOf(asAgent('tony-stark', { draftId: draft.id }))).toMatch(/proprie bozze/);
    // passaggio di consegne: Nilo (bozza propria) scrive sulla run di Kai
    expect((await asAgent('clark-kent', { runId: run.id, draftId: draft.id }))?.draftId).toBe(draft.id);
  });

  it('menzioni e proposte malformate, o proposte per un altro cliente, sono rifiutate', async () => {
    expect(await errorOf(personInsert('mentions', `'[{"foo": 1}]'::jsonb`))).toMatch(/menzione non valida/);
    expect(
      await errorOf(personInsert('mentions', `'[{"type": "person", "userId": "x", "label": "@x"}]'::jsonb`)),
    ).toMatch(/menzione non valida/);
    expect(
      await errorOf(
        personInsert(
          'client_id, proposals',
          `$2::uuid, jsonb_build_array(jsonb_build_object('agentSlug', 'tony-stark', 'clientId', $3::text, 'text', 'lancia'))`,
          [CLIENT, otherClient],
        ),
      ),
    ).toMatch(/proposta non valida/);
    const ok = await personInsert(
      'client_id, proposals',
      `$2::uuid, jsonb_build_array(jsonb_build_object('agentSlug', 'tony-stark', 'clientId', $3::text, 'text', 'lancia'))`,
      [CLIENT, CLIENT],
    );
    expect(ok.rows).toHaveLength(1);
    // una riga malformata inserita senza sessione (import, service role) non rende illeggibile il canale
    await root.db.pg.query(
      `insert into public.chat_messages (workspace_id, client_id, channel, author_type, author_user_id, author_name, kind, text, mentions, proposals) values ($1, $2::uuid, 'cliente:' || $2::uuid::text, 'person', $3, 'Operatore Demo', 'human', 'importato', '[{"foo": 1}]', '[{"bar": 2}]')`,
      [SP, CLIENT, U.operatore],
    );
    // il canale resta leggibile
    const imported = (await operatore.chat.list(SP, CANALE_CLIENTE, { limit: 200 })).find(
      (m) => m.text === 'importato',
    );
    expect(imported).toMatchObject({ mentions: [], proposals: [] });
  });

  it('una persona non collega al suo messaggio run, bozze o risposte di un altro canale', async () => {
    const run = await newRun(capo, 'clark-kent', otherClient, U.giovanni);
    expect(
      await errorOf(
        operatore.chat.postAsPerson({ workspaceId: SP, clientId: CLIENT, text: 'vedi', runId: run.id }),
      ),
    ).toMatch(/canale del suo cliente/);
    const inSquadra = await operatore.chat.postAsPerson({ workspaceId: SP, clientId: null, text: 'domanda' });
    expect(
      await errorOf(
        operatore.chat.postAsPerson({
          workspaceId: SP,
          clientId: CLIENT,
          text: 'risposta',
          replyTo: inSquadra.id,
        }),
      ),
    ).toMatch(/stesso canale/);
  });

  it('un nome lungo della persona viene accorciato, non blocca la scrittura', async () => {
    await root.db.pg.query(
      `update public.members set display_name = $1 where workspace_id = $2 and user_id = $3`,
      ['N'.repeat(120), SP, U.operatore],
    );
    try {
      const m = await operatore.chat.postAsPerson({ workspaceId: SP, clientId: null, text: 'nome lungo' });
      expect(m.authorName).toBe('N'.repeat(80));
    } finally {
      await root.db.pg.query(
        `update public.members set display_name = 'Operatore Demo' where workspace_id = $1 and user_id = $2`,
        [SP, U.operatore],
      );
    }
  });
});
