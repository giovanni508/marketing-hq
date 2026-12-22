'use client';

import { type RefObject, useLayoutEffect, useRef } from 'react';
import { pageScroll } from './page-scroll';

/**
 * Elenco e dettaglio nella stessa schermata, con la riga aperta nell'indirizzo. Con due colonne aprire una riga non
 * lascia tracce nella cronologia; dove c'è posto per una cosa sola (telefono) «indietro» torna all'elenco, al punto in
 * cui lo si era lasciato.
 */
export function usePaneAddress({
  box,
  wide,
  opened,
  address,
}: {
  box: RefObject<HTMLElement | null>;
  /** Due colonne; null finché non è misurato. */
  wide: boolean | null;
  /** La riga aperta secondo l'indirizzo. */
  opened: string | null;
  address: (id: string | null) => string;
}): (id: string | null, from?: 'elenco' | 'altro') => void {
  const pushed = useRef(false);
  const listTop = useRef(0);
  const alone = wide === false && opened != null;
  const was = useRef<boolean | null>(null);
  useLayoutEffect(() => {
    if (wide !== false) return;
    if (!alone) pushed.current = false;
    if (was.current !== null && was.current !== alone)
      pageScroll(box.current).set(alone ? 0 : listTop.current);
    was.current = alone;
  }, [wide, alone, box]);
  // passando da una riga all'altra il dettaglio riparte dall'alto
  // biome-ignore lint/correctness/useExhaustiveDependencies: conta il cambio di riga
  useLayoutEffect(() => {
    if (alone) pageScroll(box.current).set(0);
  }, [opened]);

  return (id, from = 'altro') => {
    if (id === opened) return;
    if (id && from === 'elenco' && wide === false) {
      listTop.current = pageScroll(box.current).get();
      pushed.current = true;
      window.history.pushState(null, '', address(id));
    } else if (!id && pushed.current) window.history.back();
    else window.history.replaceState(null, '', address(id));
  };
}
