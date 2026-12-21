'use client';

import { useEffect } from 'react';
import { useQuery, useRefreshBus } from '@/data/provider';
import type { Id } from '@/data/types';
import { useApp } from '@/lib/app-context';

/**
 * Rilegge la matrice ogni 30 secondi: "computer acceso" è un fatto di adesso (battito negli ultimi 120 s). Dentro un
 * `RefreshScope` (pagine con "Aggiorna", decisione 439) lo fa già il pulsante della pagina, insieme a tutto il resto.
 */
export function useConnectionsMatrix(clientId: Id | null) {
  const { workspaceId } = useApp();
  const q = useQuery(
    workspaceId,
    ['connectors', 'presence', 'clients', 'agents'],
    (d) => d.getConnectionsMatrix(workspaceId as string, clientId),
    [workspaceId, clientId],
  );
  const { reload } = q;
  const bus = useRefreshBus();
  useEffect(() => {
    if (bus) return;
    const t = setInterval(reload, 30_000);
    return () => clearInterval(t);
  }, [reload, bus]);
  return q;
}
