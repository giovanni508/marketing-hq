import { buildWorkspaceCatalog, DEMO_USER_IDS, WORKSPACE_IDS } from '@hq/core';
import { devices } from '@hq/core/fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgliteDataStore } from '../src/pglite.ts';
import { errorOf } from './helpers.ts';

/**
 * Correzioni della revisione di produzione (migrazioni 20261220001400-001800, decisioni 311-321): inviti accettati solo
 * dalla persona, una risorsa esterna a una sola agenzia, coda solo con RPC, storico (appartenenza, job morti, bucket,
 * nomi di file), inventario dei computer, stato dell'agenzia e lezioni.
 */
const U = DEMO_USER_IDS;
const SP = WORKSPACE_IDS.salesProcess;
const ADMIN = '00000000-0000-4000-8000-0000000000f1';
const EVIL = '00000000-0000-4000-8000-0000000000f2';
const OSPITE = '00000000-0000-4000-8000-0000000000f3';
const NV = '00000000-0000-4000-8000-0000000000f4';
const PC_CAPO = devices.find((d) => d.userId === U.giovanni && d.workspaceId === SP)!.id;
const PC_SOCIO = devices.find((d) => d.userId === U.socio)!.id;
const sha = (n: number) => n.toString(16).padStart(64, '0');
const ROOT = '1RadiceDriveDiSalesProcess';

let root: PgliteDataStore;
let X: string; // l'agenzia di "evil"
let clientSP: string;

const capo = () => root.asUser(U.giovanni);
const manager = () => root.asUser(U.socio);
const evil = () => root.asUser(EVIL);
const sql = <T extends Record<string, unknown> = Record<string, unknown>>(
  uid: string,
  q: string,
  params: unknown[] = [],
) => root.db.asUser(uid, (tx) => tx.query<T>(q, params)).then((r) => r.rows);
const asAdmin = (q: string, params: unknown[] = []) => root.db.asUser(ADMIN, (tx) => tx.query(q, params));
const setStatus = (ws: string, status: 'active' | 'suspended') =>
  asAdmin(`select public.platform_set_workspace_status($1, $2, $3)`, [
    ws,
    status,
    status === 'suspended' ? 'prova' : null,
  ]);

beforeAll(async () => {
  root = await PgliteDataStore.create();
  await root.db.pg.query(
    `insert into auth.users (id, email, email_confirmed_at) values
       ($1, 'admin@piattaforma.example', now()), ($2, 'evil@agenzia-x.example', now()),
       ($3, 'ospite@esempio.example', now()), ($4, 'nonverificata@esempio.example', null)`,
    [ADMIN, EVIL, OSPITE, NV],
  );
  await root.db.pg.query(`insert into private.platform_admins (user_id) values ($1)`, [ADMIN]);
  // il cliente di Sales Process (A) con Drive, Location GHL, Dropbox e Meta
  const c = await capo().clients.createNew({
    workspaceId: SP,
    name: 'Cliente di Sales Process',
    accounts: [
      { service: 'ghl', kind: 'location', externalId: 'LocAbc123' },
      { service: 'meta-ads', kind: 'ad_account', externalId: 'act_998877' },
      { service: 'dropbox', kind: 'folder', externalId: '/clienti/sales-process' },
    ],
    driveFolderUrl: `https://drive.google.com/drive/folders/${ROOT}`,
    assigneeUserIds: [U.socio],
  });
  clientSP = c.id;
  // il super admin crea l'agenzia X con Capo "evil"; evil accetta il proprio invito
  const created = await asAdmin(
    `select id from public.platform_create_workspace('Agenzia X', 'agenzia-x', $1::jsonb, 'evil@agenzia-x.example', 'Evil')`,
    [JSON.stringify(buildWorkspaceCatalog())],
  );
  X = (created.rows[0] as { id: string }).id;
  const [inv] = await sql<{ id: string }>(EVIL, `select * from public.list_my_invites()`);
  await sql(EVIL, `select * from public.accept_workspace_invite($1)`, [inv?.id]);
}, 60_000);
afterAll(async () => {
  await root.close();
});

