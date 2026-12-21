import { buildWorkspaceCatalog, DEMO_USER_IDS, PILOT_CLIENT_ID, WORKSPACE_IDS } from '@hq/core';
import { devices } from '@hq/core/fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgliteDataStore } from '../src/pglite.ts';
import { errorOf } from './helpers.ts';

/**
 * Multi-agenzia (migrazione 20261220000800, docs/PRODUZIONE.md §8): ogni agenzia è un workspace isolato. A = "Sales
 * Process" (Giovanni Capo, Socio Manager, Operatore, Ospite Viewer), B = "Giovanni" (solo Giovanni). Un membro di A non
 * vede nulla di B, tabella per tabella; il super admin non vede i dati di lavoro di un'agenzia di cui non è membro; un
 * Capo non si fa super admin; la memoria del cliente la vede chi lavora sul cliente.
 */
const U = DEMO_USER_IDS;
const A = WORKSPACE_IDS.salesProcess;
const B = WORKSPACE_IDS.giovanni;
const PC_A = devices.find((d) => d.userId === U.giovanni && d.workspaceId === A)!.id;
const PC_B = '00000000-0000-4000-8000-0000000000d9';
const ADMIN = '00000000-0000-4000-8000-0000000000e1';

/** Tabelle senza `workspace_id`: per persona (RLS sull'utente) o la tabella dei workspace stessa. */
// claude_login_codes: codice monouso legato alla sessione (che ha workspace_id), nessuna policy di lettura (decisione 402)
const PER_PERSON = new Set([
  'workspaces',
  'push_subscriptions',
  'push_preferences',
  'platform_audit',
  'claude_login_codes',
]);

let root: PgliteDataStore;
let clientB: string;
let wsTables: string[] = [];

async function tablesWithWorkspace(): Promise<string[]> {
  const r = await root.db.pg.query<{ t: string }>(
    `select c.relname as t from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r'
       and exists (select 1 from information_schema.columns k
                   where k.table_schema = 'public' and k.table_name = c.relname and k.column_name = 'workspace_id')
     order by 1`,
  );
  return r.rows.map((x) => x.t);
}

async function visibleInB(userId: string, table: string): Promise<number> {
  // nessun privilegio di lettura (tabelle del solo server, es. coda Telegram) = non vede nulla
  const priv = await root.db.pg.query<{ ok: boolean }>(
    `select has_table_privilege('authenticated', $1, 'select') as ok`,
    [`public.${table}`],
  );
  if (!priv.rows[0]?.ok) return 0;
  return root.db.asUser(userId, async (tx) => {
    const r = await tx.query<{ n: number }>(
      `select count(*)::int as n from public.${table} where workspace_id = $1`,
      [B],
    );
    return r.rows[0]?.n ?? 0;
  });
}

beforeAll(async () => {
  root = await PgliteDataStore.create();
  const g = root.asUser(U.giovanni);
  await root.db.pg.query(
    `insert into auth.users (id, email, email_confirmed_at) values ($1, 'admin@piattaforma.example', now())`,
    [ADMIN],
  );
  // B si riempie come farebbe Giovanni dal suo computer e dall'app: cliente, memoria, chat, job, computer, opzioni…
  const c = await g.clients.createNew({
    workspaceId: B,
    name: 'Cliente segreto di B',
    accounts: [{ service: 'dropbox', kind: 'folder', externalId: '/b/cliente' }],
    driveFolderUrl: 'https://drive.google.com/drive/folders/1SegretoDiB000000',
    sectorId: null,
  });
  clientB = c.id;
  await root.db.pg.query(
    `insert into public.devices (id, workspace_id, user_id, machine_id, name, platform, capabilities)
     values ($1, $2, $3, 'machine-pc-ufficio', 'PC Ufficio', 'windows', array['claude','google-drive'])`,
    [PC_B, B, U.giovanni],
  );
  await g.agents.setWorkspaceOptions(B, 'clark-kent', { tono: 'segreto' });
  await g.workspaces.invite({ workspaceId: B, email: 'collaboratore@b.example', role: 'operatore' });
  await root.db.pg.query(
    `insert into public.memory_entries (workspace_id, scope, client_id, title, body, author_type, author_user_id)
     values ($1, 'client', $2, 'Segreto', 'Il listino riservato di B.', 'person', $3),
            ($1, 'team', null, 'Regola di B', 'Solo per B.', 'person', $3)`,
    [B, clientB, U.giovanni],
  );
  await g.chat.postAsPerson({ workspaceId: B, clientId: null, text: 'messaggio interno di B' });
  await g.jobs.enqueue({
    workspaceId: B,
    clientId: clientB,
    kind: 'agent_run',
    agentSlug: 'clark-kent',
    automationId: null,
    payload: {},
    source: 'manual',
    requiredCapabilities: ['claude'],
  });
  await g.inventory.report({
    deviceId: PC_B,
    claudeVersion: '2.1.332',
    skills: [],
    plugins: [],
    mcpServers: [],
  });
  await g.imports.create({
    clientId: clientB,
    title: 'Storico di B',
    sources: [{ kind: 'dropbox', path: '/b/cliente' }],
  });
  await g.collaboration.logActivity({
    workspaceId: B,
    clientId: clientB,
    actor: { type: 'person', userId: U.giovanni },
    type: 'note.added',
    summary: 'nota di B',
    subject: null,
    payload: {},
  });
  wsTables = await tablesWithWorkspace();
});
afterAll(async () => {
  await root.close();
});

