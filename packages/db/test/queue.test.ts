import { devices } from '@hq/core/fixtures';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb, type Tx } from '../src/testing/index.ts';
import { CLIENT, errorOf, U, WS } from './helpers.ts';

// Computer del seed demo: PC Ufficio (Giovanni), portatile di Socio Demo, portatile di Operatore Demo.
const [PC_UFFICIO, PORTATILE_SOCIO, PORTATILE_OPERATORE] = devices.map((d) => d.id) as [
  string,
  string,
  string,
];

let db: TestDb;
beforeEach(async () => {
  await db?.close();
  db = await createTestDb();
});
afterAll(async () => {
  await db.close();
});

type JobRow = {
  id: string;
  status: string;
  claimed_by: string | null;
  attempts: number;
  lease_until: string | null;
};

async function enqueue(n: number, extra: Record<string, unknown> = {}): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const r = await db.asUser(U.operatore, (tx) =>
      tx.query<{ id: string }>(
        `insert into public.job_queue (workspace_id, client_id, kind, agent_slug, source, priority, required_capabilities, target_device_id)
         values ($1, $2, 'agent_run', 'clark-kent', $3, $4, $5, $6) returning id`,
        [
          WS.salesProcess,
          CLIENT,
          extra.source ?? 'manual',
          extra.priority ?? 0,
          extra.capabilities ?? [],
          extra.target ?? null,
        ],
      ),
    );
    ids.push(r.rows[0]!.id);
  }
  return ids;
}

const claim = (userId: string, device: string, caps: string[] = ['ghl', 'google-drive'], lease = 300) =>
  db.asUser(userId, async (tx: Tx) => {
    const r = await tx.query<JobRow>('select * from public.claim_job($1, $2, $3)', [device, caps, lease]);
    return r.rows[0] ?? null;
  });

describe('claim_job', () => {
  it('non assegna mai lo stesso job a due computer', async () => {
    const ids = await enqueue(5);
    const claimed: string[] = [];
    for (let i = 0; i < 6; i++) {
      const [a, b] = await Promise.all([claim(U.giovanni, PC_UFFICIO), claim(U.socio, PORTATILE_SOCIO)]);
      for (const j of [a, b]) if (j) claimed.push(j.id);
    }
    expect(claimed).toHaveLength(5);
    expect(new Set(claimed).size).toBe(5);
    expect([...claimed].sort()).toEqual([...ids].sort());
    const rows = await db.pg.query<JobRow>('select * from public.job_queue');
    for (const r of rows.rows) {
      expect(r.status).toBe('claimed');
      expect(r.attempts).toBe(1);
      expect(r.lease_until).not.toBeNull();
    }
  });

  it('un solo job e due computer: il secondo non riceve nulla', async () => {
    await enqueue(1);
    expect(await claim(U.giovanni, PC_UFFICIO)).not.toBeNull();
    expect(await claim(U.socio, PORTATILE_SOCIO)).toBeNull();
  });

  it('rispetta priorità, capacità e computer di destinazione', async () => {
    const [low] = await enqueue(1, { priority: 0 });
    const [high] = await enqueue(1, { priority: 10 });
    const [needsMeta] = await enqueue(1, { priority: 50, capabilities: ['meta-ads'] });
    const [onlyOperatore] = await enqueue(1, { priority: 100, target: PORTATILE_OPERATORE });
    expect((await claim(U.giovanni, PC_UFFICIO, ['ghl']))?.id).toBe(high);
    expect((await claim(U.giovanni, PC_UFFICIO, ['ghl']))?.id).toBe(low);
    expect((await claim(U.giovanni, PC_UFFICIO, ['ghl']))?.id).toBeUndefined();
    expect((await claim(U.giovanni, PC_UFFICIO, ['ghl', 'meta-ads']))?.id).toBe(needsMeta);
    expect((await claim(U.operatore, PORTATILE_OPERATORE, []))?.id).toBe(onlyOperatore);
  });

  it('i job programmati vanno al computer preferito se è online', async () => {
    await db.pg.query(
      'update public.workspace_settings set preferred_device_id = $1 where workspace_id = $2',
      [PC_UFFICIO, WS.salesProcess],
    );
    const [scheduled] = await enqueue(1, { source: 'schedule' });
    const [manual] = await enqueue(1, { source: 'manual' });
    // PC Ufficio online (visto adesso): il portatile prende solo il job manuale
    await db.pg.query('update public.devices set last_seen_at = now() where id = $1', [PC_UFFICIO]);
    expect((await claim(U.socio, PORTATILE_SOCIO))?.id).toBe(manual);
    expect(await claim(U.socio, PORTATILE_SOCIO)).toBeNull();
    // PC Ufficio spento da 10 minuti: il job programmato va al primo computer online
    await db.pg.query(
      `update public.devices set last_seen_at = now() - interval '10 minutes' where id = $1`,
      [PC_UFFICIO],
    );
    expect((await claim(U.socio, PORTATILE_SOCIO))?.id).toBe(scheduled);
  });

  it("rifiuta il computer di un'altra persona e chi ha solo lettura", async () => {
    await enqueue(1);
    expect(await errorOf(claim(U.socio, PC_UFFICIO))).toMatch(/altra persona/);
    const viewerDevice = await db.asUser(U.ospite, (tx) =>
      tx.query<{ id: string }>(
        `insert into public.devices (workspace_id, user_id, machine_id, name, platform) values ($1, $2, 'm-ospite', 'PC ospite', 'linux') returning id`,
        [WS.salesProcess, U.ospite],
      ),
    );
    expect(await errorOf(claim(U.ospite, viewerDevice.rows[0]!.id))).toMatch(/solo lettura/);
  });

  it('nessuno modifica la coda direttamente: si passa dalle funzioni', async () => {
    const [id] = await enqueue(1);
    const r = await db.asUser(U.operatore, (tx) =>
      tx.query(`update public.job_queue set status = 'succeeded' where id = $1`, [id]),
    );
    expect(r.affectedRows).toBe(0);
  });
});

