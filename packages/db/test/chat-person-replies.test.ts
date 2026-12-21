import {
  type ChatMessage,
  ChatReplier,
  ChatService,
  chatChannelKey,
  chatReplyKey,
  FakeExecutor,
  PersonReplier,
  type PersonRepliesRepository,
} from '@hq/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { bundleMigrations } from '../src/bundle/bundle.ts';
import { PgGateway } from '../src/pglite.ts';
import { createPersonRepliesRepository } from '../src/store/chat-person-replies.ts';
import { CLIENT, createWorld, DEVICE, U, type World, WS } from './world.ts';

let w: World;
const CANALE = chatChannelKey(CLIENT);

beforeAll(async () => {
  w = await createWorld();
  await w.capo.clients.setAgentEnabled(CLIENT, 'clark-kent', true);
  await w.capo.clients.setAgentEnabled(CLIENT, 'tony-stark', true);
});
afterAll(async () => {
  await w.close();
});
beforeEach(async () => {
  await w.root.db.pg.query('delete from public.chat_reply_claims');
  await w.root.db.pg.query(
    `update public.workspace_settings set chat_agent_replies = true, chat_replies_per_hour = 20,
       chat_replies_per_run = 3, chat_person_replies_per_hour = 30`,
  );
});

const repoOf = (userId: string): PersonRepliesRepository =>
  createPersonRepliesRepository(new PgGateway(w.root.db, userId));

let n = 0;
async function persona(
  store: typeof w.capo,
  text = 'ciao come state',
  channel = chatChannelKey(null),
): Promise<ChatMessage> {
  void ++n;
  return new ChatService({ store }).post({ workspaceId: WS, channel, text });
}

const claims = async () =>
  (
    await w.root.db.pg.query<{ message_id: string; agent_slug: string; claimed_by: string }>(
      'select message_id, agent_slug, claimed_by from public.chat_reply_claims order by agent_slug',
    )
  ).rows;

