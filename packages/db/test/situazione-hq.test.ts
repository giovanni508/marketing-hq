import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { mcpToolPolicies } from '@hq/connectors';
import {
  AgentRegistry,
  FakeExecutor,
  type FakeReply,
  type LaunchRequest,
  Runner,
  renderHqOutput,
  Scheduler,
} from '@hq/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PgGateway, type PgliteDataStore } from '../src/pglite.ts';
import { CLIENT, createWorld, DEVICE, switchOnSchedule, U, type World, WS } from './world.ts';

/**
 * Situazione di HQ nel briefing di Mira (decisione 550), con il suo manifest vero sul database di prova. Tre clienti:
 * quello pilota (lo seguono tutti), un bar che segue solo l'Operatore, un hotel con Mira spenta. Tutto è inventato.
 */
const MIRA = 'charles-xavier';
const BRIEFING = `${MIRA}.briefing-mattino`;
let w: World;
let mira: AgentRegistry;
let bar: string;
let hotel: string;

const one = async <T = { id: string }>(sql: string, args: unknown[]): Promise<T> =>
  (await w.root.db.pg.query<T>(sql, args)).rows[0] as T;

async function client(slug: string, name: string, location: string, adAccount: string): Promise<string> {
  const { id } = await one(
    `insert into public.clients (workspace_id, slug, name, status) values ($1, $2, $3, 'active') returning id`,
    [WS, slug, name],
  );
  await w.root.db.pg.query(
    `insert into public.client_accounts (workspace_id, client_id, service, kind, external_id)
     values ($1, $2, 'ghl', 'location', $3), ($1, $2, 'meta-ads', 'ad_account', $4)`,
    [WS, id, location, adAccount],
  );
  return id;
}

const draft = (title: string, clientId: string | null, over: Record<string, unknown> = {}) => {
  const row: Record<string, unknown> = {
    workspace_id: WS,
    client_id: clientId,
    agent_slug: 'tony-stark',
    action_id: 'pacchetto-annunci',
    level: 'draft',
    title,
    payload: '{"testo":"SEGRETO DEL PAYLOAD"}',
    ...over,
  };
  const keys = Object.keys(row);
  return one(
    `insert into public.drafts (${keys.join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')}) returning id`,
    Object.values(row),
  );
};

const file = (clientId: string, name: string, over: Record<string, unknown> = {}) => {
  const row: Record<string, unknown> = {
    workspace_id: WS,
    client_id: clientId,
    drive_file_id: `f_${name}`,
    name,
    mime_type: 'application/pdf',
    logical_path: '01_Materiali cliente',
    url: `https://drive.google.com/file/d/${name}/view`,
    modified_at: new Date().toISOString(),
    uploaded_by_name: 'Titolare Prova',
    ...over,
  };
  const keys = Object.keys(row);
  return w.root.db.pg.query(
    `insert into public.drive_files (${keys.join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')})`,
    Object.values(row),
  );
};

const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

