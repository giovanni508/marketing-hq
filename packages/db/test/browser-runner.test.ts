import { readFileSync } from 'node:fs';
import {
  type ActionGuardPolicy,
  FakeBrowserMcp,
  FakeExecutor,
  type FakeReply,
  type JsonObject,
  Runner,
  RunnerRefusal,
  renderHqOutput,
} from '@hq/core';
import { driveOutputWriter } from '@hq/drive';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLIENT, createWorld, DEVICE, U, type World, WS } from './world.ts';

/** Browser nelle run (decisioni 256-265) con il Runner vero, il browser finto e la guardia vera. */

const HOST = 'panel.example.com';
const T = (n: string) => `mcp__hq-browser__${n}`;
const AUTOMATION = 'clark-kent.risposta-recensioni';
const ANY_PAYLOAD = { type: 'object' as const, properties: {} };

let w: World;
beforeAll(async () => {
  w = await createWorld();
  await w.capo.clients.setAgentEnabled(CLIENT, 'clark-kent', true);
});
afterAll(async () => {
  await w.close();
});

const GOOD = JSON.stringify({
  scores: { 'tono-brand': 5, empatia: 4.8, italiano: 4.9 },
  issues: [],
  summary: 'ottima',
});
const SELF = {
  attempt: 1,
  scores: { 'tono-brand': 4.8, empatia: 4.8, italiano: 4.9 },
  weakest: null,
  notes: '',
};

/** Manifest di Clark Kent con il browser nell'automazione (bozze) e nell'azione (esecuzione). */
const withBrowser = {
  get: (slug: string) => {
    const a = w.registry.get(slug);
    if (!a || slug !== 'clark-kent') return a;
    const automations = a.manifest.automations.map((x) =>
      x.id === AUTOMATION
        ? {
            ...x,
            browser: {
              domains: [HOST],
              clientDomains: false,
              readClicks: true,
              reason: 'nessun MCP legge questo pannello',
            },
          }
        : x,
    );
    const actions = a.manifest.actions.map((x) =>
      x.id === 'rispondi-recensione'
        ? { ...x, inputSchema: x.inputSchema ?? ANY_PAYLOAD, browser: { domains: [HOST] } }
        : x,
    );
    return { ...a, manifest: { ...a.manifest, automations, actions } };
  },
};

const use = (id: string, name: string, input: JsonObject) => ({
  type: 'tool_use' as const,
  id,
  name: T(name),
  input,
});

const delivery = (browser: boolean) =>
  renderHqOutput({
    schema: 'hq-output/1',
    agent: 'clark-kent',
    automationId: AUTOMATION,
    status: 'ok',
    summary: 'Letto il pannello',
    drafts: [],
    selfAssessment: SELF,
    ...(browser ? { browser: { reason: 'nessun MCP legge questo pannello', domains: [HOST] } } : {}),
  } as never);

function makeRunner(executor: FakeExecutor, extra: Record<string, unknown> = {}) {
  return new Runner({
    store: w.operatore,
    executor,
    drive: w.drive,
    bus: w.bus,
    agents: withBrowser,
    mcpReadTools: { ghl: ['list_reviews'] },
    outputWriter: driveOutputWriter({ drive: w.drive, store: w.operatore.clients }),
    browser: { available: true },
    ...extra,
  } as never);
}

const launch = (runner: Runner, over: Record<string, unknown> = {}) =>
  runner.launch({
    workspaceId: WS,
    agentSlug: 'clark-kent',
    clientId: CLIENT,
    automationId: AUTOMATION,
    launchedBy: U.operatore,
    deviceId: DEVICE.operatore,
    ...over,
  });

const runEvents = async (runId: string) =>
  (
    await w.root.db.pg.query<{ kind: string; message: string; data: unknown }>(
      `select kind, message, data from run_events where run_id = $1 order by seq`,
      [runId],
    )
  ).rows;

