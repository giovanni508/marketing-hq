'use client';

import { type RefObject, useEffect, useRef } from 'react';

/**
 * Si arriva da un'altra pagina con `#id`, ma il riquadro compare solo dopo la lettura dei dati: il browser da solo non
 * lo trova. Appena c'è (`ready`) lo si porta in vista e gli si dà il fuoco.
 */
export function useArrival(id: string, ready: boolean): RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ready || window.location.hash !== `#${id}`) return;
    // due fotogrammi: se il riquadro sta dentro una scheda, lascia il tempo di aprirla
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        ref.current?.scrollIntoView({ block: 'start' });
        ref.current?.focus({ preventScroll: true });
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [id, ready]);
  return ref;
}
