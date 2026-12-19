import { DEMO_USER_IDS, PILOT_CLIENT_ID, WORKSPACE_IDS } from '@hq/core';
import { f } from '@hq/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DataError } from '../src/data/types.ts';
import { createRuntime, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';

const WS = WORKSPACE_IDS.salesProcess;
const GV = WORKSPACE_IDS.giovanni;
const U = DEMO_USER_IDS;
const PILOT = `cliente:${PILOT_CLIENT_ID}`;

async function rejects(p: Promise<unknown>): Promise<DataError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(DataError);
    return e as DataError;
  }
  throw new Error('la chiamata doveva fallire');
}
async function until<T>(fn: () => Promise<T | null | undefined | false>, ms = 20_000): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('attesa scaduta');
    await new Promise((r) => setTimeout(r, 40));
  }
}

interface Msg {
  id: string;
  text: string;
  kind: string;
  author: { type: string };
  proposals: { agentSlug: string; clientId: string | null; text: string }[];
  draftId: string | null;
}
interface Page {
  messages: Msg[];
  hasMore: boolean;
}

describe('chat della squadra (livello server, RLS attraversate)', () => {
  let rt: Runtime;
  let capo: BackendService;
  let manager: BackendService;
  let operatore: BackendService;
  let viewer: BackendService;
  const call = <T>(s: BackendService, m: string, ...a: unknown[]) => s.call(m, a) as Promise<T>;
  const list = (s: BackendService, channel = 'squadra', o?: unknown) =>
    call<Page>(s, 'listChatMessages', WS, channel, o ?? null);

  beforeAll(async () => {
    rt = await createRuntime({ dataDir: null, driveDir: null, stateFile: null, llmDelayMs: 0, pollMs: 20 });
    capo = new BackendService(rt, U.giovanni);
    manager = new BackendService(rt, U.socio);
    operatore = new BackendService(rt, U.operatore);
    viewer = new BackendService(rt, U.ospite);
  }, 60_000);
  afterAll(async () => {
    await rt.close();
  });

  it('un Viewer legge ma non scrive (servizio e RLS del database)', async () => {
    const e = await rejects(call(viewer, 'postChatMessage', WS, 'squadra', 'Ciao a tutti', null));
    expect(e.code).toBe('forbidden');
    // anche saltando il servizio, il database rifiuta l'inserimento del Viewer
    await expect(
      rt.userStore(U.ospite).chat.postAsPerson({
        workspaceId: WS,
        clientId: null,
        text: 'ci riprovo',
        mentions: [],
        proposals: [],
        runId: null,
        draftId: null,
        replyTo: null,
      }),
    ).rejects.toThrow();
    const page = await list(viewer);
    expect(Array.isArray(page.messages)).toBe(true);
    const channels = await call<{ channel: { key: string } }[]>(viewer, 'listChatChannels', WS);
    expect(channels.map((c) => c.channel.key)).toContain('squadra');
  });

  it('chi è in un altro workspace non legge, non scrive, non segna letto', async () => {
    await call(capo, 'postChatMessage', GV, 'squadra', 'Appunto privato di Giovanni', null);
    const seen = await call<Page>(capo, 'listChatMessages', GV, 'squadra', null);
    expect(seen.messages.some((m) => m.text.includes('Appunto privato'))).toBe(true);
    for (const s of [manager, operatore, viewer]) {
      expect((await rejects(call(s, 'listChatMessages', GV, 'squadra', null))).code).toBe('forbidden');
      expect((await rejects(call(s, 'listChatChannels', GV))).code).toBe('forbidden');
      expect((await rejects(call(s, 'postChatMessage', GV, 'squadra', 'intruso', null))).code).toBe(
        'forbidden',
      );
      expect((await rejects(call(s, 'markChatRead', GV, 'squadra', null))).code).toBe('forbidden');
      // senza passare dal servizio le RLS non mostrano nulla
      expect(await rt.userStore(U.socio).chat.list(GV, 'squadra')).toEqual([]);
    }
    // un canale cliente di un altro workspace non esiste per chi lo chiede
    expect((await rejects(call(manager, 'listChatMessages', GV, PILOT, null))).code).toBe('forbidden');
    expect((await rejects(call(capo, 'listChatMessages', GV, PILOT, null))).code).toBe('not_found');
  });

  it('argomenti validati: canale, lunghezza, campi in più', async () => {
    expect((await rejects(capo.call('listChatMessages', [WS, 'generale', null]))).code).toBe('invalid');
    expect((await rejects(capo.call('listChatMessages', [WS, 'cliente:non-un-uuid', null]))).code).toBe(
      'invalid',
    );
    expect((await rejects(capo.call('postChatMessage', [WS, 'squadra', 'x'.repeat(4001), null]))).code).toBe(
      'invalid',
    );
    expect((await rejects(capo.call('postChatMessage', [WS, 'squadra', 'ok', null, 'in più']))).code).toBe(
      'invalid',
    );
    expect((await rejects(capo.call('listChatMessages', [WS, 'squadra', { limit: 5000 }]))).code).toBe(
      'invalid',
    );
    // un messaggio vuoto o fatto solo di tag è rifiutato con un messaggio chiaro
    expect((await rejects(call(capo, 'postChatMessage', WS, 'squadra', '   ', null))).code).toBe('invalid');
    // un messaggio oltre i 1000 caratteri viene tagliato, mai accettato intero né perso
    const long = await call<Msg>(capo, 'postChatMessage', WS, 'squadra', `Lungo ${'a'.repeat(1500)}`, null);
    expect(long.text.length).toBeLessThanOrEqual(1000);
  });

  it('paginazione con beforeId, non letti e "letto"', async () => {
    for (let i = 1; i <= 5; i++)
      await call(manager, 'postChatMessage', WS, `cliente:${PILOT_CLIENT_ID}`, `Messaggio numero ${i}`, null);
    const ch = `cliente:${PILOT_CLIENT_ID}`;
    const p1 = await list(capo, ch, { limit: 2 });
    expect(p1.messages.map((m) => m.text)).toEqual(['Messaggio numero 4', 'Messaggio numero 5']);
    expect(p1.hasMore).toBe(true);
    const first = p1.messages[0] as Msg;
    const p2 = await list(capo, ch, { limit: 2, beforeId: first.id });
    expect(p2.messages.map((m) => m.text)).toEqual(['Messaggio numero 2', 'Messaggio numero 3']);
    const all = await list(capo, ch, { limit: 100 });
    expect(all.hasMore).toBe(false);

    const unread = async (s: BackendService) =>
      (await call<{ channel: { key: string }; unread: number }[]>(s, 'listChatChannels', WS)).find(
        (c) => c.channel.key === ch,
      )?.unread ?? 0;
    expect(await unread(capo)).toBeGreaterThanOrEqual(5);
    expect(await unread(manager)).toBe(0); // i propri messaggi non contano
    await call(capo, 'markChatRead', WS, ch, null);
    expect(await unread(capo)).toBe(0);
  });

  it('menzione di un agente: solo una proposta, nessuna run né job', async () => {
    const jobs = async () =>
      (await rt.gateway(null).select('job_queue', { where: [f.eq('workspace_id', WS)] })).length;
    const before = { runs: (await call<unknown[]>(capo, 'listRuns', WS)).length, jobs: await jobs() };
    const m = await call<Msg>(
      capo,
      'postChatMessage',
      WS,
      PILOT,
      '@Nilo rispondi alle recensioni di oggi',
      null,
    );
    expect(m.kind).toBe('human');
    expect(m.proposals).toHaveLength(1);
    expect(m.proposals[0]?.agentSlug).toBe('clark-kent');
    expect(m.proposals[0]?.text).toBe('rispondi alle recensioni di oggi');
    await new Promise((r) => setTimeout(r, 300));
    expect({ runs: (await call<unknown[]>(capo, 'listRuns', WS)).length, jobs: await jobs() }).toEqual(
      before,
    );
  });

  it('una run lanciata dall’app racconta in chat; l’approvazione pubblica draft.approved', async () => {
    const launch = await call<{ job: { id: string } }>(operatore, 'launchAgent', WS, {
      agentSlug: 'clark-kent',
      clientId: PILOT_CLIENT_ID,
      instructions: 'solo le recensioni nuove',
    });
    expect(launch.job.id).toBeTruthy();
    await rt.idle();
    const page = await until(async () => {
      const p = await list(capo, PILOT, { limit: 100 });
      return p.messages.some((m) => m.draftId) ? p : null;
    });
    const texts = page.messages.map((m) => m.text).join('\n');
    expect(texts).toMatch(/in coda|Al lavoro|Eccomi|Inizio|Comincio|Avvio|Si parte/);
    expect(page.messages.some((m) => m.author.type === 'agent' && m.kind === 'result')).toBe(true);

    const drafts = await call<{ draft: { id: string; status: string; agentSlug: string } }[]>(
      capo,
      'listDrafts',
      WS,
    );
    const d = drafts.find((x) => x.draft.agentSlug === 'clark-kent' && x.draft.status === 'pending');
    expect(d).toBeTruthy();
    await call(capo, 'decideDraft', WS, d?.draft.id, { action: 'approve' });
    const after = await until(async () => {
      const p = await list(capo, PILOT, { limit: 100 });
      return p.messages.find((m) => m.author.type === 'system' && /approvato/.test(m.text)) ?? null;
    });
    expect(after.draftId).toBe(d?.draft.id);
    await rt.idle();
  }, 60_000);

  it('risposte tra agenti: Kai risponde al passaggio di Nilo con una frase d’esempio, senza consumo', async () => {
    await rt.idle();
    const page = await list(capo, PILOT, { limit: 100 });
    const handoff = page.messages.find(
      (m) => m.kind === 'handoff' && m.author.type === 'agent' && /@Kai/.test(m.text),
    );
    expect(handoff).toBeTruthy();
    const reply = page.messages.find(
      (m) => (m as Msg & { replyTo: string | null }).replyTo === handoff?.id,
    ) as (Msg & { authorName: string }) | undefined;
    expect(reply?.authorName).toBe('Kai');
    expect(reply?.kind).toBe('status');
    expect(reply?.text).toMatch(/prossimo lancio|lancia il mio lavoro/);
    const call0 = rt.executor.calls.find((c) => c.meta.purpose === 'chat-reply');
    expect(call0).toMatchObject({ model: 'haiku', allowedTools: [], noTools: true });
  }, 60_000);

  it('interruttore delle risposte nell’RPC delle impostazioni: solo il Capo', async () => {
    expect((await rejects(call(manager, 'updateSettings', WS, { chatAgentReplies: false }))).code).toBe(
      'forbidden',
    );
    const off = await call<{ chatAgentReplies: boolean }>(capo, 'updateSettings', WS, {
      chatAgentReplies: false,
    });
    expect(off.chatAgentReplies).toBe(false);
    expect((await rejects(capo.call('updateSettings', [WS, { chatAgentReplies: 'no' }]))).code).toBe(
      'invalid',
    );
    const on = await call<{ chatAgentReplies: boolean }>(capo, 'updateSettings', WS, {
      chatAgentReplies: true,
    });
    expect(on.chatAgentReplies).toBe(true);
  });
});
