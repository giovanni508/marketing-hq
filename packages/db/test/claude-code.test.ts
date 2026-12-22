import {
  buildWorkspaceCatalog,
  CLAUDE_CODE_CAPABILITY,
  type ClaudeCodeEventInput,
  DEMO_USER_IDS,
  PILOT_CLIENT_ID,
  WORKSPACE_IDS,
} from '@hq/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PgliteDataStore } from '../src/pglite.ts';
import { createClaudeCodeRepository } from '../src/store/claude-code.ts';
import { PgGateway } from '../src/store/pg-gateway.ts';
import { errorOf } from './helpers.ts';

/**
 * «Passa a Claude Code» (migrazioni 20261220003200 e 20261220003300, decisioni 510-514): chi può chiederlo e quando, il
 * job per il solo computer di chi chiede, riapertura, regola dei 3 minuti, eventi a lotti senza doppioni, chi legge e
 * chi scrive, isolamento tra agenzie.
 */
const U = DEMO_USER_IDS;
const SP = WORKSPACE_IDS.salesProcess;
const ADMIN = '00000000-0000-4000-8000-0000000000f1';
const EVIL = '00000000-0000-4000-8000-0000000000f2';
const NUOVO = ['claude', CLAUDE_CODE_CAPABILITY];

let root: PgliteDataStore;
let B: string;
let clientB: string;
let clientNonSeguito: string;

const as = (uid: string) => createClaudeCodeRepository(new PgGateway(root.db, uid));
const sql = <T extends Record<string, unknown> = Record<string, unknown>>(
  uid: string,
  q: string,
  params: unknown[] = [],
) => root.db.asUser(uid, (tx) => tx.query<T>(q, params)).then((r) => r.rows);
const admin = <T extends Record<string, unknown> = Record<string, unknown>>(
  q: string,
  params: unknown[] = [],
) => root.db.pg.query<T>(q, params).then((r) => r.rows);

/** Il computer di una persona si fa vivo adesso (o `agoSeconds` fa) con queste capacità. */
async function device(uid: string, caps: string[], agoSeconds = 0, machine = 'pc-1'): Promise<string> {
  const [row] = await admin<{ id: string }>(
    `insert into public.devices (workspace_id, user_id, machine_id, name, platform, capabilities, last_seen_at)
     values ($1, $2, $3, $3, 'windows', $4, now() - make_interval(secs => $5))
     on conflict (workspace_id, user_id, machine_id)
     do update set capabilities = excluded.capabilities, last_seen_at = excluded.last_seen_at
     returning id`,
    [SP, uid, machine, caps, agoSeconds],
  );
  return row?.id as string;
}
const job = async (id: string | null) =>
  (await admin<Record<string, unknown>>(`select * from public.job_queue where id = $1`, [id]))[0];
const claim = async (uid: string, deviceId: string, caps: string[]) =>
  sql<{ id: string }>(uid, `select * from public.claim_job($1, $2, 60)`, [deviceId, caps]);
const age = (sessionId: string, minutes: number) =>
  admin(
    `update public.claude_code_sessions set requested_at = now() - make_interval(mins => $2) where id = $1`,
    [sessionId, minutes],
  );
const ev = (seq: number, extra: Partial<ClaudeCodeEventInput> = {}): ClaudeCodeEventInput => ({
  seq,
  agentSlug: 'fury',
  kind: 'persona',
  text: `messaggio ${seq}`,
  at: new Date().toISOString(),
  ...extra,
});
/** Una sessione già aperta della persona. */
async function opened(uid: string): Promise<string> {
  await device(uid, NUOVO);
  const s = await as(uid).start(SP, null);
  await as(uid).report(s.id, { phase: 'aperta' });
  await admin(`update public.job_queue set status = 'succeeded' where id = $1`, [s.jobId]);
  return s.id;
}

