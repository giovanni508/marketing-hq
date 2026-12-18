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

let assetList: Promise<string[]> | null = null;
const loadAssets = () => {
  assetList ??= fetch('/api/assets')
    .then((r) => r.json() as Promise<{ files: string[] }>)
    .then((j) => j.files)
    .catch(() => []);
  return assetList;
};

/** True se il file esiste in `public/models` o `public/images` (elenco dal server, niente richieste 404). */
export function useAssetExists(url: string | null): boolean | null {
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => {
    if (!url) {
      setOk(false);
      return;
    }
    let off = false;
    loadAssets().then((files) => !off && setOk(files.includes(url)));
    return () => {
      off = true;
    };
  }, [url]);
  return ok;
}
