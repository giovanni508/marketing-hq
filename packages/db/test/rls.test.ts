import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from '../src/testing/index.ts';
import { CLIENT, errorOf, insertDraft, U, WS } from './helpers.ts';

let db: TestDb;
const OTHER_USER = '00000000-0000-4000-8000-0000000000b1';
let otherClient: string;

beforeAll(async () => {
  db = await createTestDb();
  // Una persona che sta solo nel workspace "Giovanni", e un cliente di quel workspace.
  await db.pg.query(`insert into auth.users (id, email) values ($1, 'solo.giovanni@example.com')`, [
    OTHER_USER,
  ]);
  await db.pg.query(
    `insert into public.members (workspace_id, user_id, role, display_name, email) values ($1, $2, 'operatore', 'Solo Giovanni', 'solo.giovanni@example.com')`,
    [WS.giovanni, OTHER_USER],
  );
  const c = await db.pg.query<{ id: string }>(
    `insert into public.clients (workspace_id, slug, name) values ($1, 'progetto-personale', 'Progetto personale') returning id`,
    [WS.giovanni],
  );
  otherClient = c.rows[0]!.id;
});
afterAll(async () => {
  await db.close();
});

const count = async (userId: string, sql: string, params: unknown[] = []) =>
  db.asUser(userId, async (tx) => (await tx.query<{ n: number }>(sql, params)).rows[0]!.n);

describe('isolamento tra workspace', () => {
  it('ognuno vede solo i workspace di cui è membro', async () => {
    expect(await count(U.giovanni, 'select count(*)::int as n from public.workspaces')).toBe(2);
    expect(await count(U.socio, 'select count(*)::int as n from public.workspaces')).toBe(1);
    expect(await count(OTHER_USER, 'select count(*)::int as n from public.workspaces')).toBe(1);
  });

  it('i dati di Sales Process sono invisibili a chi sta solo in Giovanni, e viceversa', async () => {
    expect(
      await count(OTHER_USER, 'select count(*)::int as n from public.clients where id = $1', [CLIENT]),
    ).toBe(0);
    expect(
      await count(OTHER_USER, 'select count(*)::int as n from public.client_agents where client_id = $1', [
        CLIENT,
      ]),
    ).toBe(0);
    expect(
      await count(U.socio, 'select count(*)::int as n from public.clients where id = $1', [otherClient]),
    ).toBe(0);
    expect(await count(U.socio, 'select count(*)::int as n from public.agents')).toBe(19);
    expect(await count(U.giovanni, 'select count(*)::int as n from public.agents')).toBe(38);
  });

  it('non si scrive in un workspace di cui non si è membri', async () => {
    const msg = await errorOf(
      db.asUser(U.operatore, (tx) =>
        insertDraft(tx, { level: 'draft', clientId: null, workspaceId: WS.giovanni }),
      ),
    );
    expect(msg).toMatch(/row-level security/);
  });

  it('una riga non può puntare a un cliente di un altro workspace', async () => {
    // Giovanni è Capo in entrambi: le RLS lo lascerebbero passare, la chiave composita no.
    const msg = await errorOf(
      db.asUser(U.giovanni, (tx) =>
        insertDraft(tx, { level: 'draft', clientId: otherClient, workspaceId: WS.salesProcess }),
      ),
    );
    expect(msg).toMatch(/foreign key/);
  });

  it('gli anonimi non vedono nulla', async () => {
    const msg = await errorOf(db.asAnon((tx) => tx.query('select * from public.clients')));
    expect(msg).toMatch(/permission denied/);
  });
});

describe('Viewer: sola lettura', () => {
  it('legge ma non crea clienti, bozze, memoria, job', async () => {
    expect(await count(U.ospite, 'select count(*)::int as n from public.clients')).toBe(1);
    expect(
      await errorOf(
        db.asUser(U.ospite, (tx) =>
          tx.query(`insert into public.clients (workspace_id, slug, name) values ($1, 'x-demo', 'X')`, [
            WS.salesProcess,
          ]),
        ),
      ),
    ).toMatch(/row-level security/);
    expect(await errorOf(db.asUser(U.ospite, (tx) => insertDraft(tx, { level: 'draft' })))).toMatch(
      /row-level security/,
    );
    expect(
      await errorOf(
        db.asUser(U.ospite, (tx) =>
          tx.query(
            `insert into public.memory_entries (workspace_id, scope, title, body, author_type) values ($1, 'team', 't', 'b', 'system')`,
            [WS.salesProcess],
          ),
        ),
      ),
    ).toMatch(/row-level security/);
    expect(
      await errorOf(
        db.asUser(U.ospite, (tx) =>
          tx.query(
            `insert into public.job_queue (workspace_id, kind, source) values ($1, 'agent_run', 'manual')`,
            [WS.salesProcess],
          ),
        ),
      ),
    ).toMatch(/row-level security/);
  });

  it('non modifica né approva bozze né toggle (nessuna riga toccata)', async () => {
    const draftId = await db.asUser(U.operatore, (tx) => insertDraft(tx, { level: 'draft' }));
    const upd = await db.asUser(U.ospite, (tx) =>
      tx.query(`update public.drafts set status = 'approved' where id = $1`, [draftId]),
    );
    expect(upd.affectedRows).toBe(0);
    const tog = await db.asUser(U.ospite, (tx) =>
      tx.query(`update public.client_agents set enabled = true where client_id = $1`, [CLIENT]),
    );
    expect(tog.affectedRows).toBe(0);
  });
});

