import { buildWorkspaceCatalog, DEMO_USER_IDS, PILOT_CLIENT_ID, sectorId, WORKSPACE_IDS } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgliteDataStore } from '../src/pglite.ts';
import { errorOf } from './helpers.ts';

/**
 * Produzione (docs/PRODUZIONE.md, migrazioni 20261220000300 e 20261220000400): creare un cliente dall'app, primo
 * accesso (super admin e `create_workspace`), inviti, opzioni degli agenti, tabelle in tempo reale.
 */
const U = DEMO_USER_IDS;
const SP = WORKSPACE_IDS.salesProcess;
const NUOVO = '00000000-0000-4000-8000-0000000000b1';
const ESTRANEO = '00000000-0000-4000-8000-0000000000b2';
const NON_VERIFICATO = '00000000-0000-4000-8000-0000000000b3';

let root: PgliteDataStore;
beforeAll(async () => {
  root = await PgliteDataStore.create();
  await root.db.pg.query(
    `insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
       ($1, 'filippo@agenzia.example', now(), '{"full_name":"Filippo Rossi"}'::jsonb),
       ($2, 'estraneo@altrove.example', now(), '{}'::jsonb),
       ($3, 'nonverificato@agenzia.example', null, '{}'::jsonb)`,
    [NUOVO, ESTRANEO, NON_VERIFICATO],
  );
});
afterAll(async () => {
  await root.close();
});

const capo = () => root.asUser(U.giovanni);
const manager = () => root.asUser(U.socio);
const operatore = () => root.asUser(U.operatore);
const viewer = () => root.asUser(U.ospite);

/** Inviti: si accettano uno per uno (decisione 311), mai da soli. */
async function myInvites(uid: string) {
  const r = await root.db.asUser(uid, (tx) =>
    tx.query<{ id: string; workspace_id: string; workspace_name: string; role: string }>(
      `select * from public.list_my_invites()`,
    ),
  );
  return r.rows;
}
async function acceptInvite(uid: string, id: string) {
  const r = await root.db.asUser(uid, (tx) =>
    tx.query<{ workspace_id: string; role: string; display_name: string }>(
      `select * from public.accept_workspace_invite($1)`,
      [id],
    ),
  );
  return r.rows[0];
}

async function count(sql: string, params: unknown[] = []): Promise<number> {
  const r = await root.db.pg.query<{ n: number }>(sql, params);
  return Number(r.rows[0]?.n ?? 0);
}

