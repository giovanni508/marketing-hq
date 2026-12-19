import {
  checkDbSize,
  deviceCapabilities,
  FakeExecutor,
  type Job,
  JobQueue,
  JobSkipped,
  Worker,
} from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLIENT, createWorld, DEVICE, errorOf, sleep, U, type World, WS } from './world.ts';

let w: World;
beforeAll(async () => {
  w = await createWorld();
});
afterAll(async () => {
  await w.close();
});

const queueFor = (store = w.operatore) => new JobQueue({ jobs: store.jobs, bus: w.bus });

const enqueue = (extra: Record<string, unknown> = {}) =>
  queueFor().enqueue({
    workspaceId: WS,
    kind: 'agent_run',
    source: 'system',
    clientId: CLIENT,
    agentSlug: 'clark-kent',
    ...extra,
  });

async function drain(): Promise<void> {
  // svuota la coda tra un test e l'altro
  await w.root.db.pg.query(
    `update job_queue set status = 'cancelled' where status in ('queued','claimed','running')`,
  );
}

describe('coda: claim atomico e lease', () => {
  it('lo stesso job non va mai a due computer, anche con claim in parallelo', async () => {
    await drain();
    for (let i = 0; i < 4; i++) await enqueue();
    const stores = [w.capo, w.manager, w.operatore];
    const devices = [DEVICE.pcUfficio, DEVICE.socio, DEVICE.operatore];
    const taken = await Promise.all(
      Array.from({ length: 9 }, (_, i) =>
        queueFor(stores[i % 3]).claimNext(devices[i % 3]!, ['claude', 'ghl']),
      ),
    );
    const ids = taken.filter((j): j is Job => j !== null).map((j) => j.id);
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
    expect(w.events.filter((e) => e.type === 'job.claimed').length).toBeGreaterThanOrEqual(4);
  });

  it('lease scaduto: il job torna disponibile per un altro computer; il primo non può più completarlo', async () => {
    await drain();
    const job = (await enqueue())!;
    const first = await queueFor(w.operatore).claimNext(DEVICE.operatore, ['claude'], { leaseSeconds: 1 });
    expect(first?.id).toBe(job.id);
    expect(await queueFor(w.manager).claimNext(DEVICE.socio, ['claude'])).toBeNull(); // ancora in carico al primo

    await sleep(1300);
    const second = await queueFor(w.manager).claimNext(DEVICE.socio, ['claude']);
    expect(second).toMatchObject({ id: job.id, claimedBy: DEVICE.socio, attempts: 2 });
    expect(second?.lastError).toContain('lease scaduto');

    // il computer che aveva perso il lease non può completare né rinnovare
    expect(await errorOf(queueFor(w.operatore).complete(job.id, DEVICE.operatore, { x: 1 }))).toContain(
      'non è in carico a questo computer',
    );
    expect(await queueFor(w.operatore).heartbeat(DEVICE.operatore)).toBe(0);
    const done = await queueFor(w.manager).complete(job.id, DEVICE.socio, { ok: true });
    expect(done.status).toBe('succeeded');
  });

  it('il heartbeat rinnova il lease: un job lento non viene preso da altri', async () => {
    await drain();
    const job = (await enqueue())!;
    await queueFor(w.operatore).claimNext(DEVICE.operatore, ['claude'], { leaseSeconds: 2 });
    for (let i = 0; i < 3; i++) {
      await sleep(700);
      expect(await queueFor(w.operatore).heartbeat(DEVICE.operatore, 2)).toBe(1);
    }
    expect(await queueFor(w.manager).claimNext(DEVICE.socio, ['claude'])).toBeNull();
    await queueFor(w.operatore).complete(job.id, DEVICE.operatore);
  });

  it('fallimento con retry fino ai tentativi massimi, poi "failed"', async () => {
    await drain();
    const job = (await enqueue({ maxAttempts: 2 }))!;
    const q = queueFor(w.operatore);
    await q.claimNext(DEVICE.operatore, ['claude']);
    const f1 = await q.fail(job.id, DEVICE.operatore, 'errore 1', 0);
    expect(f1.status).toBe('queued');
    expect(w.events.filter((e) => e.type === 'job.failed').at(-1)).toMatchObject({
      payload: { willRetry: true },
    });
    await q.claimNext(DEVICE.operatore, ['claude']);
    const f2 = await q.fail(job.id, DEVICE.operatore, 'errore 2', 0);
    expect(f2).toMatchObject({ status: 'failed', lastError: 'errore 2' });
    expect(w.events.filter((e) => e.type === 'job.failed').at(-1)).toMatchObject({
      payload: { willRetry: false },
    });
  });

  it('annullamento: il Capo o chi ha creato il job', async () => {
    await drain();
    const job = (await enqueue())!;
    expect(await errorOf(queueFor(w.manager).cancel(job.id))).toMatch(/solo il Capo o chi ha creato/);
    expect((await queueFor(w.operatore).cancel(job.id)).status).toBe('cancelled');
    expect(await queueFor(w.operatore).claimNext(DEVICE.operatore, ['claude'])).toBeNull();
  });

  it('un computer senza i connettori richiesti non prende il job; priorità e computer di destinazione rispettati', async () => {
    await drain();
    const needsMeta = (await enqueue({ requiredCapabilities: ['claude', 'meta-ads'] }))!;
    expect(await queueFor(w.operatore).claimNext(DEVICE.operatore, ['claude', 'ghl'])).toBeNull();
    const ok = await queueFor(w.capo).claimNext(DEVICE.pcUfficio, ['claude', 'meta-ads']);
    expect(ok?.id).toBe(needsMeta.id);
    await queueFor(w.capo).complete(ok!.id, DEVICE.pcUfficio);

    const low = (await enqueue({ priority: 0 }))!;
    const high = (await enqueue({ priority: 9 }))!;
    const targeted = (await enqueue({ priority: 50, targetDeviceId: DEVICE.socio }))!;
    expect((await queueFor(w.operatore).claimNext(DEVICE.operatore, ['claude']))?.id).toBe(high.id);
    expect((await queueFor(w.operatore).claimNext(DEVICE.operatore, ['claude']))?.id).toBe(low.id);
    expect((await queueFor(w.manager).claimNext(DEVICE.socio, ['claude']))?.id).toBe(targeted.id);
  });

  it('i job programmati vanno al computer preferito del workspace se è online', async () => {
    await drain();
    await w.capo.workspaces.updateSettings(WS, { preferredDeviceId: DEVICE.pcUfficio });
    await w.capo.jobs.heartbeat(DEVICE.pcUfficio); // il PC ufficio è vivo
    const sched = (await enqueue({ source: 'schedule' }))!;
    expect(await queueFor(w.operatore).claimNext(DEVICE.operatore, ['claude'])).toBeNull();
    expect((await queueFor(w.capo).claimNext(DEVICE.pcUfficio, ['claude']))?.id).toBe(sched.id);
    await w.capo.workspaces.updateSettings(WS, { preferredDeviceId: null });
  });
});

