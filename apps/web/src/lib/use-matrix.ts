'use client';

import { useEffect, useRef } from 'react';
import { useQuery, useRefreshBus } from '@/data/provider';
import type { Id } from '@/data/types';
import { useApp } from '@/lib/app-context';

/**
 * Rilegge la matrice ogni 30 secondi: "computer acceso" è un fatto di adesso (battito negli ultimi 120 s). Dentro un
 * `RefreshScope` (pagine con "Aggiorna", decisione 439) lo fa già il pulsante della pagina, insieme a tutto il resto.
 * La rilettura è silenziosa: se la rete cade per un attimo la pagina resta com'è.
 */
export function useConnectionsMatrix(clientId: Id | null) {
  const { workspaceId } = useApp();
  const q = useQuery(
    workspaceId,
    ['connectors', 'presence', 'clients', 'agents'],
    (d) => d.getConnectionsMatrix(workspaceId as string, clientId),
    [workspaceId, clientId],
  );
  // `refresh` è una funzione nuova a ogni disegno: se ripartisse con lei, i 30 secondi non passerebbero mai
  const again = useRef(q.refresh);
  again.current = q.refresh;
  const bus = useRefreshBus();
  useEffect(() => {
    if (bus) return;
    const t = setInterval(() => void again.current(), 30_000);
    return () => clearInterval(t);
  }, [bus]);
  return q;
}
