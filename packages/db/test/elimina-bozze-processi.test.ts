import { buildWorkspaceCatalog, DEMO_USER_IDS, PILOT_CLIENT_ID, WORKSPACE_IDS } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgliteDataStore } from '../src/pglite.ts';
import { errorOf } from './helpers.ts';

/**
 * Eliminare approvazioni e processi (migrazione 20261220003000, decisioni 470-476): chi elimina le bozze e chi no,
 * le bozze in esecuzione restano, cosa succede a ciò che le cita, le run tolte dalla lista ma non dal DB (i costi
 * restano), il feed, il limite al numero e l'isolamento tra agenzie.
 */
const U = DEMO_USER_IDS;
const SP = WORKSPACE_IDS.salesProcess;
const ADMIN = '00000000-0000-4000-8000-0000000000f1';
const EVIL = '00000000-0000-4000-8000-0000000000f2';

let root: PgliteDataStore;
let B: string;
let clientB: string;
let clientSenzaManager: string;

type Row = Record<string, unknown>;
const sql = <T extends Row = Row>(uid: string, q: string, params: unknown[] = []) =>
  root.db.asUser(uid, (tx) => tx.query<T>(q, params)).then((r) => r.rows);
const admin = <T extends Row = Row>(q: string, params: unknown[] = []) =>
  root.db.pg.query<T>(q, params).then((r) => r.rows);

const deleteDrafts = (uid: string, ids: string[], ws: string = SP) =>
  sql<{ draft_id: string; deleted: boolean; reason: string | null }>(
    uid,
    `select * from public.delete_drafts($1, $2::uuid[])`,
    [ws, ids],
  );
const hideRuns = (uid: string, ids: string[], ws: string = SP) =>
  sql<{ run_id: string; hidden: boolean; reason: string | null }>(
    uid,
    `select * from public.hide_runs($1, $2::uuid[])`,
    [ws, ids],
  );

async function draft(
  over: {
    level?: string;
    isPublication?: boolean;
    clientId?: string | null;
    ws?: string;
    title?: string;
  } = {},
): Promise<string> {
  const [r] = await admin<{ id: string }>(
    `insert into public.drafts (workspace_id, client_id, agent_slug, action_id, level, is_publication, title, payload, drive_links)
     values ($1, $2, 'clark-kent', 'richiesta-recensione', $3, $4, $5, '{"testo":"ciao"}', $6::jsonb)
     returning id`,
    [
      over.ws ?? SP,
      over.clientId === undefined ? PILOT_CLIENT_ID : over.clientId,
      over.level ?? 'action',
      over.isPublication ?? false,
      over.title ?? 'Richiesta di recensione',
      JSON.stringify([
        {
          fileId: 'scheda-1',
          name: 'Bozza – Richiesta di recensione.md',
          url: 'https://drive.google.com/file/d/scheda-1/view',
          mimeType: 'text/markdown',
          logicalPath: '06_Report/2026-12',
        },
      ]),
    ],
  );
  return r?.id as string;
}

async function run(
  over: {
    status?: string;
    clientId?: string | null;
    launchedBy?: string | null;
    jobStatus?: string | null;
  } = {},
): Promise<{ runId: string; jobId: string | null }> {
  let jobId: string | null = null;
  if (over.jobStatus) {
    const [j] = await admin<{ id: string }>(
      `insert into public.job_queue (workspace_id, client_id, kind, agent_slug, status, source)
       values ($1, $2, 'agent_run', 'clark-kent', $3, 'manual') returning id`,
      [SP, over.clientId === undefined ? PILOT_CLIENT_ID : over.clientId, over.jobStatus],
    );
    jobId = j?.id as string;
  }
  const [r] = await admin<{ id: string }>(
    `insert into public.runs (workspace_id, client_id, agent_slug, status, launched_by, job_id, cost_estimated_eur, started_at)
     values ($1, $2, 'clark-kent', $3, $4, $5, 0.42, now()) returning id`,
    [
      SP,
      over.clientId === undefined ? PILOT_CLIENT_ID : over.clientId,
      over.status ?? 'succeeded',
      over.launchedBy === undefined ? U.operatore : over.launchedBy,
      jobId,
    ],
  );
  return { runId: r?.id as string, jobId };
}

