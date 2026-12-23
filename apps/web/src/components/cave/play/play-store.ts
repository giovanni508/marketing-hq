import { useSyncExternalStore } from 'react';
import { MOVES, type MoveId } from './moves';

/**
 * Il gioco: quale mossa sta facendo chi, e la battuta che dice. Vive solo in questa pagina, nel browser di chi guarda:
 * niente server, niente chat, niente stati degli agenti toccati.
 */
export type Prank = 'frusta' | 'cinque' | 'solletico' | 'complimento';
export interface PlayRequest {
  slug: string;
  /** null = movimento ridotto: solo la battuta. */
  move: MoveId | null;
  prank: Prank | null;
  /** Battuta nel fumetto di gioco; null = solo la mossa. */
  line: string | null;
  /** Millisecondi prima che l'agente reagisca (la frusta deve prima schioccare). */
  delay?: number;
  /** Quanto resta la battuta. */
  lineMs?: number;
}
export interface Play extends PlayRequest {
  id: number;
  /** Istanti in `performance.now()`: quando parte la mossa e quando è finita. */
  from: number;
  until: number;
}

const LINE_MS = 3600;
const plays = new Map<string, Play>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();
let next = 1;
const emit = () => {
  for (const l of listeners) l();
};
const starts = new Set<(p: Play) => void>();
/** Avvisa a ogni mossa nuova: gli effetti (frusta, polvere, cuori) partono da qui. */
export function onPlay(f: (p: Play) => void): () => void {
  starts.add(f);
  return () => void starts.delete(f);
}

export function startPlay(r: PlayRequest): Play {
  const from = performance.now() + (r.delay ?? 0);
  const acting = r.move ? MOVES[r.move].seconds * 1000 : 0;
  const play: Play = { ...r, id: next++, from, until: from + acting };
  plays.set(r.slug, play);
  clearTimeout(timers.get(r.slug));
  const stay = (r.delay ?? 0) + Math.max(acting, r.line ? (r.lineMs ?? LINE_MS) : 0);
  timers.set(
    r.slug,
    setTimeout(() => endPlay(r.slug, play.id), stay),
  );
  emit();
  for (const f of starts) f(play);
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
export function endAllPlays(): void {
  for (const slug of [...plays.keys()]) endPlay(slug);
}
/** Sta facendo una mossa proprio adesso (la battuta può restare anche dopo). */
export const isActing = (slug: string): boolean => (plays.get(slug)?.until ?? 0) > performance.now();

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