beforeAll(async () => {
  w = await createWorld();
  mira = new AgentRegistry({
    store: w.capo,
    agentsDir: fileURLToPath(new URL('../../../agents/', import.meta.url)),
  });
  await mira.sync(WS);
  bar = await client('bar-prova', 'Bar Prova', 'loc_bar', 'act_222');
  hotel = await client('hotel-prova', 'Hotel Prova', 'loc_hotel', 'act_333');
  // chi segue i due clienti nuovi: il bar solo l'Operatore, l'hotel anche il Manager
  await w.root.db.pg.query(`delete from public.client_assignments where client_id = any($1)`, [[bar, hotel]]);
  for (const [c, u] of [
    [bar, U.operatore],
    [hotel, U.socio],
  ])
    await w.root.db.pg.query(
      `insert into public.client_assignments (workspace_id, client_id, user_id) values ($1, $2, $3)`,
      [WS, c, u],
    );
  for (const c of [CLIENT, bar]) await w.capo.clients.setAgentEnabled(c, MIRA, true);
  await w.capo.clients.setAgentEnabled(hotel, MIRA, false);
  // le voci del seme demo non c'entrano con queste prove
  for (const t of ['activity_feed', 'drafts', 'runs', 'cost_ledger', 'drive_files', 'connector_status'])
    await w.root.db.pg.query(`delete from public.${t} where workspace_id = $1`, [WS]);

  await draft('Annunci della palestra', CLIENT, { created_at: ago(30) });
  await draft('Post del bar', bar, { created_at: ago(5) });
  await draft('Offerta dell’hotel', hotel, { created_at: ago(5) });
  await draft('Regole dell’agenzia', null, { created_at: ago(5) });
  await file(CLIENT, 'listino-2027.pdf');
  await file(CLIENT, 'fatto-da-un-agente.pdf', { logical_path: '06_Report' });
  await file(CLIENT, 'vecchio.pdf', { indexed_at: ago(24 * 20) });
  await file(bar, 'menu.pdf');
  await w.root.db.pg.query(
    `insert into public.activity_feed (workspace_id, client_id, actor_type, actor_agent_slug, type, summary, payload)
     values ($1, $2, 'agent', 'oliver-queen', 'agent.alert', 'Dario: spesa ferma — da ieri', '{"severity":"warning"}'),
            ($1, $2, 'agent', 'oliver-queen', 'run.started', 'Dario al lavoro', '{}')`,
    [WS, CLIENT],
  );
  const failed = (error: string) =>
    one(
      `insert into public.runs (workspace_id, agent_slug, client_id, status, error, started_at, finished_at)
       values ($1, 'bruce-banner', $2, 'failed', $3, now(), now()) returning id`,
      [WS, CLIENT, error],
    );
  await failed('Meta non risponde');
  const gone = await failed('eliminata dalla lista');
  await new PgGateway(w.root.db, U.giovanni).rpc(
    'hide_runs',
    { p_workspace_id: WS, p_ids: [gone.id] },
    'rows',
  );
}, 60_000);
afterAll(async () => {
  await w.close();
});

describe('lettura dal database', () => {
  const rows = (store: PgliteDataStore, clientIds: string[], agency = false) =>
    store.situation!.rows({ workspaceId: WS, clientIds, agency, from: ago(24) });

  it('solo i clienti chiesti; ciò che è dell’agenzia solo se serve', async () => {
    const mine = await rows(w.capo, [CLIENT]);
    expect(mine.open.map((d) => d.title)).toEqual(['Annunci della palestra']);
    expect(mine.files.map((f) => f.name)).toEqual(['listino-2027.pdf']);
    const all = await rows(w.capo, [CLIENT, bar], true);
    expect(all.open.map((d) => d.title).sort()).toEqual([
      'Annunci della palestra',
      'Post del bar',
      'Regole dell’agenzia',
    ]);
    expect((await rows(w.capo, [])).open).toEqual([]);
  });

  it('avvisi e lavori non riusciti, senza ciò che è stato eliminato né i contenuti delle bozze', async () => {
    const r = await rows(w.capo, [CLIENT]);
    expect(r.events).toMatchObject([{ type: 'agent.alert', severity: 'warning', agentSlug: 'oliver-queen' }]);
    expect(r.runs.map((x) => x.error)).toEqual(['Meta non risponde']);
    expect(JSON.stringify(r)).not.toContain('SEGRETO DEL PAYLOAD');
  });

  it('bozze approvate e mai eseguite, anche decise prima della finestra; quelle di solo testo no', async () => {
    const decided = { status: 'approved', decided_by: U.giovanni, decided_at: ago(24 * 3) };
    const a = await draft('Campagna da caricare', CLIENT, { ...decided, level: 'action' });
    const b = await draft('Testo approvato', CLIENT, decided);
    try {
      const r = await rows(w.capo, [CLIENT]);
      expect(r.open.map((d) => d.title)).toEqual(['Annunci della palestra', 'Campagna da caricare']);
      expect(r.decided).toEqual([]);
    } finally {
      await w.root.db.pg.query(`delete from public.drafts where id = any($1)`, [[a.id, b.id]]);
    }
  });

  it('una prima lettura della cartella si riconosce dal feed', async () => {
    await w.root.db.pg.query(
      `insert into public.activity_feed (workspace_id, client_id, actor_type, type, summary, payload)
       values ($1, $2, 'system', 'drive.materials_added', 'Prima lettura', '{"count":7,"firstRead":true}')`,
      [WS, bar],
    );
    const r = await rows(w.capo, [bar]);
    expect(r.firstReads).toMatchObject([{ clientId: bar, count: 7 }]);
    expect(r.events).toEqual([]);
  });
});

