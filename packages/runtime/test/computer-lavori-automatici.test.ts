import {
  type AgentManifest,
  DEMO_USER_IDS,
  type EventBus,
  FakeExecutor,
  MemoryDriveClient,
  makeEvent,
  type ScheduleReport,
  Scheduler,
  WORKSPACE_IDS,
} from '@hq/core';
import { PgliteDataStore } from '@hq/db/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type AgencyContext, Computer, type ComputerOptions } from '../src/computer/index.ts';

/**
 * Lavori che partono da soli sul computer (decisione 551): uno scheduler per agenzia, un giro alla volta, mai per chi ha
 * solo lettura, e a computer spento non resta niente in ascolto.
 */
const U = DEMO_USER_IDS;
const A = WORKSPACE_IDS.salesProcess;
const B = WORKSPACE_IDS.giovanni;

let root: PgliteDataStore;
beforeAll(async () => {
  root = await PgliteDataStore.create();
});
afterAll(async () => {
  await root.close();
});

const report = (over: Partial<ScheduleReport> = {}): ScheduleReport => ({
  enqueued: [],
  skipped: [],
  errors: [],
  ...over,
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 200 && !ok(); i += 1) await sleep(10);
  expect(ok()).toBe(true);
};

function computerOf(
  userId: string,
  scheduler: NonNullable<ComputerOptions['scheduler']>,
  agencies: string[] = [A],
) {
  const logs: string[] = [];
  const computer = new Computer({
    store: root.asUser(userId),
    userId,
    machine: {
      machineId: `m-orari-${userId.slice(-2)}`,
      name: 'PC',
      platform: 'windows',
      appVersion: '0.0.1',
    },
    enabledAgencies: () => agencies,
    driveFor: async () => new MemoryDriveClient(),
    createRuntime: () => ({
      handlers: () => ({}),
      extraCapabilities: async () => [],
      executor: new FakeExecutor(),
    }),
    healthDeps: () => ({
      mcpList: async () => '',
      claudeStatus: async () => ({ installed: true, loggedIn: true }),
      driveAuth: async () => 'connected',
      supabasePing: async () => ({ ok: true, latencyMs: 1 }),
    }),
    pollEveryMs: 60_000,
    scheduler,
    scheduleEveryMs: 20,
    onLog: (l) => logs.push(l),
  });
  return { computer, logs };
}

/** Scheduler finto: conta i giri e dice se è ancora in ascolto. */
function fake(tick: (workspaceId: string) => Promise<ScheduleReport> = async () => report()) {
  const seen = { ticks: [] as string[], plans: [] as string[], listening: 0 };
  const make = (agency: AgencyContext) => ({
    tick: async (workspaceId: string) => {
      seen.ticks.push(workspaceId);
      expect(workspaceId).toBe(agency.workspaceId);
      return tick(workspaceId);
    },
    coverPlans: async (workspaceId: string) => {
      seen.plans.push(workspaceId);
      return report();
    },
    attachBus: (bus: EventBus) => {
      expect(bus).toBe(agency.bus);
      seen.listening += 1;
      return () => {
        seen.listening -= 1;
      };
    },
  });
  return { seen, make };
}

