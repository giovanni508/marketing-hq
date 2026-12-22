import type { Crm } from './connettori-dati.mjs';

export const STRUMENTI: ReadonlyArray<{
  name: string;
  /** Lancia `Errore` (con `corpo`) come il server vero risponde con un errore. */
  fa(stato: Crm, input: Record<string, unknown>): unknown;
}>;
