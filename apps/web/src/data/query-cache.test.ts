import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cacheOf, QueryCache, queryKey, WARM_FOR_MS, warm } from './query-cache.ts';

const deferred = <T>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
};

class Source {
  calls: string[] = [];
  authMode = 'demo';
  async listClients(ws: string) {
    this.calls.push(`listClients ${ws}`);
    return [ws];
  }
  async getAgent(ws: string, slug: string, client: string | null) {
    this.calls.push(`getAgent ${ws} ${slug} ${client}`);
    return slug;
  }
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('chiave di una lettura', () => {
  const ds = new Source();

  it('lettura semplice: metodo e argomenti, uguale per chiunque la chieda, senza chiamare davvero niente', () => {
    const a = queryKey(ds, (d) => d.listClients('w1'), 'x');
    const b = queryKey(ds, (d) => d.listClients('w1' as string), 'y');
    expect(a).toBe('listClients(["w1"])');
    expect(b).toBe(a);
    expect(ds.calls).toEqual([]);
  });

  it('argomenti diversi, chiavi diverse (i dati di un cliente non finiscono su un altro)', () => {
    const k = (c: string | null) => queryKey(ds, (d) => d.getAgent('w1', 'nilo', c), '');
    expect(k('c1')).not.toBe(k('c2'));
    expect(k(null)).not.toBe(k('c1'));
  });

  it('lettura composta: agenzia, dipendenze e testo della funzione entrano nella chiave', () => {
    const f = async (d: Source) => [await d.listClients('w1'), await d.getAgent('w1', 'nilo', null)];
    const g = async (d: Source) => ({ c: await d.listClients('w1') });
    expect(queryKey(ds, f, 'w1')).not.toBe(queryKey(ds, f, 'w2'));
    expect(queryKey(ds, f, 'w1')).not.toBe(queryKey(ds, g, 'w1'));
  });

  it('una lettura che non chiama niente non prende la chiave di un’altra', () => {
    const k = queryKey(ds, () => Promise.resolve([]), 'admin=false');
    expect(k).toContain('admin=false');
    expect(k).not.toMatch(/^listClients/);
  });
});

describe('cache delle letture', () => {
  it('stessa chiave nello stesso istante: una lettura sola, dati per tutti', async () => {
    const c = new QueryCache();
    const load = vi.fn(async () => 'dati');
    const seen: unknown[] = [];
    c.subscribe('k', () => seen.push(c.peek('k')?.data));
    const [a, b] = await Promise.all([c.read('k', load), c.read('k', load)]);
    expect(load).toHaveBeenCalledTimes(1);
    expect([a, b]).toEqual([{ ok: true }, { ok: true }]);
    expect(seen).toEqual(['dati']);
  });

  it('aprire una schermata si unisce alla lettura in volo; un avviso in tempo reale ne fa partire una nuova', async () => {
    const c = new QueryCache();
    const first = deferred<string>();
    const second = deferred<string>();
    const load = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const p1 = c.read('k', load, 'any');
    vi.advanceTimersByTime(5);
    void c.read('k', load, 'any');
    expect(load).toHaveBeenCalledTimes(1);
    const p2 = c.read('k', load, 'now');
    expect(load).toHaveBeenCalledTimes(2);
    // la prima finisce per ultima: non copre la seconda
    second.resolve('nuovo');
    await p2;
    first.resolve('vecchio');
    await p1;
    expect(c.peek('k')?.data).toBe('nuovo');
  });

  it('chi ha chiesto una lettura superata aspetta quella nuova', async () => {
    const c = new QueryCache();
    const first = deferred<string>();
    const second = deferred<string>();
    const load = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    let done = false;
    const p1 = c.read('k', load).then((r) => {
      done = true;
      return r;
    });
    vi.advanceTimersByTime(5);
    void c.read('k', load);
    first.resolve('vecchio');
    await vi.advanceTimersByTimeAsync(5);
    expect(done).toBe(false);
    second.resolve('nuovo');
    expect(await p1).toEqual({ ok: true });
    expect(c.peek('k')?.data).toBe('nuovo');
  });

  it('avvisi più fitti di quanto dura la lettura: i dati arrivano lo stesso, una lettura per volta', async () => {
    const c = new QueryCache();
    let inVolo = 0;
    let insieme = 0;
    let n = 0;
    const load = () => {
      insieme = Math.max(insieme, ++inVolo);
      const v = ++n;
      return new Promise<number>((r) => {
        setTimeout(() => {
          inVolo--;
          r(v);
        }, 2500);
      });
    };
    void c.read('k', load, 'any');
    for (let i = 0; i < 20; i++) {
      await vi.advanceTimersByTimeAsync(600);
      void c.read('k', load, 'next');
    }
    // 12 secondi: quattro letture finite, mai due insieme (prima: nessun dato finché gli avvisi non smettevano)
    expect(c.peek('k')?.data).toBe(4);
    expect(insieme).toBe(1);
  });

  it('un avviso durante la lettura: se ne fa una sola dopo, e chi l’ha chiesta aspetta quella', async () => {
    const c = new QueryCache();
    const first = deferred<string>();
    const load = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue('nuovo');
    void c.read('k', load, 'any');
    vi.advanceTimersByTime(5);
    const p1 = c.read('k', load, 'next');
    const p2 = c.read('k', load, 'next');
    expect(load).toHaveBeenCalledTimes(1);
    first.resolve('di prima');
    expect(await p1).toEqual({ ok: true });
    expect(await p2).toEqual({ ok: true });
    expect(load).toHaveBeenCalledTimes(2);
    expect(c.peek('k')?.data).toBe('nuovo');
  });

  it('una rilettura dopo un salvataggio vale anche per gli avvisi che aspettavano', async () => {
    const c = new QueryCache();
    const first = deferred<string>();
    const second = deferred<string>();
    const load = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    void c.read('k', load, 'any');
    vi.advanceTimersByTime(5);
    const avviso = c.read('k', load, 'next');
    const dopo = c.read('k', load, 'now');
    first.resolve('di prima');
    await vi.advanceTimersByTimeAsync(5);
    // il dato di prima del salvataggio non si rivede
    expect(c.peek('k')).toBeUndefined();
    second.resolve('salvato');
    await Promise.all([avviso, dopo]);
    expect(c.peek('k')?.data).toBe('salvato');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('uscita con un avviso in attesa: non parte nessun’altra lettura', async () => {
    const c = new QueryCache();
    const slow = deferred<number>();
    const load = vi.fn().mockReturnValue(slow.promise);
    void c.read('k', load, 'any');
    vi.advanceTimersByTime(5);
    void c.read('k', load, 'next');
    c.clear();
    slow.resolve(1);
    await vi.advanceTimersByTimeAsync(5);
    expect(load).toHaveBeenCalledTimes(1);
    expect(c.size).toBe(0);
  });

  it('una lettura fallita lascia i dati che ci sono e dice perché', async () => {
    const c = new QueryCache();
    await c.read('k', async () => 'buono');
    vi.advanceTimersByTime(5);
    const r = await c.read('k', async () => {
      throw new Error('rete');
    });
    expect(r).toMatchObject({ ok: false, error: new Error('rete') });
    expect(c.peek('k')?.data).toBe('buono');
  });

  it('uscita: niente resta, e una lettura ancora in volo non rimette i dati di prima', async () => {
    const c = new QueryCache();
    await c.read('a', async () => 1);
    const slow = deferred<number>();
    void c.read('b', () => slow.promise);
    c.clear();
    slow.resolve(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(c.peek('a')).toBeUndefined();
    expect(c.peek('b')).toBeUndefined();
    expect(c.size).toBe(0);
  });

  it('non cresce senza limite, ma non butta ciò che è a schermo', async () => {
    const c = new QueryCache(3);
    c.subscribe('a-schermo', () => {});
    await c.read('a-schermo', async () => 0);
    for (const k of ['1', '2', '3', '4']) await c.read(k, async () => k);
    expect(c.size).toBe(3);
    expect(c.peek('a-schermo')).toBeDefined();
    expect(c.peek('4')).toBeDefined();
    expect(c.peek('1')).toBeUndefined();
  });
});

describe('leggere in anticipo', () => {
  it('riempie la stessa chiave che userà la schermata, e non rilegge ciò che è appena arrivato', async () => {
    const ds = new Source();
    warm(ds, (d) => d.listClients('w1'));
    await vi.advanceTimersByTimeAsync(1);
    expect(cacheOf(ds).peek(queryKey(ds, (d) => d.listClients('w1'), 'altro'))?.data).toEqual(['w1']);
    warm(ds, (d) => d.listClients('w1'));
    await vi.advanceTimersByTimeAsync(1);
    expect(ds.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(WARM_FOR_MS);
    warm(ds, (d) => d.listClients('w1'));
    await vi.advanceTimersByTimeAsync(1);
    expect(ds.calls).toHaveLength(2);
  });
});