const exists = async (table: string, id: string) =>
  (await admin(`select 1 from public.${table} where id = $1`, [id])).length === 1;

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

describe('delete_drafts: chi può', () => {
  it('il Capo elimina ogni bozza: in attesa, decisa, finita, di spesa o di pubblicazione', async () => {
    const ids = [
      await draft(),
      await draft({ level: 'spend' }),
      await draft({ isPublication: true }),
      await draft({ clientId: clientSenzaManager }),
    ];
    await admin(`update public.drafts set status = 'rejected', decision_reason = 'no' where id = $1`, [
      ids[0],
    ]);
    const out = await deleteDrafts(U.giovanni, ids);
    expect(out.every((r) => r.deleted)).toBe(true);
    for (const id of ids) expect(await exists('drafts', id)).toBe(false);
  });

  it('il Manager solo i clienti assegnati, mai spese e pubblicazioni', async () => {
    const mia = await draft();
    const senzaCliente = await draft({ clientId: null });
    const spesa = await draft({ level: 'spend' });
    const pubblica = await draft({ isPublication: true });
    const altrui = await draft({ clientId: clientSenzaManager });
    const out = await deleteDrafts(U.socio, [mia, senzaCliente, spesa, pubblica, altrui]);
    const by = Object.fromEntries(out.map((r) => [r.draft_id, r]));
    expect(by[mia]).toMatchObject({ deleted: true, reason: null });
    expect(by[senzaCliente]).toMatchObject({ deleted: true });
    expect(by[spesa]).toMatchObject({ deleted: false, reason: 'Le spese le elimina solo il Capo.' });
    expect(by[pubblica]).toMatchObject({
      deleted: false,
      reason: 'Le pubblicazioni le elimina solo il Capo.',
    });
    expect(by[altrui]).toMatchObject({ deleted: false, reason: 'Il cliente non è assegnato a te.' });
    for (const id of [spesa, pubblica, altrui]) expect(await exists('drafts', id)).toBe(true);
  });

  it('Operatore e Viewer no; nessun accesso diretto con delete', async () => {
    const d = await draft();
    for (const uid of [U.operatore, U.ospite])
      expect(await errorOf(deleteDrafts(uid, [d]))).toMatch(/permesso negato/);
    // le RLS non hanno una policy di delete: un delete diretto non tocca nulla, neanche per il Capo
    await sql(U.giovanni, `delete from public.drafts where id = $1`, [d]);
    expect(await exists('drafts', d)).toBe(true);
  });
});

describe('delete_drafts: bozze in esecuzione', () => {
  it('con la presa in carico in corso la bozza resta, con il motivo; scaduta si elimina', async () => {
    const d = await draft();
    await admin(
      `update public.drafts set status = 'approved', decided_by = $2, decided_at = now(),
         execution_lease_until = now() + interval '5 minutes', execution_attempts = 1 where id = $1`,
      [d, U.giovanni],
    );
    const [r] = await deleteDrafts(U.giovanni, [d]);
    expect(r).toMatchObject({ deleted: false, reason: expect.stringMatching(/in esecuzione adesso/) });
    expect(await exists('drafts', d)).toBe(true);
    await admin(
      `update public.drafts set execution_lease_until = now() - interval '1 minute' where id = $1`,
      [d],
    );
    expect((await deleteDrafts(U.giovanni, [d]))[0]?.deleted).toBe(true);
  });

  it('un job in corso che la usa la tiene; quelli in coda si annullano', async () => {
    const d = await draft();
    const [running] = await admin<{ id: string }>(
      `insert into public.job_queue (workspace_id, client_id, kind, agent_slug, status, source, payload)
       values ($1, $2, 'publish', 'clark-kent', 'running', 'after_approval', $3::jsonb) returning id`,
      [SP, PILOT_CLIENT_ID, JSON.stringify({ draftId: d })],
    );
    expect((await deleteDrafts(U.giovanni, [d]))[0]).toMatchObject({
      deleted: false,
      reason: expect.stringMatching(/Un computer la sta usando/),
    });
    await admin(`update public.job_queue set status = 'succeeded' where id = $1`, [running?.id]);
    const [queued] = await admin<{ id: string }>(
      `insert into public.job_queue (workspace_id, client_id, kind, agent_slug, status, source, payload)
       values ($1, $2, 'automation', 'clark-kent', 'queued', 'after_approval', $3::jsonb) returning id`,
      [SP, PILOT_CLIENT_ID, JSON.stringify({ draftId: d, trigger: 'after_approval' })],
    );
    expect((await deleteDrafts(U.giovanni, [d]))[0]?.deleted).toBe(true);
    const [job] = await admin<{ status: string; last_error: string }>(
      `select status, last_error from public.job_queue where id = $1`,
      [queued?.id],
    );
    expect(job).toEqual({ status: 'cancelled', last_error: 'bozza eliminata' });
  });
});

