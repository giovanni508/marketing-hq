import {
  type Filter,
  type Gateway,
  HqStoreError,
  type Row,
  type RpcShape,
  type SelectOptions,
  type WriteOptions,
} from './gateway.ts';

interface PostgrestResult {
  data: unknown;
  error: { message: string; code?: string } | null;
}

/** Sottoinsieme del query builder di supabase-js usato qui (permette di simulare il client nei test). */
export interface PostgrestBuilderLike extends PromiseLike<PostgrestResult> {
  select(columns?: string): PostgrestBuilderLike;
  insert(values: unknown): PostgrestBuilderLike;
  upsert(
    values: unknown,
    options?: { onConflict?: string; ignoreDuplicates?: boolean },
  ): PostgrestBuilderLike;
  update(values: unknown): PostgrestBuilderLike;
  delete(): PostgrestBuilderLike;
  eq(column: string, value: unknown): PostgrestBuilderLike;
  neq(column: string, value: unknown): PostgrestBuilderLike;
  gt(column: string, value: unknown): PostgrestBuilderLike;
  gte(column: string, value: unknown): PostgrestBuilderLike;
  lt(column: string, value: unknown): PostgrestBuilderLike;
  lte(column: string, value: unknown): PostgrestBuilderLike;
  in(column: string, values: readonly unknown[]): PostgrestBuilderLike;
  is(column: string, value: null): PostgrestBuilderLike;
  not(column: string, operator: string, value: unknown): PostgrestBuilderLike;
  like(column: string, pattern: string): PostgrestBuilderLike;
  order(column: string, options?: { ascending?: boolean }): PostgrestBuilderLike;
  limit(count: number): PostgrestBuilderLike;
}

export interface SupabaseClientLike {
  from(table: string): PostgrestBuilderLike;
  rpc(fn: string, args?: Record<string, unknown>): PostgrestBuilderLike;
  auth: {
    getSession(): Promise<{ data: { session: { user: { id: string } } | null } }>;
  };
}

function applyFilters(q: PostgrestBuilderLike, where: Filter[] | undefined): PostgrestBuilderLike {
  let out = q;
  for (const flt of where ?? []) {
    switch (flt.op) {
      case 'eq':
        out = out.eq(flt.column, flt.value);
        break;
      case 'neq':
        out = out.neq(flt.column, flt.value);
        break;
      case 'gt':
        out = out.gt(flt.column, flt.value);
        break;
      case 'gte':
        out = out.gte(flt.column, flt.value);
        break;
      case 'lt':
        out = out.lt(flt.column, flt.value);
        break;
      case 'lte':
        out = out.lte(flt.column, flt.value);
        break;
      case 'in':
        out = out.in(flt.column, flt.value as unknown[]);
        break;
      case 'is_null':
        out = out.is(flt.column, null);
        break;
      case 'not_null':
        out = out.not(flt.column, 'is', null);
        break;
      case 'prefix':
        out = out.like(flt.column, `${String(flt.value).replace(/[\\%_]/g, '\\$&')}%`);
        break;
    }
  }
  return out;
}

async function unwrap(q: PromiseLike<PostgrestResult>): Promise<unknown> {
  const { data, error } = await q;
  if (error) throw new HqStoreError(error.message, error.code ?? null);
  return data;
}

const rowsOf = (data: unknown): Row[] => (Array.isArray(data) ? (data as Row[]) : data ? [data as Row] : []);

/**
 * Gateway su supabase-js. Il client va creato con la **chiave anon** e la sessione della persona,
 * così valgono le RLS. Non passare mai la chiave service role: vedi `createSupabaseClient`.
 */
export class SupabaseGateway implements Gateway {
  private readonly client: SupabaseClientLike;
  private readonly fixedUserId: string | undefined;

  constructor(client: SupabaseClientLike, userId?: string) {
    this.client = client;
    this.fixedUserId = userId;
  }

  async currentUserId(): Promise<string | null> {
    if (this.fixedUserId) return this.fixedUserId;
    const { data } = await this.client.auth.getSession();
    return data.session?.user.id ?? null;
  }

  async select(table: string, options: SelectOptions = {}): Promise<Row[]> {
    let q = applyFilters(this.client.from(table).select(options.columns?.join(',') || '*'), options.where);
    for (const o of options.order ?? []) q = q.order(o.column, { ascending: !o.desc });
    if (options.limit != null) q = q.limit(options.limit);
    return rowsOf(await unwrap(q));
  }

  async insert(table: string, rows: Row | Row[], options: WriteOptions = {}): Promise<Row[]> {
    const list = (Array.isArray(rows) ? rows : [rows]).map((r) =>
      Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined)),
    );
    if (list.length === 0) return [];
    const builder = this.client.from(table);
    const q = options.onConflict
      ? builder.upsert(list, {
          onConflict: options.onConflict.join(','),
          ignoreDuplicates: options.ignoreDuplicates,
        })
      : builder.insert(list);
    return rowsOf(await unwrap(q.select()));
  }

  async update(table: string, where: Filter[], patch: Row): Promise<Row[]> {
    const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
    const q = applyFilters(this.client.from(table).update(clean), where).select();
    return rowsOf(await unwrap(q));
  }

  async delete(table: string, where: Filter[]): Promise<number> {
    const q = applyFilters(this.client.from(table).delete(), where).select();
    return rowsOf(await unwrap(q)).length;
  }

  async rpc(fn: string, args: Row, shape: RpcShape): Promise<unknown> {
    const clean = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined));
    const data = await unwrap(this.client.rpc(fn, clean));
    if (shape === 'rows') {
      // search_memory restituisce {entry: {...}, rank}: si appiattisce come fa il gateway SQL.
      return rowsOf(data).map((r) =>
        r.entry && typeof r.entry === 'object' ? { ...(r.entry as Row), rank: r.rank } : r,
      );
    }
    if (shape === 'row') return Array.isArray(data) ? (data[0] ?? null) : (data ?? null);
    return data ?? null;
  }
}
