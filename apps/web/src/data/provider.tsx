'use client';

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { RefreshBus } from '../lib/aggiorna-pagina.ts';
import { BackendDataSource } from './backend-source.ts';
import { FixtureDataSource } from './fixture-source.ts';
import { publicSupabase } from './public-config.ts';
import { cacheOf, type Join, queryKey } from './query-cache.ts';
import type { DataSource, Topic } from './source.ts';
import { DataError, type Id } from './types.ts';

const Ctx = createContext<DataSource | null>(null);

/**
 * Ambito di "Aggiorna" (decisione 439): ogni `useQuery` qui dentro si iscrive al bus, così il pulsante della pagina
 * rilegge tutto insieme senza ricaricare il browser. Fuori da un ambito `useQuery` funziona come sempre.
 */
const RefreshCtx = createContext<RefreshBus | null>(null);

export function RefreshScope({ children }: { children: ReactNode }) {
  const bus = useMemo(() => new RefreshBus(), []);
  return <RefreshCtx.Provider value={bus}>{children}</RefreshCtx.Provider>;
}

/** Il bus dell'ambito (null fuori da `RefreshScope`). */
export function useRefreshBus(): RefreshBus | null {
  return useContext(RefreshCtx);
}

export type DataMode = 'backend' | 'fixture';
export const DATA_MODE_KEY = 'hq.data';

/**
 * Sorgente dei dati. Di default è il backend (modalità simulata: PGlite + Claude finto sul server di Next).
 * Si cambia con la variabile `NEXT_PUBLIC_HQ_DATA=fixture`, con `?dati=fixture|backend` (si ricorda) o dalla
 * pagina Team → Impostazioni.
 */
export function chooseDataMode(): DataMode {
  // con Supabase configurato (produzione) i dati sono sempre quelli veri: né `?dati=fixture` né la scelta salvata
  // né la demo automatica valgono (decisione 220)
  if (publicSupabase()) return 'backend';
  if (typeof window !== 'undefined') {
    try {
      const q = new URLSearchParams(window.location.search).get('dati');
      if (q === 'fixture' || q === 'backend') {
        window.localStorage.setItem(DATA_MODE_KEY, q);
        return q;
      }
      const saved = window.localStorage.getItem(DATA_MODE_KEY);
      if (saved === 'fixture' || saved === 'backend') return saved;
    } catch {
      /* storage non disponibile: vale il default */
    }
  }
  return process.env.NEXT_PUBLIC_HQ_DATA === 'fixture' ? 'fixture' : 'backend';
}

export function DataProvider({ children, source }: { children: ReactNode; source?: DataSource }) {
  const ds = useMemo(
    () => source ?? (chooseDataMode() === 'fixture' ? new FixtureDataSource() : new BackendDataSource()),
    [source],
  );
  return <Ctx.Provider value={ds}>{children}</Ctx.Provider>;
}

export function useDataSource(): DataSource {
  const ds = useContext(Ctx);
  if (!ds) throw new Error('useDataSource fuori da DataProvider');
  return ds;
}

export interface Query<T> {
  data?: T | undefined;
  error: Error | null;
  loading: boolean;
  /** Ricarica mostrando lo stato di caricamento. */
  reload: () => void;
  /**
   * Rilegge in silenzio (niente caricamento, e se la rete cade restano i dati che ci sono); true se la lettura è
   * riuscita. Serve dopo un salvataggio, per allineare subito la pagina (decisione 442).
   */
  refresh: () => Promise<boolean>;
}

interface QueryState<T> {
  key: string;
  data?: T | undefined;
  error: Error | null;
  loading: boolean;
}

/** Non è un attimo di rete: rileggere dopo darebbe la stessa risposta. */
export const isDefinitive = (e: unknown): boolean =>
  e instanceof DataError && (e.code === 'forbidden' || e.code === 'not_found' || e.code === 'blocked');

