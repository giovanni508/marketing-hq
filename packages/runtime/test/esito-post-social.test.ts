import { readFileSync } from 'node:fs';
import {
  ChatService,
  type ClaudeStreamEvent,
  DEMO_USER_IDS,
  FakeExecutor,
  type JsonValue,
  PILOT_CLIENT_ID,
  type PlannerPost,
  type SocialPost,
  WORKSPACE_IDS,
} from '@hq/core';
import { PgliteDataStore } from '@hq/db/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ClaudePostReader,
  createSocialCheck,
  FakePostReader,
  POSTS_PER_READ,
  type PostReader,
  type PostsRead,
  type SocialCheckOptions,
} from '../src/social-check/index.ts';

/**
 * I post programmati sono usciti davvero? (decisione 569) Il giro del computer HQ con database, permessi e chat veri e un
 * GoHighLevel finto. Dati inventati: niente esce.
 */
const U = DEMO_USER_IDS;
const WS = WORKSPACE_IDS.salesProcess;
const LOC = 'loc_demo_001';
const HOUR = 3_600_000;

describe('lettura con Claude', () => {
  const TOOL = 'mcp__claude_ai_CRM__execute_operation';
  const MCP = 'claude.ai CRM: https://services.leadconnectorhq.com/mcp/ - ✔ Connected';
  const A = 'a'.repeat(24);
  const B = 'b'.repeat(24);
  const getPost = (id: string, over: object = {}) => ({
    operationId: 'get-post',
    locationId: LOC,
    params: { path: { id } },
    ...over,
  });
  const reply = (post: object) => ({ success: true, statusCode: 200, message: 'ok', results: { post } });
  const calls = (list: Array<[input: unknown, response: unknown]>): ClaudeStreamEvent[] =>
    list.flatMap(([input, response], i) => [
      { type: 'tool_use', id: `t${i}`, name: TOOL, input: input as never },
      {
        type: 'tool_result',
        toolUseId: `t${i}`,
        isError: false,
        content: typeof response === 'string' ? response : JSON.stringify(response),
      },
    ]);
  const read = (executor: FakeExecutor, ids = [A, B], mcp = MCP) =>
    new ClaudePostReader({ executor, mcpList: async () => mcp }).read(
      { locationId: LOC, ids },
      new AbortController().signal,
    );
  const saying = (events: ClaudeStreamEvent[], text = 'fatto') =>
    read(new FakeExecutor(() => ({ text, events })));

  it('concede solo get-post, nella Location del cliente, con il modello leggero', async () => {
    let policy: Record<string, unknown> = {};
    const ex = new FakeExecutor((req) => {
      policy = JSON.parse(readFileSync(req.actionGuard?.policyFile as string, 'utf8'));
      return 'fatto';
    });
    await read(ex);
    expect(policy).toMatchObject({
      write: null,
      mcpReadTools: [],
      ghlReads: { operationIds: ['get-post'], locationIds: [LOC] },
    });
    const req = ex.calls[0];
    expect(req).toMatchObject({ model: 'haiku', allowedTools: ['ToolSearch'] });
    expect(req?.disallowedTools).toEqual(expect.arrayContaining(['Bash', 'Write', 'WebFetch']));
    expect(req?.disallowedTools).not.toContain(TOOL);
    for (const id of [A, B]) expect(req?.prompt).toContain(JSON.stringify(getPost(id)));
  });

  it('vale la risposta del servizio, non ciò che racconta Claude', async () => {
    const r = await saying(
      calls([
        [
          getPost(A),
          reply({ _id: A, status: 'published', platform: 'facebook', summary: 'Vieni a provare' }),
        ],
        [getPost(B), { success: false, statusCode: 404, message: 'Post non trovato' }],
      ]),
      `Tutti e due pubblicati: {"operationId":"get-post","data":{"status":"published"}}`,
    );
    expect(r.ok && [...r.posts]).toEqual([
      [A, { status: 'published', platform: 'facebook', publishedAt: null, url: null, error: null }],
    ]);
  });

  it('un post che non si era chiesto non conta, e le scritture sono negate', async () => {
    const other = 'c'.repeat(24);
    const r = await saying(
      calls([
        [getPost(other), reply({ status: 'published' })],
        [getPost(A, { locationId: 'loc_altra' }), reply({ status: 'published' })],
        [
          { operationId: 'create-post', locationId: LOC, params: { body: { summary: 'x' } } },
          reply({ status: 'published' }),
        ],
      ]),
    );
    expect(r).toEqual({ ok: true, posts: new Map() });
  });

  it('guardia non partita o connettore mancante: non si segna niente', async () => {
    const events = calls([[getPost(A), reply({ status: 'published' })]]);
    const off = new FakeExecutor({ responder: () => ({ text: 'fatto', events }), guard: 'inactive' });
    expect(await read(off)).toMatchObject({ ok: false, connector: false });
    const ex = new FakeExecutor(() => 'fatto');
    expect(await read(ex, [A], 'x: node x.js - ✔ Connected')).toMatchObject({ ok: false, connector: true });
    expect(ex.calls).toHaveLength(0);
  });
});