describe('worker', () => {
  const worker = (
    store: typeof w.operatore,
    deviceId: string,
    userId: string,
    handlers: ConstructorParameters<typeof Worker>[0]['handlers'],
    caps = ['claude', 'ghl'],
    extra = {},
  ) =>
    new Worker({
      queue: queueFor(store),
      workspaceId: WS,
      deviceId,
      userId,
      capabilities: () => caps,
      handlers,
      retryInSeconds: 0,
      ...extra,
    });

  it("esegue il job con l'handler e lo completa con il risultato", async () => {
    await drain();
    const job = (await enqueue())!;
    const seen: string[] = [];
    const wk = worker(w.operatore, DEVICE.operatore, U.operatore, {
      agent_run: async (j, ctx) => {
        seen.push(`${j.id}:${ctx.deviceId}`);
        return { fatto: true };
      },
    });
    const done = await wk.tick();
    expect(done.map((j) => [j.id, j.status, j.result])).toEqual([[job.id, 'succeeded', { fatto: true }]]);
    expect(seen).toEqual([`${job.id}:${DEVICE.operatore}`]);
    expect(w.events.map((e) => e.type)).toContain('job.completed');
    expect(await wk.tick()).toEqual([]);
  });

  it('solo i job per cui il computer ha i connettori richiesti', async () => {
    await drain();
    await enqueue({ requiredCapabilities: ['meta-ads'] });
    let ran = 0;
    const noMeta = worker(w.operatore, DEVICE.operatore, U.operatore, { agent_run: async () => void ran++ }, [
      'claude',
      'ghl',
    ]);
    expect(await noMeta.tick()).toEqual([]);
    expect(ran).toBe(0);
    const withMeta = worker(w.capo, DEVICE.pcUfficio, U.giovanni, { agent_run: async () => void ran++ }, [
      'claude',
      'meta-ads',
    ]);
    expect((await withMeta.tick()).length).toBe(1);
    expect(ran).toBe(1);
  });

  it("errore dell'handler: il job torna in coda e un altro computer lo prende; handler mancante idem", async () => {
    await drain();
    const job = (await enqueue())!;
    const bad = worker(w.operatore, DEVICE.operatore, U.operatore, {
      agent_run: async () => {
        throw new Error('esploso');
      },
    });
    const failed = await bad.tick();
    expect(failed[0]).toMatchObject({ id: job.id, status: 'queued', lastError: 'esploso' });
    const noHandler = worker(w.manager, DEVICE.socio, U.socio, {});
    const r = await noHandler.tick();
    expect(r[0]?.lastError).toContain('nessun esecutore');
    const good = worker(w.capo, DEVICE.pcUfficio, U.giovanni, { agent_run: async () => ({ ok: 1 }) });
    expect((await good.tick())[0]).toMatchObject({ id: job.id, status: 'succeeded' });
  });

  it('JobSkipped chiude il job come completato con il motivo', async () => {
    await drain();
    await enqueue();
    const wk = worker(w.operatore, DEVICE.operatore, U.operatore, {
      agent_run: async () => {
        throw new JobSkipped('agente spento nel frattempo');
      },
    });
    expect((await wk.tick())[0]).toMatchObject({
      status: 'succeeded',
      result: { skipped: 'agente spento nel frattempo' },
    });
  });

  it('il heartbeat tiene il lease durante un lavoro lungo', async () => {
    await drain();
    const job = (await enqueue())!;
    const wk = worker(
      w.operatore,
      DEVICE.operatore,
      U.operatore,
      {
        agent_run: async () => {
          await sleep(2600);
          return { lungo: true };
        },
      },
      ['claude'],
      { leaseSeconds: 2, heartbeatEveryMs: 500 },
    );
    const p = wk.tick();
    await sleep(2300);
    expect(await queueFor(w.manager).claimNext(DEVICE.socio, ['claude'])).toBeNull();
    expect((await p)[0]).toMatchObject({ id: job.id, status: 'succeeded' });
  });

  it('annullare il job interrompe il lavoro (lease perso) senza completarlo', async () => {
    await drain();
    const job = (await enqueue())!;
    let aborted = false;
    const wk = worker(
      w.operatore,
      DEVICE.operatore,
      U.operatore,
      {
        agent_run: async (_j, ctx) => {
          await new Promise<void>((resolve) => {
            ctx.signal.addEventListener('abort', () => {
              aborted = true;
              resolve();
            });
            setTimeout(resolve, 4000);
          });
          return { risultato: 'ignorato' };
        },
      },
      ['claude'],
      { leaseSeconds: 5, heartbeatEveryMs: 300 },
    );
    const p = wk.tick();
    await sleep(500);
    await queueFor(w.operatore).cancel(job.id);
    const res = await p;
    expect(aborted).toBe(true);
    expect(res).toEqual([]);
    expect((await w.operatore.jobs.releaseExpiredLeases()) >= 0).toBe(true);
    const row = await w.root.db.pg.query<{ status: string }>('select status from job_queue where id = $1', [
      job.id,
    ]);
    expect(row.rows[0]?.status).toBe('cancelled');
  });

  it('con più job in parallelo, annullarne uno ferma solo quello', async () => {
    await drain();
    const a = (await enqueue())!;
    const b = (await enqueue())!;
    const aborted = new Set<string>();
    const wk = worker(
      w.operatore,
      DEVICE.operatore,
      U.operatore,
      {
        agent_run: async (j, ctx) => {
          await new Promise<void>((resolve) => {
            ctx.signal.addEventListener('abort', () => {
              aborted.add(j.id);
              resolve();
            });
            setTimeout(resolve, 2000);
          });
          return { fatto: j.id };
        },
      },
      ['claude'],
      { leaseSeconds: 5, heartbeatEveryMs: 200, concurrency: 2 },
    );
    const p = wk.tick();
    await sleep(400);
    await queueFor(w.operatore).cancel(a.id);
    const done = await p;
    expect([...aborted]).toEqual([a.id]);
    expect(done.map((j) => j.id)).toEqual([b.id]);
    const rows = await w.root.db.pg.query<{ id: string; status: string }>(
      'select id, status from job_queue where id = any($1)',
      [[a.id, b.id]],
    );
    expect(Object.fromEntries(rows.rows.map((r) => [r.id, r.status]))).toEqual({
      [a.id]: 'cancelled',
      [b.id]: 'succeeded',
    });
  });

  it('capacità del computer da Claude Code e dalle spie dei connettori', async () => {
    await w.operatore.collaboration.upsertConnectorStatus({
      workspaceId: WS,
      userId: U.operatore,
      deviceId: DEVICE.operatore,
      connectorId: 'ghl',
      light: 'green',
      accountLabel: null,
      latencyMs: 10,
      detail: null,
    });
    await w.operatore.collaboration.upsertConnectorStatus({
      workspaceId: WS,
      userId: U.operatore,
      deviceId: DEVICE.operatore,
      connectorId: 'meta-ads',
      light: 'red',
      accountLabel: null,
      latencyMs: null,
      detail: 'token scaduto',
    });
    await w.operatore.collaboration.upsertConnectorStatus({
      workspaceId: WS,
      userId: U.operatore,
      deviceId: DEVICE.operatore,
      connectorId: 'google-drive',
      light: 'yellow',
      accountLabel: 'altro@x.it',
      latencyMs: 400,
      detail: null,
    });
    const caps = await deviceCapabilities({
      store: w.operatore,
      workspaceId: WS,
      userId: U.operatore,
      deviceId: DEVICE.operatore,
      executor: new FakeExecutor(),
    });
    expect(caps.sort()).toEqual(['claude', 'ghl', 'google-drive']);
    const noLogin = await deviceCapabilities({
      store: w.operatore,
      workspaceId: WS,
      userId: U.operatore,
      deviceId: DEVICE.operatore,
      executor: new FakeExecutor({ status: { loggedIn: false } }),
    });
    expect(noLogin).not.toContain('claude');
  });
});

