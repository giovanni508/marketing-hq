'use client';

import { useCallback, useSyncExternalStore } from 'react';

/** Preferenze del gioco e dell'ingresso, ricordate in questo browser: accese finché non le si spegne. */
const KEYS = {
  passeggiate: 'hq.cave.passeggiate',
  suoni: 'hq.cave.suoni',
  porte: 'hq.cave.porte',
} as const;
export type PlayPref = keyof typeof KEYS;

const listeners = new Set<() => void>();
const kept: Partial<Record<PlayPref, boolean>> = {};

export function playPref(k: PlayPref): boolean {
  let v = kept[k];
  if (v === undefined) {
    try {
      v = window.localStorage.getItem(KEYS[k]) !== 'off';
    } catch {
      v = true;
    }
    kept[k] = v;
  }
  return v;
}
export function setPlayPref(k: PlayPref, on: boolean): void {
  kept[k] = on;
  try {
    window.localStorage.setItem(KEYS[k], on ? 'on' : 'off');
  } catch {
    /* niente: vale finché la pagina resta aperta */
  }
  for (const l of listeners) l();
}
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};
export function usePlayPref(k: PlayPref): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(
    subscribe,
    () => playPref(k),
    () => true,
  );
  return [on, useCallback((v: boolean) => setPlayPref(k, v), [k])];
}
