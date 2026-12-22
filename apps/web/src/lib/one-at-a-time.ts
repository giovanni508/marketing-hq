/**
 * Una lettura per volta per ogni chiave. Un avviso arrivato mentre si legge ne fa partire un'altra subito dopo, una
 * sola: niente novità perse e niente code. Chiavi diverse non si aspettano.
 */
export function oneAtATime(): (key: string, read: () => Promise<void>) => Promise<void> {
  /** Chi sta leggendo, e se intanto è arrivato un altro avviso. */
  const again = new Map<string, boolean>();
  return async (key, read) => {
    if (again.has(key)) {
      again.set(key, true);
      return;
    }
    try {
      do {
        again.set(key, false);
        await read();
      } while (again.get(key));
    } finally {
      again.delete(key);
    }
  };
}