describe('run che preparano bozze con il browser', () => {
  it('policy con i domini, passi senza query nel Live, consegna senza `browser` rifatta', async () => {
    const site = new FakeBrowserMcp();
    const policies: Array<ActionGuardPolicy['browser']> = [];
    let drafts = 0;
    const executor = new FakeExecutor({
      browser: site,
      responder: (req): FakeReply => {
        if (req.meta.phase === 'critique') return GOOD;
        if (req.meta.phase === 'light') return 'Riassunto.';
        const policy = JSON.parse(
          readFileSync(req.actionGuard?.policyFile as string, 'utf8'),
        ) as ActionGuardPolicy;
        policies.push(policy.browser);
        drafts++;
        return {
          // la prima consegna non dichiara il browser: non valida, si rifà
          text: delivery(drafts > 1),
          events: [
            use('b1', 'browser_navigate', { url: `https://${HOST}/stats?token=segreto#x` }),
            use('b2', 'browser_snapshot', {}),
            use('b3', 'browser_type', { element: 'Titolo', ref: 'e1', text: 'non deve passare' }),
          ],
        };
      },
    });
    const r = await launch(makeRunner(executor));
    expect(r.outcome).toBe('delivered');
    expect(drafts).toBe(2);
    expect(policies[0]).toEqual({ domains: [HOST], readClicks: true, plan: null });
    expect(executor.calls[0]?.systemPrompt).toMatch(/Browser in questa run/);
    expect(site.calls.map((c) => c.tool)).toEqual([
      'browser_navigate',
      'browser_snapshot',
      'browser_navigate',
      'browser_snapshot',
    ]);
    expect(site.fields.size).toBe(0);
    const events = await runEvents(r.run.id);
    const used = events.filter((e) => e.kind === 'tool_use' && e.message === T('browser_navigate'));
    expect(JSON.stringify(used.map((e) => e.data))).not.toMatch(/token|segreto/);
    expect(used[0]?.data).toEqual({
      browser: { action: 'navigate', kind: 'navigate', url: `https://${HOST}/stats` },
    });
    expect(
      events.filter((e) => e.kind === 'tool_result').every((e) => !/Page URL|Snapshot/.test(e.message)),
    ).toBe(true);
    expect(events.some((e) => e.kind === 'log' && /negato .*browser_type/.test(e.message))).toBe(true);
  });

  it('senza il browser sul computer la run prosegue e lo dice, senza strumenti del browser', async () => {
    const executor = new FakeExecutor({
      responder: (req): FakeReply => {
        if (req.meta.phase === 'critique') return GOOD;
        if (req.meta.phase === 'light') return 'Riassunto.';
        return { text: delivery(false) };
      },
    });
    const r = await launch(
      makeRunner(executor, { browser: { available: false, missing: 'installa Playwright MCP' } }),
    );
    expect(r.outcome).toBe('delivered');
    const system = executor.calls[0]?.systemPrompt ?? '';
    expect(system).toMatch(/Browser non disponibile/);
    expect(system).toMatch(/installa Playwright MCP/);
    expect(system).not.toMatch(/Browser in questa run/);
  });
});

