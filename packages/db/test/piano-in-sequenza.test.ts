import { ChatNarrator, ChatReplier, ChatService, FakeExecutor, makeEvent, WORKSPACE_IDS } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgGateway } from '../src/pglite.ts';
import { createPlanRunRepository, type PlanStepInput } from '../src/store/plan-runs.ts';
import { CLIENT, createWorld, DEVICE, errorOf, U, type World, WS } from './world.ts';

/**
 * Piano di Zeno in sequenza (migrazione 20261220002900, decisioni 463-469): chi può approvare avvia il piano; i passi
 * partono uno dopo l'altro dal DB, con il risultato del precedente; un passo fallito ferma il piano, che riprende dal
 * passo fallito; lo stop annulla il job in corso; niente doppioni; un'altra agenzia non vede e non tocca nulla.
 */
let w: World;
beforeAll(async () => {
  w = await createWorld();
});
afterAll(async () => {
  await w.close();
});

const repo = (uid: string) => createPlanRunRepository(new PgGateway(w.root.db, uid));
const admin = <T = Record<string, unknown>>(q: string, params: unknown[] = []) =>
  w.root.db.pg.query(q, params).then((r) => r.rows as T[]);
const asUser = <T = Record<string, unknown>>(uid: string, q: string, params: unknown[] = []) =>
  w.root.db.asUser(uid, (tx) => tx.query(q, params)).then((r) => r.rows as T[]);

const PASSI = [
  { n: 1, agente: 'bruce-wayne', automationId: 'bruce-wayne.analisi-gap-opportunita' },
  { n: 2, agente: 'tony-stark', automationId: 'tony-stark.pacchetto-annunci' },
  { n: 3, agente: 'giovanni', automationId: 'giovanni.montaggio-funnel' },
  { n: 4, agente: 'stephen-strange', automationId: 'stephen-strange.landing-page' },
];

const steps = (over: Partial<Record<number, Partial<PlanStepInput>>> = {}): PlanStepInput[] =>
  PASSI.map((p, i) => ({
    n: p.n,
    agentSlug: p.agente,
    automationId: p.automationId,
    title: `Passo ${p.n}`,
    instructions: `Passo ${p.n} del piano "Prova".`,
    kind: 'automation',
    options: {},
    requiredCapabilities: ['claude'],
    launchable: p.n !== 3,
    reason: p.n === 3 ? 'Automazione in arrivo: non è attiva in Fase 1.' : null,
    ...(over[i] ?? {}),
  }));

async function approvedPlan(title = 'Piano di prova'): Promise<string> {
  const [row] = await admin<{ id: string }>(
    `insert into public.drafts (workspace_id, client_id, agent_slug, action_id, level, title, payload)
     values ($1, $2, 'nick-fury', 'catena', 'draft', $3, $4::jsonb) returning id`,
    [WS, CLIENT, title, JSON.stringify({ passi: PASSI })],
  );
  await w.capo.drafts.decide(row!.id, { status: 'approved' });
  return row!.id;
}

type StepRow = {
  position: number;
  status: string;
  job_id: string | null;
  run_id: string | null;
  reason: string | null;
};
const stepRows = (planId: string) =>
  admin<StepRow>(
    `select position, status, job_id, run_id, reason from public.chain_run_steps where chain_run_id = $1 order by position`,
    [planId],
  );
const planRow = (planId: string) =>
  admin<{ status: string; error: string | null; started_by: string }>(
    `select status, error, started_by from public.chain_runs where id = $1`,
    [planId],
  ).then((r) => r[0]!);

/** Solo questo job è prendibile: gli altri in coda (di altri test) slittano a domani. */
const onlyThis = (jobId: string) =>
  admin(
    `update public.job_queue set run_at = now() + interval '1 day' where status = 'queued' and id <> $1`,
    [jobId],
  );
const claim = async (jobId: string) => {
  await onlyThis(jobId);
  return asUser<{ id: string }>(U.giovanni, `select id from public.claim_job($1, $2::text[])`, [
    DEVICE.pcUfficio,
    ['claude'],
  ]);
};

