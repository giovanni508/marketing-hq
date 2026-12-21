import { describe, expect, it } from 'vitest';
import {
  type AuthClientLike,
  type AuthSession,
  ComputerAuth,
  LoginError,
  MACHINE_ACCOUNT,
  MemorySecretStore,
  SESSION_ACCOUNT,
  stableMachineId,
} from '../src/computer/index.ts';

const session = (n: number, email = 'persona@agenzia.example'): AuthSession => ({
  access_token: `access-${n}`,
  refresh_token: `refresh-${n}`,
  user: { id: '00000000-0000-4000-8000-0000000000aa', email },
});

/** Auth di Supabase finto: nessuna rete. */
function fakeAuth(over: Partial<AuthClientLike> = {}) {
  const calls: string[] = [];
  const listeners: Array<(e: string, s: AuthSession | null) => void> = [];
  let unsubscribed = 0;
  const auth: AuthClientLike = {
    async signInWithOtp({ email, options }) {
      calls.push(`otp:${email}:${String(options?.shouldCreateUser)}`);
      return { data: {}, error: null };
    },
    async verifyOtp({ email, token, type }) {
      calls.push(`verify:${email}:${token}:${type}`);
      return token === '123456'
        ? { data: { session: session(1) }, error: null }
        : { data: {}, error: { message: 'Token has expired or is invalid' } };
    },
    async signInWithOAuth({ options }) {
      calls.push(`oauth:${options.redirectTo}`);
      calls.push(`prompt:${options.queryParams?.prompt ?? ''}`);
      return { data: { url: 'https://progetto.supabase.co/auth/v1/authorize?provider=google' }, error: null };
    },
    async exchangeCodeForSession(code) {
      calls.push(`exchange:${code}`);
      return code === 'buono'
        ? { data: { session: session(2) }, error: null }
        : { data: {}, error: { message: 'bad code' } };
    },
    async refreshSession({ refresh_token }) {
      calls.push(`refresh:${refresh_token}`);
      return refresh_token.startsWith('refresh-')
        ? { data: { session: session(Number(refresh_token.split('-')[1]) + 1) }, error: null }
        : { data: {}, error: { message: 'Invalid Refresh Token' } };
    },
    async signOut() {
      calls.push('signout');
      return { error: null };
    },
    onAuthStateChange(cb) {
      listeners.push(cb);
      return { data: { subscription: { unsubscribe: () => void unsubscribed++ } } };
    },
    ...over,
  };
  return { auth, calls, listeners, unsubscribed: () => unsubscribed };
}