describe('create_client', () => {
  it('il Capo crea un cliente con settore, account, cartella Drive e assegnazioni; i toggle nascono dal DB', async () => {
    const fitness = sectorId(SP, 'fitness');
    const c = await capo().clients.createNew({
      workspaceId: SP,
      name: 'Pizzeria Àncora & Figli',
      sectorId: fitness,
      notes: 'Cliente dal 2024, due sedi.',
      website: 'https://ancora.example',
      accounts: [
        { service: 'ghl', kind: 'location', externalId: 'LocAncora123' },
        { service: 'meta-ads', kind: 'ad_account', externalId: 'act_998877' },
        { service: 'dropbox', kind: 'folder', externalId: '/clienti/pizzeria ancora', label: 'Dropbox' },
      ],
      driveFolderUrl: 'https://drive.google.com/drive/folders/1AncoraFolderId00000',
      assigneeUserIds: [U.operatore],
    });
    expect(c.slug).toBe('pizzeria-ancora-figli');
    expect(c.status).toBe('onboarding');
    expect(c.description).toBe('Cliente dal 2024, due sedi.');
    const toggles = await capo().clients.listAgentToggles(c.id);
    expect(
      toggles
        .filter((t) => t.enabled)
        .map((t) => t.agentSlug)
        .sort(),
    ).toEqual(['alfred', 'charles-xavier', 'victor-stone', 'wanda-maximoff']);
    expect(toggles.find((t) => t.agentSlug === 'nick-fury')?.enabled).toBe(false);
    const accounts = await capo().clientExtras.listAccounts(c.id);
    expect(accounts.map((a) => `${a.service}/${a.kind}`).sort()).toEqual([
      'dropbox/folder',
      'ghl/location',
      'meta-ads/ad_account',
    ]);
    const folders = await capo().clients.listDriveFolders(c.id);
    expect(folders).toHaveLength(1);
    expect(folders[0]).toMatchObject({
      isRoot: true,
      driveFolderId: '1AncoraFolderId00000',
      logicalPath: '',
    });
    expect(
      await count(
        `select count(*)::int as n from public.client_sectors where client_id = $1 and is_primary and confirmed`,
        [c.id],
      ),
    ).toBe(1);
    expect(
      await count(`select count(*)::int as n from public.client_assignments where client_id = $1`, [c.id]),
    ).toBe(1);
    expect(
      await count(
        `select count(*)::int as n from public.activity_feed where client_id = $1 and type = 'client.created' and actor_user_id = $2`,
        [c.id, U.giovanni],
      ),
    ).toBe(1);
  });

  it('lo slug dal nome non si ripete: -2, -3…; uno slug scelto e già usato è un errore', async () => {
    const a = await capo().clients.createNew({ workspaceId: SP, name: 'Studio Bianchi' });
    const b = await capo().clients.createNew({ workspaceId: SP, name: 'Studio  Bianchi!' });
    expect(a.slug).toBe('studio-bianchi');
    expect(b.slug).toBe('studio-bianchi-2');
    expect(
      await errorOf(capo().clients.createNew({ workspaceId: SP, name: 'Altro', slug: 'studio-bianchi' })),
    ).toMatch(/esiste già un cliente/);
  });

  it('il Manager crea ed è assegnato da sé (così può gestire il cliente); non assegna altre persone', async () => {
    const c = await manager().clients.createNew({ workspaceId: SP, name: 'Palestra Nord' });
    expect(
      await count(
        `select count(*)::int as n from public.client_assignments where client_id = $1 and user_id = $2`,
        [c.id, U.socio],
      ),
    ).toBe(1);
    // può subito accendere un agente sul cliente che ha creato
    await manager().clients.setAgentEnabled(c.id, 'clark-kent', true);
    expect(
      await errorOf(
        manager().clients.createNew({
          workspaceId: SP,
          name: 'Palestra Sud',
          assigneeUserIds: [U.operatore],
        }),
      ),
    ).toMatch(/solo il Capo assegna/);
  });

  it('Operatore, Viewer, estranei e chi non ha sessione non creano clienti', async () => {
    expect(await errorOf(operatore().clients.createNew({ workspaceId: SP, name: 'X' }))).toMatch(
      /solo il Capo o un Manager/,
    );
    expect(await errorOf(viewer().clients.createNew({ workspaceId: SP, name: 'X' }))).toMatch(
      /solo il Capo o un Manager/,
    );
    expect(await errorOf(root.asUser(ESTRANEO).clients.createNew({ workspaceId: SP, name: 'X' }))).toMatch(
      /solo il Capo o un Manager/,
    );
    expect(await errorOf(root.asService().clients.createNew({ workspaceId: SP, name: 'X' }))).toMatch(
      /accedi/,
    );
  });

  it('rifiuta account non ammessi, id malformati, percorsi Dropbox fuori forma, link Drive e settori sbagliati', async () => {
    const bad = (sql: string, params: unknown[]) =>
      errorOf(root.db.asUser(U.giovanni, (tx) => tx.query(sql, params)));
    expect(
      await bad(`select * from public.create_client($1, 'A', p_accounts => $2::jsonb)`, [
        SP,
        JSON.stringify([{ service: 'gmail', kind: 'inbox', externalId: 'x' }]),
      ]),
    ).toMatch(/account non ammesso/);
    expect(
      await bad(`select * from public.create_client($1, 'A', p_accounts => $2::jsonb)`, [
        SP,
        JSON.stringify([{ service: 'ghl', kind: 'location', externalId: 'abc/../x' }]),
      ]),
    ).toMatch(/account non ammesso/);
    for (const path of ['/Clienti/X', '/clienti/../altro', 'clienti/x', '/clienti/x/', '/clienti//x']) {
      expect(
        await bad(`select * from public.create_client($1, 'A', p_accounts => $2::jsonb)`, [
          SP,
          JSON.stringify([{ service: 'dropbox', kind: 'folder', externalId: path }]),
        ]),
      ).toMatch(/account non ammesso/);
    }
    expect(
      await bad(
        `select * from public.create_client($1, 'A', p_drive_folder_url => 'https://example.com/x')`,
        [SP],
      ),
    ).toMatch(/link della cartella Drive/);
    expect(
      await bad(`select * from public.create_client($1, 'A', p_sector_id => $2)`, [
        SP,
        sectorId(WORKSPACE_IDS.giovanni, 'fitness'),
      ]),
    ).toMatch(/settore non trovato/);
    expect(await bad(`select * from public.create_client($1, '   ')`, [SP])).toMatch(/nome del cliente/);
    expect(
      await bad(`select * from public.create_client($1, 'A', p_website => 'javascript:alert(1)')`, [SP]),
    ).toMatch(/sito non valido/);
    // niente di parziale: nessun cliente "A" è rimasto
    expect(await count(`select count(*)::int as n from public.clients where name = 'A'`)).toBe(0);
  });

  it('il contratto rifiuta gli stessi casi prima di chiamare il DB', async () => {
    expect(
      await errorOf(
        capo().clients.createNew({
          workspaceId: SP,
          name: 'B',
          accounts: [{ service: 'dropbox', kind: 'folder', externalId: '/Clienti/B' }],
        }),
      ),
    ).toMatch(/id non valido/);
  });
});

