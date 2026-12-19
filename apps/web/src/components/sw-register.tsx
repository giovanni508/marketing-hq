'use client';

import { useEffect } from 'react';

/**
 * Registra il service worker (solo in produzione, o in sviluppo con `NEXT_PUBLIC_HQ_PUSH_DEV=1`; solo dove il browser
 * lo supporta). Fa solo installazione, notifiche push e tocco sulla notifica: nessuna cache.
 * Fuori dalla produzione toglie quelli rimasti da un'altra versione dell'app sulla stessa porta.
 */
export function SwRegister() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    // le notifiche push hanno bisogno del service worker: in sviluppo di norma lo si toglie, per provarle su localhost
    // si avvia con NEXT_PUBLIC_HQ_PUSH_DEV=1 (vedi docs/guide/notifiche.md)
    if (process.env.NODE_ENV !== 'production' && process.env.NEXT_PUBLIC_HQ_PUSH_DEV !== '1') {
      navigator.serviceWorker
        .getRegistrations()
        .then((rs) => Promise.all(rs.map((r) => r.unregister())))
        .catch(() => {
          /* niente da togliere */
        });
      return;
    }
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      /* l'app funziona lo stesso: senza worker si perde solo l'invito a installarla su Android */
    });
  }, []);
  return null;
}
