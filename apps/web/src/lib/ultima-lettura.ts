/**
 * Letture che si accavallano (decisione 442). Dopo un salvataggio partono insieme la rilettura della pagina e quelle
 * del tempo reale: vale solo l'ultima partita, così un dato vecchio non copre mai uno nuovo. Chi è stata superata non
 * finisce subito: aspetta l'ultima, così chi l'ha chiesta (per esempio un interruttore) sa che i dati a schermo sono
 * già quelli nuovi. Senza questo «Accendi tutti» rimostrava per un attimo gli interruttori di prima.
 */
export type ReadResult<T> = { ok: true; data: T } | { ok: false; error: unknown };

export class LatestRead {
  private n = 0;
  private last: { n: number; done: Promise<boolean> } | null = null;

  /** Le letture in volo non contano più (la schermata se ne va o cambia argomento). */
  cancel(): void {
    this.n++;
    this.last = null;
  }

  /**
   * Legge; se nel frattempo non ne è partita un'altra passa il risultato ad `apply`. Restituisce true se i dati a
   * schermo sono stati letti bene (i propri o, se superata, quelli dell'ultima lettura).
   */
  run<T>(read: () => Promise<T>, apply: (r: ReadResult<T>) => void): Promise<boolean> {
    const n = ++this.n;
    const done = (async (): Promise<boolean> => {
      let r: ReadResult<T>;
      try {
        r = { ok: true, data: await read() };
      } catch (error) {
        r = { ok: false, error };
      }
      if (n === this.n) {
        apply(r);
        return r.ok;
      }
      const newer = this.last;
      return newer && newer.n !== n ? newer.done : r.ok;
    })();
    this.last = { n, done };
    return done;
  }
}
