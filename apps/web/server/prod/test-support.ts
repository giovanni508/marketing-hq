import type { Filter, Gateway, PostgrestBuilderLike, Row, SupabaseClientLike } from '@hq/db/supabase';
import type { ProdConfig } from './config.ts';
import type { AuthClientLike, CookieJar, ProdDeps } from './session.ts';
import type { PgliteDb } from './test-types.ts';

/**
 * Finti per provare il server di produzione senza rete e senza un progetto Supabase vero: Auth (cookie, link via email,
 * PKCE, rinnovo), PostgREST (sopra il PGlite con le migrazioni vere, quindi con le RLS) e Realtime. Solo per i test.
 */

export const FAKE_URL = 'https://fake-ref.supabase.co';
/** Una chiave "publishable" finta: non è un JWT, quindi non è una service role. */
export const FAKE_ANON = 'sb_publishable_fake_0123456789';
export const APP_URL = 'https://hq.example.app';
export const COOKIE_NAME = 'sb-fake-ref-auth-token';

export const jwt = (claims: Record<string, unknown>): string =>
  `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;

interface FakeUser {
  id: string;
  email: string;
  name?: string;
}
interface Tokens {
  access: string;
  refresh: string;
  userId: string;
  role: string;
  /** Scadenza in secondi (epoca). */
  exp: number;
}

/** Supabase Auth finto: sessioni nei cookie, rinnovo con il token di rinnovo, link via email, PKCE. */
export class FakeAuth {
  readonly users = new Map<string, FakeUser>();
  private readonly byAccess = new Map<string, Tokens>();
  private readonly byRefresh = new Map<string, Tokens>();
  private seq = 0;
  /** `token_hash` validi → persona (e scaduti). */
  readonly otp = new Map<string, { userId: string; expired?: boolean }>();
  /** `code` di Google validi → persona. */
  readonly oauthCodes = new Map<string, string>();
  readonly sentLinks: { email: string; emailRedirectTo: string }[] = [];
  rateLimited = false;
  now = (): number => Math.floor(Date.now() / 1000);

  addUser(u: FakeUser): void {
    this.users.set(u.id, u);
  }

  /** Apre una sessione: restituisce il valore del cookie. */
  login(userId: string, opts: { ttl?: number; role?: string } = {}): string {
    const t: Tokens = {
      access: `access-${++this.seq}-${userId}`,
      refresh: `refresh-${this.seq}-${userId}`,
      userId,
      role: opts.role ?? 'authenticated',
      exp: this.now() + (opts.ttl ?? 3600),
    };
    this.byAccess.set(t.access, t);
    this.byRefresh.set(t.refresh, t);
    return JSON.stringify({ access_token: t.access, refresh_token: t.refresh });
  }

  userOfAccess(token: string | null): string | null {
    const t = token ? this.byAccess.get(token) : undefined;
    return t && t.exp > this.now() && t.role === 'authenticated' ? t.userId : null;
  }

  client(_config: ProdConfig, jar: CookieJar): AuthClientLike {
    const read = (name = COOKIE_NAME): { access_token?: string; refresh_token?: string } | null => {
      const raw = jar.getAll().find((c) => c.name === name)?.value;
      if (!raw) return null;
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    };
    const write = (value: string, maxAge = 3600 * 24 * 365) =>
      jar.setAll([{ name: COOKIE_NAME, value, options: { maxAge } }], { 'cache-control': 'no-cache' });
    let cache: Tokens | null | undefined;
    const current = (): Tokens | null => {
      cache ??= resolveTokens();
      return cache;
    };
    const resolveTokens = (): Tokens | null => {
      const c = read();
      if (!c?.access_token) return null;
      let t = this.byAccess.get(c.access_token) ?? null;
      if (!t) return null;
      if (t.exp <= this.now()) {
        const r = c.refresh_token ? this.byRefresh.get(c.refresh_token) : undefined;
        if (!r) return null;
        // rinnovo: nuova coppia di token riscritta nel cookie della risposta
        write(this.login(r.userId));
        t = [...this.byAccess.values()].at(-1) ?? null;
      }
      return t;
    };
    const err = (message: string, extra: object = {}) => ({ message, ...extra });
    return {
      auth: {
        getClaims: async () => {
          const t = current();
          if (!t) return { data: null, error: err('no session') };
          const u = this.users.get(t.userId);
          return {
            data: {
              claims: {
                sub: t.userId,
                role: t.role,
                email: u?.email,
                exp: t.exp,
                user_metadata: u?.name ? { full_name: u.name } : {},
              },
            },
            error: null,
          };
        },
        getSession: async () => {
          const t = current();
          return { data: { session: t ? { access_token: t.access, expires_at: t.exp } : null } };
        },
        signInWithOtp: async ({ email, options }) => {
          if (this.rateLimited)
            return {
              error: err('email rate limit exceeded', { status: 429, code: 'over_email_send_rate_limit' }),
            };
          this.sentLinks.push({ email, emailRedirectTo: options.emailRedirectTo });
          return { error: null };
        },
        verifyOtp: async ({ token_hash }) => {
          const o = this.otp.get(token_hash);
          if (!o) return { error: err('Token has expired or is invalid', { code: 'otp_expired' }) };
          if (o.expired)
            return { error: err('Email link is invalid or has expired', { code: 'otp_expired' }) };
          this.otp.delete(token_hash);
          write(this.login(o.userId));
          return { error: null };
        },
        signInWithOAuth: async ({ options }) => {
          jar.setAll(
            [{ name: `${COOKIE_NAME}-code-verifier`, value: 'verifier', options: { maxAge: 600 } }],
            {},
          );
          return {
            data: {
              url: `https://accounts.google.example/o/oauth2?redirect_uri=${encodeURIComponent(options.redirectTo)}`,
            },
            error: null,
          };
        },
        exchangeCodeForSession: async (code) => {
          const uid = this.oauthCodes.get(code);
          const verifier = jar.getAll().some((c) => c.name === `${COOKIE_NAME}-code-verifier`);
          if (!uid || !verifier) return { error: err('invalid flow state') };
          this.oauthCodes.delete(code);
          write(this.login(uid));
          return { error: null };
        },
        signOut: async () => {
          jar.setAll([{ name: COOKIE_NAME, value: '', options: { maxAge: 0 } }], {});
          return { error: null };
        },
      },
    };
  }
}

