import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  AgentLauncher,
  type AgentRunOutput,
  ApprovedActionExecutor,
  checkAgentOutput,
  type Draft,
  FakeExecutor,
  isActionActive,
  isAutomationActive,
  type LoadedAgent,
  loadManifests,
  Runner,
  RunnerRefusal,
} from '../src/index.ts';

/**
 * Fase 1: si lanciano ed eseguono solo automazioni e azioni attive nel manifest. Casi della seconda ondata (copie
 * dei manifest di `feat/ondata-2`): Natasha Romanoff `solleciti-insoluti` e Steve Rogers `follow-up-lead`
 * preparerebbero bozze eseguibili di SMS. Più tutti i manifest veri di `agents/`.
 */
const ONDATA = fileURLToPath(new URL('./fixtures/ondata-2/', import.meta.url));
const REAL = fileURLToPath(new URL('../../../agents/', import.meta.url));
const loaded = loadManifests(ONDATA);
const real = loadManifests(REAL);
const all = new Map<string, LoadedAgent>([...real.agents, ...loaded.agents].map((a) => [a.manifest.id, a]));
const agents = { get: (slug: string) => all.get(slug) };

const WS = '00000000-0000-4000-8000-000000000001';
const CLIENT = '00000000-0000-4000-8000-000000000002';
const USER = '00000000-0000-4000-8000-000000000003';

/** Store minimo: ogni agente acceso per il cliente; nessun'altra chiamata deve arrivare (si rifiuta prima). */
function fakeStore(draft: Partial<Draft> | null = null) {
  const touched: string[] = [];
  const store = new Proxy(
    {
      clients: {
        listAgentToggles: async () => [...all.keys()].map((agentSlug) => ({ agentSlug, enabled: true })),
      },
      drafts: { get: async () => draft },
    } as Record<string, unknown>,
    {
      get(target, prop: string) {
        if (prop in target) return target[prop];
        touched.push(prop);
        throw new Error(`store.${prop} non doveva essere usato`);
      },
    },
  );
  return { store, touched };
}

const CASES = [
  ['natasha-romanoff', 'natasha-romanoff.solleciti-insoluti', 'sollecito'],
  ['steve-rogers', 'steve-rogers.follow-up-lead', 'follow-up-lead'],
] as const;

describe('stato di Fase 1 di automazioni e azioni (dal manifest)', () => {
  it('i manifest della seconda ondata si caricano', () => {
    expect(loaded.problems).toEqual([]);
    expect(loaded.agents.map((a) => a.manifest.id).sort()).toEqual(['natasha-romanoff', 'steve-rogers']);
  });

  it('un’azione è attiva solo se un’automazione attiva la usa (o se nessuna automazione la dichiara)', () => {
    for (const [slug, automationId, actionId] of CASES) {
      const m = all.get(slug)?.manifest;
      if (!m) throw new Error(slug);
      expect(
        isAutomationActive(
          m,
          m.automations.find((a) => a.id === automationId),
        ),
      ).toBe(false);
      expect(isActionActive(m, actionId)).toBe(false);
    }
    const natasha = all.get('natasha-romanoff')?.manifest;
    if (!natasha) throw new Error('natasha');
    expect(isActionActive(natasha, 'preventivo')).toBe(true);
    expect(isActionActive(natasha, 'inesistente')).toBe(false);
  });
});