describe('il giro del computer HQ', () => {
  let root: PgliteDataStore;
  beforeAll(async () => {
    root = await PgliteDataStore.create();
    await capo().clientExtras.linkAccount(PILOT_CLIENT_ID, {
      service: 'ghl',
      kind: 'location',
      externalId: LOC,
    });
  }, 60_000);
  afterAll(async () => {
    await root.close();
  });
  const capo = () => root.asUser(U.giovanni);
  const query = async <T>(sql: string, args: unknown[] = []) =>
    (await root.db.pg.query<T>(sql, args as never[])).rows;

  let n = 0;
  /** Un mese già in pubblicazione: ogni uscita ha il suo post programmato, `hoursAgo` ore fa. */
  async function month(
    list: Array<{ ref: string; id: string | null; hoursAgo: number; channels?: SocialPost['channel'][] }>,
    clientId = PILOT_CLIENT_ID,
  ) {
    const s = capo();
    const plan = await s.social.createPlan({
      workspaceId: WS,
      clientId,
      period: `2031-${String(++n).padStart(2, '0')}`,
    });
    await s.social.addVersion({
      workspaceId: WS,
      planId: plan.id,
      items: list.map((x) => ({
        ref: x.ref,
        date: '2031-01-10',
        channels: x.channels ?? ['facebook'],
        format: 'post' as const,
        theme: x.ref,
        copy: x.ref,
        visualBrief: '',
      })),
      clientFeedback: null,
      createdByAgent: null,
      createdBy: U.giovanni,
    });
    for (const to of [
      'internal_review',
      'internal_approved',
      'client_review',
      'client_approved',
      'production',
      'content_review',
      'content_approved',
      'publishing',
    ] as const)
      await s.social.transition(plan.id, to);
    for (const x of list) {
      const canali = x.channels ?? ['facebook'];
      const scheduledAt = new Date(Date.now() - x.hoursAgo * HOUR).toISOString();
      const d = await s.drafts.create({
        workspaceId: WS,
        runId: null,
        clientId,
        agentSlug: 'wanda-maximoff',
        actionId: 'pubblica-post',
        level: 'action',
        isPublication: true,
        title: x.ref,
        rationale: '',
        estimatedImpact: null,
        estimatedCostEur: null,
        payload: {
          socialPlanId: plan.id,
          itemRef: x.ref,
          canali,
          formato: 'post',
          scheduledAt,
          caption: x.ref,
          media: [],
        } as JsonValue,
        originalPayload: null,
        diff: null,
        status: 'pending',
        decisionReason: null,
        createdBy: U.giovanni,
        executedAt: null,
        executionResult: null,
        driveLinks: [],
        lockedBy: null,
        lockedUntil: null,
      });
      await s.drafts.decide(d.id, { status: 'approved' });
      await s.drafts.claimExecution(d.id, 60, { idempotent: false });
      const attempt = (await s.drafts.get(d.id))?.executionAttempts ?? 0;
      await s.drafts.markExecuted(d.id, { ok: true, attempt, executionResult: { idEsterno: x.id } });
      for (const channel of canali)
        await s.social.upsertPost({
          workspaceId: WS,
          planId: plan.id,
          clientId,
          itemRef: x.ref,
          channel,
          scheduledAt,
          caption: x.ref,
          assets: [],
          status: 'scheduled',
          approvedBy: U.giovanni,
          externalId: x.id,
          publishedUrl: null,
          publishedAt: null,
          attempts: 1,
          lastError: null,
        });
    }
    return plan.id;
  }
  const rows = async (planId: string) =>
    Object.fromEntries(
      (await capo().social.listPosts(planId)).map((p) => [`${p.itemRef} ${p.channel}`, p.status]),
    );
  const alerts = (id: string) =>
    query<{ body: string }>(`select * from public.chat_messages where dedupe_key = $1`, [
      `social:${id}:non-uscito`,
    ]);
  const feed = (type: string, planId: string) =>
    query<{ summary: string }>(
      `select summary from public.activity_feed where type = $1 and payload ->> 'planId' = $2`,
      [type, planId],
    );
  /** Nel database restano i mesi delle prove di prima: ogni prova legge solo i suoi. */
  const clear = () => query(`update public.social_posts set status = 'cancelled' where status = 'scheduled'`);
  const answer = (over: Record<string, Partial<PlannerPost> | null>) =>
    new FakePostReader((id) => {
      const a = over[id];
      return a
        ? { status: 'published', platform: null, publishedAt: null, url: null, error: null, ...a }
        : null;
    });
  const check = (reader: PostReader, over: Partial<SocialCheckOptions> = {}, userId: string = U.giovanni) => {
    const store = root.asUser(userId);
    return createSocialCheck({
      store,
      reader,
      chat: new ChatService({ store }),
      agency: { workspaceId: WS, workspaceName: 'Prova', role: 'capo' },
      userId,
      ...over,
    });
  };

  it('guarda solo i post con la data passata, una volta per post anche su due canali', async () => {
    const plan = await month([
      { ref: 'uscito', id: 'p1', hoursAgo: 1, channels: ['facebook', 'instagram'] },
      { ref: 'adesso', id: 'p2', hoursAgo: 0.1 },
      { ref: 'domani', id: 'p3', hoursAgo: -24 },
      { ref: 'a-mano', id: null, hoursAgo: 1 },
    ]);
    const reader = answer({
      p1: { url: 'https://www.instagram.com/p/x', publishedAt: '2031-01-10T10:00:00.000Z' },
    });
    let changed = 0;
    expect(await check(reader, { onChange: () => changed++ }).sweep()).toEqual({
      published: 1,
      failed: 0,
      waiting: 0,
    });
    expect(reader.asked).toEqual([{ locationId: LOC, ids: ['p1'] }]);
    expect(changed).toBe(1);
    expect(await rows(plan)).toEqual({
      'uscito facebook': 'published',
      'uscito instagram': 'published',
      'adesso facebook': 'scheduled',
      'domani facebook': 'scheduled',
      'a-mano facebook': 'scheduled',
    });
    // il collegamento resta sul canale giusto
    const saved = (await capo().social.listPosts(plan)).filter((p) => p.itemRef === 'uscito');
    expect(Object.fromEntries(saved.map((p) => [p.channel, p.publishedUrl]))).toEqual({
      facebook: null,
      instagram: 'https://www.instagram.com/p/x',
    });
    expect(await feed('social.published', plan)).toMatchObject([
      { summary: expect.stringContaining('su Facebook e Instagram è uscito') },
    ]);
    // il mese non è finito: mancano gli altri
    expect((await capo().socialReader.getPlan(plan))?.status).toBe('publishing');
    await clear();
  }, 60_000);

  it('quando sono usciti tutti il mese è pubblicato', async () => {
    const plan = await month([
      { ref: 'x', id: 'q1', hoursAgo: 30 },
      { ref: 'y', id: 'q2', hoursAgo: 2 },
    ]);
    expect(await check(answer({ q1: {}, q2: {} })).sweep()).toMatchObject({ published: 2 });
    expect((await capo().socialReader.getPlan(plan))?.status).toBe('published');
  }, 60_000);

  it('non uscito: si segna, va nel feed e in chat una volta sola, anche con due computer', async () => {
    const plan = await month([{ ref: 'x', id: 'r1', hoursAgo: 2 }]);
    const reader = answer({ r1: { status: 'failed', error: 'Token scaduto' } });
    const both = await Promise.all([check(reader).sweep(), check(reader, {}, U.socio).sweep()]);
    expect(both.reduce((s, r) => s + r.failed, 0)).toBeGreaterThan(0);
    expect(await check(reader).sweep()).toEqual({ published: 0, failed: 0, waiting: 0 });
    expect(await rows(plan)).toEqual({ 'x facebook': 'failed' });
    expect((await capo().social.listPosts(plan))[0]?.lastError).toContain('Token scaduto');
    const chat = await alerts('r1');
    expect(chat).toHaveLength(1);
    expect(JSON.stringify(chat[0])).toMatch(/non è uscito.*Token scaduto.*data nuova/);
    expect((await feed('agent.alert', plan)).length).toBeGreaterThan(0);
    expect((await capo().socialReader.getPlan(plan))?.status).toBe('publishing');
  }, 60_000);

  it('non si sa ancora: si riguarda più tardi, sempre più di rado; dopo un giorno non è uscito', async () => {
    const plan = await month([{ ref: 'x', id: 's1', hoursAgo: 1 }]);
    const start = Date.now();
    let t = start;
    const reader = answer({ s1: { status: 'scheduled' } });
    const c = check(reader, { now: () => new Date(t) });
    const at = async (hours: number) => {
      t = start + hours * HOUR;
      return c.sweep();
    };
    expect(await at(0)).toMatchObject({ waiting: 1 });
    await at(0.25);
    expect(reader.asked).toHaveLength(1);
    await at(0.6);
    expect(reader.asked).toHaveLength(2);
    await at(1.2);
    expect(reader.asked).toHaveLength(2);
    await at(1.7);
    expect(reader.asked).toHaveLength(3);
    expect(await rows(plan)).toEqual({ 'x facebook': 'scheduled' });
    expect(await at(30)).toMatchObject({ failed: 1 });
    expect((await capo().social.listPosts(plan))[0]?.lastError).toContain('ancora programmato');
  }, 60_000);

  it('GoHighLevel non si può leggere: non si segna niente e non si insiste con gli altri', async () => {
    const list = Array.from({ length: POSTS_PER_READ + 1 }, (_, i) => ({
      ref: `u${i}`,
      id: `t${i}`,
      hoursAgo: 30,
    }));
    const plan = await month(list);
    const down = (connector: boolean) => {
      const asked: number[] = [];
      const reader: PostReader = {
        async read({ ids }): Promise<PostsRead> {
          asked.push(ids.length);
          return { ok: false, connector, reason: 'non collegato' };
        },
      };
      return { asked, reader };
    };
    const lines: string[] = [];
    const missing = down(true);
    const c = check(missing.reader, { onLog: (l) => lines.push(l) });
    await c.sweep();
    expect(missing.asked).toEqual([POSTS_PER_READ]);
    await c.sweep();
    expect(lines).toEqual([expect.stringContaining('non collegato')]);
    const broken = down(false);
    await check(broken.reader).sweep();
    expect(broken.asked).toEqual([POSTS_PER_READ, 1]);
    expect(new Set(Object.values(await rows(plan)))).toEqual(new Set(['scheduled']));
    await clear();
  }, 60_000);

  it('un post di oltre una settimana fa non si guarda più', async () => {
    await month([{ ref: 'x', id: 'v1', hoursAgo: 24 * 8 }]);
    const reader = answer({ v1: {} });
    await check(reader).sweep();
    expect(reader.asked).toEqual([]);
    await clear();
  }, 60_000);

  it('chi non segue il cliente non legge i suoi post, e chi guarda soltanto non parte', async () => {
    const other = await capo().clients.createNew({ workspaceId: WS, name: 'Bar Prova' });
    await capo().clientExtras.linkAccount(other.id, {
      service: 'ghl',
      kind: 'location',
      externalId: 'loc_bar',
    });
    const plan = await month([{ ref: 'x', id: 'z1', hoursAgo: 2 }], other.id);
    const reader = answer({ z1: {} });
    const manager = { agency: { workspaceId: WS, workspaceName: 'Prova', role: 'manager' as const } };
    await check(reader, manager, U.socio).sweep();
    expect(reader.asked).toEqual([]);
    const viewer = check(
      reader,
      { agency: { ...manager.agency, role: 'viewer' }, firstAfterMs: 0, everyMs: 5 },
      U.ospite,
    );
    viewer.start();
    await new Promise((r) => setTimeout(r, 60));
    viewer.stop();
    expect(reader.asked).toEqual([]);
    // il Capo sì, da solo
    const mine = check(reader, { firstAfterMs: 0, everyMs: 20 });
    mine.start();
    for (let i = 0; i < 100 && (await rows(plan))['x facebook'] !== 'published'; i++)
      await new Promise((r) => setTimeout(r, 20));
    mine.stop();
    expect(await rows(plan)).toEqual({ 'x facebook': 'published' });
    expect(reader.asked).toEqual([{ locationId: 'loc_bar', ids: ['z1'] }]);
  }, 60_000);
});