describe('il briefing di Mira', () => {
  const GOOD = JSON.stringify({
    scores: {
      'pertinenza-priorita': 5,
      'accuratezza-dati': 5,
      'completezza-fonti': 5,
      sintesi: 5,
      azionabilita: 5,
    },
    issues: [],
    summary: 'ottimo',
  });
  const DELIVERY = renderHqOutput({
    schema: 'hq-output/1',
    agent: MIRA,
    automationId: BRIEFING,
    status: 'ok',
    summary: 'Briefing pronto',
    report: {
      title: 'Briefing di prova',
      folder: '06_Report/Briefing',
      format: 'md',
      content: '**In una riga**: prova.',
    },
    selfAssessment: {
      attempt: 1,
      scores: {
        'pertinenza-priorita': 4.8,
        'accuratezza-dati': 4.8,
        'completezza-fonti': 4.8,
        sintesi: 4.8,
        azionabilita: 4.8,
      },
      weakest: null,
      notes: '',
    },
  });

  async function brief(store: PgliteDataStore, over: Partial<LaunchRequest> = {}) {
    const policies: Array<Record<string, { adAccountIds?: string[]; locationIds?: string[] } | null>> = [];
    const executor = new FakeExecutor((req): FakeReply => {
      if (req.meta.phase === 'critique') return { text: GOOD };
      const path = (req as { actionGuard?: { policyFile: string } }).actionGuard?.policyFile;
      if (path) policies.push(JSON.parse(readFileSync(path, 'utf8')));
      return { text: DELIVERY };
    });
    const runner = new Runner({
      store,
      executor,
      drive: w.drive,
      bus: w.bus,
      agents: mira,
      mcpTools: mcpToolPolicies(),
    });
    const result = await runner.launch({
      workspaceId: WS,
      agentSlug: MIRA,
      clientId: null,
      automationId: BRIEFING,
      launchedBy: null,
      deviceId: null,
      ...over,
    });
    const call = executor.calls.find((c) => c.meta.phase === 'draft')!;
    const review = executor.calls.find((c) => c.meta.phase === 'critique');
    return {
      result,
      prompt: call.prompt,
      system: call.systemPrompt,
      review: review?.prompt ?? '',
      policy: policies[0]!,
    };
  }

  it('l’Operatore riceve i suoi clienti, con le Location e gli account Meta di tutti e due', async () => {
    const r = await brief(w.operatore, { deviceUserId: U.operatore, deviceId: DEVICE.operatore });
    expect(r.result.outcome).toBe('delivered');
    expect(r.prompt).toContain('## Situazione di HQ');
    expect(r.prompt).toMatch(
      /\| Bar Prova \| attivo \| hq:\/\/clienti\/bar-prova \| `loc_bar` \| `act_222` \|/,
    );
    expect(r.prompt).toContain('«Annunci della palestra»');
    expect(r.prompt).toContain('listino-2027.pdf');
    // né il cliente di un altro né ciò che è dell'agenzia
    for (const bad of ['Hotel Prova', 'Offerta dell’hotel', 'Regole dell’agenzia', 'loc_hotel'])
      expect(r.prompt, bad).not.toContain(bad);
    expect(r.policy.ghlReads?.locationIds?.sort()).toEqual(['loc_bar', 'loc_demo_001']);
    expect(r.policy.metaScope?.adAccountIds?.sort()).toEqual(['222', 'demo_001']);
    expect(r.system).toContain('di chi è ognuna lo dice la tabella «Clienti»');
    // il revisore controlla i numeri con gli stessi dati
    expect(r.review).toContain('«Annunci della palestra»');
    expect(r.result.run.input).toMatchObject({ forUserId: U.operatore });
  });

  it('il Capo riceve anche l’agenzia e sa quali clienti hanno il briefing spento', async () => {
    const r = await brief(w.capo, { deviceUserId: U.giovanni, deviceId: DEVICE.pcUfficio });
    expect(r.prompt).toContain('«Regole dell’agenzia»');
    expect(r.prompt).toContain('questo lavoro è spento per loro: Hotel Prova.');
    expect(r.prompt).not.toContain('Offerta dell’hotel');
    expect(r.policy.metaScope?.adAccountIds).not.toContain('333');
  });

  it('il briefing di un altro non accorcia il mio: la finestra è di ognuno', async () => {
    await w.root.db.pg.query(`delete from public.runs where workspace_id = $1 and automation_id = $2`, [
      WS,
      BRIEFING,
    ]);
    const past = (forUserId: string, hours: number) =>
      w.root.db.pg.query(
        `insert into public.runs (workspace_id, agent_slug, automation_id, status, input, started_at, finished_at, created_at)
         values ($1, $2, $3, 'succeeded', $4::jsonb, $5, $5, $5)`,
        [WS, MIRA, BRIEFING, JSON.stringify({ forUserId }), ago(hours)],
      );
    await past(U.operatore, 100);
    await past(U.socio, 70);
    const reader = w.capo.situation!;
    const done = await reader.doneRuns({
      workspaceId: WS,
      automationId: BRIEFING,
      clientId: null,
      since: ago(24 * 14),
    });
    expect(done.map((d) => d.forUserId)).toEqual([U.socio, U.operatore]);
    const r = await brief(w.operatore, { deviceUserId: U.operatore });
    expect(r.prompt).toContain(`Inizio della finestra: \`${done[1]?.at}\``);
    expect(r.prompt).toContain('è quando questo lavoro è riuscito l’ultima volta');
  });

  it('se HQ non si legge il briefing non si fa, invece di sembrare una giornata tranquilla', async () => {
    const broken = Object.create(w.operatore) as PgliteDataStore;
    Object.defineProperty(broken, 'situation', {
      value: {
        ...w.operatore.situation!,
        rows: async () => {
          throw new Error('database non raggiungibile');
        },
      },
    });
    const r = brief(broken, { deviceUserId: U.operatore });
    await expect(r.then((x) => x.result.outcome)).rejects.toThrow();
    const last = await one<{ status: string; error: string }>(
      `select status, error from public.runs where automation_id = $1 order by created_at desc limit 1`,
      [BRIEFING],
    );
    expect(last).toMatchObject({ status: 'failed', error: expect.stringContaining('non raggiungibile') });
  });
});