describe('Operatore: lancia e crea bozze, non approva', () => {
  it('crea run e bozze sul cliente assegnato', async () => {
    await db.asUser(U.operatore, async (tx) => {
      await tx.query(
        `insert into public.runs (workspace_id, agent_slug, client_id, launched_by, status) values ($1, 'tony-stark', $2, $3, 'running')`,
        [WS.salesProcess, CLIENT, U.operatore],
      );
      const id = await insertDraft(tx, { level: 'spend' });
      const r = await tx.query<{ created_by: string; requires_capo: boolean }>(
        'select created_by, requires_capo from public.drafts where id = $1',
        [id],
      );
      expect(r.rows[0]).toEqual({ created_by: U.operatore, requires_capo: true });
    });
  });

  it('non approva una spesa', async () => {
    const id = await db.asUser(U.operatore, (tx) => insertDraft(tx, { level: 'spend' }));
    const msg = await errorOf(
      db.asUser(U.operatore, (tx) =>
        tx.query(`update public.drafts set status = 'approved' where id = $1`, [id]),
      ),
    );
    expect(msg).toMatch(/permesso negato/);
    expect(msg).toMatch(/solo il Capo/);
  });

  it('non approva nemmeno una bozza normale, ma può modificarla mentre è in attesa', async () => {
    const id = await db.asUser(U.operatore, (tx) => insertDraft(tx, { level: 'draft' }));
    await db.asUser(U.operatore, (tx) =>
      tx.query(`update public.drafts set payload = '{"testo":"ciao!"}' where id = $1`, [id]),
    );
    expect(
      await errorOf(
        db.asUser(U.operatore, (tx) =>
          tx.query(`update public.drafts set status = 'approved' where id = $1`, [id]),
        ),
      ),
    ).toMatch(/permesso negato/);
  });

  it('non crea bozze su un cliente non assegnato', async () => {
    const other = await db.pg.query<{ id: string }>(
      `insert into public.clients (workspace_id, slug, name) values ($1, 'non-assegnato', 'Non assegnato') returning id`,
      [WS.salesProcess],
    );
    expect(
      await errorOf(
        db.asUser(U.operatore, (tx) => insertDraft(tx, { level: 'draft', clientId: other.rows[0]!.id })),
      ),
    ).toMatch(/row-level security/);
  });

  it('non nasce una bozza già approvata', async () => {
    const msg = await errorOf(
      db.asUser(U.operatore, (tx) =>
        tx.query(
          `insert into public.drafts (workspace_id, client_id, agent_slug, action_id, level, title, payload, status)
           values ($1, $2, 'tony-stark', 'x', 'draft', 't', '{}', 'approved')`,
          [WS.salesProcess, CLIENT],
        ),
      ),
    );
    expect(msg).toMatch(/in attesa/);
  });
});

describe('Manager: approva le bozze non di spesa dei clienti assegnati', () => {
  it('approva una bozza normale e ne risulta il decisore', async () => {
    const id = await db.asUser(U.operatore, (tx) => insertDraft(tx, { level: 'draft' }));
    const r = await db.asUser(U.socio, (tx) =>
      tx.query<{ decided_by: string; status: string }>(
        `update public.drafts set status = 'edited', payload = '{"testo":"modificato"}', diff = '-ciao +modificato'
         where id = $1 returning decided_by, status`,
        [id],
      ),
    );
    expect(r.rows[0]).toEqual({ decided_by: U.socio, status: 'edited' });
  });

  it('non approva spese né pubblicazioni', async () => {
    const spend = await db.asUser(U.operatore, (tx) => insertDraft(tx, { level: 'spend' }));
    const pub = await db.asUser(U.operatore, (tx) =>
      insertDraft(tx, { level: 'action', isPublication: true }),
    );
    for (const id of [spend, pub])
      expect(
        await errorOf(
          db.asUser(U.socio, (tx) =>
            tx.query(`update public.drafts set status = 'approved' where id = $1`, [id]),
          ),
        ),
      ).toMatch(/solo il Capo/);
  });

  it('il rifiuto richiede un motivo', async () => {
    const id = await db.asUser(U.operatore, (tx) => insertDraft(tx, { level: 'draft' }));
    expect(
      await errorOf(
        db.asUser(U.socio, (tx) =>
          tx.query(`update public.drafts set status = 'rejected' where id = $1`, [id]),
        ),
      ),
    ).toMatch(/motivo/);
  });
});