describe('inviti: nessuno entra da solo', () => {
  it('evil invita l’email di Giovanni: Giovanni NON entra finché non accetta; vede solo nome, ruolo, chi invita', async () => {
    const giovanniEmail = (
      await root.db.pg.query<{ email: string }>(`select email from auth.users where id = $1`, [U.giovanni])
    ).rows[0]!.email;
    const inv = await evil().workspaces.invite({ workspaceId: X, email: giovanniEmail, role: 'capo' });
    // nessuna chiamata dell'app lo fa entrare: né la lista dei workspace né i dati
    const mine = await sql<{ id: string }>(U.giovanni, `select id from public.workspaces`);
    expect(mine.map((w) => w.id)).not.toContain(X);
    expect(await capo().workspaces.acceptMyInvites()).toEqual([]);
    expect((await capo().workspaces.listMine()).map((w) => w.id)).not.toContain(X);
    const seen = await sql<Record<string, unknown>>(U.giovanni, `select * from public.list_my_invites()`);
    expect(seen).toHaveLength(1);
    expect(Object.keys(seen[0] ?? {}).sort()).toEqual(
      ['created_at', 'expires_at', 'id', 'invited_by_name', 'role', 'workspace_id', 'workspace_name'].sort(),
    );
    expect(seen[0]).toMatchObject({ workspace_name: 'Agenzia X', role: 'capo', invited_by_name: 'Evil' });
    // gli altri membri di A non vedono l'invito di un altro
    expect(await sql(U.socio, `select * from public.list_my_invites()`)).toEqual([]);
    // un'altra persona non può accettare (né scoprire) l'invito di Giovanni
    expect(await errorOf(sql(U.socio, `select * from public.accept_workspace_invite($1)`, [inv.id]))).toMatch(
      /non trovato o non più valido/,
    );
    expect(await errorOf(sql(U.socio, `select public.decline_workspace_invite($1)`, [inv.id]))).toMatch(
      /non trovato o non più valido/,
    );
    // e il vecchio ingresso automatico non esiste più
    expect(await errorOf(sql(U.giovanni, `select * from public.accept_workspace_invites()`))).toMatch(
      /does not exist/,
    );
    // se Giovanni accetta, entra con quel ruolo
    const [m] = await sql<{ workspace_id: string; role: string }>(
      U.giovanni,
      `select * from public.accept_workspace_invite($1)`,
      [inv.id],
    );
    expect(m).toMatchObject({ workspace_id: X, role: 'capo' });
    expect((await capo().workspaces.listMine()).map((w) => w.id)).toContain(X);
    // un invito accettato non si riusa
    expect(
      await errorOf(sql(U.giovanni, `select * from public.accept_workspace_invite($1)`, [inv.id])),
    ).toMatch(/non trovato o non più valido/);
  });

  it('rifiuta: sparisce e lo vede il feed dell’agenzia; scaduto o di un’agenzia sospesa non si accetta', async () => {
    const a = await evil().workspaces.invite({
      workspaceId: X,
      email: 'ospite@esempio.example',
      role: 'viewer',
    });
    await sql(OSPITE, `select public.decline_workspace_invite($1)`, [a.id]);
    expect(await sql(OSPITE, `select * from public.list_my_invites()`)).toEqual([]);
    const feed = await root.db.pg.query<{ n: number }>(
      `select count(*)::int as n from public.activity_feed where workspace_id = $1 and type = 'member.invite_declined'`,
      [X],
    );
    expect(feed.rows[0]?.n).toBe(1);

    const b = await evil().workspaces.invite({
      workspaceId: X,
      email: 'ospite@esempio.example',
      role: 'viewer',
    });
    await root.db.pg.query(
      `update public.workspace_invites set expires_at = now() - interval '1 minute' where id = $1`,
      [b.id],
    );
    expect(await sql(OSPITE, `select * from public.list_my_invites()`)).toEqual([]);
    expect(await errorOf(sql(OSPITE, `select * from public.accept_workspace_invite($1)`, [b.id]))).toMatch(
      /non più valido/,
    );
    // agenzia sospesa: l'invito non si vede né si accetta
    await evil().workspaces.revokeInvite(b.id);
    const d = await evil().workspaces.invite({
      workspaceId: X,
      email: 'ospite@esempio.example',
      role: 'viewer',
    });
    await setStatus(X, 'suspended');
    expect(await sql(OSPITE, `select * from public.list_my_invites()`)).toEqual([]);
    expect(await errorOf(sql(OSPITE, `select * from public.accept_workspace_invite($1)`, [d.id]))).toMatch(
      /non più valido/,
    );
    await setStatus(X, 'active');
    expect(await sql(OSPITE, `select * from public.list_my_invites()`)).toHaveLength(1);
  });

  it('senza email verificata non si vede né si accetta nulla', async () => {
    const inv = await evil().workspaces.invite({
      workspaceId: X,
      email: 'nonverificata@esempio.example',
      role: 'viewer',
    });
    expect(await sql(NV, `select * from public.list_my_invites()`)).toEqual([]);
    expect(await errorOf(sql(NV, `select * from public.accept_workspace_invite($1)`, [inv.id]))).toMatch(
      /email verificato/,
    );
  });
});