/** Il computer dell'ufficio (Giovanni) prende il job, crea la run, la chiude con lo stato dato e completa il job. */
async function work(
  jobId: string,
  end: { status: 'succeeded' | 'awaiting_approval'; summary: string; draft?: string },
): Promise<string> {
  const dev = DEVICE.pcUfficio;
  const claimed = await claim(jobId);
  expect(claimed.map((c) => c.id)).toEqual([jobId]);
  const [job] = await admin<{ agent_slug: string; automation_id: string }>(
    `select agent_slug, automation_id from public.job_queue where id = $1`,
    [jobId],
  );
  const [run] = await asUser<{ id: string; chain_run_id: string | null }>(
    U.giovanni,
    `insert into public.runs (workspace_id, agent_slug, client_id, automation_id, job_id, status, launched_by, device_id)
     values ($1, $2, $3, $4, $5, 'running', $6, $7) returning id, chain_run_id`,
    [WS, job!.agent_slug, CLIENT, job!.automation_id, jobId, U.giovanni, dev],
  );
  await asUser(U.giovanni, `select public.start_job($1, $2, $3)`, [jobId, dev, run!.id]);
  if (end.draft)
    await asUser(
      U.giovanni,
      `insert into public.drafts (workspace_id, client_id, run_id, agent_slug, action_id, level, title, payload)
       values ($1, $2, $3, $4, 'pacchetto-annunci', 'draft', $5, '{}'::jsonb)`,
      [WS, CLIENT, run!.id, job!.agent_slug, end.draft],
    );
  await asUser(U.giovanni, `update public.runs set status = $2, output = $3::jsonb where id = $1`, [
    run!.id,
    end.status,
    JSON.stringify({ summary: end.summary }),
  ]);
  await asUser(U.giovanni, `select public.complete_job($1, $2, '{}'::jsonb)`, [jobId, dev]);
  return run!.id;
}

describe('avvio del piano', () => {
  it('chi non può approvarlo non lo avvia; prima dell’approvazione non parte', async () => {
    const id = await approvedPlan('Permessi');
    expect(await errorOf(repo(U.operatore).start(id, steps(), null))).toContain('permesso negato');
    expect(await errorOf(repo(U.ospite).start(id, steps(), null))).toMatch(/permesso negato|non trovato/);
    const [pending] = await admin<{ id: string }>(
      `insert into public.drafts (workspace_id, client_id, agent_slug, action_id, level, title, payload)
       values ($1, $2, 'nick-fury', 'catena', 'draft', 'In attesa', $3::jsonb) returning id`,
      [WS, CLIENT, JSON.stringify({ passi: PASSI })],
    );
    expect(await errorOf(repo(U.giovanni).start(pending!.id, steps(), null))).toContain(
      "il piano parte solo dopo l'approvazione",
    );
  });

  it('un passo fuori dal piano approvato o un computer altrui sono rifiutati', async () => {
    const id = await approvedPlan('Passo estraneo');
    expect(
      await errorOf(
        repo(U.giovanni).start(id, steps({ 0: { automationId: 'clark-kent.risposta-recensioni' } }), null),
      ),
    ).toContain('non è nel piano approvato');
    expect(await errorOf(repo(U.giovanni).start(id, steps(), DEVICE.socio))).toContain('non è tuo');
  });

  it('il primo passo va in coda a nome di chi avvia, sul suo computer; una seconda chiamata non crea doppioni', async () => {
    const id = await approvedPlan('Avvio');
    const plan = await repo(U.giovanni).start(id, steps(), DEVICE.pcUfficio);
    const again = await repo(U.giovanni).start(id, steps(), DEVICE.pcUfficio);
    expect(again).toBe(plan);
    expect((await admin(`select id from public.chain_runs where plan_draft_id = $1`, [id])).length).toBe(1);
    const rows = await stepRows(plan);
    expect(rows.map((r) => r.status)).toEqual(['queued', 'waiting', 'skipped', 'waiting']);
    expect(rows[2]!.reason).toContain('in arrivo');
    const [job] = await admin<{
      created_by: string;
      source: string;
      target_device_id: string;
      dedupe_key: string;
      payload: { chain: { chainRunId: string; step: number }; instructions: string };
    }>(
      `select created_by, source, target_device_id, dedupe_key, payload from public.job_queue where id = $1`,
      [rows[0]!.job_id],
    );
    expect(job).toMatchObject({
      created_by: U.giovanni,
      source: 'manual',
      target_device_id: DEVICE.pcUfficio,
    });
    expect(job!.dedupe_key).toBe(`plan:${plan}:0:0`);
    expect(job!.payload.chain).toMatchObject({ chainRunId: plan, step: 1 });
    const chat = await admin<{ text: string; author_agent_slug: string }>(
      `select text, author_agent_slug from public.chat_messages where draft_id = $1`,
      [id],
    );
    expect(chat.some((m) => m.author_agent_slug === 'nick-fury' && /partono da soli/.test(m.text))).toBe(
      true,
    );
  });

  it('niente scritture dirette su piani e passi', async () => {
    const id = await approvedPlan('Scritture dirette');
    const plan = await repo(U.giovanni).start(id, steps(), null);
    await asUser(U.giovanni, `update public.chain_runs set status = 'succeeded' where id = $1`, [plan]);
    expect((await planRow(plan)).status).toBe('running');
    await asUser(U.giovanni, `update public.chain_run_steps set status = 'done' where chain_run_id = $1`, [
      plan,
    ]);
    expect((await stepRows(plan))[0]!.status).toBe('queued');
    expect(
      await errorOf(
        asUser(
          U.giovanni,
          `insert into public.chain_run_steps (workspace_id, chain_run_id, position, n, agent_slug, title)
           values ($1, $2, 9, 9, 'tony-stark', 'Furbo')`,
          [WS, plan],
        ),
      ),
    ).toContain('row-level security');
  });
});