describe('delete_drafts: cosa succede a ciò che la cita', () => {
  it('feedback e pulsanti Telegram spariscono; costi, file Drive e chat restano senza bozza; Telegram in coda scartato', async () => {
    const d = await draft();
    await admin(
      `insert into public.feedback (workspace_id, draft_id, type, value, given_by) values ($1, $2, 'vote', 4, $3)`,
      [SP, d, U.giovanni],
    );
    const [cost] = await admin<{ id: string }>(
      `insert into public.cost_ledger (workspace_id, draft_id, client_id, service, units, unit, cost_estimated_eur)
       values ($1, $2, $3, 'higgsfield', 1, 'image', 0.5) returning id`,
      [SP, d, PILOT_CLIENT_ID],
    );
    const [file] = await admin<{ id: string }>(
      `insert into public.drive_files (workspace_id, client_id, drive_file_id, name, mime_type, logical_path, url, modified_at, draft_id)
       values ($1, $2, 'scheda-x', 'Bozza.md', 'text/markdown', '06_Report', 'https://drive.google.com/file/d/scheda-x/view', now(), $3)
       returning id`,
      [SP, PILOT_CLIENT_ID, d],
    );
    const [out] = await admin<{ id: string }>(
      `insert into public.telegram_outbox (workspace_id, chat_id, method, intent)
       values ($1, 123, 'send', $2::jsonb) returning id`,
      [SP, JSON.stringify({ type: 'draft_created', draftId: d })],
    );
    await admin(
      `insert into public.telegram_actions (token, workspace_id, kind, draft_id, chat_id, expires_at)
       values ($1, $2, 'draft_approve', $3, 123, now() + interval '1 day')`,
      ['ab'.repeat(16), SP, d],
    );
    expect((await deleteDrafts(U.giovanni, [d]))[0]?.deleted).toBe(true);
    expect(await admin(`select 1 from public.feedback where draft_id = $1`, [d])).toHaveLength(0);
    expect(await admin(`select 1 from public.telegram_actions where draft_id = $1`, [d])).toHaveLength(0);
    expect(await admin(`select draft_id from public.cost_ledger where id = $1`, [cost?.id])).toEqual([
      { draft_id: null },
    ]);
    expect(await admin(`select draft_id from public.drive_files where id = $1`, [file?.id])).toEqual([
      { draft_id: null },
    ]);
    expect(await admin(`select status from public.telegram_outbox where id = $1`, [out?.id])).toEqual([
      { status: 'dropped' },
    ]);
  });

  it('il feed dice chi ha eliminato cosa e tiene i link Drive', async () => {
    const one = await draft({ title: 'Recensione di Mario' });
    await deleteDrafts(U.socio, [one]);
    const [single] = await admin<{
      summary: string;
      type: string;
      actor_user_id: string;
      subject_id: string;
      payload: { drafts: Array<{ driveLinks: unknown[]; title: string }>; driveFilesKept: boolean };
      client_id: string;
    }>(`select * from public.activity_feed where type = 'draft.deleted' and subject_id = $1`, [one]);
    expect(single?.summary).toMatch(/ ha eliminato la bozza di .+: Recensione di Mario$/);
    expect(single?.actor_user_id).toBe(U.socio);
    expect(single?.client_id).toBe(PILOT_CLIENT_ID);
    expect(single?.payload.driveFilesKept).toBe(true);
    expect(single?.payload.drafts[0]?.title).toBe('Recensione di Mario');
    expect(single?.payload.drafts[0]?.driveLinks).toHaveLength(1);

    const many = [await draft(), await draft({ clientId: clientSenzaManager })];
    const before = (await admin(`select 1 from public.activity_feed where type = 'draft.deleted'`)).length;
    await deleteDrafts(U.giovanni, many);
    const rows = await admin<{ summary: string; client_id: string | null; subject_id: string | null }>(
      `select summary, client_id, subject_id from public.activity_feed where type = 'draft.deleted' order by created_at desc`,
    );
    expect(rows.length).toBe(before + 1);
    expect(rows[0]).toMatchObject({ client_id: null, subject_id: null });
    expect(rows[0]?.summary).toMatch(/ha eliminato 2 bozze$/);
    // nessuna eliminata: nessuna voce
    const blocked = await draft({ level: 'spend' });
    await deleteDrafts(U.socio, [blocked]);
    expect((await admin(`select 1 from public.activity_feed where type = 'draft.deleted'`)).length).toBe(
      before + 1,
    );
  });
});

