'use client';

import { useEffect, useState } from 'react';
import { useDataSource } from '@/data/provider';

/** Ora simulata dell'applicazione, aggiornata ogni 20 secondi (per i tempi relativi). */
export function useNow(): Date {
  const ds = useDataSource();
  const [now, setNow] = useState(() => ds.now());
  useEffect(() => {
    const t = setInterval(() => setNow(ds.now()), 20_000);
    return () => clearInterval(t);
  }, [ds]);
  return now;
}

export function useMediaQuery(q: string): boolean {
  const [m, setM] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(q);
    setM(mq.matches);
    const f = () => setM(mq.matches);
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, [q]);
  return m;
}

export const useReducedMotion = () => useMediaQuery('(prefers-reduced-motion: reduce)');

/** True se il file esiste (controllo HEAD). Serve per i GLB e le immagini che arrivano dal 3D. */
export function useAssetExists(url: string | null): boolean | null {
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => {
    if (!url) {
      setOk(false);
      return;
    }
    let off = false;
    fetch(url, { method: 'HEAD' })
      .then((r) => !off && setOk(r.ok && !(r.headers.get('content-type') ?? '').includes('text/html')))
      .catch(() => !off && setOk(false));
    return () => {
      off = true;
    };
  }, [url]);
  return ok;
}
