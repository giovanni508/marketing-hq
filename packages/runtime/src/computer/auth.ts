import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SESSION_ACCOUNT, type SecretStore } from './secrets.ts';

/** Porta fissa del login del computer: va tra i Redirect URLs di Supabase (docs/PRODUZIONE.md §4.4). */
export const LOGIN_CALLBACK_PORT = 53682;

export interface AuthSession {
  access_token: string;
  refresh_token: string;
  user: { id: string; email?: string | null };
}

type AuthResult = Promise<{
  data: { session?: AuthSession | null; user?: { id: string } | null; url?: string | null };
  error: { message: string } | null;
}>;

/** Parte dell'API `auth` di supabase-js che serve al computer: così nei test c'è un Auth finto. */
export interface AuthClientLike {
  signInWithOtp(args: { email: string; options?: { shouldCreateUser?: boolean } }): AuthResult;
  verifyOtp(args: { email: string; token: string; type: 'email' }): AuthResult;
  signInWithOAuth(args: {
    provider: 'google';
    options: { redirectTo: string; skipBrowserRedirect: true; queryParams?: Record<string, string> };
  }): AuthResult;
  exchangeCodeForSession(code: string): AuthResult;
  refreshSession(args: { refresh_token: string }): AuthResult;
  signOut(): Promise<{ error: { message: string } | null }>;
  onAuthStateChange(cb: (event: string, session: AuthSession | null) => void): {
    data: { subscription: { unsubscribe(): void } };
  };
}

/** Ciò che resta nel portachiavi: solo il token di rinnovo e chi è (sta nei limiti del portachiavi di Windows). */
interface StoredSession {
  refreshToken: string;
  userId: string;
  email: string | null;
}

export class LoginError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LoginError';
  }
}

function must(r: Awaited<AuthResult>, what: string): AuthSession {
  if (r.error) throw new LoginError(`${what}: ${r.error.message}`);
  const s = r.data.session;
  if (!s?.refresh_token) throw new LoginError(`${what}: nessuna sessione ricevuta`);
  return s;
}

export class ComputerAuth {
  private readonly auth: AuthClientLike;
  private readonly secrets: SecretStore;
  private unsubscribe: (() => void) | null = null;

  constructor(auth: AuthClientLike, secrets: SecretStore) {
    this.auth = auth;
    this.secrets = secrets;
  }

  private async save(s: AuthSession): Promise<void> {
    const stored: StoredSession = {
      refreshToken: s.refresh_token,
      userId: s.user.id,
      email: s.user.email ?? null,
    };
    await this.secrets.set(SESSION_ACCOUNT, JSON.stringify(stored));
  }

  /** Chi è collegato (senza rete): per `status`. */
  async whoami(): Promise<{ userId: string; email: string | null } | null> {
    const raw = await this.secrets.get(SESSION_ACCOUNT);
    if (!raw) return null;
    try {
      const s = JSON.parse(raw) as StoredSession;
      return typeof s.userId === 'string' ? { userId: s.userId, email: s.email ?? null } : null;
    } catch {
      return null;
    }
  }

  /** Passo 1 del codice via email: Supabase invia il codice (nessun account nuovo: gli inviti li gestisce il Capo). */
  async requestEmailCode(email: string): Promise<void> {
    const r = await this.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
    if (r.error) throw new LoginError(`invio del codice non riuscito: ${r.error.message}`);
  }

  /** Passo 2: il codice ricevuto per email (`{{ .Token }}` del modello) apre la sessione. */
  async loginWithEmailCode(email: string, code: string): Promise<AuthSession> {
    const s = must(
      await this.auth.verifyOtp({ email, token: code.trim(), type: 'email' }),
      'codice non valido o scaduto',
    );
    await this.save(s);
    return s;
  }

