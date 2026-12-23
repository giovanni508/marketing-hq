import { DEMO_USER_IDS, FakeExecutor, type Job, WORKSPACE_IDS } from '@hq/core';
import { PgliteDataStore } from '@hq/db/pglite';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  Computer,
  type ComputerRuntime,
  connectorIdOf,
  createRefreshSignal,
  defaultRefreshSignalPath,
  HEALTH_EVERY_MIN_DEFAULT,
  healthEveryMsFromEnv,
  type SignalFs,
} from '../src/computer/index.ts';

/**
 * "Aggiorna i connettori" (decisioni 377-379): il job `health_check` senza `connectorId` controlla tutto, l'intervallo
 * del controllo automatico si regola da `.env.local`, e il file segnale dell'icona fa rifare il controllo subito.
 */
const U = DEMO_USER_IDS;
const A = WORKSPACE_IDS.salesProcess;
const B = WORKSPACE_IDS.giovanni;

const MCP_LIST = `Checking MCP server health…

claude.ai CRM: https://services.leadconnectorhq.com/mcp/ - ✔ Connected
claude.ai https://mcp.facebook.com/ads: https://mcp.facebook.com/ads - ✔ Connected
`;

let root: PgliteDataStore;
beforeAll(async () => {
  root = await PgliteDataStore.create();
});
afterAll(async () => {
  await root.close();
});
afterEach(() => vi.useRealTimers());

function makeComputer(extra: Partial<ConstructorParameters<typeof Computer>[0]> = {}) {
  const logs: string[] = [];
  let mcpCalls = 0;
  const computer = new Computer({
    store: root.asUser(U.giovanni),
    userId: U.giovanni,
    machine: { machineId: 'm-aggiorna-1', name: 'PC di prova', platform: 'windows', appVersion: '0.0.1' },
    enabledAgencies: () => [A, B],
    createRuntime: (): ComputerRuntime => ({
      handlers: () => ({}),
      extraCapabilities: async () => [],
      executor: new FakeExecutor(),
    }),
    healthDeps: () => ({
      mcpList: async () => {
        mcpCalls++;
        return MCP_LIST;
      },
      claudeStatus: async () => ({ installed: true, loggedIn: true }),
      driveAuth: async () => 'missing',
      supabasePing: async () => ({ ok: true, latencyMs: 5 }),
    }),
    pollEveryMs: 60_000,
    onLog: (l) => logs.push(l),
    ...extra,
  });
  return { computer, logs, mcpCalls: () => mcpCalls };
}

const lastChecked = async (ws: string) =>
  (
    await root.db.pg.query<{ t: string }>(
      `select max(last_checked_at)::text as t from public.connector_status where workspace_id = $1 and user_id = $2`,
      [ws, U.giovanni],
    )
  ).rows[0]?.t ?? null;

