import {
  buildWorkspaceCatalog,
  DEMO_USER_IDS,
  PILOT_CLIENT_ID,
  RunnerRefusal,
  recordExecutionRefusal,
  WORKSPACE_IDS,
} from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgliteDataStore } from '../src/pglite.ts';
import { errorOf } from './helpers.ts';

/**
 * Esecuzione dopo l'ok (migrazione 20261220003100, decisione 477): chi può mettere in coda l'esecuzione di una bozza
 * approvata, una volta sola, solo per bozze eseguibili (mcp o browser), isolamento tra agenzie, conferma di spesa.
 */
const U = DEMO_USER_IDS;
const SP = WORKSPACE_IDS.salesProcess;
const ADMIN = '00000000-0000-4000-8000-0000000000e1';
const EVIL = '00000000-0000-4000-8000-0000000000e2';

let root: PgliteDataStore;
let B: string;
let clientB: string;
let clientSenzaManager: string;

const admin = <T extends Record<string, unknown> = Record<string, unknown>>(
  q: string,
  params: unknown[] = [],
) => root.db.pg.query<T>(q, params).then((r) => r.rows);
const sql = <T extends Record<string, unknown> = Record<string, unknown>>(
  uid: string,
  q: string,
  params: unknown[] = [],
) => root.db.asUser(uid, (tx) => tx.query<T>(q, params)).then((r) => r.rows);

const MCP = { mcp: { operationId: 'create-tag', params: { body: { name: '[HQ] Lead' } } } };
const BROWSER = {
  browser: {
    domain: 'adsmanager.facebook.com',
    effect: 'Mette in pausa un annuncio',
    steps: [{ kind: 'open', url: 'https://adsmanager.facebook.com/adsmanager/manage/ads' }],
  },
};

async function draft(input: {
  workspaceId?: string;
  clientId?: string | null;
  agent?: string;
  action?: string;
  level?: 'draft' | 'action' | 'spend';
  status?: 'pending' | 'approved' | 'edited' | 'executed';
  publication?: boolean;
  payload?: Record<string, unknown>;
}): Promise<string> {
  const rows = await admin<{ id: string }>(
    `insert into public.drafts (workspace_id, client_id, agent_slug, action_id, level, is_publication, title, payload, status)
     values ($1, $2, $3, $4, $5, $6, 'Bozza da eseguire', $7::jsonb, $8) returning id`,
    [
      input.workspaceId ?? SP,
      input.clientId === undefined ? PILOT_CLIENT_ID : input.clientId,
      input.agent ?? 'giovanni',
      input.action ?? 'configura-crm',
      input.level ?? 'action',
      input.publication ?? false,
      JSON.stringify(input.payload ?? MCP),
      input.status ?? 'approved',
    ],
  );
  return rows[0]?.id as string;
}

const enqueue = (uid: string, draftId: string, caps: string[] = ['ghl']) =>
  sql<{ id: string }>(uid, `select public.enqueue_draft_execution($1, $2::text[]) as id`, [
    draftId,
    caps,
  ]).then((r) => r[0]?.id as string);

beforeAll(async () => {
  root = await PgliteDataStore.create();
  await root.db.pg.query(
    `insert into auth.users (id, email, email_confirmed_at) values
       ($1, 'admin@piattaforma.example', now()), ($2, 'evil@agenzia-b.example', now())`,
    [ADMIN, EVIL],
  );
  await root.db.pg.query(`insert into private.platform_admins (user_id) values ($1)`, [ADMIN]);
  const created = await root.db.asUser(ADMIN, (tx) =>
    tx.query(
      `select id from public.platform_create_workspace('Agenzia B', 'agenzia-b', $1::jsonb, 'evil@agenzia-b.example', 'Capo B')`,
      [JSON.stringify(buildWorkspaceCatalog())],
    ),
  );
  B = (created.rows[0] as { id: string }).id;
  const [inv] = await sql<{ id: string }>(EVIL, `select * from public.list_my_invites()`);
  await sql(EVIL, `select * from public.accept_workspace_invite($1)`, [inv?.id]);
  const cb = await sql<{ id: string }>(EVIL, `select id from public.create_client($1, 'Cliente di B')`, [B]);
  clientB = cb[0]?.id as string;
  const cs = await sql<{ id: string }>(
    U.giovanni,
    `select id from public.create_client($1, 'Cliente senza manager', null, null, null, null, '[]'::jsonb, null, '{}'::uuid[])`,
    [SP],
  );
  clientSenzaManager = cs[0]?.id as string;
}, 60_000);
afterAll(async () => {
  await root.close();
});