describe('isolamento tra agenzie, tabella per tabella', () => {
  it('ogni tabella pubblica ha RLS; senza workspace_id solo le tabelle per persona note', async () => {
    const r = await root.db.pg.query<{ t: string; rls: boolean }>(
      `select c.relname as t, c.relrowsecurity as rls from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r'`,
    );
    for (const row of r.rows) {
      expect(row.rls, row.t).toBe(true);
      if (!wsTables.includes(row.t)) expect(PER_PERSON.has(row.t), `${row.t} senza workspace_id`).toBe(true);
    }
  });

  it('nessuna policy di lettura apre a tutti: ognuna passa da membri, ruoli o dalla persona', async () => {
    const r = await root.db.pg.query<{ t: string; qual: string | null }>(
      `select tablename as t, qual from pg_policies where schemaname = 'public' and cmd in ('SELECT', 'ALL')`,
    );
    for (const p of r.rows)
      expect(p.qual ?? '', p.t).toMatch(
        /my_workspace_ids|has_role|can_manage|can_operate|auth\.uid|is_platform_admin/,
      );
  });

  it('B ha dati in molte tabelle (la prova non è vuota)', async () => {
    let filled = 0;
    for (const t of wsTables) {
      const r = await root.db.pg.query<{ n: number }>(
        `select count(*)::int as n from public.${t} where workspace_id = $1`,
        [B],
      );
      if ((r.rows[0]?.n ?? 0) > 0) filled++;
    }
    expect(filled).toBeGreaterThanOrEqual(15);
  });

  it('chi è solo in A (Manager, Operatore, Viewer) non vede nessuna riga di B', async () => {
    for (const user of [U.socio, U.operatore, U.ospite])
      for (const t of wsTables) expect(await visibleInB(user, t), `${user} vede ${t} di B`).toBe(0);
    expect((await root.asUser(U.socio).workspaces.listMine()).map((w) => w.id)).toEqual([A]);
  });

  it('chi è solo in A non scrive in B: né clienti, né memoria, né chat, né job', async () => {
    const s = root.asUser(U.socio);
    expect(await errorOf(s.clients.createNew({ workspaceId: B, name: 'Intruso' }))).toMatch(
      /permesso negato/,
    );
    expect(await errorOf(s.chat.postAsPerson({ workspaceId: B, clientId: null, text: 'ciao' }))).toMatch(
      /row-level|42501|permesso|non/i,
    );
    expect(
      await errorOf(
        s.jobs.enqueue({
          workspaceId: B,
          clientId: clientB,
          kind: 'agent_run',
          agentSlug: 'clark-kent',
          automationId: null,
          payload: {},
          source: 'manual',
          requiredCapabilities: ['claude'],
        }),
      ),
    ).toMatch(/row-level|42501/i);
  });

  it('il computer di Giovanni lavora per tutte e due, ma il job di B lo prende solo la sua riga di B', async () => {
    const g = root.asUser(U.giovanni);
    const fromA = await g.jobs.claim(PC_A, ['claude', 'google-drive', 'meta-ads', 'ghl', 'hq-memory']);
    expect(fromA?.workspaceId ?? A).toBe(A);
    const fromB = await g.jobs.claim(PC_B, ['claude', 'google-drive']);
    expect(fromB?.workspaceId).toBe(B);
    // il computer di un'altra persona non si usa: la riga del dispositivo è di chi la registra
    expect(await errorOf(root.asUser(U.socio).jobs.claim(PC_B, ['claude']))).toMatch(/./);
  });

  it("un riferimento verso un oggetto dell'altro workspace è rifiutato anche a chi è Capo di entrambi", async () => {
    expect(
      await errorOf(root.asUser(U.giovanni).workspaces.updateSettings(A, { preferredDeviceId: PC_B })),
    ).toMatch(/altro workspace/);
    const v = await root.db.pg.query<{ id: string }>(
      `insert into public.prompt_versions (workspace_id, agent_slug, version, body, origin)
       values ($1, 'clark-kent', 99, 'prompt di B', 'manual') returning id`,
      [B],
    );
    expect(
      await errorOf(
        root.db.asUser(U.giovanni, (tx) =>
          tx.query(
            `update public.agents set active_prompt_version_id = $1 where workspace_id = $2 and slug = 'clark-kent'`,
            [v.rows[0]!.id, A],
          ),
        ),
      ),
    ).toMatch(/altro workspace/);
  });

  it('Realtime: chi è solo in A non riceve né trasmette sul canale di B', async () => {
    await root.db.pg.query(
      `insert into realtime.messages (topic, extension, event, payload) values ($1, 'broadcast', 'hq-event', '{}')`,
      [`hq:${B}`],
    );
    const n = await root.db.asUser(U.socio, async (tx) => {
      await tx.query(`select set_config('realtime.topic', $1, true)`, [`hq:${B}`]);
      const r = await tx.query<{ n: number }>(
        `select count(*)::int as n from realtime.messages where topic = realtime.topic()`,
      );
      return r.rows[0]?.n ?? 0;
    });
    expect(n).toBe(0);
  });
});