describe('esecuzione di una bozza nel browser', () => {
  const plan = (over: Record<string, unknown> = {}) => ({
    domain: HOST,
    effect: 'pubblica il post di Natale',
    steps: [
      { kind: 'open', url: `https://${HOST}/post` },
      { kind: 'fill', target: 'Titolo', value: 'Offerta di Natale', expect: { textIncludes: 'Nuovo post' } },
      { kind: 'submit', target: 'Pubblica', expect: { urlPrefix: `https://${HOST}/post` } },
    ],
    ...over,
  });
  const browserDraft = async (browser: unknown) => {
    const d = await w.operatore.drafts.create({
      workspaceId: WS,
      runId: null,
      clientId: CLIENT,
      agentSlug: 'clark-kent',
      actionId: 'rispondi-recensione',
      level: 'action',
      isPublication: true,
      title: 'Post di Natale',
      rationale: '',
      estimatedImpact: null,
      estimatedCostEur: null,
      payload: { browser },
      originalPayload: null,
      diff: null,
      status: 'pending',
      decisionReason: null,
      createdBy: U.operatore,
      executedAt: null,
      executionResult: null,
      driveLinks: [],
      lockedBy: null,
      lockedUntil: null,
    } as never);
    await w.capo.drafts.decide(d.id, { status: 'approved' });
    return d.id;
  };
  const execOut = renderHqOutput({
    schema: 'hq-output/1',
    agent: 'clark-kent',
    automationId: null,
    status: 'ok',
    summary: 'Post pubblicato',
    browser: { reason: 'nessun MCP pubblica su questo pannello', domains: [HOST] },
  } as never);
  const execute = (executor: FakeExecutor, id: string, extra: Record<string, unknown> = {}) =>
    launch(makeRunner(executor, extra), { automationId: null, approvedDraftId: id });
  const exec = (site: FakeBrowserMcp, events: ReturnType<typeof use>[]) =>
    new FakeExecutor({ browser: site, responder: () => ({ text: execOut, events }) });

  it('piano eseguito passo per passo: bozza eseguita, con la prova della guardia', async () => {
    const id = await browserDraft(plan());
    const site = new FakeBrowserMcp();
    const executor = exec(site, [
      use('s1', 'browser_navigate', { url: `https://${HOST}/post` }),
      use('s2', 'browser_type', { element: 'Titolo', ref: 'e1', text: 'Offerta di Natale' }),
      use('s3', 'browser_click', { element: 'Pubblica', ref: 'e2' }),
    ]);
    const r = await execute(executor, id);
    expect(r.outcome).toBe('delivered');
    expect(site.effects).toEqual(['Pubblica']);
    expect(await w.capo.drafts.get(id)).toMatchObject({ status: 'executed', executionAttempts: 1 });
    // contesto minimo e piano nel prompt di sistema
    expect(executor.calls[0]?.systemPrompt).toMatch(/Esegui SOLO il piano approvato/);
  });

  it('la pagina è diversa da quella attesa: il browser si ferma, bozza "da verificare" se qualcosa era già avvenuto', async () => {
    const id = await browserDraft(
      plan({
        steps: [
          { kind: 'open', url: `https://${HOST}/post` },
          { kind: 'fill', target: 'Titolo', value: 'Offerta di Natale' },
          { kind: 'submit', target: 'Pubblica', expect: { textIncludes: 'Pagamento completato' } },
        ],
      }),
    );
    const site = new FakeBrowserMcp();
    const r = await execute(
      exec(site, [
        use('s1', 'browser_navigate', { url: `https://${HOST}/post` }),
        use('s2', 'browser_type', { element: 'Titolo', ref: 'e1', text: 'Offerta di Natale' }),
        use('s3', 'browser_click', { element: 'Pubblica', ref: 'e2' }),
      ]),
      id,
    );
    // l'agente dice "pubblicato", ma il piano si è fermato: la run non risulta riuscita (decisione 549)
    expect(r.outcome).toBe('blocked');
    expect(r.run.error).toMatch(/^Esito da verificare: /);
    expect(site.effects).toEqual([]);
    const d = await w.capo.drafts.get(id);
    expect(d).toMatchObject({ status: 'failed', executionAttempts: 1 });
    expect(d?.executionUnverifiedAt).toBeTruthy();
    expect(JSON.stringify(d?.executionResult)).toMatch(/pagina diversa dal piano/);
  });

  it('fermo prima di qualsiasi effetto: non eseguita e ritentabile', async () => {
    const id = await browserDraft(
      plan({
        steps: [
          { kind: 'open', url: `https://${HOST}/stats` },
          { kind: 'submit', target: 'Pubblica', expect: { textIncludes: 'Nuovo post' } },
        ],
      }),
    );
    const site = new FakeBrowserMcp();
    await execute(
      exec(site, [
        use('s1', 'browser_navigate', { url: `https://${HOST}/stats` }),
        use('s2', 'browser_click', { element: 'Pubblica', ref: 'e2' }),
      ]),
      id,
    );
    const d = await w.capo.drafts.get(id);
    expect(d).toMatchObject({ status: 'failed', executionAttempts: 1 });
    expect(d?.executionUnverifiedAt ?? null).toBeNull();
  });

  it('piani non ammessi o browser assente: nessuna esecuzione, nessuna presa in carico', async () => {
    const executor = exec(new FakeBrowserMcp(), []);
    const bad = await browserDraft(plan({ steps: [{ kind: 'fill', target: 'Password', value: 'x' }] }));
    const err = await execute(executor, bad).catch((e) => e);
    expect(err).toBeInstanceOf(RunnerRefusal);
    const outside = await browserDraft(
      plan({ domain: 'evil.example.net', steps: [{ kind: 'open', url: 'https://evil.example.net/' }] }),
    );
    expect(await execute(executor, outside).catch((e) => e)).toBeInstanceOf(Error);
    const ok = await browserDraft(plan());
    const none = await execute(executor, ok, {
      browser: { available: false, missing: 'installa Edge' },
    }).catch((e) => e);
    expect(none).toBeInstanceOf(RunnerRefusal);
    expect(none.message).toMatch(/installa Edge/);
    expect(executor.calls).toHaveLength(0);
    for (const d of [bad, outside, ok])
      expect(await w.capo.drafts.get(d)).toMatchObject({ executionAttempts: 0 });
  });
});
