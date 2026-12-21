import { DEMO_USER_IDS, WORKSPACE_IDS } from '@hq/core';
import { PgGateway } from '@hq/db/pglite';
import type { Gateway } from '@hq/db/supabase';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openSimDb, type SimDb } from '../sim-db.ts';
import {
  handleAuthCallback,
  handleAuthConfirm,
  handleAuthConfirmPost,
  handleAuthEmail,
  handleAuthGoogle,
  handleAuthSignout,
  handleEvents,
  handlePush,
  handleRealtimeToken,
  handleRpc,
  type ProdContext,
} from './backend.ts';
import { APP_URL, COOKIE_NAME, FAKE_ANON, FAKE_URL, FakeAuth, fakeDeps, jwt } from './test-support.ts';

const WS = WORKSPACE_IDS.salesProcess;
const U = DEMO_USER_IDS;
const STRANGER = '77777777-7777-4777-8777-777777777777';
const ENV = {
  HQ_MODE: 'supabase',
  NEXT_PUBLIC_SUPABASE_URL: FAKE_URL,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: FAKE_ANON,
  HQ_APP_URL: APP_URL,
};

describe('server di produzione (HQ_MODE=supabase) con Auth, PostgREST e Realtime finti', () => {
  let sim: SimDb;
  const auth = new FakeAuth();
  const fetchCalls: { url: string; init?: RequestInit }[] = [];
  const dataClients: { key: string; token: string | null }[] = [];
  let ctx: ProdContext;

  beforeAll(async () => {
    sim = await openSimDb(null);
    auth.addUser({ id: U.giovanni, email: 'giovanni@example.com', name: 'Giovanni' });
    auth.addUser({ id: U.socio, email: 'socio.demo@example.com' });
    auth.addUser({ id: U.operatore, email: 'operatore.demo@example.com' });
    auth.addUser({ id: U.ospite, email: 'ospite.demo@example.com' });
    auth.addUser({ id: STRANGER, email: 'estraneo@example.com', name: 'Estraneo' });
    ctx = {
      env: ENV,
      deps: fakeDeps({
        auth,
        db: sim.db,
        gatewayFor: (uid): Gateway => new PgGateway(sim.db, uid),
        fetchCalls,
        dataClients,
      }),
    };
  }, 120_000);
  afterAll(async () => {
    await sim.db.close();
  });

  const cookieOf = (uid: string, opts?: { ttl?: number; role?: string }) =>
    `${COOKIE_NAME}=${encodeURIComponent(auth.login(uid, opts))}`;
  const rpc = (method: string, args: unknown[] = [], cookie?: string, headers: Record<string, string> = {}) =>
    handleRpc(
      new Request(`${APP_URL}/api/hq/rpc`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers },
        body: JSON.stringify({ method, args }),
      }),
      ctx,
    );
  const body = async (r: Response) =>
    // biome-ignore lint/suspicious/noExplicitAny: risposta JSON di prova
    (await r.json()) as { result?: any; error?: { code: string; message: string } };
  const setCookies = (r: Response) => r.headers.getSetCookie();

  describe('configurazione', () => {
    it('senza le variabili: 503 con un messaggio chiaro; mai un ripiego', async () => {
      const r = await handleRpc(
        new Request(`${APP_URL}/api/hq/rpc`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{"method":"getSession"}',
        }),
        { env: { HQ_MODE: 'supabase' }, deps: ctx.deps as never },
      );
      expect(r.status).toBe(503);
      expect((await body(r)).error?.message).toMatch(/NEXT_PUBLIC_SUPABASE_URL/);
    });

    it('rifiuta la service role (JWT con ruolo service_role o sb_secret_) invece di usarla', async () => {
      for (const key of [jwt({ role: 'service_role' }), 'sb_secret_abcdef']) {
        const r = await handleRpc(
          new Request(`${APP_URL}/api/hq/rpc`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{"method":"getSession"}',
          }),
          { env: { ...ENV, NEXT_PUBLIC_SUPABASE_ANON_KEY: key }, deps: ctx.deps as never },
        );
        expect(r.status).toBe(503);
        expect((await body(r)).error?.message).toMatch(/service role/);
      }
    });

    it('un indirizzo non https (fuori da localhost) è un errore di configurazione', async () => {
      const r = await handleRpc(
        new Request(`${APP_URL}/api/hq/rpc`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{"method":"getSession"}',
        }),
        { env: { ...ENV, NEXT_PUBLIC_SUPABASE_URL: 'http://esempio.example' }, deps: ctx.deps as never },
      );
      expect(r.status).toBe(503);
    });
  });

  describe('identità: sempre il JWT di Supabase Auth, mai una scelta del browser', () => {
    it('senza sessione: getSession dà null, tutto il resto è "Accedi per continuare"', async () => {
      expect((await body(await rpc('getSession'))).result).toBeNull();
      const r = await rpc('listMemberships');
      expect(r.status).toBe(403);
      expect((await body(r)).error?.message).toBe('Accedi per continuare.');
    });

    it('il cookie della demo (hq_uid) e le identità scelte dal browser non valgono', async () => {
      const r = await rpc('listMemberships', [], `hq_uid=${U.giovanni}`);
      expect(r.status).toBe(403);
      const s = await rpc(
        'signIn',
        [{ method: 'google', email: 'giovanni@example.com' }],
        `hq_uid=${U.giovanni}`,
      );
      expect(s.status).toBe(409);
      expect((await body(s)).error?.code).toBe('blocked');
    });

    it('un token che non è di una persona (anon, service role) nel cookie non apre nulla', async () => {
      const r = await rpc('listMemberships', [], cookieOf(U.giovanni, { role: 'service_role' }));
      expect(r.status).toBe(403);
      const r2 = await rpc('listMemberships', [], cookieOf(U.giovanni, { role: 'anon' }));
      expect(r2.status).toBe(403);
    });

    it('con la sessione di Giovanni: sessione vera (non simulata) e workspace letti con le RLS', async () => {
      const c = cookieOf(U.giovanni);
      const s = (await body(await rpc('getSession', [], c))).result;
      // il DB della prova è quello della demo, dove Giovanni è il gestore della piattaforma (decisione 289)
      expect(s).toMatchObject({ email: 'giovanni@example.com', simulated: false, platformAdmin: true });
      const ms = (await body(await rpc('listMemberships', [], c))).result as {
        workspace: { id: string };
        role: string;
      }[];
      expect(ms.find((m) => m.workspace.id === WS)?.role).toBe('capo');
      const cave = await rpc('getCave', [WS, null], c);
      expect(cave.status).toBe(200);
    });

    it('le RLS valgono: un Viewer legge ma non scrive; un Operatore non invita; il Capo sì', async () => {
      const viewer = cookieOf(U.ospite);
      expect((await rpc('listClients', [WS], viewer)).status).toBe(200);
      const w = await rpc('createClient', [WS, { name: 'Abusivo' }], viewer);
      expect(w.status).toBe(403);
      const op = await rpc('inviteMember', [WS, 'x@example.com', 'viewer'], cookieOf(U.operatore));
      expect(op.status).toBe(403);
      const ok = await rpc(
        'inviteMember',
        [WS, 'collega@example.com', 'operatore', 'Collega'],
        cookieOf(U.giovanni),
      );
      expect(ok.status).toBe(200);
      const team = (await body(await rpc('getTeam', [WS], cookieOf(U.giovanni)))).result;
      expect(team.invites.map((i: { email: string }) => i.email)).toContain('collega@example.com');
    });

    it('chi non è membro di nessuna agenzia entra ma non vede e non scrive nulla', async () => {
      const c = cookieOf(STRANGER);
      const s = (await body(await rpc('getSession', [], c))).result;
      expect(s).toMatchObject({ email: 'estraneo@example.com', displayName: 'Estraneo', simulated: false });
      expect((await body(await rpc('listMemberships', [], c))).result).toEqual([]);
      expect((await rpc('getCave', [WS, null], c)).status).toBe(403);
      expect((await rpc('createClient', [WS, { name: 'Intruso' }], c)).status).toBe(403);
      expect((await rpc('getTeam', [WS], c)).status).toBe(403);
    });

    it('Nuovo cliente in produzione: link Drive salvato dalla RPC, struttura in coda per un computer con Drive', async () => {
      const c = cookieOf(U.giovanni);
      const r = await rpc(
        'createClient',
        [
          WS,
          {
            name: 'Bar Centrale',
            driveFolderUrl: 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp',
          },
        ],
        c,
      );
      expect(r.status).toBe(200);
      const created = (await body(r)).result;
      expect(created.drive).toBe('queued');
      const client = created.client;
      const jobs = await sim.db.pg.query<{
        kind: string;
        required_capabilities: string[];
        payload: { action: string };
      }>(`select kind, required_capabilities, payload from public.job_queue where client_id = $1`, [
        client.id,
      ]);
      expect(jobs.rows).toHaveLength(1);
      expect(jobs.rows[0]).toMatchObject({
        kind: 'drive_sync',
        required_capabilities: ['google-drive'],
        payload: { action: 'ensure_structure' },
      });
      // un link che non è Drive si rifiuta, e il cliente non nasce
      const bad = await rpc(
        'createClient',
        [WS, { name: 'Senza Drive', driveFolderUrl: 'https://esempio.example/x' }],
        c,
      );
      expect(bad.status).toBe(400);
    });

    it('tutte le query partono con la chiave PUBBLICA e il token della persona (mai la service role)', () => {
      expect(dataClients.length).toBeGreaterThan(0);
      expect(new Set(dataClients.map((d) => d.key))).toEqual(new Set([FAKE_ANON]));
    });

    it('testConnector in produzione accoda un health_check sul computer della persona (o dice come collegarlo)', async () => {
      const c = cookieOf(U.giovanni);
      const dev = await sim.db.pg.query<{ id: string }>(
        `select id from public.devices where user_id = $1 and workspace_id = $2 limit 1`,
        [U.giovanni, WS],
      );
      const r = await rpc('testConnector', [WS, 'ghl'], c);
      if (dev.rows[0]) {
        expect(r.status).toBe(200);
        const q = await sim.db.pg.query(
          `select 1 from public.job_queue where kind = 'health_check' and target_device_id = $1`,
          [dev.rows[0].id],
        );
        expect(q.rows.length).toBe(1);
      } else expect((await body(r)).error?.code).toBe('blocked');
    });
  });

  describe('richieste: stessa origine, solo JSON', () => {
    it('rifiuta origini diverse e corpi non JSON', async () => {
      const c = cookieOf(U.giovanni);
      expect((await rpc('getSession', [], c, { origin: 'https://sito-cattivo.example' })).status).toBe(403);
      const form = await handleRpc(
        new Request(`${APP_URL}/api/hq/rpc`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: c },
          body: 'method=getSession',
        }),
        ctx,
      );
      expect(form.status).toBe(403);
      expect((await rpc('getSession', [], c, { origin: APP_URL })).status).toBe(200);
    });
    it('metodi sconosciuti e interni: invalid', async () => {
      const c = cookieOf(U.giovanni);
      for (const m of ['gw', 'constructor', 'orderForTelegram'])
        expect((await rpc(m, [], c)).status).toBe(400);
    });
  });

  describe('cookie di sessione', () => {
    it('un token scaduto si rinnova e la risposta riscrive i cookie HttpOnly; Secure; SameSite=Lax; Path=/', async () => {
      const r = await rpc('getSession', [], cookieOf(U.giovanni, { ttl: -10 }));
      expect(r.status).toBe(200);
      expect((await body(r)).result.email).toBe('giovanni@example.com');
      const sc = setCookies(r);
      expect(sc.length).toBeGreaterThan(0);
      for (const c of sc) {
        expect(c).toMatch(/HttpOnly/i);
        expect(c).toMatch(/Secure/i);
        expect(c).toMatch(/SameSite=Lax/i);
        expect(c).toMatch(/Path=\//i);
      }
      expect(r.headers.get('cache-control')).toMatch(/no-store/);
    });
    it('un token scaduto e non rinnovabile è come non essere collegati', async () => {
      const cookie = `${COOKIE_NAME}=${encodeURIComponent(JSON.stringify({ access_token: 'x', refresh_token: 'y' }))}`;
      expect((await rpc('listMemberships', [], cookie)).status).toBe(403);
    });
  });

  describe('accesso: link via email', () => {
    const post = (payload: unknown, headers: Record<string, string> = {}) =>
      handleAuthEmail(
        new Request(`${APP_URL}/api/hq/auth/email`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...headers },
          body: JSON.stringify(payload),
        }),
        ctx,
      );
    it('manda il link con il ritorno su /auth/confirm e risponde uguale per ogni indirizzo', async () => {
      const r = await post({ email: ' Nuova@Example.com ' });
      expect(r.status).toBe(200);
      expect((await body(r)).result).toEqual({ sent: true });
      expect(auth.sentLinks.at(-1)).toEqual({
        email: 'nuova@example.com',
        emailRedirectTo: `${APP_URL}/auth/confirm`,
      });
    });
    it('rifiuta indirizzi non validi, origini diverse e dice chiaro quando Supabase limita le email', async () => {
      expect((await post({ email: 'non-una-email' })).status).toBe(400);
      expect((await post({ email: 'a@b.it' }, { origin: 'https://altro.example' })).status).toBe(403);
      auth.rateLimited = true;
      const r = await post({ email: 'a@b.it' });
      auth.rateLimited = false;
      expect((await body(r)).error?.message).toMatch(/Troppi link/);
    });
    // il clic sul pulsante della pagina di conferma: POST con la stessa origine (decisione 323)
    const confirm = (qs: string, extra: Record<string, string> = {}) => {
      const p = new URLSearchParams(qs);
      return handleAuthConfirmPost(
        new Request(`${APP_URL}/auth/confirm`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded', origin: APP_URL, ...extra },
          body: new URLSearchParams({
            token_hash: p.get('token_hash') ?? '',
            type: p.get('type') ?? '',
          }).toString(),
        }),
        ctx,
      );
    };
    it('GET /auth/confirm NON apre la sessione: mostra la pagina con il pulsante e l’email (anti login CSRF e scanner)', async () => {
      auth.otp.set('hash-get', { userId: U.socio });
      const r = await handleAuthConfirm(
        new Request(`${APP_URL}/auth/confirm?token_hash=hash-get&type=email&email=Socio.Demo@Example.com`),
        ctx,
      );
      expect(r.status).toBe(200);
      expect(r.headers.get('content-type')).toMatch(/text\/html/);
      expect(r.headers.get('x-frame-options')).toBe('DENY');
      expect(setCookies(r)).toEqual([]);
      const html = await r.text();
      expect(html).toContain('<strong>socio.demo@example.com</strong>');
      expect(html).toContain('method="post" action="/auth/confirm"');
      expect(html).toContain('name="token_hash" value="hash-get"');
      // il token non è stato consumato: vale ancora per il clic
      expect(auth.otp.has('hash-get')).toBe(true);
      // un'email che non somiglia a un indirizzo non si mostra né si inietta nell'HTML
      const evil = await handleAuthConfirm(
        new Request(
          `${APP_URL}/auth/confirm?token_hash=x&type=email&email=${encodeURIComponent('<script>alert(1)</script>')}`,
        ),
        ctx,
      );
      const evilHtml = await evil.text();
      expect(evilHtml).not.toContain('<script>');
      expect(evilHtml).toContain('l’indirizzo a cui hai ricevuto il link');
      // link senza token o di un tipo non ammesso: errore leggibile
      expect(
        (await handleAuthConfirm(new Request(`${APP_URL}/auth/confirm?type=email`), ctx)).headers.get(
          'location',
        ),
      ).toBe('/login?errore=link_non_valido');
    });
    it('POST /auth/confirm solo dalla stessa origine: altri siti o richieste senza origine sono rifiutati', async () => {
      auth.otp.set('hash-csrf', { userId: U.socio });
      const body = new URLSearchParams({ token_hash: 'hash-csrf', type: 'email' }).toString();
      const post = (headers: Record<string, string>) =>
        handleAuthConfirmPost(
          new Request(`${APP_URL}/auth/confirm`, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
            body,
          }),
          ctx,
        );
      expect((await post({ origin: 'https://sito-cattivo.example' })).status).toBe(403);
      expect((await post({ 'sec-fetch-site': 'cross-site' })).status).toBe(403);
      expect((await post({})).status).toBe(403); // né origine né "same-origin"
      expect(auth.otp.has('hash-csrf')).toBe(true);
      expect((await post({ 'sec-fetch-site': 'same-origin' })).status).toBe(303);
    });
    it('/auth/confirm con token_hash valido apre la sessione e va su /workspace, con cookie httpOnly', async () => {
      auth.otp.set('hash-ok', { userId: U.socio });
      const r = await confirm('token_hash=hash-ok&type=email&next=https://sito-cattivo.example');
      expect(r.status).toBe(303);
      expect(r.headers.get('location')).toBe('/workspace');
      const sc = setCookies(r);
      expect(sc.join('\n')).toMatch(/HttpOnly/);
      // il cookie ricevuto fa entrare come Socio
      const value = decodeURIComponent(
        (sc[0] as string).split(';')[0]?.split('=').slice(1).join('=') as string,
      );
      const s = (await body(await rpc('getSession', [], `${COOKIE_NAME}=${encodeURIComponent(value)}`)))
        .result;
      expect(s.email).toBe('socio.demo@example.com');
    });
    it('link scaduto, già usato, mancante o di un tipo non ammesso: errore leggibile su /login', async () => {
      auth.otp.set('hash-old', { userId: U.socio, expired: true });
      expect((await confirm('token_hash=hash-old&type=email')).headers.get('location')).toBe(
        '/login?errore=link_scaduto',
      );
      expect((await confirm('token_hash=hash-ok&type=email')).headers.get('location')).toBe(
        '/login?errore=link_scaduto',
      );
      expect((await confirm('type=email')).headers.get('location')).toBe('/login?errore=link_non_valido');
      expect((await confirm('token_hash=x&type=recovery')).headers.get('location')).toBe(
        '/login?errore=link_non_valido',
      );
    });
  });

  describe('HQ_APP_URL obbligatorio', () => {
    it('senza HQ_APP_URL: 503 JSON chiaro sulle chiamate e pagina di configurazione sugli accessi, mai indirizzi dalla richiesta', async () => {
      const c: ProdContext = { env: { ...ENV, HQ_APP_URL: undefined }, deps: ctx.deps };
      const rpcRes = await handleRpc(
        new Request(`${APP_URL}/api/hq/rpc`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', host: 'evil.example' },
          body: JSON.stringify({ method: 'getSession', args: [] }),
        }),
        c,
      );
      expect(rpcRes.status).toBe(503);
      expect((await body(rpcRes)).error?.message).toMatch(/manca HQ_APP_URL/);
      const email = await handleAuthEmail(
        new Request('https://evil.example/api/hq/auth/email', {
          method: 'POST',
          headers: { 'content-type': 'application/json', host: 'evil.example' },
          body: JSON.stringify({ email: 'a@b.it' }),
        }),
        c,
      );
      expect(email.status).toBe(503);
      expect(auth.sentLinks.every((l) => !l.emailRedirectTo.includes('evil.example'))).toBe(true);
      for (const handler of [handleAuthGoogle, handleAuthConfirm, handleAuthCallback])
        expect((await handler(new Request('https://evil.example/auth/x'), c)).headers.get('location')).toBe(
          'https://evil.example/login?errore=configurazione',
        );
    });
  });

  describe('accesso: Google (PKCE)', () => {
    it('/auth/google rimanda a Google con il ritorno su /auth/callback e il verificatore in un cookie httpOnly', async () => {
      const r = await handleAuthGoogle(new Request(`${APP_URL}/auth/google`), ctx);
      expect(r.status).toBe(302);
      expect(r.headers.get('location')).toContain(encodeURIComponent(`${APP_URL}/auth/callback`));
      expect(setCookies(r).join('\n')).toMatch(/code-verifier=verifier.*HttpOnly/i);
    });
    it('/auth/callback chiude l’accesso solo con il verificatore e un code valido', async () => {
      auth.oauthCodes.set('code-1', U.giovanni);
      const cb = (qs: string, cookie?: string) =>
        handleAuthCallback(
          new Request(`${APP_URL}/auth/callback?${qs}`, { headers: cookie ? { cookie } : {} }),
          ctx,
        );
      const g = await handleAuthGoogle(new Request(`${APP_URL}/auth/google`), ctx);
      const verifier = (setCookies(g)[0] as string).split(';')[0] as string;
      expect((await cb('code=code-1')).headers.get('location')).toBe('/login?errore=accesso_negato');
      const ok = await cb('code=code-1', verifier);
      expect(ok.status).toBe(303);
      expect(ok.headers.get('location')).toBe('/workspace');
      expect(setCookies(ok).join('\n')).toMatch(new RegExp(`${COOKIE_NAME}=.*HttpOnly`));
      expect((await cb('error=access_denied&error_description=No')).headers.get('location')).toBe(
        '/login?errore=accesso_negato',
      );
    });
  });

  describe('uscita e token del tempo reale', () => {
    it('signout azzera la sessione e i cookie', async () => {
      const cookie = cookieOf(U.giovanni);
      const r = await handleAuthSignout(
        new Request(`${APP_URL}/api/hq/auth/signout`, { method: 'POST', headers: { cookie } }),
        ctx,
      );
      expect(r.status).toBe(200);
      expect(setCookies(r).join('\n')).toMatch(/Max-Age=0/i);
      // anche dall'RPC (`BackendDataSource.signOut`)
      const r2 = await rpc('signOut', [], cookie);
      expect(setCookies(r2).join('\n')).toMatch(/Max-Age=0/i);
    });
    it('/api/hq/realtime-token: il token di accesso e la scadenza, solo con la sessione e solo stessa origine', async () => {
      const get = (cookie?: string, headers: Record<string, string> = {}) =>
        handleRealtimeToken(
          new Request(`${APP_URL}/api/hq/realtime-token`, {
            headers: { ...(cookie ? { cookie } : {}), ...headers },
          }),
          ctx,
        );
      expect((await get()).status).toBe(403);
      const r = await get(cookieOf(U.giovanni));
      const t = (await body(r)).result;
      expect(t.accessToken).toMatch(/^access-/);
      expect(Date.parse(t.expiresAt)).toBeGreaterThan(Date.now());
      expect(r.headers.get('cache-control')).toMatch(/no-store/);
      expect((await get(cookieOf(U.giovanni), { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
      expect((await get(cookieOf(U.giovanni), { origin: 'https://altro.example' })).status).toBe(403);
    });
    it('SSE: 404 in produzione; push: "non attive" senza errori', async () => {
      expect((await handleEvents()).status).toBe(404);
      const r = await handlePush(
        new Request(`${APP_URL}/api/hq/push`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: cookieOf(U.giovanni) },
          body: '{"action":"status"}',
        }),
        ctx,
      );
      expect((await body(r)).result.enabled).toBe(false);
    });
  });

  describe('Aggiorna i connettori (refreshMyConnectors, decisione 377)', () => {
    const jobs = async () =>
      (
        await sim.db.pg.query<{
          id: string;
          payload: Record<string, unknown>;
          target_user_id: string | null;
          status: string;
        }>(
          `select id, payload, target_user_id, status from public.job_queue
           where kind = 'health_check' and workspace_id = $1 and created_by = $2 order by created_at`,
          [WS, U.giovanni],
        )
      ).rows;
    const myDevice = (seen: string | null) =>
      sim.db.pg.query(
        seen === null
          ? `delete from public.devices where user_id = $1 and workspace_id = $2`
          : `update public.devices set last_seen_at = ${seen} where user_id = $1 and workspace_id = $2`,
        [U.giovanni, WS],
      );
    beforeAll(async () => {
      const has = await sim.db.pg.query(
        `select 1 from public.devices where user_id = $1 and workspace_id = $2`,
        [U.giovanni, WS],
      );
      expect(has.rows.length).toBeGreaterThan(0);
    });
    const clean = () =>
      sim.db.pg.query(`delete from public.job_queue where kind = 'health_check' and workspace_id = $1`, [WS]);
    // anche i controlli lasciati da altri test (es. "Testa") contano come "già in coda": si parte da zero
    beforeEach(clean);
    afterEach(clean);

    it('accoda UN job health_check senza connectorId per il mio computer; una seconda richiesta non ne accoda altri', async () => {
      await myDevice('now()');
      const c = cookieOf(U.giovanni);
      const first = await body(await rpc('refreshMyConnectors', [WS], c));
      expect(first.result.state).toBe('queued');
      expect(Date.parse(first.result.startedAt)).not.toBeNaN();
      const rows = await jobs();
      expect(rows).toHaveLength(1);
      expect(rows[0]?.payload).toEqual({});
      expect(rows[0]?.target_user_id).toBe(U.giovanni);
      // doppioni: in coda o in corso, non ne accoda un altro
      const second = await body(await rpc('refreshMyConnectors', [WS], c));
      expect(second.result.state).toBe('already_running');
      expect(await jobs()).toHaveLength(1);
      await sim.db.pg.query(`update public.job_queue set status = 'running' where id = $1`, [rows[0]?.id]);
      expect((await body(await rpc('refreshMyConnectors', [WS], c))).result.state).toBe('already_running');
      expect(await jobs()).toHaveLength(1);
      // finito: se ne può accodare un altro
      await sim.db.pg.query(`update public.job_queue set status = 'succeeded' where id = $1`, [rows[0]?.id]);
      expect((await body(await rpc('refreshMyConnectors', [WS], c))).result.state).toBe('queued');
      expect(await jobs()).toHaveLength(2);
    });

    it('un controllo rimasto in coda da più di 10 minuti (nessun computer lo ha preso) non blocca il nuovo', async () => {
      await myDevice('now()');
      const c = cookieOf(U.giovanni);
      await rpc('refreshMyConnectors', [WS], c);
      await sim.db.pg.query(
        `update public.job_queue set created_at = now() - interval '11 minutes' where kind = 'health_check' and workspace_id = $1`,
        [WS],
      );
      expect((await body(await rpc('refreshMyConnectors', [WS], c))).result.state).toBe('queued');
      expect(await jobs()).toHaveLength(2);
    });

    it('computer spento o non collegato: errore leggibile, nessun job; Viewer: negato', async () => {
      const c = cookieOf(U.giovanni);
      await myDevice(`now() - interval '1 hour'`);
      const off = await body(await rpc('refreshMyConnectors', [WS], c));
      expect(off.error?.code).toBe('blocked');
      expect(off.error?.message).toMatch(/spento/);
      expect(await jobs()).toHaveLength(0);
      const viewer = await body(await rpc('refreshMyConnectors', [WS], cookieOf(U.ospite)));
      expect(viewer.error?.code).toBe('forbidden');
      // ultimo: senza computer (il database di prova non si usa più dopo questo)
      await myDevice(null);
      const none = await body(await rpc('refreshMyConnectors', [WS], c));
      expect(none.error?.code).toBe('blocked');
      expect(none.error?.message).toMatch(/Nessun computer tuo/);
      expect(await jobs()).toHaveLength(0);
    });

    it('argomenti non validi: rifiutati', async () => {
      const c = cookieOf(U.giovanni);
      expect((await rpc('refreshMyConnectors', [], c)).status).toBe(400);
      expect((await rpc('refreshMyConnectors', ['non-un-id'], c)).status).toBe(400);
    });
  });
});
