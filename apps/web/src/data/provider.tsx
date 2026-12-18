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
import { FixtureDataSource } from './fixture-source.ts';
import type { DataSource, Topic } from './source.ts';
import type { Id } from './types.ts';

const Ctx = createContext<DataSource | null>(null);

/** Qui si sceglie l'implementazione: oggi le fixture, domani il backend (Supabase + runner). */
export function DataProvider({ children, source }: { children: ReactNode; source?: DataSource }) {
  const ds = useMemo(() => source ?? new FixtureDataSource(), [source]);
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
}

/**
 * Carica dati dal DataSource e li ricarica quando arriva un aggiornamento in tempo reale sugli argomenti indicati.
 * Le ricariche da realtime non rimettono la schermata in "caricamento" (niente sfarfallio).
 */
export function useQuery<T>(
  workspaceId: Id | null,
  topics: Topic[],
  fetcher: (ds: DataSource) => Promise<T>,
  deps: readonly unknown[] = [],
): Query<T> {
  const ds = useDataSource();
  const [state, setState] = useState<{ data?: T; error: Error | null; loading: boolean }>({
    error: null,
    loading: true,
  });
  const fetchRef = useRef(fetcher);
  fetchRef.current = fetcher;
  const seq = useRef(0);
  const topicKey = topics.join(',');
  const depKey = JSON.stringify(deps);

  // biome-ignore lint/correctness/useExhaustiveDependencies: depKey serializza le dipendenze passate dal chiamante
  const run = useCallback(
    async (silent: boolean) => {
      const n = ++seq.current;
      if (!silent) setState((s) => ({ ...s, loading: true, error: null }));
      try {
        const data = await fetchRef.current(ds);
        if (n === seq.current) setState({ data, error: null, loading: false });
      } catch (e) {
        if (n === seq.current)
          setState((s) => ({ ...s, error: e instanceof Error ? e : new Error(String(e)), loading: false }));
      }
    },
    [ds, depKey],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: topicKey sostituisce topics
  useEffect(() => {
    void run(false);
    if (!workspaceId) return;
    const offs = topics.map((t) => ds.subscribe(workspaceId, t, () => void run(true)));
    return () => {
      seq.current++;
      for (const off of offs) off();
    };
  }, [ds, workspaceId, topicKey, run]);

  return { ...state, reload: () => void run(false) };
}
