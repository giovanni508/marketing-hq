import { useSyncExternalStore } from 'react';
import {
  clampView,
  isStart,
  LIMITS,
  START_VIEW,
  type V3,
  type ViewControl,
  type ViewKind,
  zoomBy,
} from './orbit';

/**
 * L'inquadratura scelta da chi guarda. La scrivono la rotella, le dita, il trascinamento e i pulsanti; la legge la camera
 * a ogni fotogramma. Fuori da React, così girare la stanza non ridisegna la pagina.
 */
export const view: {
  kind: ViewKind;
  goal: ViewControl;
  /** Inclinazioni possibili rispetto a quella di partenza: le aggiorna la camera. */
  pitch: { min: number; max: number };
  /** Si sta trascinando: niente nomi al passaggio, niente camera che segue il puntatore. */
  dragging: boolean;
  /** Quanto in fretta la camera raggiunge la scelta (rapida sotto le dita, morbida con i pulsanti). */
  ease: number;
} = {
  kind: 'insieme',
  goal: { ...START_VIEW },
  pitch: { min: -1.3, max: 1.3 },
  dragging: false,
  ease: 10,
};

const listeners = new Set<() => void>();
/** Cosa mostrano i pulsanti: 1 = si può avvicinare, 2 = si può allontanare, 4 = la vista è stata cambiata. */
let flags = 1;
export function viewChanged(ease: number): void {
  view.ease = ease;
  const l = LIMITS[view.kind];
  const g = view.goal;
  const next =
    (g.zoom > l.minZoom + 1e-3 ? 1 : 0) | (g.zoom < l.maxZoom - 1e-3 ? 2 : 0) | (isStart(g) ? 0 : 4);
  if (next === flags) return;
  flags = next;
  for (const f of listeners) f();
}

/** Si ricomincia dall'inquadratura di partenza (anche quando cambia chi si guarda). */
export function resetView(kind: ViewKind = view.kind): void {
  view.kind = kind;
  Object.assign(view.goal, START_VIEW);
  viewChanged(4);
}
export function zoomView(factor: number, target?: V3, toward?: V3 | null, ease = 6): void {
  zoomBy(view.goal, factor, view.kind, target, toward);
  viewChanged(ease);
}
export function turnView(yaw: number, pitch: number, ease = 10): void {
  const g = view.goal;
  g.yaw += yaw;
  g.pitch = Math.min(view.pitch.max, Math.max(view.pitch.min, g.pitch + pitch));
  clampView(g, view.kind);
  viewChanged(ease);
}

const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};
export function useViewFlags(): { closer: boolean; farther: boolean; moved: boolean } {
  const f = useSyncExternalStore(
    subscribe,
    () => flags,
    () => 1,
  );
  return { closer: (f & 1) !== 0, farther: (f & 2) !== 0, moved: (f & 4) !== 0 };
}
