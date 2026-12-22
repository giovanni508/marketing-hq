import { DEMO_USER_IDS, type DriveClient, MemoryDriveClient, WORKSPACE_IDS } from '@hq/core';
import { PgliteDataStore } from '@hq/db/pglite';
import type { StoredGoogleTokens, TokenStore } from '@hq/drive';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDriveResolver,
  DRIVE_CLIENT_MISSING_MESSAGE,
  type DriveCommandDeps,
  driveLogin,
  driveStatus,
  type GoogleOauthClient,
  resolveDriveClient,
} from '../src/computer/index.ts';

/**
 * Drive per agenzia con il client Google dell'agenzia (decisioni 364-371): precedenza client dell'agenzia > .env.local,
 * messaggi chiari, nessun valore in log o output, spia dello stato per agenzia.
 */
const U = DEMO_USER_IDS;
const SP = WORKSPACE_IDS.salesProcess;
const GIO = WORKSPACE_IDS.giovanni;

const AGENCY: GoogleOauthClient = {
  clientId: '111111111111-' + 'agenziaagenziaagenzia.apps.googleusercontent.com',
  clientSecret: 'GOCSPX-' + 'AGENZIAAGENZIAAGENZIA1234',
};
const ENV: GoogleOauthClient = {
  clientId: '999999999999-' + 'ripiegoripiegoripiego.apps.googleusercontent.com',
  clientSecret: 'GOCSPX-' + 'RIPIEGORIPIEGORIPIEGO1234',
};

let root: PgliteDataStore;
beforeAll(async () => {
  root = await PgliteDataStore.create();
  // il Capo di Sales Process configura il suo client; "Giovanni" (altra agenzia) no
  await root.asUser(U.giovanni).driveClients.set({ workspaceId: SP, ...AGENCY });
});
afterAll(async () => {
  await root.close();
});

function tokens(initial: Record<string, StoredGoogleTokens> = {}) {
  const m = new Map(Object.entries(initial));
  const store: TokenStore = {
    load: async (a) => m.get(a) ?? null,
    save: async (a, t) => void m.set(a, t),
    clear: async (a) => void m.delete(a),
  };
  return { m, store };
}
const tok = (x: string) => ({ refresh_token: x }) as StoredGoogleTokens;

function deps(
  userId: string,
  fallback: GoogleOauthClient | null,
  t = tokens(),
): {
  d: DriveCommandDeps;
  out: string[];
  connected: Array<GoogleOauthClient & { account: string }>;
  t: ReturnType<typeof tokens>;
} {
  const out: string[] = [];
  const connected: Array<GoogleOauthClient & { account: string }> = [];
  return {
    d: {
      store: root.asUser(userId),
      tokens: t.store,
      fallback: () => fallback,
      connect: async (o) => void connected.push(o),
      out: (l) => out.push(l),
    },
    out,
    connected,
    t,
  };
}

const noSecrets = (lines: string[]) => {
  const all = lines.join('\n');
  for (const v of [AGENCY.clientId, AGENCY.clientSecret, ENV.clientId, ENV.clientSecret, 'GOCSPX'])
    expect(all).not.toContain(v);
};

describe('quale client Google si usa', () => {
  it('quello dell’agenzia vince sul ripiego di .env.local', async () => {
    const r = await resolveDriveClient({ store: root.asUser(U.socio), workspaceId: SP, fallback: () => ENV });
    expect(r).toEqual({ oauth: AGENCY, source: 'agency' });
  });

  it('se l’agenzia non ne ha uno si usa il ripiego; se non c’è nemmeno quello, niente', async () => {
    const store = root.asUser(U.giovanni);
    expect(await resolveDriveClient({ store, workspaceId: GIO, fallback: () => ENV })).toEqual({
      oauth: ENV,
      source: 'env',
    });
    expect(await resolveDriveClient({ store, workspaceId: GIO, fallback: () => null })).toBeNull();
  });

  it('il Viewer non può leggere il client dell’agenzia: ripiego, e nel log nessun valore', async () => {
    const logs: string[] = [];
    const r = await resolveDriveClient({
      store: root.asUser(U.ospite),
      workspaceId: SP,
      fallback: () => ENV,
      onLog: (l) => logs.push(l),
    });
    expect(r?.source).toBe('env');
    expect(logs.length).toBeGreaterThan(0);
    noSecrets(logs);
    const none = await resolveDriveClient({
      store: root.asUser(U.ospite),
      workspaceId: SP,
      fallback: () => null,
    });
    expect(none).toBeNull();
  });

  it('ogni agenzia usa il suo client: un computer con due agenzie non mescola i valori', async () => {
    const store = root.asUser(U.giovanni);
    const a = await resolveDriveClient({ store, workspaceId: SP, fallback: () => null });
    const b = await resolveDriveClient({ store, workspaceId: GIO, fallback: () => null });
    expect(a?.oauth).toEqual(AGENCY);
    expect(b).toBeNull();
  });
});