describe('primo accesso: super admin e create_workspace', () => {
  const catalog = buildWorkspaceCatalog();

  it('senza essere super admin non si crea un workspace, nemmeno da Capo', async () => {
    expect(
      await errorOf(
        capo().workspaces.create({ name: 'Altro', slug: 'altro', displayName: 'Giovanni', catalog }),
      ),
    ).toMatch(/solo il gestore della piattaforma/);
    expect(
      await errorOf(
        root.asUser(NUOVO).workspaces.create({ name: 'Mio', slug: 'mio', displayName: 'Filippo', catalog }),
      ),
    ).toMatch(/solo il gestore della piattaforma/);
  });

  it('il super admin (email verificata) crea il workspace e ne diventa Capo, con catalogo, settori e impostazioni', async () => {
    await root.db.pg.query(`insert into private.platform_admins (user_id) values ($1)`, [NUOVO]);
    const ws = await root.asUser(NUOVO).workspaces.create({
      name: 'Agenzia Nuova',
      slug: 'agenzia-nuova',
      displayName: 'Filippo',
      catalog,
    });
    const mine = await root.asUser(NUOVO).workspaces.listMine();
    expect(mine.find((w) => w.id === ws.id)?.role).toBe('capo');
    expect(await count(`select count(*)::int as n from public.agents where workspace_id = $1`, [ws.id])).toBe(
      catalog.agents.length,
    );
    expect(
      await count(`select count(*)::int as n from public.sectors where workspace_id = $1`, [ws.id]),
    ).toBe(catalog.sectors.length);
    expect(
      await count(
        `select count(*)::int as n from public.sectors where workspace_id = $1 and parent_id is not null`,
        [ws.id],
      ),
    ).toBe(catalog.sectors.filter((s) => s.parentSlug).length);
    const settings = await root.asUser(NUOVO).workspaces.getSettings(ws.id);
    expect(settings.monthlySpendCapEur).toBe(0);
    expect(settings.folderTemplate.folders.length).toBeGreaterThan(0);
    // il primo cliente nasce con i toggle di default
    const c = await root.asUser(NUOVO).clients.createNew({ workspaceId: ws.id, name: 'Primo cliente' });
    const on = (await root.asUser(NUOVO).clients.listAgentToggles(c.id)).filter((t) => t.enabled);
    expect(on).toHaveLength(4);
    // nessun dato demo: nessun altro membro, nessun altro cliente
    expect(
      await count(`select count(*)::int as n from public.members where workspace_id = $1`, [ws.id]),
    ).toBe(1);
    expect(
      await count(`select count(*)::int as n from public.clients where workspace_id = $1`, [ws.id]),
    ).toBe(1);
  });

  it('il super admin crea un secondo workspace; slug doppi e email non verificate sono rifiutati', async () => {
    await root.db.pg.query(`insert into private.platform_admins (user_id) values ($1)`, [U.giovanni]);
    const ws = await capo().workspaces.create({
      name: 'Progetti',
      slug: 'progetti-giovanni',
      displayName: 'Giovanni',
      catalog,
    });
    expect(ws.slug).toBe('progetti-giovanni');
    expect(
      await errorOf(
        capo().workspaces.create({ name: 'Doppio', slug: 'progetti-giovanni', displayName: 'G', catalog }),
      ),
    ).toMatch(/esiste già un workspace/);
    await root.db.pg.query(`insert into private.platform_admins (user_id) values ($1)`, [NON_VERIFICATO]);
    expect(
      await errorOf(
        root.asUser(NON_VERIFICATO).workspaces.create({ name: 'N', slug: 'n-ws', displayName: 'N', catalog }),
      ),
    ).toMatch(/email non verificata/);
  });

  it("i super admin non si leggono né si scrivono dall'app: un Capo non si fa super admin", async () => {
    expect(
      await errorOf(root.db.asUser(U.giovanni, (tx) => tx.query(`select * from private.platform_admins`))),
    ).toMatch(/permission denied/);
    expect(
      await errorOf(
        root.db.asUser(U.socio, (tx) =>
          tx.query(`insert into private.platform_admins (user_id) values ($1)`, [U.socio]),
        ),
      ),
    ).toMatch(/permission denied/);
  });
});