describe('un briefing a testa', () => {
  beforeEach(async () => {
    await switchOnSchedule(w);
    await w.root.db.pg.query(`delete from public.job_queue`);
  });
  // mercoledì 23 dicembre 2026, 8:00 a Roma
  const tick = (store: PgliteDataStore, userId?: string) =>
    new Scheduler({
      store,
      manifests: () => [mira.get(MIRA)!.manifest],
      now: () => new Date('2026-12-23T07:00:20.000Z'),
      ...(userId ? { userId } : {}),
    }).tick(WS);
  const queue = async () =>
    (
      await w.root.db.pg.query<{ target_user_id: string | null; client_id: string | null }>(
        `select target_user_id, client_id from public.job_queue where automation_id = $1 order by created_at`,
        [BRIEFING],
      )
    ).rows;

  it('ogni computer mette in coda quello della sua persona, una volta sola', async () => {
    expect((await tick(w.capo, U.giovanni)).enqueued).toHaveLength(1);
    expect((await tick(w.operatore, U.operatore)).enqueued).toHaveLength(1);
    // un secondo computer della stessa persona
    expect((await tick(w.operatore, U.operatore)).skipped).toContainEqual({
      automationId: BRIEFING,
      clientId: null,
      reason: 'duplicate',
    });
    expect(await queue()).toEqual([
      { target_user_id: U.giovanni, client_id: null },
      { target_user_id: U.operatore, client_id: null },
    ]);
  });

  it('chi segue solo clienti con Mira spenta non lo riceve; senza una persona resta uno per l’agenzia', async () => {
    await w.root.db.pg.query(`delete from public.client_assignments where client_id = $1 and user_id = $2`, [
      CLIENT,
      U.socio,
    ]);
    const r = await tick(w.manager, U.socio);
    expect(r.enqueued).toEqual([]);
    expect(r.skipped).toContainEqual({ automationId: BRIEFING, clientId: null, reason: 'no_clients' });
    expect((await tick(w.capo)).enqueued).toHaveLength(1);
    expect(await queue()).toEqual([{ target_user_id: null, client_id: null }]);
  });

  it('nel carico della settimana conta una volta, detto a persona', async () => {
    const s = new Scheduler({ store: w.capo, manifests: () => [mira.get(MIRA)!.manifest] });
    const item = (await s.weeklyLoad(WS)).items.find((i) => i.automationId === BRIEFING);
    expect(item).toMatchObject({ clients: 1, perPerson: true, perWeek: 5 });
  });
});