describe('Capo', () => {
  it('approva spese e pubblicazioni; poi il contenuto non cambia più', async () => {
    const id = await db.asUser(U.operatore, (tx) => insertDraft(tx, { level: 'spend' }));
    const r = await db.asUser(U.giovanni, (tx) =>
      tx.query<{ decided_by: string }>(
        `update public.drafts set status = 'approved' where id = $1 returning decided_by`,
        [id],
      ),
    );
    expect(r.rows[0]?.decided_by).toBe(U.giovanni);
    expect(
      await errorOf(
        db.asUser(U.operatore, (tx) =>
          tx.query(`update public.drafts set payload = '{"x":1}' where id = $1`, [id]),
        ),
      ),
    ).toMatch(/già decisa/);
    // esecuzione dopo l'approvazione: mai con un update diretto, solo con presa in carico ed esito
    expect(
      await errorOf(
        db.asUser(U.operatore, (tx) =>
          tx.query(`update public.drafts set status = 'executed' where id = $1`, [id]),
        ),
      ),
    ).toMatch(/presa in carico/);
    const ex = await db.asUser(U.operatore, async (tx) => {
      await tx.query(`select * from public.claim_draft_execution($1)`, [id]);
      return tx.query<{ executed_at: string | null }>(
        `select executed_at from public.complete_draft_execution($1, 1, true, '{"ok":true}'::jsonb)`,
        [id],
      );
    });
    expect(ex.rows[0]?.executed_at).not.toBeNull();
    // nessun salto: da eseguita non si torna indietro
    expect(
      await errorOf(
        db.asUser(U.giovanni, (tx) =>
          tx.query(`update public.drafts set status = 'pending' where id = $1`, [id]),
        ),
      ),
    ).toMatch(/non ammesso/);
  });

  it('nessuno falsifica chi ha deciso', async () => {
    const id = await db.asUser(U.operatore, (tx) => insertDraft(tx, { level: 'draft' }));
    const r = await db.asUser(U.operatore, (tx) =>
      tx.query<{ decided_by: string | null }>(
        `update public.drafts set decided_by = $2 where id = $1 returning decided_by`,
        [id, U.giovanni],
      ),
    );
    expect(r.rows[0]?.decided_by).toBeNull();
  });
});

describe('toggle degli agenti per cliente', () => {
  it('Operatore no, Manager assegnato sì, con voce nel feed attività', async () => {
    const op = await db.asUser(U.operatore, (tx) =>
      tx.query(
        `update public.client_agents set enabled = true where client_id = $1 and agent_slug = 'tony-stark'`,
        [CLIENT],
      ),
    );
    expect(op.affectedRows).toBe(0);

    await db.asUser(U.socio, (tx) =>
      tx.query(
        `update public.client_agents set enabled = true where client_id = $1 and agent_slug = 'tony-stark'`,
        [CLIENT],
      ),
    );
    const row = await db.pg.query<{ enabled: boolean; updated_by: string }>(
      `select enabled, updated_by from public.client_agents where client_id = $1 and agent_slug = 'tony-stark'`,
      [CLIENT],
    );
    expect(row.rows[0]).toEqual({ enabled: true, updated_by: U.socio });
    const feed = await db.pg.query<{ summary: string; actor_user_id: string }>(
      `select summary, actor_user_id from public.activity_feed where type = 'client_agent.toggled'`,
    );
    expect(feed.rows).toEqual([
      { summary: 'Socio Demo ha acceso Tony Stark per Palestra Demo Pilota', actor_user_id: U.socio },
    ]);
  });

  it('solo Capo e Manager cambiano gli override delle automazioni', async () => {
    expect(
      await errorOf(
        db.asUser(U.operatore, (tx) =>
          tx.query(
            `insert into public.client_automations (workspace_id, client_id, agent_slug, automation_id, enabled) values ($1, $2, 'clark-kent', 'clark-kent.risposta-recensioni', true)`,
            [WS.salesProcess, CLIENT],
          ),
        ),
      ),
    ).toMatch(/row-level security/);
    await db.asUser(U.giovanni, (tx) =>
      tx.query(
        `insert into public.client_automations (workspace_id, client_id, agent_slug, automation_id, enabled) values ($1, $2, 'clark-kent', 'clark-kent.risposta-recensioni', true)`,
        [WS.salesProcess, CLIENT],
      ),
    );
  });
});

describe('membri e impostazioni', () => {
  it('solo il Capo cambia ruoli e tetto di spesa', async () => {
    const m = await db.asUser(U.socio, (tx) =>
      tx.query(`update public.members set role = 'capo' where user_id = $1 and workspace_id = $2`, [
        U.socio,
        WS.salesProcess,
      ]),
    );
    expect(m.affectedRows).toBe(0);
    const s = await db.asUser(U.socio, (tx) =>
      tx.query(`update public.workspace_settings set monthly_spend_cap_eur = 100 where workspace_id = $1`, [
        WS.salesProcess,
      ]),
    );
    expect(s.affectedRows).toBe(0);
    const ok = await db.asUser(U.giovanni, (tx) =>
      tx.query(`update public.workspace_settings set monthly_spend_cap_eur = 0 where workspace_id = $1`, [
        WS.salesProcess,
      ]),
    );
    expect(ok.affectedRows).toBe(1);
  });
});