describe('i passi partono uno dopo l’altro', () => {
  it('il passo dopo riceve sintesi e bozze del precedente; il passo saltato non ferma gli altri', async () => {
    const id = await approvedPlan('Sequenza');
    const plan = await repo(U.giovanni).start(id, steps(), DEVICE.pcUfficio);
    const job1 = (await stepRows(plan))[0]!.job_id!;
    const run1 = await work(job1, { status: 'succeeded', summary: 'Tre angoli non usati dai competitor.' });
    const [r1] = await admin<{ chain_run_id: string }>(`select chain_run_id from public.runs where id = $1`, [
      run1,
    ]);
    expect(r1!.chain_run_id).toBe(plan);

    let rows = await stepRows(plan);
    expect(rows.map((r) => r.status)).toEqual(['done', 'queued', 'skipped', 'waiting']);
    const [job2] = await admin<{
      payload: { instructions: string; chain: { previous: { runId: string; summary: string } } };
    }>(`select payload from public.job_queue where id = $1`, [rows[1]!.job_id]);
    expect(job2!.payload.instructions).toContain('Risultato del passo 1');
    expect(job2!.payload.instructions).toContain('Tre angoli non usati');
    expect(job2!.payload.chain.previous).toMatchObject({
      runId: run1,
      summary: 'Tre angoli non usati dai competitor.',
    });

    // il passo 2 prepara una bozza: resta in Approvazioni, il piano va avanti
    await work(rows[1]!.job_id!, {
      status: 'awaiting_approval',
      summary: 'Pacchetto pronto.',
      draft: 'Pacchetto',
    });
    rows = await stepRows(plan);
    expect(rows.map((r) => r.status)).toEqual(['done', 'awaiting_approval', 'skipped', 'queued']);
    const [job4] = await admin<{ payload: { instructions: string } }>(
      `select payload from public.job_queue where id = $1`,
      [rows[3]!.job_id],
    );
    expect(job4!.payload.instructions).toContain('Risultato del passo 2');
    expect(job4!.payload.instructions).toContain('Bozze del passo 2: Pacchetto');
    expect(job4!.payload.instructions).toContain('il passo 3 (Passo 3) è stato saltato');

    await work(rows[3]!.job_id!, { status: 'succeeded', summary: 'Landing pronta.' });
    expect((await planRow(plan)).status).toBe('awaiting_approval');
    const chat = await admin<{ text: string }>(
      `select text from public.chat_messages where draft_id = $1 and kind = 'result'`,
      [id],
    );
    expect(chat.map((m) => m.text).join(' ')).toMatch(
      /Piano finito: 3 passi fatti, 1 saltati\. 1 bozza aspetta/,
    );
  });

  it('l’elenco dei piani legge titolo e stato delle bozze, non il loro contenuto', async () => {
    const gw = new PgGateway(w.root.db, U.giovanni);
    const select = gw.select.bind(gw);
    const read: Array<{ table: string; row: string[] }> = [];
    gw.select = async (table, options) => {
      const rows = await select(table, options);
      read.push({ table, row: Object.keys(rows[0] ?? {}) });
      return rows;
    };
    const plans = await createPlanRunRepository(gw).list(WS, new Date(0).toISOString());
    const drafts = plans.flatMap((p) => p.steps.flatMap((s) => s.drafts));
    expect(drafts.length).toBeGreaterThan(0);
    expect(drafts[0]).toEqual({ id: expect.any(String), title: expect.any(String), status: 'pending' });
    expect(read.find((r) => r.table === 'drafts')?.row).toEqual(['id', 'run_id', 'title', 'status']);
  });

  it('agente spento nel frattempo: il passo si salta con il motivo e si va avanti', async () => {
    const id = await approvedPlan('Saltato al volo');
    const plan = await repo(U.giovanni).start(id, steps(), DEVICE.pcUfficio);
    const job1 = (await stepRows(plan))[0]!.job_id!;
    await claim(job1);
    await asUser(U.giovanni, `select public.complete_job($1, $2, $3::jsonb)`, [
      job1,
      DEVICE.pcUfficio,
      JSON.stringify({ skipped: 'Teo è spento per questo cliente' }),
    ]);
    const rows = await stepRows(plan);
    expect(rows[0]).toMatchObject({ status: 'skipped', reason: 'Teo è spento per questo cliente' });
    expect(rows[1]!.status).toBe('queued');
  });
});

