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

  it('un job manuale senza computer indicato lo esegue solo chi lo ha lanciato (la run è a nome suo)', async () => {
    const id = (
      await db.asUser(U.socio, (tx) =>
        tx.query<{ id: string }>(
          `insert into public.job_queue (workspace_id, client_id, kind, agent_slug, source)
           values ($1, $2, 'agent_run', 'clark-kent', 'manual') returning id`,
          [WS.salesProcess, altro],
        ),
      )
    ).rows[0]!.id;
    expect(await claim(U.giovanni, PC_UFFICIO)).toBeNull();
    expect((await claim(U.socio, PORTATILE_SOCIO))?.id).toBe(id);
  });
});

describe('computer preferito e job programmati', () => {
  const prefer = (device: string) =>
    db.pg.query('update public.workspace_settings set preferred_device_id = $1 where workspace_id = $2', [
      device,
      WS.salesProcess,
    ]);
  const seen = (device: string, caps: string[]) =>
    db.pg.query('update public.devices set last_seen_at = now(), capabilities = $2 where id = $1', [
      device,
      caps,
    ]);

  it('preferito acceso ma non idoneo per quel cliente: il job programmato lo prende un altro computer', async () => {
    await prefer(PORTATILE_OPERATORE);
    await seen(PORTATILE_OPERATORE, ['claude']);
    const id = await enqueue({ client: altro, caps: [] });
    await db.pg.query(`update public.job_queue set source = 'schedule' where id = $1`, [id]);
    expect((await claim(U.socio, PORTATILE_SOCIO))?.id).toBe(id);
  });

  it('preferito acceso ma senza le capacità del job: lo prende un altro computer', async () => {
    await prefer(PC_UFFICIO);
    await seen(PC_UFFICIO, ['claude']);
    const id = await enqueue({ caps: ['ghl'] });
    await db.pg.query(`update public.job_queue set source = 'schedule' where id = $1`, [id]);
    expect((await claim(U.socio, PORTATILE_SOCIO, ['claude', 'ghl']))?.id).toBe(id);
  });

  it('preferito acceso e idoneo: il job programmato lo aspetta', async () => {
    await prefer(PC_UFFICIO);
    await seen(PC_UFFICIO, ['claude']);
    const id = await enqueue({ client: altro });
    await db.pg.query(`update public.job_queue set source = 'schedule' where id = $1`, [id]);
    expect(await claim(U.socio, PORTATILE_SOCIO)).toBeNull();
    expect((await claim(U.giovanni, PC_UFFICIO))?.id).toBe(id);
  });
});

describe('vocali Telegram: trascrittore acceso e idoneo', () => {
  async function proposalFor(client: string): Promise<string> {
    const g = (
      await db.pg.query<{ id: string }>(
        `insert into public.telegram_groups (workspace_id, client_id, chat_id, chat_type)
         values ($1, $2, -1001000000777, 'supergroup') returning id`,
        [WS.salesProcess, client],
      )
    ).rows[0]!.id;
    return (
      await db.pg.query<{ id: string }>(
        `insert into public.telegram_order_proposals (workspace_id, client_id, group_id, chat_id, source_message_id, source, requested_by, telegram_user_id, status, expires_at)
         values ($1, $2, $3, -1001000000777, 1, 'voice', $4, 7003, 'transcribing', now() + interval '1 hour') returning id`,
        [WS.salesProcess, client, g, U.socio],
      )
    ).rows[0]!.id;
  }
  const start = (id: string) =>
    db.asService((tx) =>
      tx.query<{ r: { status: string } }>('select public.start_telegram_transcription($1, $2, $3) as r', [
        id,
        `${WS.salesProcess}/${id}.oga`,
        'audio/ogg',
      ]),
    );

  it('solo un trascrittore di una persona non assegnata al cliente: subito no_transcriber', async () => {
    await db.pg.query(`update public.devices set last_seen_at = now() - interval '1 day'`);
    await db.pg.query(
      `update public.devices set capabilities = array['claude','transcriber'], last_seen_at = now() where id = $1`,
      [PORTATILE_OPERATORE],
    );
    expect((await start(await proposalFor(altro))).rows[0]!.r.status).toBe('no_transcriber');
  });

  it('un trascrittore di chi è assegnato al cliente: il job parte', async () => {
    await db.pg.query(`update public.devices set last_seen_at = now() - interval '1 day'`);
    await db.pg.query(
      `update public.devices set capabilities = array['claude','transcriber'], last_seen_at = now() where id = $1`,
      [PORTATILE_SOCIO],
    );
    expect((await start(await proposalFor(altro))).rows[0]!.r.status).toBe('ok');
  });
});

