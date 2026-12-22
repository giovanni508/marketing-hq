/**
 * Chi scorre davvero: sul telefono la pagina, sul computer la lastra (`data-scheda`). Serve a ritrovare il punto in cui
 * si era in un elenco dopo aver guardato un dettaglio.
 */
export function pageScroll(from: Element | null): { get: () => number; set: (y: number) => void } {
  const sheet = from?.closest<HTMLElement>('[data-scheda]') ?? null;
  const own = sheet && getComputedStyle(sheet).overflowY !== 'visible' ? sheet : null;
  return own
    ? {
        get: () => own.scrollTop,
        set: (y) => {
          own.scrollTop = y;
        },
      }
    : { get: () => window.scrollY, set: (y) => window.scrollTo({ top: y, behavior: 'instant' }) };
}
