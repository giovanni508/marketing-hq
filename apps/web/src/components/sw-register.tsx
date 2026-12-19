'use client';

import { useEffect } from 'react';

/** Registra il service worker minimo (solo in produzione, solo dove il browser lo supporta). */
export function SwRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      /* l'app funziona lo stesso: senza worker si perde solo l'invito a installarla su Android */
    });
  }, []);
  return null;
}
