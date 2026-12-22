import {
  buildWorkspaceCatalog,
  CLAUDE_CODE_ACTIVITY_KEEP_DAYS,
  CLAUDE_CODE_ACTIVITY_KEPT,
  CLAUDE_CODE_ACTIVITY_PAGE,
  CLAUDE_CODE_CAPABILITY,
  CLAUDE_CODE_EVENTS_KEPT,
  CLAUDE_CODE_EVENTS_PAGE,
  CLAUDE_CODE_KEEP_DAYS,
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

  it('un computer già al lavoro prende solo la richiesta diretta a lui, e solo se è della sua persona', async () => {
    const pc = await device(U.socio, NUOVO);
    const altro = await device(U.socio, NUOVO, 60, 'pc-2');
    const s = await as(U.socio).start(SP, null);
    await admin(
      `insert into public.job_queue (workspace_id, kind, source, payload, priority, created_by, target_user_id)
       values ($1, 'agent_run', 'manual', '{}'::jsonb, 90, $2, $2)`,
      [SP, U.socio],
    );
    // il Capo, un'altra agenzia, chi guarda soltanto: mai il computer (né la richiesta) di un altro
    for (const uid of [U.giovanni, EVIL])
      expect(await errorOf(as(uid).claim(pc))).toMatch(/appartiene a un'altra persona/);
    const ospite = await device(U.ospite, NUOVO);
    expect(await errorOf(as(U.ospite).claim(ospite))).toMatch(/solo lettura/);
    const capo = await device(U.giovanni, NUOVO);
    expect(await as(U.giovanni).claim(capo)).toBeNull();
    expect(await as(U.socio).claim(altro)).toBeNull();
    expect(await as(U.socio).claim(pc)).toMatchObject({
      id: s.jobId,
      kind: 'claude_code_session',
      status: 'claimed',
      claimedBy: pc,
      attempts: 1,
    });
    // l'altro lavoro resta in coda, la richiesta si prende una volta sola, le capacità del computer non cambiano
    expect(await as(U.socio).claim(pc)).toBeNull();
    expect(await admin(`select kind from public.job_queue where status = 'queued'`)).toEqual([
      { kind: 'agent_run' },
    ]);
    expect((await admin(`select capabilities from public.devices where id = $1`, [pc]))[0]).toEqual({
      capabilities: NUOVO,
    });
  });

  it('in un’agenzia sospesa il computer non prende la richiesta, come per gli altri lavori', async () => {
    const pc = await device(U.socio, NUOVO);
    const s = await as(U.socio).start(SP, null);
    await admin(`update public.workspaces set status = 'suspended' where id = $1`, [SP]);
    try {
      expect(await as(U.socio).claim(pc)).toBeNull();
      expect(await claim(U.socio, pc, NUOVO)).toEqual([]);
    } finally {
      await admin(`update public.workspaces set status = 'active' where id = $1`, [SP]);
    }
    expect((await as(U.socio).claim(pc))?.id).toBe(s.jobId);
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
});

describe('passa a Claude Code: quanto restano le conversazioni', () => {
  const back = (days: number) => `now() - interval '${days} days'`;
  /** Porta indietro nel tempo una sessione: la richiesta e, se c'è, l'ultimo evento. */
  const stale = (id: string, requested: number, last: number | null) =>
    admin(
      `update public.claude_code_sessions set requested_at = ${back(requested)},
         last_event_at = ${last === null ? 'null' : back(last)} where id = $1`,
      [id],
    );
  const nightly = () => admin(`select private.prune_claude_code()`);
  const sessions = async () =>
    (await admin<{ id: string }>(`select id from public.claude_code_sessions`)).map((r) => r.id);

  it('ferme da più di 30 giorni si tolgono con i loro eventi, alla richiesta successiva', async () => {
    const id = await opened(U.socio);
    await as(U.socio).appendEvents(id, [ev(0)]);
    await stale(id, 31, 31);
    await as(U.socio).start(SP, null);
    expect(await as(U.socio).get(id)).toBeNull();
    expect(await admin(`select 1 from public.claude_code_events`)).toEqual([]);
  });

  it('ogni notte in tutte le agenzie, anche se nessuno preme più il bottone', async () => {
    const mine = await opened(U.socio);
    const [other] = await admin<{ id: string }>(
      `insert into public.claude_code_sessions (workspace_id, requested_by, phase) values ($1, $2, 'chiusa') returning id`,
      [B, EVIL],
    );
    await stale(other?.id as string, 31, null);
    // la richiesta di un'agenzia non tocca le altre
    await as(U.socio).start(SP, null);
    expect((await sessions()).sort()).toEqual([mine, other?.id].sort());
    await nightly();
    expect(await sessions()).toEqual([mine]);
  });

  it('una conversazione appena riaperta resta, anche se l’ultimo messaggio è vecchio', async () => {
    const id = await opened(U.socio);
    await stale(id, 0, 40);
    await nightly();
    expect(await sessions()).toEqual([id]);
  });

  it('i nomi degli strumenti restano 2 giorni, i messaggi 30', async () => {
    const id = await opened(U.socio);
    await as(U.socio).appendEvents(id, [
      ev(0),
      ev(1),
      ev(2, { kind: 'attivita', text: 'Read' }),
      ev(3, { kind: 'attivita', text: 'Read' }),
    ]);
    const age = (seq: number, days: number) =>
      admin(`update public.claude_code_events set at = ${back(days)} where seq = $1`, [seq]);
    await age(0, CLAUDE_CODE_KEEP_DAYS + 1);
    await age(1, CLAUDE_CODE_KEEP_DAYS - 1);
    await age(2, CLAUDE_CODE_ACTIVITY_KEEP_DAYS + 1);
    await age(3, CLAUDE_CODE_ACTIVITY_KEEP_DAYS - 1);
    await nightly();
    expect((await as(U.socio).listEvents(id)).map((e) => e.seq)).toEqual([1, 3]);
  });

  it('la pulizia non la può chiedere una persona', async () => {
    for (const uid of [U.giovanni, U.socio])
      expect(await errorOf(sql(uid, `select private.prune_claude_code()`))).toMatch(/permission denied/);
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

  it('l’ora di un evento sta tra l’inizio della sessione e adesso, qualunque cosa dica il computer', async () => {
    const id = await opened(U.socio);
    const strange = ['infinity', '-infinity', '9999-12-31T00:00:00Z', '0001-01-01T00:00:00Z'];
    await as(U.socio).appendEvents(
      id,
      strange.map((at, i) => ev(i, { at })),
    );
    const start = new Date((await as(U.socio).get(id))?.createdAt as string).getTime();
    const times = (await as(U.socio).listEvents(id)).map((e) => new Date(e.at).getTime());
    expect(times).toHaveLength(4);
    for (const t of times) {
      expect(t).toBeGreaterThanOrEqual(start);
      expect(t).toBeLessThanOrEqual(Date.now() + 1000);
    }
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
  });

  it('gli strumenti si contano a parte: non coprono i messaggi in lettura e non li cacciano via', async () => {
    const id = await opened(U.socio);
    const fill = (kind: string, from: number, n: number) =>
      admin(
        `insert into public.claude_code_events (workspace_id, session_id, seq, agent_slug, kind, text, at)
         select $1, $2, $3::int + g, 'fury', $4, 'x', now() from generate_series(0, $5::int - 1) g`,
        [SP, id, from, kind, n],
      );
    await fill('persona', 0, 350);
    await fill('attivita', 350, 500);
    const page = await as(U.socio).listEvents(id);
    const seqs = (kind: string) => page.filter((e) => e.kind === kind).map((e) => e.seq);
    expect(seqs('persona')).toEqual(Array.from({ length: CLAUDE_CODE_EVENTS_PAGE }, (_x, i) => 50 + i));
    expect(seqs('attivita')).toEqual(Array.from({ length: CLAUDE_CODE_ACTIVITY_PAGE }, (_x, i) => 750 + i));
    expect(page.map((e) => e.seq)).toEqual([...page.map((e) => e.seq)].sort((a, b) => a - b));

    await fill('persona', 1000, CLAUDE_CODE_EVENTS_KEPT);
    await fill('attivita', 10_000, CLAUDE_CODE_ACTIVITY_KEPT);
    const kept = async () =>
      Object.fromEntries(
        (
          await admin<{ kind: string; n: number; first: number }>(
            `select kind, count(*)::int as n, min(seq) as first from public.claude_code_events group by kind`,
          )
        ).map((r) => [r.kind, [r.n, r.first]]),
      );
    // si guarda una volta ogni 100 eventi: un evento qualunque non fa partire il conto
    await as(U.socio).appendEvents(id, [ev(12_001)]);
    expect((await kept()).attivita?.[0]).toBe(500 + CLAUDE_CODE_ACTIVITY_KEPT);
    await as(U.socio).appendEvents(id, [ev(12_100)]);
    expect(await kept()).toEqual({
      persona: [CLAUDE_CODE_EVENTS_KEPT, 1002],
      attivita: [CLAUDE_CODE_ACTIVITY_KEPT, 10_000],
    });
  });

  it('chi rilegge dopo una pausa non salta niente: i primi 300 dopo l’ultimo che ha', async () => {
    const id = await opened(U.socio);
    for (let i = 0; i < 7; i++)
      await as(U.socio).appendEvents(
        id,
        Array.from({ length: 100 }, (_x, k) => ev(i * 100 + k)),
      );
    const seen: number[] = [];
    let last = 20;
    for (let page = await as(U.socio).listEvents(id, { afterSeq: last }); page.length > 0; ) {
      seen.push(...page.map((e) => e.seq));
      last = seen.at(-1) as number;
      page = await as(U.socio).listEvents(id, { afterSeq: last });
    }
    expect(seen).toEqual(Array.from({ length: 679 }, (_x, i) => 21 + i));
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
      expect(await as(uid).latestOf(SP, U.socio)).toBeNull();
      expect(await as(uid).listOthers(SP, uid, new Date(0).toISOString())).toEqual([]);
    }
  });

  it('la mia si trova anche con tante altre più nuove; per il Capo le aperte e quelle recenti', async () => {
    await admin(
      `insert into public.claude_code_sessions (workspace_id, requested_by, phase, requested_at, updated_at)
       select $1, $2, 'chiusa', now() + make_interval(secs => g), now() - make_interval(days => g % 2 * 5)
       from generate_series(1, 120) g`,
      [SP, U.operatore],
    );
    await admin(
      `update public.claude_code_sessions set requested_at = now() - interval '6 days', updated_at = now() - interval '6 days' where id = $1`,
      [id],
    );
    expect((await as(U.socio).latestOf(SP, U.socio))?.id).toBe(id);
    const others = await as(U.giovanni).listOthers(
      SP,
      U.giovanni,
      new Date(Date.now() - 86_400_000).toISOString(),
    );
    expect(others).toHaveLength(61);
    expect(others.at(-1)?.id).toBe(id);
    expect(await as(U.socio).listOthers(SP, U.socio, new Date(0).toISOString())).toEqual([]);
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
