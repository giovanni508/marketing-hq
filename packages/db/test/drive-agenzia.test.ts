import { buildWorkspaceCatalog, DEMO_USER_IDS, WORKSPACE_IDS } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bundleMigrations } from '../src/bundle/bundle.ts';
import { PgliteDataStore } from '../src/pglite.ts';
import { errorOf } from './helpers.ts';

/**
 * Client OAuth Google di ogni agenzia (migrazione 20261220002000, decisioni 364-371): lo scrive e lo vede intero solo il
 * Capo; chi opera lo ottiene solo con la RPC dedicata; tutti vedono "configurato" e l'ID mascherato; mai tra agenzie.
 */
const U = DEMO_USER_IDS;
const SP = WORKSPACE_IDS.salesProcess;
const ADMIN = '00000000-0000-4000-8000-0000000000f1';
const EVIL = '00000000-0000-4000-8000-0000000000f2';
const MEMBRO_B = '00000000-0000-4000-8000-0000000000f3';

// valori inventati, costruiti a runtime perché lo scanner dei segreti di GitHub non li scambi per veri
const fakeClientId = (d: string, c: string) => `${d.repeat(12)}-${c.repeat(24)}.apps.googleusercontent.com`;
const fakeSecret = (c: string) => `GOCSPX-${c.repeat(28)}`;
const ID_A = fakeClientId('1', 'a');
const SECRET_A = fakeSecret('A');
const ID_B = fakeClientId('2', 'b');
const SECRET_B = fakeSecret('B');

let root: PgliteDataStore;
let B: string;

const capoA = () => root.asUser(U.giovanni);
const managerA = () => root.asUser(U.socio);
const operatoreA = () => root.asUser(U.operatore);
const viewerA = () => root.asUser(U.ospite);
const capoB = () => root.asUser(EVIL);
const membroB = () => root.asUser(MEMBRO_B);
const sql = <T extends Record<string, unknown> = Record<string, unknown>>(
  uid: string,
  q: string,
  params: unknown[] = [],
) => root.db.asUser(uid, (tx) => tx.query<T>(q, params)).then((r) => r.rows);