describe('job health_check: payload', () => {
  it('senza connectorId controlla tutti i connettori; con connectorId solo quello', async () => {
    const g = root.asUser(U.giovanni);
    const { computer } = makeComputer();
    await computer.start({ startWorkers: false });
    try {
      const count = async () =>
        Number(
          (
            await root.db.pg.query<{ n: string }>(
              `select count(*) as n from public.connector_status where workspace_id = $1 and user_id = $2`,
              [A, U.giovanni],
            )
          ).rows[0]?.n,
        );
      await computer.refreshConnectors();
      const all = await count();
      expect(all).toBeGreaterThanOrEqual(5);
      await root.db.pg.query(`delete from public.connector_status where workspace_id = $1`, [A]);

      const one = (await g.jobs.enqueue({
        workspaceId: A,
        kind: 'health_check',
        source: 'manual',
        payload: { connectorId: 'ghl' },
        requiredCapabilities: [],
        maxAttempts: 1,
      })) as Job;
      const w = computer.workerOf(A) as NonNullable<ReturnType<Computer['workerOf']>>;
      const done1 = await w.tick();
      expect(done1.map((j) => j.id)).toEqual([one.id]);
      expect(await count()).toBe(1);

      const every = (await g.jobs.enqueue({
        workspaceId: A,
        kind: 'health_check',
        source: 'manual',
        payload: {},
        requiredCapabilities: [],
        maxAttempts: 1,
      })) as Job;
      const done2 = await w.tick();
      expect(done2.map((j) => j.id)).toEqual([every.id]);
      expect(done2[0]?.status).toBe('succeeded');
      expect(await count()).toBe(all);
    } finally {
      computer.stop();
    }
  });

  it('riacceso a mano: la pausa per il limite di Claude si toglie in tutte le agenzie', async () => {
    const paused = async () =>
      (
        await root.db.pg.query<{ n: number }>(
          `select count(*)::int as n from public.devices where machine_id = 'm-aggiorna-1' and paused_until is not null`,
        )
      ).rows[0]?.n;
    const first = makeComputer().computer;
    await first.start({ startWorkers: false });
    first.stop();
    await root.db.pg.query(
      `update public.devices set paused_until = now() + interval '3 hours' where machine_id = 'm-aggiorna-1'`,
    );
    expect(await paused()).toBe(2);
    const again = makeComputer().computer;
    await again.start({ startWorkers: false });
    again.stop();
    expect(await paused()).toBe(0);
  });

  it('connectorIdOf: solo id validi; il resto vale "tutti"', () => {
    expect(connectorIdOf({ connectorId: 'meta-ads' })).toBe('meta-ads');
    for (const p of [
      {},
      null,
      undefined,
      'x',
      { connectorId: 3 },
      { connectorId: '' },
      { connectorId: 'A B' },
    ])
      expect(connectorIdOf(p)).toBeNull();
  });
});

describe('Meta Ads ufficiale nelle spie', () => {
  it('"claude.ai https://mcp.facebook.com/ads" collegato rende verde Meta Ads', async () => {
    const { computer } = makeComputer();
    await computer.start({ startWorkers: false });
    await computer.refreshConnectors();
    computer.stop();
    const r = await root.db.pg.query<{ light: string }>(
      `select light from public.connector_status where workspace_id = $1 and user_id = $2 and connector_id = 'meta-ads'`,
      [A, U.giovanni],
    );
    expect(r.rows[0]?.light).toBe('green');
  });
});

describe('intervallo del controllo automatico (HQ_HEALTH_EVERY_MIN)', () => {
  it('default 15 minuti; configurabile con minimo 5; valori sbagliati valgono il default', () => {
    expect(HEALTH_EVERY_MIN_DEFAULT).toBe(15);
    const ms = (v?: string) => healthEveryMsFromEnv(v === undefined ? {} : { HQ_HEALTH_EVERY_MIN: v });
    expect(ms()).toBe(15 * 60_000);
    expect(ms('30')).toBe(30 * 60_000);
    expect(ms('5')).toBe(5 * 60_000);
    expect(ms('1')).toBe(5 * 60_000);
    expect(ms('0')).toBe(5 * 60_000);
    expect(ms('-10')).toBe(5 * 60_000);
    expect(ms('7.5')).toBe(450_000);
    expect(ms('tanto')).toBe(15 * 60_000);
    expect(ms('')).toBe(15 * 60_000);
    expect(ms('999999')).toBe(24 * 60 * 60_000);
  });

  it('il computer ricontrolla ogni healthEveryMs (non prima)', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { computer, mcpCalls } = makeComputer({ healthEveryMs: 5 * 60_000, deviceTouchEveryMs: 10 ** 9 });
    await computer.start();
    try {
      const atStart = mcpCalls();
      expect(atStart).toBeGreaterThan(0);
      await vi.advanceTimersByTimeAsync(4 * 60_000);
      expect(mcpCalls()).toBe(atStart);
      await vi.advanceTimersByTimeAsync(61_000);
      await vi.waitFor(() => expect(mcpCalls()).toBeGreaterThan(atStart));
    } finally {
      computer.stop();
    }
  });
});