describe('heartbeat e dimensione del database', () => {
  it("sotto l'80% di 0,5 GB nessun avviso; sopra, un avviso nel feed (uno al giorno)", async () => {
    const ok = await checkDbSize(w.capo, WS, new Date());
    expect(ok).toMatchObject({ level: 'ok', warned: false });
    expect(ok.ratio).toBeLessThan(0.8);

    // simula un DB pieno al 85%
    const big = {
      ...w.capo,
      workspaces: { ...w.capo.workspaces, dbSizeBytes: async () => Math.round(0.85 * 500 * 1024 * 1024) },
    } as typeof w.capo;
    const warn = await checkDbSize(big, WS, new Date());
    expect(warn).toMatchObject({ level: 'warning', warned: true });
    const again = await checkDbSize(big, WS, new Date());
    expect(again).toMatchObject({ level: 'warning', warned: false });
    const feed = await w.capo.collaboration.listActivity(WS, { limit: 10 });
    const item = feed.find((a) => a.type === 'system.db_size_warning');
    expect(item?.summary).toContain('85%');
    const critical = {
      ...big,
      workspaces: { ...big.workspaces, dbSizeBytes: async () => 490 * 1024 * 1024 },
    } as typeof w.capo;
    expect((await checkDbSize(critical, WS, new Date(Date.now() + 25 * 3600_000))).level).toBe('critical');
  });
});