describe('drive login --agenzia', () => {
  const sp = { id: SP, slug: 'sales-process', name: 'Sales Process' };
  const gio = { id: GIO, slug: 'giovanni', name: 'Giovanni' };

  it('collega con il client dell’agenzia anche se .env.local ne ha un altro, e il token va sotto l’id agenzia', async () => {
    const x = deps(U.socio, ENV);
    expect(await driveLogin(x.d, sp)).toBe(0);
    expect(x.connected).toEqual([{ ...AGENCY, account: SP }]);
    expect(x.out.join(' ')).toMatch(/client dell'agenzia/);
    noSecrets(x.out);
  });

  it('senza client dell’agenzia usa il ripiego e lo dice', async () => {
    const x = deps(U.giovanni, ENV);
    expect(await driveLogin(x.d, gio)).toBe(0);
    expect(x.connected).toEqual([{ ...ENV, account: GIO }]);
    expect(x.out.join(' ')).toMatch(/ripiego/);
    noSecrets(x.out);
  });

  it('senza nulla: messaggio chiaro, codice 2, nessun consenso', async () => {
    const x = deps(U.giovanni, null);
    expect(await driveLogin(x.d, gio)).toBe(2);
    expect(x.connected).toEqual([]);
    expect(x.out[0]).toBe("Il Capo deve configurare Google Drive dell'agenzia nella pagina Team.");
    expect(DRIVE_CLIENT_MISSING_MESSAGE).toBe(x.out[0]);
    noSecrets(x.out);
  });
});

describe('drive stato', () => {
  const list = [
    { id: SP, slug: 'sales-process', name: 'Sales Process', role: 'manager' as const },
    { id: GIO, slug: 'giovanni', name: 'Giovanni', role: 'capo' as const },
  ];

  it('per lo script: una riga per agenzia con client sì/no e stato; mai valori', async () => {
    const x = deps(U.giovanni, null, tokens({ [SP]: tok('r') }));
    await driveStatus(x.d, list, { perScript: true });
    expect(x.out).toEqual([
      'hq-drive|sales-process|Sales Process|si|collegato',
      'hq-drive|giovanni|Giovanni|no|manca-client',
    ]);
    noSecrets(x.out);
    const y = deps(U.giovanni, null);
    await driveStatus(y.d, [list[0] as (typeof list)[number]], { perScript: true });
    expect(y.out).toEqual(['hq-drive|sales-process|Sales Process|si|da-collegare']);
  });

  it('per le persone: frasi; il Viewer è saltato; un nome con "|" non rompe la riga', async () => {
    const x = deps(U.giovanni, ENV);
    await driveStatus(x.d, [...list, { id: GIO, slug: 'v', name: 'Solo|lettura', role: 'viewer' as const }]);
    expect(x.out).toEqual([
      '- sales-process: Sales Process: Google Drive da collegare',
      '- giovanni: Giovanni: Google Drive da collegare',
    ]);
    const y = deps(U.giovanni, null);
    await driveStatus(y.d, [{ id: GIO, slug: 'g', name: 'A|B', role: 'capo' }], { perScript: true });
    expect(y.out).toEqual(['hq-drive|g|A B|no|manca-client']);
  });
});

describe('spia di Drive per agenzia', () => {
  function resolver(t: TokenStore, withClient: boolean) {
    return createDriveResolver({
      tokens: t,
      create: () => new MemoryDriveClient() as DriveClient,
      oauthConfigured: async (ws) => withClient && ws === SP,
      servedCount: () => 2,
    });
  }

  it('collegato / da collegare / scaduto / il Capo non ha configurato il client', async () => {
    const t = tokens({ [SP]: tok('a'), [GIO]: tok('g') });
    const r = resolver(t.store, true);
    expect(await r.authState(SP, true)).toBe('connected');
    expect(await r.authState(SP, false)).toBe('needs_auth'); // token e client ci sono ma il Drive non parte
    expect(await r.authState(GIO, false)).toBe('not_configured'); // l'agenzia non ha il client (anche con un token)
    const noToken = resolver(tokens().store, true);
    expect(await noToken.authState(SP, false)).toBe('missing');
  });

  it('con il client per agenzia (async) il Drive parte solo per l’agenzia che ne ha uno', async () => {
    const t = tokens({ [SP]: tok('a'), [GIO]: tok('g') });
    const r = resolver(t.store, true);
    expect(await r.driveFor(SP)).not.toBeNull();
    expect(await r.driveFor(GIO)).toBeNull();
  });
});