describe('file segnale dell\u2019icona', () => {
  it('percorso: HQ_REFRESH_SIGNAL_FILE, poi %LOCALAPPDATA%\\hq-lab, poi ~/.hq-lab', () => {
    expect(defaultRefreshSignalPath({ HQ_REFRESH_SIGNAL_FILE: 'C:\\x\\s' }, 'win32', 'C:\\h')).toBe(
      'C:\\x\\s',
    );
    expect(defaultRefreshSignalPath({ LOCALAPPDATA: 'C:\\L' }, 'win32', 'C:\\h')).toMatch(
      /C:.L.hq-lab.aggiorna-connettori$/,
    );
    expect(defaultRefreshSignalPath({}, 'linux', '/home/p')).toMatch(/hq-lab|\.hq-lab/);
    expect(defaultRefreshSignalPath({}, 'linux', '/home/p')).toMatch(/aggiorna-connettori$/);
  });

  it('createRefreshSignal: true una volta sola, cancella il file; non cancellabile non blocca', () => {
    const files = new Set(['/d/aggiorna-connettori']);
    const fs: SignalFs = { exists: (p) => files.has(p), remove: (p) => void files.delete(p) };
    const consume = createRefreshSignal('/d/aggiorna-connettori', fs);
    expect(consume()).toBe(true);
    expect(files.size).toBe(0);
    expect(consume()).toBe(false);
    const stuck = createRefreshSignal('/d/x', {
      exists: () => true,
      remove: () => {
        throw new Error('EBUSY');
      },
    });
    expect(stuck()).toBe(true);
  });

  it('con il segnale il computer rifà il controllo per tutte le agenzie attive e lo dice nel registro', async () => {
    const files = new Set<string>();
    const consume = createRefreshSignal('/d/aggiorna-connettori', {
      exists: (p) => files.has(p),
      remove: (p) => void files.delete(p),
    });
    const { computer, logs, mcpCalls } = makeComputer({ refreshSignal: consume });
    await computer.start({ startWorkers: false });
    try {
      const atStart = mcpCalls();
      const t0 = await lastChecked(A);
      const t0b = await lastChecked(B);
      // senza file: niente
      expect(await computer.pollRefreshSignal()).toBe(false);
      expect(mcpCalls()).toBe(atStart);
      await new Promise((r) => setTimeout(r, 15));
      files.add('/d/aggiorna-connettori');
      expect(await computer.pollRefreshSignal()).toBe(true);
      expect(files.size).toBe(0);
      expect(mcpCalls()).toBeGreaterThan(atStart);
      expect(logs.some((l) => /richiesto dall'icona/.test(l))).toBe(true);
      // scritte le righe di entrambe le agenzie
      expect((await lastChecked(A)) !== t0).toBe(true);
      expect((await lastChecked(B)) !== t0b).toBe(true);
      // il file non c'è più: il giro dopo non rifà nulla
      const after = mcpCalls();
      expect(await computer.pollRefreshSignal()).toBe(false);
      expect(mcpCalls()).toBe(after);
    } finally {
      computer.stop();
    }
  });

  it('il timer guarda il file ogni refreshSignalEveryMs (10 s di default) e si ferma con stop()', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let present = false;
    const consume = vi.fn(() => {
      const p = present;
      present = false;
      return p;
    });
    const { computer, mcpCalls } = makeComputer({
      refreshSignal: consume,
      healthEveryMs: 10 ** 9,
      deviceTouchEveryMs: 10 ** 9,
    });
    await computer.start();
    const atStart = mcpCalls();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(consume).toHaveBeenCalledTimes(1);
    expect(mcpCalls()).toBe(atStart);
    present = true;
    await vi.advanceTimersByTimeAsync(10_000);
    await vi.waitFor(() => expect(mcpCalls()).toBeGreaterThan(atStart));
    computer.stop();
    const n = consume.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(consume.mock.calls.length).toBe(n);
  });
});