describe('errori, stop e ripresa', () => {
  it('un passo fallito ferma il piano e lo dice; si riprende dal passo fallito con un job nuovo', async () => {
    const id = await approvedPlan('Fallimento');
    const plan = await repo(U.giovanni).start(id, steps(), DEVICE.pcUfficio);
    const job1 = (await stepRows(plan))[0]!.job_id!;
    await admin(`update public.job_queue set max_attempts = 1 where id = $1`, [job1]);
    await claim(job1);
    await asUser(U.giovanni, `select public.fail_job($1, $2, 'Meta non risponde', 0)`, [
      job1,
      DEVICE.pcUfficio,
    ]);
    const p = await planRow(plan);
    expect(p.status).toBe('failed');
    expect(p.error).toContain('Passo 1');
    expect(p.error).toContain('Meta non risponde');
    expect((await stepRows(plan)).map((r) => r.status)).toEqual(['failed', 'waiting', 'skipped', 'waiting']);
    const feed = await admin<{ type: string }>(
      `select type from public.activity_feed where subject_id = $1 and type = 'plan.step_failed'`,
      [id],
    );
    expect(feed).toHaveLength(1);
    const alert = await admin<{ text: string }>(
      `select text from public.chat_messages where draft_id = $1 and kind = 'alert'`,
      [id],
    );
    expect(alert[0]!.text).toContain('Lo riprendi dal passo 1');

    // lo riprende il Capo dal passo 1: un job nuovo, con il tentativo nella chiave
    expect(await repo(U.giovanni).start(id, steps(), DEVICE.pcUfficio, 0)).toBe(plan);
    const rows = await stepRows(plan);
    expect(rows[0]!.status).toBe('queued');
    expect(rows[0]!.job_id).not.toBe(job1);
    const [job] = await admin<{ dedupe_key: string }>(
      `select dedupe_key from public.job_queue where id = $1`,
      [rows[0]!.job_id],
    );
    expect(job!.dedupe_key).toBe(`plan:${plan}:0:1`);
    expect((await planRow(plan)).status).toBe('running');
  });

  it('Ferma il piano: il job in coda si annulla, i passi dopo non partono; poi riprende dal passo scelto', async () => {
    const id = await approvedPlan('Stop');
    const plan = await repo(U.giovanni).start(id, steps(), DEVICE.pcUfficio);
    const job1 = (await stepRows(plan))[0]!.job_id!;
    expect(await errorOf(repo(U.ospite).stop(plan))).toMatch(/permesso negato|non trovato/);
    await repo(U.giovanni).stop(plan);
    const [job] = await admin<{ status: string }>(`select status from public.job_queue where id = $1`, [
      job1,
    ]);
    expect(job!.status).toBe('cancelled');
    expect((await planRow(plan)).status).toBe('cancelled');
    expect((await stepRows(plan)).map((r) => r.status)).toEqual(['stopped', 'waiting', 'skipped', 'waiting']);
    await repo(U.giovanni).start(id, steps(), DEVICE.pcUfficio, 1);
    const rows = await stepRows(plan);
    expect(rows.map((r) => r.status)).toEqual(['stopped', 'queued', 'skipped', 'waiting']);
  });

  it('Stop dal Live (job annullato): il piano si ferma', async () => {
    const id = await approvedPlan('Stop dal Live');
    const plan = await repo(U.giovanni).start(id, steps(), DEVICE.pcUfficio);
    const job1 = (await stepRows(plan))[0]!.job_id!;
    await asUser(U.giovanni, `select public.cancel_job($1)`, [job1]);
    expect((await planRow(plan)).status).toBe('cancelled');
    expect((await stepRows(plan))[0]!.status).toBe('stopped');
  });
});

