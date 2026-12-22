/**
 * Cache delle letture, una per DataSource (decisione 489). Prima ogni schermata ripartiva da zero a ogni visita e
 * mostrava blocchi grigi anche per dati letti un attimo prima. Adesso:
 *  - una schermata già vista riappare subito com'era, e intanto si rilegge in silenzio;
 *  - due pezzi della pagina che chiedono la stessa cosa fanno una lettura sola;
 *  - si può leggere in anticipo (al passaggio del mouse su una voce del menu), così la schermata arriva già piena.
 *
 * Vale sempre l'ultima lettura partita (decisione 442): un dato vecchio non copre mai uno nuovo.
 */
export type ReadOutcome = { ok: true } | { ok: false; error: unknown };

interface Flight {
  /** Partita in questo istante: chi chiede la stessa cosa adesso si unisce, senza farne partire un'altra. */
  fresh: boolean;
  done: Promise<ReadOutcome>;
}
interface Entry {
  has: boolean;
  data: unknown;
  /** Quando sono arrivati i dati (ms), per non rileggere in anticipo ciò che è appena arrivato. */
  at: number;
  n: number;
  flight: Flight | null;
  subs: Set<() => void>;
}

export class QueryCache {
  private readonly entries = new Map<string, Entry>();
  private readonly max: number;

  constructor(max = 200) {
    this.max = max;
  }

  private entry(key: string): Entry {
    const found = this.entries.get(key);
    if (found) {
      // l'ordine della Map è l'ordine d'uso: chi è stato toccato per ultimo sta in fondo
      this.entries.delete(key);
      this.entries.set(key, found);
      return found;
    }
    const e: Entry = { has: false, data: undefined, at: 0, n: 0, flight: null, subs: new Set() };
    this.entries.set(key, e);
    if (this.entries.size > this.max)
      for (const [k, v] of this.entries) {
        if (this.entries.size <= this.max) break;
        if (k !== key && v.subs.size === 0 && !v.flight) this.entries.delete(k);
      }
    return e;
  }

  get size(): number {
    return this.entries.size;
  }

  /** I dati che ci sono già, senza leggere niente. */
  peek(key: string): { data: unknown; at: number } | undefined {
    const e = this.entries.get(key);
    return e?.has ? { data: e.data, at: e.at } : undefined;
  }

  /** `fn` viene chiamata ogni volta che per questa chiave arrivano dati nuovi. */
  subscribe(key: string, fn: () => void): () => void {
    const e = this.entry(key);
    e.subs.add(fn);
    return () => void e.subs.delete(fn);
  }

  /**
   * Legge, oppure si unisce a una lettura della stessa cosa già in volo. `join: 'any'` accetta qualunque lettura in
   * volo (aprire una schermata, leggere in anticipo); `'now'` solo una partita in questo stesso istante: dopo un
   * avviso in tempo reale una lettura cominciata prima potrebbe non contenere la novità.
   */
  read(key: string, load: () => Promise<unknown>, join: 'any' | 'now' = 'now'): Promise<ReadOutcome> {
    const e = this.entry(key);
    if (e.flight && (join === 'any' || e.flight.fresh)) return e.flight.done;
    const n = ++e.n;
    const flight: Flight = { fresh: true, done: Promise.resolve({ ok: true }) };
    e.flight = flight;
    flight.done = (async (): Promise<ReadOutcome> => {
      let r: { ok: true; data: unknown } | { ok: false; error: unknown };
      try {
        r = { ok: true, data: await load() };
      } catch (error) {
        r = { ok: false, error };
      }
      // superata da una lettura più nuova: chi l'ha chiesta aspetta quella
      if (n !== e.n) return e.flight && e.flight !== flight ? e.flight.done : strip(r);
      e.flight = null;
      if (r.ok) {
        e.data = r.data;
        e.has = true;
        e.at = Date.now();
        for (const fn of [...e.subs]) fn();
      }
      return strip(r);
    })();
    setTimeout(() => {
      flight.fresh = false;
    }, 0);
    return flight.done;
  }

  /** Dimentica tutto (uscita dall'account, cambio di persona): i dati di uno non restano sullo schermo di un altro. */
  clear(): void {
    for (const [k, e] of this.entries) {
      e.n++;
      e.flight = null;
      e.has = false;
      e.data = undefined;
      if (e.subs.size === 0) this.entries.delete(k);
    }
  }
}

const strip = (r: ReadOutcome): ReadOutcome => (r.ok ? { ok: true } : { ok: false, error: r.error });

/**
 * La chiave di una lettura, ricavata dalla lettura stessa: si esegue `fetcher` su una copia finta del DataSource che
 * annota metodo e argomenti senza chiamare niente. Una lettura semplice (`(d) => d.listClients(ws)`) ha per chiave la
 * chiamata, quindi chiunque la chieda condivide i dati; una composta porta con sé anche `scope` (agenzia, argomenti
 * in tempo reale, dipendenze) e il testo della funzione, così non si confonde mai con un'altra.
 */
export function queryKey<S extends object>(ds: S, fetcher: (ds: S) => unknown, scope: string): string {
  const calls: string[] = [];
  const never = new Promise<never>(() => {});
  const probe = new Proxy(ds, {
    get(target, prop) {
      const v = Reflect.get(target, prop, target);
      if (typeof v !== 'function') return v;
      return (...args: unknown[]) => {
        calls.push(`${String(prop)}(${JSON.stringify(args)})`);
        return never;
      };
    },
  });
  try {
    if (fetcher(probe) === never && calls.length === 1 && calls[0]) return calls[0];
  } catch {
    /* la lettura fa qualcosa di particolare: vale la chiave composta */
  }
  return `${scope}|${calls.join('&')}|${fetcher.toString()}`;
}

const caches = new WeakMap<object, QueryCache>();
/** La cache di questo DataSource. */
export function cacheOf(ds: object): QueryCache {
  let c = caches.get(ds);
  if (!c) {
    c = new QueryCache();
    caches.set(ds, c);
  }
  return c;
}

/** Sotto questa età i dati letti in anticipo valgono ancora: non si rileggono. */
export const WARM_FOR_MS = 12_000;

/** Legge in anticipo (se serve): la schermata che userà questi dati li trova già pronti. */
export function warm<S extends object>(ds: S, fetcher: (ds: S) => Promise<unknown>, scope = ''): void {
  const cache = cacheOf(ds);
  const key = queryKey(ds, fetcher, scope);
  const hit = cache.peek(key);
  if (hit && Date.now() - hit.at < WARM_FOR_MS) return;
  void cache.read(key, () => fetcher(ds), 'any');
}