describe('esecuzione dopo l’ok: un job per bozza approvata', () => {
  it('il Capo mette in coda un agent_run manuale con approvedDraftId, chiave execute:<id> e capacità', async () => {
    const id = await draft({});
    const job = await enqueue(U.giovanni, id, ['ghl']);
    const [row] = await admin<Record<string, unknown>>(`select * from public.job_queue where id = $1`, [job]);
    expect(row).toMatchObject({
      kind: 'agent_run',
      source: 'manual',
      agent_slug: 'giovanni',
      client_id: PILOT_CLIENT_ID,
      dedupe_key: `execute:${id}`,
      max_attempts: 1,
      created_by: U.giovanni,
      status: 'queued',
    });
    expect(row?.payload).toEqual({ approvedDraftId: id });
    expect(row?.required_capabilities).toEqual(['claude', 'ghl']);
  });

  it('niente doppioni: un secondo ok (o un doppio clic) restituisce lo stesso job', async () => {
    const id = await draft({ status: 'edited' });
    const a = await enqueue(U.giovanni, id);
    const b = await enqueue(U.giovanni, id);
    expect(b).toBe(a);
    const n = await admin<{ n: number }>(
      `select count(*)::int as n from public.job_queue where dedupe_key = $1`,
      [`execute:${id}`],
    );
    expect(n[0]?.n).toBe(1);
  });

  it('il piano del browser è eseguibile come la chiamata mcp', async () => {
    const id = await draft({ agent: 'oliver-queen', action: 'pausa-annunci', payload: BROWSER });
    expect(await enqueue(U.giovanni, id, ['browser'])).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('bozze non approvate, senza azione o senza chiamata eseguibile: rifiutate', async () => {
    expect(await errorOf(enqueue(U.giovanni, await draft({ status: 'pending' })))).toMatch(/non è approvata/);
    expect(await errorOf(enqueue(U.giovanni, await draft({ status: 'executed' })))).toMatch(
      /non è approvata/,
    );
    expect(await errorOf(enqueue(U.giovanni, await draft({ level: 'draft' })))).toMatch(/azione da eseguire/);
    expect(await errorOf(enqueue(U.giovanni, await draft({ payload: { riepilogo: 'a mano' } })))).toMatch(
      /si esegue a mano/,
    );
    expect(await errorOf(enqueue(U.giovanni, await draft({ payload: { ...MCP, ...BROWSER } })))).toMatch(
      /sia la chiamata sia il piano/,
    );
    expect(await errorOf(enqueue(U.giovanni, await draft({}), ['GHL; drop']))).toMatch(/capacità non valida/);
  });
});

describe('riprova e generazioni (decisioni 554 e 560)', () => {
  const IMAGES = {
    servizio: 'muapi',
    modello: 'nano-banana-2',
    generazioni: [{ variante: 'V1', formato: '1080x1350', prompt: 'Sala pesi' }],
  };
  const images = (over: Parameters<typeof draft>[0] = {}) =>
    draft({ agent: 'tony-stark', action: 'creativita-statiche', level: 'spend', payload: IMAGES, ...over });
  const jobRow = async (id: string) =>
    (await admin<Record<string, unknown>>(`select * from public.job_queue where id = $1`, [id]))[0];
  const close = (job: string, status = 'failed') =>
    admin(`update public.job_queue set status = $2::public.job_status where id = $1`, [job, status]);
  const patch = (id: string, set: string) => admin(`update public.drafts set ${set} where id = $1`, [id]);

  it('le immagini le prende un computer che sa generare, senza Claude, con la conferma del Capo', async () => {
    const job = await jobRow(await enqueue(U.giovanni, await images(), []));
    expect(job?.required_capabilities).toEqual(['media']);
    expect(job?.payload).toMatchObject({ spendConfirmedBy: U.giovanni });
    expect(await errorOf(enqueue(U.socio, await images(), []))).toMatch(/solo il Capo/);
  });

  it.each([
    ['un altro servizio', { ...IMAGES, servizio: 'higgsfield' }],
    ['nessuna generazione', { ...IMAGES, generazioni: [] }],
    ['generazioni non leggibili', { ...IMAGES, generazioni: 'V1' }],
    ['una bozza vecchia, senza prompt', { servizio: 'muapi', immagini: 3 }],
  ])('%s: si fa a mano', async (_name, payload) => {
    expect(await errorOf(enqueue(U.giovanni, await images({ payload }), []))).toMatch(/si esegue a mano/);
  });

  it('le generazioni valgono solo per una spesa', async () => {
    expect(await errorOf(enqueue(U.giovanni, await images({ level: 'action' }), []))).toMatch(/a mano/);
  });

  it('dopo un errore, o un computer che non c’era, si rimette in coda: un lavoro nuovo, uno solo aperto', async () => {
    const id = await images();
    const first = await enqueue(U.giovanni, id, []);
    await close(first);
    await patch(id, `status = 'failed', execution_attempts = 1`);
    const second = await enqueue(U.giovanni, id, []);
    expect(second).not.toBe(first);
    expect(await enqueue(U.giovanni, id, [])).toBe(second);
    expect((await jobRow(second))?.dedupe_key).toBe(`execute:${id}:2`);
    await close(second, 'succeeded');
    const [a, b] = await Promise.all([enqueue(U.giovanni, id, []), enqueue(U.giovanni, id, [])]);
    expect(a).toBe(b);
  });

  it('mai se non si sa com’è andata, e mai oltre i tentativi', async () => {
    const doubt = await images();
    await patch(doubt, `status = 'failed', execution_attempts = 1, execution_unverified_at = now()`);
    expect(await errorOf(enqueue(U.giovanni, doubt, []))).toMatch(/prima il Capo controlla/);
    const post = await draft({ publication: true });
    await patch(post, `status = 'failed', execution_attempts = 3`);
    expect(await errorOf(enqueue(U.giovanni, post))).toMatch(/tentativi .* finiti/);
    const action = await draft({});
    await patch(action, `status = 'failed', execution_attempts = 3`);
    expect(await enqueue(U.giovanni, action)).toMatch(/^[0-9a-f-]{36}$/);
    // e una persona la può ancora segnare come fatta
    expect((await root.asUser(U.giovanni).drafts.claimExecution(action))?.executionAttempts).toBe(4);
  });
});

describe('esecuzione dopo l’ok: chi può', () => {
  it('il Manager sì sulle azioni del cliente che segue, no su un cliente che non segue', async () => {
    expect(await enqueue(U.socio, await draft({}))).toMatch(/^[0-9a-f-]{36}$/);
    expect(await errorOf(enqueue(U.socio, await draft({ clientId: clientSenzaManager })))).toMatch(
      /permesso negato/,
    );
  });

  it('spese e pubblicazioni solo il Capo; la spesa porta la sua conferma', async () => {
    const spend = await draft({
      agent: 'oliver-queen',
      action: 'ribilanciamento-budget',
      level: 'spend',
      payload: BROWSER,
    });
    expect(await errorOf(enqueue(U.socio, spend, ['browser']))).toMatch(/solo il Capo/);
    const job = await enqueue(U.giovanni, spend, ['browser']);
    const [row] = await admin<{ payload: unknown }>(`select payload from public.job_queue where id = $1`, [
      job,
    ]);
    expect(row?.payload).toEqual({ approvedDraftId: spend, spendConfirmedBy: U.giovanni });
    const pub = await draft({ agent: 'giovanni', action: 'attiva-pubblica', publication: true });
    expect(await errorOf(enqueue(U.socio, pub))).toMatch(/solo il Capo/);
    expect(await enqueue(U.giovanni, pub)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('Operatore e Viewer no', async () => {
    const id = await draft({});
    for (const uid of [U.operatore, U.ospite])
      expect(await errorOf(enqueue(uid, id)), uid).toMatch(/permesso negato/);
  });

  it('isolamento tra agenzie: nessuno mette in coda una bozza di un’altra agenzia', async () => {
    const mine = await draft({});
    expect(await errorOf(enqueue(EVIL, mine))).toMatch(/permesso negato/);
    const theirs = await draft({ workspaceId: B, clientId: clientB });
    expect(await errorOf(enqueue(U.giovanni, theirs))).toMatch(/permesso negato/);
    expect(await enqueue(EVIL, theirs)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('lo store espone la RPC: enqueueExecution come la persona', async () => {
    const id = await draft({});
    const job = await root.asUser(U.giovanni).drafts.enqueueExecution?.(id, ['ghl']);
    expect(job).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('una run di esecuzione rifiutata prima di partire chiude la bozza come non eseguita e lo dice nel feed', async () => {
    const id = await draft({ agent: 'oliver-queen', action: 'pausa-annunci', payload: BROWSER });
    const store = root.asUser(U.giovanni);
    await recordExecutionRefusal(
      store,
      { workspaceId: SP, clientId: PILOT_CLIENT_ID, agentSlug: 'oliver-queen' },
      id,
      new RunnerRefusal('meta_account_missing', 'aggancia l’ad account al cliente e rilancia'),
    );
    const d = await store.drafts.get(id);
    expect(d).toMatchObject({ status: 'failed' });
    expect(d?.executionResult).toMatchObject({ nonPartita: true, codice: 'meta_account_missing' });
    const feed = await store.collaboration.listActivity(SP, { limit: 10 });
    expect(
      feed.some(
        (a) => a.type === 'draft.execution_failed' && a.subject?.id === id && /Motivo/.test(a.summary),
      ),
    ).toBe(true);
  });
});

describe('esecuzione dopo l’ok e bozze eliminate (decisioni 470-477)', () => {
  const elimina = (uid: string, ids: string[]) =>
    sql<{ draft_id: string; deleted: boolean; reason: string | null }>(
      uid,
      `select * from public.delete_drafts($1, $2::uuid[])`,
      [SP, ids],
    );
  const statoJob = (job: string) =>
    admin<{ status: string; last_error: string | null }>(
      `select status, last_error from public.job_queue where id = $1`,
      [job],
    ).then((r) => r[0]);

  it('eliminare una bozza approvata annulla la sua esecuzione in coda', async () => {
    const id = await draft({});
    const job = await enqueue(U.giovanni, id);
    const [r] = await elimina(U.giovanni, [id]);
    expect(r).toMatchObject({ draft_id: id, deleted: true });
    expect(await statoJob(job)).toEqual({ status: 'cancelled', last_error: 'bozza eliminata' });
  });

  it('mai mentre un computer la sta eseguendo: la bozza resta e il job continua', async () => {
    const id = await draft({});
    const job = await enqueue(U.giovanni, id);
    await admin(`update public.job_queue set status = 'running' where id = $1`, [job]);
    expect(await errorOf(elimina(U.giovanni, [id]))).toMatch(/in esecuzione adesso/);
    const rimasta = await admin(`select id from public.drafts where id = $1`, [id]);
    expect(rimasta).toHaveLength(1);
    expect((await statoJob(job))?.status).toBe('running');
  });
});

describe('conferma di spesa di un SMS (decisione 534)', () => {
  const enqueueSms = async (uid: string, confirm: boolean) => {
    const id = await draft({ agent: 'clark-kent', action: 'richiesta-recensione' });
    const rows = await sql<{ id: string }>(
      uid,
      `select public.enqueue_draft_execution($1, $2::text[], $3) as id`,
      [id, ['ghl'], confirm],
    );
    const [job] = await admin<{ payload: { spendConfirmedBy?: string } }>(
      `select payload from public.job_queue where id = $1`,
      [rows[0]?.id],
    );
    return job?.payload.spendConfirmedBy ?? null;
  };

  it('la porta nel job solo il Capo che ha visto il costo', async () => {
    expect(await enqueueSms(U.giovanni, true)).toBe(U.giovanni);
    expect(await enqueueSms(U.giovanni, false)).toBeNull();
    expect(await enqueueSms(U.socio, true)).toBeNull();
  });
});