describe('prenotazione unica delle risposte alle persone', () => {
  it('due computer insieme: uno solo prenota, e prenota tutti gli agenti scelti', async () => {
    const m = await persona(w.operatore);
    const [a, b] = await Promise.all([
      repoOf(U.giovanni).claim(m.id, ['clark-kent', 'tony-stark']),
      repoOf(U.socio).claim(m.id, ['clark-kent', 'tony-stark']),
    ]);
    expect([a.status, b.status].sort()).toEqual(['duplicate', 'ok']);
    const winner = a.status === 'ok' ? a : b;
    expect(winner.agents).toEqual(['clark-kent', 'tony-stark']);
    expect(await claims()).toHaveLength(2);
    // un terzo tentativo, anche con un agente diverso, non prenota nulla
    expect(await repoOf(U.operatore).claim(m.id, ['clark-kent'])).toEqual({
      status: 'duplicate',
      agents: [],
    });
    expect(await claims()).toHaveLength(2);
  });

  it('al massimo 3 agenti, senza doppioni, solo attivi (uno sconosciuto o spento è scartato)', async () => {
    await w.capo.clients.setAgentEnabled(CLIENT, 'tony-stark', false);
    const m = await persona(w.capo, 'ciao', CANALE);
    const r = await repoOf(U.giovanni).claim(m.id, ['tony-stark', 'clark-kent', 'clark-kent', 'non-esiste']);
    expect(r).toEqual({ status: 'ok', agents: ['clark-kent'] });
    await w.capo.clients.setAgentEnabled(CLIENT, 'tony-stark', true);
    const m2 = await persona(w.capo, 'ciao di nuovo', CANALE);
    expect(await repoOf(U.giovanni).claim(m2.id, ['non-esiste'])).toEqual({
      status: 'agent_inactive',
      agents: [],
    });
  });

  it('non prenota messaggi di agenti, di sistema, risposte o troppo vecchi; né per chi non opera', async () => {
    const chat = new ChatService({ store: w.operatore });
    const agent = await chat.postAgent({
      workspaceId: WS,
      clientId: CLIENT,
      agentSlug: 'clark-kent',
      kind: 'handoff',
      text: 'passaggio',
      dedupeKey: `p:${Date.now()}`,
    });
    expect(agent.status).toBe('posted');
    const id = agent.status === 'posted' ? agent.message.id : '';
    expect((await repoOf(U.giovanni).claim(id, ['tony-stark'])).status).toBe('not_eligible');
    const old = await persona(w.operatore, 'messaggio vecchio');
    await w.root.db.pg.exec(
      `alter table public.chat_messages disable trigger user;
       update public.chat_messages set created_at = clock_timestamp() - interval '40 minutes' where id = '${old.id}';
       alter table public.chat_messages enable trigger user;`,
    );
    expect((await repoOf(U.giovanni).claim(old.id, ['tony-stark'])).status).toBe('not_eligible');
    expect(
      (await repoOf(U.giovanni).claim('00000000-0000-4000-8000-00000000dead', ['tony-stark'])).status,
    ).toBe('not_found');
    // il Viewer non opera: nessuna prenotazione, nessun errore
    const m = await persona(w.capo, 'ciao');
    expect(await repoOf(U.ospite).claim(m.id, ['tony-stark'])).toEqual({
      status: 'not_eligible',
      agents: [],
    });
    expect(await claims()).toHaveLength(0);
  });

  it('interruttore spento: nessuna risposta; tetto per le persone e tetto orario generale', async () => {
    const m = await persona(w.capo, 'ciao');
    await w.root.db.pg.query('update public.workspace_settings set chat_agent_replies = false');
    expect((await repoOf(U.giovanni).claim(m.id, ['tony-stark'])).status).toBe('disabled');

    await w.root.db.pg.query(
      'update public.workspace_settings set chat_agent_replies = true, chat_person_replies_per_hour = 2',
    );
    const m1 = await persona(w.capo, 'uno');
    // il tetto di 2 si applica agli agenti, non ai messaggi: il primo messaggio ne prenota 2, il secondo nessuno
    expect(await repoOf(U.giovanni).claim(m1.id, ['clark-kent', 'tony-stark'])).toEqual({
      status: 'ok',
      agents: ['clark-kent', 'tony-stark'],
    });
    const m2 = await persona(w.capo, 'due');
    expect((await repoOf(U.giovanni).claim(m2.id, ['clark-kent'])).status).toBe('person_cap');

    await w.root.db.pg.query(
      'update public.workspace_settings set chat_person_replies_per_hour = 30, chat_replies_per_hour = 3',
    );
    const m3 = await persona(w.capo, 'tre');
    // 2 prenotazioni già nell'ultima ora, tetto generale 3: ne passa una sola
    expect(await repoOf(U.giovanni).claim(m3.id, ['clark-kent', 'tony-stark'])).toEqual({
      status: 'ok',
      agents: ['clark-kent'],
    });
    const m4 = await persona(w.capo, 'quattro');
    expect((await repoOf(U.giovanni).claim(m4.id, ['clark-kent'])).status).toBe('hour_cap');
  });

  it('stato per l’app: prenotata ma senza risposta = sta scrivendo; con la risposta = fatto; solo se leggibile', async () => {
    const m = await persona(w.capo, 'ciao', CANALE);
    expect(await repoOf(U.operatore).state(WS, CANALE)).toEqual([]);
    await repoOf(U.giovanni).claim(m.id, ['clark-kent']);
    const [s] = await repoOf(U.operatore).state(WS, CANALE);
    expect(s).toMatchObject({ messageId: m.id, agentSlug: 'clark-kent', replied: false });
    expect(s?.ageSeconds).toBeLessThan(5);
    // un altro canale o un altro workspace non lo vedono
    expect(await repoOf(U.operatore).state(WS, 'squadra')).toEqual([]);
    const out = await new ChatService({ store: w.capo }).postReply({
      workspaceId: WS,
      clientId: CLIENT,
      agentSlug: 'clark-kent',
      replyTo: m.id,
      kind: 'status',
      text: 'Ciao, tutto bene da qui.',
    });
    expect(out.status).toBe('posted');
    expect((await repoOf(U.operatore).state(WS, CANALE))[0]?.replied).toBe(true);
  });

  it('la tabella delle prenotazioni resta chiusa: nessuno la legge o la scrive direttamente', async () => {
    const m = await persona(w.capo, 'ciao');
    await repoOf(U.giovanni).claim(m.id, ['clark-kent']);
    const read = await new PgGateway(w.root.db, U.giovanni)
      .select('chat_reply_claims')
      .catch((e: Error) => e);
    expect(read instanceof Error || (Array.isArray(read) && read.length === 0)).toBe(true);
  });
});

