import { assertNotServiceRoleKey, type SupabaseClientLike } from '@hq/db/supabase';
import { createServerClient, parseCookieHeader, serializeCookieHeader } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import type { ProdConfig } from './config.ts';

/**
 * Sessione di Supabase Auth sul server (docs/PRODUZIONE.md §2, decisione 217): la sessione sta in cookie httpOnly
 * (quelli di `@supabase/ssr`, a pezzi), il browser non ha nessun client di autenticazione. Il rinnovo del token lo fa
 * la route che lo legge (`getClaims()` lo rinfresca) e riscrive i cookie sulla sua risposta: non serve un middleware.
 */

interface AuthError {
  message: string;
  status?: number;
  code?: string;
}

/** Sottoinsieme del client di Auth usato qui (si sostituisce nei test con un finto: niente rete). */
export interface AuthClientLike {
  auth: {
    getClaims(): Promise<{ data: { claims: Record<string, unknown> } | null; error: AuthError | null }>;
    getSession(): Promise<{
      data: { session: { access_token: string; expires_at?: number } | null };
      error?: AuthError | null;
    }>;
    signInWithOtp(args: {
      email: string;
      options: { emailRedirectTo: string; shouldCreateUser: boolean };
    }): Promise<{ error: AuthError | null }>;
    verifyOtp(args: {
      type: 'email' | 'magiclink';
      token_hash: string;
    }): Promise<{ error: AuthError | null }>;
    signInWithOAuth(args: {
      provider: 'google';
      options: { redirectTo: string; skipBrowserRedirect: true };
    }): Promise<{ data: { url: string | null } | null; error: AuthError | null }>;
    exchangeCodeForSession(code: string): Promise<{ error: AuthError | null }>;
    signOut(args?: { scope: 'local' }): Promise<{ error: AuthError | null }>;
  };
}

export interface CookieJar {
  getAll(): { name: string; value: string }[];
  setAll(
    cookies: { name: string; value: string; options: Record<string, unknown> }[],
    headers: Record<string, string>,
  ): void;
}

/** Dipendenze esterne del server di produzione: i test le sostituiscono con finti (nessuna rete, nessun progetto vero). */
export interface ProdDeps {
  authClient(config: ProdConfig, jar: CookieJar): AuthClientLike;
  /** Client PostgREST con il JWT della persona (chiave pubblica + `Authorization`): valgono le RLS. */
  dataClient(config: ProdConfig, accessToken: string | null): SupabaseClientLike;
  fetch: typeof fetch;
}

export const defaultDeps: ProdDeps = {
  authClient(config, jar) {
    return createServerClient(config.url, config.anonKey, {
      cookies: {
        getAll: () => jar.getAll(),
        setAll: (cookies, headers) => jar.setAll(cookies, headers),
      },
      auth: { flowType: 'pkce', detectSessionInUrl: false },
    }) as unknown as AuthClientLike;
  },
  dataClient(config, accessToken) {
    assertNotServiceRoleKey(config.anonKey);
    return createClient(config.url, config.anonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {} },
    }) as unknown as SupabaseClientLike;
  },
  fetch: (input, init) => fetch(input, init),
};

/** Chi è la persona, secondo il token di accesso della sessione (firma verificata con le chiavi JWKS del progetto). */
export interface Identity {
  userId: string;
  email: string;
  name: string | null;
  accessToken: string;
  /** Scadenza del token di accesso, in millisecondi. */
  expiresAt: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** La sessione di UNA richiesta: client di Auth con i cookie della richiesta e i cookie da scrivere sulla risposta. */
export class RequestAuth {
  readonly client: AuthClientLike;
  private readonly setCookies: string[] = [];
  private readonly extraHeaders: Record<string, string> = {};
  private readonly requestCookies: { name: string; value: string }[];
  private readonly secure: boolean;
  private cached: Promise<Identity | null> | null = null;

  readonly config: ProdConfig;

  constructor(req: Request, config: ProdConfig, deps: ProdDeps) {
    this.config = config;
    this.requestCookies = parseCookieHeader(req.headers.get('cookie') ?? '').map((c) => ({
      name: c.name,
      value: c.value ?? '',
    }));
    this.secure = (config.appUrl ?? new URL(req.url).origin).startsWith('https:');
    this.client = deps.authClient(config, {
      getAll: () => this.requestCookies,
      setAll: (cookies, headers) => {
        for (const c of cookies) this.write(c.name, c.value, c.options);
        Object.assign(this.extraHeaders, headers);
      },
    });
  }

  /** Cookie di sessione sempre `HttpOnly; Secure; SameSite=Lax; Path=/`: il browser non li legge mai da JavaScript. */
  private write(name: string, value: string, options: Record<string, unknown>): void {
    const maxAge = typeof options.maxAge === 'number' ? options.maxAge : undefined;
    this.setCookies.push(
      serializeCookieHeader(name, value, {
        ...(maxAge !== undefined ? { maxAge } : {}),
        ...(options.expires instanceof Date ? { expires: options.expires } : {}),
        httpOnly: true,
        secure: this.secure,
        sameSite: 'lax',
        path: '/',
      }),
    );
  }

  /** Identità verificata, o null (nessuna sessione, scaduta e non rinnovabile, token non di una persona). */
  identity(): Promise<Identity | null> {
    this.cached ??= this.resolve();
    return this.cached;
  }

  private async resolve(): Promise<Identity | null> {
    try {
      const { data, error } = await this.client.auth.getClaims();
      if (error || !data) return null;
      const c = data.claims;
      const sub = text(c.sub);
      const email = text(c.email);
      // solo un token di una persona (`authenticated`): mai la chiave anonima né una service role infilata nel cookie
      if (c.role !== 'authenticated' || !sub || !UUID.test(sub) || !email) return null;
      const { data: s } = await this.client.auth.getSession();
      const accessToken = s.session?.access_token;
      if (!accessToken) return null;
      const meta = (c.user_metadata ?? {}) as Record<string, unknown>;
      return {
        userId: sub,
        email,
        name: text(meta.full_name) ?? text(meta.name),
        accessToken,
        expiresAt: typeof c.exp === 'number' ? c.exp * 1000 : Date.now(),
      };
    } catch {
      return null;
    }
  }

  /** Cancella ogni cookie di sessione presente nella richiesta (uscita). */
  clearAll(): void {
    for (const c of this.requestCookies)
      if (c.name.startsWith('sb-')) {
        this.setCookies.push(
          serializeCookieHeader(c.name, '', {
            maxAge: 0,
            httpOnly: true,
            secure: this.secure,
            sameSite: 'lax',
            path: '/',
          }),
        );
      }
  }

  /** Aggiunge alla risposta i cookie scritti (rinnovo, accesso, uscita) e le intestazioni anti-cache di Supabase. */
  seal(res: Response): Response {
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(this.extraHeaders)) headers.set(k, v);
    if (this.setCookies.length > 0) headers.set('cache-control', 'private, no-store');
    for (const c of this.setCookies) headers.append('set-cookie', c);
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  }
}
