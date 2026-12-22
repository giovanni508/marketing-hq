/**
 * Strato minimo di accesso alle tabelle, con due implementazioni: SQL su PGlite e supabase-js (PostgREST).
 * I repository del DataStore sono scritti una volta sola sopra questa interfaccia, così PGlite (test e
 * modalità simulata) esercita davvero la stessa logica che gira contro Supabase.
 */
export type Row = Record<string, unknown>;

export type FilterOp = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'is_null' | 'not_null' | 'prefix';

export interface Filter {
  column: string;
  op: FilterOp;
  value?: unknown;
}

export const f = {
  eq: (column: string, value: unknown): Filter => ({ column, op: 'eq', value }),
  neq: (column: string, value: unknown): Filter => ({ column, op: 'neq', value }),
  gt: (column: string, value: unknown): Filter => ({ column, op: 'gt', value }),
  gte: (column: string, value: unknown): Filter => ({ column, op: 'gte', value }),
  lt: (column: string, value: unknown): Filter => ({ column, op: 'lt', value }),
  lte: (column: string, value: unknown): Filter => ({ column, op: 'lte', value }),
  in: (column: string, value: readonly unknown[]): Filter => ({ column, op: 'in', value }),
  isNull: (column: string): Filter => ({ column, op: 'is_null' }),
  notNull: (column: string): Filter => ({ column, op: 'not_null' }),
  prefix: (column: string, value: string): Filter => ({ column, op: 'prefix', value }),
};

export interface SelectOptions {
  /** Solo queste colonne (senza: tutte). Serve quando la riga porta un contenuto grande che non si guarda. */
  columns?: string[];
  where?: Filter[];
  order?: Array<{ column: string; desc?: boolean }>;
  limit?: number;
}

export interface WriteOptions {
  /** Colonne del vincolo di unicità: con `ignoreDuplicates` salta i doppioni, altrimenti aggiorna (upsert). */
  onConflict?: string[];
  ignoreDuplicates?: boolean;
}

export type RpcShape = 'rows' | 'row' | 'scalar';

export interface RpcOptions {
  /** Cast SQL per gli argomenti che non si deducono (es. array di enum). Solo per il gateway SQL. */
  casts?: Record<string, string>;
  /** Argomenti jsonb: il gateway SQL li serializza in JSON (supabase-js lo fa da sé). */
  json?: string[];
}

export interface Gateway {
  /** Id della persona con cui si opera (null = service role, solo lato server). */
  currentUserId(): Promise<string | null>;
  select(table: string, options?: SelectOptions): Promise<Row[]>;
  insert(table: string, rows: Row | Row[], options?: WriteOptions): Promise<Row[]>;
  update(table: string, where: Filter[], patch: Row): Promise<Row[]>;
  delete(table: string, where: Filter[]): Promise<number>;
  rpc(fn: string, args: Row, shape: RpcShape, options?: RpcOptions): Promise<unknown>;
}

/** Errore del DataStore (permessi, vincoli, righe mancanti). `code` è lo SQLSTATE quando c'è. */
export class HqStoreError extends Error {
  readonly code: string | null;
  constructor(message: string, code: string | null = null) {
    super(message);
    this.name = 'HqStoreError';
    this.code = code;
  }
}