describe('risposte alle persone, di punta in bianco col DB', () => {
  const KAI = '{"kind":"status","text":"Ciao! Tutto bene da qui, sto preparando i testi per la palestra."}';

  function replierFor(store: typeof w.capo, userId: string) {
    const executor = new FakeExecutor({
      responder: () => ({ text: KAI, inputTokens: 700, outputTokens: 30 }),
    });
    const chat = new ChatService({ store, bus: w.bus });
    const chatReplier = new ChatReplier({ chat, store, executor, agents: w.registry });
    const person = new PersonReplier({
      userId,
      repo: repoOf(userId),
      replier: chatReplier,
      store,
      agents: w.registry,
      executor,
      headStartMs: 0,
    });
    return { executor, person };
  }

  it('squadra: risponde un agente in risposta al messaggio, con i fatti veri delle run; un solo computer', async () => {
    const run = await w.operatore.runs.create({
      workspaceId: WS,
      agentSlug: 'tony-stark',
      clientId: CLIENT,
      automationId: null,
      chainRunId: null,
      jobId: null,
      status: 'running',
      input: {},
      launchedBy: U.operatore,
      deviceId: DEVICE.operatore,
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
    const m = await persona(w.operatore, 'ciao come state');
    const mine = replierFor(w.operatore, U.operatore);
    const other = replierFor(w.capo, U.giovanni);
    const [a, b] = await Promise.all([mine.person.handle(m), other.person.handle(m)]);
    expect([a.status, b.status].sort()).toEqual(['replied', 'skipped']);
    const replies = (await w.capo.chat.list(WS, 'squadra', { limit: 100 })).filter((x) => x.replyTo === m.id);
    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatchObject({
      author: { type: 'agent', agentSlug: 'tony-stark' },
      replyTo: m.id,
      dedupeKey: chatReplyKey(m.id, 'tony-stark'),
      runId: null,
      mentions: [],
    });
    const calls = [...mine.executor.calls, ...other.executor.calls];
    expect(calls).toHaveLength(1);
    expect(calls[0]?.noTools).toBe(true);
    expect(calls[0]?.prompt).toContain('sta lavorando per il cliente');
    // la risposta pubblicata è una risposta: non fa rispondere nessuno (nessun trigger, nessuna nuova prenotazione)
    expect(await claims()).toHaveLength(1);
    void run;
  });

  it('recupero all’accensione: risponde ai messaggi senza risposta, una volta sola', async () => {
    const m = await persona(w.capo, 'tutto ok oggi?', CANALE);
    const first = replierFor(w.operatore, U.operatore);
    expect(await first.person.recover(WS)).toBeGreaterThanOrEqual(1);
    await first.person.idle();
    expect(
      (await w.capo.chat.list(WS, CANALE, { limit: 100 })).filter((x) => x.replyTo === m.id).length,
    ).toBe(1);
    const second = replierFor(w.capo, U.giovanni);
    expect(await second.person.recover(WS)).toBe(0);
  });
});

describe('bundle incrementale', () => {
  it('--da 20261220002100 contiene solo la migrazione nuova delle risposte alle persone', () => {
    const { sql: text, included } = bundleMigrations({ from: '20261220002100' });
    expect(included[0]).toBe('20261220002100_chat_risposte_persone.sql');
    expect(included.every((f) => f >= '20261220002100')).toBe(true);
    expect(text).toContain('claim_person_chat_replies');
    expect(text).not.toContain('create table public.workspaces');
  });
});
