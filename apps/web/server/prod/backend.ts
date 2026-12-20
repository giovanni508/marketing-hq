import { DEFAULT_PUSH_PREFERENCES } from '@hq/core';
import { DataError } from '../../src/data/types.ts';
import { errorResponse, foreignOrigin, foreignRequest, json } from '../http.ts';
import { BackendService } from '../service.ts';
import { type ProdConfig, prodConfigFromEnv } from './config.ts';
import { defaultDeps, type Identity, type ProdDeps, RequestAuth } from './session.ts';
import { SupabaseServiceRuntime } from './supabase-runtime.ts';

/**
 * Server di produzione (`HQ_MODE=supabase`, docs/PRODUZIONE.md §1-2): le route di Next lo importano STATICAMENTE.
 * Ogni richiesta agisce COME LA PERSONA: il JWT di Supabase Auth viene dal cookie httpOnly, la chiave è quella pubblica,
 * valgono le RLS. Non importa mai PGlite, `runtime.ts`, il Claude finto, il Drive su disco né il telefono simulato
 * (lo verifica `prod/imports.test.ts`). Il cookie `hq_uid` della demo qui non esiste.
 */

type Env = Record<string, string | undefined>;
export interface ProdContext {
  deps?: ProdDeps;
  env?: Env;
}

const NOT_SIGNED = 'Accedi per continuare.';

/** Messaggi in chiaro per `/login?errore=<codice>` (la pagina di accesso li traduce). */
export const LOGIN_ERRORS = ['link_scaduto', 'link_non_valido', 'accesso_negato', 'configurazione'] as const;

function setup(
  req: Request,
  ctx: ProdContext,
): { auth: RequestAuth; config: ProdConfig; deps: ProdDeps } | Response {
  const parsed = prodConfigFromEnv(ctx.env ?? process.env);
  if (!parsed.ok) {
    console.error('[hq] configurazione di produzione:', parsed.message);
    return json({ error: { code: 'offline', message: parsed.message } }, { status: 503 });
  }
  const deps = ctx.deps ?? defaultDeps;
  return { auth: new RequestAuth(req, parsed.config, deps), config: parsed.config, deps };
}

const baseOf = (req: Request, config: ProdConfig): string => config.appUrl ?? new URL(req.url).origin;

function redirect(auth: RequestAuth, to: string, status = 303): Response {
  return auth.seal(new Response(null, { status, headers: { location: to, 'cache-control': 'no-store' } }));
}

const loginError = (code: (typeof LOGIN_ERRORS)[number]): string => `/login?errore=${code}`;

/** Servizio COME la persona (o senza sessione: ogni metodo tranne `getSession` rifiuta). */
function serviceFor(config: ProdConfig, deps: ProdDeps, who: Identity | null): BackendService {
  const rt = new SupabaseServiceRuntime({
    config,
    client: deps.dataClient(config, who?.accessToken ?? null),
    accessToken: who?.accessToken ?? null,
    fetch: deps.fetch,
  });
  return new BackendService(rt, who?.userId ?? null, who ? { email: who.email, name: who.name } : null);
}

export async function handleRpc(req: Request, ctx: ProdContext = {}): Promise<Response> {
  const s = setup(req, ctx);
  if (s instanceof Response) return s;
  const { auth, config, deps } = s;
  const foreign = foreignRequest(req);
  if (foreign) return json({ error: { code: 'forbidden', message: foreign } }, { status: 403 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: { code: 'invalid', message: 'richiesta non valida' } }, { status: 400 });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body))
    return json({ error: { code: 'invalid', message: 'richiesta non valida' } }, { status: 400 });
  const { method: rawMethod, args: rawArgs } = body as { method?: unknown; args?: unknown };
  const method = typeof rawMethod === 'string' ? rawMethod : '';
  try {
    if (method === 'signOut') return await signOut(auth);
    const who = await auth.identity();
    const svc = serviceFor(config, deps, who);
    const result = await svc.call(method, rawArgs === undefined ? [] : rawArgs);
    return auth.seal(json({ result: result ?? null }));
  } catch (e) {
    return auth.seal(errorResponse(e));
  }
}

async function signOut(auth: RequestAuth): Promise<Response> {
  try {
    await auth.client.auth.signOut({ scope: 'local' });
  } catch {
    /* i cookie si azzerano comunque */
  }
  auth.clearAll();
  return auth.seal(json({ result: null }));
}

/** `POST /api/hq/auth/signout` */
export async function handleAuthSignout(req: Request, ctx: ProdContext = {}): Promise<Response> {
  const s = setup(req, ctx);
  if (s instanceof Response) return s;
  const foreign = foreignOrigin(req);
  if (foreign) return json({ error: { code: 'forbidden', message: foreign } }, { status: 403 });
  return signOut(s.auth);
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** `POST /api/hq/auth/email` — il link via email (`token_hash`, funziona anche aprendolo su un altro dispositivo). */
export async function handleAuthEmail(req: Request, ctx: ProdContext = {}): Promise<Response> {
  const s = setup(req, ctx);
  if (s instanceof Response) return s;
  const { auth, config } = s;
  const foreign = foreignRequest(req);
  if (foreign) return json({ error: { code: 'forbidden', message: foreign } }, { status: 403 });
  let email = '';
  try {
    const b = (await req.json()) as { email?: unknown };
    email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
  } catch {
    /* corpo non valido: email vuota */
  }
  if (email.length > 254 || !EMAIL.test(email))
    return json(
      {
        error: {
          code: 'invalid',
          message: 'Inserisci un indirizzo email valido, ad esempio nome@agenzia.it.',
        },
      },
      { status: 400 },
    );
  const { error } = await auth.client.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: `${baseOf(req, config)}/auth/confirm`, shouldCreateUser: true },
  });
  if (error) {
    const limited = error.status === 429 || /rate.?limit/i.test(`${error.code ?? ''} ${error.message}`);
    return auth.seal(
      json(
        {
          error: {
            code: limited ? 'blocked' : 'offline',
            message: limited
              ? 'Troppi link richiesti: riprova tra qualche minuto, oppure entra con Google.'
              : 'Non sono riuscito a mandare il link: riprova tra poco, oppure entra con Google.',
          },
        },
        { status: limited ? 409 : 500 },
      ),
    );
  }
  // stessa risposta per qualunque indirizzo: non si rivela chi ha già un account
  return auth.seal(json({ result: { sent: true } }));
}