describe('inviti', () => {
  it("il Capo invita, la persona entra con l'email verificata e diventa membro con quel ruolo", async () => {
    const inv = await capo().workspaces.invite({
      workspaceId: SP,
      email: 'Estraneo@Altrove.example',
      role: 'manager',
    });
    expect(inv.email).toBe('estraneo@altrove.example');
    expect(inv.invitedBy).toBe(U.giovanni);
    expect((await capo().workspaces.listInvites(SP)).map((i) => i.id)).toContain(inv.id);
    // gli altri ruoli non vedono gli inviti
    expect(await manager().workspaces.listInvites(SP)).toEqual([]);
    // non entra da solo: prima deve accettare
    expect((await root.asUser(ESTRANEO).workspaces.listMine()).map((w) => w.id)).not.toContain(SP);
    const pending = await myInvites(ESTRANEO);
    expect(pending.map((i) => i.id)).toEqual([inv.id]);
    const joined = await acceptInvite(ESTRANEO, inv.id);
    expect(joined).toMatchObject({ workspace_id: SP, role: 'manager', display_name: 'estraneo' });
    expect((await root.asUser(ESTRANEO).workspaces.listMine()).map((w) => w.id)).toContain(SP);
    // una seconda volta: l'invito non c'è più
    expect(await myInvites(ESTRANEO)).toEqual([]);
    expect(await errorOf(acceptInvite(ESTRANEO, inv.id))).toMatch(/non trovato o non più valido/);
    // invitare chi è già membro è un errore
    expect(
      await errorOf(
        capo().workspaces.invite({ workspaceId: SP, email: 'estraneo@altrove.example', role: 'viewer' }),
      ),
    ).toMatch(/già nel workspace/);
  });

  it("usa il nome del profilo Google se l'invito non ne ha uno; scaduti e revocati non valgono", async () => {
    const perGiovanni = await capo().workspaces.invite({
      workspaceId: WORKSPACE_IDS.giovanni,
      email: 'filippo@agenzia.example',
      role: 'viewer',
    });
    const scaduto = await capo().workspaces.invite({
      workspaceId: SP,
      email: 'filippo@agenzia.example',
      role: 'operatore',
    });
    await root.db.pg.query(
      `update public.workspace_invites set expires_at = now() - interval '1 minute' where id = $1`,
      [scaduto.id],
    );
    // l'invito scaduto non si vede né si accetta; quello valido sì
    expect((await myInvites(NUOVO)).map((i) => i.id)).toEqual([perGiovanni.id]);
    expect(await errorOf(acceptInvite(NUOVO, scaduto.id))).toMatch(/non trovato o non più valido/);
    const joined = await acceptInvite(NUOVO, perGiovanni.id);
    expect([joined?.workspace_id, joined?.role, joined?.display_name]).toEqual([
      WORKSPACE_IDS.giovanni,
      'viewer',
      'Filippo Rossi',
    ]);
    const revocato = await capo().workspaces.invite({
      workspaceId: SP,
      email: 'altra@agenzia.example',
      role: 'viewer',
    });
    await capo().workspaces.revokeInvite(revocato.id);
    expect((await capo().workspaces.listInvites(SP)).map((i) => i.id)).not.toContain(revocato.id);
  });

  it("solo il Capo invita; l'invito non si falsifica (autore, accettazione) né si accetta con un update", async () => {
    expect(
      await errorOf(
        manager().workspaces.invite({ workspaceId: SP, email: 'x@agenzia.example', role: 'capo' }),
      ),
    ).toMatch(/row-level security|42501|permesso/i);
    const r = await root.db.asUser(U.giovanni, (tx) =>
      tx.query<{ invited_by: string; accepted_at: string | null }>(
        `insert into public.workspace_invites (workspace_id, email, role, invited_by, accepted_at, accepted_by)
         values ($1, 'falso@agenzia.example', 'viewer', $2, now(), $2) returning invited_by, accepted_at`,
        [SP, U.socio],
      ),
    );
    expect(r.rows[0]).toEqual({ invited_by: U.giovanni, accepted_at: null });
    const updated = await root.db.asUser(U.giovanni, (tx) =>
      tx.query(
        `update public.workspace_invites set accepted_at = now(), accepted_by = $1 where email = 'falso@agenzia.example'`,
        [U.giovanni],
      ),
    );
    expect(updated.affectedRows ?? 0).toBe(0);
  });
});