beforeAll(async () => {
  root = await PgliteDataStore.create();
  await root.db.pg.query(
    `insert into auth.users (id, email, email_confirmed_at) values
       ($1, 'admin@piattaforma.example', now()), ($2, 'evil@agenzia-b.example', now())`,
    [ADMIN, EVIL],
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
  const cb = await sql<{ id: string }>(EVIL, `select id from public.create_client($1, 'Cliente di B')`, [B]);
  clientB = cb[0]?.id as string;
  const cs = await sql<{ id: string }>(
    U.giovanni,
    `select id from public.create_client($1, 'Cliente senza manager', null, null, null, null, '[]'::jsonb, null, '{}'::uuid[])`,
    [SP],
  );
  clientNonSeguito = cs[0]?.id as string;
}, 60_000);
afterAll(async () => {
  await root.close();
});
beforeEach(async () => {
  await admin(`delete from public.claude_code_sessions`);
  await admin(`delete from public.job_queue`);
  await admin(`update public.devices set last_seen_at = now() - interval '1 day', capabilities = '{}'`);
});

describe('passa a Claude Code: chi può e quando', () => {
  it('non il Viewer, non chi è fuori dall’agenzia, non per un cliente che non si segue', async () => {
    await device(U.ospite, NUOVO);
    expect(await errorOf(as(U.ospite).start(SP, null))).toMatch(/chi guarda soltanto/);
    expect(await errorOf(as(EVIL).start(SP, null))).toMatch(/permesso negato/);
    await device(U.socio, NUOVO);
    for (const c of [clientNonSeguito, clientB])
      expect(await errorOf(as(U.socio).start(SP, c))).toMatch(/cliente che segui/);
    expect((await as(U.socio).start(SP, PILOT_CLIENT_ID)).clientId).toBe(PILOT_CLIENT_ID);
  });

  it('messaggi distinti: nessun computer, spento, si sta accendendo, Claude scollegato, codice vecchio', async () => {
    const uid = U.operatore;
    await admin(`delete from public.devices where user_id = $1`, [uid]);
    expect(await errorOf(as(uid).start(SP, null))).toMatch(/nessun computer tuo/);
    await device(uid, NUOVO, 121);
    expect(await errorOf(as(uid).start(SP, null))).toMatch(/è spento/);
    await device(uid, []);
    expect(await errorOf(as(uid).start(SP, null))).toMatch(/si sta accendendo/);
    await device(uid, ['gmail']);
    expect(await errorOf(as(uid).start(SP, null))).toMatch(/non è collegato sul tuo computer/);
    await device(uid, ['claude', 'gmail']);
    expect(await errorOf(as(uid).start(SP, null))).toMatch(/aggiornalo e riavvialo/);
    expect(await admin(`select 1 from public.job_queue`)).toEqual([]);
  });
});

describe('passa a Claude Code: la sessione e il suo job', () => {
  it('nasce con gli agenti da aprire e un job per il solo computer di chi chiede', async () => {
    const pc = await device(U.socio, NUOVO);
    const s = await as(U.socio).start(SP, null);
    expect(s).toMatchObject({ phase: 'in_coda', requestedBy: U.socio, deviceId: pc, openedAt: null });
    expect(s.agents).toHaveLength(19);
    expect(new Set(s.agents.map((a) => a.state))).toEqual(new Set(['da_aprire']));
    expect(await job(s.jobId)).toMatchObject({
      kind: 'claude_code_session',
      payload: { sessionId: s.id },
      required_capabilities: ['claude-code'],
      target_device_id: pc,
      target_user_id: U.socio,
      created_by: U.socio,
      max_attempts: 1,
      source: 'manual',
      client_id: null,
    });
    const capo = await device(U.giovanni, NUOVO);
    expect(await claim(U.giovanni, capo, NUOVO)).toEqual([]);
    expect(await claim(U.socio, pc, ['claude'])).toEqual([]);
    expect((await claim(U.socio, pc, NUOVO)).map((j) => j.id)).toEqual([s.jobId]);
  });

  it('il job non si scrive a mano in coda', async () => {
    expect(
      await errorOf(
        sql(
          U.giovanni,
          `insert into public.job_queue (workspace_id, kind, source, payload, created_by)
           values ($1, 'claude_code_session', 'manual', '{}'::jsonb, $2)`,
          [SP, U.giovanni],
        ),
      ),
    ).toMatch(/row-level security/);
  });

  it('due clic di fila non aprono due volte', async () => {
    await device(U.socio, NUOVO);
    const a = await as(U.socio).start(SP, null);
    const b = await as(U.socio).start(SP, null);
    expect(b).toMatchObject({ id: a.id, jobId: a.jobId });
    expect(await admin(`select 1 from public.job_queue`)).toHaveLength(1);
  });

  it('con la sessione aperta riapre la finestra: stessa sessione, job nuovo (uno alla volta)', async () => {
    const id = await opened(U.socio);
    const again = await as(U.socio).start(SP, null);
    expect(again).toMatchObject({ id, phase: 'aperta' });
    expect((await as(U.socio).start(SP, null)).jobId).toBe(again.jobId);
    expect(await admin(`select 1 from public.job_queue where status = 'queued'`)).toHaveLength(1);
    // la riapertura non riesce: la sessione resta aperta
    await admin(`update public.job_queue set status = 'failed' where id = $1`, [again.jobId]);
    expect((await as(U.socio).get(id))?.phase).toBe('aperta');
  });

  it('su un altro computer (il primo spento) la vecchia si chiude e ne nasce una nuova', async () => {
    const id = await opened(U.socio);
    await admin(`update public.devices set last_seen_at = now() - interval '1 hour' where user_id = $1`, [
      U.socio,
    ]);
    const pc2 = await device(U.socio, NUOVO, 0, 'pc-2');
    const s = await as(U.socio).start(SP, null);
    expect(s.id).not.toBe(id);
    expect(s.deviceId).toBe(pc2);
    expect((await as(U.socio).get(id))?.phase).toBe('chiusa');
  });

  it('con due computer accesi resta su quello della sessione aperta', async () => {
    const id = await opened(U.socio);
    await device(U.socio, NUOVO, 0, 'pc-2');
    await admin(
      `update public.devices set last_seen_at = now() - interval '60 seconds' where machine_id = 'pc-1'`,
    );
    expect((await as(U.socio).start(SP, null)).id).toBe(id);
  });

  it('una richiesta appesa da più di 3 minuti si ritira (e il suo job)', async () => {
    await device(U.socio, NUOVO);
    const a = await as(U.socio).start(SP, null);
    await age(a.id, 4);
    const b = await as(U.socio).start(SP, null);
    expect(b.id).not.toBe(a.id);
    expect((await as(U.socio).get(a.id))?.phase).toBe('annullata');
    expect((await job(a.jobId))?.status).toBe('cancelled');
  });

  it('il job che muore chiude solo una sessione non ancora aperta; riuscito la lascia com’è', async () => {
    await device(U.socio, NUOVO);
    const a = await as(U.socio).start(SP, null);
    await as(U.socio).report(a.id, { phase: 'apertura' });
    await admin(`update public.job_queue set status = 'failed' where id = $1`, [a.jobId]);
    const dead = await as(U.socio).get(a.id);
    expect(dead?.phase).toBe('errore');
    expect(dead?.message).toMatch(/non è riuscito ad aprire/);
    const b = await as(U.socio).start(SP, null);
    await admin(`update public.job_queue set status = 'succeeded' where id = $1`, [b.jobId]);
    expect((await as(U.socio).get(b.id))?.phase).toBe('in_coda');
  });

  it('le sessioni ferme da più di 30 giorni si tolgono alla richiesta successiva', async () => {
    const id = await opened(U.socio);
    await as(U.socio).appendEvents(id, [ev(0)]);
    await admin(
      `update public.claude_code_sessions set requested_at = now() - interval '31 days', last_event_at = now() - interval '31 days' where id = $1`,
      [id],
    );
    await as(U.socio).start(SP, null);
    expect(await as(U.socio).get(id)).toBeNull();
    expect(await admin(`select 1 from public.claude_code_events`)).toEqual([]);
  });
});

describe('passa a Claude Code: il computer riporta', () => {
  it('apertura, aperta con gli agenti, e la riga dice se la persona ha chiuso', async () => {
    await device(U.socio, NUOVO);
    const s = await as(U.socio).start(SP, null);
    expect((await as(U.socio).report(s.id, { phase: 'apertura' })).phase).toBe('apertura');
    const open = await as(U.socio).report(s.id, {
      phase: 'aperta',
      folder: 'C:\\Users\\prova\\HQ-Lab-Claude\\sales-process',
      agents: [{ slug: 'fury', state: 'pronto' }],
    });
    expect(open).toMatchObject({ phase: 'aperta', agents: [{ slug: 'fury', state: 'pronto' }] });
    expect(open.openedAt).not.toBeNull();
    expect(open.folder).toContain('HQ-Lab-Claude');
    expect((await as(U.socio).close(s.id)).phase).toBe('chiusa');
    const after = await as(U.socio).report(s.id, { phase: 'aperta' });
    expect(after.phase).toBe('chiusa');
  });

  it('regola dei 3 minuti: una richiesta vecchia non apre niente, né nuova né riapertura', async () => {
    await device(U.socio, NUOVO);
    const a = await as(U.socio).start(SP, null);
    await age(a.id, 4);
    expect(await as(U.socio).report(a.id, { phase: 'apertura' })).toMatchObject({ phase: 'errore' });
    const id = await opened(U.socio);
    await age(id, 4);
    expect(await errorOf(as(U.socio).report(id, { phase: 'apertura' }))).toMatch(/troppo vecchia/);
    // il servizio continua a riportare lo stato della sessione aperta, anche ore dopo
    expect((await as(U.socio).report(id, { phase: 'aperta' })).phase).toBe('aperta');
  });

  it('forme non valide rifiutate', async () => {
    const id = await opened(U.socio);
    for (const bad of [
      { phase: 'in_coda' },
      { phase: 'aperta', agents: [{ slug: 'fury', state: 'boh' }] },
      { phase: 'aperta', agents: [{ slug: '../x', state: 'pronto' }] },
    ])
      expect(await errorOf(as(U.socio).report(id, bad as never))).toMatch(/non valid/);
  });

  it('eventi a lotti: ripetuti non raddoppiano, l’ultimo orario non va nel futuro', async () => {
    const id = await opened(U.socio);
    const batch = [
      ev(0),
      ev(1, { kind: 'agente', text: 'eccomi' }),
      ev(2, { kind: 'stato', agentSlug: null }),
    ];
    await as(U.socio).appendEvents(id, batch);
    const row = await as(U.socio).appendEvents(id, [...batch, ev(3, { at: '2030-01-01T00:00:00.000Z' })]);
    expect((await as(U.socio).listEvents(id)).map((e) => e.seq)).toEqual([0, 1, 2, 3]);
    expect(new Date(row.lastEventAt as string).getTime()).toBeLessThanOrEqual(Date.now() + 1000);
    expect(await as(U.socio).lastSeq(id)).toBe(3);
    expect((await as(U.socio).listEvents(id, { afterSeq: 1 })).map((e) => e.seq)).toEqual([2, 3]);
  });

  it('limiti: 100 per lotto, 8.000 caratteri, tipi noti; in lettura gli ultimi 300', async () => {
    const id = await opened(U.socio);
    const many = (from: number, n: number) => Array.from({ length: n }, (_x, i) => ev(from + i));
    for (const bad of [
      many(0, 101),
      [ev(0, { text: 'x'.repeat(8001) })],
      [ev(0, { text: '' })],
      [ev(0, { kind: 'tool_input' as never })],
      [ev(-1)],
      [ev(1.5)],
      [{ seq: 0 } as never],
    ])
      expect(await errorOf(as(U.socio).appendEvents(id, bad))).not.toBe('');
    expect(await as(U.socio).listEvents(id)).toEqual([]);
    for (let i = 0; i < 4; i++) await as(U.socio).appendEvents(id, many(i * 100, 100));
    const page = await as(U.socio).listEvents(id);
    expect(page).toHaveLength(300);
    expect([page[0]?.seq, page.at(-1)?.seq]).toEqual([100, 399]);
    // oltre i 5.000 per sessione i più vecchi se ne vanno
    await as(U.socio).appendEvents(id, [ev(5200)]);
    expect((await admin<{ min: number }>(`select min(seq) from public.claude_code_events`))[0]?.min).toBe(
      201,
    );
  });

  it('chiusa la sessione, gli eventi rimasti non si scrivono', async () => {
    const id = await opened(U.socio);
    await as(U.socio).close(id);
    expect((await as(U.socio).appendEvents(id, [ev(0)])).phase).toBe('chiusa');
    expect(await as(U.socio).listEvents(id)).toEqual([]);
  });

  it('chiudere prima dell’apertura annulla la richiesta e il job', async () => {
    await device(U.socio, NUOVO);
    const s = await as(U.socio).start(SP, null);
    expect((await as(U.socio).close(s.id)).phase).toBe('annullata');
    expect((await job(s.jobId))?.status).toBe('cancelled');
    expect((await as(U.socio).get(s.id))?.message).toBeNull();
  });
});

describe('passa a Claude Code: chi legge e chi scrive', () => {
  let id: string;
  beforeEach(async () => {
    id = await opened(U.socio);
    await as(U.socio).appendEvents(id, [ev(0)]);
  });

  it('leggono solo chi l’ha aperta e il Capo', async () => {
    for (const uid of [U.socio, U.giovanni]) {
      expect((await as(uid).get(id))?.id).toBe(id);
      expect(await as(uid).listEvents(id)).toHaveLength(1);
    }
    for (const uid of [U.operatore, U.ospite, EVIL]) {
      expect(await as(uid).get(id)).toBeNull();
      expect(await as(uid).listEvents(id)).toEqual([]);
      expect(await as(uid).list(SP)).toEqual([]);
    }
  });

  it('scrive solo chi l’ha aperta: nemmeno il Capo', async () => {
    for (const uid of [U.giovanni, U.operatore, EVIL]) {
      expect(await errorOf(as(uid).report(id, { phase: 'chiusa' }))).toMatch(/permesso negato/);
      expect(await errorOf(as(uid).appendEvents(id, [ev(9)]))).toMatch(/permesso negato/);
      expect(await errorOf(as(uid).close(id))).toMatch(/permesso negato/);
    }
    expect((await as(U.socio).get(id))?.phase).toBe('aperta');
  });

  it('nessuna scrittura diretta alle tabelle', async () => {
    for (const q of [
      `update public.claude_code_sessions set phase = 'chiusa'`,
      `delete from public.claude_code_sessions`,
      `insert into public.claude_code_sessions (workspace_id, requested_by) values ('${SP}', '${U.socio}')`,
      `update public.claude_code_events set text = 'altro'`,
      `delete from public.claude_code_events`,
      `insert into public.claude_code_events (workspace_id, session_id, seq, kind, text, at) values ('${SP}', '${id}', 5, 'persona', 'x', now())`,
    ])
      for (const uid of [U.socio, U.giovanni])
        expect(await errorOf(sql(uid, q))).toMatch(/permission denied/);
  });
});