/** `GET /auth/confirm?token_hash=…&type=email` — verifica il link ricevuto via email, poi `/workspace`. */
export async function handleAuthConfirm(req: Request, ctx: ProdContext = {}): Promise<Response> {
  const s = setup(req, ctx);
  if (s instanceof Response) return redirectToLogin(req, 'configurazione');
  const { auth } = s;
  const q = new URL(req.url).searchParams;
  const tokenHash = q.get('token_hash');
  const type = q.get('type');
  if (!tokenHash || (type !== 'email' && type !== 'magiclink'))
    return redirect(auth, loginError('link_non_valido'));
  const { error } = await auth.client.auth.verifyOtp({ type, token_hash: tokenHash });
  if (error) {
    const expired = /expired|scadut/i.test(`${error.code ?? ''} ${error.message}`);
    return redirect(auth, loginError(expired ? 'link_scaduto' : 'link_non_valido'));
  }
  // la destinazione è sempre la scelta del workspace: nessun `next` dall'indirizzo (niente redirect aperti)
  return redirect(auth, '/workspace');
}

/** `GET /auth/google` — parte l'accesso con Google (PKCE: il verificatore sta in un cookie httpOnly). */
export async function handleAuthGoogle(req: Request, ctx: ProdContext = {}): Promise<Response> {
  const s = setup(req, ctx);
  if (s instanceof Response) return redirectToLogin(req, 'configurazione');
  const { auth, config } = s;
  const { data, error } = await auth.client.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: `${baseOf(req, config)}/auth/callback`, skipBrowserRedirect: true },
  });
  if (error || !data?.url) return redirect(auth, loginError('accesso_negato'));
  return redirect(auth, data.url, 302);
}

/** `GET /auth/callback?code=…` — chiude l'accesso con Google. */
export async function handleAuthCallback(req: Request, ctx: ProdContext = {}): Promise<Response> {
  const s = setup(req, ctx);
  if (s instanceof Response) return redirectToLogin(req, 'configurazione');
  const { auth } = s;
  const q = new URL(req.url).searchParams;
  const code = q.get('code');
  if (q.get('error') || !code) return redirect(auth, loginError('accesso_negato'));
  const { error } = await auth.client.auth.exchangeCodeForSession(code);
  if (error) return redirect(auth, loginError('accesso_negato'));
  return redirect(auth, '/workspace');
}

function redirectToLogin(req: Request, code: (typeof LOGIN_ERRORS)[number]): Response {
  return new Response(null, {
    status: 303,
    headers: { location: new URL(loginError(code), req.url).toString(), 'cache-control': 'no-store' },
  });
}

/** `GET /api/hq/realtime-token` — il token di accesso per Supabase Realtime (in memoria nel browser, mai in storage). */
export async function handleRealtimeToken(req: Request, ctx: ProdContext = {}): Promise<Response> {
  const s = setup(req, ctx);
  if (s instanceof Response) return s;
  const { auth } = s;
  const foreign = foreignOrigin(req);
  if (foreign) return json({ error: { code: 'forbidden', message: foreign } }, { status: 403 });
  const who = await auth.identity();
  if (!who) return auth.seal(json({ error: { code: 'forbidden', message: NOT_SIGNED } }, { status: 403 }));
  return auth.seal(
    json({ result: { accessToken: who.accessToken, expiresAt: new Date(who.expiresAt).toISOString() } }),
  );
}

/** Le notifiche push in produzione arrivano con le Edge Function (§11): per ora dicono "non attive", senza errori. */
export async function handlePush(req: Request, ctx: ProdContext = {}): Promise<Response> {
  const s = setup(req, ctx);
  if (s instanceof Response) return s;
  const { auth } = s;
  const foreign = foreignRequest(req);
  if (foreign) return json({ error: { code: 'forbidden', message: foreign } }, { status: 403 });
  if (!(await auth.identity()))
    return auth.seal(json({ error: { code: 'forbidden', message: NOT_SIGNED } }, { status: 403 }));
  let action: unknown = null;
  try {
    action = ((await req.json()) as { action?: unknown }).action;
  } catch {
    /* corpo non valido */
  }
  if (action === 'status')
    return auth.seal(
      json({
        result: {
          enabled: false,
          publicKey: null,
          preferences: DEFAULT_PUSH_PREFERENCES,
          devices: 0,
          thisDevice: false,
        },
      }),
    );
  return auth.seal(
    errorResponse(
      new DataError('blocked', 'Le notifiche push non sono ancora attive su questa installazione.'),
    ),
  );
}

/** Niente SSE in produzione (decisione 216): il tempo reale è Supabase Realtime. */
export async function handleEvents(): Promise<Response> {
  return json(
    { error: { code: 'not_found', message: 'In produzione il tempo reale passa da Supabase Realtime.' } },
    { status: 404 },
  );
}

export async function warmUp(): Promise<void> {}
