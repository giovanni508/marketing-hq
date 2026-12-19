import { describe, expect, it } from 'vitest';
import {
  connectGoogleAccount,
  disconnectGoogleAccount,
  KEYRING_SERVICE,
  KeyringTokenStore,
  loadAuthorizedClient,
  MemoryTokenStore,
  type OAuthClientLike,
} from '../src/index.ts';

function fakeClient(redirectUri: string, log: Record<string, unknown>[]): OAuthClientLike {
  return {
    async generateCodeVerifierAsync() {
      return { codeVerifier: 'verifier123', codeChallenge: 'challenge123' };
    },
    generateAuthUrl(opts) {
      log.push(opts as Record<string, unknown>);
      return `https://accounts.example/auth?redirect_uri=${encodeURIComponent(redirectUri)}&state=${opts.state}`;
    },
    async getToken(opts) {
      log.push({ getToken: opts });
      return { tokens: { refresh_token: 'R-1', access_token: 'A-1', expiry_date: 123, scope: 'drive' } };
    },
  };
}

async function browserVisit(url: string, params: Record<string, string>) {
  const u = new URL(url);
  const redirect = new URL(u.searchParams.get('redirect_uri') as string);
  for (const [k, v] of Object.entries(params))
    redirect.searchParams.set(k, v === '$state' ? (u.searchParams.get('state') as string) : v);
  return fetch(redirect);
}

describe('OAuth desktop con loopback e PKCE', () => {
  it("completa il flusso, usa PKCE S256 e salva i token nell'archivio", async () => {
    const log: Record<string, unknown>[] = [];
    const store = new MemoryTokenStore();
    const tokens = await connectGoogleAccount({
      clientId: 'id',
      clientSecret: 'sec',
      tokenStore: store,
      account: 'ws:giovanni',
      createClient: (r) => fakeClient(r, log),
      openUrl: async (url) => {
        const res = await browserVisit(url, { code: 'CODE', state: '$state' });
        expect(res.status).toBe(200);
      },
    });
    expect(tokens.refresh_token).toBe('R-1');
    expect(await store.load('ws:giovanni')).toMatchObject({ refresh_token: 'R-1' });
    expect(log[0]).toMatchObject({
      code_challenge: 'challenge123',
      code_challenge_method: 'S256',
      access_type: 'offline',
    });
    expect(log[1]).toEqual({ getToken: { code: 'CODE', codeVerifier: 'verifier123' } });
  });

  it('rifiuta uno state diverso (CSRF) e non salva nulla', async () => {
    const store = new MemoryTokenStore();
    await expect(
      connectGoogleAccount({
        clientId: 'id',
        clientSecret: 's',
        tokenStore: store,
        account: 'a',
        createClient: (r) => fakeClient(r, []),
        openUrl: async (url) => {
          const res = await browserVisit(url, { code: 'CODE', state: 'falso' });
          expect(res.status).toBe(400);
        },
      }),
    ).rejects.toMatchObject({ code: 'auth' });
    expect(await store.load('a')).toBeNull();
  });

  it('consenso negato e timeout danno errore auth', async () => {
    await expect(
      connectGoogleAccount({
        clientId: 'id',
        clientSecret: 's',
        tokenStore: new MemoryTokenStore(),
        account: 'a',
        createClient: (r) => fakeClient(r, []),
        openUrl: async (url) => {
          await browserVisit(url, { error: 'access_denied', state: '$state' });
        },
      }),
    ).rejects.toThrow(/negato/);
    await expect(
      connectGoogleAccount({
        clientId: 'id',
        clientSecret: 's',
        tokenStore: new MemoryTokenStore(),
        account: 'a',
        timeoutMs: 50,
        createClient: (r) => fakeClient(r, []),
        openUrl: () => {},
      }),
    ).rejects.toThrow(/tempo scaduto/);
  });

  it('senza refresh token spiega cosa fare', async () => {
    await expect(
      connectGoogleAccount({
        clientId: 'id',
        clientSecret: 's',
        tokenStore: new MemoryTokenStore(),
        account: 'a',
        createClient: (r) => ({
          ...fakeClient(r, []),
          getToken: async () => ({ tokens: { access_token: 'x' } }),
        }),
        openUrl: async (url) => {
          await browserVisit(url, { code: 'C', state: '$state' });
        },
      }),
    ).rejects.toThrow(/refresh token/);
  });

  it('loadAuthorizedClient: errore se non collegato; salva i rinnovi', async () => {
    const store = new MemoryTokenStore();
    await expect(
      loadAuthorizedClient({ clientId: 'i', clientSecret: 's', tokenStore: store, account: 'x' }),
    ).rejects.toMatchObject({ code: 'auth' });
    await store.save('x', { refresh_token: 'R-1' });
    const client = await loadAuthorizedClient({
      clientId: 'i',
      clientSecret: 's',
      tokenStore: store,
      account: 'x',
    });
    expect(client.credentials.refresh_token).toBe('R-1');
    client.emit('tokens', { access_token: 'A-2', expiry_date: 999 });
    await new Promise((r) => setTimeout(r, 0));
    expect(await store.load('x')).toMatchObject({
      refresh_token: 'R-1',
      access_token: 'A-2',
      expiry_date: 999,
    });
  });
});

describe('KeyringTokenStore', () => {
  it('salva solo i campi necessari come JSON nel portachiavi e li rilegge', async () => {
    const secrets = new Map<string, string>();
    const store = new KeyringTokenStore((service, account) => ({
      getPassword: () => secrets.get(`${service}|${account}`) ?? null,
      setPassword: (p) => void secrets.set(`${service}|${account}`, p),
      deletePassword: () => secrets.delete(`${service}|${account}`),
    }));
    expect(await store.load('a')).toBeNull();
    await store.save('a', { refresh_token: 'R', access_token: 'A', expiry_date: 1, extra: 'no' } as never);
    expect([...secrets.keys()]).toEqual([`${KEYRING_SERVICE}|a`]);
    expect(JSON.parse(secrets.get(`${KEYRING_SERVICE}|a`) as string)).not.toHaveProperty('extra');
    expect(await store.load('a')).toMatchObject({ refresh_token: 'R', access_token: 'A' });
    await disconnectGoogleAccount(store, 'a');
    expect(await store.load('a')).toBeNull();
  });

  it('ignora contenuti corrotti', async () => {
    const store = new KeyringTokenStore(() => ({
      getPassword: () => 'non json',
      setPassword() {},
      deletePassword: () => false,
    }));
    expect(await store.load('a')).toBeNull();
  });
});
