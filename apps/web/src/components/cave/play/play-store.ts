import { useSyncExternalStore } from 'react';
import type { MoveId } from './moves';

/**
 * Il gioco: quale mossa sta facendo chi, e la battuta che dice. Vive solo in questa pagina, nel browser di chi guarda:
 * niente server, niente chat, niente stati degli agenti toccati.
 */
export type Prank = 'frusta' | 'cinque' | 'solletico' | 'complimento';
export interface Play {
  id: number;
  slug: string;
  move: MoveId;
  prank: Prank | null;
  /** Battuta nel fumetto di gioco; null = solo la mossa. */
  line: string | null;
  at: number;
}

const LINE_MS = 3800;
const plays = new Map<string, Play>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();
let next = 1;
const emit = () => {
  for (const l of listeners) l();
};

export function startPlay(p: Omit<Play, 'id' | 'at'>, ms = LINE_MS): Play {
  const play: Play = { ...p, id: next++, at: performance.now() };
  plays.set(p.slug, play);
  clearTimeout(timers.get(p.slug));
  timers.set(
    p.slug,
    setTimeout(() => endPlay(p.slug, play.id), ms),
  );
  emit();
  return play;
}
export function endPlay(slug: string, id?: number): void {
  const p = plays.get(slug);
  if (!p || (id !== undefined && p.id !== id)) return;
  clearTimeout(timers.get(slug));
  timers.delete(slug);
  plays.delete(slug);
  emit();
}
export const playOf = (slug: string): Play | null => plays.get(slug) ?? null;

const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};
export function usePlay(slug: string): Play | null {
  return useSyncExternalStore(
    subscribe,
    () => plays.get(slug) ?? null,
    () => null,
  );
}