describe('agenzie isolate', () => {
  it('chi è solo in un’altra agenzia non legge piani e passi, non li avvia e non li ferma', async () => {
    const B = WORKSPACE_IDS.giovanni;
    const [row] = await admin<{ id: string }>(
      `insert into public.drafts (workspace_id, client_id, agent_slug, action_id, level, title, payload, status)
       values ($1, null, 'nick-fury', 'catena', 'draft', 'Piano dell’agenzia B', $2::jsonb, 'approved') returning id`,
      [B, JSON.stringify({ passi: PASSI.slice(0, 1) })],
    );
    const one = steps().slice(0, 1);
    // il Socio è solo nell'agenzia A
    expect(await errorOf(repo(U.socio).start(row!.id, one, null))).toContain('non trovato');
    const plan = await repo(U.giovanni).start(row!.id, one, null);
    expect(await asUser(U.socio, `select id from public.chain_runs where id = $1`, [plan])).toHaveLength(0);
    expect(
      await asUser(U.socio, `select id from public.chain_run_steps where chain_run_id = $1`, [plan]),
    ).toHaveLength(0);
    expect(await errorOf(repo(U.socio).stop(plan))).toContain('non trovato');
    expect(await repo(U.socio).get(row!.id)).toBeNull();
    expect((await repo(U.giovanni).get(row!.id))?.id).toBe(plan);
  });
});