describe('delete_drafts: limite e isolamento', () => {
  it('al massimo 200 id per chiamata; doppioni e lista vuota non sono un errore', async () => {
    const tanti = Array.from(
      { length: 201 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    );
    expect(await errorOf(deleteDrafts(U.giovanni, tanti))).toMatch(/al massimo 200/);
    expect(await deleteDrafts(U.giovanni, [])).toEqual([]);
    const d = await draft();
    const out = await deleteDrafts(U.giovanni, [d, d]);
    expect(out).toHaveLength(1);
  });

  it("una bozza di un'altra agenzia è «non trovata» e resta; in un'agenzia non mia: permesso negato", async () => {
    const theirs = await draft({ ws: B, clientId: clientB });
    expect((await deleteDrafts(U.giovanni, [theirs]))[0]).toMatchObject({
      deleted: false,
      reason: 'Bozza non trovata.',
    });
    expect(await errorOf(deleteDrafts(U.giovanni, [theirs], B))).toMatch(/non fai parte/);
    const mine = await draft();
    expect(await errorOf(deleteDrafts(EVIL, [mine], SP))).toMatch(/non fai parte/);
    expect((await deleteDrafts(EVIL, [mine], B))[0]?.reason).toBe('Bozza non trovata.');
    expect(await exists('drafts', theirs)).toBe(true);
    expect(await exists('drafts', mine)).toBe(true);
  });
});

describe('hide_runs: le run si tolgono dalla lista, non dal DB', () => {
  it('una run finita sparisce dalla lista; costi ed eventi restano', async () => {
    const { runId } = await run();
    await admin(
      `insert into public.run_events (workspace_id, run_id, seq, kind, message) values ($1, $2, 0, 'log', 'ciao')`,
      [SP, runId],
    );
    const [cost] = await admin<{ id: string }>(
      `insert into public.cost_ledger (workspace_id, run_id, client_id, service, units, unit, cost_estimated_eur)
       values ($1, $2, $3, 'claude', 1, 'run', 0.42) returning id`,
      [SP, runId, PILOT_CLIENT_ID],
    );
    expect((await hideRuns(U.giovanni, [runId]))[0]).toMatchObject({ hidden: true, reason: null });
    const [r] = await admin<{
      hidden_at: Date | null;
      hidden_by: string;
      status: string;
      cost_estimated_eur: string;
    }>(`select hidden_at, hidden_by, status, cost_estimated_eur from public.runs where id = $1`, [runId]);
    expect(r?.hidden_at).not.toBeNull();
    expect(r).toMatchObject({ hidden_by: U.giovanni, status: 'succeeded', cost_estimated_eur: '0.4200' });
    expect(await admin(`select 1 from public.run_events where run_id = $1`, [runId])).toHaveLength(1);
    expect(await admin(`select run_id from public.cost_ledger where id = $1`, [cost?.id])).toEqual([
      { run_id: runId },
    ]);
    // di nuovo: niente da fare, nessuna seconda voce nel feed
    const before = (await admin(`select 1 from public.activity_feed where type = 'run.removed'`)).length;
    expect((await hideRuns(U.giovanni, [runId]))[0]?.hidden).toBe(true);
    expect((await admin(`select 1 from public.activity_feed where type = 'run.removed'`)).length).toBe(
      before,
    );
  });

  it('una run in corso no: prima si ferma; con il job annullato si chiude come fermata', async () => {
    const { runId, jobId } = await run({ status: 'running', jobStatus: 'running' });
    expect((await hideRuns(U.giovanni, [runId]))[0]).toMatchObject({
      hidden: false,
      reason: 'È ancora in corso: fermala prima.',
    });
    await sql(U.giovanni, `select * from public.cancel_job($1)`, [jobId]);
    expect((await hideRuns(U.giovanni, [runId]))[0]?.hidden).toBe(true);
    const [r] = await admin<{ status: string; finished_at: Date | null }>(
      `select status, finished_at from public.runs where id = $1`,
      [runId],
    );
    expect(r?.status).toBe('cancelled');
    expect(r?.finished_at).not.toBeNull();
    // senza job e ancora «in corso»: resta (nessuno ha fermato niente)
    const lonely = await run({ status: 'running', jobStatus: null });
    expect((await hideRuns(U.giovanni, [lonely.runId]))[0]?.hidden).toBe(false);
  });

  it('Manager e Operatore: le proprie e i clienti assegnati; Viewer mai', async () => {
    const altrui = await run({ clientId: clientSenzaManager, launchedBy: U.giovanni });
    const propria = await run({ clientId: clientSenzaManager, launchedBy: U.operatore });
    const assegnata = await run({ launchedBy: U.giovanni });
    expect((await hideRuns(U.operatore, [altrui.runId]))[0]?.reason).toBe('Il cliente non è assegnato a te.');
    expect((await hideRuns(U.socio, [altrui.runId]))[0]?.reason).toBe('Il cliente non è assegnato a te.');
    expect((await hideRuns(U.operatore, [propria.runId]))[0]?.hidden).toBe(true);
    expect((await hideRuns(U.socio, [assegnata.runId]))[0]?.hidden).toBe(true);
    expect(await errorOf(hideRuns(U.ospite, [altrui.runId]))).toMatch(/Viewer/);
    expect((await hideRuns(U.giovanni, [altrui.runId]))[0]?.hidden).toBe(true);
  });

  it('un update diretto non nasconde né ripristina; limite di 100; altre agenzie isolate', async () => {
    const { runId } = await run();
    await sql(U.giovanni, `update public.runs set hidden_at = now(), hidden_by = $2 where id = $1`, [
      runId,
      U.giovanni,
    ]);
    expect(await admin(`select hidden_at from public.runs where id = $1`, [runId])).toEqual([
      { hidden_at: null },
    ]);
    await hideRuns(U.giovanni, [runId]);
    await sql(U.giovanni, `update public.runs set hidden_at = null where id = $1`, [runId]);
    expect(
      (await admin<{ hidden_at: Date | null }>(`select hidden_at from public.runs where id = $1`, [runId]))[0]
        ?.hidden_at,
    ).not.toBeNull();

    const tante = Array.from(
      { length: 101 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    );
    expect(await errorOf(hideRuns(U.giovanni, tante))).toMatch(/al massimo 100/);

    const mine = await run();
    expect(await errorOf(hideRuns(EVIL, [mine.runId], SP))).toMatch(/non fai parte/);
    expect((await hideRuns(EVIL, [mine.runId], B))[0]?.reason).toBe('Run non trovata.');
    expect(await admin(`select hidden_at from public.runs where id = $1`, [mine.runId])).toEqual([
      { hidden_at: null },
    ]);
  });

  it('il feed: chi ha tolto quale run, con i costi registrati', async () => {
    const { runId } = await run();
    await hideRuns(U.operatore, [runId]);
    const [row] = await admin<{
      summary: string;
      actor_user_id: string;
      payload: { costsKept: boolean; runs: Array<{ costEstimatedEur: number }> };
    }>(
      `select summary, actor_user_id, payload from public.activity_feed where type = 'run.removed' and subject_id = $1`,
      [runId],
    );
    expect(row?.summary).toMatch(/ha tolto dalla lista la run di /);
    expect(row?.actor_user_id).toBe(U.operatore);
    expect(row?.payload.costsKept).toBe(true);
    expect(row?.payload.runs[0]?.costEstimatedEur).toBe(0.42);
  });
});
