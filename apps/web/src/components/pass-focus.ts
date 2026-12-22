/**
 * Un gesto che toglie o spegne il pulsante appena premuto lascia il fuoco nel nulla, e chi usa la tastiera
 * ricomincerebbe da capo. Si chiama nel gesto: se il fuoco si è perso, passa a `to()`.
 */
export function passFocus(to: () => HTMLElement | null | undefined): void {
  // due fotogrammi: il primo disegna la novità, nel secondo il browser ha già tolto il fuoco a chi non c'è più
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      to()?.focus({ preventScroll: true });
    }),
  );
}