describe('risorse esterne: una sola agenzia', () => {
  const rejectedWithoutLeak = (msg: string) => {
    expect(msg).toMatch(/già collegat[ao] a un'altra agenzia o a un altro cliente/);
    for (const secret of ['Sales Process', 'Cliente di Sales Process', clientSP, SP])
      expect(msg).not.toContain(secret);
  };

  it('evil non crea un cliente con la cartella Drive di un cliente di un’altra agenzia', async () => {
    rejectedWithoutLeak(
      await errorOf(
        evil().clients.createNew({
          workspaceId: X,
          name: 'Furto Drive',
          accounts: [],
          driveFolderUrl: `https://drive.google.com/drive/folders/${ROOT}`,
        }),
      ),
    );
    // e il cliente non è rimasto a metà
    const left = await root.db.pg.query(`select 1 from public.clients where name = 'Furto Drive'`);
    expect(left.rows).toHaveLength(0);
  });

  it('né la Location GHL, né l’account Meta, né la cartella Dropbox (anche con maiuscole e annidata)', async () => {
    for (const account of [
      { service: 'ghl', kind: 'location', externalId: 'LocAbc123' },
      { service: 'ghl', kind: 'location', externalId: 'locabc123' },
      { service: 'meta-ads', kind: 'ad_account', externalId: 'act_998877' },
      { service: 'dropbox', kind: 'folder', externalId: '/clienti/sales-process' },
    ] as const)
      rejectedWithoutLeak(
        await errorOf(evil().clients.createNew({ workspaceId: X, name: 'Furto', accounts: [account] })),
      );
    // dentro la cartella Dropbox di un altro, o sopra di essa
    for (const path of ['/clienti/sales-process/sotto', '/clienti'])
      rejectedWithoutLeak(
        await errorOf(
          evil().clients.createNew({
            workspaceId: X,
            name: 'Furto percorso',
            accounts: [{ service: 'dropbox', kind: 'folder', externalId: path }],
          }),
        ),
      );
    const clientsOfX = await root.db.pg.query(`select 1 from public.clients where workspace_id = $1`, [X]);
    expect(clientsOfX.rows).toHaveLength(0);
  });

  it('nemmeno con gli inserimenti diretti delle RLS (account e cartelle) né con un update', async () => {
    const own = await evil().clients.createNew({
      workspaceId: X,
      name: 'Cliente di evil',
      accounts: [{ service: 'ghl', kind: 'location', externalId: 'LocDiEvil' }],
      driveFolderUrl: 'https://drive.google.com/drive/folders/1CartellaDiEvil0000',
    });
    rejectedWithoutLeak(
      await errorOf(
        sql(
          EVIL,
          `insert into public.client_accounts (workspace_id, client_id, service, kind, external_id) values ($1, $2, 'ghl', 'location', 'LOCABC123')`,
          [X, own.id],
        ),
      ),
    );
    rejectedWithoutLeak(
      await errorOf(
        sql(EVIL, `update public.client_accounts set external_id = 'locabc123' where client_id = $1`, [
          own.id,
        ]),
      ),
    );
    rejectedWithoutLeak(
      await errorOf(
        sql(
          EVIL,
          `insert into public.drive_folders (workspace_id, client_id, drive_folder_id, logical_path, url, is_root)
           values ($1, $2, $3, '01_Sotto', 'https://drive.google.com/drive/folders/x', false)`,
          [X, own.id, ROOT],
        ),
      ),
    );
    rejectedWithoutLeak(
      await errorOf(
        sql(EVIL, `update public.drive_folders set drive_folder_id = $2 where client_id = $1`, [
          own.id,
          ROOT,
        ]),
      ),
    );
  });

  it('l’indice regge anche senza il trigger (due richieste insieme); lo stesso cliente può riagganciare la propria cartella', async () => {
    await expect(
      root.db.pg.exec(
        `alter table public.client_accounts disable trigger client_accounts_resource_guard;
         insert into public.client_accounts (workspace_id, client_id, service, kind, external_id)
         values ('${X}', (select id from public.clients where workspace_id = '${X}' limit 1), 'ghl', 'location', 'locabc123')`,
      ),
    ).rejects.toThrow(/client_accounts_resource_uniq/);
    await root.db.pg.exec(`alter table public.client_accounts enable trigger client_accounts_resource_guard`);
    await capo().clients.upsertDriveFolders([
      {
        workspaceId: SP,
        clientId: clientSP,
        driveFolderId: ROOT,
        logicalPath: '',
        url: `https://drive.google.com/drive/folders/${ROOT}`,
        isRoot: true,
      },
    ]);
  });
});

describe('coda: i job che leggono risorse esterne nascono solo da RPC', () => {
  it('niente inserimenti diretti di drive_sync / history_import / transcription, né con created_by vuoto', async () => {
    for (const [kind, createdBy] of [
      ['drive_sync', 'auth.uid()'],
      ['history_import', 'auth.uid()'],
      ['transcription', 'auth.uid()'],
      ['agent_run', 'null'],
      ['automation', `'${U.socio}'::uuid`],
    ] as const)
      expect(
        await errorOf(
          sql(
            U.giovanni,
            `insert into public.job_queue (workspace_id, client_id, kind, source, created_by)
             values ($1, $2, '${kind}', 'schedule', ${createdBy})`,
            [SP, clientSP],
          ),
        ),
        `${kind}/${createdBy}`,
      ).toMatch(/row-level security/);
    // gli altri job del client continuano a nascere come prima (created_by = chi li crea)
    const job = await capo().jobs.enqueue({
      workspaceId: SP,
      clientId: clientSP,
      kind: 'agent_run',
      agentSlug: 'clark-kent',
      payload: {},
      source: 'manual',
      requiredCapabilities: ['claude'],
    });
    expect(job?.status).toBe('queued');
  });

  it('enqueue_drive_sync: payload dal DB, un solo job, permessi di chi opera sul cliente', async () => {
    const enqueue = async (uid: string) =>
      (await sql<{ enqueue_drive_sync: string }>(uid, `select public.enqueue_drive_sync($1)`, [clientSP]))[0]
        ?.enqueue_drive_sync;
    const id1 = await enqueue(U.socio);
    expect(id1).toBeTruthy();
    expect(await enqueue(U.giovanni)).toBe(id1);
    const j = await root.db.pg.query(
      `select kind, source, created_by, payload, required_capabilities from public.job_queue where id = $1`,
      [id1],
    );
    expect(j.rows[0]).toEqual({
      kind: 'drive_sync',
      source: 'manual',
      created_by: U.socio,
      payload: { action: 'ensure_structure', clientId: clientSP },
      required_capabilities: ['google-drive'],
    });
    // Operatore non assegnato, Viewer ed estranei: no
    for (const who of [U.operatore, U.ospite, EVIL])
      expect(await errorOf(sql(who, `select public.enqueue_drive_sync($1)`, [clientSP]))).toMatch(
        /permesso negato/,
      );
    // senza radice Drive agganciata: no
    const senza = await capo().clients.createNew({ workspaceId: SP, name: 'Senza Drive', accounts: [] });
    expect(await errorOf(sql(U.giovanni, `select public.enqueue_drive_sync($1)`, [senza.id]))).toMatch(
      /cartella Drive collegata/,
    );
  });
});

describe('storico: appartenenza, job morti, riepilogo, nomi di file', () => {
  async function newImport(title: string) {
    return capo().imports.create({ clientId: clientSP, title, sources: [{ kind: 'drive', folderId: ROOT }] });
  }
  beforeAll(async () => {
    // i job dei test di prima (agent_run, drive_sync) passerebbero davanti all'import nel claim
    await root.db.pg.query(`delete from public.job_queue where kind in ('agent_run', 'drive_sync')`);
  });
  const claim = async (jobId: string | null) => {
    expect((await capo().jobs.claim(PC_CAPO, ['claude', 'google-drive']))?.id).toBe(jobId);
  };

  it('un import il cui job fallisce per sempre non resta `running`: si chiude, con righe aperte chiuse', async () => {
    const imp = await newImport('Job che muore');
    await claim(imp.jobId);
    await capo().imports.report(imp.id, { status: 'running', phase: 'collecting' });
    const item = await capo().imports.registerItem({
      importId: imp.id,
      source: 'drive',
      name: 'Contratto Rossi Mario.pdf',
      sha256: sha(1),
      bytes: 10,
    });
    expect(item.status).toBe('pending');
    // il job muore (tentativi esauriti, lease scaduto…): qualunque strada passa dall'UPDATE dello stato
    await root.db.pg.query(
      `update public.job_queue set status = 'failed', completed_at = now() where id = $1`,
      [imp.jobId],
    );
    const closed = await capo().imports.get(imp.id);
    expect(closed?.status).toBe('failed');
    expect(closed?.error).toMatch(/si è fermato prima della fine/);
    expect(closed?.filesFailed).toBe(1);
    const rows = await root.db.pg.query(
      `select status, reason from public.client_import_items where import_id = $1`,
      [imp.id],
    );
    expect(rows.rows).toEqual([{ status: 'failed', reason: 'interrupted' }]);
    // la riga chiusa non blocca più lo stesso file in un import nuovo (prima restava `pending` per sempre)
    const blocking = await root.db.pg.query(
      `select 1 from public.client_import_items where sha256 = $1 and status in ('pending','done')`,
      [sha(1)],
    );
    expect(blocking.rows).toHaveLength(0);
  });

  it('annullare un import `running` il cui lease è scaduto lo chiude subito (e annulla il job)', async () => {
    const imp = await newImport('Lease scaduto');
    await claim(imp.jobId);
    await capo().imports.report(imp.id, { status: 'running', phase: 'collecting' });
    await root.db.pg.query(
      `update public.job_queue set lease_until = now() - interval '1 minute' where id = $1`,
      [imp.jobId],
    );
    const out = await capo().imports.cancel(imp.id);
    expect(out.status).toBe('cancelled');
    expect(out.finishedAt).toBeTruthy();
    const job = await root.db.pg.query(`select status from public.job_queue where id = $1`, [imp.jobId]);
    expect(job.rows[0]).toEqual({ status: 'cancelled' });
  });

  it('un job di nuovo in coda (tentativo fallito) non è attivo: l’annullamento chiude subito', async () => {
    const imp = await newImport('Job rimesso in coda');
    await claim(imp.jobId);
    await capo().imports.report(imp.id, { status: 'running', phase: 'collecting' });
    await root.db.pg.query(
      `update public.job_queue set status = 'queued', claimed_by = null, lease_until = null where id = $1`,
      [imp.jobId],
    );
    expect((await capo().imports.cancel(imp.id)).status).toBe('cancelled');
  });

  it('error e messaggi di chat dell’import non contengono nomi di file', async () => {
    const imp = await newImport('Senza nomi');
    await claim(imp.jobId);
    await capo().imports.report(imp.id, { status: 'running', phase: 'reading' });
    await capo().imports.registerItem({
      importId: imp.id,
      source: 'drive',
      name: 'Bilancio famiglia Verdi 2023',
      sha256: sha(2),
      bytes: 10,
    });
    const failed = await capo().imports.report(imp.id, {
      status: 'failed',
      error:
        'lettura di Bilancio famiglia Verdi 2023 non riuscita; anche foto-nozze.jpg e C:\\Users\\mario\\Desktop\\segreto.docx',
    });
    expect(failed.error).not.toMatch(/Verdi|nozze|segreto|\.jpg|\.docx|Users/);
    expect(failed.error).toContain('«file»');
    await root.db.pg.query(
      `insert into public.chat_messages (workspace_id, client_id, channel, author_type, author_name, kind, text, dedupe_key)
       values ($1, $2::uuid, 'cliente:' || $2::text, 'system', 'HQ', 'alert', $3, $4)`,
      [
        SP,
        clientSP,
        'Import non riuscito: Bilancio famiglia Verdi 2023 e foto-nozze.jpg',
        `client_import:${imp.id}:failed`,
      ],
    );
    const msg = await root.db.pg.query(`select text from public.chat_messages where dedupe_key = $1`, [
      `client_import:${imp.id}:failed`,
    ]);
    expect(msg.rows[0]).toEqual({ text: 'Import non riuscito: «file» e «file»' });
  });

  it('purge: toglie anche la bozza di riepilogo e annota nel registro cosa resta su Drive', async () => {
    const imp = await newImport('Da cancellare');
    await claim(imp.jobId);
    await capo().imports.report(imp.id, { status: 'running', phase: 'summarizing' });
    await root.db.pg.query(
      `insert into public.drafts (workspace_id, client_id, agent_slug, action_id, level, title, payload, drive_links)
       values ($1, $2, 'alfred', 'riepilogo-storico', 'draft', 'Storico importato', $3::jsonb, $4::jsonb),
              ($1, $2, 'alfred', 'riepilogo-storico', 'draft', 'Altro storico', $5::jsonb, '[]'::jsonb)`,
      [
        SP,
        clientSP,
        JSON.stringify({ kind: 'storico_importato', importId: imp.id, markdown: '# riepilogo' }),
        JSON.stringify([
          { name: '_riepilogo 2026-12-20.md', url: 'https://drive.google.com/file/d/abc/view' },
        ]),
        JSON.stringify({
          kind: 'storico_importato',
          importId: '99999999-9999-4999-8999-999999999999',
          markdown: '# altro',
        }),
      ],
    );
    await capo().imports.report(imp.id, { status: 'done', chunksTotal: 1 });
    const purged = await capo().imports.purge(imp.id);
    expect(purged.status).toBe('purged');
    const drafts = await root.db.pg.query<{ title: string }>(
      `select title from public.drafts where payload ->> 'kind' = 'storico_importato'`,
    );
    expect(drafts.rows.map((d) => d.title)).toEqual(['Altro storico']); // resta solo quella di un altro import
    const feed = await root.db.pg.query<{ summary: string; payload: { driveToDelete: { name: string }[] } }>(
      `select summary, payload from public.activity_feed where type = 'client_import.purged' and subject_id = $1`,
      [imp.id],
    );
    expect(feed.rows[0]?.summary).toMatch(/Su Drive restano il riepilogo/);
    expect(feed.rows[0]?.payload.driveToDelete.map((l) => l.name)).toEqual(['_riepilogo 2026-12-20.md']);
  });

  it('agenzia sospesa o persona non più assegnata: il computer non scrive più (created_by da solo non basta)', async () => {
    const imp = await newImport('Appartenenza');
    await claim(imp.jobId);
    await capo().imports.report(imp.id, { status: 'running', phase: 'collecting' });
    await setStatus(SP, 'suspended');
    for (const run of [
      () =>
        capo().imports.registerItem({
          importId: imp.id,
          source: 'drive',
          name: 'a.txt',
          sha256: sha(7),
          bytes: 1,
        }),
      () => capo().imports.report(imp.id, { status: 'running', phase: 'reading' }),
      () => capo().imports.report(imp.id, { status: 'failed', error: 'x' }),
      () => capo().imports.cancel(imp.id),
    ])
      expect(await errorOf(run())).toMatch(/permesso negato/);
    await setStatus(SP, 'active');
    expect((await capo().imports.report(imp.id, { status: 'cancelled' })).status).toBe('cancelled');
    // il Manager che non è più assegnato non può continuare a lavorare
    const mimp = await manager().imports.create({
      clientId: clientSP,
      title: 'Del Manager',
      sources: [{ kind: 'drive', folderId: ROOT }],
    });
    // (il job del Manager non è stato preso: lo si porta a mano a "running")
    await root.db.pg.query(`update public.client_imports set status = 'running' where id = $1`, [mimp.id]);
    await root.db.pg.query(`delete from public.client_assignments where client_id = $1 and user_id = $2`, [
      clientSP,
      U.socio,
    ]);
    expect(await errorOf(manager().imports.report(mimp.id, { status: 'running', phase: 'reading' }))).toMatch(
      /non gestisce più/,
    );
    // ma chiudere sì: l'import non resta aperto per sempre
    expect((await manager().imports.report(mimp.id, { status: 'failed', error: 'x' })).status).toBe('failed');
    await root.db.pg.query(
      `insert into public.client_assignments (workspace_id, client_id, user_id) values ($1, $2, $3)`,
      [SP, clientSP, U.socio],
    );
  });
});

describe('storico: bucket hq-import (Storage simulato)', () => {
  let importId: string;
  const upload = async (uid: string, name: string) =>
    (await sql<{ ok: boolean }>(uid, `select private.client_import_upload_allowed($1) as ok`, [name]))[0]?.ok;
  const read = async (uid: string, name: string) =>
    (await sql<{ ok: boolean }>(uid, `select private.client_import_object_allowed($1) as ok`, [name]))[0]?.ok;

  beforeAll(async () => {
    // Storage non esiste in PGlite: se ne simula la sola tabella che le funzioni leggono
    await root.db.pg.exec(`
      create schema if not exists storage;
      create table if not exists storage.objects (bucket_id text, name text, metadata jsonb);
    `);
    const i = await capo().imports.create({
      clientId: clientSP,
      title: 'Con caricamenti',
      sources: [{ kind: 'upload' }],
    });
    importId = i.id;
  });

  it('si carica solo con l’import in `uploading`, solo chi l’ha chiesto, solo nel suo percorso', async () => {
    const name = `${SP}/${importId}/chat.txt`;
    expect(await upload(U.giovanni, name)).toBe(true);
    expect(await upload(U.socio, name)).toBe(false); // un altro, anche Manager assegnato
    expect(await upload(U.giovanni, `${SP}/${importId}/dir/chat.txt`)).toBe(false);
    expect(await upload(U.giovanni, `${X}/${importId}/chat.txt`)).toBe(false); // workspace sbagliato
    expect(await read(U.giovanni, name)).toBe(true);
    expect(await read(U.socio, name)).toBe(false);
    // dopo l'avvio non si carica più (era ammesso anche in queued e running), ma si può leggere e ripulire
    await capo().imports.start(importId);
    expect(await upload(U.giovanni, name)).toBe(false);
    expect(await read(U.giovanni, name)).toBe(true);
    // anche a import chiuso si può ripulire
    await capo().imports.cancel(importId);
    expect(await read(U.giovanni, name)).toBe(true);
  });

  it('tetto di file per import (2000) e di byte (300 MB) lato server', async () => {
    const i = await capo().imports.create({
      clientId: clientSP,
      title: 'Tanti file',
      sources: [{ kind: 'upload' }],
    });
    const prefix = `${SP}/${i.id}`;
    await root.db.pg.query(
      `insert into storage.objects (bucket_id, name, metadata)
       select 'hq-import', $1::text || '/f' || g || '.txt', '{"size": 1000}'::jsonb from generate_series(1, 2000) g`,
      [prefix],
    );
    expect(await upload(U.giovanni, `${prefix}/ancora-uno.txt`)).toBe(false);
    await root.db.pg.query(`delete from storage.objects where name like $1`, [`${prefix}/%`]);
    expect(await upload(U.giovanni, `${prefix}/uno.txt`)).toBe(true);
    // 301 MB in un file solo: l'avvio si rifiuta e l'import resta in caricamento
    await root.db.pg.query(
      `insert into storage.objects (bucket_id, name, metadata) values ('hq-import', $1::text || '/grosso.bin', '{"size": 315621376}'::jsonb)`,
      [prefix],
    );
    expect(await errorOf(capo().imports.start(i.id))).toMatch(/massimo 2000 file e 300 MB/);
    expect((await capo().imports.get(i.id))?.status).toBe('uploading');
    await capo().imports.cancel(i.id);
  });
});

describe('inventario dei computer: riga completa a proprietario e Capo', () => {
  const inventory = {
    deviceId: PC_SOCIO,
    claudeVersion: '2.1.332',
    skills: [
      {
        name: 'ghl-builder',
        description: 'Costruisce in GHL',
        origin: 'project' as const,
        enabled: true,
        inRuns: null,
      },
      {
        name: 'skill-di-michele',
        description: 'Roba sua',
        origin: 'user' as const,
        enabled: true,
        inRuns: null,
      },
    ],
    plugins: [{ name: 'plugin-personale', marketplace: null, version: '1.0.0', enabled: true }],
    mcpServers: [
      { name: 'ghl', connectorId: 'ghl', status: 'connected' as const },
      { name: 'server-mcp-personale', connectorId: null, status: 'connected' as const },
    ],
  };

  it('lo leggono il proprietario e il Capo; gli altri tutte le skill (decisione 430), i connettori dei manifest e il numero del resto', async () => {
    await manager().inventory.report(inventory);
    expect((await manager().inventory.list(SP)).map((i) => i.deviceId)).toEqual([PC_SOCIO]);
    expect((await capo().inventory.list(SP)).map((i) => i.deviceId)).toEqual([PC_SOCIO]);
    for (const uid of [U.operatore, U.ospite]) {
      expect(await root.asUser(uid).inventory.list(SP)).toEqual([]);
      const [row] = await sql<{
        device_id: string;
        skills: { name: string }[];
        skills_other: number;
        mcp_servers: { name: string }[];
        mcp_other: number;
        plugins_other: number;
      }>(uid, `select * from public.device_inventory_overview($1, $2)`, [SP, ['ghl-builder', 'ghl']]);
      expect(row?.device_id).toBe(PC_SOCIO);
      // le skill si elencano tutte, con descrizione breve, origine e stato (mai i contenuti)
      expect(row?.skills.map((s) => s.name)).toEqual(['ghl-builder', 'skill-di-michele']);
      expect(row?.skills[1]).toMatchObject({ description: 'Roba sua', origin: 'user', enabled: true });
      expect(row?.skills_other).toBe(0);
      // plugin, server MCP non dichiarati e versione di Claude Code restano nascosti
      expect(row?.mcp_servers.map((s) => s.name)).toEqual(['ghl']);
      expect(row?.mcp_other).toBe(1);
      expect(row?.plugins_other).toBe(1);
      expect(JSON.stringify(row)).not.toMatch(/plugin-personale|server-mcp-personale|2\.1\.332/);
    }
    // un estraneo all'agenzia non ottiene nulla
    expect(
      await errorOf(sql(EVIL, `select * from public.device_inventory_overview($1, '{}')`, [SP])),
    ).toMatch(/permesso negato/);
  });
});

describe('stato dell’agenzia e lezioni', () => {
  const statusOfSp = async () =>
    (await root.db.pg.query<{ status: string }>(`select status from public.workspaces where id = $1`, [SP]))
      .rows[0]?.status;

  it('un Capo non si sospende da solo (né cambia il motivo); il super admin sì, con registro', async () => {
    for (const q of [
      `update public.workspaces set status = 'suspended' where id = $1`,
      `update public.workspaces set suspended_reason = 'x' where id = $1`,
      `update public.workspaces set suspended_at = now() where id = $1`,
    ])
      expect(await errorOf(sql(U.giovanni, q, [SP]))).toMatch(/solo il gestore della piattaforma/);
    // le altre colonne restano modificabili dal Capo
    await sql(U.giovanni, `update public.workspaces set name = 'Sales Process' where id = $1`, [SP]);
    expect(await statusOfSp()).toBe('active');
    await setStatus(SP, 'suspended');
    expect(await statusOfSp()).toBe('suspended');
    await setStatus(SP, 'active');
    const audit = await root.db.pg.query<{ action: string }>(
      `select action from public.platform_audit where workspace_id = $1`,
      [SP],
    );
    expect(audit.rows.map((a) => a.action)).toEqual(
      expect.arrayContaining(['workspace.suspended', 'workspace.reactivated']),
    );
  });

  it('le lezioni di un cliente le leggono il Capo e gli assegnati, non un Operatore non assegnato né un Viewer', async () => {
    await root.db.pg.query(
      `insert into public.lessons (workspace_id, scope, client_id, text, proposed_by)
       values ($1, 'client', $2, 'Lezione del cliente', '{"type":"agent","agentSlug":"clark-kent"}'::jsonb),
              ($1, 'team', null, 'Lezione di squadra', '{"type":"agent","agentSlug":"alfred"}'::jsonb)`,
      [SP, clientSP],
    );
    const texts = async (uid: string) =>
      (await sql<{ text: string }>(uid, `select text from public.lessons order by text`)).map((l) => l.text);
    expect(await texts(U.giovanni)).toEqual(['Lezione del cliente', 'Lezione di squadra']);
    expect(await texts(U.socio)).toEqual(['Lezione del cliente', 'Lezione di squadra']); // assegnato
    expect(await texts(U.operatore)).toEqual(['Lezione di squadra']);
    expect(await texts(U.ospite)).toEqual(['Lezione di squadra']);
    expect(await texts(EVIL)).toEqual([]);
  });
});
