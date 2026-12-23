import {
  buildWorkspaceCatalog,
  type ClientResearchReport,
  DEMO_USER_IDS,
  PILOT_CLIENT_ID,
  type ResearchGhl,
  type ResearchWeb,
  WORKSPACE_IDS,
} from '@hq/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PgliteDataStore } from '../src/pglite.ts';
import { errorOf } from './helpers.ts';

/**
 * Ricerca attiva di un cliente (migrazioni 20261220004200 e 004300, decisione 582): chi la chiede e chi la legge, una
 * sola alla volta, i risultati che scrive solo il computer giusto, la conferma e l'isolamento tra agenzie.
 */
const U = DEMO_USER_IDS;
const SP = WORKSPACE_IDS.salesProcess;
const ADMIN = '00000000-0000-4000-8000-0000000000f1';
const EVIL = '00000000-0000-4000-8000-0000000000f2';
const C = PILOT_CLIENT_ID;

let root: PgliteDataStore;
let clientB: string;
let senzaManager: string;

const as = (uid: string) => root.asUser(uid).clientResearches;
const sql = <T extends Record<string, unknown> = Record<string, unknown>>(
  uid: string,
  q: string,
  params: unknown[] = [],
) => root.db.asUser(uid, (tx) => tx.query<T>(q, params)).then((r) => r.rows);
const admin = <T extends Record<string, unknown> = Record<string, unknown>>(
  q: string,
  params: unknown[] = [],
) => root.db.pg.query<T>(q, params).then((r) => r.rows);

const WEB: ResearchWeb = {
  status: 'ok',
  message: 'Controlla se è giusto.',
  findings: [
    {
      id: 'website',
      field: 'website',
      value: 'https://www.cliente.example',
      url: null,
      source: 'https://www.cliente.example',
      confidence: 'alta',
    },
    {
      id: 'service-1',
      field: 'service',
      value: 'Consulenza',
      url: null,
      source: 'https://www.cliente.example/servizi',
      confidence: 'alta',
    },
  ],
  companies: [],
};
const GHL: ResearchGhl = {
  status: 'ok',
  message: 'Letto.',
  work: {
    locationId: 'loc_demo_001',
    locationName: 'Cliente',
    sections: [{ kind: 'workflow', count: 3, active: 2, names: ['Benvenuto'] }],
    contacts: 10,
    openDeals: 2,
    wonDeals: null,
    readAt: '2026-12-23T10:00:00.000Z',
  },
  locations: [],
};
const jobOf = async (id: string | null) =>
  (
    await admin<{ status: string; kind: string }>(
      `select status::text, kind::text, payload, target_user_id, created_by, required_capabilities, max_attempts
     from public.job_queue where id = $1`,
      [id],
    )
  )[0];
const feed = () =>
  admin<{ summary: string }>(
    `select summary from public.activity_feed where type = 'client.research_done' and client_id = $1 order by created_at`,
    [C],
  ).then((r) => r.map((x) => x.summary));

beforeAll(async () => {
  root = await PgliteDataStore.create();
  await admin(
    `insert into auth.users (id, email, email_confirmed_at) values
       ($1, 'admin@piattaforma.example', now()), ($2, 'evil@agenzia-b.example', now())`,
    [ADMIN, EVIL],
  );
  await admin(`insert into private.platform_admins (user_id) values ($1)`, [ADMIN]);
  const [ws] = await sql<{ id: string }>(
    ADMIN,
    `select id from public.platform_create_workspace('Agenzia B', 'agenzia-b', $1::jsonb, 'evil@agenzia-b.example', 'Capo B')`,
    [JSON.stringify(buildWorkspaceCatalog())],
  );
  const [inv] = await sql<{ id: string }>(EVIL, `select * from public.list_my_invites()`);
  await sql(EVIL, `select * from public.accept_workspace_invite($1)`, [inv?.id]);
  const create = async (uid: string, workspaceId: string, name: string) => {
    const [c] = await sql<{ id: string }>(
      uid,
      `select id from public.create_client($1, $2, null, null, null, null, '[]'::jsonb, null, '{}'::uuid[])`,
      [workspaceId, name],
    );
    return c?.id as string;
  };
  clientB = await create(EVIL, ws?.id as string, 'Cliente di B');
  senzaManager = await create(U.giovanni, SP, 'Cliente senza Manager');
}, 120_000);
afterAll(() => root.db.close());
beforeEach(async () => {
  await admin(`delete from public.client_researches`);
  await admin(`delete from public.activity_feed where type like 'client.research%'`);
});

