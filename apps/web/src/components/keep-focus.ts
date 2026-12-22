/**
 * Un pulsante spento durante l'attesa perde il fuoco, e chi usa la tastiera ricomincerebbe dall'inizio della pagina.
 * Si chiama prima di partire: la funzione che torna ridà il fuoco a chi l'aveva, se è ancora lì e se nel frattempo
 * non se l'è preso nessun altro.
 */
export function keepFocus(): () => void {
  const had = document.activeElement;
  return () => {
    requestAnimationFrame(() => {
      const lost = document.activeElement === null || document.activeElement === document.body;
      if (lost && had instanceof HTMLElement && had !== document.body && had.isConnected)
        had.focus({ preventScroll: true });
    });
  };
}
