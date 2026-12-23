import { DEMO_USER_IDS, PILOT_CLIENT_ID, WORKSPACE_IDS } from '@hq/core';
import { devices } from '@hq/core/fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgliteDataStore } from '../src/pglite.ts';

const U = DEMO_USER_IDS;
const WS = WORKSPACE_IDS.salesProcess;
const CLIENT = PILOT_CLIENT_ID;
const [PC_UFFICIO, PORTATILE_SOCIO] = devices.map((d) => d.id) as [string, string];

let root: PgliteDataStore;
let capo: PgliteDataStore;
let manager: PgliteDataStore;
let operatore: PgliteDataStore;
let viewer: PgliteDataStore;

beforeAll(async () => {
  root = await PgliteDataStore.create();
  capo = root.asUser(U.giovanni);
  manager = root.asUser(U.socio);
  operatore = root.asUser(U.operatore);
  viewer = root.asUser(U.ospite);
});
afterAll(async () => {
  await root.close();
});

const errorOf = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error("attesa un'eccezione");
};

const newDraft = (
  extra: Partial<{
    level: 'draft' | 'action' | 'spend';
    isPublication: boolean;
    runId: string;
    payload: Record<string, unknown>;
  }> = {},
) =>
  operatore.drafts.create({
    workspaceId: WS,
    runId: extra.runId ?? null,
    clientId: CLIENT,
    agentSlug: 'clark-kent',
    actionId: 'rispondi-recensione',
    level: extra.level ?? 'action',
    isPublication: extra.isPublication ?? false,
    title: 'Risposta a una recensione',
    rationale: 'Test',
    estimatedImpact: null,
    estimatedCostEur: null,
    payload: (extra.payload ?? { testo: 'Grazie!' }) as never,
    originalPayload: null,
    diff: null,
    status: 'pending',
    decisionReason: null,
    createdBy: U.operatore,
    executedAt: null,
    executionResult: null,
    driveLinks: [],
    lockedBy: null,
    lockedUntil: null,
  });

describe('PgliteDataStore: lettura', () => {
  it('listMine restituisce i workspace con il ruolo della persona', async () => {
    const mine = await capo.workspaces.listMine();
    expect(mine.map((w) => [w.slug, w.role]).sort()).toEqual([
      ['giovanni', 'capo'],
      ['sales-process', 'capo'],
    ]);
    expect((await viewer.workspaces.listMine()).map((w) => w.role)).toEqual(['viewer']);
  });

  it('impostazioni, membri, clienti e toggle degli agenti', async () => {
    const settings = await capo.workspaces.getSettings(WS);
    expect(settings.monthlySpendCapEur).toBe(0);
    expect(settings.briefingTime).toMatch(/^\d\d:\d\d$/);
    expect((await capo.workspaces.listMembers(WS)).length).toBeGreaterThanOrEqual(4);

    const clients = await operatore.clients.list(WS);
    expect(clients.map((c) => c.id)).toContain(CLIENT);
    const mine = await operatore.clients.list(WS, { assignedTo: U.operatore });
    expect(mine.map((c) => c.id)).toEqual([CLIENT]);

    const toggles = await operatore.clients.listAgentToggles(CLIENT);
    expect(toggles).toHaveLength(19);
    expect(toggles.filter((t) => t.enabled).map((t) => t.agentSlug)).toContain('alfred');
  });

  it('dbSizeBytes passa dalla funzione db_size_bytes', async () => {
    expect(await capo.workspaces.dbSizeBytes()).toBeGreaterThan(1_000_000);
  });

  it('account e settori del cliente (estensioni)', async () => {
    const accounts = await operatore.clientExtras.listAccounts(CLIENT);
    expect(accounts.map((a) => a.service).sort()).toEqual(['ghl', 'meta-ads']);
    const sectors = await operatore.clientExtras.listSectors(CLIENT);
    expect(sectors[0]).toMatchObject({ slug: 'fitness', isPrimary: true });
    expect(await operatore.clientExtras.memberAccess(WS, U.socio, CLIENT)).toEqual({
      role: 'manager',
      isAssigned: true,
    });
  });
});