describe('chi la chiede', () => {
  it('il Capo e il Manager del cliente; il lavoro va al loro computer', async () => {
    const r = await as(U.socio).enqueue({ clientId: C, hint: '  Roma, zona Prati  ' });
    expect(r).toMatchObject({
      workspaceId: SP,
      requestedBy: U.socio,
      scope: 'tutto',
      hint: 'Roma, zona Prati',
      phase: 'in_coda',
      web: null,
      ghl: null,
    });
    expect(await jobOf(r.jobId)).toMatchObject({
      status: 'queued',
      kind: 'client_research',
      payload: { requestId: r.requestId },
      target_user_id: U.socio,
      required_capabilities: ['claude'],
      max_attempts: 1,
    });
    expect((await as(U.giovanni).enqueue({ clientId: senzaManager })).requestedBy).toBe(U.giovanni);
  });

  it('nessun altro: né chi non segue il cliente, né chi esegue o guarda, né un’altra agenzia', async () => {
    for (const [uid, client] of [
      [U.operatore, C],
      [U.ospite, C],
      [U.socio, senzaManager],
      [EVIL, C],
      [U.giovanni, clientB],
    ] as const)
      expect(await errorOf(as(uid).enqueue({ clientId: client })), uid).toMatch(/permesso negato/);
    expect(await errorOf(as(U.giovanni).enqueue({ clientId: C, hint: 'x'.repeat(201) }))).toMatch(
      /troppo lungo/,
    );
  });

  it('si legge solo con gli stessi permessi e non si scrive a mano', async () => {
    await as(U.giovanni).enqueue({ clientId: C });
    expect((await as(U.socio).get(C))?.clientId).toBe(C);
    expect(await as(U.giovanni).list(SP)).toHaveLength(1);
    for (const uid of [U.operatore, U.ospite, EVIL]) {
      expect(await as(uid).get(C), uid).toBeNull();
      expect(await as(uid).list(SP), uid).toEqual([]);
    }
    expect(
      await errorOf(
        sql(U.giovanni, `update public.client_researches set phase = 'fatto' where client_id = $1`, [C]),
      ),
    ).toMatch(/permission denied/);
  });
});

describe('una sola alla volta', () => {
  it('in coda si rifà con l’indizio nuovo, partita resta quella', async () => {
    const a = await as(U.giovanni).enqueue({ clientId: C });
    const b = await as(U.giovanni).enqueue({ clientId: C, hint: 'Bologna' });
    expect(b.requestId).not.toBe(a.requestId);
    expect((await jobOf(a.jobId))?.status).toBe('cancelled');
    expect(b.phase).toBe('in_coda');
    await as(U.giovanni).report(C, b.requestId, { phase: 'cerco_web' });
    const c = await as(U.socio).enqueue({ clientId: C });
    expect(c).toMatchObject({ requestId: b.requestId, phase: 'cerco_web' });
    expect((await as(U.giovanni).enqueue({ clientId: C, scope: 'ghl' })).requestId).toBe(b.requestId);
    // un indizio nuovo a ricerca partita la rifà: chi scrive l'ha capito meglio del computer
    const d = await as(U.giovanni).enqueue({ clientId: C, hint: 'Milano' });
    expect(d.requestId).not.toBe(b.requestId);
    expect(await errorOf(as(U.giovanni).report(C, b.requestId, { phase: 'fatto', web: WEB }))).toMatch(
      /già chiusa/,
    );
  });

  it('se il computer non risponde lo dice; annullata resta annullata', async () => {
    const a = await as(U.giovanni).enqueue({ clientId: C });
    await admin(`update public.job_queue set status = 'failed' where id = $1`, [a.jobId]);
    expect(await as(U.giovanni).get(C)).toMatchObject({
      phase: 'errore',
      error: expect.stringMatching(/computer HQ/),
    });
    const b = await as(U.giovanni).enqueue({ clientId: C });
    expect((await as(U.socio).cancel(C)).phase).toBe('annullato');
    expect((await jobOf(b.jobId))?.status).toBe('cancelled');
    expect((await as(U.giovanni).get(C))?.error).toBeNull();
  });
});

