'use client';

import { useEffect } from 'react';

/**
 * Telefono: quando si scrive la tastiera copre mezzo schermo. Segno `data-kbd` sulla pagina (la barra in basso si
 * nasconde) e passo l'altezza davvero visibile in `--vvh`, così la casella resta sopra la tastiera anche su iOS.
 */
export function useKeyboardFit() {
  useEffect(() => {
    const root = document.documentElement;
    const vv = window.visualViewport;
    const phone = window.matchMedia('(max-width: 767px)');
    const sync = () => root.style.setProperty('--vvh', `${vv?.height ?? window.innerHeight}px`);
    let off: number | undefined;
    // campi che aprono la tastiera (non caselle di spunta, pulsanti, cursori, file)
    const isField = (t: EventTarget | null) =>
      t instanceof HTMLElement &&
      (t.tagName === 'TEXTAREA' ||
        (t.tagName === 'INPUT' &&
          !['checkbox', 'radio', 'button', 'submit', 'range', 'file', 'color'].includes(
            (t as HTMLInputElement).type,
          )));
    const onIn = (e: FocusEvent) => {
      if (!phone.matches || !isField(e.target)) return;
      window.clearTimeout(off);
      root.setAttribute('data-kbd', '');
      sync();
    };
    const onOut = () => {
      // il focus passa da un campo all'altro: aspetto prima di richiudere
      off = window.setTimeout(() => {
        if (!isField(document.activeElement)) root.removeAttribute('data-kbd');
      }, 120);
    };
    document.addEventListener('focusin', onIn);
    document.addEventListener('focusout', onOut);
    vv?.addEventListener('resize', sync);
    return () => {
      window.clearTimeout(off);
      document.removeEventListener('focusin', onIn);
      document.removeEventListener('focusout', onOut);
      vv?.removeEventListener('resize', sync);
      root.removeAttribute('data-kbd');
      root.style.removeProperty('--vvh');
    };
  }, []);
}
