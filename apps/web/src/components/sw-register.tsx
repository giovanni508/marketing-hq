'use client';

import { useEffect } from 'react';

/**
 * Registra il service worker minimo (solo in produzione, solo dove il browser lo supporta).
 * Fuori dalla produzione toglie quelli rimasti da un'altra versione dell'app sulla stessa porta.
 */
export function SwRegister() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    if (process.env.NODE_ENV !== 'production') {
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
