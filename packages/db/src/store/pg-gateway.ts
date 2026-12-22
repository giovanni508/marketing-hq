import type { Tx } from '../testing/index.ts';
import {
  type Filter,
  type Gateway,
  HqStoreError,
  type Row,
  type RpcOptions,
  type RpcShape,
  type SelectOptions,
  type WriteOptions,
} from './gateway.ts';

/** Esegue blocchi SQL come una persona (RLS attive) o come service role. */
export interface PgRunner {
  asUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T>;
  asService<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}

/** Colonne jsonb: i valori JavaScript (anche stringhe e numeri) si serializzano sempre in JSON. */
const JSONB_COLUMNS = new Set([
  'price_list',
  'competitors',
  'offers',
  'payload',
  'original_payload',
  'execution_result',
  'drive_links',
  'input',
  'model_usage',
  'data',
  'evidence',
  'proposed_by',
  'kpi',
  'options',
  'result',
  'items',
  'assets',
  'drive_link',
  'folder_template',
  'expected_agency_accounts',
  'manifest',
  'steps',
  'state',
  'mentions',
  'proposals',
  'intent',
  // contratti 1.8
  'sources',
  'skills',
  'plugins',
  'mcp_servers',
]);

const ident = (name: string): string => {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new HqStoreError(`identificatore SQL non valido: ${name}`);
  return `"${name}"`;
};

function serialize(column: string, value: unknown): unknown {
  if (value === undefined) return null;
  if (JSONB_COLUMNS.has(column) && value !== null) return JSON.stringify(value);
  return value;
}

function buildWhere(where: Filter[] | undefined, params: unknown[]): string {
  if (!where || where.length === 0) return '';
  const parts = where.map((flt) => {
    const col = ident(flt.column);
    switch (flt.op) {
      case 'is_null':
        return `${col} is null`;
      case 'not_null':
        return `${col} is not null`;
      case 'in': {
        params.push(flt.value);
        // Confronto come testo: gli array di enum non si serializzano come parametri.
        return `${col}::text = any($${params.length}::text[])`;
      }
      case 'prefix': {
        params.push(`${String(flt.value).replace(/[\\%_]/g, '\\$&')}%`);
        return `${col} like $${params.length}`;
      }
      default: {
        params.push(flt.value);
        const sym = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }[flt.op];
        return `${col} ${sym} $${params.length}`;
      }
    }
  });
  return ` where ${parts.join(' and ')}`;
}

/** SQL con le RLS: ogni operazione gira in una transazione con ruolo `authenticated` e claim della persona. */
export class PgGateway implements Gateway {
  private readonly runner: PgRunner;
  private readonly userId: string | null;

  constructor(runner: PgRunner, userId: string | null) {
    this.runner = runner;
    this.userId = userId;
  }

  async currentUserId(): Promise<string | null> {
    return this.userId;
  }

  private async run<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    try {
      return this.userId ? await this.runner.asUser(this.userId, fn) : await this.runner.asService(fn);
    } catch (e) {
      if (e instanceof HqStoreError) throw e;
      const err = e as Error & { code?: string };
      throw new HqStoreError(err.message, err.code ?? null);
    }
  }

  async select(table: string, options: SelectOptions = {}): Promise<Row[]> {
    const params: unknown[] = [];
    const columns = options.columns?.length ? options.columns.map(ident).join(', ') : '*';
    let sql = `select ${columns} from public.${ident(table)}${buildWhere(options.where, params)}`;
    if (options.order?.length)
      sql += ` order by ${options.order.map((o) => `${ident(o.column)}${o.desc ? ' desc' : ''}`).join(', ')}`;
    if (options.limit != null) sql += ` limit ${Math.max(0, Math.floor(options.limit))}`;
    return this.run(async (tx) => (await tx.query<Row>(sql, params)).rows);
  }

  async insert(table: string, rows: Row | Row[], options: WriteOptions = {}): Promise<Row[]> {
    const list = Array.isArray(rows) ? rows : [rows];
    if (list.length === 0) return [];
    const columns = [...new Set(list.flatMap((r) => Object.keys(r).filter((k) => r[k] !== undefined)))];
    const params: unknown[] = [];
    const values = list
      .map((r) => {
        const placeholders = columns.map((c) => {
          params.push(serialize(c, r[c]));
          return `$${params.length}`;
        });
        return `(${placeholders.join(', ')})`;
      })
      .join(', ');
    let sql = `insert into public.${ident(table)} (${columns.map(ident).join(', ')}) values ${values}`;
    if (options.onConflict) {
      const target = options.onConflict.map(ident).join(', ');
      if (options.ignoreDuplicates) sql += ` on conflict (${target}) do nothing`;
      else {
        const updates = columns.filter((c) => !options.onConflict?.includes(c));
        sql +=
          updates.length === 0
            ? ` on conflict (${target}) do nothing`
            : ` on conflict (${target}) do update set ${updates.map((c) => `${ident(c)} = excluded.${ident(c)}`).join(', ')}`;
      }
    }
    sql += ' returning *';
    return this.run(async (tx) => (await tx.query<Row>(sql, params)).rows);
  }

  async update(table: string, where: Filter[], patch: Row): Promise<Row[]> {
    const keys = Object.keys(patch).filter((k) => patch[k] !== undefined);
    if (keys.length === 0) return this.select(table, { where });
    const params: unknown[] = [];
    const sets = keys.map((k) => {
      params.push(serialize(k, patch[k]));
      return `${ident(k)} = $${params.length}`;
    });
    const sql = `update public.${ident(table)} set ${sets.join(', ')}${buildWhere(where, params)} returning *`;
    return this.run(async (tx) => (await tx.query<Row>(sql, params)).rows);
  }

  async delete(table: string, where: Filter[]): Promise<number> {
    const params: unknown[] = [];
    const sql = `delete from public.${ident(table)}${buildWhere(where, params)}`;
    return this.run(async (tx) => (await tx.query(sql, params)).affectedRows ?? 0);
  }

  async rpc(fn: string, args: Row, shape: RpcShape, options: RpcOptions = {}): Promise<unknown> {
    const params: unknown[] = [];
    const named = Object.entries(args).map(([k, v]) => {
      params.push(v === undefined || v === null ? null : options.json?.includes(k) ? JSON.stringify(v) : v);
      const cast = options.casts?.[k];
      return `${ident(k)} => $${params.length}${cast ? `::${cast}` : ''}`;
    });
    // search_memory restituisce una colonna composita: la si "apre" per avere righe piatte.
    const call = `public.${ident(fn)}(${named.join(', ')})`;
    const sql =
      fn === 'search_memory' ? `select (t.entry).*, t.rank from ${call} t` : `select * from ${call}`;
    const rows = await this.run(async (tx) => (await tx.query<Row>(sql, params)).rows);
    if (shape === 'rows') return rows;
    if (shape === 'row') return rows[0] ?? null;
    const first = rows[0];
    return first ? Object.values(first)[0] : null;
  }
}