describe('lancio e run rifiutati per automazioni e azioni non attive', () => {
  for (const [slug, automationId, actionId] of CASES) {
    it(`${automationId}: il launcher non accoda nessun job`, async () => {
      let enqueued = 0;
      const launcher = new AgentLauncher({
        store: {
          clients: {
            listAgentToggles: async () => [{ agentSlug: slug, enabled: true }],
          },
          jobs: {
            enqueue: async () => {
              enqueued++;
              return null;
            },
          },
          runs: {},
        } as never,
        agents,
      });
      const err = await launcher
        .launch({ workspaceId: WS, agentSlug: slug, clientId: CLIENT, automationId }, USER)
        .catch((e) => e);
      expect(err).toBeInstanceOf(RunnerRefusal);
      expect(err.code).toBe('automation_not_active');
      expect(err.message).toMatch(/in arrivo/);
      expect(enqueued).toBe(0);
    });

    it(`${automationId}: il Runner rifiuta prima di qualsiasi run o chiamata a Claude`, async () => {
      const exec = new FakeExecutor(() => 'non doveva partire');
      const { store, touched } = fakeStore();
      const runner = new Runner({
        store: store as never,
        executor: exec,
        drive: {} as never,
        bus: {} as never,
        agents,
      });
      const err = await runner
        .launch({
          workspaceId: WS,
          agentSlug: slug,
          clientId: CLIENT,
          automationId,
          launchedBy: USER,
        } as never)
        .catch((e) => e);
      expect(err).toBeInstanceOf(RunnerRefusal);
      expect(err.code).toBe('automation_not_active');
      expect(exec.calls).toHaveLength(0);
      expect(touched).toEqual([]);
    });

    it(`${actionId}: un lancio con l’azione non attiva e l’esecuzione di una sua bozza sono rifiutati`, async () => {
      const exec = new FakeExecutor(() => 'non doveva partire');
      const { store } = fakeStore({
        id: '00000000-0000-4000-8000-0000000000dd',
        agentSlug: slug,
        actionId,
        clientId: CLIENT,
        workspaceId: WS,
        payload: {},
      });
      const runner = new Runner({
        store: store as never,
        executor: exec,
        drive: {} as never,
        bus: {} as never,
        agents,
      });
      const base = { workspaceId: WS, agentSlug: slug, clientId: CLIENT, launchedBy: USER };
      const byAction = await runner.launch({ ...base, actionId } as never).catch((e) => e);
      expect(byAction.code).toBe('action_not_active');
      const byDraft = await runner
        .launch({ ...base, approvedDraftId: '00000000-0000-4000-8000-0000000000dd' } as never)
        .catch((e) => e);
      expect(byDraft.code).toBe('action_not_active');
      expect(exec.calls).toHaveLength(0);

      const executor = new ApprovedActionExecutor({
        store: store as never,
        bus: {} as never,
        agents,
        handlers: { [`${slug}.${actionId}`]: async () => ({ result: null }) },
      });
      await expect(executor.execute('00000000-0000-4000-8000-0000000000dd', USER)).rejects.toThrow(
        /non è attiva in Fase 1/,
      );
    });

    it(`${actionId}: una consegna con una bozza dell’azione non attiva va rifatta`, () => {
      const m = all.get(slug)?.manifest;
      if (!m) throw new Error(slug);
      const output = {
        agent: slug,
        automationId: null,
        status: 'ok',
        drafts: [{ actionId, level: 'action', isPublication: false, title: 'x', payload: {} }],
        selfAssessment: { attempt: 1, scores: Object.fromEntries(m.eval.rubric.map((c) => [c.id, 5])) },
        costEstimate: null,
      } as unknown as AgentRunOutput;
      expect(checkAgentOutput(output, { manifest: m, automationId: null }).join(' ')).toMatch(
        /non è attiva in Fase 1/,
      );
    });
  }
});

describe('manifest veri: nessuna automazione "in arrivo" si lancia', () => {
  it('ogni automazione non attiva di un agente attivo è rifiutata dal launcher, anche di lettura o bozza (decisione 120)', async () => {
    let checked = 0;
    const levels = new Set<string>();
    for (const a of real.agents) {
      if (a.manifest.phase1 !== 'active') continue;
      for (const auto of a.manifest.automations.filter((x) => x.phase1 !== 'active')) {
        const launcher = new AgentLauncher({
          store: {
            clients: { listAgentToggles: async () => [{ agentSlug: a.manifest.id, enabled: true }] },
            jobs: { enqueue: async () => null },
            runs: {},
          } as never,
          agents,
        });
        const err = await launcher
          .launch(
            { workspaceId: WS, agentSlug: a.manifest.id, clientId: CLIENT, automationId: auto.id },
            USER,
          )
          .catch((e) => e);
        expect(err?.code, auto.id).toBe('automation_not_active');
        levels.add(auto.level);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
    // una sola regola: lettura e bozza in arrivo sono rifiutate come azioni reali e spese
    for (const l of ['read', 'draft', 'action', 'spend']) expect([...levels], l).toContain(l);
  });
});
