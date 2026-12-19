import { devices } from '@hq/core/fixtures';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb, type Tx } from '../src/testing/index.ts';
import { errorOf, U, WS } from './helpers.ts';

const [PC_UFFICIO, PORTATILE_SOCIO, PORTATILE_OPERATORE] = devices.map((d) => d.id) as [
  string,
  string,
  string,
];

let db: TestDb;
let altro: string; // cliente del workspace a cui è assegnato solo il Manager (e il Capo, che opera ovunque)

beforeEach(async () => {
  await db?.close();
  db = await createTestDb();
  altro = (
    await db.pg.query<{ id: string }>(
      `insert into public.clients (workspace_id, slug, name) values ($1, 'cliente-b', 'Cliente B') returning id`,
      [WS.salesProcess],
    )
  ).rows[0]!.id;
  await db.pg.query(
    `insert into public.client_assignments (workspace_id, client_id, user_id) values ($1, $2, $3)`,
    [WS.salesProcess, altro, U.socio],
  );
});
afterAll(async () => {
  await db.close();
});

type Row = { id: string; kind: string; client_id: string | null };

async function enqueue(opts: {
  client?: string | null;
  kind?: string;
  caps?: string[];
  targetDevice?: string | null;
  targetUser?: string | null;
}): Promise<string> {
  const r = await db.pg.query<{ id: string }>(
    `insert into public.job_queue (workspace_id, client_id, kind, agent_slug, source, required_capabilities, target_device_id, target_user_id)
     values ($1, $2, $3, 'clark-kent', 'manual', $4, $5, $6) returning id`,
    [
      WS.salesProcess,
      opts.client ?? null,
      opts.kind ?? 'agent_run',
      opts.caps ?? [],
      opts.targetDevice ?? null,
      opts.targetUser ?? null,
    ],
  );
  return r.rows[0]!.id;
}

const claim = (userId: string, device: string, caps: string[] = ['claude', 'transcriber']) =>
  db.asUser(userId, async (tx: Tx) => {
    const r = await tx.query<Row>('select * from public.claim_job($1, $2, 300)', [device, caps]);
    return r.rows[0] ?? null;
  });

