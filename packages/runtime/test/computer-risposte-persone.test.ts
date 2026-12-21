import { fileURLToPath } from 'node:url';
import {
  AgentRegistry,
  ChatService,
  DEMO_USER_IDS,
  FakeExecutor,
  type HqEvent,
  InMemoryEventBus,
  type RealtimeBridge,
  WORKSPACE_IDS,
} from '@hq/core';
import { PgGateway, PgliteDataStore } from '@hq/db/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPersonReplyRunner } from '../src/computer/chat-person-replies.ts';
import { Computer, type ComputerRuntime } from '../src/computer/index.ts';

/**
 * Il computer di una persona fa rispondere gli agenti ai messaggi delle persone (decisioni 382-389): sul database vero
 * (PGlite, migrazioni e RLS), con il Claude finto e un "Realtime" finto.
 */
const U = DEMO_USER_IDS;
const WS = WORKSPACE_IDS.salesProcess;
const AGENTS_DIR = fileURLToPath(new URL('../../core/test/fixtures/agents', import.meta.url));
const REPLY = '{"kind":"status","text":"Ciao! Qui tutto bene, sono pronto per quando serve."}';

let root: PgliteDataStore;
let registry: AgentRegistry;

/** Realtime finto: ciò che un computer manda arriva a tutti gli altri iscritti (come il canale privato dell'agenzia). */
function hub() {
  const subs = new Set<(e: HqEvent) => void | Promise<void>>();
  const bridge = (): RealtimeBridge => ({
    async send(e) {
      for (const h of subs) await h(e);
    },
    onReceive(h) {
      subs.add(h);
      return () => subs.delete(h);
    },
  });
  return { bridge };
}

beforeAll(async () => {
  root = await PgliteDataStore.create();
  registry = new AgentRegistry({ store: root.asUser(U.giovanni), agentsDir: AGENTS_DIR });
  await registry.sync(WS);
});
afterAll(async () => {
  await root.close();
});
beforeEach(async () => {
  await root.db.pg.query('delete from public.chat_reply_claims');
  await root.db.pg.query('delete from public.chat_messages');
  await root.db.pg.query(
    'update public.workspace_settings set chat_agent_replies = true, chat_replies_per_hour = 20, chat_person_replies_per_hour = 30',
  );
});

function computerOf(
  userId: string,
  rt: { bridge: () => RealtimeBridge },
  executor = new FakeExecutor(() => REPLY),
) {
  const store = root.asUser(userId);
  const computer = new Computer({
    store,
    userId,
    machine: { machineId: `m-${userId.slice(-4)}`, name: 'PC', platform: 'windows', appVersion: '0.0.1' },
    enabledAgencies: () => [WS],
    realtimeFor: () => rt.bridge(),
    createRuntime: (): ComputerRuntime => ({
      handlers: () => ({}),
      extraCapabilities: async () => [],
      executor,
    }),
    personReplies: (agency, runtime) =>
      createPersonReplyRunner({
        gateway: new PgGateway(root.db, userId),
        store,
        userId,
        agency,
        agents: registry,
        executor: runtime.executor,
        pollEveryMs: 60_000,
      }),
    healthDeps: () => ({
      mcpList: async () => '',
      claudeStatus: async () => ({ installed: true, loggedIn: true }),
      driveAuth: async () => 'missing',
      supabasePing: async () => ({ ok: true, latencyMs: 1 }),
    }),
    pollEveryMs: 60_000,
    heartbeatEveryMs: 60_000,
    deviceTouchEveryMs: 60_000,
  });
  return { computer, executor };
}

async function until<T>(fn: () => Promise<T | null | false | undefined>, ms = 15_000): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('attesa scaduta');
    await new Promise((r) => setTimeout(r, 30));
  }
}
const repliesTo = async (id: string) =>
  (await root.asUser(U.giovanni).chat.list(WS, 'squadra', { limit: 100 })).filter((m) => m.replyTo === id);

describe('computer: risposte alle persone', () => {
  it('in tempo reale: l’avviso arriva, il messaggio si rilegge dal DB e un solo computer risponde', async () => {
    const rt = hub();
    const a = computerOf(U.giovanni, rt);
    const b = computerOf(U.socio, rt);
    await a.computer.start();
    await b.computer.start();
    try {
      // l'operatore scrive (come il server su Vercel): il messaggio va nel DB e l'avviso sul canale
      const bus = new InMemoryEventBus({ bridge: rt.bridge() });
      const chat = new ChatService({ store: root.asUser(U.operatore), bus });
      const m = await chat.post({ workspaceId: WS, channel: 'squadra', text: 'ciao come state' });
      const replies = await until(async () => {
        const r = await repliesTo(m.id);
        return r.length > 0 ? r : null;
      });
      await new Promise((r) => setTimeout(r, 300));
      const all = await repliesTo(m.id);
      expect(all).toHaveLength(replies.length);
      expect(all[0]).toMatchObject({ replyTo: m.id, author: { type: 'agent' }, mentions: [] });
      // una sola chiamata a Claude per agente, in un solo computer
      expect(a.executor.calls.length + b.executor.calls.length).toBe(all.length);
      expect([a.executor.calls.length, b.executor.calls.length].includes(0)).toBe(true);
      expect(a.executor.calls[0]?.noTools ?? b.executor.calls[0]?.noTools).toBe(true);
    } finally {
      a.computer.stop();
      b.computer.stop();
    }
  });

  it('all’accensione risponde ai messaggi degli ultimi 30 minuti senza risposta, una volta sola', async () => {
    const rt = hub();
    const chat = new ChatService({ store: root.asUser(U.operatore) });
    const m = await chat.post({ workspaceId: WS, channel: 'squadra', text: 'c’è qualcuno al computer?' });
    const a = computerOf(U.giovanni, rt);
    await a.computer.start();
    try {
      await until(async () => ((await repliesTo(m.id)).length > 0 ? true : null));
    } finally {
      a.computer.stop();
    }
    const first = (await repliesTo(m.id)).length;
    // un secondo computer che si accende dopo non risponde di nuovo
    const b = computerOf(U.socio, rt);
    await b.computer.start();
    await new Promise((r) => setTimeout(r, 400));
    b.computer.stop();
    expect((await repliesTo(m.id)).length).toBe(first);
    expect(b.executor.calls).toHaveLength(0);
  });

  it('senza computer acceso nessuno risponde (la nota la mostra l’app); un messaggio vecchio di 40 minuti non si recupera', async () => {
    const chat = new ChatService({ store: root.asUser(U.operatore) });
    const m = await chat.post({ workspaceId: WS, channel: 'squadra', text: 'messaggio vecchio' });
    await root.db.pg.exec(
      `alter table public.chat_messages disable trigger user;
       update public.chat_messages set created_at = clock_timestamp() - interval '40 minutes' where id = '${m.id}';
       alter table public.chat_messages enable trigger user;`,
    );
    const a = computerOf(U.giovanni, hub());
    await a.computer.start();
    await new Promise((r) => setTimeout(r, 400));
    a.computer.stop();
    expect(await repliesTo(m.id)).toEqual([]);
    expect(a.executor.calls).toHaveLength(0);
  });
});