describe('scheduler sul computer', () => {
  it('uno per agenzia: subito all’avvio e poi a intervalli, finché il computer è acceso', async () => {
    const { seen, make } = fake();
    const { computer } = computerOf(U.giovanni, make, [A, B]);
    await computer.start();
    expect(new Set(seen.ticks)).toEqual(new Set([A, B]));
    // il piano di ogni cliente si guarda subito, anche con i lavori a orario spenti, e poi di rado (decisione 585)
    expect(seen.plans.sort()).toEqual([A, B].sort());
    expect(seen.listening).toBe(2);
    await until(() => seen.ticks.filter((t) => t === A).length >= 3);
    computer.stop();
    expect(seen.listening).toBe(0);
    const at = seen.ticks.length;
    await sleep(80);
    expect(seen.ticks.length).toBe(at);
  });

  it('un giro lento non si accavalla con il successivo', async () => {
    let running = 0;
    let most = 0;
    const { seen, make } = fake(async () => {
      running += 1;
      most = Math.max(most, running);
      await sleep(70);
      running -= 1;
      return report();
    });
    const { computer } = computerOf(U.giovanni, make);
    await computer.start();
    await until(() => seen.ticks.length >= 3);
    computer.stop();
    expect(most).toBe(1);
  });

  it('chi ha solo lettura non fa partire lavori', async () => {
    const { seen, make } = fake();
    const { computer } = computerOf(U.ospite, make);
    await computer.start();
    await sleep(60);
    computer.stop();
    expect(seen.ticks).toEqual([]);
    expect(seen.listening).toBe(0);
  });

  it('nel registro ciò che è partito e ciò che non è riuscito; un errore non ferma i giri', async () => {
    let n = 0;
    const { seen, make } = fake(async () => {
      n += 1;
      if (n === 1) throw new Error('rete assente');
      if (n === 2)
        return report({
          enqueued: [
            {
              automationId: 'gus.report',
              agentSlug: 'bruce-banner',
              clientId: null,
              jobId: 'j',
              dedupeKey: 'k',
            },
          ],
          errors: [{ automationId: 'pia.orari', message: 'tempo scaduto' }],
        });
      return report();
    });
    const { computer, logs } = computerOf(U.giovanni, make);
    await computer.start();
    await until(() => seen.ticks.length >= 4);
    computer.stop();
    const mine = logs.filter((l) => /automatic/.test(l));
    expect(mine).toHaveLength(3);
    expect(mine[0]).toContain('rete assente');
    expect(mine[1]).toContain('lavori automatici in coda: gus.report');
    expect(mine[2]).toContain('pia.orari non messo in coda: tempo scaduto');
  });
});

describe('scheduler vero sul computer', () => {
  it('un ok dato altrove mette in coda il lavoro che segue, una volta sola con due computer accesi', async () => {
    const capo = root.asUser(U.giovanni);
    const [client] = await capo.clients.list(A);
    const clientId = client!.id;
    await capo.clients.setAgentEnabled(clientId, 'giovanni', true);
    const bruno = {
      id: 'giovanni',
      phase1: 'active',
      requires: { mcp: [], optionalMcp: [] },
      automations: [
        {
          id: 'giovanni.montaggio-email',
          name: 'Montaggio delle email',
          trigger: { type: 'after_approval', of: 'stephen-strange.email-e-sequenze' },
          tools: ['google-drive'],
          level: 'draft',
          options: {},
          phase1: 'active',
          defaultEnabled: true,
        },
      ],
    } as unknown as AgentManifest;
    const buses: EventBus[] = [];
    const make = (agency: AgencyContext) => {
      buses.push(agency.bus);
      return new Scheduler({ store: capo, manifests: () => [bruno] });
    };
    const one = computerOf(U.giovanni, make).computer;
    const two = computerOf(U.socio, make).computer;
    await one.start();
    await two.start();
    const { rows } = await root.db.pg.query<{ id: string }>(
      `insert into public.drafts (workspace_id, client_id, agent_slug, action_id, level, title, payload)
       values ($1, $2, 'stephen-strange', 'email-e-sequenze', 'draft', 'Email', '{}'::jsonb) returning id`,
      [A, clientId],
    );
    const draftId = rows[0]!.id;
    await capo.drafts.decide(draftId, { status: 'approved' });
    const event = makeEvent(
      'draft.approved',
      A,
      { type: 'person', userId: U.giovanni },
      {
        draftId,
        runId: null,
        agentSlug: 'stephen-strange',
        clientId,
        decidedBy: U.giovanni,
        edited: false,
      },
    );
    for (const bus of buses) await bus.publish(event);
    one.stop();
    two.stop();
    const jobs = await root.db.pg.query<{ source: string; draft: string }>(
      `select source, payload->>'draftId' as draft from public.job_queue where automation_id = 'giovanni.montaggio-email'`,
    );
    expect(jobs.rows).toEqual([{ source: 'after_approval', draft: draftId }]);
  });
});