describe('opzioni degli agenti per workspace', () => {
  it('le salva chi opera, le leggono tutti i membri; il Viewer no', async () => {
    expect(await capo().agents.getWorkspaceOptions(SP, 'clark-kent')).toBeNull();
    await operatore().agents.setWorkspaceOptions(SP, 'clark-kent', { tono: 'caldo' });
    await manager().agents.setWorkspaceOptions(SP, 'clark-kent', { tono: 'formale' });
    expect(await viewer().agents.getWorkspaceOptions(SP, 'clark-kent')).toEqual({ tono: 'formale' });
    expect(await errorOf(viewer().agents.setWorkspaceOptions(SP, 'clark-kent', { tono: 'x' }))).toMatch(
      /row-level security|42501/i,
    );
    const by = await root.db.pg.query<{ updated_by: string }>(
      `select updated_by from public.agent_options where workspace_id = $1 and agent_slug = 'clark-kent'`,
      [SP],
    );
    expect(by.rows[0]?.updated_by).toBe(U.socio);
  });
});

describe('tempo reale senza server in ascolto', () => {
  it('le tabelle che la UI deve vedere cambiare sono nella publication', async () => {
    const r = await root.db.pg.query<{ tablename: string }>(
      `select tablename from pg_publication_tables where pubname = 'supabase_realtime'`,
    );
    const t = new Set(r.rows.map((x) => x.tablename));
    for (const name of [
      'clients',
      'members',
      'client_assignments',
      'workspace_settings',
      'workspace_invites',
      'agent_options',
      'client_imports',
      'device_inventory',
    ])
      expect(t.has(name), name).toBe(true);
  });

  it("il cliente pilota del seed resta com'era (le migrazioni nuove non toccano i dati)", async () => {
    const c = await capo().clients.get(PILOT_CLIENT_ID);
    expect(c?.slug).toBeTruthy();
  });
});

describe('dominio web del cliente (browser, docs/BROWSER.md)', () => {
  it('si aggancia un dominio; un indirizzo con schema o maiuscole è rifiutato dal DB', async () => {
    const c = await capo().clients.createNew({
      workspaceId: SP,
      name: 'Cliente con sito',
      accounts: [{ service: 'web', kind: 'domain', externalId: 'sito-cliente.it' }],
    });
    const acc = await capo().clientExtras.listAccounts(c.id);
    expect(acc.map((a) => `${a.service}/${a.kind}/${a.externalId}`)).toEqual(['web/domain/sito-cliente.it']);
    for (const externalId of ['https://sito.it', 'Sito.it', 'sito'])
      expect(
        await errorOf(
          root.db.asUser(U.giovanni, (tx) =>
            tx.query(`select * from public.create_client($1, 'W', p_accounts => $2::jsonb)`, [
              SP,
              JSON.stringify([{ service: 'web', kind: 'domain', externalId }]),
            ]),
          ),
        ),
      ).toMatch(/account non ammesso/);
  });
});