describe('il passo che parte riceve la palla (decisione 504)', () => {
  it("l'agente del passo prima scrive l'handoff con la sua run e menziona il successivo, una volta sola", async () => {
    const id = await approvedPlan('Passaggio');
    const plan = await repo(U.giovanni).start(id, steps(), DEVICE.pcUfficio);
    const run1 = await work((await stepRows(plan))[0]!.job_id!, {
      status: 'succeeded',
      summary: 'gap trovati',
    });
    const job2 = (await stepRows(plan))[1]!.job_id!;
    await claim(job2);
    const [run2] = await asUser<{ id: string }>(
      U.giovanni,
      `insert into public.runs (workspace_id, agent_slug, client_id, automation_id, job_id, status, launched_by, device_id)
       values ($1, 'tony-stark', $2, 'tony-stark.pacchetto-annunci', $3, 'running', $4, $5) returning id`,
      [WS, CLIENT, job2, U.giovanni, DEVICE.pcUfficio],
    );
    const chat = new ChatService({ store: w.capo, bus: w.bus });
    const heard: string[] = [];
    chat.onAgentMessage((m) => void heard.push(m.kind));
    const narrator = new ChatNarrator({ chat, store: w.capo });
    const started = makeEvent(
      'run.started',
      WS,
      { type: 'system' },
      {
        runId: run2!.id,
        agentSlug: 'tony-stark',
        clientId: CLIENT,
        automationId: 'tony-stark.pacchetto-annunci',
        deviceId: DEVICE.pcUfficio,
      },
    );
    await narrator.handle(started);
    await new ChatNarrator({ chat, store: w.capo }).handle(started);
    const said = await admin<{ author_agent_slug: string; run_id: string; text: string; mentions: unknown }>(
      `select author_agent_slug, run_id, text, mentions from public.chat_messages where kind = 'handoff' and run_id = $1`,
      [run1],
    );
    expect(said).toHaveLength(1);
    expect(said[0]).toMatchObject({
      author_agent_slug: 'bruce-wayne',
      mentions: [{ type: 'agent', agentSlug: 'tony-stark' }],
    });
    expect(heard).toContain('handoff');
    await repo(U.giovanni).stop(plan);
  });

  /** Il passo parte davvero: job preso, run creata, evento `run.started` letto dal narratore. */
  async function starts(narrator: ChatNarrator, jobId: string): Promise<string> {
    await claim(jobId);
    const [run] = await asUser<{ id: string; agent_slug: string; automation_id: string }>(
      U.giovanni,
      `insert into public.runs (workspace_id, agent_slug, client_id, automation_id, job_id, status, launched_by, device_id)
       select workspace_id, agent_slug, client_id, automation_id, id, 'running', $2, $3 from public.job_queue where id = $1
       returning id, agent_slug, automation_id`,
      [jobId, U.giovanni, DEVICE.pcUfficio],
    );
    await asUser(U.giovanni, `select public.start_job($1, $2, $3)`, [jobId, DEVICE.pcUfficio, run!.id]);
    await narrator.handle(
      makeEvent(
        'run.started',
        WS,
        { type: 'system' },
        {
          runId: run!.id,
          agentSlug: run!.agent_slug,
          clientId: CLIENT,
          automationId: run!.automation_id,
          deviceId: DEVICE.pcUfficio,
        },
      ),
    );
    return run!.id;
  }
  async function ends(jobId: string, runId: string, summary = 'fatto'): Promise<void> {
    await asUser(
      U.giovanni,
      `update public.runs set status = 'succeeded', output = $2::jsonb where id = $1`,
      [runId, JSON.stringify({ summary })],
    );
    await asUser(U.giovanni, `select public.complete_job($1, $2, '{}'::jsonb)`, [jobId, DEVICE.pcUfficio]);
  }
  const jobOf = async (plan: string, i: number) => (await stepRows(plan))[i]!.job_id!;
  const handoffs = (runIds: string[]) =>
    admin<{ author_agent_slug: string; run_id: string; mentions: Array<{ agentSlug: string }> }>(
      `select author_agent_slug, run_id, mentions from public.chat_messages
       where kind = 'handoff' and run_id = any($1::uuid[]) order by created_at`,
      [runIds],
    ).then((rows) => rows.map((r) => [r.author_agent_slug, r.mentions[0]?.agentSlug]));

  it('passo saltato, piano fermato e ripreso: la palla passa a chi lavora davvero, senza ripetersi', async () => {
    const id = await approvedPlan('Passaggio con stop');
    const plan = await repo(U.giovanni).start(id, steps(), DEVICE.pcUfficio);
    const narrator = new ChatNarrator({
      chat: new ChatService({ store: w.capo, bus: w.bus }),
      store: w.capo,
    });
    const job1 = await jobOf(plan, 0);
    const run1 = await starts(narrator, job1);
    await ends(job1, run1);
    // il passo 2 parte (Teo passa a Kai), poi il piano si ferma e riprende dallo stesso passo
    const first2 = await starts(narrator, await jobOf(plan, 1));
    expect(await handoffs([run1])).toEqual([['bruce-wayne', 'tony-stark']]);
    await repo(U.giovanni).stop(plan);
    await admin(`update public.runs set status = 'cancelled' where id = $1`, [first2]);
    expect(await repo(U.giovanni).start(id, steps(), DEVICE.pcUfficio, 1)).toBe(plan);
    const job2 = await jobOf(plan, 1);
    const run2 = await starts(narrator, job2);
    expect(run2).not.toBe(first2);
    expect(await handoffs([run1, first2])).toEqual([['bruce-wayne', 'tony-stark']]);
    await ends(job2, run2);
    // il passo 3 è saltato: dopo Kai tocca a Stephen, non all'agente saltato
    const job4 = await jobOf(plan, 3);
    const run4 = await starts(narrator, job4);
    expect(await handoffs([run2])).toEqual([['tony-stark', 'stephen-strange']]);
    await ends(job4, run4);
    expect(await handoffs([run4])).toEqual([]);
    expect((await planRow(plan)).status).toBe('succeeded');
  });

  it('se il passaggio non si può scrivere la partenza si racconta lo stesso', async () => {
    const id = await approvedPlan('Passaggio rifiutato');
    const plan = await repo(U.giovanni).start(id, steps(), DEVICE.pcUfficio);
    const chat = new ChatService({ store: w.capo, bus: w.bus });
    const errors: string[] = [];
    const narrator = new ChatNarrator({
      store: w.capo,
      chat: {
        postSystem: (m) => chat.postSystem(m),
        postAgent: (m) =>
          m.kind === 'handoff'
            ? Promise.reject(new Error('un agente scrive solo sulle proprie run'))
            : chat.postAgent(m),
      },
      onError: (e) => void errors.push((e as Error).message),
    });
    const job1 = await jobOf(plan, 0);
    await ends(job1, await starts(narrator, job1));
    const run2 = await starts(narrator, await jobOf(plan, 1));
    const told = await admin<{ kind: string }>(`select kind from public.chat_messages where run_id = $1`, [
      run2,
    ]);
    expect(told.map((m) => m.kind)).toEqual(['status']);
    expect(errors).toEqual(['un agente scrive solo sulle proprie run']);
    await repo(U.giovanni).stop(plan);
  });

  it('una risposta sola per passaggio, dentro i tetti, e senza promettere un lancio già avvenuto', async () => {
    await w.capo.clients.setAgentEnabled(CLIENT, 'tony-stark', true);
    const id = await approvedPlan('Passaggio con risposta');
    const plan = await repo(U.giovanni).start(id, steps(), DEVICE.pcUfficio);
    const chat = new ChatService({ store: w.capo, bus: w.bus });
    const executor = new FakeExecutor(() => ({
      text: JSON.stringify({ kind: 'status', text: 'Ricevuto, comincio adesso dagli angoli nuovi.' }),
    }));
    const replier = new ChatReplier({ chat, store: w.capo, executor, agents: w.registry, bus: w.bus });
    const off = replier.attach();
    const narrator = new ChatNarrator({ chat, store: w.capo });
    const job1 = await jobOf(plan, 0);
    const run1 = await starts(narrator, job1);
    await ends(job1, run1);
    await starts(narrator, await jobOf(plan, 1));
    await replier.idle();
    const answers = () =>
      admin<{ author_agent_slug: string }>(
        `select a.author_agent_slug from public.chat_messages a join public.chat_messages q on q.id = a.reply_to
         where q.run_id = $1 and q.kind = 'handoff'`,
        [run1],
      );
    expect(await answers()).toEqual([{ author_agent_slug: 'tony-stark' }]);
    expect(executor.calls).toHaveLength(1);
    expect(executor.calls[0]?.systemPrompt).toContain('Il tuo lavoro è appena partito');
    // tetto orario raggiunto: la palla passa lo stesso, ma nessuna chiamata a Claude in più
    await admin(`update public.workspace_settings set chat_replies_per_hour = 1 where workspace_id = $1`, [
      WS,
    ]);
    await repo(U.giovanni).stop(plan);
    const other = await approvedPlan('Passaggio oltre il tetto');
    const plan2 = await repo(U.giovanni).start(other, steps(), DEVICE.pcUfficio);
    const jobA = await jobOf(plan2, 0);
    const runA = await starts(narrator, jobA);
    await ends(jobA, runA);
    await starts(narrator, await jobOf(plan2, 1));
    await replier.idle();
    off();
    expect(await handoffs([runA])).toEqual([['bruce-wayne', 'tony-stark']]);
    expect(executor.calls).toHaveLength(1);
    await admin(`update public.workspace_settings set chat_replies_per_hour = 20 where workspace_id = $1`, [
      WS,
    ]);
    await repo(U.giovanni).stop(plan2);
  });
});