// ---------------------------------------------------------------------------------------------------------------
// PostgREST finto sopra un Gateway (PGlite come la persona: RLS vere)
// ---------------------------------------------------------------------------------------------------------------

interface Op {
  kind: 'select' | 'insert' | 'upsert' | 'update' | 'delete';
  values?: unknown;
  upsert?: { onConflict?: string; ignoreDuplicates?: boolean };
}

/** Client PostgREST finto: traduce le catene di supabase-js nelle chiamate del gateway. `meta` descrive le funzioni. */
export function fakePostgrest(
  gateway: Gateway,
  db: PgliteDb,
  record?: (what: string) => void,
): SupabaseClientLike {
  const run = async (
    table: string,
    op: Op,
    where: Filter[],
    order: { column: string; desc?: boolean }[],
    limit?: number,
    columns?: string[],
  ) => {
    record?.(`${op.kind}:${table}`);
    switch (op.kind) {
      case 'select':
        return gateway.select(table, {
          where,
          order,
          ...(limit != null ? { limit } : {}),
          ...(columns ? { columns } : {}),
        });
      case 'insert':
        return gateway.insert(table, op.values as Row | Row[]);
      case 'upsert':
        return gateway.insert(table, op.values as Row | Row[], {
          ...(op.upsert?.onConflict ? { onConflict: op.upsert.onConflict.split(',') } : {}),
          ...(op.upsert?.ignoreDuplicates ? { ignoreDuplicates: true } : {}),
        });
      case 'update':
        return gateway.update(table, where, op.values as Row);
      case 'delete': {
        const n = await gateway.delete(table, where);
        return Array.from({ length: n }, () => ({}));
      }
    }
  };
  const failure = (e: unknown) => {
    const err = e as { message?: string; code?: string | null };
    return {
      data: null,
      error: { message: err.message ?? String(e), ...(err.code ? { code: err.code } : {}) },
    };
  };
  const builder = (exec: (b: BuilderState) => Promise<unknown>): PostgrestBuilderLike => {
    const st: BuilderState = { op: { kind: 'select' }, where: [], order: [] };
    const b: Record<string, unknown> = {};
    const setOp = (op: Op) => {
      st.op = op;
      return b;
    };
    const add = (f: Filter) => {
      st.where.push(f);
      return b;
    };
    Object.assign(b, {
      select: (columns?: string) => {
        if (columns && columns !== '*') st.columns = columns.split(',');
        return b;
      },
      insert: (v: unknown) => setOp({ kind: 'insert', values: v }),
      upsert: (v: unknown, o?: Op['upsert']) =>
        setOp({ kind: 'upsert', values: v, ...(o ? { upsert: o } : {}) }),
      update: (v: unknown) => setOp({ kind: 'update', values: v }),
      delete: () => setOp({ kind: 'delete' }),
      eq: (column: string, value: unknown) => add({ column, op: 'eq', value }),
      neq: (column: string, value: unknown) => add({ column, op: 'neq', value }),
      gt: (column: string, value: unknown) => add({ column, op: 'gt', value }),
      gte: (column: string, value: unknown) => add({ column, op: 'gte', value }),
      lt: (column: string, value: unknown) => add({ column, op: 'lt', value }),
      lte: (column: string, value: unknown) => add({ column, op: 'lte', value }),
      in: (column: string, value: readonly unknown[]) => add({ column, op: 'in', value }),
      is: (column: string) => add({ column, op: 'is_null' }),
      not: (column: string) => add({ column, op: 'not_null' }),
      like: (column: string, pattern: string) =>
        add({ column, op: 'prefix', value: pattern.replace(/%$/, '').replace(/\\([\\%_])/g, '$1') }),
      order: (column: string, o?: { ascending?: boolean }) => {
        st.order.push({ column, desc: o?.ascending === false });
        return b;
      },
      limit: (n: number) => {
        st.limit = n;
        return b;
      },
    });
    // thenable come i builder di supabase-js (`await client.from(...)...`)
    Reflect.set(b, 'then', (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
      exec(st)
        .then((data) => ({ data, error: null }), failure)
        .then(resolve, reject),
    );
    return b as unknown as PostgrestBuilderLike;
  };
  return {
    from: (table) => builder((st) => run(table, st.op, st.where, st.order, st.limit, st.columns)),
    rpc: (fn, args = {}) =>
      builder(async () => {
        record?.(`rpc:${fn}`);
        const meta = (
          await db.pg.query<{
            retset: boolean;
            rettype: string;
            argnames: string[] | null;
            argtypes: string[];
          }>(
            `select p.proretset as retset, p.prorettype::regtype::text as rettype, p.proargnames as argnames,
                    coalesce((select array_agg(t::regtype::text order by o) from unnest(p.proargtypes) with ordinality as x(t, o)), '{}') as argtypes
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1`,
            [fn],
          )
        ).rows[0];
        if (!meta) throw Object.assign(new Error(`funzione ${fn} inesistente`), { code: 'PGRST202' });
        const json: string[] = [];
        const casts: Record<string, string> = {};
        (meta.argnames ?? []).slice(0, meta.argtypes.length).forEach((name, i) => {
          const type = meta.argtypes[i] as string;
          if (type === 'jsonb' || type === 'json') json.push(name);
          else if (type.endsWith('[]')) casts[name] = type;
        });
        const rows = (await gateway.rpc(fn, args, 'rows', { json, casts })) as Row[];
        if (meta.retset) return rows;
        if (
          ['boolean', 'integer', 'bigint', 'text', 'uuid', 'void', 'jsonb', 'numeric'].includes(meta.rettype)
        )
          return rows[0] ? Object.values(rows[0])[0] : null;
        return rows[0] ?? null;
      }),
    auth: { getSession: async () => ({ data: { session: null } }) } as never,
  };
}

interface BuilderState {
  op: Op;
  where: Filter[];
  order: { column: string; desc?: boolean }[];
  limit?: number;
  columns?: string[];
}

/** `ProdDeps` finte: Auth finto, PostgREST sopra PGlite come la persona del token, `fetch` che registra le chiamate. */
export function fakeDeps(opts: {
  auth: FakeAuth;
  db: PgliteDb;
  gatewayFor: (userId: string) => Gateway;
  fetchCalls?: { url: string; init?: RequestInit }[];
  dataClients?: { key: string; token: string | null }[];
}): ProdDeps {
  return {
    authClient: (config, jar) => opts.auth.client(config, jar),
    dataClient: (config, token) => {
      opts.dataClients?.push({ key: config.anonKey, token });
      const uid = opts.auth.userOfAccess(token);
      // senza token valido: chiave anonima, nessun privilegio (mai il ruolo di servizio)
      if (!uid) return denyAll();
      return fakePostgrest(opts.gatewayFor(uid), opts.db);
    },
    fetch: async (input, init) => {
      opts.fetchCalls?.push({ url: String(input), ...(init ? { init } : {}) });
      return new Response('{}', { status: 200 });
    },
  };
}

function denyAll(): SupabaseClientLike {
  const fail = () => {
    const b: Record<string, unknown> = {};
    for (const m of [
      'select',
      'insert',
      'upsert',
      'update',
      'delete',
      'eq',
      'neq',
      'gt',
      'gte',
      'lt',
      'lte',
      'in',
      'is',
      'not',
      'like',
      'order',
      'limit',
    ])
      b[m] = () => b;
    Reflect.set(b, 'then', (resolve: (v: unknown) => unknown) =>
      Promise.resolve({ data: null, error: { message: 'permission denied for table', code: '42501' } }).then(
        resolve,
      ),
    );
    return b as unknown as PostgrestBuilderLike;
  };
  return { from: fail, rpc: fail, auth: { getSession: async () => ({ data: { session: null } }) } as never };
}
