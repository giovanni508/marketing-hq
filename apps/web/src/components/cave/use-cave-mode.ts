'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export type CaveMode = '2d' | '3d';
export type CaveReason =
  'scelta' | 'telefono' | 'movimento' | 'dispositivo' | 'webgl' | 'lento' | 'scena' | 'perso';
export type Quality = 'alta' | 'media' | 'bassa';
export type QualityPref = 'auto' | Quality;

const KEY = 'hq.cave.mode';
const QKEY = 'hq.cave.quality';

interface GpuProbe {
  ok: boolean;
  /** Rasterizzatore software (SwiftShader, llvmpipe...): il 3D realistico non regge. */
  software: boolean;
  renderer: string;
}
let probed: GpuProbe | null = null;

/**
 * Una sola sonda WebGL per pagina: verifica il contesto, legge il nome del rasterizzatore e poi lo rilascia subito
 * (`WEBGL_lose_context`), cosi' non resta un contesto in piu' che il browser potrebbe scartare mentre la scena 3D lavora.
 */
function probeGpu(): GpuProbe {
  if (probed) return probed;
  let result: GpuProbe = { ok: false, software: false, renderer: '' };
  try {
    const c = document.createElement('canvas');
    const gl = (c.getContext('webgl2') ?? c.getContext('webgl')) as WebGLRenderingContext | null;
    if (gl) {
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      const renderer = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      result = { ok: true, software: /swiftshader|llvmpipe|software|basic render/i.test(renderer), renderer };
    }
  } catch {
    /* nessun WebGL */
  }
  probed = result;
  return result;
}

/** Livello di partenza dalla potenza del dispositivo; poi `useCaveQuality` scende da solo se serve. */
function detectQuality(): Quality {
  const g = probeGpu();
  if (g.software) return 'bassa';
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = nav.hardwareConcurrency ?? 4;
  const mem = nav.deviceMemory ?? 8;
  if (cores >= 8 && mem >= 8) return 'alta';
  if (cores >= 4 && mem >= 4) return 'media';
  return 'bassa';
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
    if (!probeGpu().ok) return setState({ mode: '2d', reason: 'webgl', forced: false });
    if (pref) return setState({ mode: pref, reason: pref === '2d' ? 'scelta' : null, forced: true });
    if (probeGpu().software) return setState({ mode: '2d', reason: 'dispositivo', forced: false });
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
    // un 3D inutilizzabile (WebGL perso, scena non caricata) passa al 2D anche se era stato scelto a mano;
    // solo il calo di prestazioni rispetta la scelta
    (reason: CaveReason) =>
      setState((s) => (s?.forced && reason === 'lento' ? s : { mode: '2d', reason, forced: false })),
    [],
  );
  return { state, choose, fallback };
}

/**
 * Qualita' del 3D: `auto` parte dal livello adatto al dispositivo e scende di un gradino (alta, media, bassa) quando gli
 * fps calano; un livello scelto a mano resta quello. `decline()` risponde false se non c'e' piu' un gradino sotto.
 */
export function useCaveQuality() {
  const [pref, setPref] = useState<QualityPref>('auto');
  const [auto, setAuto] = useState<Quality>('media');
  const autoRef = useRef<Quality>('media');
  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = window.localStorage.getItem(QKEY);
    } catch {
      saved = null;
    }
    if (saved === 'alta' || saved === 'media' || saved === 'bassa') setPref(saved);
    const q = detectQuality();
    autoRef.current = q;
    setAuto(q);
  }, []);
  const quality: Quality = pref === 'auto' ? auto : pref;
  const choose = useCallback((p: QualityPref) => {
    try {
      window.localStorage.setItem(QKEY, p);
    } catch {
      /* niente */
    }
    setPref(p);
    if (p === 'auto') {
      autoRef.current = detectQuality();
      setAuto(autoRef.current);
    }
  }, []);
  const decline = useCallback((): boolean => {
    const next: Quality | null =
      autoRef.current === 'alta' ? 'media' : autoRef.current === 'media' ? 'bassa' : null;
    if (!next) return false;
    autoRef.current = next;
    setAuto(next);
    return true;
  }, []);
  return { quality, pref, choose, decline };
}

export const QUALITY_LABEL: Record<QualityPref, string> = {
  auto: 'Automatica',
  alta: 'Alta',
  media: 'Media',
  bassa: 'Bassa',
};

export const REASON_TEXT: Record<CaveReason, string> = {
  scelta: 'Vista 2D scelta da te',
  telefono: 'Vista 2D: schermo piccolo',
  movimento: 'Vista 2D: movimento ridotto',
  dispositivo: 'Vista 2D: dispositivo leggero',
  webgl: 'Vista 2D: WebGL non disponibile',
  lento: 'Vista 2D: il 3D andava a scatti',
  scena: 'Vista 2D: la scena 3D non si è caricata',
  perso: 'Vista 2D: il browser ha chiuso il contesto WebGL',
};
