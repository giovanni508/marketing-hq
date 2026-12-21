/**
 * "Aggiorna" di una pagina (Collega Claude, decisione 439): rilegge tutti i dati della pagina senza ricaricare il
 * browser, a mano con il pulsante e da sola ogni 30 secondi mentre la scheda è in primo piano. Modulo puro: il
 * pulsante e l'aggancio a `useQuery` stanno in `components/aggiorna-pagina.tsx` e `data/provider.tsx`.
 */

/** Ogni quanto la pagina si rilegge da sola (solo con la scheda in primo piano). */
export const AUTO_REFRESH_MS = 30_000;

/** Tornando sulla scheda si rilegge subito, se l'ultima lettura ha più di questi millisecondi. */
export const REFRESH_ON_RETURN_MS = 10_000;

/**
 * Le letture di una pagina che si possono rifare insieme. Ogni `useQuery` dentro lo stesso ambito si iscrive con la
 * sua funzione di rilettura; `refreshAll` le lancia tutte e aspetta che finiscano (anche se qualcuna fallisce).
 */
export class RefreshBus {
  private readonly readers = new Set<() => Promise<void>>();

  add(reader: () => Promise<void>): () => void {
    this.readers.add(reader);
    return () => void this.readers.delete(reader);
  }

  get size(): number {
    return this.readers.size;
  }

  /** Rilegge tutto. Restituisce quante letture sono fallite (0 = tutto aggiornato). */
  async refreshAll(): Promise<number> {
    const results = await Promise.allSettled([...this.readers].map((r) => r()));
    return results.filter((r) => r.status === 'rejected').length;
  }
}

/** Va riletta da sola adesso? Solo con la scheda in vista, senza una lettura in corso, a intervallo passato. */
export function shouldAutoRefresh(input: {
  visible: boolean;
  busy: boolean;
  lastAtMs: number | null;
  nowMs: number;
  everyMs?: number;
}): boolean {
  if (!input.visible || input.busy) return false;
  if (input.lastAtMs == null) return true;
  return input.nowMs - input.lastAtMs >= (input.everyMs ?? AUTO_REFRESH_MS);
}

const two = (n: number) => String(n).padStart(2, '0');

/** "Aggiornata adesso", "Aggiornata 25 s fa", "Aggiornata 3 min fa", oltre l'ora "Aggiornata alle 15:42". */
export function refreshedText(lastAtMs: number | null, nowMs: number): string {
  if (lastAtMs == null) return 'Si aggiorna da sola ogni 30 secondi';
  const s = Math.max(0, Math.round((nowMs - lastAtMs) / 1000));
  if (s < 5) return 'Aggiornata adesso';
  if (s < 60) return `Aggiornata ${s} s fa`;
  const m = Math.floor(s / 60);
  if (m < 60) return `Aggiornata ${m} min fa`;
  const d = new Date(lastAtMs);
  return `Aggiornata alle ${two(d.getHours())}:${two(d.getMinutes())}`;
}

export const REFRESH_FAILED_TEXT =
  'Non sono riuscito a rileggere tutto: controlla la connessione. Riprovo da solo tra poco.';