/**
 * Carica dati dal DataSource e li ricarica quando arriva un aggiornamento in tempo reale sugli argomenti indicati.
 * Le ricariche da realtime non rimettono la schermata in "caricamento" (niente sfarfallio).
 *
 * I dati passano dalla cache condivisa (`query-cache.ts`, decisione 489): se la stessa cosa è già stata letta si vede
 * subito, al primo disegno, e intanto si rilegge in silenzio. La chiave si ricava dalla lettura stessa.
 */
export function useQuery<T>(
  workspaceId: Id | null,
  topics: Topic[],
  fetcher: (ds: DataSource) => Promise<T>,
  deps: readonly unknown[] = [],
): Query<T> {
  const ds = useDataSource();
  const cache = cacheOf(ds);
  const fetchRef = useRef(fetcher);
  fetchRef.current = fetcher;
  const topicKey = topics.join(',');
  const depKey = JSON.stringify(deps);
  const key = useMemo(
    () => queryKey(ds, fetchRef.current, `${workspaceId}|${topicKey}|${depKey}`),
    [ds, workspaceId, topicKey, depKey],
  );

  const [saved, setState] = useState<QueryState<T>>(() => {
    const hit = cache.peek(key);
    return { key, data: hit?.data as T | undefined, error: null, loading: !hit };
  });
  let state = saved;
  if (saved.key !== key) {
    // cambia ciò che si guarda: se i nuovi dati ci sono già si passa subito a quelli, altrimenti restano i vecchi
    const hit = cache.peek(key);
    state = { key, data: hit ? (hit.data as T) : saved.data, error: null, loading: !hit };
    setState(state);
  }

  const alive = useRef(false);
  const run = useCallback(
    // `keepOnError`: una rilettura che fallisce per un attimo di rete lascia i dati che ci sono (niente pagina
    // d'errore); se invece la cosa non c'è più o non si può più vedere, lo si dice. False = lettura non riuscita
    async (how: { silent: boolean; keepOnError?: boolean; join?: Join }): Promise<boolean> => {
      if (!how.silent) setState((s) => (s.key === key ? { ...s, loading: true, error: null } : s));
      const r = await cache.read(key, () => fetchRef.current(ds), how.join);
      if (!alive.current) return r.ok;
      setState((s) => {
        if (s.key !== key) return s;
        // i dati li ha già messi l'iscrizione alla cache: qui si chiude solo l'attesa
        if (r.ok) return s.loading || s.error ? { ...s, loading: false, error: null } : s;
        if (how.keepOnError && s.data !== undefined && !isDefinitive(r.error))
          return s.loading ? { ...s, loading: false } : s;
        return {
          ...s,
          error: r.error instanceof Error ? r.error : new Error(String(r.error)),
          loading: false,
        };
      });
      return r.ok;
    },
    [ds, cache, key],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: topicKey sostituisce topics
  useEffect(() => {
    alive.current = true;
    const offs = [
      cache.subscribe(key, () => {
        const hit = cache.peek(key);
        if (hit) setState({ key, data: hit.data as T, error: null, loading: false });
      }),
    ];
    const had = cache.peek(key) !== undefined;
    void run({ silent: had, keepOnError: had, join: 'any' });
    if (workspaceId)
      for (const t of topics)
        offs.push(
          ds.subscribe(workspaceId, t, () => void run({ silent: true, keepOnError: true, join: 'next' })),
        );
    return () => {
      alive.current = false;
      for (const off of offs) off();
    };
  }, [ds, cache, key, workspaceId, topicKey, run]);

  const bus = useContext(RefreshCtx);
  useEffect(() => {
    if (!bus) return;
    return bus.add(async () => {
      if (!(await run({ silent: true, keepOnError: true }))) throw new Error('rilettura non riuscita');
    });
  }, [bus, run]);

  // stabili finché non cambia ciò che si guarda: si possono mettere tra le dipendenze di un effetto
  const reload = useCallback(() => void run({ silent: false }), [run]);
  const refresh = useCallback(() => run({ silent: true, keepOnError: true }), [run]);
  return { data: state.data, error: state.error, loading: state.loading, reload, refresh };
}
