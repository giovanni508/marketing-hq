'use client';

import { useState } from 'react';
import { useApp } from '@/lib/app-context';

/**
 * L'account, per le schermate prima della Caverna. `waiting` resta vero anche durante il nuovo tentativo dopo
 * «Riprova»: in quel momento il contesto ha già tolto l'errore ma non sa ancora chi sei, e senza saperlo la pagina
 * rimanderebbe al login o direbbe «Nessun workspace» a chi ne ha.
 */
export function useAccount() {
  const app = useApp();
  // l'elenco che c'era quando si è premuto «Riprova»: finché è ancora quello, la risposta non è arrivata
  const [before, setBefore] = useState<unknown>(null);
  const retrying = before === app.memberships && !app.loadError;
  return {
    ...app,
    waiting: !app.ready || retrying,
    retry: () => {
      setBefore(app.memberships);
      app.retry();
    },
  };
}