describe('risultati e conferma', () => {
  const done = async (update: Partial<ClientResearchReport> = {}) => {
    const r = await as(U.giovanni).enqueue({ clientId: C });
    await as(U.giovanni).report(C, r.requestId, { phase: 'cerco_web', ghl: GHL });
    return as(U.giovanni).report(C, r.requestId, { phase: 'fatto', web: WEB, ...update });
  };

  it('li scrive solo il computer di chi ha chiesto; alla fine una riga in cronologia', async () => {
    const r = await as(U.giovanni).enqueue({ clientId: C });
    expect(await errorOf(as(U.socio).report(C, r.requestId, { phase: 'fatto', web: WEB }))).toMatch(
      /permesso negato/,
    );
    const d = await done();
    expect(d).toMatchObject({ phase: 'fatto', web: WEB, ghl: GHL, webReviewedAt: null });
    expect(d.finishedAt).not.toBeNull();
    expect(await feed()).toEqual([expect.stringMatching(/^Ricerca su .+ finita: 2 dati da confermare$/)]);
    expect(await errorOf(as(U.giovanni).report(C, d.requestId, { phase: 'fatto' }))).toMatch(/già chiusa/);
  });

  it('un risultato malformato non entra nemmeno chiamando il database a mano', async () => {
    const r = await as(U.giovanni).enqueue({ clientId: C });
    const bad = [
      { ...WEB, status: 'boh' },
      { ...WEB, findings: [{ ...WEB.findings[0], source: 'javascript:alert(1)' }] },
      { ...WEB, findings: [{ ...WEB.findings[0], value: 'riga\nriga' }] },
      { ...WEB, findings: 'x' },
    ];
    for (const web of bad)
      expect(
        await errorOf(
          sql(U.giovanni, `select public.report_client_research($1, $2, 'fatto', $3::jsonb)`, [
            C,
            r.requestId,
            JSON.stringify(web),
          ]),
        ),
      ).toMatch(/non valido/);
  });

  it('la conferma la dà chi segue il cliente, una volta, sulla ricerca che ha davanti', async () => {
    const d = await done();
    for (const uid of [U.operatore, U.ospite, EVIL])
      expect(await errorOf(as(uid).review(C, d.requestId)), uid).toMatch(/permesso negato/);
    const ok = await as(U.socio).review(C, d.requestId);
    expect(ok.webReviewedBy).toBe(U.socio);
    expect((await as(U.giovanni).review(C, d.requestId)).webReviewedBy).toBe(U.socio);
    const next = await as(U.giovanni).enqueue({ clientId: C });
    expect(next).toMatchObject({ web: null, webReviewedAt: null, ghl: GHL });
    expect(await errorOf(as(U.giovanni).review(C, d.requestId))).toMatch(/nuova ricerca/);
  });

  it('rileggere solo GoHighLevel non tocca i dati del web né la conferma', async () => {
    const d = await done();
    await as(U.giovanni).review(C, d.requestId);
    const g = await as(U.giovanni).enqueue({ clientId: C, scope: 'ghl' });
    expect(g).toMatchObject({ scope: 'ghl', web: WEB, ghl: GHL });
    expect(g.webReviewedAt).not.toBeNull();
    await as(U.giovanni).report(C, g.requestId, { phase: 'fatto', ghl: GHL });
    expect((await feed()).at(-1)).toMatch(/^Letto il lavoro già fatto in GoHighLevel per /);
  });

  it('un errore si può spiegare e non scrive in cronologia', async () => {
    const r = await as(U.giovanni).enqueue({ clientId: C });
    const e = await as(U.giovanni).report(C, r.requestId, { phase: 'errore', error: 'Claude Code non c’è.' });
    expect(e).toMatchObject({ phase: 'errore', error: 'Claude Code non c’è.' });
    expect(await feed()).toEqual([]);
  });
});