describe('super admin di piattaforma', () => {
  it('un Capo non è super admin e non usa le funzioni di piattaforma', async () => {
    const g = root.asUser(U.giovanni);
    expect(
      await errorOf(
        root.db.asUser(U.giovanni, (tx) => tx.query(`select * from public.platform_list_workspaces()`)),
      ),
    ).toMatch(/solo il gestore della piattaforma/);
    expect(
      await errorOf(
        root.db.asUser(U.giovanni, (tx) =>
          tx.query(`select public.platform_set_workspace_status($1, 'suspended')`, [B]),
        ),
      ),
    ).toMatch(/solo il gestore della piattaforma/);
    const r = await root.db.asUser(U.giovanni, (tx) =>
      tx.query<{ ok: boolean }>(`select public.am_i_platform_admin() as ok`),
    );
    expect(r.rows[0]?.ok).toBe(false);
    expect(await g.workspaces.listMine()).toHaveLength(2);
  });

  it('vede le agenzie con soli dati di servizio, non i dati di lavoro di quelle di cui non è membro', async () => {
    await root.db.pg.query(`insert into private.platform_admins (user_id) values ($1)`, [ADMIN]);
    const list = await root.db.asUser(ADMIN, (tx) =>
      tx.query<{ id: string; members: number; clients: number; capo_emails: string[]; i_am_member: boolean }>(
        `select * from public.platform_list_workspaces()`,
      ),
    );
    const b = list.rows.find((x) => x.id === B)!;
    expect(b).toMatchObject({ members: 1, clients: 1, i_am_member: false });
    expect(b.capo_emails).toEqual(['giovanni@example.com']);
    for (const t of wsTables) expect(await visibleInB(ADMIN, t), `il super admin vede ${t} di B`).toBe(0);
  });

  it("crea un'agenzia per un altro Capo senza diventarne membro; entra solo in modo esplicito e tracciato", async () => {
    const created = await root.db.asUser(ADMIN, (tx) =>
      tx.query<{ id: string }>(
        `select id from public.platform_create_workspace('Agenzia Terza', 'agenzia-terza', $1::jsonb, 'Capo@Terza.example', 'Capo Terza')`,
        [JSON.stringify(buildWorkspaceCatalog())],
      ),
    );
    const ws = created.rows[0]!.id;
    const members = await root.db.pg.query<{ n: number }>(
      `select count(*)::int as n from public.members where workspace_id = $1`,
      [ws],
    );
    expect(members.rows[0]?.n).toBe(0);
    const inv = await root.db.pg.query<{ email: string; role: string; invited_by: string }>(
      `select email, role, invited_by from public.workspace_invites where workspace_id = $1`,
      [ws],
    );
    expect(inv.rows).toEqual([{ email: 'capo@terza.example', role: 'capo', invited_by: ADMIN }]);
    // entra come Viewer in B per assistenza: lo vedono il registro e il feed di B
    await root.db.asUser(ADMIN, (tx) =>
      tx.query(`select public.platform_join_workspace($1, 'viewer', 'Assistenza')`, [B]),
    );
    expect(await visibleInB(ADMIN, 'clients')).toBe(1);
    const feed = await root.db.pg.query<{ n: number }>(
      `select count(*)::int as n from public.activity_feed where workspace_id = $1 and type = 'platform.joined'`,
      [B],
    );
    expect(feed.rows[0]?.n).toBe(1);
    await root.db.asUser(ADMIN, (tx) => tx.query(`select public.platform_leave_workspace($1)`, [B]));
    expect(await visibleInB(ADMIN, 'clients')).toBe(0);
    const audit = await root.db.asUser(ADMIN, (tx) =>
      tx.query<{ action: string }>(`select action from public.platform_audit order by at, action`),
    );
    expect(audit.rows.map((x) => x.action).sort()).toEqual(
      ['capo.invited', 'workspace.created', 'workspace.joined', 'workspace.left'].sort(),
    );
    // il registro non lo legge nessun altro
    const other = await root.db.asUser(U.giovanni, (tx) =>
      tx.query<{ n: number }>(`select count(*)::int as n from public.platform_audit`),
    );
    expect(other.rows[0]?.n).toBe(0);
  });

  it("sospende un'agenzia: i membri non leggono, non scrivono e i loro computer non prendono job; poi la riattiva", async () => {
    await root.db.asUser(ADMIN, (tx) =>
      tx.query(`select public.platform_set_workspace_status($1, 'suspended', 'Prova di sospensione')`, [A]),
    );
    const op = root.asUser(U.operatore);
    expect(await op.workspaces.listMine()).toEqual([]);
    expect(await op.clients.list(A)).toEqual([]);
    const sosp = await root.db.asUser(U.operatore, (tx) =>
      tx.query<{ name: string; suspended_reason: string }>(
        `select name, suspended_reason from public.my_suspended_workspaces()`,
      ),
    );
    expect(sosp.rows).toEqual([{ name: 'Sales Process', suspended_reason: 'Prova di sospensione' }]);
    expect(await root.asUser(U.giovanni).jobs.claim(PC_A, ['claude'])).toBeNull();
    expect(
      await errorOf(
        root.asUser(U.giovanni).clients.createNew({ workspaceId: A, name: 'Durante la sospensione' }),
      ),
    ).toMatch(/permesso negato/);
    // B (di Giovanni) continua a funzionare
    expect((await root.asUser(U.giovanni).workspaces.listMine()).map((w) => w.id)).toEqual([B]);
    await root.db.asUser(ADMIN, (tx) =>
      tx.query(`select public.platform_set_workspace_status($1, 'active')`, [A]),
    );
    expect((await op.workspaces.listMine()).map((w) => w.id)).toEqual([A]);
  });
});