describe('job che nessun computer prende', () => {
  it('scade come "needs_device" con un evento leggibile in Caverna; i job già presi o recenti non si toccano', async () => {
    await drain();
    const old = await enqueue({ requiredCapabilities: ['claude', 'ghl'] });
    const recent = await enqueue({ requiredCapabilities: ['claude'] });
    const taken = await enqueue({ requiredCapabilities: ['claude'] });
    await w.root.db.pg.query(
      `update job_queue set run_at = now() - interval '30 minutes' where id = any($1)`,
      [[old?.id, taken?.id]],
    );
    // il terzo viene preso da un computer prima della scadenza
    await queueFor().claimNext(DEVICE.operatore, ['claude']);
    // solo il computer dell'Operatore è acceso (con `claude`, senza `ghl`): idoneo per la persona ma non per i connettori
    await w.root.db.pg.query(
      `update devices set last_seen_at = now() - interval '1 day' where id <> '${DEVICE.operatore}'`,
    );
    const expired = await w.operatore.jobs.expireUnclaimed(WS, 900);
    expect(expired.map((j) => j.id)).toEqual([old?.id]);
    const row = (
      await w.root.db.pg.query<{ status: string; last_error: string }>(
        'select status, last_error from job_queue where id = $1',
        [old?.id],
      )
    ).rows[0];
    expect(row?.status).toBe('failed');
    expect(row?.last_error).toMatch(/needs_device.*claude, ghl/);
    const feed = await w.capo.collaboration.listActivity(WS, { limit: 20 });
    const ev = feed.find((a) => a.type === 'job.needs_device' && a.subject?.id === old?.id);
    expect(ev?.summary).toMatch(/nessun computer con i connettori giusti/);
    expect((await w.operatore.jobs.get(recent?.id as string))?.status).toBe('queued');
    expect((await w.operatore.jobs.get(taken?.id as string))?.status).not.toBe('failed');
    // un'altra chiamata non ripete l'evento
    expect(await w.operatore.jobs.expireUnclaimed(WS, 900)).toEqual([]);
    await drain();
  });

  it('solo chi opera, e solo sui clienti su cui opera: il viewer no, l’operatore non tocca i clienti non assegnati', async () => {
    await drain();
    const other = (
      await w.root.db.pg.query<{ id: string }>(
        `insert into clients (workspace_id, slug, name) values ($1, 'scadenza-non-assegnato', 'Non assegnato') returning id`,
        [WS],
      )
    ).rows[0]!.id;
    const mine = await enqueue();
    await w.root.db.pg.query(`update devices set last_seen_at = now() - interval '1 day'`);
    const foreign = (
      await w.root.db.pg.query<{ id: string }>(
        `insert into job_queue (workspace_id, kind, source, client_id, agent_slug, run_at)
         values ($1, 'agent_run', 'manual', $2, 'clark-kent', now() - interval '30 minutes') returning id`,
        [WS, other],
      )
    ).rows[0]!.id;
    await w.root.db.pg.query(`update job_queue set run_at = now() - interval '30 minutes' where id = $1`, [
      mine?.id,
    ]);
    expect(await errorOf(w.viewer.jobs.expireUnclaimed(WS, 900))).toMatch(/permesso negato/);
    const byOperatore = await w.operatore.jobs.expireUnclaimed(WS, 900);
    expect(byOperatore.map((j) => j.id)).toEqual([mine?.id]);
    const left = await w.root.db.pg.query<{ status: string }>('select status from job_queue where id = $1', [
      foreign,
    ]);
    expect(left.rows[0]?.status).toBe('queued');
    // il Capo opera su tutti i clienti
    expect((await w.capo.jobs.expireUnclaimed(WS, 900)).map((j) => j.id)).toEqual([foreign]);
    await drain();
  });
});
