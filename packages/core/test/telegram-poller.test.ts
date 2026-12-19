import { describe, expect, it } from 'vitest';
import {
  TelegramApiError,
  TelegramConflictError,
  TelegramPoller,
  type TelegramPollerOptions,
  TelegramUnauthorizedError,
} from '../src/index.ts';

type Step = unknown[] | Error;

/** Sorgente finta: restituisce i passi preparati; a fine passi aspetta lo stop (come un long polling vuoto). */
function harness(
  steps: Step[],
  handle?: TelegramPollerOptions['handle'],
  opts: Partial<TelegramPollerOptions> = {},
) {
  const requests: Array<{ offset?: number; timeoutSeconds?: number; allowedUpdates?: readonly string[] }> =
    [];
  const saved: number[] = [];
  const sleeps: number[] = [];
  const log: string[] = [];
  let deleted = 0;
  let initial: number | null = null;
  const poller: TelegramPoller = new TelegramPoller({
    source: {
      async getUpdates(input) {
        requests.push({
          ...(input.offset !== undefined ? { offset: input.offset } : {}),
          ...(input.timeoutSeconds !== undefined ? { timeoutSeconds: input.timeoutSeconds } : {}),
          ...(input.allowedUpdates ? { allowedUpdates: input.allowedUpdates } : {}),
        });
        const s = steps.shift();
        if (s instanceof Error) throw s;
        if (s) return s;
        await new Promise<void>((resolve) => input.signal?.addEventListener('abort', () => resolve()));
        return [];
      },
      async deleteWebhook() {
        deleted += 1;
      },
    },
    handle: handle ?? (async () => ({ status: 'handled' })),
    offsets: {
      load: async () => initial,
      save: async (n) => void saved.push(n),
    },
    sleep: async (ms) => void sleeps.push(ms),
    onLog: (l) => log.push(l),
    ...opts,
  });
  return {
    poller,
    requests,
    saved,
    sleeps,
    log,
    deleted: () => deleted,
    setInitial: (n: number | null) => {
      initial = n;
    },
  };
}
const until = async (cond: () => boolean) => {
  for (let i = 0; i < 400 && !cond(); i++) await new Promise((r) => setTimeout(r, 5));
  if (!cond()) throw new Error('non è successo in tempo');
};
const u = (id: number) => ({ update_id: id, message: { text: `m${id}` } });

