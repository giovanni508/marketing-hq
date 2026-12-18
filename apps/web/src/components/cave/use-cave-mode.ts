'use client';

import { useCallback, useEffect, useState } from 'react';

export type CaveMode = '2d' | '3d';
export type CaveReason = 'scelta' | 'telefono' | 'movimento' | 'dispositivo' | 'webgl' | 'lento';

const KEY = 'hq.cave.mode';

function webglOk(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') ?? c.getContext('webgl'));
  } catch {
    return false;
  }
}

/**
 * Sceglie da solo tra 3D e fallback 2D: telefono, riduzione del movimento, dispositivi con poca memoria/CPU,
 * WebGL assente, oppure dopo un calo di prestazioni. `?vista=2d|3d` e la scelta salvata hanno la precedenza
 * (tranne senza WebGL).
 */
export function useCaveMode() {
  const [state, setState] = useState<{ mode: CaveMode; reason: CaveReason | null; forced: boolean } | null>(
    null,
  );

  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('vista');
    let saved: string | null = null;
    try {
      saved = window.localStorage.getItem(KEY);
    } catch {
      saved = null;
    }
    const pref = q === '2d' || q === '3d' ? q : saved === '2d' || saved === '3d' ? saved : null;
    if (!webglOk()) return setState({ mode: '2d', reason: 'webgl', forced: false });
    if (pref) return setState({ mode: pref, reason: pref === '2d' ? 'scelta' : null, forced: true });
    const nav = navigator as Navigator & { deviceMemory?: number };
    if (window.matchMedia('(max-width: 767px)').matches)
      return setState({ mode: '2d', reason: 'telefono', forced: false });
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches)
      return setState({ mode: '2d', reason: 'movimento', forced: false });
    if (
      (nav.deviceMemory != null && nav.deviceMemory < 4) ||
      (nav.hardwareConcurrency != null && nav.hardwareConcurrency < 4)
    )
      return setState({ mode: '2d', reason: 'dispositivo', forced: false });
    setState({ mode: '3d', reason: null, forced: false });
  }, []);

  const choose = useCallback((mode: CaveMode) => {
    try {
      window.localStorage.setItem(KEY, mode);
    } catch {
      /* niente */
    }
    setState({ mode, reason: mode === '2d' ? 'scelta' : null, forced: true });
  }, []);
  const fallback = useCallback(
    (reason: CaveReason) => setState((s) => (s?.forced ? s : { mode: '2d', reason, forced: false })),
    [],
  );
  return { state, choose, fallback };
}

export const REASON_TEXT: Record<CaveReason, string> = {
  scelta: 'Vista 2D scelta da te',
  telefono: 'Vista 2D: schermo piccolo',
  movimento: 'Vista 2D: movimento ridotto',
  dispositivo: 'Vista 2D: dispositivo leggero',
  webgl: 'Vista 2D: WebGL non disponibile',
  lento: 'Vista 2D: il 3D andava a scatti',
};