beforeAll(async () => {
  root = await PgliteDataStore.create();
  await root.db.pg.query(
    `insert into auth.users (id, email, email_confirmed_at) values
       ($1, 'admin@piattaforma.example', now()), ($2, 'evil@agenzia-b.example', now()),
       ($3, 'membro@agenzia-b.example', now())`,
    [ADMIN, EVIL, MEMBRO_B],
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
  await capoB().workspaces.invite({ workspaceId: B, email: 'membro@agenzia-b.example', role: 'operatore' });
  const [inv2] = await sql<{ id: string }>(MEMBRO_B, `select * from public.list_my_invites()`);
  await sql(MEMBRO_B, `select * from public.accept_workspace_invite($1)`, [inv2?.id]);
}, 60_000);
afterAll(async () => {
  await root.close();
});

describe('client Google dell’agenzia: chi scrive', () => {
  it('prima di configurare: nessun client, per nessuno', async () => {
    for (const s of [capoA(), managerA(), operatoreA(), viewerA()]) {
      expect(await s.driveClients.status(SP)).toMatchObject({
        configured: false,
        clientIdMasked: null,
        clientId: null,
        updatedAt: null,
      });
    }
    expect(await operatoreA().driveClients.credentials(SP)).toBeNull();
  });

  it('solo il Capo scrive e toglie; gli altri ruoli no', async () => {
    for (const s of [managerA(), operatoreA(), viewerA()]) {
      expect(
        await errorOf(s.driveClients.set({ workspaceId: SP, clientId: ID_A, clientSecret: SECRET_A })),
      ).toMatch(/solo il Capo/);
      expect(await errorOf(s.driveClients.clear(SP))).toMatch(/solo il Capo/);
    }
    expect((await capoA().driveClients.status(SP)).configured).toBe(false);
  });

  it('validazione: ID che finisce con .apps.googleusercontent.com, secret GOCSPX-, lunghezze massime', async () => {
    const rpc = (id: string, secret: string) =>
      sql(U.giovanni, `select * from public.set_workspace_drive_client($1, $2, $3)`, [SP, id, secret]);
    expect(await errorOf(rpc('123456789012-abc.example.com', SECRET_A))).toMatch(/ID client non valido/);
    expect(await errorOf(rpc('', SECRET_A))).toMatch(/ID client non valido/);
    expect(await errorOf(rpc(`${'a'.repeat(160)}.apps.googleusercontent.com`, SECRET_A))).toMatch(
      /ID client non valido/,
    );
    expect(await errorOf(rpc(ID_A, 'segreto-qualunque'))).toMatch(/client secret non valido/);
    expect(await errorOf(rpc(ID_A, 'GOCSPX-corto'))).toMatch(/client secret non valido/);
    expect(await errorOf(rpc(ID_A, `GOCSPX-${'a'.repeat(200)}`))).toMatch(/client secret non valido/);
    expect(await errorOf(rpc(ID_A, null as unknown as string))).toMatch(/client secret non valido/);
    // anche scrivendo la tabella da un'altra strada i vincoli tengono
    expect(
      await errorOf(
        root.db.pg.query(
          `insert into public.workspace_drive_clients (workspace_id, client_id, client_secret) values ($1, 'x', 'y')`,
          [SP],
        ),
      ),
    ).toMatch(/check constraint/);
    expect((await capoA().driveClients.status(SP)).configured).toBe(false);
  });

  it('il Capo salva (anche con spazi attorno), riscrive e toglie; il registro non contiene i valori', async () => {
    const st = await capoA().driveClients.set({ workspaceId: SP, clientId: ID_A, clientSecret: SECRET_A });
    expect(st).toMatchObject({
      configured: true,
      clientIdMasked: '111111…apps.googleusercontent.com',
      clientId: ID_A,
    });
    expect(st.updatedAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    // aggiornamento: una sola riga per agenzia
    await sql(U.giovanni, `select * from public.set_workspace_drive_client($1, $2, $3)`, [
      SP,
      `  ${ID_A} `,
      ` ${SECRET_A}  `,
    ]);
    const n = await root.db.pg.query<{ n: number }>(
      `select count(*)::int as n from public.workspace_drive_clients where workspace_id = $1`,
      [SP],
    );
    expect(n.rows[0]?.n).toBe(1);

    const feed = await sql<{ type: string; summary: string; payload: unknown; actor_user_id: string }>(
      U.socio,
      `select type, summary, payload, actor_user_id from public.activity_feed
       where workspace_id = $1 and type like 'drive.client_%' order by created_at`,
      [SP],
    );
    expect(feed.map((x) => x.summary)).toEqual([
      'Il Capo ha configurato Google Drive',
      'Il Capo ha configurato Google Drive',
    ]);
    expect(feed[0]?.actor_user_id).toBe(U.giovanni);
    const text = JSON.stringify(feed);
    expect(text).not.toContain('aaaaaaaa');
    expect(text).not.toContain('GOCSPX');

    expect(await capoA().driveClients.clear(SP)).toBe(true);
    expect(await capoA().driveClients.clear(SP)).toBe(false);
    expect((await capoA().driveClients.status(SP)).configured).toBe(false);
    const after = await sql<{ type: string }>(
      U.socio,
      `select type from public.activity_feed where workspace_id = $1 and type = 'drive.client_removed'`,
      [SP],
    );
    expect(after).toHaveLength(1);
  });

  it('agenzia sospesa: nemmeno il Capo scrive', async () => {
    await root.db.asUser(ADMIN, (tx) =>
      tx.query(`select public.platform_set_workspace_status($1, 'suspended', 'prova')`, [B]),
    );
    expect(
      await errorOf(capoB().driveClients.set({ workspaceId: B, clientId: ID_B, clientSecret: SECRET_B })),
    ).toMatch(/permesso negato|non attiva/);
    await root.db.asUser(ADMIN, (tx) =>
      tx.query(`select public.platform_set_workspace_status($1, 'active', null)`, [B]),
    );
  });
});

describe('client Google dell’agenzia: chi legge', () => {
  beforeAll(async () => {
    await capoA().driveClients.set({ workspaceId: SP, clientId: ID_A, clientSecret: SECRET_A });
  });

  it('tutti i membri vedono configurato e l’ID mascherato; l’ID intero solo il Capo; il secret mai', async () => {
    for (const s of [managerA(), operatoreA(), viewerA()]) {
      const st = await s.driveClients.status(SP);
      expect(st).toMatchObject({
        configured: true,
        clientIdMasked: '111111…apps.googleusercontent.com',
        clientId: null,
      });
      expect(JSON.stringify(st)).not.toContain('aaaaaaaa');
      expect(JSON.stringify(st)).not.toContain('GOCSPX');
    }
    const c = await capoA().driveClients.status(SP);
    expect(c.clientId).toBe(ID_A);
    expect(JSON.stringify(c)).not.toContain('GOCSPX');
  });

  it('nessuna lettura diretta della tabella, per nessun ruolo', async () => {
    for (const uid of [U.giovanni, U.socio, U.operatore, U.ospite]) {
      expect(await errorOf(sql(uid, `select * from public.workspace_drive_clients`))).toMatch(
        /permission denied/,
      );
      expect(await errorOf(sql(uid, `select client_secret from public.workspace_drive_clients`))).toMatch(
        /permission denied/,
      );
      expect(
        await errorOf(
          sql(
            uid,
            `update public.workspace_drive_clients set client_secret = 'GOCSPX-' || 'XXXXXXXXXXXXXXXX' where true`,
          ),
        ),
      ).toMatch(/permission denied/);
      expect(await errorOf(sql(uid, `delete from public.workspace_drive_clients`))).toMatch(
        /permission denied/,
      );
    }
  });

  it('i valori interi li dà la RPC a chi opera (Capo, Manager, Operatore), mai al Viewer', async () => {
    for (const s of [capoA(), managerA(), operatoreA()])
      expect(await s.driveClients.credentials(SP)).toEqual({ clientId: ID_A, clientSecret: SECRET_A });
    expect(await errorOf(viewerA().driveClients.credentials(SP))).toMatch(/permesso negato/);
  });

  it('la RPC non è chiamabile senza sessione (anon) né da chi non è membro', async () => {
    expect(
      await errorOf(
        root.db.pg.exec(`set role anon; select * from public.get_workspace_drive_client('${SP}')`),
      ),
    ).toMatch(/permission denied/);
    await root.db.pg.exec('reset role');
    expect(
      await errorOf(
        sql('00000000-0000-4000-8000-0000000000aa', `select * from public.get_workspace_drive_client($1)`, [
          SP,
        ]),
      ),
    ).toMatch(/permesso negato/);
  });
});

describe('isolamento tra agenzie', () => {
  beforeAll(async () => {
    await capoB().driveClients.set({ workspaceId: B, clientId: ID_B, clientSecret: SECRET_B });
  });

  it('ognuno ha il suo client e vede solo quello della propria agenzia', async () => {
    expect(await capoA().driveClients.credentials(SP)).toEqual({ clientId: ID_A, clientSecret: SECRET_A });
    expect(await capoB().driveClients.credentials(B)).toEqual({ clientId: ID_B, clientSecret: SECRET_B });
    expect(await membroB().driveClients.credentials(B)).toEqual({ clientId: ID_B, clientSecret: SECRET_B });
  });

  it('un membro (anche Capo) di B non legge, non scrive e non toglie il client di A', async () => {
    for (const s of [capoB(), membroB()]) {
      expect(await errorOf(s.driveClients.credentials(SP))).toMatch(/permesso negato/);
      expect(await errorOf(s.driveClients.status(SP))).toMatch(/permesso negato/);
      expect(
        await errorOf(s.driveClients.set({ workspaceId: SP, clientId: ID_B, clientSecret: SECRET_B })),
      ).toMatch(/solo il Capo/);
      expect(await errorOf(s.driveClients.clear(SP))).toMatch(/solo il Capo/);
    }
    expect(await capoA().driveClients.credentials(SP)).toEqual({ clientId: ID_A, clientSecret: SECRET_A });
  });

  it('e viceversa: il Capo di A non tocca B', async () => {
    expect(await errorOf(capoA().driveClients.credentials(B))).toMatch(/permesso negato/);
    expect(await errorOf(capoA().driveClients.clear(B))).toMatch(/solo il Capo/);
    expect(await membroB().driveClients.credentials(B)).not.toBeNull();
  });

  it('un membro di B (operatore) non scrive nemmeno nella sua agenzia e non vede l’ID intero', async () => {
    expect(
      await errorOf(membroB().driveClients.set({ workspaceId: B, clientId: ID_A, clientSecret: SECRET_A })),
    ).toMatch(/solo il Capo/);
    expect((await membroB().driveClients.status(B)).clientId).toBeNull();
  });

  it('togliere il client di B non tocca quello di A', async () => {
    expect(await capoB().driveClients.clear(B)).toBe(true);
    expect(await membroB().driveClients.credentials(B)).toBeNull();
    expect(await capoA().driveClients.credentials(SP)).not.toBeNull();
  });
});

describe('bundle incrementale', () => {
  it('--da 20261220002000 parte dalla migrazione nuova (poi solo quelle successive)', () => {
    const { sql: text, included } = bundleMigrations({ from: '20261220002000' });
    // le migrazioni arrivate dopo (es. 20261220002100) seguono: contano solo l'inizio e l'assenza dello schema base
    expect(included[0]).toBe('20261220002000_drive_client_agenzia.sql');
    expect(included.every((f) => f >= '20261220002000')).toBe(true);
    expect(text).toContain('workspace_drive_clients');
    expect(text.match(/^-- \d{14}_/gm)?.[0]).toBe('-- 20261220002000_');
    expect(text).not.toContain('create table public.workspaces');
  });
});