describe('login del computer', () => {
  it('codice via email: non crea account nuovi; la sessione finisce nel portachiavi, solo token di rinnovo e identità', async () => {
    const f = fakeAuth();
    const secrets = new MemorySecretStore();
    const a = new ComputerAuth(f.auth, secrets);
    await a.requestEmailCode('persona@agenzia.example');
    expect(f.calls[0]).toBe('otp:persona@agenzia.example:false');
    await expect(a.loginWithEmailCode('persona@agenzia.example', '000000')).rejects.toBeInstanceOf(
      LoginError,
    );
    expect(await secrets.get(SESSION_ACCOUNT)).toBeNull();
    const s = await a.loginWithEmailCode('persona@agenzia.example', ' 123456 ');
    expect(s.user.id).toBeTruthy();
    const stored = JSON.parse((await secrets.get(SESSION_ACCOUNT)) as string);
    expect(Object.keys(stored).sort()).toEqual(['email', 'refreshToken', 'userId']);
    expect(JSON.stringify(stored)).not.toContain('access-');
    expect(await a.whoami()).toEqual({ userId: s.user.id, email: 'persona@agenzia.example' });
  });

  it('Google nel browser: PKCE su 127.0.0.1, state controllato, codice scambiato', async () => {
    const f = fakeAuth();
    const secrets = new MemorySecretStore();
    const a = new ComputerAuth(f.auth, secrets);
    const s = await a.loginWithGoogle({
      port: 0,
      openUrl: async () => {
        const redirectTo = f.calls.find((c) => c.startsWith('oauth:'))?.slice(6) as string;
        expect(redirectTo).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?state=/);
        const res = await fetch(`${redirectTo}&code=buono`);
        expect(res.status).toBe(200);
      },
    });
    expect(s.refresh_token).toBe('refresh-2');
    expect(f.calls).toContain('exchange:buono');
    // Google chiede sempre quale account usare: non prende quello già aperto nel browser
    expect(f.calls).toContain('prompt:select_account');
    expect(await secrets.get(SESSION_ACCOUNT)).toContain('refresh-2');
  });

  it('Google: uno state diverso (CSRF) è rifiutato e nessuna sessione si salva', async () => {
    const f = fakeAuth();
    const secrets = new MemorySecretStore();
    const a = new ComputerAuth(f.auth, secrets);
    await expect(
      a.loginWithGoogle({
        port: 0,
        openUrl: async () => {
          const redirectTo = f.calls.find((c) => c.startsWith('oauth:'))?.slice(6) as string;
          const evil = redirectTo.replace(/state=[^&]+/, 'state=altro');
          await fetch(`${evil}&code=buono`);
        },
      }),
    ).rejects.toThrow(/state diverso/);
    expect(f.calls.some((c) => c.startsWith('exchange:'))).toBe(false);
    expect(await secrets.get(SESSION_ACCOUNT)).toBeNull();
  });

  it('riprende la sessione dal portachiavi, salva il token ruotato e i rinnovi successivi', async () => {
    const f = fakeAuth();
    const secrets = new MemorySecretStore();
    const a = new ComputerAuth(f.auth, secrets);
    await a.loginWithEmailCode('persona@agenzia.example', '123456'); // refresh-1
    const s = await a.restore(); // → refresh-2
    expect(f.calls).toContain('refresh:refresh-1');
    expect(s.refresh_token).toBe('refresh-2');
    expect(await secrets.get(SESSION_ACCOUNT)).toContain('refresh-2');
    // supabase-js rinnova da solo e avvisa: il nuovo token ruotato si salva
    f.listeners[0]?.('TOKEN_REFRESHED', session(9));
    await new Promise((r) => setTimeout(r, 10));
    expect(await secrets.get(SESSION_ACCOUNT)).toContain('refresh-9');
    a.stop();
    expect(f.unsubscribed()).toBe(1);
  });

  it('senza accesso salvato o con token non più valido: errore chiaro che indica il login', async () => {
    const secrets = new MemorySecretStore();
    const a = new ComputerAuth(fakeAuth().auth, secrets);
    await expect(a.restore()).rejects.toThrow(/pnpm hq:computer login/);
    await secrets.set(SESSION_ACCOUNT, JSON.stringify({ refreshToken: 'scaduto', userId: 'u', email: null }));
    await expect(a.restore()).rejects.toThrow(/non è più valida.*pnpm hq:computer login/);
  });

  it('logout: chiude la sessione e svuota il portachiavi anche se la rete non c’è', async () => {
    const f = fakeAuth({ signOut: async () => Promise.reject(new Error('offline')) });
    const secrets = new MemorySecretStore();
    const a = new ComputerAuth(f.auth, secrets);
    await a.loginWithEmailCode('persona@agenzia.example', '123456');
    await a.logout();
    expect(await secrets.get(SESSION_ACCOUNT)).toBeNull();
    expect(await a.whoami()).toBeNull();
  });

  it('l’identificativo del computer è stabile (uguale per tutte le agenzie) e vive nel portachiavi', async () => {
    const secrets = new MemorySecretStore();
    const id = await stableMachineId(secrets);
    expect(id).toMatch(/^m-/);
    expect(await stableMachineId(secrets)).toBe(id);
    expect(await secrets.get(MACHINE_ACCOUNT)).toBe(id);
  });
});
