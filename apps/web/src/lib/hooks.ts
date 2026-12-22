'use client';

import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from 'react';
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

/** Vera dal primo disegno: chi la usa non parte con la disposizione sbagliata per poi saltare a quella giusta. */
export function useMediaQuery(q: string): boolean {
  const subscribe = useCallback(
    (changed: () => void) => {
      const mq = window.matchMedia(q);
      mq.addEventListener('change', changed);
      return () => mq.removeEventListener('change', changed);
    },
    [q],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(q).matches,
    () => false,
  );
}

/**
 * C'è spazio per due colonne? Si misura l'elemento, non la finestra: aprendo o chiudendo la chat la lastra si stringe
 * o si allarga e la finestra resta uguale. `null` finché non è misurato (prima del primo disegno).
 */
export function useRoomFor(ref: RefObject<HTMLElement | null>, width: number, height = 540): boolean | null {
  const [room, setRoom] = useState<boolean | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setRoom(el.clientWidth >= width && window.innerHeight >= height);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [ref, width, height]);
  return room;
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