describe('claim_job: solo chi può eseguire il job', () => {
  it('un Operatore non assegnato al cliente non lo prende; il Manager assegnato sì', async () => {
    const id = await enqueue({ client: altro });
    expect(await claim(U.operatore, PORTATILE_OPERATORE)).toBeNull();
    expect(
      (await db.pg.query<{ status: string }>('select status from public.job_queue where id=$1', [id]))
        .rows[0]!.status,
    ).toBe('queued');
    expect((await claim(U.socio, PORTATILE_SOCIO))?.id).toBe(id);
  });

  it('l’Operatore assegnato lo prende; il Capo prende anche i clienti a cui non è assegnato', async () => {
    const mio = await enqueue({
      client: (
        await db.pg.query<{ id: string }>(
          `select client_id as id from public.client_assignments where user_id=$1 and client_id<>$2`,
          [U.operatore, altro],
        )
      ).rows[0]!.id,
    });
    expect((await claim(U.operatore, PORTATILE_OPERATORE))?.id).toBe(mio);
    const b = await enqueue({ client: altro });
    expect((await claim(U.giovanni, PC_UFFICIO))?.id).toBe(b);
  });

  it('il Viewer non prende mai nulla (il computer è rifiutato)', async () => {
    await enqueue({ client: altro });
    await enqueue({});
    const ospiteDevice = (
      await db.pg.query<{ id: string }>(
        `insert into public.devices (workspace_id, user_id, name, machine_id, platform) values ($1, $2, 'Portatile ospite', 'ospite-1', 'windows') returning id`,
        [WS.salesProcess, U.ospite],
      )
    ).rows[0]!.id;
    expect(await errorOf(claim(U.ospite, ospiteDevice))).toMatch(/solo lettura/);
  });

  it('un job di workspace (senza cliente) lo prendono Manager e Operatore', async () => {
    const id = await enqueue({});
    expect((await claim(U.operatore, PORTATILE_OPERATORE))?.id).toBe(id);
  });

  it('la trascrizione di un cliente non va a un Operatore non assegnato, ma al Manager assegnato', async () => {
    const id = await enqueue({ client: altro, kind: 'transcription', caps: ['transcriber'] });
    expect(await claim(U.operatore, PORTATILE_OPERATORE)).toBeNull();
    expect((await claim(U.socio, PORTATILE_SOCIO))?.id).toBe(id);
  });

  it('la trascrizione di workspace la prende un Operatore; una senza capacità no', async () => {
    const id = await enqueue({ kind: 'transcription', caps: ['transcriber'] });
    expect(await claim(U.operatore, PORTATILE_OPERATORE, ['claude'])).toBeNull();
    expect((await claim(U.operatore, PORTATILE_OPERATORE))?.id).toBe(id);
  });

  it('target persona e target computer restano rispettati insieme alla regola', async () => {
    const perSocio = await enqueue({ client: altro, targetUser: U.socio });
    expect(await claim(U.giovanni, PC_UFFICIO)).toBeNull();
    expect((await claim(U.socio, PORTATILE_SOCIO))?.id).toBe(perSocio);
    const perPc = await enqueue({ client: altro, targetDevice: PC_UFFICIO });
    expect(await claim(U.socio, PORTATILE_SOCIO)).toBeNull();
    expect((await claim(U.giovanni, PC_UFFICIO))?.id).toBe(perPc);
  });

  it('un job sul computer indicato non lo prende nemmeno quel computer se la persona non può operare', async () => {
    await enqueue({ client: altro, targetDevice: PORTATILE_OPERATORE });
    expect(await claim(U.operatore, PORTATILE_OPERATORE)).toBeNull();
  });

  it('con job non idonei davanti, il computer prende quello che può eseguire', async () => {
    await db.pg.query(`update public.job_queue set priority = 0`);
    const nonSuo = await db.pg.query<{ id: string }>(
      `insert into public.job_queue (workspace_id, client_id, kind, agent_slug, source, priority)
       values ($1, $2, 'agent_run', 'clark-kent', 'manual', 50) returning id`,
      [WS.salesProcess, altro],
    );
    const suo = await enqueue({});
    expect((await claim(U.operatore, PORTATILE_OPERATORE))?.id).toBe(suo);
    expect(nonSuo.rows).toHaveLength(1);
  });
});

describe('scadenza: nessun computer idoneo acceso', () => {
  it('il motivo dice che manca il computer di una persona che può lavorare sul cliente', async () => {
    const id = await enqueue({ client: altro, caps: ['claude'] });
    await db.pg.query(`update public.job_queue set run_at = now() - interval '30 minutes' where id = $1`, [
      id,
    ]);
    // l'unico computer acceso è dell'Operatore non assegnato
    await db.pg.query(`update public.devices set last_seen_at = now() - interval '1 day'`);
    await db.pg.query(
      `update public.devices set last_seen_at = now(), capabilities = array['claude'] where id = $1`,
      [PORTATILE_OPERATORE],
    );
    const r = await db.asService((tx) =>
      tx.query<{ last_error: string }>('select * from public.expire_unclaimed_jobs($1, 900)', [
        WS.salesProcess,
      ]),
    );
    expect(r.rows[0]?.last_error).toMatch(
      /needs_device: nessun computer di una persona che può lavorare su questo cliente è acceso/,
    );
    const feed = await db.pg.query<{ summary: string }>(
      `select summary from public.activity_feed where type = 'job.needs_device'`,
    );
    expect(feed.rows[0]?.summary).toMatch(/persona che può lavorare su questo cliente/);
  });

  it('se un computer idoneo è acceso ma senza i connettori, resta il messaggio sui connettori', async () => {
    const id = await enqueue({ client: altro, caps: ['ghl'] });
    await db.pg.query(`update public.job_queue set run_at = now() - interval '30 minutes' where id = $1`, [
      id,
    ]);
    await db.pg.query(
      `update public.devices set last_seen_at = now(), capabilities = array['claude'] where id = $1`,
      [PORTATILE_SOCIO],
    );
    const r = await db.asService((tx) =>
      tx.query<{ last_error: string }>('select * from public.expire_unclaimed_jobs($1, 900)', [
        WS.salesProcess,
      ]),
    );
    expect(r.rows[0]?.last_error).toMatch(/nessun computer con i connettori richiesti/);
  });
});
