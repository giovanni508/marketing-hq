import type { PGlite } from '@electric-sql/pglite';

/** Il pezzo di PGlite che i finti usano per leggere i metadati delle funzioni (solo test). */
export interface PgliteDb {
  pg: PGlite;
}