describe('TelegramPoller', () => {
  it('passa ogni update al bot in ordine, avanza l’offset e lo salva; chiede solo i tipi ammessi', async () => {
    const seen: number[] = [];
    const h = harness([[u(10), u(11)], [u(12)]], async (x) => {
      seen.push((x as { update_id: number }).update_id);
      return { status: 'handled' };
    });
    h.poller.start();
    await until(() => h.requests.length >= 3);
    await h.poller.stop();
    expect(seen).toEqual([10, 11, 12]);
    expect(h.requests.map((r) => r.offset)).toEqual([undefined, 12, 13]);
    expect(h.saved).toEqual([12, 13]);
    expect(h.requests[0]).toMatchObject({
      timeoutSeconds: 25,
      allowedUpdates: ['message', 'callback_query', 'my_chat_member'],
    });
    expect(h.poller.state).toBe('stopped');
  });

  it('riparte dall’offset salvato (nessun update rilavorato dopo un riavvio)', async () => {
    const h = harness([[]]);
    h.setInitial(500);
    h.poller.start();
    await until(() => h.requests.length >= 1);
    await h.poller.stop();
    expect(h.requests[0]?.offset).toBe(500);
  });

  it('un errore di rete fa un backoff che raddoppia e poi riparte; il 429 rispetta retry_after', async () => {
    const h = harness([
      new TelegramApiError('network', 'giù'),
      new TelegramApiError('network', 'ancora giù'),
      new TelegramApiError('rate_limited', 'piano', 9),
      [u(1)],
    ]);
    h.poller.start();
    await until(() => h.requests.length >= 5);
    await h.poller.stop();
    expect(h.sleeps).toEqual([1000, 2000, 9000]);
  });

  it('l’attesa dopo un errore non supera il massimo', async () => {
    const e = () => new TelegramApiError('network', 'giù');
    const h = harness([e(), e(), e(), e(), e(), e(), e()], undefined, {
      backoff: { baseMs: 1000, maxMs: 5000 },
    });
    h.poller.start();
    await until(() => h.requests.length >= 8);
    await h.poller.stop();
    expect(h.sleeps).toEqual([1000, 2000, 4000, 5000, 5000, 5000, 5000]);
  });

  it('un update in errore non si salta presto: attese crescenti, conteggio che non si azzera, salto solo dopo 5 minuti', async () => {
    // il guasto dura 2,5 s di orologio simulato: l'update NON deve andare perso (prima si saltava dopo ~2 s)
    let t = 0;
    let failUntil = 2500;
    const handled: number[] = [];
    const h = harness(
      [[u(1), u(2), u(3)], [u(2), u(3)], [u(2), u(3)], [u(2), u(3)], [u(3)]],
      async (x) => {
        const id = (x as { update_id: number }).update_id;
        if (id === 2 && t < failUntil) return { status: 'error' };
        handled.push(id);
        return { status: 'handled' };
      },
      { now: () => t },
    );
    // la sleep finta fa scorrere l'orologio
    (h.poller as unknown as { o: { sleep: (ms: number) => Promise<void> } }).o.sleep = async (ms) => {
      h.sleeps.push(ms);
      t += ms;
    };
    h.poller.start();
    await until(() => h.requests.length >= 4);
    await h.poller.stop();
    expect(handled.slice(0, 3)).toEqual([1, 2, 3]);
    expect(h.sleeps[0]).toBe(1000);
    expect(h.log.join('\n')).not.toMatch(/saltato/);

    // un guasto che non finisce: attese 1 s, 5 s, 30 s, 2 min, 2 min…, e solo dopo 5 minuti l'update si salta con un avviso
    t = 0;
    failUntil = Number.POSITIVE_INFINITY;
    const steps: Step[] = Array.from({ length: 12 }, () => [u(7), u(8)]);
    const g = harness(
      steps,
      async (x) => ({ status: (x as { update_id: number }).update_id === 7 ? 'error' : 'handled' }),
      {
        now: () => t,
      },
    );
    (g.poller as unknown as { o: { sleep: (ms: number) => Promise<void> } }).o.sleep = async (ms) => {
      g.sleeps.push(ms);
      t += ms;
    };
    g.poller.start();
    await until(() => /saltato/.test(g.log.join('\n')));
    await g.poller.stop();
    expect(g.sleeps.slice(0, 5)).toEqual([1000, 5000, 30_000, 120_000, 120_000]);
    expect(t).toBeGreaterThanOrEqual(300_000);
    expect(g.log.join('\n')).toMatch(/ATTENZIONE: update 7 saltato/);
  });

  it('un update che riesce toglie il suo conteggio: un nuovo guasto riparte dalla prima attesa', async () => {
    let calls = 0;
    const h = harness([[u(5)], [u(5)], [u(5)], [u(6)], [u(6)]], async (x) => {
      const id = (x as { update_id: number }).update_id;
      calls += 1;
      // 5: fallisce una volta, poi riesce; 6: fallisce una volta
      if ((id === 5 && calls === 1) || (id === 6 && calls === 4)) return { status: 'error' };
      return { status: 'handled' };
    });
    h.poller.start();
    await until(() => h.requests.length >= 6);
    await h.poller.stop();
    expect(h.sleeps.filter((ms) => ms > 0)).toEqual([1000, 1000]);
  });

  it('solo update senza update_id valido: non è un ciclo stretto, c’è un’attesa', async () => {
    const h = harness([[{ foo: 1 }], [{ foo: 2 }], [{ foo: 3 }]]);
    h.poller.start();
    await until(() => h.requests.length >= 4);
    await h.poller.stop();
    expect(h.sleeps.length).toBeGreaterThanOrEqual(3);
  });

  it('un update senza update_id valido si ignora senza fermare il ciclo', async () => {
    const h = harness([[{ foo: 1 }, u(4)]]);
    h.poller.start();
    await until(() => h.requests.length >= 2);
    await h.poller.stop();
    expect(h.requests[1]?.offset).toBe(5);
  });

  it('409 per un altro getUpdates: aspetta, poi riparte se si libera', async () => {
    const h = harness([new TelegramConflictError('altro processo'), [u(1)]]);
    h.poller.start();
    await until(() => h.requests.length >= 3);
    await h.poller.stop();
    expect(h.poller.state).toBe('stopped');
    expect(h.sleeps.length).toBe(1);
  });

  it('409 che dura oltre il margine: si ferma con un messaggio chiaro', async () => {
    let t = 0;
    const steps: Step[] = Array.from({ length: 20 }, () => new TelegramConflictError('altro processo'));
    const h = harness(steps, undefined, { now: () => (t += 20_000), conflictGraceMs: 40_000 });
    h.poller.start();
    await h.poller.finished();
    expect(h.poller.state).toBe('conflict');
    expect(h.poller.lastError).toMatch(/altro programma/);
    expect(h.deleted()).toBe(0);
  });

  it('409 per un webhook: senza l’opzione si ferma senza toccarlo; con l’opzione lo toglie una volta e prosegue', async () => {
    const hook = () => new TelegramConflictError('webhook attivo', true);
    const a = harness([hook()]);
    a.poller.start();
    await a.poller.finished();
    expect(a.poller.state).toBe('conflict');
    expect(a.poller.lastError).toMatch(/HQ_TELEGRAM_DELETE_WEBHOOK/);
    expect(a.deleted()).toBe(0);

    const b = harness([hook(), [u(1)]], undefined, { deleteWebhook: true });
    b.poller.start();
    await until(() => b.requests.length >= 3);
    await b.poller.stop();
    expect(b.deleted()).toBe(1);
    expect(b.poller.state).toBe('stopped');

    const c = harness([hook(), hook()], undefined, { deleteWebhook: true });
    c.poller.start();
    await c.poller.finished();
    expect(c.deleted()).toBe(1);
    expect(c.poller.state).toBe('conflict');
  });

  it('401: si ferma e non ritenta; nessun segreto nel messaggio', async () => {
    const h = harness([new TelegramUnauthorizedError()]);
    h.poller.start();
    await h.poller.finished();
    expect(h.poller.state).toBe('unauthorized');
    expect(h.requests).toHaveLength(1);
  });

  it('stop interrompe l’attesa in corso e non lavora altro; start due volte è un solo ciclo', async () => {
    const h = harness([]);
    h.poller.start();
    h.poller.start();
    await until(() => h.requests.length >= 1);
    await h.poller.stop();
    expect(h.requests).toHaveLength(1);
    expect(h.poller.state).toBe('stopped');
  });

  it('un offset non salvabile o non leggibile non ferma la ricezione', async () => {
    const requests: number[] = [];
    const p = new TelegramPoller({
      source: {
        async getUpdates(i) {
          requests.push(1);
          if (requests.length === 1) return [u(1)];
          await new Promise<void>((r) => i.signal?.addEventListener('abort', () => r()));
          return [];
        },
        async deleteWebhook() {},
      },
      handle: async () => ({ status: 'handled' }),
      offsets: {
        load: async () => {
          throw new Error('db giù');
        },
        save: async () => {
          throw new Error('db giù');
        },
      },
      sleep: async () => {},
    });
    p.start();
    await until(() => requests.length >= 2);
    await p.stop();
  });
});