describe('memoria condivisa: chi lavora sul cliente la vede, gli altri no', () => {
  it('Capo e assegnati vedono la memoria del cliente; Viewer non assegnato no; la memoria di squadra tutti', async () => {
    await root.db.pg.query(
      `insert into public.memory_entries (workspace_id, scope, client_id, title, body, author_type, author_agent_slug)
       values ($1, 'client', $2, 'Tono del cliente', 'Dare del tu.', 'agent', 'clark-kent'),
              ($1, 'team', null, 'Regola di squadra', 'Firmare sempre.', 'agent', 'alfred')`,
      [A, PILOT_CLIENT_ID],
    );
    const seen = async (userId: string) =>
      root.db.asUser(userId, async (tx) =>
        (
          await tx.query<{ title: string }>(
            `select title from public.memory_entries where workspace_id = $1 order by title`,
            [A],
          )
        ).rows.map((r) => r.title),
      );
    expect(await seen(U.giovanni)).toEqual(['Regola di squadra', 'Tono del cliente']);
    expect(await seen(U.socio)).toEqual(['Regola di squadra', 'Tono del cliente']);
    expect(await seen(U.operatore)).toEqual(['Regola di squadra', 'Tono del cliente']);
    expect(await seen(U.ospite)).toEqual(['Regola di squadra']);
  });

  it("un Operatore non assegnato a un cliente non ne vede la memoria; l'altra agenzia mai", async () => {
    const c = await root
      .asUser(U.giovanni)
      .clients.createNew({ workspaceId: A, name: 'Cliente del solo Socio', assigneeUserIds: [U.socio] });
    await root.db.pg.query(
      `insert into public.memory_entries (workspace_id, scope, client_id, title, body, author_type, author_user_id)
       values ($1, 'client', $2, 'Preferenze riservate', 'Solo chi lo segue.', 'person', $3)`,
      [A, c.id, U.socio],
    );
    const has = (userId: string) =>
      root.db.asUser(
        userId,
        async (tx) =>
          (
            await tx.query<{ n: number }>(
              `select count(*)::int as n from public.memory_entries where client_id = $1`,
              [c.id],
            )
          ).rows[0]?.n,
      );
    expect(await has(U.socio)).toBe(1);
    expect(await has(U.giovanni)).toBe(1);
    expect(await has(U.operatore)).toBe(0);
    expect(await visibleInB(U.socio, 'memory_entries')).toBe(0);
    // la ricerca full-text (search_memory, security invoker) segue le stesse regole
    const found = await root.db.asUser(U.operatore, (tx) =>
      tx.query<{ n: number }>(
        `select count(*)::int as n from public.search_memory(p_workspace_id => $1, p_query => 'riservate')`,
        [A],
      ),
    );
    expect(found.rows[0]?.n).toBe(0);
  });
});