describe('scadenza: nessun computer idoneo acceso', () => {
  const ago = (id: string) =>
    db.pg.query(`update public.job_queue set run_at = now() - interval '30 minutes' where id = $1`, [id]);
  const off = () => db.pg.query(`update public.devices set last_seen_at = now() - interval '1 day'`);
  const on = (device: string, caps: string[]) =>
    db.pg.query('update public.devices set last_seen_at = now(), capabilities = $2 where id = $1', [
      device,
      caps,
    ]);
  const expire = () =>
    db.asService((tx) =>
      tx.query<{ id: string; status: string; last_error: string }>(
        'select * from public.expire_unclaimed_jobs($1, 900)',
        [WS.salesProcess],
      ),
    );

  it('nessuna persona idonea accesa: il motivo lo dice, anche con i connettori giusti sul computer sbagliato', async () => {
    const id = await enqueue({ client: altro, caps: ['claude'] });
    await ago(id);
    await off();
    await on(PORTATILE_OPERATORE, ['claude']); // acceso, ha tutto, ma non è assegnato al cliente
    const r = await expire();
    expect(r.rows[0]?.last_error).toMatch(
      /needs_device: nessun computer di una persona che può lavorare su questo cliente è acceso/,
    );
    expect(r.rows[0]?.last_error).toMatch(/assegnato al cliente \(o del Capo\)/);
    const feed = await db.pg.query<{ summary: string }>(
      `select summary from public.activity_feed where type = 'job.needs_device'`,
    );
    expect(feed.rows[0]?.summary).toMatch(/persona che può lavorare su questo cliente/);
  });

  it('persona idonea accesa ma senza i connettori: il motivo parla dei connettori', async () => {
    const id = await enqueue({ client: altro, caps: ['ghl'] });
    await ago(id);
    await off();
    await on(PORTATILE_SOCIO, ['claude']);
    const r = await expire();
    expect(r.rows[0]?.last_error).toMatch(/needs_device: nessun computer con i connettori richiesti \(ghl\)/);
    expect(r.rows[0]?.last_error).not.toMatch(/persona che può lavorare/);
  });

  it('un computer pienamente idoneo è acceso: il job aspetta il suo turno, non si chiude', async () => {
    const id = await enqueue({ client: altro, caps: ['ghl'] });
    await ago(id);
    await off();
    await on(PORTATILE_SOCIO, ['claude', 'ghl']);
    expect((await expire()).rows).toEqual([]);
    expect(
      (await db.pg.query<{ status: string }>('select status from public.job_queue where id = $1', [id]))
        .rows[0]!.status,
    ).toBe('queued');
  });

  it('nato da un ok: aspetta il computer 3 giorni, non 15 minuti (decisione 561)', async () => {
    const mk = async (source: string, payload: object, age: string) => {
      const id = await enqueue({ client: altro, caps: ['media'] });
      await db.pg.query(
        `update public.job_queue set source = $2, payload = $3::jsonb, created_by = $4, run_at = now() - $5::interval where id = $1`,
        [id, source, JSON.stringify(payload), U.giovanni, age],
      );
      return id;
    };
    await off();
    const approved = { approvedDraftId: '00000000-0000-4000-8000-0000000000aa' };
    const waiting = [
      await mk('manual', approved, '2 days'),
      await mk('after_approval', { draftId: approved.approvedDraftId }, '2 days'),
    ];
    const launched = await mk('manual', {}, '30 minutes');
    const late = await mk('manual', approved, '4 days');
    const closed = new Map((await expire()).rows.map((r) => [r.id, r.last_error]));
    expect([...closed.keys()].sort()).toEqual([launched, late].sort());
    for (const id of waiting) expect(closed.has(id)).toBe(false);
    expect(closed.get(launched)).toMatch(/entro 15 minuti: .*rilancia$/);
    expect(closed.get(late)).toMatch(/entro 3 giorni: .*chi ha approvato e premi «Riprova» sulla bozza$/);
  });

  it('un post programmato non aspetta 3 giorni: uscirebbe fuori orario (decisione 561)', async () => {
    const id = await enqueue({ client: altro, caps: ['meta-ads'] });
    await db.pg.query(
      `update public.job_queue set kind = 'publish', source = 'after_approval', run_at = now() - interval '30 minutes' where id = $1`,
      [id],
    );
    await off();
    const r = await expire();
    expect(r.rows.map((x) => x.id)).toEqual([id]);
    expect(r.rows[0]?.last_error).toMatch(/entro 15 minuti/);
  });

  it('job per una persona non idonea: il messaggio non suggerisce il Capo', async () => {
    const id = await enqueue({ client: altro, targetUser: U.operatore });
    await ago(id);
    await off();
    await on(PORTATILE_OPERATORE, ['claude']);
    const r = await expire();
    expect(r.rows[0]?.last_error).toMatch(/persona indicata/);
    expect(r.rows[0]?.last_error).not.toMatch(/Capo/);
  });
});