describe('PgliteDataStore: le RLS valgono attraverso il DataStore', () => {
  it('un Viewer non scrive (insert rifiutato dalle RLS, update a zero righe)', async () => {
    const msg = await errorOf(
      viewer.runs.create({
        workspaceId: WS,
        agentSlug: 'clark-kent',
        clientId: CLIENT,
        automationId: null,
        chainRunId: null,
        jobId: null,
        status: 'queued',
        input: {},
        launchedBy: null,
        deviceId: null,
        promptVersionId: null,
        modelUsage: [],
        costEstimatedEur: 0,
        costActualEur: null,
        score: null,
        attempts: 1,
        error: null,
        startedAt: null,
        finishedAt: null,
        durationMs: null,
      }),
    );
    expect(msg).toMatch(/row-level security/i);
    expect(await errorOf(viewer.clients.update(CLIENT, { description: 'x' }))).toMatch(
      /nessuna riga aggiornata/,
    );
    expect(await errorOf(viewer.clients.setAgentEnabled(CLIENT, 'tony-stark', true))).toMatch(
      /row-level security/i,
    );
  });

  it('un Operatore non cambia i toggle degli agenti, un Manager assegnato sì (e finisce nel feed)', async () => {
    expect(await errorOf(operatore.clients.setAgentEnabled(CLIENT, 'wanda-maximoff', true))).toMatch(
      /row-level security/i,
    );
    const t = await manager.clients.setAgentEnabled(CLIENT, 'wanda-maximoff', true);
    expect(t).toMatchObject({ agentSlug: 'wanda-maximoff', enabled: true, updatedBy: U.socio });
    const feed = await manager.collaboration.listActivity(WS, { clientId: CLIENT, limit: 5 });
    expect(feed.some((a) => a.type === 'client_agent.toggled')).toBe(true);
    await manager.clients.setAgentEnabled(CLIENT, 'wanda-maximoff', false);
  });

  it('bozze: il Manager approva le non-pubblicazioni, solo il Capo spese e pubblicazioni, il Viewer niente', async () => {
    const normal = await newDraft({ level: 'action' });
    expect(normal).toMatchObject({ status: 'pending', requiresCapo: false, createdBy: U.operatore });

    expect(await errorOf(operatore.drafts.decide(normal.id, { status: 'approved' }))).toMatch(
      /permesso negato/,
    );
    expect(await errorOf(viewer.drafts.decide(normal.id, { status: 'approved' }))).toMatch(
      /nessuna riga aggiornata/,
    );
    const ok = await manager.drafts.decide(normal.id, { status: 'approved' });
    expect(ok).toMatchObject({ status: 'approved', decidedBy: U.socio });

    const pub = await newDraft({ level: 'action', isPublication: true });
    expect(pub.requiresCapo).toBe(true);
    expect(await errorOf(manager.drafts.decide(pub.id, { status: 'approved' }))).toMatch(/solo il Capo/);
    expect((await capo.drafts.decide(pub.id, { status: 'approved' })).decidedBy).toBe(U.giovanni);

    const spend = await newDraft({ level: 'spend' });
    expect(await errorOf(manager.drafts.decide(spend.id, { status: 'rejected', reason: 'no' }))).toMatch(
      /solo il Capo/,
    );
  });

  it('bozza modificata: conserva il payload originale e il diff; il rifiuto richiede un motivo', async () => {
    const d = await newDraft();
    const edited = await capo.drafts.decide(d.id, {
      status: 'edited',
      payload: { testo: 'Grazie di cuore!' },
      diff: '-Grazie!\n+Grazie di cuore!',
    });
    expect(edited).toMatchObject({
      status: 'edited',
      payload: { testo: 'Grazie di cuore!' },
      originalPayload: { testo: 'Grazie!' },
    });
    expect(edited.diff).toContain('+Grazie di cuore!');

    // l'esito si registra solo dopo la presa in carico dell'esecuzione
    expect(
      await errorOf(capo.drafts.markExecuted(d.id, { ok: true, executionResult: {}, attempt: 0 })),
    ).toMatch(/presa in carico/);
    expect(await capo.drafts.claimExecution(d.id)).toMatchObject({ executionAttempts: 1 });
    const executed = await capo.drafts.markExecuted(d.id, {
      ok: true,
      executionResult: { esito: 'ok' },
      attempt: 1,
    });
    expect(executed).toMatchObject({ status: 'executed', executionResult: { esito: 'ok' } });

    const r = await newDraft();
    expect(await errorOf(capo.drafts.decide(r.id, { status: 'rejected' }))).toMatch(/motivo/);
    expect(
      (await capo.drafts.decide(r.id, { status: 'rejected', reason: 'tono sbagliato' })).decisionReason,
    ).toBe('tono sbagliato');
  });

  it('esecuzione: presa in carico atomica, mai due volte; un fallimento si ritenta, una pubblicazione al massimo 3 volte', async () => {
    const d = await newDraft({ isPublication: true });
    await capo.drafts.decide(d.id, { status: 'approved' });
    // due computer insieme: uno solo prende l'esecuzione
    const [a, b] = await Promise.all([capo.drafts.claimExecution(d.id), capo.drafts.claimExecution(d.id)]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    // lo stato non si cambia a mano: solo con la presa in carico
    expect(
      await errorOf(
        root.db.asUser(U.giovanni, (tx) =>
          tx.query(`update drafts set status = 'executed' where id = $1`, [d.id]),
        ),
      ),
    ).toMatch(/presa in carico/);
    expect(
      await errorOf(
        root.db.asUser(U.giovanni, (tx) =>
          tx.query(`update drafts set execution_attempts = 0 where id = $1`, [d.id]),
        ),
      ),
    ).toMatch(/presa in carico/);
    const failed = await capo.drafts.markExecuted(d.id, {
      ok: false,
      executionResult: { errore: 'timeout' },
      attempt: 1,
    });
    expect(failed.status).toBe('failed');
    // ritenta: stessa bozza, stesso id (chiave di idempotenza)
    expect((await capo.drafts.claimExecution(d.id))?.executionAttempts).toBe(2);
    await capo.drafts.markExecuted(d.id, { ok: false, executionResult: { errore: 'timeout' }, attempt: 2 });
    expect((await capo.drafts.claimExecution(d.id))?.executionAttempts).toBe(3);
    await capo.drafts.markExecuted(d.id, { ok: false, executionResult: { errore: 'timeout' }, attempt: 3 });
    expect(await capo.drafts.claimExecution(d.id)).toBeNull();
    // una bozza eseguita non si riprende
    const e = await newDraft();
    await capo.drafts.decide(e.id, { status: 'approved' });
    await capo.drafts.claimExecution(e.id);
    await capo.drafts.markExecuted(e.id, { ok: true, executionResult: {}, attempt: 1 });
    expect(await capo.drafts.claimExecution(e.id)).toBeNull();
    // in attesa o rifiutata: niente presa in carico
    const p = await newDraft();
    expect(await capo.drafts.claimExecution(p.id)).toBeNull();
  });

  it("l'esito chiude solo la propria presa in carico (numero del tentativo), anche per il service role", async () => {
    const d = await newDraft();
    await capo.drafts.decide(d.id, { status: 'approved' });
    expect((await capo.drafts.claimExecution(d.id))?.executionAttempts).toBe(1);
    // il lease del primo tentativo scade e un secondo computer riprende la bozza
    await root.db.pg.query(
      `update drafts set execution_lease_until = now() - interval '1 second' where id = $1`,
      [d.id],
    );
    expect((await capo.drafts.claimExecution(d.id))?.executionAttempts).toBe(2);
    // il primo tentativo, arrivato in ritardo, non chiude la presa in carico del secondo
    expect(
      await errorOf(capo.drafts.markExecuted(d.id, { ok: true, executionResult: {}, attempt: 1 })),
    ).toMatch(/tentativo/);
    expect(
      await errorOf(
        root.db.pg.query(`select * from public.complete_draft_execution($1, 1, true, '{}'::jsonb)`, [d.id]),
      ),
    ).toMatch(/tentativo/);
    expect(await capo.drafts.get(d.id)).toMatchObject({ status: 'approved' });
    const done = await capo.drafts.markExecuted(d.id, { ok: true, executionResult: {}, attempt: 2 });
    expect(done.status).toBe('executed');
  });

  it('rilascio della presa in carico senza consumare il tentativo (la run non è partita)', async () => {
    const d = await newDraft();
    await capo.drafts.decide(d.id, { status: 'approved' });
    expect((await capo.drafts.claimExecution(d.id))?.executionAttempts).toBe(1);
    // un tentativo diverso non rilascia
    expect(await capo.drafts.releaseExecution(d.id, 2)).toBe(false);
    expect(await capo.drafts.releaseExecution(d.id, 1)).toBe(true);
    expect(await capo.drafts.get(d.id)).toMatchObject({
      status: 'approved',
      executionAttempts: 0,
      executionLeaseUntil: null,
    });
    // già rilasciata: niente da rilasciare; si riprende dal tentativo 1
    expect(await capo.drafts.releaseExecution(d.id, 1)).toBe(false);
    expect((await capo.drafts.claimExecution(d.id))?.executionAttempts).toBe(1);
  });

  it('esito da verificare: nessun nuovo tentativo finché il Capo non conferma; solo il Capo, con stato "failed" invariato', async () => {
    const d = await newDraft();
    await capo.drafts.decide(d.id, { status: 'approved' });
    expect((await capo.drafts.claimExecution(d.id, 300, { idempotent: false }))?.executionAttempts).toBe(1);
    expect(await capo.drafts.beginExecution(d.id, 1)).toBe(true);
    const unknown = await capo.drafts.markExecuted(d.id, {
      ok: false,
      executionResult: { errore: 'timeout' },
      attempt: 1,
      unverified: { note: 'timeout dopo la chiamata autorizzata' },
    });
    // la tabella degli stati non cambia: resta "failed", con i campi facoltativi del "da verificare"
    expect(unknown).toMatchObject({ status: 'failed', executionLeaseUntil: null });
    expect(unknown.executionUnverifiedAt).toBeTruthy();
    expect(unknown.executionUnverifiedNote).toMatch(/timeout/);
    // blocca i nuovi tentativi (anche con idempotenza)
    expect(await capo.drafts.claimExecution(d.id)).toBeNull();
    expect(await capo.drafts.claimExecution(d.id, 300, { idempotent: false })).toBeNull();
    // i campi non si toccano a mano
    expect(
      await errorOf(
        root.db.asUser(U.giovanni, (tx) =>
          tx.query(`update drafts set execution_unverified_at = null where id = $1`, [d.id]),
        ),
      ),
    ).toMatch(/esecuzione/);
    // solo il Capo conferma: né il Manager né l'Operatore, né una chiamata di sistema
    for (const who of [manager, operatore])
      expect(await errorOf(who.drafts.confirmExecutionOutcome(d.id, 'executed'))).toMatch(/solo il Capo/);
    expect(await errorOf(root.drafts.confirmExecutionOutcome(d.id, 'executed'))).toMatch(/solo il Capo/);
    expect(await errorOf(capo.drafts.confirmExecutionOutcome(d.id, 'forse' as never))).toMatch(/non valido/);

    // "non è avvenuta": cade il blocco e si può ritentare
    const cleared = await capo.drafts.confirmExecutionOutcome(
      d.id,
      'not_executed',
      'controllato su Facebook',
    );
    expect(cleared).toMatchObject({ status: 'failed', executionUnverifiedAt: null });
    expect(cleared.executionResult).toMatchObject({
      conferma: { esito: 'not_executed', nota: 'controllato su Facebook' },
    });
    expect(await errorOf(capo.drafts.confirmExecutionOutcome(d.id, 'executed'))).toMatch(/non ha un esito/);
    expect((await capo.drafts.claimExecution(d.id))?.executionAttempts).toBe(2);
    await capo.drafts.markExecuted(d.id, {
      ok: false,
      executionResult: {},
      attempt: 2,
      unverified: { note: 'di nuovo' },
    });
    // "è avvenuta": la bozza diventa eseguita e non si ritenta mai più
    const done = await capo.drafts.confirmExecutionOutcome(d.id, 'executed', 'post visibile sulla Pagina');
    expect(done).toMatchObject({ status: 'executed', executionUnverifiedAt: null });
    expect(done.executionResult).toMatchObject({ conferma: { esito: 'executed' } });
    expect(await capo.drafts.claimExecution(d.id)).toBeNull();
  });

  it('"da verificare" non dipende da chi chiama dopo: il flag di idempotenza si salva alla prima presa in carico', async () => {
    const d = await newDraft();
    await capo.drafts.decide(d.id, { status: 'approved' });
    const first = await capo.drafts.claimExecution(d.id, 300, { idempotent: false });
    expect(first).toBeTruthy();
    expect(
      (
        await root.db.pg.query<{ v: boolean | null }>(
          `select execution_idempotent as v from drafts where id = $1`,
          [d.id],
        )
      ).rows[0]?.v,
    ).toBe(false);
    await root.db.pg.query(
      `update drafts set execution_lease_until = now() - interval '1 second' where id = $1`,
      [d.id],
    );
    // chi chiama dopo dichiara l'idempotenza (per riprendere un'azione che non la ha): non basta
    expect(await operatore.drafts.claimExecution(d.id, 300, { idempotent: true })).toBeNull();
    expect((await capo.drafts.get(d.id))?.executionUnverifiedAt).toBeTruthy();
    // il flag non si altera a mano, nemmeno da chi opera sul cliente
    expect(
      await errorOf(
        root.db.asUser(U.operatore, (tx) =>
          tx.query(`update drafts set execution_idempotent = true where id = $1`, [d.id]),
        ),
      ),
    ).toMatch(/esecuzione/);
    // una bozza non nasce con il flag valorizzato
    expect(
      await errorOf(
        root.db.asUser(U.operatore, (tx) =>
          tx.query(
            `insert into drafts (workspace_id, agent_slug, action_id, level, title, rationale, payload, status, execution_idempotent)
             select workspace_id, agent_slug, action_id, level, 'x', 'y', payload, 'pending', true from drafts where id = $1`,
            [d.id],
          ),
        ),
      ),
    ).toMatch(/senza esecuzioni/);
  });

  it('il flag non si rilassa: GHL (idempotente) riprende; una presa in carico non idempotente lo rende non idempotente per sempre', async () => {
    const g = await newDraft();
    await capo.drafts.decide(g.id, { status: 'approved' });
    await capo.drafts.claimExecution(g.id, 300, { idempotent: true });
    await root.db.pg.query(
      `update drafts set execution_lease_until = now() - interval '1 second' where id = $1`,
      [g.id],
    );
    expect((await capo.drafts.claimExecution(g.id, 300, { idempotent: false }))?.executionAttempts).toBe(2);
    expect(
      (
        await root.db.pg.query<{ v: boolean }>(`select execution_idempotent as v from drafts where id = $1`, [
          g.id,
        ])
      ).rows[0]?.v,
    ).toBe(false);
    await root.db.pg.query(
      `update drafts set execution_lease_until = now() - interval '1 second' where id = $1`,
      [g.id],
    );
    expect(await capo.drafts.claimExecution(g.id, 300, { idempotent: true })).toBeNull();
    expect((await capo.drafts.get(g.id))?.executionUnverifiedAt).toBeTruthy();
  });

  it('pubblicazioni e spese non sono mai idempotenti: il primo claim non lo dichiara a piacere', async () => {
    for (const extra of [{ isPublication: true }, { level: 'spend' as const }]) {
      const d = await newDraft(extra);
      await capo.drafts.decide(d.id, { status: 'approved' });
      // il primo chiamante dichiara l'idempotenza: il DB la ricava dal tipo di bozza
      expect(await operatore.drafts.claimExecution(d.id, 300, { idempotent: true })).toBeTruthy();
      expect(
        (
          await root.db.pg.query<{ v: boolean | null }>(
            `select execution_idempotent as v from drafts where id = $1`,
            [d.id],
          )
        ).rows[0]?.v,
      ).toBe(false);
      await root.db.pg.query(
        `update drafts set execution_lease_until = now() - interval '1 second' where id = $1`,
        [d.id],
      );
      // presa in carico scaduta senza esito: da verificare, non si riprende
      expect(await operatore.drafts.claimExecution(d.id, 300, { idempotent: true })).toBeNull();
      expect((await capo.drafts.get(d.id))?.executionUnverifiedAt).toBeTruthy();
    }
  });

  it('senza idempotenza una presa in carico scaduta senza esito (crash) diventa "da verificare"; con idempotenza si riprende', async () => {
    const d = await newDraft();
    await capo.drafts.decide(d.id, { status: 'approved' });
    await capo.drafts.claimExecution(d.id, 300, { idempotent: false });
    await root.db.pg.query(
      `update drafts set execution_lease_until = now() - interval '1 second' where id = $1`,
      [d.id],
    );
    expect(await capo.drafts.claimExecution(d.id, 300, { idempotent: false })).toBeNull();
    const after = await capo.drafts.get(d.id);
    expect(after?.executionUnverifiedAt).toBeTruthy();
    expect(after?.executionUnverifiedNote).toMatch(/interrotta/);
    expect(after).toMatchObject({ executionAttempts: 1, executionLeaseUntil: null });
    // con idempotenza (GHL) la stessa situazione si riprende, come prima
    const g = await newDraft();
    await capo.drafts.decide(g.id, { status: 'approved' });
    await capo.drafts.claimExecution(g.id);
    await root.db.pg.query(
      `update drafts set execution_lease_until = now() - interval '1 second' where id = $1`,
      [g.id],
    );
    expect((await capo.drafts.claimExecution(g.id))?.executionAttempts).toBe(2);
  });

  it("dopo l'inizio dell'esecuzione la presa in carico non si rilascia più (la guardia può aver autorizzato la scrittura)", async () => {
    const d = await newDraft();
    await capo.drafts.decide(d.id, { status: 'approved' });
    await capo.drafts.claimExecution(d.id);
    expect(await capo.drafts.beginExecution(d.id, 2)).toBe(false);
    expect(await capo.drafts.beginExecution(d.id, 1)).toBe(true);
    expect(await capo.drafts.releaseExecution(d.id, 1)).toBe(false);
    expect(await capo.drafts.get(d.id)).toMatchObject({ executionAttempts: 1 });
    // chiusa l'esecuzione, un nuovo tentativo riparte pulito e si può ancora rilasciare prima di iniziare
    await capo.drafts.markExecuted(d.id, { ok: false, executionResult: {}, attempt: 1 });
    expect((await capo.drafts.claimExecution(d.id))?.executionAttempts).toBe(2);
    expect(await capo.drafts.releaseExecution(d.id, 2)).toBe(true);
  });

  it('lock morbido atomico: con due persone insieme lo prende una sola', async () => {
    const d = await newDraft();
    const results = await Promise.allSettled([capo.drafts.lock(d.id, 60), manager.drafts.lock(d.id, 60)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const owner = (await capo.drafts.get(d.id))?.lockedBy;
    const winner = results[0]?.status === 'fulfilled' ? capo : manager;
    await winner.drafts.unlock(d.id);
    expect([U.giovanni, U.socio]).toContain(owner);
    expect(await errorOf(capo.drafts.lock('00000000-0000-4000-8000-00000000dead', 60))).toMatch(
      /non trovata/,
    );
  });

  it('lock morbido sulle bozze: il secondo utente è bloccato finché dura il lock', async () => {
    const d = await newDraft();
    const locked = await operatore.drafts.lock(d.id, 60);
    expect(locked.lockedBy).toBe(U.operatore);
    expect(await errorOf(manager.drafts.lock(d.id, 60))).toMatch(/già in modifica/);
    await operatore.drafts.unlock(d.id);
    expect((await manager.drafts.lock(d.id, 60)).lockedBy).toBe(U.socio);
  });
});

describe('PgliteDataStore: coda job', () => {
  it('enqueue con dedupeKey non crea doppioni; claim, heartbeat e completamento', async () => {
    const input = {
      workspaceId: WS,
      kind: 'agent_run' as const,
      source: 'manual' as const,
      clientId: CLIENT,
      agentSlug: 'clark-kent',
      payload: { a: 1 },
      dedupeKey: 'test:uno',
    };
    const j1 = await operatore.jobs.enqueue(input);
    expect(j1).toMatchObject({ status: 'queued', createdBy: U.operatore });
    expect(await operatore.jobs.enqueue(input)).toBeNull();

    const claimed = await operatore.jobs
      .claim(
        PORTATILE_SOCIO.replace(/./, (c) => c),
        ['claude'],
      )
      .catch((e: Error) => e);
    expect(claimed).toBeInstanceOf(Error); // il computer del socio non è dell'operatore

    const mine = devices.find((d) => d.userId === U.operatore)!.id;
    const job = await operatore.jobs.claim(mine, ['claude', 'google-drive']);
    expect(job?.id).toBe(j1?.id);
    expect(job).toMatchObject({ status: 'claimed', claimedBy: mine, attempts: 1 });
    expect(await operatore.jobs.heartbeat(mine, 120)).toBe(1);
    const started = await operatore.jobs.start(job!.id, mine);
    expect(started.status).toBe('running');
    const done = await operatore.jobs.complete(job!.id, mine, { fatto: true });
    expect(done).toMatchObject({ status: 'succeeded', result: { fatto: true } });
    expect(await operatore.jobs.claim(mine, ['claude'])).toBeNull();
  });

  it('il Viewer non accoda job; fail con retry rimette in coda', async () => {
    expect(
      await errorOf(
        viewer.jobs.enqueue({ workspaceId: WS, kind: 'heartbeat', source: 'system', clientId: CLIENT }),
      ),
    ).toMatch(/row-level security/i);
    const j = await capo.jobs.enqueue({
      workspaceId: WS,
      kind: 'heartbeat',
      source: 'manual',
      clientId: null,
    });
    const dev = PC_UFFICIO;
    const c = await capo.jobs.claim(dev, ['claude']);
    expect(c?.id).toBe(j?.id);
    const failed = await capo.jobs.fail(c!.id, dev, 'errore di prova', 0);
    expect(failed).toMatchObject({ status: 'queued', lastError: 'errore di prova' });
    const again = await capo.jobs.claim(dev, ['claude']);
    expect(again?.attempts).toBe(2);
    expect((await capo.jobs.cancel(again!.id)).status).toBe('cancelled');
  });
});

describe('PgliteDataStore: memoria, lezioni, collaborazione, costi, social', () => {
  it('memoria: scrittura, ricerca full-text in italiano, append, archivio', async () => {
    const e = await operatore.memory.write({
      workspaceId: WS,
      scope: 'client',
      clientId: CLIENT,
      sectorId: null,
      agentSlug: null,
      title: 'Orari della palestra',
      body: 'La palestra apre alle 7 e chiude alle 22. Il lunedì è chiusa la sala corsi.',
      author: { type: 'person', userId: U.operatore },
      runId: null,
      confidence: 0.9,
      expiresAt: null,
      tags: ['orari'],
    });
    expect(e).toMatchObject({
      status: 'active',
      author: { type: 'person', userId: U.operatore },
      confidence: 0.9,
    });
    const found = await operatore.memory.search({
      workspaceId: WS,
      text: 'palestra chiude',
      clientId: CLIENT,
      includeArchived: false,
      limit: 10,
    });
    expect(found.map((x) => x.id)).toContain(e.id);
    expect(found[0]?.rank).toBeGreaterThan(0);
    const appended = await operatore.memory.append(e.id, 'Aggiornamento: apre anche la domenica mattina.');
    expect(appended.body).toContain('domenica');
    expect((await capo.memory.archive(e.id)).status).toBe('archived');
    expect(
      await errorOf(
        viewer.memory.write({
          workspaceId: WS,
          scope: 'team',
          clientId: null,
          sectorId: null,
          agentSlug: null,
          title: 'x',
          body: 'y',
          author: { type: 'person', userId: U.ospite },
          runId: null,
          confidence: null,
          expiresAt: null,
          tags: [],
        }),
      ),
    ).toMatch(/row-level security/i);
  });

  it('lezioni: la propone chi opera, la decide solo il Capo', async () => {
    const l = await operatore.learning.proposeLesson({
      workspaceId: WS,
      scope: 'agent',
      clientId: null,
      sectorId: null,
      agentSlug: 'clark-kent',
      text: 'Nelle risposte negative ringrazia sempre per prima cosa.',
      evidence: [{ kind: 'note', summary: 'prova' }],
      proposedBy: { type: 'agent', agentSlug: 'clark-kent' },
    });
    expect(l.status).toBe('proposed');
    expect(await errorOf(manager.learning.decideLesson(l.id, 'active'))).toMatch(/nessuna riga aggiornata/);
    expect((await capo.learning.decideLesson(l.id, 'active')).decidedBy).toBe(U.giovanni);
    expect(
      (await capo.learning.listLessons(WS, { status: 'active', agentSlug: 'clark-kent' })).map((x) => x.id),
    ).toContain(l.id);
  });

  it('presenza, feed attività, computer e stato dei connettori', async () => {
    const p = await operatore.collaboration.upsertPresence({
      workspaceId: WS,
      userId: U.operatore,
      deviceId: null,
      clientId: CLIENT,
      view: 'cliente',
      editingDraftId: null,
    });
    const p2 = await operatore.collaboration.upsertPresence({ ...p, view: 'approvazioni' });
    expect(p2.view).toBe('approvazioni');
    const all = await capo.collaboration.listPresence(WS, { clientId: CLIENT });
    expect(all.filter((x) => x.userId === U.operatore && x.deviceId === null)).toHaveLength(1);

    const act = await operatore.collaboration.logActivity({
      workspaceId: WS,
      clientId: CLIENT,
      actor: { type: 'person', userId: U.operatore },
      type: 'run.started',
      summary: 'Operatore ha lanciato Clark Kent',
      subject: { type: 'run', id: 'abc' },
      payload: {},
    });
    expect(act.actor).toEqual({ type: 'person', userId: U.operatore });
    expect(
      await errorOf(
        operatore.collaboration.logActivity({
          workspaceId: WS,
          clientId: CLIENT,
          actor: { type: 'person', userId: U.giovanni },
          type: 'run.started',
          summary: 'finto',
          subject: null,
          payload: {},
        }),
      ),
    ).toMatch(/row-level security/i);

    const dev = await operatore.collaboration.registerDevice({
      workspaceId: WS,
      userId: U.operatore,
      machineId: 'machine-nuova',
      name: 'Nuovo PC',
      platform: 'linux',
      appVersion: '0.1.0',
      capabilities: ['claude'],
    });
    expect(dev.capabilities).toEqual(['claude']);
    const cs = await operatore.collaboration.upsertConnectorStatus({
      workspaceId: WS,
      userId: U.operatore,
      deviceId: dev.id,
      connectorId: 'ghl',
      light: 'green',
      accountLabel: 'Operatore',
      latencyMs: 120,
      detail: null,
    });
    expect(cs.light).toBe('green');
    expect(
      (await operatore.collaboration.listConnectorStatus(WS, { userId: U.operatore })).length,
    ).toBeGreaterThan(0);
  });

  it('costi: registrazione e somma mensile', async () => {
    const now = new Date();
    const month = now.toISOString().slice(0, 7);
    const before = await capo.costs.monthTotalEur(WS, month);
    await operatore.costs.record({
      workspaceId: WS,
      runId: null,
      draftId: null,
      clientId: CLIENT,
      service: 'muapi',
      model: 'img',
      units: 2,
      unit: 'image',
      costEstimatedEur: 0.5,
      costActualEur: 0.4,
      userId: U.operatore,
      accountLabel: 'agenzia',
      confirmedBy: U.operatore,
    });
    const after = await capo.costs.monthTotalEur(WS, month);
    expect(after - before).toBeCloseTo(0.4, 5);
    expect(
      await capo.costs.monthTotalEur(WS, month, { clientId: CLIENT, service: 'muapi' }),
    ).toBeGreaterThanOrEqual(0.4);
  });

  it('social: piano, versioni, transizioni senza saltare passaggi', async () => {
    const plan = await manager.social.createPlan({ workspaceId: WS, clientId: CLIENT, period: '2027-02' });
    expect(plan.status).toBe('draft');
    const v1 = await manager.social.addVersion({
      workspaceId: WS,
      planId: plan.id,
      items: [],
      clientFeedback: null,
      createdByAgent: 'wanda-maximoff',
      createdBy: U.socio,
    });
    expect(v1.version).toBe(1);
    expect(await errorOf(manager.social.transition(plan.id, 'production'))).toMatch(
      /non si salta nessuna approvazione/,
    );
    await manager.social.transition(plan.id, 'internal_review');
    expect((await manager.social.transition(plan.id, 'internal_approved')).internalApprovedBy).toBe(U.socio);
    expect((await manager.socialReader.getPlan(plan.id))?.status).toBe('internal_approved');
    expect((await manager.socialReader.latestVersion(plan.id))?.version).toBe(1);
  });
});

describe('agenti e prompt (estensione)', () => {
  it('upsert dal manifest, versioni del prompt e versione attiva', async () => {
    const { loadManifests } = await import('@hq/core');
    const { agents } = loadManifests(
      new URL('../../core/test/fixtures/agents', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
    );
    const clark = agents.find((a) => a.manifest.id === 'clark-kent')!;
    const installed = await capo.agents.upsertFromManifest(WS, clark.manifest);
    expect(installed).toMatchObject({ slug: 'clark-kent', version: '1.0.0', phase1: 'active' });
    const v = await capo.agents.addPromptVersion({
      workspaceId: WS,
      agentSlug: 'clark-kent',
      body: clark.prompt,
      origin: 'manual',
    });
    expect(v.version).toBeGreaterThanOrEqual(1);
    expect((await capo.agents.getActivePrompt(WS, 'clark-kent'))?.id).toBe(v.id);
    expect(await errorOf(operatore.agents.upsertFromManifest(WS, clark.manifest))).toMatch(
      /row-level security|nessuna riga/i,
    );
  });
});

describe('contratti promossi nel DataStore', () => {
  it('settori del cliente: setSectors sostituisce le assegnazioni, listSectors le legge', async () => {
    const before = await capo.clientExtras.listSectors(CLIENT);
    const sectors = (
      await root.db.pg.query<{ id: string; slug: string }>(
        `select id, slug from sectors where workspace_id = $1 and slug in ('fitness', 'estetica')`,
        [WS],
      )
    ).rows;
    const id = (slug: string) => sectors.find((s) => s.slug === slug)!.id;
    const after = await capo.clientExtras.setSectors(CLIENT, [
      { sectorId: id('fitness'), confidence: 0.92, isPrimary: true, source: 'agent', confirmed: true },
      { sectorId: id('estetica'), confidence: 0.4, isPrimary: false, source: 'agent', confirmed: false },
    ]);
    expect(after.map((s) => [s.slug, s.isPrimary, s.confirmed]).sort()).toEqual([
      ['estetica', false, false],
      ['fitness', true, true],
    ]);
    // un operatore non riscrive la classificazione (solo Capo o Manager assegnato)
    expect(await errorOf(operatore.clientExtras.setSectors(CLIENT, []))).toMatch(
      /permess|row-level|nessuna/i,
    );
    await capo.clientExtras.setSectors(
      CLIENT,
      before.map((s) => ({
        sectorId: s.sectorId,
        confidence: s.confidence,
        isPrimary: s.isPrimary,
        source: 'person' as const,
        confirmed: s.confirmed,
      })),
    );
  });

  it('memoria: elenco delle voci scadute ancora attive (per archiviarle)', async () => {
    const e = await capo.memory.write({
      workspaceId: WS,
      scope: 'team',
      clientId: null,
      sectorId: null,
      agentSlug: null,
      title: 'Promo di dicembre',
      body: 'Valida fino al 10 dicembre.',
      author: { type: 'person', userId: U.giovanni },
      runId: null,
      confidence: 1,
      expiresAt: '2026-12-10T00:00:00.000Z',
      tags: [],
    });
    const expired = await capo.memory.listExpiredActive(WS, new Date('2026-12-19T00:00:00Z'));
    expect(expired.map((x) => x.id)).toContain(e.id);
    expect(
      (await capo.memory.listExpiredActive(WS, new Date('2026-12-01T00:00:00Z'))).map((x) => x.id),
    ).not.toContain(e.id);
  });

  it('feedback di una run (comprese le sue bozze)', async () => {
    const run = await operatore.runs.create({
      workspaceId: WS,
      agentSlug: 'clark-kent',
      clientId: CLIENT,
      automationId: null,
      chainRunId: null,
      jobId: null,
      status: 'succeeded',
      input: {},
      launchedBy: U.operatore,
      deviceId: null,
      promptVersionId: null,
      modelUsage: [],
      costEstimatedEur: 0,
      costActualEur: null,
      score: null,
      attempts: 1,
      error: null,
      startedAt: null,
      finishedAt: null,
      durationMs: null,
    });
    const d = await newDraft({ runId: run.id });
    await capo.learning.addFeedback({
      workspaceId: WS,
      runId: null,
      draftId: d.id,
      type: 'vote',
      value: 5,
      diff: null,
      reason: null,
      kpi: null,
      givenBy: U.giovanni,
    });
    await capo.learning.addFeedback({
      workspaceId: WS,
      runId: run.id,
      draftId: null,
      type: 'process',
      value: 2,
      diff: null,
      reason: 'tentativi',
      kpi: null,
      givenBy: null,
    });
    const list = await capo.learning.listFeedback(run.id);
    expect(list.map((f) => f.type).sort()).toEqual(['process', 'vote']);
  });
});

describe('allineamenti con il frontend', () => {
  it('lezioni: proposta → attiva o ritirata; una ritirata non torna attiva (anche dal DB)', async () => {
    const l = await operatore.learning.proposeLesson({
      workspaceId: WS,
      scope: 'team',
      clientId: null,
      sectorId: null,
      agentSlug: null,
      text: 'Nelle risposte alle recensioni cita il nome dello staff',
      evidence: [],
      proposedBy: { type: 'agent', agentSlug: 'alfred' },
    });
    expect((await capo.learning.decideLesson(l.id, 'active')).status).toBe('active');
    expect((await capo.learning.decideLesson(l.id, 'retired')).status).toBe('retired');
    expect(await errorOf(capo.learning.decideLesson(l.id, 'active'))).toMatch(/non ammesso/);
    expect(
      await errorOf(
        root.db.asUser(U.giovanni, (tx) =>
          tx.query(`update lessons set status = 'proposed' where id = $1`, [l.id]),
        ),
      ),
    ).toMatch(/non ammesso/);
  });

  it('bozza approvata con modifiche: il diff unificato lo calcola il DataStore se non arriva', async () => {
    const d = await newDraft();
    const edited = await capo.drafts.decide(d.id, {
      status: 'edited',
      payload: { testo: 'Grazie di cuore!' },
    });
    expect(edited.diff).toMatch(/^--- originale\n\+\+\+ modificato\n@@/);
    expect(edited.diff).toContain('+  "testo": "Grazie di cuore!"');
  });
});

describe('modifica di una bozza con una chiamata MCP annidata', () => {
  const mcp = (message: string) => ({
    operationId: 'send-a-new-message',
    params: { body: { type: 'SMS', contactId: 'c_1', message } },
  });
  it('il testo modificato riallinea mcp.params.body.message; una modifica incoerente è rifiutata con un messaggio chiaro', async () => {
    const d = await newDraft({ payload: { contactId: 'c_1', testo: 'Ciao', mcp: mcp('Ciao') } });
    const edited = await capo.drafts.decide(d.id, {
      status: 'edited',
      payload: { contactId: 'c_1', testo: 'Ciao Giulia!', mcp: mcp('Ciao') },
    });
    expect(edited.payload).toMatchObject({ testo: 'Ciao Giulia!', mcp: mcp('Ciao Giulia!') });
    expect(edited.diff).toContain('Ciao Giulia!');
    const e = await newDraft({ payload: { contactId: 'c_1', testo: 'Ciao', mcp: mcp('Ciao') } });
    expect(
      await errorOf(
        capo.drafts.decide(e.id, {
          status: 'edited',
          payload: { contactId: 'c_1', testo: 'Ciao', mcp: mcp('Visita il nostro sito') },
        }),
      ),
    ).toMatch(/incoerente.*testo/);
    expect(await capo.drafts.get(e.id)).toMatchObject({ status: 'pending' });
  });
});
