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
import { LatestRead } from '../lib/ultima-lettura.ts';
import { BackendDataSource } from './backend-source.ts';
import { FixtureDataSource } from './fixture-source.ts';
import { publicSupabase } from './public-config.ts';
import type { DataSource, Topic } from './source.ts';
import type { Id } from './types.ts';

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
  // letture accavallate (rilettura dopo un salvataggio + tempo reale): vale l'ultima partita (decisione 442)
  const [seq] = useState(() => new LatestRead());
  const topicKey = topics.join(',');
  const depKey = JSON.stringify(deps);

  // biome-ignore lint/correctness/useExhaustiveDependencies: depKey serializza le dipendenze passate dal chiamante
  const run = useCallback(
    // `keepOnError`: una rilettura di "Aggiorna" che fallisce lascia i dati che ci sono (niente pagina d'errore per un
    // attimo di rete); restituisce false se la lettura non è riuscita
    (silent: boolean, keepOnError = false): Promise<boolean> => {
      if (!silent) setState((s) => ({ ...s, loading: true, error: null }));
      return seq.run(
        () => fetchRef.current(ds),
        (r) => {
          if (r.ok) setState({ data: r.data, error: null, loading: false });
          else {
            const e = r.error;
            setState((s) =>
              keepOnError && s.data !== undefined
                ? { ...s, loading: false }
                : { ...s, error: e instanceof Error ? e : new Error(String(e)), loading: false },
            );
          }
        },
      );
    },
    [ds, depKey, seq],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: topicKey sostituisce topics
  useEffect(() => {
    void run(false);
    if (!workspaceId) return;
    const offs = topics.map((t) => ds.subscribe(workspaceId, t, () => void run(true)));
    return () => {
      seq.cancel();
      for (const off of offs) off();
    };
  }, [ds, workspaceId, topicKey, run, seq]);

  const bus = useContext(RefreshCtx);
  useEffect(() => {
    if (!bus) return;
    return bus.add(async () => {
      if (!(await run(true, true))) throw new Error('rilettura non riuscita');
    });
  }, [bus, run]);

  return { ...state, reload: () => void run(false), refresh: () => run(true, true) };
}
