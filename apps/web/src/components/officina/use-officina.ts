'use client';

import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { useDataSource } from '../../data/provider.tsx';
import type { Id } from '../../data/types.ts';
import { OFFICINA_LOADING, type OfficinaState, OfficinaStore } from './officina-store.ts';

export type { OfficinaState };

const none = () => () => {};
const loading = () => OFFICINA_LOADING;

/**
 * L'Officina per la schermata: banchi, attese, consegne di oggi e conversazione, aggiornati dal vivo. Allo smontaggio
 * non resta nessun canale aperto.
 */
export function useOfficina(workspaceId: Id | null | undefined): OfficinaState {
  const ds = useDataSource();
  const store = useMemo(() => (workspaceId ? new OfficinaStore(ds, workspaceId) : null), [ds, workspaceId]);
  useEffect(() => {
    store?.start();
    return () => store?.stop();
  }, [store]);
  return useSyncExternalStore(store?.subscribe ?? none, store?.getState ?? loading, loading);
}
