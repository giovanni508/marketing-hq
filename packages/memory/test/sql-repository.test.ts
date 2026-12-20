import { PILOT_CLIENT_ID, sectorId, DEMO_USER_IDS as U, WORKSPACE_IDS } from '@hq/core';
import { createTestDb, type TestDb } from '@hq/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryService, SqlMemoryRepository, staticClients } from '../src/index.ts';
import { pilotClientFixture } from './fixtures.ts';
import { agentCtx, FakeLessons } from './helpers.ts';

const WS = WORKSPACE_IDS.salesProcess;
let db: TestDb;

beforeAll(async () => {
  db = await createTestDb({ seed: 'demo' });
});
afterAll(async () => {
  await db.close();
});

const svc = (repo: SqlMemoryRepository) =>
  new MemoryService({
    memory: repo,
    learning: new FakeLessons(),
    clients: staticClients([pilotClientFixture]),
  });

describe('SqlMemoryRepository su Postgres (PGlite con le migrazioni reali)', () => {
  it('scrive, legge, cerca in italiano con priorità e filtri', async () => {
    const service = svc(new SqlMemoryRepository(db.pg));
    const ctx = agentCtx({
      actor: { type: 'agent', agentSlug: 'clark-kent' },
      agentSlug: 'clark-kent',
      sectorIds: [sectorId(WS, 'fitness')],
    });
    const team = await service.write(ctx, {
      scope: 'team',
      title: 'Regole recensioni',
      body: 'Rispondere sempre alle recensioni entro 24 ore.',
    });
    const sector = await service.write(ctx, {
      scope: 'sector',
      title: 'Pattern recensioni',
      body: 'Nel fitness le recensioni con nome del coach convertono di più.',
    });
    const client = await service.write(ctx, {
      scope: 'client',
      title: 'Tono approvato',
      body: 'Nelle risposte alle recensioni niente promozioni.',
      confidence: 0.85,
      tags: ['tono'],
    });
    const own = await service.write(ctx, {
      scope: 'agent',
      title: 'Tecnica',
      body: 'Chiudere le recensioni con una domanda.',
    });

    expect(client).toMatchObject({
      scope: 'client',
      clientId: PILOT_CLIENT_ID,
      confidence: 0.85,
      tags: ['tono'],
      status: 'active',
      author: { type: 'agent', agentSlug: 'clark-kent' },
    });
    expect(await service.read(ctx, team.id)).toMatchObject({ title: 'Regole recensioni' });

    const res = await service.search(ctx, { text: 'recensione' });
    expect(res.map((r) => r.scope)).toEqual(['client', 'sector', 'team', 'agent']);
    expect(res.every((r) => r.rank > 0)).toBe(true);
    expect((await service.search(ctx, { text: 'recensione', scopes: ['team'] })).map((r) => r.id)).toEqual([
      team.id,
    ]);
    expect(await service.search(ctx, { text: 'recensione', agentSlug: 'alfred', scopes: ['agent'] })).toEqual(
      [],
    );
    expect(sector.clientId).toBeNull();
    expect(own.agentSlug).toBe('clark-kent');
  });

  it('append, supersedes con archiviazione, scadenza: le archiviate non compaiono ma restano in tabella', async () => {
    const repo = new SqlMemoryRepository(db.pg);
    const service = svc(repo);
    const ctx = agentCtx({ actor: { type: 'agent', agentSlug: 'alfred' }, agentSlug: 'alfred' });
    const oldE = await service.write(ctx, {
      scope: 'client',
      title: 'Listino vecchio',
      body: 'Abbonamento mensile 49 euro',
    });
    const newE = await service.write(ctx, {
      scope: 'client',
      title: 'Listino 2027',
      body: 'Abbonamento mensile 55 euro',
    });
    const appended = await service.append(ctx, newE.id, 'Confermato dal cliente.');
    expect(appended.body).toContain('Abbonamento mensile 55 euro');
    expect(appended.body).toContain('Confermato dal cliente.');
    const { link, archivedId } = await service.link(ctx, {
      fromId: newE.id,
      toId: oldE.id,
      relation: 'supersedes',
    });
    expect(archivedId).toBe(oldE.id);
    expect(link).toMatchObject({ fromId: newE.id, toId: oldE.id, relation: 'supersedes' });
    // ripetere il collegamento non duplica né fallisce
    await service.link(ctx, { fromId: newE.id, toId: oldE.id, relation: 'supersedes' });
    const links = await db.pg.query(`select 1 from public.memory_links where from_id = $1`, [newE.id]);
    expect(links.rows).toHaveLength(1);
    expect((await service.search(ctx, { text: 'listino' })).map((r) => r.id)).toEqual([newE.id]);
    expect(
      (await service.search(ctx, { text: 'listino', includeArchived: true })).map((r) => r.id).sort(),
    ).toEqual([newE.id, oldE.id].sort());
    await expect(service.append(ctx, oldE.id, 'x')).rejects.toMatchObject({ code: 'archived' });

    const exp = await repo.write({
      workspaceId: WS,
      scope: 'team',
      clientId: null,
      sectorId: null,
      agentSlug: null,
      title: 'Promo lampo',
      body: 'sconto lampo',
      author: { type: 'system' },
      runId: null,
      confidence: null,
      expiresAt: '2020-01-01T00:00:00Z',
      tags: [],
    });
    expect(await service.search(ctx, { text: 'lampo' })).toEqual([]);
    expect(await service.archiveExpired(WS)).toBeGreaterThanOrEqual(1);
    expect((await repo.read(exp.id))?.status).toBe('archived');
  });

  it('autore persona, run collegata e sistema vengono salvati e riletti', async () => {
    const repo = new SqlMemoryRepository(db.pg);
    const run = await db.pg.query<{ id: string }>(
      `select id from public.runs where workspace_id = $1 limit 1`,
      [WS],
    );
    const base = {
      workspaceId: WS,
      scope: 'team' as const,
      clientId: null,
      sectorId: null,
      agentSlug: null,
      confidence: null,
      expiresAt: null,
      tags: [],
    };
    const p = await repo.write({
      ...base,
      title: 'Nota capo',
      body: 'preferenza',
      author: { type: 'person', userId: U.giovanni },
      runId: run.rows[0]?.id ?? null,
    });
    expect(p.author).toEqual({ type: 'person', userId: U.giovanni });
    expect(p.runId).toBe(run.rows[0]?.id ?? null);
    const s = await repo.write({
      ...base,
      title: 'Nota sistema',
      body: 'x',
      author: { type: 'system' },
      runId: null,
    });
    expect(s.author).toEqual({ type: 'system' });
    expect(await repo.read('00000000-0000-4000-8000-0000000000ee')).toBeNull();
  });

  it("con la sessione di una persona valgono le RLS: il viewer non scrive, l'operatore sì", async () => {
    const forbidden = await db
      .asUser(U.ospite, async (tx) =>
        svc(new SqlMemoryRepository(tx)).write(
          agentCtx({ actor: { type: 'person', userId: U.ospite }, agentSlug: null }),
          { scope: 'client', title: 'Intruso', body: 'non deve passare' },
        ),
      )
      .catch((e: Error) => e.message);
    expect(forbidden).toMatch(/row-level security/);

    const written = await db.asUser(U.operatore, async (tx) => {
      const service = svc(new SqlMemoryRepository(tx));
      const ctx = agentCtx({ actor: { type: 'person', userId: U.operatore }, agentSlug: null });
      const e = await service.write(ctx, {
        scope: 'client',
        title: 'Nota operatore',
        body: 'telefonata con il titolare',
      });
      const found = await service.search(ctx, { text: 'telefonata' });
      return { e, found };
    });
    expect(written.found.map((f) => f.id)).toEqual([written.e.id]);

    // la memoria del cliente la leggono il Capo e chi è assegnato al cliente (decisione 237): il Viewer non assegnato
    // non la vede; assegnato, la legge ma non scrive
    const search = () =>
      db.asUser(U.ospite, async (tx) =>
        svc(new SqlMemoryRepository(tx)).search(
          agentCtx({ actor: { type: 'person', userId: U.ospite }, agentSlug: null }),
          { text: 'telefonata' },
        ),
      );
    expect(await search()).toHaveLength(0);
    await db.pg.query(
      `insert into public.client_assignments (workspace_id, client_id, user_id)
       select c.workspace_id, c.id, $1 from public.memory_entries m join public.clients c on c.id = m.client_id
       where m.id = $2`,
      [U.ospite, written.e.id],
    );
    expect(await search()).toHaveLength(1);
  });
});