describe('lease', () => {
  it('un lease scaduto rende il job di nuovo disponibile a un altro computer', async () => {
    const [id] = await enqueue(1);
    const first = await claim(U.giovanni, PC_UFFICIO, ['ghl'], 60);
    expect(first?.id).toBe(id);
    // Il PC Ufficio si spegne: il lease scade.
    await db.pg.query(`update public.job_queue set lease_until = now() - interval '1 second' where id = $1`, [
      id,
    ]);
    const second = await claim(U.socio, PORTATILE_SOCIO, ['ghl']);
    expect(second?.id).toBe(id);
    expect(second?.claimed_by).toBe(PORTATILE_SOCIO);
    expect(second?.attempts).toBe(2);
    // Il vecchio computer non può più chiuderlo.
    expect(
      await errorOf(
        db.asUser(U.giovanni, (tx) => tx.query('select public.complete_job($1, $2)', [id, PC_UFFICIO])),
      ),
    ).toMatch(/non è in carico/);
  });

  it('release_expired_leases: torna in coda, o fallisce se ha esaurito i tentativi', async () => {
    const [retry, exhausted] = await enqueue(2);
    await db.pg.query(
      `update public.job_queue set status = 'claimed', claimed_by = $1, lease_until = now() - interval '1 minute',
         attempts = case when id = $2 then 1 else 3 end
       where id in ($2, $3)`,
      [PC_UFFICIO, retry, exhausted],
    );
    const n = await db.asUser(U.giovanni, (tx) =>
      tx.query<{ n: number }>('select public.release_expired_leases() as n'),
    );
    expect(n.rows[0]?.n).toBe(2);
    const rows = await db.pg.query<{ id: string; status: string; claimed_by: string | null }>(
      'select id, status, claimed_by from public.job_queue',
    );
    const byId = Object.fromEntries(rows.rows.map((r) => [r.id, r]));
    expect(byId[retry!]).toMatchObject({ status: 'queued', claimed_by: null });
    expect(byId[exhausted!]).toMatchObject({ status: 'failed', claimed_by: null });
  });

  it('heartbeat rinnova il lease; start, complete e fail con retry', async () => {
    const [a, b] = await enqueue(2);
    await claim(U.giovanni, PC_UFFICIO, ['ghl'], 30);
    await claim(U.giovanni, PC_UFFICIO, ['ghl'], 30);
    const before = await db.pg.query<{ lease_until: Date }>(
      'select lease_until from public.job_queue where id = $1',
      [a],
    );
    const n = await db.asUser(U.giovanni, (tx) =>
      tx.query<{ n: number }>('select public.heartbeat($1, 600) as n', [PC_UFFICIO]),
    );
    expect(n.rows[0]?.n).toBe(2);
    const after = await db.pg.query<{ lease_until: Date }>(
      'select lease_until from public.job_queue where id = $1',
      [a],
    );
    expect(after.rows[0]!.lease_until.getTime()).toBeGreaterThan(before.rows[0]!.lease_until.getTime());

    await db.asUser(U.giovanni, async (tx) => {
      await tx.query('select public.start_job($1, $2)', [a, PC_UFFICIO]);
      await tx.query(`select public.complete_job($1, $2, '{"ok":true}')`, [a, PC_UFFICIO]);
      await tx.query(`select public.fail_job($1, $2, 'GHL non risponde', 30)`, [b, PC_UFFICIO]);
    });
    const rows = await db.pg.query<{ id: string; status: string; last_error: string | null; run_at: Date }>(
      'select id, status, last_error, run_at from public.job_queue',
    );
    const byId = Object.fromEntries(rows.rows.map((r) => [r.id, r]));
    expect(byId[a!]?.status).toBe('succeeded');
    expect(byId[b!]).toMatchObject({ status: 'queued', last_error: 'GHL non risponde' });
    expect(byId[b!]!.run_at.getTime()).toBeGreaterThan(Date.now());
  });

  it('annulla: il Capo o chi ha creato il job', async () => {
    const [id] = await enqueue(1);
    expect(await errorOf(db.asUser(U.socio, (tx) => tx.query('select public.cancel_job($1)', [id])))).toMatch(
      /solo il Capo/,
    );
    const r = await db.asUser(U.operatore, (tx) =>
      tx.query<{ status: string }>('select (public.cancel_job($1)).status', [id]),
    );
    expect(r.rows[0]?.status).toBe('cancelled');
  });
});
