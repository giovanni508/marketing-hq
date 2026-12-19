import {
  AgentLauncher,
  createRunnerHandler,
  FakeExecutor,
  JobQueue,
  Runner,
  RunnerRefusal,
  renderHqOutput,
  Worker,
} from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLIENT, createWorld, DEVICE, U, type World, WS } from './world.ts';

let w: World;
beforeAll(async () => {
  w = await createWorld();
  await w.capo.clients.setAgentEnabled(CLIENT, 'clark-kent', true);
});
afterAll(async () => {
  await w.close();
});

const launcher = () => new AgentLauncher({ store: w.operatore, agents: w.registry });

describe('lancio: accoda il job e restituisce lo stato "in coda"', () => {
  it('il lancio non crea subito la run: accoda un job manuale con i connettori richiesti', async () => {
    const r = await launcher().launch(
      {
        workspaceId: WS,
        agentSlug: 'clark-kent',
        clientId: CLIENT,
        instructions: 'Solo le recensioni di ieri',
      },
      U.operatore,
    );
    expect(r.state).toBe('queued');
    expect(r.run).toBeNull();
    expect(r.job).toMatchObject({
      kind: 'agent_run',
      source: 'manual',
      agentSlug: 'clark-kent',
      clientId: CLIENT,
      status: 'queued',
      payload: { instructions: 'Solo le recensioni di ieri' },
    });
    expect(r.job.requiredCapabilities).toEqual(['claude', 'ghl']);
  });

  it('con una chiave anti-doppione un secondo lancio restituisce lo stesso job (ordini da Telegram)', async () => {
    const req = {
      workspaceId: WS,
      agentSlug: 'clark-kent',
      clientId: CLIENT,
      instructions: 'Ordine da Telegram',
      dedupeKey: 'telegram:order:00000000-0000-4000-8000-00000000f001',
    };
    const first = await launcher().launch(req, U.operatore);
    const second = await launcher().launch(req, U.operatore);
    expect(second.job.id).toBe(first.job.id);
    const n = await w.root.db.pg.query<{ n: number }>(
      `select count(*)::int as n from job_queue where dedupe_key = $1`,
      [req.dedupeKey],
    );
    expect(n.rows[0]?.n).toBe(1);
  });

  it('una chiave anti-doppione occupata da un job di un altro non si "adotta": errore, nessun secondo job', async () => {
    const key = 'telegram:order:chiave-occupata-da-un-altro';
    await w.root.db.pg.query(
      `insert into job_queue (workspace_id, client_id, kind, source, agent_slug, payload, dedupe_key, created_by)
       values ($1, $2, 'agent_run', 'manual', 'clark-kent', '{}', $3, $4)`,
      [WS, CLIENT, key, U.socio],
    );
    const err = await launcher()
      .launch({ workspaceId: WS, agentSlug: 'clark-kent', clientId: CLIENT, dedupeKey: key }, U.operatore)
      .catch((e) => e);
    expect(err).toBeInstanceOf(RunnerRefusal);
    expect(err.code).toBe('launch_key_taken');
    // stessa persona ma altro agente: nemmeno
    await w.root.db.pg.query(
      `insert into job_queue (workspace_id, client_id, kind, source, agent_slug, payload, dedupe_key, created_by)
       values ($1, $2, 'agent_run', 'manual', 'tony-stark', '{}', 'telegram:order:altro-agente', $3)`,
      [WS, CLIENT, U.operatore],
    );
    const err2 = await launcher()
      .launch(
        {
          workspaceId: WS,
          agentSlug: 'clark-kent',
          clientId: CLIENT,
          dedupeKey: 'telegram:order:altro-agente',
        },
        U.operatore,
      )
      .catch((e) => e);
    expect(err2.code).toBe('launch_key_taken');
    const n = await w.root.db.pg.query<{ n: number }>(
      `select count(*)::int as n from job_queue where dedupe_key = $1`,
      [key],
    );
    expect(n.rows[0]?.n).toBe(1);
  });

  it('agente spento o sconosciuto: rifiuto immediato, nessun job', async () => {
    const before = (await w.root.db.pg.query(`select count(*)::int as n from job_queue`)).rows[0];
    const err = await launcher()
      .launch({ workspaceId: WS, agentSlug: 'tony-stark', clientId: CLIENT }, U.operatore)
      .catch((e) => e);
    expect(err).toBeInstanceOf(RunnerRefusal);
    expect(err.code).toBe('agent_off_for_client');
    const after = (await w.root.db.pg.query(`select count(*)::int as n from job_queue`)).rows[0];
    expect(after).toEqual(before);
  });

  it('quando un computer prende il job la run nasce e lo stato la segue', async () => {
    await w.root.db.pg.query(`update job_queue set status = 'cancelled' where status = 'queued'`);
    const l = launcher();
    const launched = await l.launch(
      { workspaceId: WS, agentSlug: 'clark-kent', clientId: CLIENT },
      U.operatore,
    );
    const out = renderHqOutput({
      schema: 'hq-output/1',
      agent: 'clark-kent',
      automationId: null,
      status: 'nothing_to_do',
      summary: 'Nessuna recensione nuova',
    });
    const runner = new Runner({
      store: w.operatore,
      executor: new FakeExecutor(() => out),
      drive: w.drive,
      bus: w.bus,
      agents: w.registry,
    });
    const worker = new Worker({
      queue: new JobQueue({ jobs: w.operatore.jobs }),
      workspaceId: WS,
      deviceId: DEVICE.operatore,
      userId: U.operatore,
      capabilities: () => ['claude', 'ghl'],
      handlers: { agent_run: createRunnerHandler(runner) },
    });
    await worker.tick();
    const now = await l.refresh(launched.job.id);
    expect(now.state).toBe('done');
    expect(now.run).toMatchObject({ jobId: launched.job.id, status: 'succeeded' });
    expect(now.job.runId).toBe(now.run?.id);
  });

  it('automazione reale o di spesa "in arrivo" di un agente attivo: rifiutata dal lancio e dal Runner, anche come esecuzione', async () => {
    await w.capo.clients.setAgentEnabled(CLIENT, 'tony-stark', true);
    const before = (await w.root.db.pg.query(`select count(*)::int as n from job_queue`)).rows[0];
    const err = await launcher()
      .launch(
        {
          workspaceId: WS,
          agentSlug: 'tony-stark',
          clientId: CLIENT,
          automationId: 'tony-stark.crea-campagna',
        },
        U.operatore,
      )
      .catch((e) => e);
    expect(err).toBeInstanceOf(RunnerRefusal);
    expect(err.code).toBe('automation_not_active');
    expect((await w.root.db.pg.query(`select count(*)::int as n from job_queue`)).rows[0]).toEqual(before);

    const executor = new FakeExecutor(() => 'mai chiamato');
    const runner = new Runner({
      store: w.operatore,
      executor,
      drive: w.drive,
      bus: w.bus,
      agents: w.registry,
    });
    const base = {
      workspaceId: WS,
      agentSlug: 'tony-stark',
      clientId: CLIENT,
      launchedBy: U.operatore,
      deviceId: DEVICE.operatore,
    };
    const direct = await runner.launch({ ...base, automationId: 'tony-stark.crea-campagna' }).catch((e) => e);
    expect(direct).toBeInstanceOf(RunnerRefusal);
    expect(direct.code).toBe('automation_not_active');

    // una bozza di spesa dell'automazione in arrivo, anche approvata, non si esegue
    const d = await w.operatore.drafts.create({
      workspaceId: WS,
      runId: null,
      clientId: CLIENT,
      agentSlug: 'tony-stark',
      actionId: 'crea-campagna',
      level: 'spend',
      isPublication: false,
      title: 'Campagna',
      rationale: 'r',
      estimatedImpact: null,
      estimatedCostEur: 1,
      payload: {},
      originalPayload: null,
      diff: null,
      status: 'pending',
      decisionReason: null,
      createdBy: null,
      executedAt: null,
      executionResult: null,
      driveLinks: [],
      lockedBy: null,
      lockedUntil: null,
    });
    await w.capo.drafts.decide(d.id, { status: 'approved' });
    const exec = await runner.launch({ ...base, automationId: null, approvedDraftId: d.id }).catch((e) => e);
    expect(exec).toBeInstanceOf(RunnerRefusal);
    // l'azione è chiusa perché solo automazioni in arrivo la usano (isActionActive): codice dell'azione
    expect(exec.code).toBe('action_not_active');
    expect(executor.calls).toHaveLength(0);
    expect(await w.capo.drafts.get(d.id)).toMatchObject({ status: 'approved', executionAttempts: 0 });
  });

  it('ordine a Nick Fury: un lancio di Nick Fury con il testo come istruzioni (finché è "in arrivo" è rifiutato)', async () => {
    const err = await launcher()
      .orderToFury({ workspaceId: WS, clientId: null, text: 'Prepara la campagna di gennaio' }, U.operatore)
      .catch((e) => e);
    expect(err).toBeInstanceOf(RunnerRefusal);
    expect(err.code).toBe('agent_unknown');
  });
});
