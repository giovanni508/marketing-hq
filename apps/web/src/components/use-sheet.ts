'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

interface State<T> {
  item: T | null;
  open: boolean;
  turn: number;
}

/**
 * Un pannello laterale (`Sheet`) aperto da un pulsante della pagina. Resta montato anche mentre si chiude, così esce con
 * la sua animazione; poi il fuoco torna al pulsante che l'aveva aperto, o alla pagina se quel pulsante non c'è più.
 * `turn` cambia a ogni apertura: usato come `key`, ciò che si scrive dentro riparte da capo.
 */
export function useSheet<T>() {
  const [state, setState] = useState<State<T>>({ item: null, open: false, turn: 0 });
  const opener = useRef<HTMLElement | null>(null);

  const show = useCallback((item: T, from: HTMLElement | null) => {
    opener.current = from;
    setState((s) => ({ item, open: true, turn: s.turn + 1 }));
  }, []);
  const close = useCallback(() => setState((s) => (s.open ? { ...s, open: false } : s)), []);

  const closed = !state.open && state.turn > 0;
  useEffect(() => {
    if (!closed) return;
    const since = performance.now();
    let frame = 0;
    const back = () => {
      // finché il pannello sta uscendo il resto della pagina è ancora nascosto a chi ascolta
      if (document.querySelector('[role="dialog"][data-state="closed"]') && performance.now() - since < 900) {
        frame = requestAnimationFrame(back);
        return;
      }
      // nel frattempo la persona è già andata altrove: non le si sposta il fuoco
      if (document.activeElement && document.activeElement !== document.body) return;
      const to = opener.current?.isConnected ? opener.current : document.getElementById('contenuto');
      to?.focus({ preventScroll: true });
    };
    frame = requestAnimationFrame(back);
    return () => cancelAnimationFrame(frame);
  }, [closed]);

  return { ...state, show, close };
}