  /**
   * Google nel browser: PKCE, ritorno su `127.0.0.1:53682`, `state` anti-CSRF. `openUrl` apre il browser; il server
   * ascolta solo su 127.0.0.1 e solo per questo accesso.
   */
  async loginWithGoogle(options: {
    openUrl: (url: string) => void | Promise<void>;
    port?: number;
    timeoutMs?: number;
  }): Promise<AuthSession> {
    const state = randomBytes(24).toString('base64url');
    let resolveCode!: (c: string) => void;
    let rejectCode!: (e: Error) => void;
    const codePromise = new Promise<string>((res, rej) => {
      resolveCode = res;
      rejectCode = rej;
    });
    codePromise.catch(() => {});
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname !== '/') {
        res.writeHead(404).end();
        return;
      }
      const fail = (status: number, msg: string) => {
        res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' }).end(msg);
        rejectCode(new LoginError(msg));
      };
      if (url.searchParams.get('state') !== state) return fail(400, 'Richiesta non valida (state diverso).');
      const err = url.searchParams.get('error_description') ?? url.searchParams.get('error');
      if (err) return fail(400, `Accesso negato: ${err}`);
      const code = url.searchParams.get('code');
      if (!code) return fail(400, 'Codice mancante.');
      res
        .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        .end(
          '<!doctype html><meta charset="utf-8"><title>HQ Lab</title><body style="font-family:system-ui;padding:3rem"><h2>Computer collegato</h2><p>Puoi chiudere questa scheda e tornare al terminale.</p></body>',
        );
      resolveCode(code);
    });
    await new Promise<void>((res, rej) => {
      server.once('error', (e) =>
        rej(new LoginError(`porta di ritorno non disponibile: ${(e as Error).message}`)),
      );
      server.listen(options.port ?? LOGIN_CALLBACK_PORT, '127.0.0.1', res);
    });
    const timer = setTimeout(
      () => rejectCode(new LoginError('tempo scaduto: accesso non completato')),
      options.timeoutMs ?? 5 * 60_000,
    );
    try {
      const port = (server.address() as AddressInfo).port;
      const redirectTo = `http://127.0.0.1:${port}/?state=${state}`;
      const start = await this.auth.signInWithOAuth({
        provider: 'google',
        // `select_account`: Google mostra sempre la scelta dell'account, invece di usare quello già aperto nel
        // browser (che può essere un altro account, di un'altra agenzia)
        options: { redirectTo, skipBrowserRedirect: true, queryParams: { prompt: 'select_account' } },
      });
      if (start.error || !start.data.url)
        throw new LoginError(`avvio di Google non riuscito: ${start.error?.message ?? 'nessun indirizzo'}`);
      await options.openUrl(start.data.url);
      const code = await codePromise;
      const s = must(await this.auth.exchangeCodeForSession(code), 'scambio del codice non riuscito');
      await this.save(s);
      return s;
    } finally {
      clearTimeout(timer);
      server.close();
    }
  }

  /**
   * Riprende la sessione dal portachiavi (token di rinnovo) e la tiene aggiornata: i rinnovi ruotano il token e il
   * nuovo si salva subito. Se il token non vale più, errore chiaro ("rifai il login").
   */
  async restore(): Promise<AuthSession> {
    const raw = await this.secrets.get(SESSION_ACCOUNT);
    if (!raw) throw new LoginError('nessun accesso salvato: esegui `pnpm hq:computer login`');
    let stored: StoredSession;
    try {
      stored = JSON.parse(raw) as StoredSession;
    } catch {
      throw new LoginError('accesso salvato illeggibile: esegui `pnpm hq:computer login`');
    }
    const r = await this.auth.refreshSession({ refresh_token: stored.refreshToken });
    if (r.error || !r.data.session?.refresh_token)
      throw new LoginError(
        `la sessione non è più valida (${r.error?.message ?? 'nessuna sessione'}): esegui \`pnpm hq:computer login\``,
      );
    const s = r.data.session;
    await this.save(s);
    this.unsubscribe?.();
    const sub = this.auth.onAuthStateChange((event, session) => {
      if (session?.refresh_token && (event === 'TOKEN_REFRESHED' || event === 'SIGNED_IN'))
        void this.save(session).catch(() => {});
    });
    this.unsubscribe = () => sub.data.subscription.unsubscribe();
    return s;
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  /** Esce: chiude la sessione su Supabase (se raggiungibile) e toglie tutto dal portachiavi. */
  async logout(): Promise<void> {
    this.stop();
    await this.auth.signOut().catch(() => undefined);
    await this.secrets.delete(SESSION_ACCOUNT);
  }
}
